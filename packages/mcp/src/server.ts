/**
 * Dependency-free MCP server over stdio (newline-delimited JSON-RPC 2.0).
 *
 * Dual-era per the 2026-07-28 spec "Backward Compatibility" section:
 *  - Legacy clients (2024-11-05 .. 2025-11-25) use the initialize handshake.
 *  - Modern clients (2026-07-28) send per-request `_meta` (protocolVersion,
 *    clientCapabilities) and may probe with `server/discover`.
 * The server holds no conversational state: project state lives on disk and is
 * addressed by explicit handles (project path, asset ids, revision numbers, job ids).
 */
import { recordUsage } from '../../core/src/usage.ts';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { FrameError, asFrameError, formatIssues, VERSION, resolveContainedPath, parseAllowedRoots, type Detail } from '../../core/src/index.ts';
import { produce } from '../../engine/src/production.ts';
import * as api from '../../engine/src/api.ts';
import { startJob, waitJob, cancelJob, jobView } from '../../render/src/jobs.ts';
import { TOOLS, toolList } from './tools.ts';

export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const MODERN_VERSIONS = ['2026-07-28'];
const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPS = 'io.modelcontextprotocol/clientCapabilities';
const SERVER_INFO = { name: 'frame', title: 'FRAME video engine', version: VERSION };
const INSTRUCTIONS =
  'FRAME video editing engine. You are the editor; FRAME measures, renders and shows you the result. ' +
  'Start by reading frame://skills/directing-an-edit (the method), then: ' +
  '1 understand: video_import -> video_transcribe -> read the transcript; video_inspect {what:"brief", asset, task} for composition, empty space for type, burned-in text, subject size. ' +
  '2 decide the point, what NOT to add, and one design system. ' +
  '3 build: video_plan {script|storyboard|intent} or video_edit {ops}. ' +
  '4 look: video_render {preview:true} -> video_inspect {what:"review"} and LOOK at the sheet; answer its questions. ' +
  '5 revise the timeline with video_edit, re-render, video_inspect {what:"compare"} at the same moments; repeat until every answer is yes. ' +
  '6 video_render {} for the final, then video_inspect {what:"check"}: if its verdict is fix, {what:"check", fix:true}, render again and check once more. ' +
  'QA findings prove the file is sound, not that the edit is good. video_plan {mode:"produce"} is an automatic draft from genre defaults: use it for a fast first pass only, never as the finished edit. ' +
  'Refer to media by asset id; never paste transcripts. Prompt "edit-video" gives this loop for any request.';

const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'skills');
const CAPABILITIES = { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } };

const PROMPTS = [
  {
    name: 'edit-video',
    description: 'Edit any footage to a plain-language request (any genre or style) with the director\'s method: understand, decide, build, look, revise.',
    arguments: [
      { name: 'request', description: 'What the creator asked for, in their words', required: true },
    ],
  },
  {
    name: 'produce-reel',
    description: 'Produce a polished vertical or social reel from raw talking-head footage using frame.direction/2 and multimodal review.',
    arguments: [
      { name: 'goal', description: 'Outcome and core takeaway for the viewer', required: true },
      { name: 'product', description: 'Product or interface featured (if any)', required: false },
    ],
  },
  {
    name: 'product-demo',
    description: 'Produce a product/UI demonstration with verified browser captures, glossary ASR correction, and visual coverage checks.',
    arguments: [
      { name: 'product', description: 'Product name', required: true },
      { name: 'url', description: 'Public URL for CDP screen capture (optional)', required: false },
    ],
  },
  {
    name: 'podcast-edit',
    description: 'Assemble a multi-source or long-form interview/podcast edit with chapters, shot-ladder framing variety, and broadcast loudness.',
    arguments: [
      { name: 'topic', description: 'Episode angle or target runtime', required: false },
    ],
  },
  {
    name: 'review-and-critique',
    description: 'Inspect rendered beat-aligned frames, score against FRAME visual rubric, and submit critique fixOps back into correct().',
    arguments: [
      { name: 'productionId', description: 'Existing production ID', required: true },
    ],
  },
] as const;

async function listSkillResources(): Promise<{ uri: string; name: string; mimeType: string; description?: string }[]> {
  const out: { uri: string; name: string; mimeType: string; description?: string }[] = [];
  const entries = await fsp.readdir(SKILLS_DIR, { withFileTypes: true }).catch(() => []);
  const parseDesc = (md: string) => {
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
    const d = m?.[1]?.match(/^description:\s*(.+)$/m);
    return d?.[1]?.trim().replace(/^["']|["']$/g, '');
  };
  for (const e of entries) {
    if (e.isFile() && e.name === 'INDEX.md') {
      const md = await fsp.readFile(path.join(SKILLS_DIR, 'INDEX.md'), 'utf8').catch(() => '');
      out.push({ uri: 'frame://skills/index', name: 'index', mimeType: 'text/markdown', description: parseDesc(md) ?? 'FRAME skill router index' });
    } else if (e.isFile() && e.name === 'manifest.json') {
      out.push({ uri: 'frame://skills/manifest', name: 'manifest', mimeType: 'application/json', description: 'Structured skill metadata manifest for selective routing' });
    } else if (e.isDirectory() && /^[a-z0-9-]+$/i.test(e.name)) {
      const p = path.join(SKILLS_DIR, e.name, 'SKILL.md');
      const md = await fsp.readFile(p, 'utf8').catch(() => undefined);
      if (md !== undefined) out.push({ uri: `frame://skills/${e.name}`, name: e.name, mimeType: 'text/markdown', description: parseDesc(md) });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function readSkillResource(uri: string): Promise<{ contents: [{ uri: string; mimeType: string; text: string }] }> {
  const m = /^frame:\/\/skills\/([a-z0-9-]+)$/i.exec(uri);
  if (!m) throw new RpcError(-32602, `Invalid skill resource URI: ${uri}`);
  const slug = m[1]!;
  const file = slug === 'index' ? path.join(SKILLS_DIR, 'INDEX.md') : slug === 'manifest' ? path.join(SKILLS_DIR, 'manifest.json') : path.join(SKILLS_DIR, slug, 'SKILL.md');
  const mimeType = slug === 'manifest' ? 'application/json' : 'text/markdown';
  const text = await fsp.readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined) throw new RpcError(-32602, `Skill resource not found: ${uri}`);
  return { contents: [{ uri, mimeType, text }] };
}

function buildPrompt(name: string, args: Json): { description: string; messages: { role: string; content: { type: string; text: string } }[] } {
  const p = PROMPTS.find((x) => x.name === name);
  if (!p) throw new RpcError(-32602, `Unknown prompt: ${name}`);
  const goal = String(args.goal ?? 'clear, engaging story');
  const product = String(args.product ?? '');
  const url = String(args.url ?? '');
  const topic = String(args.topic ?? 'core insights');
  const prodId = String(args.productionId ?? '<productionId>');
  const request = String(args.request ?? 'edit this footage professionally');
  const METHOD = 'Read frame://skills/directing-an-edit first and follow it. ';
  const body: Record<string, string> = {
    'edit-video': `Request: ${JSON.stringify(request)}. ${METHOD}Do not choose a preset or genre profile; decide from this footage. 1) Understand: video_import the media, video_transcribe it, read the transcript and write the piece's point in one sentence; video_inspect {what:"brief", asset, task:${JSON.stringify(request)}} for each source (composition, free space for type, burned-in text, subject size). 2) Decide: list two or three approaches, pick one with a reason, and write down what you will NOT add and one design system (fonts, three sizes, ink + accent). Load at most two craft skills via video_help {topic:"skills", need}. 3) Build with video_plan {script|storyboard|intent} or video_edit {ops}. 4) video_render {preview:true}, then video_inspect {what:"review"} and look at every frame of the sheet; answer its critique questions honestly. 5) Fix the timeline with video_edit, re-render, and video_inspect {what:"compare"} the same moments; stop when every answer is yes, not when QA is empty. 6) video_render {} and report what you did, why, and what you could not verify (you cannot hear the audio; say so).`,
    'produce-reel': `${METHOD}Read creative-direction (frame://skills/creative-direction) if you need more. Import raw clips via video_import, transcribe with domain glossary via video_transcribe, then start video_plan {mode:"produce", genre:"informative", goal:${JSON.stringify(goal)}${product ? `, constraints:{product:${JSON.stringify(product)}}` : ''}}. Inspect section:"script" to author a frame.direction/2 beat sheet (only the beats this footage needs: a hook, graphics or music only where they serve the point). Resume production, call video_inspect {what:"review"}, review every rendered PNG frame visually, submit findings via action:"critique", and finalize with until:"final".`,
    'product-demo': `${METHOD}Read frame://skills/product-demo and frame://skills/visual-asset-selection. Import footage and transcribe with glossary:[${JSON.stringify(product)}]. ${url ? `Capture live product UI via video_plan {mode:"produce", action:"capture", url:${JSON.stringify(url)}, hosts:[...], tags:[${JSON.stringify(product.toLowerCase())}]}. ` : ''}Run video_plan {mode:"produce", genre:"product", goal:${JSON.stringify(product)}, constraints:{product:${JSON.stringify(product)}}} with ui/focus beats pinned to verified library assets. Review rendered PNGs via video_inspect {what:"review"}, submit action:"critique", then render until:"final".`,
    'podcast-edit': `${METHOD}Read frame://skills/podcast. Import all camera/audio assets via video_import, batch-transcribe via video_transcribe {assets:[...]}, start multi-source video_plan {mode:"produce", assets:[...], genre:"podcast", goal:${JSON.stringify(topic)}}. Inspect section:"chapters" and section:"script", refine chapter order or direction beats (lower thirds, pull quotes or reframes only where they help; never alternate shots on a schedule), verify loudness and captions via video_inspect {what:"review"}, critique if needed, and export until:"final".`,
    'review-and-critique': `Call video_inspect {what:"review"} on production ${prodId}. Inspect every returned PNG frame against the 6-point rubric (composition/shot variety, headroom/unused space, caption spelling & placement, typography hierarchy/legibility, product/UI clarity, colour consistency). Submit defects and advisories with concrete fixOps via video_plan {mode:"produce", action:"critique", id:${JSON.stringify(prodId)}, findings:[...]}, then run video_plan {mode:"produce", action:"resume", id:${JSON.stringify(prodId)}, until:"final"}.`,
  };
  return { description: p.description, messages: [{ role: 'user', content: { type: 'text', text: body[name]! } }] };
}

type Json = Record<string, unknown>;
interface Request {
  jsonrpc: '2.0';
  id?: string | number;
  method: string;
  params?: Json;
}

export interface ServerOptions {
  cwd?: string;
  allowedRoots?: string[];
  mediaRoots?: string[];
  detail?: Detail;
  /** emit notifications (progress) */
  notify?: (msg: Json) => void;
}

export class McpServer {
  private readonly cwd: string;
  private readonly allowedRoots: string[];
  private readonly mediaRoots: string[];
  private readonly detail: Detail;
  private readonly notify: (msg: Json) => void;
  private readonly inFlight = new Map<string | number, { ctrl: AbortController; p?: Awaited<ReturnType<typeof api.openProject>>; jobId?: string }>();

  constructor(o: ServerOptions = {}) {
    this.cwd = path.resolve(o.cwd ?? process.env.FRAME_PROJECT ?? process.cwd());
    this.allowedRoots = [this.cwd, ...(o.allowedRoots ?? []).map((r) => path.resolve(r))];
    this.mediaRoots = [...(o.mediaRoots ?? []).map((r) => path.resolve(r)), ...parseAllowedRoots()];
    this.detail = o.detail ?? ((process.env.FRAME_DETAIL ?? 'standard') as Detail);
    this.notify = o.notify ?? (() => {});
  }

  /** Handle one parsed JSON-RPC message; returns the response (undefined for notifications). */
  async handle(msg: unknown): Promise<Json | undefined> {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return this.err(null, -32600, 'Invalid Request');
    const req = msg as Request;
    if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
      if ('result' in req || 'error' in req) return undefined; // response to a server request: ignore
      return this.err(req.id ?? null, -32600, 'Invalid Request');
    }
    const isNotification = req.id === undefined || req.id === null;
    if (isNotification) {
      if (req.method === 'notifications/cancelled') {
        const rid = req.params?.requestId as string | number | undefined;
        const entry = rid !== undefined ? this.inFlight.get(rid) : undefined;
        if (entry) {
          entry.ctrl.abort();
          if (entry.p && entry.jobId) await cancelJob(entry.p, entry.jobId).catch(() => {});
        }
      }
      return undefined;
    }
    const id = req.id!;
    const params = (req.params ?? {}) as Json;
    const meta = (params._meta ?? {}) as Json;
    const modernVersion = typeof meta[META_VERSION] === 'string' ? (meta[META_VERSION] as string) : undefined;
    const modern = modernVersion !== undefined;
    if (modern) {
      if (!MODERN_VERSIONS.includes(modernVersion) && !LEGACY_VERSIONS.includes(modernVersion)) {
        return this.err(id, -32022, 'Unsupported protocol version', { supported: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], requested: modernVersion });
      }
      if (MODERN_VERSIONS.includes(modernVersion) && (meta[META_CAPS] === undefined || typeof meta[META_CAPS] !== 'object')) {
        return this.err(id, -32602, `missing required _meta "${META_CAPS}"`);
      }
    }
    const ok = (result: Json) => ({ jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result, _meta: { 'io.modelcontextprotocol/serverInfo': SERVER_INFO } } : result });
    try {
      switch (req.method) {
        case 'initialize': {
          const requested = String(params.protocolVersion ?? '');
          const version = LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0]!;
          return { jsonrpc: '2.0', id, result: { protocolVersion: version, capabilities: CAPABILITIES, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS } };
        }
        case 'server/discover':
          return ok({ supportedVersions: [...MODERN_VERSIONS, ...LEGACY_VERSIONS], capabilities: CAPABILITIES, instructions: INSTRUCTIONS, ttlMs: 3600000, cacheScope: 'public' });
        case 'ping':
          return { jsonrpc: '2.0', id, result: {} };
        case 'tools/list':
          return ok({ tools: toolList(), ...(modern ? { ttlMs: 3600000, cacheScope: 'public' } : {}) });
        case 'tools/call': {
          // Phase 9: opt-in usage record (sizes and time only; FRAME_USAGE_LOG).
          const t0 = Date.now(), res = await this.callTool(params, id), args = (params.arguments ?? {}) as Json;
          recordUsage({ kind: 'tool', tool: String(params.name ?? ''), ...(typeof args.mode === 'string' && { mode: args.mode }), reqChars: JSON.stringify(args).length, resChars: JSON.stringify(res).length, ms: Date.now() - t0, ...(res.isError === true && { error: true }) });
          return ok(res);
        }
        case 'resources/list':
          return ok({ resources: await listSkillResources() });
        case 'resources/read':
          return ok(await readSkillResource(String(params.uri ?? '')));
        case 'prompts/list':
          return ok({ prompts: PROMPTS.map(({ name, description, arguments: args }) => ({ name, description, arguments: args })) });
        case 'prompts/get':
          return ok(buildPrompt(String(params.name ?? ''), (params.arguments ?? {}) as Json));
        default:
          return this.err(id, -32601, `Method not found: ${req.method}`);
      }
    } catch (e) {
      if (e instanceof RpcError) return this.err(id, e.code, e.message);
      const te = asFrameError(e);
      return this.err(id, -32603, te.message);
    }
  }

  private err(id: string | number | null, code: number, message: string, data?: unknown): Json {
    return { jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } };
  }

  /** Tool execution. Input/business errors are tool results with isError (model can self-correct). */
  async callTool(params: Json, reqId?: string | number): Promise<Json> {
    const name = String(params.name ?? '');
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${name}`);
    const parsed = tool.schema.parse(params.arguments ?? {});
    if (!parsed.ok) return this.toolError(new FrameError('E_INPUT', formatIssues(parsed.issues)), 'minimal');
    const args = parsed.value as Json;
    const detail = (args.detail as Detail) ?? this.detail;
    const progressToken = ((params._meta ?? {}) as Json).progressToken;
    const flight = { ctrl: new AbortController() } as { ctrl: AbortController; p?: Awaited<ReturnType<typeof api.openProject>>; jobId?: string };
    if (reqId !== undefined) this.inFlight.set(reqId, flight);
    try {
      if (name === 'video_doctor') {
        if (args.setup) {
          const { plan, install } = await import('../../engine/src/setup.ts');
          const r = args.install ? await install(args.install as string[], { confirm: args.confirm as boolean, signal: flight.ctrl.signal }) : await plan();
          return { content: [{ type: 'text', text: JSON.stringify(r) }] };
        }
        const result = await api.doctor({ models: args.models as boolean, install: args.install as string[], confirm: args.confirm as boolean });
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      }
      if (name === 'video_help') {
        const result = api.help((args.topic as string) ?? 'workflow', Boolean(args.schema), {
          ...(typeof args.need === 'string' && { need: args.need }),
          ...(typeof args.genre === 'string' && { genre: args.genre }),
          ...(typeof args.stage === 'string' && { stage: args.stage }),
          ...(typeof args.beat === 'string' && { beat: args.beat }),
            ...(typeof args.max === 'number' && { max: args.max }),
            ...(typeof args.read === 'boolean' && { read: args.read }),
        });
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      }
      const projectDir = await resolveContainedPath((args.project as string) ?? '.', this.allowedRoots, 'project');
      const ctx: api.Ctx = {
        project: projectDir,
        detail,
        actor: 'agent',
        projectRoots: this.allowedRoots,
        mediaRoots: [projectDir, ...this.allowedRoots, ...this.mediaRoots],
        outRoots: [projectDir],
      };
      const result = await this.dispatch(name, args, ctx, progressToken, flight);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (e) {
      return this.toolError(asFrameError(e), detail);
    } finally {
      if (reqId !== undefined) this.inFlight.delete(reqId);
    }
  }

  private toolError(e: FrameError, detail: Detail): Json {
    return { content: [{ type: 'text', text: JSON.stringify({ ok: 0, err: e.toJSON(detail === 'debug') }) }], isError: true };
  }

  private async dispatch(name: string, a: Json, ctx: api.Ctx, progressToken: unknown, flight?: { ctrl: AbortController; p?: Awaited<ReturnType<typeof api.openProject>>; jobId?: string }): Promise<Json> {
    switch (name) {
      case 'video_import':
        // library: metadata + licence → the visual asset library (not the editing timeline's media list)
        if (a.library) return api.library(ctx, { action: 'add', paths: a.paths as string[], meta: a.library as never });
        return api.importMedia(ctx, { paths: a.paths as string[] });
      case 'video_research':
        return (await import('../../engine/src/research.ts')).research(ctx, a as never);
      case 'video_reference':
        return api.reference(ctx, a as never);
      case 'video_transcribe': {
        if (Array.isArray(a.assets) && a.assets.length) {
          return api.transcribeBatch(ctx, a as never);
        }
        if (typeof a.asset !== 'string' || !a.asset) throw new FrameError('E_INPUT', 'video_transcribe needs asset or assets[]');
        // speech recognition can exceed client tool timeouts: run as a job, wait briefly
        const p = await api.openProject(ctx.project, true, ctx.projectRoots);
        const job = await startJob(p, 'transcribe', 0, { asset: a.asset }, (signal) => api.transcribe(ctx, { ...(a as Record<string, unknown> as { asset: string }), signal }));
        if (flight) { flight.p = p; flight.jobId = job.id; }
        const j = await this.waitWithProgress(p, job.id, (a.wait as number) ?? 50, progressToken, flight?.ctrl.signal);
        if (j.state === 'done') return j.result!;
        return jobView(j, ctx.detail);
      }
      case 'video_plan': {
        if (a.mode === 'produce') {
          const { mode: _m, reference, ...rest } = a as Record<string, unknown>;
          return produce(ctx, { ...rest, ...(typeof reference === 'string' && { reference }) } as never, flight?.ctrl.signal);
        }
        if (a.mode === 'structured') {
          return api.editPlan(ctx, { action: a.action as never, asset: a.asset as string, task: a.task as string, overrides: a.overrides as never, dryRun: a.dryRun as boolean, rebase: a.rebase as boolean, semantic: a.semantic as boolean });
        }
        if (a.intent !== undefined) {
          return api.compile(ctx, { ...(a.intent as Record<string, unknown>), ...(a.dryRun !== undefined && { dryRun: Boolean(a.dryRun) }) });
        }
        if (a.storyboard !== undefined) return api.storyboard(ctx, a.storyboard);
        if (typeof a.script === 'string') {
          const plan = api.planScript(a.script, { wpm: a.wpm as number | undefined, narration: a.narration as string | undefined, ...(a.theme !== undefined && { theme: a.theme as string }), ...(a.characters !== undefined && { characters: a.characters as boolean }) });
          const res = await api.storyboard(ctx, plan.storyboard);
          return plan.warnings.length ? { ...res, warn: plan.warnings } : res;
        }
        const off = new Set((a.off as string[] | undefined) ?? []);
        return api.plan(ctx, { ...(a as Record<string, unknown>), ...(off.has('sfx') && { sfx: false }), ...(off.has('graphics') && { graphics: false }), ...(off.has('zooms') && { zooms: false }), ...(off.has('transitions') && { transitions: false }) } as never);
      }
      case 'video_edit':
        return api.edit(ctx, a as never);
      case 'video_inspect':
        return api.inspect(ctx, a as never);
      case 'video_render': {
        const res = await api.render(ctx, { ...(a as Record<string, unknown>), wait: 0 });
        const p = await api.openProject(ctx.project, false, ctx.projectRoots);
        if (flight) { flight.p = p; flight.jobId = String(res.job); }
        const j = await this.waitWithProgress(p, String(res.job), (a.wait as number) ?? 50, progressToken, flight?.ctrl.signal);
        const view = jobView(j, ctx.detail);
        if (j.result?.sheet) view.sheet = j.result.sheet;
        return view;
      }
      case 'video_status':
        return api.status(ctx, { job: a.job as string, cancel: a.cancel as boolean, wait: a.wait as number });
      case 'video_help':
        return api.help((a.topic as string) ?? 'workflow', Boolean(a.schema), {
          ...(typeof a.need === 'string' && { need: a.need }),
          ...(typeof a.genre === 'string' && { genre: a.genre }),
          ...(typeof a.stage === 'string' && { stage: a.stage }),
          ...(typeof a.beat === 'string' && { beat: a.beat }),
            ...(typeof a.max === 'number' && { max: a.max }),
            ...(typeof a.read === 'boolean' && { read: a.read }),
        });
      case 'video_doctor':
        return api.doctor({ models: a.models as boolean, install: a.install as string[], confirm: a.confirm as boolean });
      default:
        throw new RpcError(-32602, `Unknown tool: ${name}`);
    }
  }

  private async waitWithProgress(p: Awaited<ReturnType<typeof api.openProject>>, jobId: string, seconds: number, token: unknown, signal?: AbortSignal) {
    if (signal?.aborted) return waitJob(p, jobId, 0);
    if (token === undefined) return waitJob(p, jobId, seconds);
    const deadline = Date.now() + seconds * 1000;
    for (;;) {
      if (signal?.aborted) return waitJob(p, jobId, 0);
      const j = await waitJob(p, jobId, Math.min(1, Math.max(0, (deadline - Date.now()) / 1000)));
      if (j.state !== 'running' || Date.now() >= deadline) return j;
      this.notify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: j.progress, total: 1, message: j.phase } });
    }
  }
}

class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** stdio transport: one JSON-RPC message per line on stdin/stdout; logs go to stderr. */
export function serveStdio(o: ServerOptions = {}): void {
  const write = (m: Json) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const server = new McpServer({ ...o, notify: write });
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    // requests are handled concurrently so a long render never blocks status calls
    void server.handle(msg).then((res) => {
      if (res) write(res);
    });
  });
  rl.on('close', () => process.exit(0));
  process.stderr.write(`frame MCP server ${VERSION} ready (cwd ${path.resolve(o.cwd ?? (process.env.FRAME_PROJECT) ?? process.cwd())})\n`);
}

/**
 * `frame` command-line interface. Mirrors the MCP tools one-to-one so any coding agent
 * that can run shell commands gets the same token-minimal workflow without MCP.
 * Output is compact JSON on stdout (use --pretty for humans); progress goes to stderr.
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { openSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { asFrameError, FrameError, VERSION, type Detail } from '../../core/src/index.ts';
import * as api from '../../engine/src/api.ts';
import { renderTimeline } from '../../render/src/render.ts';
import { serveStdio } from '../../mcp/src/server.ts';

interface Args {
  _: string[];
  [k: string]: unknown;
}

export function parseArgs(argv: string[]): Args {
  const out: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') {
      out._.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--no-')) out[a.slice(5)] = false;
    else if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) out[a.slice(2, eq)] = coerce(a.slice(eq + 1));
      else {
        const next = argv[i + 1];
        const value = next === undefined ? undefined : coerce(next);
        // --cancel can precede the job ID. Keep accepting explicit boolean and numeric values.
        if (next !== undefined && next !== '-p' && !next.startsWith('--') && (a !== '--cancel' || typeof value !== 'string')) {
          out[a.slice(2)] = value;
          i++;
        } else out[a.slice(2)] = true;
      }
    } else if (a === '-p') out.project = argv[++i];
    else out._.push(a);
  }
  return out;
}

const coerce = (v: string): unknown => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v);

const HELP = `frame ${VERSION} - FRAME (Footage Reasoning and Agent-driven Media Editing), formerly TMEP

usage: frame <command> [args] [-p project_dir] [--detail minimal|standard|debug] [--pretty]
       (legacy alias: tmep; project directories .tmep/ and the tmep/1 protocol are unchanged)

  init [dir]                         create a project (default: current dir)
  import <files...>                  register media -> asset ids (v1, a1, i1)
  restore <asset> [--height px] [--strength 0-2] [--flip]   deblock+denoise+sharp upscale a low-res clip into a NEW asset (original kept)
  reference <asset> [--threshold 0.3] [--sampleFps 15] [--maxSeconds 120]  analyze reference cuts
  transcribe-batch <asset...> [--engine auto|whisper.cpp|faster-whisper] [--lang en] [--model base] [--force]
  transcribe <asset> [--engine auto|whisper.cpp|faster-whisper|import] [--lang auto|en|hi|hinglish] [--model base] [--file subs.srt] [--force]
  plan [--reference v2] [--template reel] [--src v1,v2] [--target 30] [--ratio 9:16] [--title "..."] [--music a1] [--no-sfx] [--no-graphics]
  script <file.txt> [--wpm 150] [--narration a1] [--compile-only | --render [--preview] [--out file.mp4]]
  storyboard <plan.json> [--out file.mp4] [--preview] [--compile-only]
  edit <op> [<op>...] [--dry-run]    ops as strings, e.g. "clean" "cut 3.2 4.0" "zoom @phrase to=1.2" (or --json '[...]'); --dry-run reports without saving
  undo [n] | redo [n] | checkout <rev>
  inspect [project|assets|timeline|transcript|silence|speech|diff|log|jobs|scenes] [--asset v1] [--from s] [--to s] [--find q] [--words]
  inspect scenes [--scene id | --spec json]
  inspect footage --asset v1 [--faces] [--ocr] [--temporalText] [--semantic [--gestures]] [--force]   local footage analysis (cached)
  inspect brief --asset v1 [--task informative|sports|cinematic|product|podcast|educational|generic] [--max n]
  inspect qa [--file out.mp4]
  inspect style --style <id> [--file out.mp4]
  check [--file out.mp4] [--style id] [--fix]   FRAME checks its own edit (finds the newest render itself); --fix makes the fixes a new revision
  render [--preview] [--range a,b] [--quality draft|standard|high] [--out file.mp4] [--alpha] [--frames n] [--detach] [--check]   --check: check the render, fix what FRAME can and render once more
  status <job> [--cancel] [--wait s] | jobs
  render --scene id [--range localStart,localEnd]
  help [workflow|skills|production|direction|design|motion|ops|anchors|presets|templates|sfx|icons|captions|scene|storyboard] [--need "..."]
  doctor [--models] [--require]      check ffmpeg, filters, speech engines (and semantic models); --require exits 2 if FFmpeg is unusable
  produce [start|resume|revise|status|report|approve|variants|preferences|critique|fulfill|capture|demo] --asset v1 --genre g [--id id] [--section s] [--target s] [--ratio r] [--captions b] [--reference v2] [--until stage] [--promote --yes]
  preferences [get|confirm|reject|update|revert|reset|quarantine|restore-quarantine] [--id prodId] [--all-ready] [--yes]
  editplan [build|show|refresh|override|compile] --asset v1 [--task t] [--accept ids] [--drop ids] [--dryRun] [--rebase] [--semantic]
  library [list|add <files>|search <words>|dups|recommend --asset v1|licence <id>] [--kind k --tags a,b --licence ID --attribution s --genuine]
  setup [--only ids|groups] [--confirm]   readiness + install plan (sizes, licences); downloads only with --confirm, into FRAME's home
  models | models install [names] [--yes]   semantic model status / download plan (downloads only with --yes)
  mcp                                start the MCP server on stdio`;

function print(o: unknown, pretty: boolean): void {
  process.stdout.write(`${pretty ? JSON.stringify(o, null, 2) : JSON.stringify(o)}\n`);
}

function bar(p: number, phase: string): void {
  if (!process.stderr.isTTY) return;
  const w = 28;
  const n = Math.round(p * w);
  process.stderr.write(`\r[${'#'.repeat(n)}${'.'.repeat(w - n)}] ${(p * 100).toFixed(0).padStart(3)}% ${phase.padEnd(8)}`);
  if (p >= 1) process.stderr.write('\n');
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const cmd = args._.shift() ?? 'help';
  const pretty = !!args.pretty;
  // Shell access (including --yes) carries no authenticated human identity.
  const ctx: api.Ctx = { project: path.resolve(String(args.project ?? (process.env.FRAME_PROJECT) ?? '.')), detail: (args.detail as Detail) ?? 'standard', actor: 'agent' };
  try {
    switch (cmd) {
      case 'help':
      case '--help':
      case '-h':
        if (args._[0]) print(api.help(args._[0], !!args.schema, {
          ...(args.need !== undefined && { need: String(args.need) }),
          ...(args.genre !== undefined && { genre: String(args.genre) }),
          ...(args.stage !== undefined && { stage: String(args.stage) }),
          ...(args.beat !== undefined && { beat: String(args.beat) }),
          ...(args.max !== undefined && { max: Number(args.max) }),
          ...(args.read !== undefined && { read: !!args.read }),
        }), true);
        else process.stdout.write(`${HELP}\n`);
        return 0;
      case 'version':
      case '--version':
        process.stdout.write(`${VERSION}\n`);
        return 0;
      case 'init': {
        const dir = path.resolve(args._[0] ?? ctx.project);
        await api.openProject(dir, true);
        print({ ok: 1, project: dir }, pretty);
        return 0;
      }
      case 'restore':
        print(await api.restore(ctx, { asset: String(args._[0]), ...(args.height !== undefined && { height: Number(args.height) }), ...(args.strength !== undefined && { strength: Number(args.strength) }), ...(args.flip ? { flip: true } : {}) }), pretty);
        return 0;
      case 'import':
        print(await api.importMedia(ctx, { paths: args._ }), pretty);
        return 0;
      case 'produce': {
        // frame produce start --asset v1 --genre informative [--target 45] [--ratio 9:16] [--captions false] [--reference v2] [--until final]
        // frame produce resume|status|report|revise|approve|preferences --id <id> [--section visual-plan|audio|camera|semantics]
        const action = (args._[0] as string) ?? 'start';
        const jsonArg = (k: string) => (args[k] !== undefined ? (typeof args[k] === 'string' ? JSON.parse(String(args[k])) : args[k]) : undefined);
        const constraints: Record<string, unknown> = Object.fromEntries(['target', 'ratio', 'captions', 'zooms', 'graphics', 'transitions', 'music', 'allowLook', 'maxEffectsPerMinute', 'minimal', 'camera', 'sfx', 'product', 'order'].filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
        // --brand '{"logo":"i1","colors":["#263c8c"]}': the client's logo (an imported image asset) and colours.
        if (args.brand !== undefined) constraints.brand = jsonArg('brand');
        const { produce } = await import('../../engine/src/production.ts');
        print(await produce(ctx, {
          action: action as never,
          id: args.id as string,
          asset: args.asset as string,
          ...(args.assets ? { assets: String(args.assets).split(',').filter(Boolean) } : {}),
          genre: args.genre as never,
          goal: args.goal as string,
          reference: args.reference as string,
          until: args.until as never,
          section: args.section as string,
          profile: args.profile as string,
          ...(args.profiles ? { profiles: String(args.profiles).split(',').filter(Boolean) } : {}),
          ...(args.render !== undefined && { render: !!args.render }),
          name: args.name as string,
          preferences: args.preferences as string,
          op: args.op as never,
          ...(args.patch !== undefined && { patch: jsonArg('patch') }),
          domain: args.domain as string,
          key: args.key as string,
          ...(args.value !== undefined && { value: args.value }),
          reason: args.reason as string,
          ...(args.promote !== undefined && { promote: !!args.promote }),
          ...(args.yes !== undefined && { humanConfirmed: !!args.yes }),
          ...(args['all-ready'] !== undefined && { allReady: !!args['all-ready'] }),
          ...(args.rev !== undefined && { rev: Number(args.rev) }),
          ...(args.steps !== undefined && { steps: Number(args.steps) }),
          ...(args.direction !== undefined && { direction: jsonArg('direction') }),
          ...(args.understanding !== undefined && { understanding: jsonArg('understanding') }),
          ...(args.findings !== undefined && { findings: jsonArg('findings') }),
          ...(args.reviewerKind !== undefined && { reviewerKind: args.reviewerKind as never }),
          ...(args.inspectedFrames !== undefined && { inspectedFrames: jsonArg('inspectedFrames') }),
          ...(args.verdict !== undefined && { verdict: args.verdict as never }),
          ...(args.reviewSummary !== undefined && { reviewSummary: String(args.reviewSummary) }),
          semantic: !!args.semantic,
          ...(Object.keys(constraints).length ? { constraints } : {}),
          ...(args.overrides ? { overrides: JSON.parse(String(args.overrides)) } : {}),
        }), pretty);
        return 0;
      }
      case 'preferences': {
        const op = (args._[0] as string) ?? 'get';
        print(await api.preferences(ctx, {
          op: op as never,
          profile: (args.profile ?? args.preferences ?? args.name) as string | undefined,
          productionId: args.id as string | undefined,
          domain: args.domain as string | undefined,
          key: args.key as string | undefined,
          ...(args.value !== undefined && { value: args.value }),
          ...(args.patch !== undefined && { patch: typeof args.patch === 'string' ? JSON.parse(String(args.patch)) : args.patch as never }),
          reason: args.reason as string | undefined,
          batchId: args.batchId as string | undefined,
          ...(args.rev !== undefined && { rev: Number(args.rev) }),
          ...(args.steps !== undefined && { steps: Number(args.steps) }),
          ...(args['all-ready'] !== undefined && { allReady: !!args['all-ready'] }),
          ...(args.promote !== undefined && { promote: !!args.promote }),
          ...(args.yes !== undefined && { humanConfirmed: !!args.yes }),
        }), pretty);
        return 0;
      }
      case 'editplan': {
        // frame editplan build|show|refresh|compile --asset v1 [--task t] [--accept id,id] [--drop id,id] [--dryRun] [--rebase] [--semantic]
        const ids = (v: unknown) => (typeof v === 'string' ? v.split(',').filter(Boolean) : []);
        const overrides = Object.fromEntries([...ids(args.accept).map((i) => [i, 'accept']), ...ids(args.drop).map((i) => [i, 'drop'])]);
        const action = (args._[0] as string) ?? 'build';
        print(await api.editPlan(ctx, { action: (Object.keys(overrides).length && action === 'override' ? 'override' : action) as never, asset: args.asset as string, task: args.task as string, overrides: Object.keys(overrides).length ? overrides : undefined, dryRun: !!args.dryRun, rebase: !!args.rebase, semantic: !!args.semantic }), pretty);
        return 0;
      }
      case 'library': {
        // frame library add <files> [--kind k] [--title t] [--tags a,b] [--licence CC-BY-4.0 --source s --attribution a --url u] [--genuine]
        const [action = 'list', ...rest] = args._.map(String);
        const meta = { kind: args.kind as never, title: args.title as string, description: args.description as string, tags: typeof args.tags === 'string' ? args.tags.split(',') : undefined, provenance: args.provenance as never, genuine: args.genuine === undefined ? undefined : !!args.genuine,
          licence: args.licence ? { id: String(args.licence), source: args.source as string, attribution: args.attribution as string, url: args.url as string } : undefined };
        print(await api.library(ctx, { action: action as never, paths: action === 'add' ? rest : undefined, id: action === 'licence' ? rest[0] : undefined, meta, query: action === 'search' ? rest.join(' ') : undefined, kind: action === 'search' ? (args.kind as string) : undefined, max: args.max as number, asset: args.asset as string, minScore: args.minScore as number, product: args.product as string }), pretty);
        return 0;
      }
      case 'reference':
        print(await api.reference(ctx, { asset: String(args._[0] ?? ''),
          threshold: args.threshold as number, sampleFps: args.sampleFps as number,
          maxSeconds: args.maxSeconds as number, minGapSec: args.minGapSec as number }), pretty);
        return 0;
      case 'transcribe-batch': {
        const result = await api.transcribeBatch(ctx, { assets: args._, engine: args.engine as string, lang: args.lang as string, model: args.model as string, prompt: args.prompt as string, force: !!args.force });
        print(result, pretty);
        return result.ok ? 0 : 1;
      }
      case 'transcribe':
        // --clean (denoise before recognition), --by-phrase (recognise each measured phrase on its own), --try-langs gu,hi
        print(await api.transcribe(ctx, { asset: String(args._[0] ?? ''), engine: args.engine as string, lang: args.lang as string, model: args.model as string, file: args.file as string, prompt: args.prompt as string, force: !!args.force,
          ...(args.clean !== undefined && { clean: !!args.clean }), ...(args['by-phrase'] !== undefined && { byPhrase: !!args['by-phrase'] }),
          ...(args['try-langs'] !== undefined && { tryLangs: String(args['try-langs']).split(',').map((x) => x.trim()).filter(Boolean) }) }), pretty);
        return 0;
      case 'plan':
        print(
          await api.plan(ctx, {
            reference: args.reference as string,
            template: args.template as string,
            src: typeof args.src === 'string' ? args.src.split(',') : undefined,
            target: args.target as number,
            ratio: args.ratio as never,
            title: args.title as string,
            sub: args.sub as string,
            music: args.music as string,
            sfx: args.sfx as boolean,
            graphics: args.graphics as boolean,
            zooms: args.zooms as boolean,
            transitions: args.transitions as boolean,
            captions: args.captions ? { style: args.captions } : undefined,
          }),
          pretty,
        );
        return 0;
      case 'compile': {
        if (args._.length !== 1) throw new FrameError('E_INPUT', 'compile needs one JSON file');
        const raw = JSON.parse(readFileSync(path.resolve(args._[0]!), 'utf8').replace(/^\uFEFF/, ''));
        print(await api.compile(ctx, { ...raw, ...(args['dry-run'] ? { dryRun: true } : {}) }), pretty);
        return 0;
      }
      case 'script':
      case 'storyboard': {
        if (args._.length !== 1) throw new FrameError('E_INPUT', `${cmd} needs one input file`);
        if (args.out !== undefined && (typeof args.out !== 'string' || !/\.mp4$/i.test(args.out))) throw new FrameError('E_INPUT', '--out must be an MP4 path');
        const source = readFileSync(path.resolve(args._[0]!), 'utf8');
        let input: unknown;
        if (cmd === 'script') {
          const render = args.render === true || args.preview === true || args.out !== undefined;
          if (render && args['compile-only']) throw new FrameError('E_INPUT', 'choose --compile-only or rendering');
          const plan = api.planScript(source, { wpm: args.wpm, narration: args.narration });
          for (const warning of plan.warnings) process.stderr.write(`${warning}\n`);
          if (!render && !args['compile-only']) { print(plan.storyboard, pretty); return 0; }
          input = plan.storyboard;
        } else {
          try { input = JSON.parse(source.replace(/^\uFEFF/, '')); }
          catch { throw new FrameError('E_INPUT', 'storyboard file must contain valid JSON'); }
        }
        const project = await api.storyboard(ctx, input);
        if (args['compile-only']) { print(project, pretty); return 0; }
        const result = await api.render(ctx, { rev: project.rev, out: args.out as string | undefined, preview: !!args.preview, parallel: 1, wait: 1e9 });
        print({ ...result, rev: project.rev }, pretty);
        return result.state === 'done' ? 0 : 1;
      }
      case 'edit': {
        const ops = args.json ? (JSON.parse(String(args.json)) as unknown[]) : args._;
        print(await api.edit(ctx, { ops, note: args.note as string, ...(args['dry-run'] ? { dryRun: true } : {}) }), pretty);
        return 0;
      }
      case 'undo':
        print(await api.edit(ctx, { undo: Number(args._[0] ?? 1) }), pretty);
        return 0;
      case 'redo':
        print(await api.edit(ctx, { redo: Number(args._[0] ?? 1) }), pretty);
        return 0;
      case 'checkout':
        print(await api.edit(ctx, { checkout: Number(args._[0]) }), pretty);
        return 0;
      case 'inspect':
        print(await api.inspect(ctx, { what: args._[0], asset: args.asset as string, from: args.from as number, to: args.to as number, find: args.find as string, words: !!args.words, max: args.max as number, rev: args.rev as number,
          ...(args._[0] === 'scenes' && { scene: args.scene as string, spec: args.spec === undefined ? undefined : JSON.parse(String(args.spec)) }),
          ...((args._[0] === 'footage' || args._[0] === 'brief') && { task: args.task as string, faces: !!args.faces, ocr: !!args.ocr, temporalText: !!args.temporalText, semantic: !!args.semantic, gestures: !!args.gestures, force: !!args.force, maxSeconds: args.maxSeconds as number }),
          ...(args._[0] === 'qa' && { file: args.file as string, targetLufs: args.targetLufs as number }),
          ...(args._[0] === 'style' && { style: args.style as string, file: args.file as string }),
          ...(args._[0] === 'check' && { style: args.style as string, file: args.file as string, fix: !!args.fix }),
          ...(args._[0] === 'review' && { file: args.file as string, maxFrames: args.maxFrames as number, width: args.width as number }),
          ...(args._[0] === 'compare' && { file: args.file as string, against: args.against as string, ...(args.at !== undefined && { at: String(args.at).split(',').map(Number) }) }) }), pretty);
        return 0;
      case 'render': {
        if (args.detach) {
          const logDir = path.join(ctx.project, '.tmep', 'work');
          mkdirSync(logDir, { recursive: true });
          const log = path.join(logDir, `render-${Date.now()}.log`);
          const fd = openSync(log, 'a');
          const self = fileURLToPath(new URL('../../../bin/frame.js', import.meta.url));
          const child = spawn(process.execPath, [self, ...argv.filter((a) => a !== '--detach')], { detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
          child.unref();
          print({ ok: 1, detached: true, pid: child.pid, log: path.relative(ctx.project, log), hint: 'frame jobs / frame status <job>' }, pretty);
          return 0;
        }
        const range = typeof args.range === 'string' ? (args.range.split(',').map((x) => (/^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x)) as (number | string)[]) : undefined;
        if (args.out !== undefined && (typeof args.out !== 'string' || !/\.(mp4|mov|webm)$/i.test(args.out))) {
          throw new FrameError('E_INPUT', '--out must be an .mp4, .mov, or .webm path');
        }
        const ropts = { preview: !!args.preview, range, scene: args.scene as string, quality: args.quality as never, out: args.out as string, alpha: !!args.alpha, frames: args.frames as number, parallel: args.parallel as number | undefined, encoder: args.encoder as never, wait: 1e9 };
        const res = await api.render(ctx, { ...ropts, rev: args.rev as number | undefined });
        if (process.stderr.isTTY) process.stderr.write('\n');
        // --check: FRAME looks at its own render. What it can fix it fixes (a new revision), renders once more and
        // checks again; it reports what it found and what is left. One extra render at most.
        if (args.check && res.state === 'done' && !args.preview && !range && !args.scene && !args.alpha) {
          const first = await api.inspect(ctx, { what: 'check', file: String(res.out) });
          if (first.verdict !== 'fix' || !Number(first.fixable) || args.rev !== undefined) {
            print({ ...res, check: first }, pretty);
            return 0;
          }
          const fixed = await api.inspect(ctx, { what: 'check', file: String(res.out), fix: true });
          const again = await api.render(ctx, ropts);
          if (process.stderr.isTTY) process.stderr.write('\n');
          const check = again.state === 'done' ? await api.inspect(ctx, { what: 'check', file: String(again.out) }) : undefined;
          print({ ...again, check, before: { defects: first.defects, fixed: fixed.fixed } }, pretty);
          return again.state === 'done' ? 0 : 1;
        }
        print(res, pretty);
        return res.state === 'done' ? 0 : 1;
      }
      case 'check':
        print(await api.inspect(ctx, { what: 'check', style: args.style as string, file: args.file as string, fix: !!args.fix, rev: args.rev as number }), pretty);
        return 0;
      case 'status':
        print(await api.status(ctx, { job: String(args._[0]), cancel: !!args.cancel, wait: args.wait as number }), pretty);
        return 0;
      case 'jobs':
        print(await api.inspect(ctx, { what: 'jobs' }), pretty);
        return 0;
      case 'doctor': {
        // --require: fail (exit 2) unless ffmpeg/ffprobe with the needed filters and encoders are usable.
        if (args.require) { const pf = await api.preflight(); print(pf, true); return pf.ok ? 0 : 2; }
        print(await api.doctor({ models: !!args.models }), true);
        return 0;
      }
      case 'setup': {
        // Phase 10: readiness + provisioning. Without --confirm this only plans (nothing is downloaded).
        const { plan, install } = await import('../../engine/src/setup.ts');
        const only = typeof args.only === 'string' ? (args.only as string).split(',') : [];
        if (args.confirm || only.length) { const r = await install(only.length ? only : [], { confirm: !!args.confirm }); print(r, true); return r.plan.ready.core ? 0 : 2; }
        const p = await plan(); print(p, true); return p.ready.core ? 0 : 2;
      }
      case 'models':
        // frame models            -> status;  frame models install [names] [--yes] -> plan, or download with --yes
        if (args._[0] === 'install') {
          const names = args._.slice(1).map(String);
          print(await api.models({ install: names.length ? names : ['objects', 'faces', 'pose', 'embed'], confirm: !!args.yes }), true);
        } else print(await api.models(), true);
        return 0;
      case 'mcp':
        serveStdio({ cwd: ctx.project, detail: args.detail as Detail | undefined });
        return -1; // keep running
      default:
        process.stderr.write(`unknown command "${cmd}"\n${HELP}\n`);
        return 2;
    }
  } catch (e) {
    const err = asFrameError(e);
    print({ ok: 0, err: err.toJSON(ctx.detail === 'debug') }, pretty);
    return 1;
  }
}

export { bar, renderTimeline };

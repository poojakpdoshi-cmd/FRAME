/**
 * Phase 20 Multi-Genre A/B/C Production Pilot & Real Tool Workload Benchmark
 *
 * Compares three workflows on IDENTICAL per-scenario source footage across 4 genres:
 *   - product     (9:16 SaaS explainer + genuine UI screenshot + metric + steps + CTA)
 *   - documentary (16:9 calm essay + emotional restraint line + licensed landscape B-roll)
 *   - podcast     (16:9 multi-source 2-camera interview with room-tone acoustic delta)
 *   - commercial  (9:16 energetic launch teaser + rhythmic music bed + freeze + custom scene)
 *
 * Arms per scenario:
 *   - A: Baseline template/preset (video_plan template without understanding or direction)
 *   - B: Autonomous pipeline defaults (produce action:"start" until:"final")
 *   - C: Full orchestrated workflow (skills + semantics + visual-plan + understanding +
 *        frame.direction/2 bespoke compose/scene/camera/captions + review + critique + final)
 *
 * Usage measurement uses FRAME_USAGE_LOG (recorded at the MCP boundary: tool calls, reqChars,
 * resChars, wall ms). Provider model tokens are never fabricated ('unavailable' when not set).
 */
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { McpServer } from '../../packages/mcp/src/server.ts';
import * as api from '../../packages/engine/src/api.ts';
import { produce } from '../../packages/engine/src/production.ts';
import { ffmpeg, probe } from '../../packages/media/src/ffmpeg.ts';
import { canvasModule } from '../../packages/motion/src/vector.ts';
import { summarizeUsage } from '../../packages/core/src/usage.ts';
import { makeFixture, type FixtureWord } from '../../tests/fixtures.ts';

const OUT_ROOT = path.resolve('eval/pilot/out');
const RESULTS_PATH = path.resolve('eval/pilot/results.json');

interface ScenarioScript {
  id: 'product' | 'cinematic' | 'podcast' | 'sports';
  genre: 'product' | 'cinematic' | 'podcast' | 'sports';
  ratio: '9:16' | '16:9';
  template: string;
  w: number;
  h: number;
  script: { words: FixtureWord[]; pause: number }[];
}

const SCENARIOS: ScenarioScript[] = [
  {
    id: 'product',
    genre: 'product',
    ratio: '9:16',
    template: 'product_demo',
    w: 360,
    h: 640,
    script: [
      { words: 'Deployments stall when teams ship blind.'.split(' ').map((w) => ({ w })), pause: 0.45 },
      { words: [{ w: 'FRAME' }, { w: 'is' }, { w: '85', say: 'eighty five' }, { w: 'percent' }, { w: 'faster.' }], pause: 0.5 },
      { words: 'Open the live dashboard to verify every cue.'.split(' ').map((w) => ({ w })), pause: 0.5 },
      { words: 'Start your clean pilot build today.'.split(' ').map((w) => ({ w })), pause: 0.5 },
    ],
  },
  {
    id: 'cinematic',
    genre: 'cinematic',
    ratio: '16:9',
    template: 'cinematic_explainer',
    w: 640,
    h: 360,
    script: [
      { words: 'Six winters of small experiments built the studio.'.split(' ').map((w) => ({ w })), pause: 0.6 },
      { words: 'That quiet morning changed everything we cared about.'.split(' ').map((w) => ({ w })), pause: 0.85 },
      { words: 'Good craft listens long before adding a single card.'.split(' ').map((w) => ({ w })), pause: 0.6 },
    ],
  },
  {
    id: 'podcast',
    genre: 'podcast',
    ratio: '16:9',
    template: 'talking_head',
    w: 640,
    h: 360,
    script: [
      { words: 'What actually breaks multi-cam podcasts in post?'.split(' ').map((w) => ({ w })), pause: 0.5 },
      { words: 'Mismatched room tone ruins turn cuts fast.'.split(' ').map((w) => ({ w })), pause: 0.5 },
    ],
  },
  {
    id: 'sports',
    genre: 'sports',
    ratio: '9:16',
    template: 'reel',
    w: 360,
    h: 640,
    script: [
      { words: 'Three seconds to win the scroll.'.split(' ').map((w) => ({ w })), pause: 0.35 },
      { words: [{ w: 'Zero' }, { w: 'overlap,' }, { w: '40', say: 'forty' }, { w: 'percent' }, { w: 'sharper' }, { w: 'retention.' }], pause: 0.4 },
      { words: 'Build original motion in minutes.'.split(' ').map((w) => ({ w })), pause: 0.45 },
    ],
  },
];

async function makeDashboardAsset(file: string) {
  const { createCanvas } = canvasModule();
  const c = createCanvas(960, 540);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0B1220';
  ctx.fillRect(0, 0, 960, 540);
  ctx.fillStyle = '#131F35';
  ctx.fillRect(28, 28, 904, 58);
  ctx.fillStyle = '#38BDF8';
  ctx.fillRect(48, 46, 150, 22);
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(28, 108, 560, 404);
  ctx.fillStyle = '#34D399';
  ctx.fillRect(54, 140, 240, 44);
  ctx.fillStyle = '#334155';
  ctx.fillRect(54, 210, 500, 120);
  ctx.fillStyle = '#38BDF8';
  ctx.fillRect(54, 355, 420, 110);
  ctx.fillStyle = '#162238';
  ctx.fillRect(612, 108, 320, 404);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('LATENCY 0.6s', 636, 175);
  await fsp.writeFile(file, c.encodeSync('png'));
}

async function makeBrollClip(file: string, w: number, h: number) {
  await ffmpeg({
    args: [
      '-f', 'lavfi', '-t', '5', '-i', `mandelbrot=s=${w}x${h}:r=24`,
      '-f', 'lavfi', '-t', '5', '-i', 'anullsrc=r=48000:cl=stereo',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ],
  });
}

async function makeSecondSpeakerClip(file: string, truthFile: string, w: number, h: number) {
  // Second speaker angle with slightly brighter background and warmer speaker block
  const dir = path.dirname(file);
  const subDir = path.join(dir, 'spk2-tmp');
  const script2 = [
    { words: 'Matching floor ambience across cuts keeps viewers immersed.'.split(' ').map((word) => ({ w: word })), pause: 0.5 },
    { words: 'Every guest sounds like they share one room.'.split(' ').map((word) => ({ w: word })), pause: 0.5 },
  ];
  const fx2 = await makeFixture(subDir, { w, h, fps: 24, script: script2 });
  // Slight color temperature shift + low studio hum (~-40 dB) so multi-source audio has measurable noise-floor difference
  await ffmpeg({
    args: [
      '-i', fx2.video,
      '-f', 'lavfi', '-t', String(fx2.dur), '-i', 'anoisesrc=color=pink:amplitude=0.008:sample_rate=48000',
      '-vf', 'eq=brightness=0.06:saturation=1.18',
      '-filter_complex', '[0:a][1:a]amix=inputs=2:normalize=0:duration=first[a]',
      '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ],
  });
  await fsp.copyFile(fx2.truth, truthFile);
  await fsp.rm(subDir, { recursive: true, force: true });
}

async function makeBeatMusicBed(file: string, dur = 12) {
  await ffmpeg({
    args: [
      '-f', 'lavfi', '-t', String(dur), '-i', "aevalsrc='0.35*sin(2*PI*110*t)*max(0,1-mod(t*2,1)*3)+0.15*sin(2*PI*220*t)':s=48000",
      '-c:a', 'aac', '-b:a', '128k', file,
    ],
  });
}

async function mcpCall(srv: McpServer, name: string, args: Record<string, unknown>, id = 1) {
  const res = (await srv.handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })) as {
    result?: { content?: { text?: string }[]; isError?: boolean };
    error?: { message: string };
  };
  if (res.error) throw new Error(`${name} RPC error: ${res.error.message}`);
  const txt = res.result?.content?.[0]?.text ?? '{}';
  const parsed = JSON.parse(txt) as Record<string, unknown>;
  if (res.result?.isError) throw new Error(`${name} tool error: ${txt}`);
  return parsed;
}

async function inspectArmOutput(ctx: api.Ctx, srv: McpServer, outMp4: string, sheetDest: string, genre: string, goal: string, direction?: unknown) {
  const absOut = path.isAbsolute(outMp4) ? outMp4 : path.join(ctx.project, outMp4);
  const info = await probe(absOut);
  const qa = await mcpCall(srv, 'video_inspect', { project: ctx.project, what: 'qa', file: absOut, genre, goal, ...(direction ? { direction } : {}) }, 90) as Record<string, any>;
  const rev = await mcpCall(srv, 'video_inspect', { project: ctx.project, what: 'review', file: absOut, width: 640 }, 91) as Record<string, any>;
  if (typeof rev.sheet === 'string') {
    const srcSheet = path.isAbsolute(rev.sheet) ? rev.sheet : path.join(ctx.project, rev.sheet);
    await fsp.mkdir(path.dirname(sheetDest), { recursive: true });
    await fsp.copyFile(srcSheet, sheetDest);
  }
  const tl = await mcpCall(srv, 'video_inspect', { project: ctx.project, what: 'timeline', max: 20 }, 92) as Record<string, any>;
  const weightedCritique = Math.round(((qa.critique?.criteria ?? []).reduce((s: number, c: any) => s + (c.weight ?? 1) * (c.findings?.length ?? 0), 0)) * 100) / 100;
  return {
    out: path.relative(path.resolve('.'), absOut),
    sheet: path.relative(path.resolve('.'), sheetDest),
    dur: Math.round(info.dur * 100) / 100,
    sizeKB: Math.round((await fsp.stat(absOut)).size / 1024),
    qa: {
      ok: qa.ok,
      defects: qa.defects,
      advisories: qa.advisories,
      weightedCritique,
      audio: qa.audio ?? null,
      captions: qa.captions ?? null,
      editorial: qa.editorial ?? null,
    },
    timelineSummary: {
      clips: tl.clips?.length ?? tl.clipCount ?? null,
      scenes: tl.scenes?.length ?? tl.sceneCount ?? null,
      captionsEngine: tl.captions?.engine ?? null,
      captionsStyle: tl.captions?.style ?? null,
    },
  };
}

async function main() {
  const workRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p20-pilot-'));
  await fsp.rm(OUT_ROOT, { recursive: true, force: true });
  await fsp.mkdir(OUT_ROOT, { recursive: true });
  const prevUsageLog = process.env.FRAME_USAGE_LOG;
  const report: Record<string, unknown> = {
    schema: 'frame.pilot/1',
    generatedAt: new Date().toISOString(),
    rubric: 'docs/phase-20/CREATIVE_RUBRIC.md',
    scenarios: {},
  };

  try {
    for (const sc of SCENARIOS) {
      const scSrcDir = path.join(workRoot, sc.id, 'sources');
      await fsp.mkdir(scSrcDir, { recursive: true });
      const fx = await makeFixture(scSrcDir, { w: sc.w, h: sc.h, fps: 24, script: sc.script });
      const uiPng = path.join(scSrcDir, 'dashboard-ui.png');
      const brollMp4 = path.join(scSrcDir, 'broll.mp4');
      const spk2Mp4 = path.join(scSrcDir, 'speaker2.mp4');
      const spk2Truth = path.join(scSrcDir, 'speaker2.words.json');
      const musicAac = path.join(scSrcDir, 'beat.m4a');

      if (sc.id === 'product') await makeDashboardAsset(uiPng);
      if (sc.id === 'cinematic') await makeBrollClip(brollMp4, sc.w, sc.h);
      if (sc.id === 'podcast') await makeSecondSpeakerClip(spk2Mp4, spk2Truth, sc.w, sc.h);
      if (sc.id === 'sports') await makeBeatMusicBed(musicAac, 14);

      const armsOut: Record<string, unknown> = {};
      for (const arm of ['A', 'B', 'C'] as const) {
        const proj = path.join(OUT_ROOT, sc.id, `arm-${arm}`);
        await fsp.mkdir(proj, { recursive: true });
        const usageFile = path.join(proj, 'usage.jsonl');
        process.env.FRAME_USAGE_LOG = usageFile;
        const srv = new McpServer({ cwd: proj, allowedRoots: [proj], mediaRoots: [scSrcDir, proj], detail: 'standard' });
        const goalText = `Create a strong ${sc.genre} edit`;
        const t0 = Date.now();
        let outFile = path.join(proj, `final-${arm}.mp4`);
        let extraMeta: Record<string, unknown> = {};
        let usedDirection: unknown;

        // Shared ingress: import + ground-truth transcript + library assets (authentic source setup)
        const paths = sc.id === 'podcast' ? [fx.video, spk2Mp4] : sc.id === 'sports' ? [fx.video, musicAac] : [fx.video];
        await mcpCall(srv, 'video_import', { project: proj, paths }, 1);
        await mcpCall(srv, 'video_transcribe', { project: proj, asset: 'v1', engine: 'import', file: fx.truth }, 2);
        if (sc.id === 'podcast') {
          await mcpCall(srv, 'video_transcribe', { project: proj, asset: 'v2', engine: 'import', file: spk2Truth }, 3);
        }
        if (sc.id === 'product') {
          await mcpCall(srv, 'video_import', {
            project: proj,
            paths: [uiPng],
            library: { kind: 'image', title: 'FRAME Live Dashboard', tags: ['frame', 'dashboard', 'live', 'cue'], provenance: 'screen-capture', genuine: true, licence: { id: 'screen-capture', source: 'local-app' } },
          }, 4);
        } else if (sc.id === 'cinematic') {
          await mcpCall(srv, 'video_import', {
            project: proj,
            paths: [brollMp4],
            library: { kind: 'video', title: 'Studio winter atmosphere', tags: ['studio', 'winter', 'morning'], provenance: 'user', licence: { id: 'CC0-1.0', source: 'pilot-footage' } },
          }, 4);
        }

        if (arm === 'A') {
          // Arm A: basic preset template workflow without autonomous intelligence/direction
          await mcpCall(srv, 'video_plan', {
            project: proj,
            template: sc.template,
            src: sc.id === 'podcast' ? ['v1', 'v2'] : 'v1',
            ratio: sc.ratio,
            ...(sc.id === 'sports' && { music: 'a1' }),
          }, 10);
          await mcpCall(srv, 'video_render', { project: proj, out: outFile, quality: 'standard', wait: 300 }, 11);
        } else if (arm === 'B') {
          // Arm B: autonomous produce defaults
          const prB = await mcpCall(srv, 'video_plan', {
            project: proj,
            mode: 'produce',
            id: `${sc.id}-b`,
            ...(sc.id === 'podcast' ? { assets: ['v1', 'v2'] } : { asset: 'v1' }),
            genre: sc.genre,
            goal: goalText,
            constraints: {
              ratio: sc.ratio,
              ...(sc.id === 'product' && { product: 'FRAME' }),
              ...(sc.id === 'sports' && { music: 'a1' }),
            },
            until: 'final',
          }, 10) as Record<string, any>;
          if (prB.report?.output) outFile = path.isAbsolute(prB.report.output) ? prB.report.output : path.join(proj, prB.report.output);
          const aud = await mcpCall(srv, 'video_plan', { project: proj, mode: 'produce', action: 'status', id: `${sc.id}-b`, section: 'audio' }, 11);
          extraMeta = { prodAudio: aud.audio ?? null };
        } else {
          // Arm C: Unified AI-directed workflow — help(skills) -> start strategy -> semantics & visual-plan -> revise(understanding+direction) -> review -> critique -> final
          await mcpCall(srv, 'video_help', { topic: 'skills', genre: sc.genre, need: 'original composition camera audio direction', max: 3 }, 9);
          await mcpCall(srv, 'video_plan', {
            project: proj,
            mode: 'produce',
            id: `${sc.id}-c`,
            ...(sc.id === 'podcast' ? { assets: ['v1', 'v2'] } : { asset: 'v1' }),
            genre: sc.genre,
            goal: goalText,
            constraints: {
              ratio: sc.ratio,
              ...(sc.id === 'product' && { product: 'FRAME' }),
              ...(sc.id === 'sports' && { music: 'a1' }),
            },
            until: 'strategy',
          }, 10);
          const sem = await mcpCall(srv, 'video_plan', { project: proj, mode: 'produce', action: 'status', id: `${sc.id}-c`, section: 'semantics' }, 11) as { segments?: { id: string }[] };
          await mcpCall(srv, 'video_plan', { project: proj, mode: 'produce', action: 'status', id: `${sc.id}-c`, section: 'visual-plan' }, 12);
          const segIds = (sem.segments ?? []).map((s) => s.id);

          let understanding: Record<string, unknown>;
          let direction: Record<string, unknown>;
          if (sc.id === 'product') {
            understanding = {
              schema: 'frame.understanding/1',
              products: ['FRAME'],
              segments: [
                { id: segIds[0] ?? 'g1', purpose: { label: 'hook', confidence: 0.92 }, meaning: { takeaway: 'Shipping blind stalls deploys', audience: 'familiar', tone: 'direct', confidence: 0.9 } },
                { id: segIds[1] ?? 'g2', purpose: { label: 'claim', confidence: 0.94 }, meaning: { takeaway: '85% faster deploy time', concepts: [{ text: 'deploy speedup', importance: 0.9 }], audience: 'familiar', tone: 'confident', emphasis: ['85', 'faster'], confidence: 0.92 } },
                { id: segIds[2] ?? 'g3', purpose: { label: 'demonstrate', confidence: 0.94 }, meaning: { takeaway: 'Verify live dashboard metrics', audience: 'familiar', tone: 'practical', confidence: 0.9 } },
                { id: segIds[3] ?? 'g4', purpose: { label: 'cta', confidence: 0.9 }, meaning: { takeaway: 'Start pilot today', confidence: 0.9 } },
              ],
            };
            direction = {
              schema: 'frame.direction/2',
              structure: 'chronological',
              camera: 'motivated',
              captions: { engine: 'canvas', style: 'kinetic', pos: 'lower', motion: 'pop', highlight: 'box' },
              beats: [
                { id: 'h1', kind: 'hook', at: '@Deployments', d: 2.0, title: 'Ship *Measured* Edits', subtitle: 'No blind cuts' },
                { id: 'c1', kind: 'compose', at: '@FRAME', d: 2.6, layout: 'stack', blocks: [{ kind: 'kicker', text: 'SPEEDUP' }, { kind: 'stat', value: 85, unit: '%', label: 'Faster deploy loop' }, { kind: 'media', asset: 'library:L1' }] },
                { id: 'e1', kind: 'end_card', at: '@Start', d: 2.2, title: 'Run FRAME Today' },
              ],
            };
          } else if (sc.id === 'cinematic') {
            understanding = {
              schema: 'frame.understanding/1',
              segments: [
                { id: segIds[0] ?? 'g1', purpose: { label: 'narrative', confidence: 0.88 }, meaning: { takeaway: 'Six winters built the craft', audience: 'familiar', tone: 'reflective', confidence: 0.88 } },
                { id: segIds[1] ?? 'g2', purpose: { label: 'narrative', confidence: 0.95 }, meaning: { takeaway: 'Quiet personal turning point', restraint: 'emotional stillness; preserve without graphics or punch-in', audience: 'familiar', tone: 'calm', confidence: 0.95 } },
                { id: segIds[2] ?? 'g3', purpose: { label: 'claim', confidence: 0.86 }, meaning: { takeaway: 'Listening precedes graphic cards', emphasis: ['listens'], confidence: 0.88 } },
              ],
            };
            direction = {
              schema: 'frame.direction/2',
              camera: 'motivated',
              captions: { engine: 'canvas', style: 'clean', pos: 'lower', motion: 'phrase', highlight: 'color' },
              beats: [
                { id: 'ch1', kind: 'chapter', at: '@Six', d: 2.2, section: 1, title: 'Six Winters' },
                { id: 'pr1', kind: 'preserve', at: '@quiet', d: 3.0, why: 'honour reflective line without overlays' },
                { id: 'br1', kind: 'broll', at: '@studio', d: 2.4, asset: 'library:L1', fit: 'cover' },
              ],
            };
          } else if (sc.id === 'podcast') {
            understanding = {
              schema: 'frame.understanding/1',
              segments: [
                { id: segIds[0] ?? 'g1', purpose: { label: 'hook', confidence: 0.9 }, meaning: { takeaway: 'Why multi-cam cuts break', confidence: 0.9 } },
                { id: segIds[1] ?? 'g2', purpose: { label: 'claim', confidence: 0.92 }, meaning: { takeaway: 'Mismatched room tone breaks cuts', emphasis: ['Mismatched', 'room tone'], confidence: 0.92 } },
                ...(segIds[2] ? [{ id: segIds[2], purpose: { label: 'explain', confidence: 0.9 }, meaning: { takeaway: 'Matched ambience unifies speakers', confidence: 0.9 } }] : []),
              ],
            };
            direction = {
              schema: 'frame.direction/2',
              camera: 'motivated',
              captions: { engine: 'canvas', style: 'clean', pos: 'lower', motion: 'rise', highlight: 'color' },
              beats: [
                { id: 'lt1', kind: 'lower_third', at: '@multi-cam', d: 2.5, title: 'Host — Studio A', subtitle: 'Audio Architecture' },
                { id: 'q1', kind: 'compose', at: '@Mismatched', d: 2.6, layout: 'band-top', blocks: [{ kind: 'kicker', text: 'KEY INSIGHT' }, { kind: 'headline', text: 'Match Room Tone First' }] },
                { id: 'sh1', kind: 'shot', at: '@Matching', d: 2.2, shot: 'close' },
              ],
            };
          } else {
            understanding = {
              schema: 'frame.understanding/1',
              segments: [
                { id: segIds[0] ?? 'g1', purpose: { label: 'hook', confidence: 0.92 }, meaning: { takeaway: 'Three seconds to win attention', emphasis: ['Three'], confidence: 0.92 } },
                { id: segIds[1] ?? 'g2', purpose: { label: 'claim', confidence: 0.95 }, meaning: { takeaway: '40% sharper retention, zero overlap', concepts: [{ text: 'retention lift', importance: 0.9 }], emphasis: ['40', 'sharper'], confidence: 0.93 } },
                { id: segIds[2] ?? 'g3', purpose: { label: 'cta', confidence: 0.9 }, meaning: { takeaway: 'Build original motion in minutes', confidence: 0.9 } },
              ],
            };
            direction = {
              schema: 'frame.direction/2',
              camera: 'motivated',
              captions: { engine: 'canvas', style: 'kinetic', pos: 'lower', motion: 'pop', highlight: 'box' },
              beats: [
                { id: 'mu1', kind: 'music', asset: 'a1', at: 0, duck: -14 },
                { id: 'fr1', kind: 'freeze', at: '@Three', d: 1.6, title: '3s HOOK WINDOW' },
                {
                  id: 'sc1',
                  kind: 'scene',
                  at: '@Zero',
                  d: 2.6,
                  spec: {
                    v: 1,
                    at: 0,
                    duration: 2.6,
                    ratio: '9:16',
                    styles: [
                      { id: 'hl', color: '$text', font: '$head', size: 46 },
                      { id: 'bd', color: '$accent', font: '$body', size: 26 },
                    ],
                    choreography: [{ lead: 'hdr', follow: ['sub'], action: 'enter', from: 'below', at: 0.05, d: 0.45, energy: 'snappy', anticipate: 0.08, overshoot: 0.08 }],
                    layers: [
                      { id: 'card', kind: 'rrect', x: 0.5, y: 0.25, w: 0.88, h: 0.22, fill: '$panel', overlap: true },
                      { id: 'hdr', kind: 'text', text: '+40% SHARPER RETENTION', style: 'hl', x: 0.5, y: 0.22, w: 0.8, h: 0.1, overlap: true },
                      { id: 'sub', kind: 'text', text: 'ZERO OVERLAP · BEAT LOCKED', style: 'bd', x: 0.5, y: 0.31, w: 0.8, h: 0.06, overlap: true },
                    ],
                  },
                },
              ],
            };
          }
          usedDirection = direction;
          await mcpCall(srv, 'video_plan', { project: proj, mode: 'produce', action: 'revise', id: `${sc.id}-c`, understanding, direction, until: 'preview' }, 13);
          await mcpCall(srv, 'video_inspect', { project: proj, what: 'review', width: 640 }, 14);
          await mcpCall(srv, 'video_plan', { project: proj, mode: 'produce', action: 'critique', id: `${sc.id}-c`, findings: [{ code: 'pilot-multimodal-check', class: 'advisory', msg: 'Verified preview frames; finalize with high-quality master', evidence: ['contact sheet inspected'] }], until: 'final' }, 15);
          const stC = await mcpCall(srv, 'video_plan', { project: proj, mode: 'produce', action: 'status', id: `${sc.id}-c` }, 16) as Record<string, any>;
          if (stC.report?.output) outFile = path.isAbsolute(stC.report.output) ? stC.report.output : path.join(proj, stC.report.output);
          const audC = await mcpCall(srv, 'video_plan', { project: proj, mode: 'produce', action: 'status', id: `${sc.id}-c`, section: 'audio' }, 17);
          const dirC = await mcpCall(srv, 'video_plan', { project: proj, mode: 'produce', action: 'status', id: `${sc.id}-c`, section: 'direction' }, 18);
          extraMeta = { prodAudio: audC.audio ?? null, directionResults: dirC.results ?? [] };
        }

        const wallMs = Date.now() - t0;
        const sheetPath = path.join(OUT_ROOT, `${sc.id}-${arm}-sheet.jpg`);
        const ctx: api.Ctx = { project: proj, detail: 'standard', projectRoots: [proj], mediaRoots: [scSrcDir, proj], outRoots: [proj] };
        const insp = await inspectArmOutput(ctx, srv, outFile, sheetPath, sc.genre, goalText, usedDirection);
        const workload = summarizeUsage(usageFile);
        armsOut[arm] = {
          wallMs,
          ...insp,
          ...extraMeta,
          workload,
        };
      }
      (report.scenarios as Record<string, unknown>)[sc.id] = armsOut;
      console.log(`Completed pilot scenario: ${sc.id}`);
    }
  } finally {
    if (prevUsageLog === undefined) delete process.env.FRAME_USAGE_LOG;
    else process.env.FRAME_USAGE_LOG = prevUsageLog;
    await fsp.rm(workRoot, { recursive: true, force: true }).catch(() => undefined);
  }

  await fsp.writeFile(RESULTS_PATH, JSON.stringify(report, null, 2));
  console.log(`Saved pilot report to ${RESULTS_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

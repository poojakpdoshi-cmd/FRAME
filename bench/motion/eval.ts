/**
 * Movement check evaluation: `node bench/motion/eval.ts [--json]`. Renders nothing; makes a few small test clips with
 * ffmpeg (320x180, 8 s) whose movements are known to the frame.
 *
 * A simulated video-watching agent reports each clip's movements the way such reports go wrong: times off by 0.1 to
 * 0.6 s, one movement left out, and movements that never happened (in a still stretch, and in the middle of a steady
 * one). FRAME's check (the real code path: decode around each report, measure, verdict) then runs on every report.
 *
 * It measures, against the known times:
 *  - timing: the agent's error and the error after FRAME's check, mean and share within 2 frames;
 *  - real movements wrongly contradicted (false rejections);
 *  - made-up movements: contradicted, left as the agent's word, or wrongly confirmed (false acceptances);
 *  - tracks: a true track confirmed, a mirrored one contradicted;
 *  - cost: milliseconds per checked report.
 * Writes bench/results/motion.json. The simulated agent is seeded: the same numbers every run.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpegInfo, ffmpeg } from '../../packages/media/src/ffmpeg.ts';
import { checkMovement } from '../../packages/media/src/movement.ts';
import type { MotionCheck, MotionKind, MotionVerdict } from '../../packages/core/src/motion.ts';

const FPS = 30, DUR = 8, W = 320, H = 180;
interface Truth { t: number; kind: MotionKind }
interface Clip { id: string; filter: string; audio: string; truth: Truth[]; fakes: Truth[]; track?: { t: number; x: number; y: number }[] }

// A white 24 px box crossing a black frame between a and b seconds (centre x from 0.2 to 0.8 of the width).
const cross = (a: number, b: number, y = 78) => `overlay=x='if(lt(t,${a}),52,if(lt(t,${b}),52+(t-${a})*${(192 / (b - a)).toFixed(3)},244))':y=${y}:eval=frame`;
const flash = (t: number) => `drawbox=x=0:y=0:w=${W}:h=${H}:color=white:t=fill:enable='eq(n,${Math.round(t * FPS)})'`;
const click = (ts: number[]) => `aevalsrc='${ts.map((t) => `between(t,${t},${t + 0.03})`).join('+') || '0'}*sin(2*PI*1000*t)':s=48000:d=${DUR}`;
const silence = `aevalsrc='0':s=48000:d=${DUR}`;
const boxTrack = (a: number, b: number) => [a, (a + b) / 2, b].map((t) => ({ t, x: 0.2 + ((t - a) / (b - a)) * 0.6, y: 0.5 }));

const CLIPS: Clip[] = [
  { id: 'cross-and-hit', filter: `[0][1]${cross(1.5, 3.5)},${flash(5)}`, audio: click([5]),
    truth: [{ t: 1.5, kind: 'start-move' }, { t: 3.5, kind: 'stop-move' }, { t: 5, kind: 'impact' }],
    fakes: [{ t: 6.6, kind: 'point' }, { t: 2.5, kind: 'impact' }], track: boxTrack(1.5, 3.5) },
  { id: 'two-crossings', filter: `[0][1]${cross(1, 2.2)}[a];[a][2]${cross(4.5, 6, 118)}`, audio: click([]),
    truth: [{ t: 1, kind: 'start-move' }, { t: 2.2, kind: 'stop-move' }, { t: 4.5, kind: 'start-move' }, { t: 6, kind: 'stop-move' }],
    fakes: [{ t: 3.3, kind: 'gesture' }, { t: 5.2, kind: 'still' }], track: boxTrack(1, 2.2) },
  { id: 'sound-only', filter: '[0]null', audio: click([2, 5.5]),
    truth: [{ t: 2, kind: 'impact' }, { t: 5.5, kind: 'impact' }],
    fakes: [{ t: 3.8, kind: 'look' }, { t: 7, kind: 'impact' }] },
  { id: 'flash-only', filter: `[0]${flash(3)},${flash(6)}`, audio: silence,
    truth: [{ t: 3, kind: 'peak' }, { t: 6, kind: 'peak' }],
    fakes: [{ t: 1.2, kind: 'turn' }, { t: 4.5, kind: 'reach' }] },
  { id: 'still-then-cross', filter: `[0][1]${cross(4, 6)}`, audio: click([]),
    truth: [{ t: 2, kind: 'still' }, { t: 4, kind: 'start-move' }, { t: 6, kind: 'stop-move' }],
    fakes: [{ t: 1, kind: 'enter' }, { t: 5, kind: 'impact' }] },
];

// The simulated agent: seeded, so every run reports the same.
let seed = 20261216;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const offset = () => (rnd() < 0.5 ? -1 : 1) * Math.round((0.1 + rnd() * 0.5) * 100) / 100;

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const mean = (xs: number[]) => (xs.length ? r3(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
const share = (xs: boolean[]) => (xs.length ? Math.round((xs.filter(Boolean).length / xs.length) * 100) / 100 : 0);
const TWO = 2 / FPS + 1e-6;

const ff = (await ffmpegInfo()).ffmpeg;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-motion-bench-'));
const real: { clip: string; kind: string; truth: number; reported: number; check: MotionCheck }[] = [];
const fake: { clip: string; kind: string; t: number; check: MotionCheck }[] = [];
const tracks: { clip: string; which: 'true' | 'mirrored'; verdict: string; agree?: number }[] = [];
let omitted = 0, checkedMs = 0, checked = 0;
try {
  for (const c of CLIPS) {
    const file = path.join(tmp, `${c.id}.mp4`);
    await ffmpeg({ args: ['-v', 'error', '-f', 'lavfi', '-i', `color=black:${W}x${H}:r=${FPS}:d=${DUR}`, '-f', 'lavfi', '-i', `color=white:24x24:r=${FPS}:d=${DUR}`, '-f', 'lavfi', '-i', `color=white:24x24:r=${FPS}:d=${DUR}`,
      '-f', 'lavfi', '-i', c.audio, '-filter_complex', `${c.filter}[out]`, '-map', '[out]', '-map', '3:a', '-t', String(DUR), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', file] });
    // One true movement goes unreported (the agent missed it); the rest come back a little off.
    const skip = Math.floor(rnd() * c.truth.length);
    omitted++;
    const reports = c.truth.flatMap((tr, i) => (i === skip ? [] : [{ tr, t: Math.max(0.05, r3(tr.t + offset())) }]));
    const events: { t: number; kind: MotionKind; check?: MotionCheck }[] = [...reports.map((x) => ({ t: x.t, kind: x.tr.kind })), ...c.fakes.map((x) => ({ t: x.t, kind: x.kind }))];
    const trs: { what: string; keys: { t: number; x: number; y: number }[]; check?: { verdict: MotionVerdict; agree?: number; why: string } }[] = c.track ? [{ what: 'box', keys: c.track }, { what: 'mirror', keys: c.track.map((k) => ({ ...k, x: 1 - k.x, y: 1 - k.y })) }] : [];
    const t0 = performance.now();
    await checkMovement(ff, { file, fps: FPS, audio: true, dur: DUR }, events, trs);
    checkedMs += performance.now() - t0; checked += events.length;
    reports.forEach((x, i) => real.push({ clip: c.id, kind: x.tr.kind, truth: x.tr.t, reported: x.t, check: events[i]!.check! }));
    c.fakes.forEach((x, i) => fake.push({ clip: c.id, kind: x.kind, t: x.t, check: events[reports.length + i]!.check! }));
    if (trs.length) tracks.push({ clip: c.id, which: 'true', verdict: trs[0]!.check!.verdict, ...(trs[0]!.check!.agree !== undefined && { agree: trs[0]!.check!.agree }) },
      { clip: c.id, which: 'mirrored', verdict: trs[1]!.check!.verdict, ...(trs[1]!.check!.agree !== undefined && { agree: trs[1]!.check!.agree }) });
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// A still has no instant: its report is right anywhere in the still stretch, and FRAME keeps its time.
const timed = real.filter((x) => x.kind !== 'still');
const after = (x: (typeof real)[number]) => (x.check.verdict === 'contradicted' ? x.reported : x.check.t);
const fakeOf = (v: string) => fake.filter((x) => x.check.verdict === v).length;
const out = {
  clips: CLIPS.length,
  reports: { real: real.length, omitted, madeUp: fake.length },
  timing: {
    events: timed.length,
    agentMeanError: mean(timed.map((x) => Math.abs(x.reported - x.truth))),
    frameMeanError: mean(timed.map((x) => Math.abs(after(x) - x.truth))),
    agentWithin2Frames: share(timed.map((x) => Math.abs(x.reported - x.truth) <= TWO)),
    frameWithin2Frames: share(timed.map((x) => Math.abs(after(x) - x.truth) <= TWO)),
    verdicts: Object.fromEntries(['confirmed', 'snapped', 'agent-only', 'contradicted'].map((v) => [v, timed.filter((x) => x.check.verdict === v).length])),
  },
  realContradicted: real.filter((x) => x.check.verdict === 'contradicted').length,
  madeUp: { contradicted: fakeOf('contradicted'), agentOnly: fakeOf('agent-only'), wronglyAccepted: fakeOf('confirmed') + fakeOf('snapped') },
  tracks: { trueConfirmed: tracks.filter((t) => t.which === 'true' && t.verdict === 'confirmed').length, mirroredContradicted: tracks.filter((t) => t.which === 'mirrored' && t.verdict === 'contradicted').length, pairs: tracks.length / 2 },
  msPerReport: Math.round(checkedMs / Math.max(1, checked)),
  results: [
    ...real.map((x) => ({ clip: x.clip, kind: x.kind, truth: x.truth, reported: x.reported, verdict: x.check.verdict, measured: x.check.t, why: x.check.why })),
    ...fake.map((x) => ({ clip: x.clip, kind: x.kind, madeUp: true, reported: x.t, verdict: x.check.verdict, why: x.check.why })),
    ...tracks,
  ],
};
fs.mkdirSync(path.join(import.meta.dirname, '..', 'results'), { recursive: true });
fs.writeFileSync(path.join(import.meta.dirname, '..', 'results', 'motion.json'), JSON.stringify(out, null, 2) + '\n');
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2));
else {
  const { results, ...head } = out;
  console.log(JSON.stringify(head, null, 2));
  for (const r of results) if ('verdict' in r && ((('madeUp' in r) && r.verdict !== 'contradicted') || (!('madeUp' in r) && 'truth' in r && r.verdict === 'contradicted'))) console.log('  check:', JSON.stringify(r));
}

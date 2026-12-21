import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { blockMeans, medianBlocks, occlusionEdges, occlusionFraction, settleTimes, takeEdges, type OcclPoint, type TrackPoint } from '../src/settle.ts';
import { ffmpegInfo } from '../src/ffmpeg.ts';
import { run } from '../src/exec.ts';

// 15 samples a second over 3 s; x in frame widths.
const track = (from: number, xAt: (t: number) => number): TrackPoint[] =>
  Array.from({ length: 45 }, (_, k) => { const t = from + k / 15; return { t, x: xAt(t), y: 0 }; });
// Talking sway as measured on real takes: about 0.04 frame widths a second at most.
const sway = (t: number) => 0.01 * Math.sin(t * 4);

test('a take that starts steady has no head edge; talking sway is not a camera move', () => {
  const e = settleTimes(track(0, sway), track(7, sway), 10);
  assert.deepEqual([e.head, e.headMove, e.tail, e.tailMove], [0, 0, 10, 0]);
});

test('the recording starting: the frame swings into place, then the speaker talks', () => {
  // 0.2 frame widths of movement over the first 0.8 s (the arm reaching back, the phone settling), then sway.
  const e = settleTimes(track(0, (t) => (t < 0.8 ? 0.2 * (1 - t / 0.8) : 0) + sway(t)), track(7, sway), 10);
  assert.ok(e.head >= 0.7 && e.head <= 0.95, `head ${e.head}`);
  assert.ok(e.headMove > 0.15, `move ${e.headMove}`);
});

test('a take that is still for a moment and then swings is steady only after the swing', () => {
  const x = (t: number) => (t < 0.4 ? 0.13 : t < 1.2 ? 0.13 * (1 - (t - 0.4) / 0.8) : 0) + sway(t) * 0.3;
  const e = settleTimes(track(0, x), track(7, sway), 10);
  assert.ok(e.head >= 1.1 && e.head <= 1.35, `head ${e.head}`);
});

test('a late move is the speaker, not the recording starting', () => {
  const x = (t: number) => (t > 2 && t < 2.6 ? 0.1 * (t - 2) / 0.6 : t >= 2.6 ? 0.1 : 0);
  assert.equal(settleTimes(track(0, x), track(7, sway), 10).head, 0);
});

test('reaching for the camera at the end: steady until the move begins', () => {
  const x = (t: number) => (t > 9.2 ? 0.25 * (t - 9.2) / 0.8 : 0) + sway(t);
  const e = settleTimes(track(0, sway), track(7, x), 10);
  assert.ok(e.tail >= 9.05 && e.tail <= 9.3, `tail ${e.tail}`);
  assert.ok(e.tailMove > 0.15);
});

// Occlusion readings: 15 samples a second, f = fraction of the frame that differs from the steady picture.
const occ = (from: number, to: number, fAt: (t: number) => number): OcclPoint[] =>
  Array.from({ length: Math.round((to - from) * 15) }, (_, k) => { const t = from + k / 15; return { t, f: fAt(t) }; });
const talk = (t: number) => 0.1 + 0.06 * Math.sin(t * 7);

test('occlusion: talking only is no edge', () => {
  const e = occlusionEdges(occ(0, 5, talk), occ(5, 10, talk), 10);
  assert.deepEqual(e, { head: 0, tail: 10, headOccl: 0, tailOccl: 0 });
});

test('occlusion: the reach to press record ends when the picture is steady again', () => {
  const f = (t: number) => (t < 0.8 ? 0.7 : t < 1.3 ? 0.7 - 0.65 * (t - 0.8) / 0.5 : 0.05);
  const e = occlusionEdges(occ(0, 5, f), occ(5, 10, talk), 10);
  assert.ok(e.head >= 1.2 && e.head <= 1.45, `head ${e.head}`);
  assert.ok(Math.abs(e.headOccl - 0.7) < 0.01, `occl ${e.headOccl}`);
  assert.equal(e.tail, 10);
});

test('occlusion: a hand near the lens with a brief gap is one run', () => {
  const f = (t: number) => (t < 0.5 ? 0.6 : t < 0.7 ? 0.1 : t < 1.0 ? 0.6 : 0.05);
  const e = occlusionEdges(occ(0, 5, f), occ(5, 10, talk), 10);
  assert.ok(e.head >= 1.0 && e.head <= 1.2, `head ${e.head}`);
});

test('occlusion: a gesture that starts late is the speaker', () => {
  const f = (t: number) => (t >= 1.5 && t < 2.0 ? 0.6 : 0.05);
  assert.equal(occlusionEdges(occ(0, 5, f), occ(5, 10, talk), 10).head, 0);
});

test('occlusion: the reach to stop recording', () => {
  const f = (t: number) => (t < 8.8 ? 0.05 : 0.8 * (t - 8.8) / 1.2);
  const e = occlusionEdges(occ(0, 5, talk), occ(5, 10, f), 10);
  assert.ok(e.tail >= 8.9 && e.tail <= 9.15, `tail ${e.tail}`);
  assert.ok(e.tailOccl > 0.7, `occl ${e.tailOccl}`);
  assert.equal(e.head, 0);
});

test('occlusion: the camera settling at the start (up to 0.25) is not an occluder', () => {
  const f = (t: number) => Math.max(0.05, 0.25 * (1 - t / 0.8));
  const e = occlusionEdges(occ(0, 5, f), occ(5, 10, talk), 10);
  assert.deepEqual([e.head, e.headOccl], [0, 0]);
});

test('occlusionFraction: identical is 0, half the frame brighter is about half', () => {
  const w = 16, h = 16;
  const a = new Uint8Array(w * h).map((_, i) => 80 + (i % 5));
  const ref = blockMeans(a, w, h);
  assert.equal(occlusionFraction(a, ref, w, h), 0);
  assert.equal(occlusionFraction(a, medianBlocks([ref, ref, ref]), w, h), 0);
  const b = a.slice();
  for (let i = 0; i < (w * h) / 2; i++) b[i] = b[i]! + 60;
  assert.ok(Math.abs(occlusionFraction(b, ref, w, h) - 0.5) < 0.01);
});

test('takeEdges: a large box over the lens at both ends of a clip (ffmpeg)', async (t) => {
  let ff: string | undefined;
  try { ff = (await ffmpegInfo()).ffmpeg; } catch { ff = undefined; }
  if (!ff) { t.skip('ffmpeg not available'); return; }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-settle-'));
  try {
    const out = path.join(dir, 'box.mp4');
    const box = "drawbox=x=15:y=30:w=150:h=260:color=black:t=fill:enable='lt(t,1)+gt(t,8)'";
    await run(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=180x320:r=15:d=9', '-vf', `geq=lum='128+70*sin(X/6)*sin(Y/8)':cb=128:cr=128,${box}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out]);
    const e = await takeEdges(ff, out, 9);
    assert.equal(e.v, 2);
    assert.ok(e.head >= 1.0 && e.head <= 1.6, `head ${e.head}`);
    assert.ok(e.tail <= 8.0 && e.tail >= 7.4, `tail ${e.tail}`);
    assert.ok(e.headMove > 0 && e.tailMove > 0);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

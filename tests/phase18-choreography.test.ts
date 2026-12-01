/**
 * Motion choreography (#98) measured on ENCODED frames: a white lead card and two followers (red, green) enter from
 * below as one phrase whose arrival lands on the spoken word "now". Tracking each card's centroid frame by frame:
 * the lead rises monotonically, passes its rest position (overshoot), settles exactly at rest and stays there; it
 * arrives on the word; followers start later, overshoot more (follow-through) and settle later; nothing clips.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { ffmpeg, ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';
import { timelineWords } from '../packages/core/src/index.ts';

const W = 270, H = 480, FPS = 30;
const words = 'Watch these cards arrive right now and then settle down'.split(' ').map((w, i) => ({ w, s: 0.3 + i * 0.4, e: 0.3 + i * 0.4 + 0.32 }));

test('choreographed entrance: hierarchy, overshoot, follow-through, settle, landing on a word', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-choreo-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x101010:s=720x1280:r=30:d=6', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    const card = (id: string, x: number, fill: string) => ({ id, kind: 'rect', x, y: 0.5, w: 0.22, h: 0.12, fill, render: 'canvas' });
    const scene = { v: 1, at: 0, duration: 5.5, layers: [card('lead', 0.5, '#FFFFFF'), card('f1', 0.2, '#FF0000'), card('f2', 0.8, '#00FF00')],
      choreography: [{ lead: 'lead', follow: ['f1', 'f2'], from: 'below', at: '@now', land: true, d: 0.6, distance: 0.12, overshoot: 0.12, drag: 0.5, overlap: 0.5, energy: 'standard' }] };
    await api.edit(ctx, { ratio: '9:16', ops: [{ op: 'add', src: 'v1', in: 0, out: 6 }, { op: 'captions', style: 'none' }, { op: 'scene', spec: scene }] } as never);
    const out = path.join(dir, 'c.mp4');
    const r = await api.render(ctx, { out, wait: 300, quality: 'draft' } as never) as any;
    assert.equal(r.state, 'done', JSON.stringify(r));
    // Decode every frame once at analysis size.
    const raw = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-i', out, '-vf', `scale=${W}:${H}:flags=neighbor,format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * H * 3 * FPS * 7 });
    const n = Math.min(Math.floor(raw.length / (W * H * 3)), Math.round(5.5 * FPS) - 1); // frames inside the scene
    const cy = (f: number, m: (r: number, g: number, b: number) => boolean) => { let s = 0, c = 0; const o = f * W * H * 3; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = o + (y * W + x) * 3; if (m(raw[i]!, raw[i + 1]!, raw[i + 2]!)) { s += y; c++; } } return c > 40 ? s / c : NaN; };
    const isW = (r: number, g: number, b: number) => r > 200 && g > 200 && b > 200, isR = (r: number, g: number, b: number) => r > 200 && g < 60 && b < 60, isG = (r: number, g: number, b: number) => g > 200 && r < 60 && b < 60;
    const track = (m: typeof isW) => Array.from({ length: n }, (_, f) => cy(f, m));
    const L = track(isW), A = track(isR), B = track(isG);
    const rest = H * 0.5;
    const first = (ys: number[]) => ys.findIndex((y) => !Number.isNaN(y));
    const minY = (ys: number[]) => Math.min(...ys.filter((y) => !Number.isNaN(y)));
    const settledAt = (ys: number[]) => { for (let f = ys.length - 1; f >= 0; f--) if (Number.isNaN(ys[f]!) || Math.abs(ys[f]! - rest) > 1) return f + 1; return 0; };
    // Hierarchy: lead first, then f1, then f2.
    assert.ok(first(L) >= 0 && first(L) < first(A) && first(A) < first(B), `start order ${first(L)} ${first(A)} ${first(B)}`);
    // Lead rises monotonically from below to its overshoot (no jitter in intermediate frames).
    const fl = first(L), peak = L.indexOf(minY(L));
    for (let f = fl + 1; f <= peak; f++) assert.ok(L[f]! <= L[f - 1]! + 0.6, `monotonic rise at frame ${f}: ${L[f - 1]} → ${L[f]}`);
    // Overshoot: passes rest; followers overshoot more (follow-through).
    const ov = (ys: number[]) => rest - minY(ys);
    assert.ok(ov(L) > 2, `lead overshoot ${ov(L)}`);
    assert.ok(ov(A) > ov(L) && ov(B) > ov(L), `followers overshoot more: ${ov(L)} ${ov(A)} ${ov(B)}`);
    // Settles exactly at rest and stays: followers settle later than the lead.
    const sL = settledAt(L), sA = settledAt(A), sB = settledAt(B);
    assert.ok(sL < sA && sA <= sB && sB < n - FPS, `settle frames ${sL} ${sA} ${sB} of ${n}`);
    for (const ys of [L, A, B]) for (let f = sB; f < n; f++) assert.ok(Math.abs(ys[f]! - rest) <= 1, `stays at rest at frame ${f}`);
    // Lands on the word: the lead reaches its rest line (first crossing) on "now", within two frames.
    const tl = await (await api.openProject(dir, false)).timeline();
    const now = timelineWords(tl, { v1: words }).find((w) => w.w === 'now')!.s;
    const cross = L.findIndex((y, f) => f > fl && y <= rest);
    assert.ok(Math.abs(cross / FPS - now) <= 2 / FPS + 0.04, `arrival ${cross / FPS} s vs "now" ${now} s`);
    // No clipping: every card is fully inside the frame on every frame it is visible.
    for (const ys of [L, A, B]) for (const y of ys) if (!Number.isNaN(y)) assert.ok(y - H * 0.06 >= 0 && y + H * 0.06 <= H, 'inside the frame');
    if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir, JSON.stringify({ fl, peak, sL, sA, sB, cross, now }));
  } finally { if (!process.env.FRAME_KEEP_TEST_DIR) await rm(dir, { recursive: true, force: true }); }
});

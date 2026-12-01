/**
 * True backdrop blur (#130) on ENCODED frames: a translucent rounded panel with `backdrop` over a high-detail moving
 * checkerboard, compared with the same panel without it. Inside the panel the underlying pixels lose their fine detail
 * (the actual composite is blurred, not a decorative layer); outside it nothing changes; the panel moves and the blur
 * moves with it; the rounded corners keep the original pixels sharp.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { ffmpeg, ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';

const W = 360, H = 640;
async function gray(file: string, t: number) {
  const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=bilinear,format=gray`, '-f', 'rawvideo', '-'], { maxBytes: W * H + 16 });
  return new Uint8Array(b.buffer, b.byteOffset, W * H);
}
/** Mean absolute Laplacian (fine detail) and mean level in a box of frame fractions. */
function region(px: Uint8Array, x0: number, y0: number, x1: number, y1: number) {
  let hf = 0, lv = 0, n = 0;
  for (let y = Math.max(1, Math.floor(y0 * H)); y < Math.min(H - 1, y1 * H); y++) for (let x = Math.max(1, Math.floor(x0 * W)); x < Math.min(W - 1, x1 * W); x++) {
    const i = y * W + x; hf += Math.abs(4 * px[i]! - px[i - 1]! - px[i + 1]! - px[i - W]! - px[i + W]!); lv += px[i]!; n++;
  }
  return { hf: hf / n, lv: lv / n };
}
const diff = (a: Uint8Array, b: Uint8Array, x0: number, y0: number, x1: number, y1: number) => { let s = 0, n = 0; for (let y = Math.floor(y0 * H); y < y1 * H; y++) for (let x = Math.floor(x0 * W); x < x1 * W; x++) { s += Math.abs(a[y * W + x]! - b[y * W + x]!); n++; } return s / n; };

test('backdrop blur blurs the real composite under the panel, follows its motion, nothing else', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-glass-'));
  try {
    const src = path.join(dir, 'v.mp4');
    // A moving fine checkerboard defined by formula: detail everywhere, identical on every FFmpeg build (a built-in test
    // pattern's layout is not guaranteed across versions).
    await ffmpeg({ args: ['-f', 'lavfi', '-i', "nullsrc=s=720x1280:r=30:d=4,geq=lum='40+175*mod(floor((X+N*2)/8)+floor(Y/8)\\,2)':cb=128:cr=128,format=yuv420p", '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '12', '-c:a', 'aac', '-shortest', src] });
    const render = async (name: string, backdrop: boolean) => {
      const ctx: api.Ctx = { project: path.join(dir, name), detail: 'minimal', mediaRoots: [dir] };
      await api.importMedia(ctx, { paths: [src] });
      // The panel slides right by 0.15 of the frame between 1 s and 3 s.
      const panel = { id: 'glass', kind: 'rrect', x: 0.42, y: 0.4, w: 0.5, h: 0.22, radius: 40, fill: '#FFFFFF1F', overlap: true, render: 'canvas', keys: [{ t: 0, x: 0 }, { t: 1, x: 0 }, { t: 3, x: 0.15, e: 'smooth' }], ...(backdrop && { backdrop: { blur: 22, saturate: 1, brighten: 0 } }) };
      await api.edit(ctx, { ratio: '9:16', ops: [{ op: 'add', src: 'v1', in: 0, out: 4 }, { op: 'captions', style: 'none' }, { op: 'scene', spec: { v: 1, at: 0, duration: 3.9, layers: [panel] } }] } as never);
      const out = path.join(dir, `${name}.mp4`);
      const r = await api.render(ctx, { out, wait: 300, quality: 'standard' } as never) as any;
      assert.equal(r.state, 'done', JSON.stringify(r));
      return out;
    };
    const glass = await render('glass', true), plain = await render('plain', false);
    // At 0.5 s the panel spans x 0.17–0.67, y 0.29–0.51; at 3.5 s x 0.32–0.82.
    const inner = [0.24, 0.33, 0.6, 0.47] as const;
    const g0 = await gray(glass, 0.5), p0 = await gray(plain, 0.5);
    const gi = region(g0, ...inner), pi = region(p0, ...inner);
    assert.ok(gi.hf < pi.hf * 0.35, `fine detail under the glass collapses: ${gi.hf.toFixed(1)} vs ${pi.hf.toFixed(1)}`);
    assert.ok(Math.abs(gi.lv - pi.lv) < 18, `the level is preserved (blurred, not painted over): ${gi.lv.toFixed(0)} vs ${pi.lv.toFixed(0)}`);
    assert.ok(diff(g0, p0, 0.0, 0.62, 1.0, 0.95) < 1.5 && diff(g0, p0, 0.72, 0.0, 1.0, 0.25) < 1.5, 'outside the panel nothing changes');
    // Rounded corner: just inside the bounding box but outside the 40-px radius, pixels stay sharp.
    const corner = [0.172, 0.292, 0.19, 0.302] as const;
    assert.ok(region(g0, ...corner).hf > region(g0, ...inner).hf * 1.5, 'the corner outside the radius is not blurred');
    // The blur moves with the panel: the left strip it vacated is sharp again, the right strip it entered is blurred.
    const g1 = await gray(glass, 3.5), p1 = await gray(plain, 3.5);
    const vacated = [0.19, 0.33, 0.29, 0.47] as const, entered = [0.69, 0.33, 0.79, 0.47] as const;
    assert.ok(diff(g1, p1, ...vacated) < 2, `vacated area is the untouched picture again: ${diff(g1, p1, ...vacated).toFixed(2)}`);
    assert.ok(region(g1, ...entered).hf < region(p1, ...entered).hf * 0.4, 'entered area blurred');
    if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir);
  } finally { if (!process.env.FRAME_KEEP_TEST_DIR) await rm(dir, { recursive: true, force: true }); }
});

/**
 * Automatic graphics through the public production interface (audit #107/#132), verified on the ENCODED preview:
 * a spoken figure and a spoken list become scene compositions (no legacy ASS stat/icons presets on the timeline), the
 * composition is visible in the frame while the figure is on screen and absent before it, and a genre whose policy
 * allows no automatic graphics (podcast) still gets none.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg, ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';

const W = 270, H = 480;
async function rgb(file: string, t: number) {
  const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=neighbor,format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * H * 3 + 16 });
  return new Uint8Array(b.buffer, b.byteOffset, W * H * 3);
}
/** Share of pixels that are far from the flat 0x202020 source (graphics only: captions are off). */
const drawn = (px: Uint8Array) => { let n = 0; for (let i = 0; i < W * H; i++) if (Math.abs(px[i * 3]! - 32) + Math.abs(px[i * 3 + 1]! - 32) + Math.abs(px[i * 3 + 2]! - 32) > 30) n++; return n / (W * H); };

const W_ = (text: string, start: number) => text.split(' ').map((w, k) => ({ w, s: start + k * 0.38, e: start + k * 0.38 + 0.3 }));
const words = [
  ...W_('Editing by hand takes far too long.', 0.3),
  ...W_('This workflow is 90 percent faster than before.', 3.2),
  ...W_('It handles captions, graphics, audio, and colour.', 7.2),
  ...W_('That is the whole point of automation here.', 11.2),
];

async function project(dir: string) {
  const ctx: api.Ctx = { project: dir, detail: 'minimal' };
  const src = path.join(dir, 'v.mp4');
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x202020:s=720x1280:r=30:d=15', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=15', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
  await api.importMedia(ctx, { paths: [src] });
  const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
  return ctx;
}

test('automatic graphics are scene compositions, rendered on the encoded preview', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-autogfx-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx = await project(dir);
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16', captions: false } as never, until: 'preview' });
    const tl = await (await api.openProject(dir, false)).timeline();
    assert.ok(!tl.gfx.some((g) => ['stat', 'icons', 'keyword', 'title', 'cta'].includes(g.preset)), `no legacy automatic presets: ${tl.gfx.map((g) => g.preset)}`);
    const scenes = (tl.scenes ?? []).filter((s) => typeof s.spec.at === 'number');
    assert.ok(scenes.length >= 1, 'at least one automatic composition');
    // 14 s buys one graphic: the spoken list after seven static seconds needs it more than the figure (graphic-needs)
    const stat = scenes.find((s) => s.spec.layers.some((l) => (l as { text?: string }).text?.includes('captions')));
    assert.ok(stat, `the spoken list became a composition: ${JSON.stringify(scenes.map((s) => s.spec.layers.map((l) => l.id)))}`);
    const at = stat!.spec.at as number;
    const file = path.join(dir, 'renders', 'p-preview.mp4');
    const before = drawn(await rgb(file, Math.max(0.1, at - 0.6))), during = drawn(await rgb(file, at + Math.min(2.2, stat!.spec.duration * 0.75))); // once every item is in
    assert.ok(before < 0.01, `nothing drawn before the figure: ${before}`);
    assert.ok(during > 0.05, `the composition is visible on the encoded frame: ${during}`);
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir); else await rm(dir, { recursive: true, force: true }); }
});

test('a genre without automatic graphics (podcast) gets none, whatever they compile to', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-autogfx-pod-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx = await project(dir);
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'podcast', constraints: { ratio: '9:16', captions: false } as never, until: 'motion' });
    const tl = await (await api.openProject(dir, false)).timeline();
    assert.equal(tl.gfx.length + (tl.scenes ?? []).length, 0, JSON.stringify({ gfx: tl.gfx, scenes: (tl.scenes ?? []).map((s) => s.spec.layers.map((l) => l.id)) }));
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

/**
 * Canvas caption engine (audit #117) verified on ENCODED frames: words appear only once spoken (speech-locked), the
 * active-word pill sits on the word being spoken and is gone in a pause, and the ASS engine still renders when chosen.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { ffmpeg, ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';

const W = 540, H = 960;
async function frame(file: string, t: number): Promise<Uint8Array> {
  const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H},format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * H * 3 + 16 });
  return new Uint8Array(b.buffer, b.byteOffset, W * H * 3);
}
/** Pixels in the lower caption band that are bright (text) and that are the accent yellow (#FFD400 pill). */
function measure(px: Uint8Array): { bright: number; yellow: number } {
  let bright = 0, yellow = 0;
  for (let y = Math.floor(H * 0.55); y < Math.floor(H * 0.95); y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, r = px[i]!, g = px[i + 1]!, b = px[i + 2]!;
    if (r > 200 && g > 200 && b > 200) bright++;
    if (r > 200 && g > 160 && g < 235 && b < 80) yellow++;
  }
  return { bright, yellow };
}

test('canvas captions: speech-locked word reveal and active-word highlight, verified on encoded frames', { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-caps-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=black:s=720x1280:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    // Four words spoken at 0.5, 1.0, 1.5 and 2.0 s (0.35 s each); a pause until 4.0 s; one more word.
    const words = [['Every', 0.5], ['frame', 1.0], ['matters', 1.5], ['today.', 2.0], ['Done.', 4.0]].map(([w, s]) => ({ w, s, e: (s as number) + 0.35 }));
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    await api.edit(ctx, { ratio: '9:16', ops: [{ op: 'add', src: 'v1', in: 0, out: 6 }, { op: 'captions', style: 'kinetic', engine: 'canvas', motion: 'pop', highlight: 'box', accent: '#FFD400', maxWords: 4 }] } as never);
    const out = path.join(dir, 'c.mp4');
    const r = await api.render(ctx, { out, wait: 300, quality: 'draft' } as never) as { state: string };
    assert.equal(r.state, 'done', JSON.stringify(r));
    const at = async (t: number) => measure(await frame(out, t));
    const before = await at(0.3), first = await at(0.75), three = await at(1.7), pause = await at(3.7);
    assert.ok(before.bright < 50 && before.yellow < 50, `nothing before the first word: ${JSON.stringify(before)}`);
    assert.ok(first.yellow > 300, `active-word pill while "Every" is spoken: ${JSON.stringify(first)}`);
    assert.ok(three.bright > first.bright * 1.3, `more words visible once spoken (speech-locked reveal): ${first.bright} → ${three.bright}`);
    assert.ok(three.yellow > 300, `pill follows the spoken word: ${JSON.stringify(three)}`);
    assert.ok(pause.yellow < 50 && pause.bright < 50, `nothing on screen in the pause after the page hold: ${JSON.stringify(pause)}`);

    // The legacy ASS engine remains available through the same op.
    await api.edit(ctx, { ops: [{ op: 'captions', engine: 'ass' }] } as never);
    const out2 = path.join(dir, 'a.mp4');
    assert.equal((await api.render(ctx, { out: out2, wait: 300, quality: 'draft' } as never) as { state: string }).state, 'done');
    assert.ok((await at.call(null, 0.75)).bright >= 0 && measure(await frame(out2, 0.75)).bright > 50, 'ASS captions still burn in');
  } finally { if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir); else await rm(dir, { recursive: true, force: true }); }
});

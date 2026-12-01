/**
 * Section changes inside continuous speech (audit #100), through the public production interface, verified on the
 * ENCODED preview: the take stays one uncut clip, the framing steps to 1.2× at the section (a white square of known
 * width measures it) and steps back at the next section, and the wipe covers the frame at the instant of the step.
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
const squareWidth = (px: Uint8Array) => { let n = 0; const y = Math.round(H * 0.3); for (let x = 0; x < W; x++) { const i = (y * W + x) * 3; if (px[i]! > 200 && px[i + 1]! > 200 && px[i + 2]! > 200) n++; } return n; };
const accentShare = (px: Uint8Array) => { let n = 0; for (let i = 0; i < W * H; i++) { const r = px[i * 3]!, g = px[i * 3 + 1]!, b = px[i * 3 + 2]!; if (r > 200 && g > 150 && g < 230 && b < 110) n++; } return n / (W * H); };

test('section beats inside continuous speech: held cut-in, wipe over the switch, no audio cut', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-section-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    // Static frame: dark grey with a 240-px white square above centre (in the 1080-wide output frame region).
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x202020:s=720x1280:r=30:d=9', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=9', '-vf', 'drawbox=x=280:y=290:w=160:h=160:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    // Continuous speech: one word every 0.3 s for 8.5 s (no pause long enough to be cut).
    const words = Array.from({ length: 28 }, (_, i) => ({ w: i === 6 ? 'second' : i === 18 ? 'third' : 'word', s: 0.2 + i * 0.3, e: 0.2 + i * 0.3 + 0.25 }));
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16', captions: false, graphics: false } as never, until: 'roughcut' });
    const tl0 = await (await api.openProject(dir, false)).timeline();
    assert.equal(tl0.clips.length, 1, 'continuous speech stays one take');
    const direction = { beats: [
      { at: '@second', kind: 'section', change: 'wipe', why: 'new point begins mid-take' },
      { at: '@third', kind: 'section', change: 'cut-in', to: 1, why: 'back to the wide for the conclusion' },
    ] };
    await produce(ctx, { action: 'revise', id: 'p', direction, until: 'preview' } as never);
    const res = (await produce(ctx, { action: 'status', id: 'p', section: 'direction' }) as any).results;
    assert.ok(res.every((x: any) => x.ok), JSON.stringify(res));
    const tl = await (await api.openProject(dir, false)).timeline();
    assert.equal(tl.clips.length, 1, 'no cut was introduced');
    const prevFile = path.join(dir, 'renders', 'p-preview.mp4');
    const t2 = 0.2 + 6 * 0.3, t3 = 0.2 + 18 * 0.3;
    const wBefore = squareWidth(await rgb(prevFile, t2 - 0.5)), wIn = squareWidth(await rgb(prevFile, t2 + 1.2)), wAfter = squareWidth(await rgb(prevFile, t3 + 0.6));
    assert.ok(Math.abs(wIn / wBefore - 1.2) < 0.08, `cut-in to 1.2×: ${wBefore} → ${wIn}`);
    assert.ok(Math.abs(wAfter / wBefore - 1) < 0.06, `back to the wide at the next section: ${wAfter}`);
    const at0 = res[0].at[0];
    const cover = Math.min(accentShare(await rgb(prevFile, at0 + 0.215)), accentShare(await rgb(prevFile, at0 + 0.255)));
    assert.ok(cover > 0.95, `the wipe fully covers the frame around the switch: ${cover}`);
    assert.ok(tl.sfx.some((x) => x.kind === 'swoosh'), 'a soft transition sound on the wipe');
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir); else await rm(dir, { recursive: true, force: true }); }
});

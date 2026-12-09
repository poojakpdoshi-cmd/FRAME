/**
 * Time remapping (audit #172) through the public production interface, verified on the ENCODED preview:
 *  - freeze + title: the picture holds (consecutive frames identical outside the title) while a kinetic title is drawn
 *    over the held frame, then the take resumes with its speech intact;
 *  - a speed beat only remaps a speech-free stretch (its own clip, eased), never the words around it; a span with no
 *    pause is refused with the reason.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg, ffmpegInfo, probe } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';
import { layout, timelineWords } from '../packages/core/src/index.ts';

const W = 180, H = 320;
async function rgb(file: string, t: number) {
  const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=bilinear,format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * H * 3 + 16 });
  return new Uint8Array(b.buffer, b.byteOffset, W * H * 3);
}
/** Mean absolute difference over rows [y0, y1) (fractions of the height). */
const diff = (a: Uint8Array, b: Uint8Array, y0: number, y1: number) => { let s = 0, n = 0; for (let y = Math.floor(y0 * H); y < y1 * H; y++) for (let x = 0; x < W * 3; x++) { s += Math.abs(a[y * W * 3 + x]! - b[y * W * 3 + x]!); n++; } return s / n; };

const t = (s: string, t0: number) => s.split(' ').map((w, i) => ({ w, s: t0 + i * 0.35, e: t0 + i * 0.35 + 0.3 }));
// A 1.3 s pause after "stop." (kept by the cinematic pacing) is the only speech-free stretch.
const words = [...t('Watch the ball right here and now.', 0.3), ...t('It keeps on moving until we stop.', 3), ...t('Then it carries on to the end.', 6.7)];

test('freeze + title holds the picture under a title; speed remaps only the pause', { timeout: 900_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-time-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=30:d=10', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'cinematic', constraints: { ratio: '9:16', captions: false, graphics: false } as never, until: 'roughcut' });
    const tl0 = await (await api.openProject(dir, false)).timeline();
    const tw0 = timelineWords(tl0, { v1: words });
    const stopEnd = tw0.find((w) => w.w === 'stop.')!.e, thenStart = tw0.find((w) => w.w === 'Then')!.s;
    assert.ok(thenStart - stopEnd > 1.0, 'the pause survived the rough cut');

    // A speed beat over pure speech is refused, with the reason.
    await produce(ctx, { action: 'revise', id: 'p', direction: { beats: [{ at: '@Watch', kind: 'speed', d: 2, rate: 2, why: 'x' }] }, until: 'motion' } as never);
    const r0 = (await produce(ctx, { action: 'status', id: 'p', section: 'direction' }) as any).results[0];
    assert.equal(r0.ok, false); assert.match(r0.why ?? '', /speech-free/);

    const direction = { beats: [
      { at: '@ball', kind: 'freeze', d: 1.2, title: 'HOLD ON', why: 'land the moment' },
      { at: '@stop.', kind: 'speed', d: 2.4, rate: 2.5, why: 'skip through the pause' },
    ] };
    await produce(ctx, { action: 'revise', id: 'p', direction, until: 'preview' } as never);
    const res = (await produce(ctx, { action: 'status', id: 'p', section: 'direction' }) as any).results;
    assert.ok(res.every((x: any) => x.ok), JSON.stringify(res));
    const tl = await (await api.openProject(dir, false)).timeline();
    const pl = layout(tl);
    // Dialogue protection: no word's source time falls in a clip whose speed is not 1 (or that ramps).
    const remapped = tl.clips.filter((c) => c.speedRamp?.length || c.speed !== 1);
    assert.equal(remapped.length, 1, 'one remapped clip');
    for (const w of words) assert.ok(!remapped.some((c) => w.s < c.out && w.e > c.in), `"${w.w}" is never remapped`);
    const ramp = remapped[0]!;
    assert.ok(ramp.in >= words.find((w) => w.w === 'stop.')!.e && ramp.out <= words.find((w) => w.w === 'Then')!.s, 'inside the pause');
    // Freeze: a muted held clip; the encoded picture holds under the title, which is drawn on it.
    const fq = pl.find((q) => q.clip.freeze)!;
    assert.ok(fq && fq.clip.mute && Math.abs(fq.dur - 1.2) < 0.05, 'a 1.2 s silent freeze');
    const title = (tl.scenes ?? []).find((s) => JSON.stringify(s.spec).includes('HOLD ON'))!;
    assert.ok(title && Math.abs((title.spec.at as number) - fq.start) < 0.05, 'the title sits on the freeze');
    const file = path.join(dir, 'renders', 'p-preview.mp4');
    const f1 = await rgb(file, fq.start + 0.35), f2 = await rgb(file, fq.start + 0.95), live = await rgb(file, fq.start + fq.dur + 0.5);
    assert.ok(diff(f1, f2, 0.8, 1) < 3, `held picture below the title: ${diff(f1, f2, 0.8, 1)}`);
    assert.ok(diff(f2, live, 0.8, 1) > 6, 'the take moves again after the freeze');
    // The title is on the frame: the held frame differs from the same source frame without it.
    const plain = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(fq.clip.in), '-i', src, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=bilinear,format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * H * 3 + 16 });
    assert.ok(diff(f2, new Uint8Array(plain.buffer, plain.byteOffset, W * H * 3), 0, 1) > 4, 'the title is drawn over the held frame');
    // The encoded preview carries the remapped timing (freeze added, pause compressed).
    const total = pl.reduce((m, q) => Math.max(m, q.start + q.dur), 0);
    assert.ok(Math.abs((await probe(file)).dur - total) < 0.15, 'encoded length matches the remapped timeline');
    assert.ok(total < layout(tl0).reduce((m, q) => Math.max(m, q.start + q.dur), 0) + 1.2 - 0.3, 'the pause was compressed');
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir); else await rm(dir, { recursive: true, force: true }); }
});

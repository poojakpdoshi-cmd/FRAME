/**
 * Motivated camera (#102) through the public production interface, measured on the ENCODED preview: a push-in on
 * the opening question and on the measured claim, a pull-out when a new idea starts, and a hold on the moment the
 * director asked to leave alone. A white square at the focus point measures scale (its width) and focus stability (its
 * centre) frame by frame; the punch-in schedule is replaced, and the scale never exceeds what the source supports.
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
const t = (s: string, t0: number) => s.split(' ').map((w, i) => ({ w, s: t0 + i * 0.33, e: t0 + i * 0.33 + 0.28 }));
const words = [...t('Why do most edits feel so flat?', 0.3), ...t('Here is something nobody tells you about pacing and rhythm.', 3.5), ...t('Our tests showed 40 percent better retention with motivated moves.', 8), ...t('I learned this the hard way, editing my father\'s old films.', 13)];

test('motivated camera: push on what matters, reset on a new idea, hold where asked, focus steady', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-cam-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    // 1080x1920 source (room to push), dark frame, a 108-px white square centred on the default focus (0.5, 0.42).
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x202020:s=1080x1920:r=30:d=18', '-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000:duration=18', '-vf', 'drawbox=x=486:y=752:w=108:h=108:color=white:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16', captions: false, graphics: false, camera: 'motivated' } as never, until: 'strategy' });
    const sem = await produce(ctx, { action: 'status', id: 'p', section: 'semantics' }) as any;
    const last = sem.segments.at(-1).id;
    await produce(ctx, { action: 'revise', id: 'p', understanding: { schema: 'frame.understanding/1', segments: [{ id: last, purpose: { label: 'narrative', confidence: 0.85 }, meaning: { restraint: 'a personal memory' } }] }, until: 'preview' } as never);
    const cam = (await produce(ctx, { action: 'status', id: 'p', section: 'camera' }) as any);
    assert.equal(cam.mode, 'motivated');
    const kinds = cam.camera.moves.map((m: any) => m.kind);
    assert.deepEqual(kinds.slice(0, 3), ['push-in', 'pull-out', 'push-in'], JSON.stringify(cam.camera));
    assert.ok(cam.camera.holds.some((h: any) => /left untouched/.test(h.why)), 'the memory is held');
    assert.ok(cam.camera.moves.every((m: any) => m.to <= 1.15 + 1e-6), 'within the source resolution');
    const tl = await (await api.openProject(dir, false)).timeline();
    assert.ok(!tl.clips.some((c) => c.zoom.some((z) => z.mode === 'punch')), 'no punch-in schedule');
    // Encoded measurement.
    const file = path.join(dir, 'renders', 'p-preview.mp4');
    const sq = async (time: number) => {
      const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(time), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=bilinear,format=gray`, '-f', 'rawvideo', '-'], { maxBytes: W * H + 16 });
      let x0 = W, x1 = -1, sx = 0, sy = 0, n = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (b[y * W + x]! > 180) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); sx += x; sy += y; n++; }
      return { w: x1 - x0 + 1, cx: sx / n, cy: sy / n };
    };
    const [p1, p2, p3] = cam.camera.moves as { at: [number, number]; to: number; from: number }[];
    const before = await sq(Math.max(0.05, p1!.at[0] - 0.05)), atPeak = await sq(p1!.at[1] - 0.05);
    assert.ok(Math.abs(atPeak.w / before.w - p1!.to) < 0.05, `push-in scale ${before.w} → ${atPeak.w} (planned ${p1!.to})`);
    assert.ok(Math.abs(atPeak.cx - before.cx) <= 2 && Math.abs(atPeak.cy - before.cy) <= 2, `focus steady: (${before.cx},${before.cy}) → (${atPeak.cx},${atPeak.cy})`);
    const reset = await sq(p2!.at[1] + 0.1);
    assert.ok(Math.abs(reset.w / before.w - 1) < 0.04, `pull-out back to the wide: ${reset.w}`);
    // Monotonic, eased push: the width only grows through the move.
    let prevW = 0;
    for (let k = 0; k <= 6; k++) { const m = await sq(p3!.at[0] + ((p3!.at[1] - p3!.at[0]) * k) / 6); assert.ok(m.w >= prevW - 1, `monotonic push at step ${k}`); prevW = m.w; }
    // Held: no scale change across the memory segment.
    const hold = cam.camera.holds.find((h: any) => /left untouched/.test(h.why)).at as [number, number];
    const h0 = await sq(hold[0] + 0.2), h1 = await sq(hold[1] - 0.2);
    assert.ok(Math.abs(h0.w - h1.w) <= 1, `held framing ${h0.w} vs ${h1.w}`);
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir); else await rm(dir, { recursive: true, force: true }); }
});

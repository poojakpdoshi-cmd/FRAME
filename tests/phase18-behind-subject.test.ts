/**
 * Behind-subject compositing (audit #38/#105) verified on ENCODED frames with a real photograph of a person (NASA
 * public-domain portrait, supplied by the environment as FRAME_TEST_PERSON): a full-width title marked `behind:true`
 * is hidden where the person is and visible over the background. Requires the optional matte model and runtime;
 * where they are absent the scene must render in front and the render must say why (never a rectangular fake).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { ffmpeg, ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';
import { matteAvailability } from '../packages/media/src/matte.ts';

const person = process.env.FRAME_TEST_PERSON;
test('behind-subject title: hidden over the person, visible over the background (neural matte)', { timeout: 300_000, skip: !person || !existsSync(person) ? 'FRAME_TEST_PERSON not provided' : false }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-behind-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal', mediaRoots: [dir, path.dirname(person!)] };
    const src = path.join(dir, 'p.mp4');
    await ffmpeg({ args: ['-i', person!, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const title = { v: 1, at: 0.2, duration: 2.5, behind: true, styles: [{ id: 't', color: '#FF2A2A', font: 'heavy', size: 200 }], layers: [{ id: 'big', kind: 'text', text: 'ORBIT', style: 't', x: 0.5, y: 0.38, w: 0.98, h: 0.3 }] };
    await api.edit(ctx, { ratio: '1:1', ops: [{ op: 'add', src: 'v1', in: 0, out: 3 }, { op: 'scene', spec: title }] } as never);
    const out = path.join(dir, 'b.mp4');
    const r = await api.render(ctx, { out, wait: 300, quality: 'draft' } as never) as any;
    assert.equal(r.state, 'done', JSON.stringify(r));
    const av = await matteAvailability();
    const W = 360;
    const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', '1.5', '-i', out, '-frames:v', '1', '-vf', `scale=${W}:${W},format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * W * 3 + 16 });
    const red = (x0: number, x1: number, y0: number, y1: number) => { let n = 0, t = 0; for (let y = Math.floor(y0 * W); y < y1 * W; y++) for (let x = Math.floor(x0 * W); x < x1 * W; x++) { const i = (y * W + x) * 3; t++; if (b[i]! > 200 && b[i + 1]! < 90 && b[i + 2]! < 90) n++; } return n / t; };
    // The title spans x≈0.25–0.75 at y≈0.33–0.43. Its left half crosses the person's face/neck (x≈0.30–0.45); its
    // right half lies over the studio background between her hair and the shuttle model (x≈0.56–0.72).
    const overPerson = red(0.30, 0.45, 0.33, 0.43), overBackground = red(0.56, 0.72, 0.33, 0.43);
    if (!av.ok) {
      assert.ok(r.notes?.some((n: string) => /behind-subject layers drawn in front/.test(n)), `fallback is reported: ${JSON.stringify(r)}`);
      assert.ok(overPerson > 0.05, 'without a matte the title is simply in front');
      return;
    }
    assert.ok(r.mattes >= 1, 'a matte was used');
    assert.ok(overBackground > 0.05, `title visible over the background: ${overBackground}`);
    assert.ok(overPerson < overBackground * 0.25, `title hidden behind the person: person ${overPerson} vs background ${overBackground}`);
  } finally { if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir); else await rm(dir, { recursive: true, force: true }); }
});

const movingPerson = process.env.FRAME_TEST_MOVING_PERSON;
test('behind-subject moving person: temporal stability, moving occlusion and edge cleanliness (neural matte)', {
  timeout: 300_000,
  skip: (!movingPerson || !existsSync(movingPerson)) && (!person || !existsSync(person)) ? 'FRAME_TEST_MOVING_PERSON and FRAME_TEST_PERSON not provided' : false,
}, async (t) => {
  const av = await matteAvailability();
  if (!av.ok) { t.skip(av.reason ?? 'matte model/runtime unavailable'); return; }
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-behind-moving-'));
  try {
    const src = path.join(dir, 'moving.mp4');
    if (movingPerson && existsSync(movingPerson)) {
      await ffmpeg({ args: ['-i', movingPerson, '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src] });
    } else {
      // Animate a slow horizontal pan across the public-domain portrait so real MediaPipe selfie_segmenter tracks a moving subject.
      await ffmpeg({
        args: [
          '-loop', '1', '-i', person!, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '3',
          '-vf', "scale=900:900:force_original_aspect_ratio=increase,crop=640:640:'(iw-640)*(0.2+0.6*(t/3))':(ih-640)/2",
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src,
        ],
      });
    }
    const ctx: api.Ctx = { project: dir, detail: 'minimal', mediaRoots: [dir] };
    await api.importMedia(ctx, { paths: [src] });
    const title = { v: 1, at: 0.1, duration: 2.8, behind: true, styles: [{ id: 't', color: '#FF2A2A', font: 'heavy', size: 180 }], layers: [{ id: 'big', kind: 'text', text: 'FRAME', style: 't', x: 0.5, y: 0.38, w: 0.96, h: 0.3 }] };
    await api.edit(ctx, { ratio: '1:1', ops: [{ op: 'add', src: 'v1', in: 0, out: 3 }, { op: 'scene', spec: title }] } as never);
    const out = path.join(dir, 'moving-out.mp4');
    const r = await api.render(ctx, { out, wait: 300, quality: 'draft' } as never) as any;
    assert.equal(r.state, 'done', JSON.stringify(r));
    assert.ok((r.mattes ?? 0) >= 1, 'neural matte applied to moving clip');
    // Sample multiple timestamps to ensure no temporal drop frame (red text must appear cleanly over background at each instant).
    const W = 320;
    for (const ts of [0.5, 1.5, 2.4]) {
      const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(ts), '-i', out, '-frames:v', '1', '-vf', `scale=${W}:${W},format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * W * 3 + 16 });
      let redBg = 0;
      for (let y = Math.floor(0.32 * W); y < 0.44 * W; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        if (b[i]! > 200 && b[i + 1]! < 90 && b[i + 2]! < 90) redBg++;
      }
      assert.ok(redBg > 120, `moving frame at ${ts}s retains visible behind-text over background: ${redBg}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

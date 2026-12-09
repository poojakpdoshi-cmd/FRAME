/**
 * Frame layout: a reposted clip (picture band in black bars, a static title in the bar, word captions burned over the
 * picture) is read as such; full-frame footage, scene texture and low-contrast in-scene text are not called text.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { burnedCaptions, classifyLayout, frameLayout, textIn } from '../src/layout.ts';
import { ffmpegInfo } from '../src/ffmpeg.ts';
import { run } from '../src/exec.ts';

const GW = 180, GH = 320;
/** Deterministic smooth "picture": a gradient with a soft blob that moves per sample. */
function picture(f: Uint8Array, r0: number, r1: number, k: number) {
  for (let r = r0; r < r1; r++) for (let x = 0; x < GW; x++) {
    const d = Math.hypot(x - 60 - k * 9, r - (r0 + r1) / 2) / 40;
    f[r * GW + x] = Math.round(70 + 50 * Math.exp(-d * d) + ((x + r) % 23));
  }
}
/** Letters: bright strokes on a dark outline, glyph shapes varying with `seed`, starting at `x0`. */
function letters(f: Uint8Array, r0: number, r1: number, x0: number, count: number, seed: number) {
  let gx = x0;
  for (let g = 0; g < count; g++) {
    const w = 3 + ((g * 7 + seed * 5) % 4);
    for (let r = r0; r < r1; r++) for (let x = gx; x < gx + w && x < GW; x++) {
      const stroke = (x - gx + r * ((g + seed) % 3)) % w === 1 || (r - r0) === ((g * 3 + seed) % (r1 - r0));
      f[r * GW + x] = stroke ? 250 : 10;
    }
    gx += w + 1;
  }
}

test('a reposted clip: picture band, static title in the bar, word captions over the picture', () => {
  const frames = Array.from({ length: 6 }, (_, k) => {
    const f = new Uint8Array(GW * GH);
    letters(f, 46, 62, 20, 20, 1); // the same title in every sample
    picture(f, 93, 231, k);
    letters(f, 200, 207, 40 + k * 6, 6 + (k % 3), k + 2); // a different word in each sample
    return f;
  });
  const l = classifyLayout(frames, GW, GH);
  assert.equal(l.kind, 'boxed');
  assert.ok(l.picture && Math.abs(l.picture.y0 - 93 / GH) < 0.01 && Math.abs(l.picture.y1 - 231 / GH) < 0.01, JSON.stringify(l.picture));
  const title = l.text.find((t) => t.where === 'margin');
  assert.ok(title && !title.changes && Math.abs(title.y0 - 46 / GH) < 0.01, JSON.stringify(l.text));
  const caps = l.text.find((t) => t.where === 'picture');
  assert.ok(caps && caps.changes && Math.abs(caps.y0 - 200 / GH) < 0.01, JSON.stringify(l.text));
  assert.equal(burnedCaptions(l), caps);
  assert.ok(l.empty.some((e) => e.y0 >= 0.72 && e.y1 === 1), JSON.stringify(l.empty));
  assert.ok(l.notes.some((n) => /picture fills only/.test(n)) && l.notes.some((n) => /second caption track/.test(n)));
  assert.equal(textIn(l, 0.6, 0.66).length, 1);
  assert.equal(textIn(l, 0.75, 0.95).length, 0);
});

test('full-frame footage with in-scene texture and low-contrast print is not read as burned-in text', () => {
  const frames = Array.from({ length: 6 }, (_, k) => {
    const f = new Uint8Array(GW * GH);
    picture(f, 0, GH, k);
    // A shirt print: letter-like but low contrast (yellow on olive is ~70 grey levels apart), at fixed rows.
    for (let r = 260; r < 272; r++) for (let x = 50; x < 130; x++) f[r * GW + x] = (x % 4 < 2) ? 170 : 100;
    return f;
  });
  const l = classifyLayout(frames, GW, GH);
  assert.equal(l.kind, 'full-frame');
  assert.deepEqual(l.text, []);
  assert.equal(burnedCaptions(l), undefined);
  assert.deepEqual(l.notes, []);
});

test('frameLayout reads a letterboxed render through ffmpeg', async (t) => {
  let ff: string | undefined;
  try { ff = (await ffmpegInfo()).ffmpeg; } catch { ff = undefined; }
  if (!ff) { t.skip('ffmpeg not available'); return; }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-layout-'));
  try {
    const out = path.join(dir, 'boxed.mp4');
    await run(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=360x640:r=10:d=3', '-f', 'lavfi', '-i', 'testsrc2=s=360x240:r=10:d=3', '-filter_complex', '[0][1]overlay=0:200', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out]);
    const l = await frameLayout(ff, out, 3, 360, 640);
    assert.equal(l?.kind, 'boxed');
    assert.ok(l?.picture && Math.abs(l.picture.y0 - 200 / 640) < 0.02 && Math.abs(l.picture.y1 - 440 / 640) < 0.02, JSON.stringify(l?.picture));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

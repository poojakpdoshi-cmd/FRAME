/**
 * Graphics keep their full contrast: ASS drawn on the transparent RGBA canvases FRAME uses for scenes and graphics
 * must come out as exact RGB. With a TV.709 matrix FFmpeg compressed #000000 → 16 and #FFFFFF → 235, so black plates
 * and masks showed a visible seam against true-black footage and white type looked dull.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { AssDoc } from '../../motion/src/ass.ts';
import { ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { runBinary } from '../../media/src/exec.ts';

test('ASS graphics drawn on an RGBA canvas keep exact black and white', async (t) => {
  let ff: string | undefined;
  try { ff = (await ffmpegInfo()).ffmpeg; } catch { ff = undefined; }
  if (!ff) { t.skip('ffmpeg not available'); return; }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-range-'));
  try {
    const doc = new AssDoc(64, 64);
    doc.style({ name: 'S', font: 'Arial', size: 20, color: '#FFFFFF', outlineW: 0, shadow: 0, align: 7 });
    doc.add({ start: 0, end: 5, style: 'S', text: '{\\pos(0,0)\\p1\\1c&H000000&}m 0 0 l 32 0 32 64 0 64{\\p0}' });
    doc.add({ start: 0, end: 5, style: 'S', text: '{\\pos(0,0)\\p1\\1c&HFFFFFF&}m 32 0 l 64 0 64 64 32 64{\\p0}' });
    await fsp.writeFile(path.join(dir, 'g.ass'), doc.toString());
    const px = async (x: number) => {
      const out = await runBinary(ff!, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=black@0.0:s=64x64:r=1:d=1,format=rgba,subtitles=filename=g.ass:alpha=1,crop=1:1:${x}:10`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { cwd: dir });
      return [...out.subarray(0, 4)];
    };
    assert.deepEqual(await px(10), [0, 0, 0, 255], 'black graphic stays RGB 0');
    assert.deepEqual(await px(50), [255, 255, 255, 255], 'white graphic stays RGB 255');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

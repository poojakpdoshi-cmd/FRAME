import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { existsSync, promises as fsp } from 'node:fs';
import {
  MATCH_W,
  MATCH_H,
  frameSampleFromRgb,
  analyzeBoundaryFrames,
  decodeBoundaryFrame,
} from '../packages/media/src/matchcut.ts';
import * as api from '../packages/engine/src/api.ts';
import { Project } from '../packages/core/src/project.ts';
import { ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { run } from '../packages/media/src/exec.ts';

function drawPatternFrame(opts: {
  cx: number;
  cy: number;
  radius: number;
  bg?: [number, number, number];
  fg?: [number, number, number];
  squares?: boolean;
}) {
  const w = MATCH_W, h = MATCH_H;
  const rgb = new Uint8Array(w * h * 3);
  const bg = opts.bg ?? [18, 28, 44];
  const fg = opts.fg ?? [242, 184, 75];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 3;
      rgb[o] = bg[0]!;
      rgb[o + 1] = bg[1]!;
      rgb[o + 2] = bg[2]!;
      if (opts.squares) {
        if ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 === 0 && x % 10 < 5) {
          rgb[o] = fg[0]!;
          rgb[o + 1] = fg[1]!;
          rgb[o + 2] = fg[2]!;
        }
        continue;
      }
      const dx = x - opts.cx * w, dy = y - opts.cy * h;
      const d = Math.hypot(dx, dy);
      const rPx = opts.radius * Math.min(w, h);
      // High-contrast ring + inner crosshair corners so both corner features and contour IoU align sharply
      const onRing = Math.abs(d - rPx) <= 2.2;
      const onBarH = Math.abs(dy) <= 1.5 && Math.abs(dx) <= rPx * 0.72;
      const onBarV = Math.abs(dx) <= 1.5 && Math.abs(dy) <= rPx * 0.72;
      const notch = Math.abs(x - (opts.cx * w + rPx * 0.55)) <= 3 && Math.abs(y - (opts.cy * h - rPx * 0.55)) <= 3;
      if (onRing || onBarH || onBarV || notch) {
        rgb[o] = fg[0]!;
        rgb[o + 1] = fg[1]!;
        rgb[o + 2] = fg[2]!;
      }
    }
  }
  return frameSampleFromRgb(rgb, w, h);
}

test('#115 CV correspondence: recovers geometric alignment on matching shifted shapes & abstains on unsuitable/upscaled pairs', () => {
  // 1. Suitable pair: circle + crosshair motif shifted cleanly from (0.44, 0.46) to (0.52, 0.51)
  const frA = drawPatternFrame({ cx: 0.44, cy: 0.46, radius: 0.24 });
  const frB = drawPatternFrame({ cx: 0.52, cy: 0.51, radius: 0.24 });
  const ok = analyzeBoundaryFrames(frA, frB, {
    srcSizeA: { w: 1920, h: 1080 },
    srcSizeB: { w: 1920, h: 1080 },
    outSize: { w: 1920, h: 1080 },
  });
  assert.equal(ok.matched, true, `expected matchcut to accept aligned geometric subjects (${ok.reason})`);
  assert.equal(ok.abstained, false);
  assert.ok(ok.alignment && ok.alignment.edgeIou >= 0.45, `aligned edgeIoU expected >= 0.45, got ${ok.alignment?.edgeIou}`);
  assert.ok(Math.abs(ok.alignment!.dx - 0.08) < 0.04, `recovered dx=${ok.alignment!.dx} tracks ~+0.08 shift`);
  assert.ok(Math.abs(ok.alignment!.dy - 0.05) < 0.04, `recovered dy=${ok.alignment!.dy} tracks ~+0.05 shift`);

  // 2. Resolution guard rejects aggressive upscale on lower-res source
  const lowRes = analyzeBoundaryFrames(frA, frB, {
    srcSizeA: { w: 1280, h: 720 },
    srcSizeB: { w: 1280, h: 720 },
    outSize: { w: 1920, h: 1080 },
    maxUpscale: 1.2,
  });
  assert.equal(lowRes.matched, false);
  assert.equal(lowRes.abstained, true);
  assert.match(lowRes.reason, /upscale/i);

  // 3. Completely unsuitable pair: totally different grid & color -> strict abstention
  const badC = drawPatternFrame({ cx: 0.5, cy: 0.5, radius: 0.1, bg: [230, 60, 40], fg: [30, 30, 30], squares: true });
  const bad = analyzeBoundaryFrames(frA, badC);
  assert.equal(bad.matched, false, 'unrelated textures must be rejected');
  assert.equal(bad.abstained, true);
});

test('#115 end-to-end FFmpeg edit + render + decoded boundary frame verification & fake-dissolve rejection', async (t) => {
  let ffBin: string | undefined;
  try {
    ffBin = (await ffmpegInfo()).ffmpeg;
  } catch {
    t.skip('ffmpeg not installed');
    return;
  }
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p19-mc-'));
  try {
    const vidA = path.join(tmpDir, 'shotA.mp4');
    const vidB = path.join(tmpDir, 'shotB.mp4');
    const vidBad = path.join(tmpDir, 'shotBad.mp4');

    // High-contrast 1920x1080 reticle shapes cleanly shifted across the cut
    await run(ffBin, [
      '-y', '-f', 'lavfi',
      '-i', "color=c=0x111a2b:s=1920x1080:r=24:d=1.8,drawbox=x=630:y=360:w=270:h=270:color=0xf4b942:t=18,drawbox=x=756:y=390:w=18:h=210:color=0xf4b942:t=fill,drawbox=x=660:y=486:w=210:h=18:color=0xf4b942:t=fill",
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', vidA,
    ]);
    await run(ffBin, [
      '-y', '-f', 'lavfi',
      '-i', "color=c=0x162238:s=1920x1080:r=24:d=1.8,drawbox=x=750:y=414:w=270:h=270:color=0xf4b942:t=18,drawbox=x=876:y=444:w=18:h=210:color=0xf4b942:t=fill,drawbox=x=780:y=540:w=210:h=18:color=0xf4b942:t=fill",
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', vidB,
    ]);
    // Completely unrelated high-contrast pattern far off
    await run(ffBin, [
      '-y', '-f', 'lavfi',
      '-i', 'mandelbrot=s=640x360:r=24,scale=1920:1080',
      '-t', '1.8', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', vidBad,
    ]);

    const projDir = path.join(tmpDir, 'proj');
    const ctx = { project: projDir, mediaRoots: [tmpDir], outRoots: [projDir, tmpDir], detail: 'standard' as const };
    await api.importMedia(ctx, { paths: [vidA, vidB, vidBad] });

    // 1. Apply clips + matchcut on suitable pair A->B, and reject unsuitable pair B->Bad (no fake dissolve!)
    const ed = await api.edit(ctx, {
      ratio: '16:9',
      ops: [
        { op: 'add', src: 'v1', in: 0, out: 1.5 },
        { op: 'add', src: 'v2', in: 0, out: 1.5 },
        { op: 'add', src: 'v3', in: 0, out: 1.5 },
        { op: 'matchcut', fromClip: 'c1', toClip: 'c2', mode: 'feature', d: 0 },
        { op: 'matchcut', fromClip: 'c2', toClip: 'c3', mode: 'auto', d: 0.25 },
      ],
    }) as { ok: number; abstained?: { fromClip: string; toClip: string }[] };

    assert.equal(ed.ok, 1);
    assert.ok(ed.abstained?.some((a) => a.fromClip === 'c2' && a.toClip === 'c3'), 'unsuitable pair c2->c3 abstained explicitly');

    const tl = await (await Project.open(projDir)).timeline();
    assert.ok(tl.clips[0]!.fx?.length && tl.clips[1]!.fx?.length, 'matched pair c1->c2 received aligned keyframe transforms');
    assert.equal(tl.clips[2]!.trans, undefined, 'unsuitable pair c2->c3 did not receive a fake cross-dissolve');
    assert.equal(tl.clips[2]!.fx, undefined, 'unsuitable pair c2->c3 did not receive fake zoom keyframes');

    // Inspect what:'matchcut' evaluates cuts cleanly
    const mcInsp = await api.inspect(ctx, { what: 'matchcut' }) as { ok: number; evaluations: { fromClip: string; toClip: string; matched: boolean }[] };
    assert.equal(mcInsp.evaluations.length, 2);
    assert.equal(mcInsp.evaluations[0]!.matched, true);
    assert.equal(mcInsp.evaluations[1]!.matched, false);

    // 2. Render to MP4 and verify decoded frames right before vs right after cut align smoothly
    const outMp4 = path.join(tmpDir, 'matched.mp4');
    await api.render(ctx, { out: outMp4, quality: 'draft', wait: 120 });
    assert.ok(existsSync(outMp4));
    const cutBefore = await decodeBoundaryFrame(ffBin, outMp4, 1.44);
    const cutAfter = await decodeBoundaryFrame(ffBin, outMp4, 1.52);
    // Normalized L1 luminance similarity near the transformed cut vs static offset
    let sad = 0;
    for (let i = 0; i < cutBefore.gray.length; i++) sad += Math.abs(cutBefore.gray[i]! - cutAfter.gray[i]!);
    const meanSad = sad / cutBefore.gray.length;
    assert.ok(meanSad < 14, `aligned cut boundary maintains visual continuity (mean SAD=${meanSad.toFixed(2)})`);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});

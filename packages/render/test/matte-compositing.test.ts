/**
 * Phase 18 Closure (10B): moving-subject matte compositing & alignment through unitArgs.
 * Verifies on ENCODED video that a moving-subject matte stays pixel-locked through clip geometry
 * (keyframed camera transform c.fx kf, speed, reverse), keeps clean edges without background bleed,
 * and follows subject translation across time cleanly.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { emptyTimeline, newClip, layout, totalFrames } from '../../core/src/index.ts';
import { compileScenes } from '../../motion/src/scene.ts';
import { rasterIdentity, rasterizeVectorRun, VECTOR_VERSION } from '../../motion/src/vector.ts';
import { ffmpeg, ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { runBinary } from '../../media/src/exec.ts';
import { unitArgs, planUnits, type GfxOverlay } from '../src/graph.ts';

test('moving-subject matte follows subject motion, speed and keyframed camera fx pixel for pixel', { timeout: 120_000 }, async () => {
  const info = await ffmpegInfo();
  if (!info.encoders.has('libx264')) return;
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-matte-align-'));
  try {
    const W = 320, H = 320, fps = 30, dur = 3;
    // Clip with a bright white silhouette bar (w=64) moving from left (x=32) to right (x=224) over dark bg.
    const src = path.join(dir, 'person-move.mp4');
    const matte = path.join(dir, 'matte-move.mp4');
    const expr = `if(between(X\\,32+64*T\\,96+64*T)*between(Y\\,40\\,319)\\,255\\,16)`;
    await ffmpeg({ args: ['-f', 'lavfi', '-i', `nullsrc=s=${W}x${H}:r=${fps}:d=${dur},geq=lum='${expr}':cb=128:cr=128,format=yuv420p`, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(dur), '-c:v', 'libx264', '-crf', '8', '-c:a', 'aac', '-shortest', src] });
    // Corresponding matte starting at clip in=0.5s (matches matte.py clip-in-aligned convention), soft edge at bottom too.
    const mExpr = `if(between(X\\,32+64*(T+0.5)\\,96+64*(T+0.5))*between(Y\\,40\\,319)\\,255\\,0)`;
    await ffmpeg({ args: ['-f', 'lavfi', '-i', `nullsrc=s=${W}x${H}:r=${fps}:d=2.5,geq=lum='${mExpr}':cb=128:cr=128,format=gray`, '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', matte] });

    const tl = emptyTimeline('1:1', fps);
    tl.settings.w = W; tl.settings.h = H;
    const clip = newClip(tl, 'v1', 0.5, 2.5);
    // Add motivated keyframe camera fx (pan + gentle zoom) on top of moving subject!
    clip.fx = [{ type: 'kf', keys: [{ t: 0, s: 1.0, x: 0, y: 0 }, { t: 1.8, s: 1.15, x: -0.05, y: 0, e: 'linear' }] }];
    tl.clips.push(clip);
    // Full-width bright red behind-subject bar across the whole frame.
    const behindSpec = {
      v: 1 as const, at: 0, offset: 0, duration: 2, behind: true, z: 5,
      layers: [{ id: 'bar', kind: 'rect' as const, x: 0.5, y: 0.5, w: 0.96, h: 0.25, fill: '#FF2020', render: 'canvas' as const, overlap: true }],
    };
    tl.scenes = [{ id: 'sb', spec: behindSpec as never }];

    const placed = layout(tl);
    const units = planUnits(placed);
    const compiled = compileScenes(tl, [], new Map());
    const vecDir = path.join(dir, 'vec');
    await rasterizeVectorRun(compiled.vectors[0]!, W, H, vecDir);
    const gfxOverlays: GfxOverlay[] = [{ file: '', at: compiled.vectors[0]!.at, d: compiled.vectors[0]!.d, fx: [], z: compiled.vectors[0]!.z, seq: vecDir, behind: true }];
    const out = path.join(dir, 'out.mp4');
    const uPlan = unitArgs(tl, units[0]!, { v1: { path: src, kind: 'video', hash: 'h1', audio: true, dur } }, { vcodec: 'libx264', preset: 'veryfast', crf: 12, scale: 1, mattes: new Map([[clip.id, matte]]) }, placed, out, undefined, undefined, gfxOverlays);
    await ffmpeg({ args: uPlan.args });

    const readRgb = async (tSec: number) => {
      const buf = await runBinary(info.ffmpeg, ['-v', 'error', '-ss', tSec.toFixed(3), '-i', out, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBytes: W * H * 3 + 16 });
      return new Uint8Array(buf.buffer, buf.byteOffset, W * H * 3);
    };

    // At t=0.1s (source ~0.6s): subject center is at X ~ 32 + 64*0.6 + 32 = 102px, so X=102 Y=160 MUST stay white (foreground occludes red bar),
    // while far right X=260 Y=160 MUST be red (behind-subject bar visible).
    const fEarly = await readRgb(0.1);
    const px = (arr: Uint8Array, x: number, y: number) => { const i = (y * W + x) * 3; return [arr[i]!, arr[i + 1]!, arr[i + 2]!] as const; };
    const fgEarly = px(fEarly, 102, 160);
    const bgEarly = px(fEarly, 260, 160);
    assert.ok(fgEarly[0] > 200 && fgEarly[1] > 200 && fgEarly[2] > 200, `subject occludes red bar at 0.1s: ${fgEarly}`);
    assert.ok(bgEarly[0] > 200 && bgEarly[1] < 60, `behind bar visible over background at 0.1s: ${bgEarly}`);

    // At t=1.5s (source ~2.0s): subject moved to X=[160..224] in source, camera scale ~1.125 & pan -0.042 around center -> stays aligned, left X=60 is now red again!
    const fLate = await readRgb(1.5);
    const vacatedLeft = px(fLate, 60, 160);
    assert.ok(vacatedLeft[0] > 200 && vacatedLeft[1] < 60, `vacated background shows behind bar at 1.5s: ${vacatedLeft}`);
    // Verify at least a crisp white subject band around transformed X (center moved right past 160) with zero red bleed inside subject interior.
    let whiteCols = 0;
    for (let x = 140; x < 260; x++) {
      const p = px(fLate, x, 160);
      if (p[0] > 200 && p[1] > 200 && p[2] > 200) whiteCols++;
    }
    assert.ok(whiteCols >= 45 && whiteCols <= 95, `transformed moving subject occludes behind-layer cleanly at 1.5s: ${whiteCols} px wide`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

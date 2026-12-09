import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { existsSync, promises as fsp } from 'node:fs';
import {
  extractGestureCues,
  evaluateGestureDetection,
  type HandObs,
} from '../packages/media/src/gesture.ts';
import { applyChoreography } from '../packages/motion/src/choreography.ts';
import { emptyTimeline, newClip } from '../packages/core/src/timeline.ts';
import { compileScenes } from '../packages/motion/src/scene.ts';
import { compileDirection, validateDirection } from '../packages/engine/src/direction.ts';
import * as api from '../packages/engine/src/api.ts';
import { ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { run } from '../packages/media/src/exec.ts';

test('#174 synthetic landmark sequence contract: pointing/sweep/palm, flicker & occlusion filtering (not real video inference)', () => {
  const presenterHead = { x: 0.5, y: 0.34, w: 0.14, h: 0.22 };
  const obs: HandObs[] = [
    // 1. Pointing gesture (0.8s..1.4s), apex ~1.0s
    { t: 0.8, label: 'Pointing_Up', score: 0.84, hand: 'Right', box: { x: 0.64, y: 0.55, w: 0.08, h: 0.1 }, tip: [0.68, 0.42], dir: [0.6, -0.8], spread: 0.09 },
    { t: 1.0, label: 'Pointing_Up', score: 0.91, hand: 'Right', box: { x: 0.67, y: 0.46, w: 0.08, h: 0.1 }, tip: [0.71, 0.36], dir: [0.65, -0.76], spread: 0.09 },
    { t: 1.2, label: 'Pointing_Up', score: 0.88, hand: 'Right', box: { x: 0.67, y: 0.45, w: 0.08, h: 0.1 }, tip: [0.71, 0.35], dir: [0.64, -0.77], spread: 0.09 },
    { t: 1.4, label: 'Pointing_Up', score: 0.82, hand: 'Right', box: { x: 0.66, y: 0.47, w: 0.08, h: 0.1 }, tip: [0.70, 0.38], dir: [0.60, -0.80], spread: 0.09 },

    // Noise: single-frame isolated flicker at 2.0s -> must be dropped
    { t: 2.0, label: 'Open_Palm', score: 0.72, hand: 'Left', box: { x: 0.3, y: 0.6, w: 0.08, h: 0.1 }, spread: 0.25 },

    // Noise: face-scratch occlusion fidget inside presenter head box (2.7..3.1s) -> must be dropped
    { t: 2.7, label: 'Open_Palm', score: 0.74, hand: 'Left', box: { x: 0.50, y: 0.35, w: 0.12, h: 0.14 }, spread: 0.09 },
    { t: 2.9, label: 'Open_Palm', score: 0.76, hand: 'Left', box: { x: 0.51, y: 0.34, w: 0.12, h: 0.14 }, spread: 0.09 },
    { t: 3.1, label: 'Open_Palm', score: 0.70, hand: 'Left', box: { x: 0.50, y: 0.35, w: 0.12, h: 0.14 }, spread: 0.09 },

    // 2. Horizontal sweep left->right (4.0..4.55s), fastest stroke at 4.35s
    { t: 4.0, label: 'Open_Palm', score: 0.82, hand: 'Right', box: { x: 0.34, y: 0.56, w: 0.1, h: 0.1 }, spread: 0.24 },
    { t: 4.2, label: 'None', score: 0.80, hand: 'Right', box: { x: 0.44, y: 0.56, w: 0.1, h: 0.1 }, dir: [0.95, 0], spread: 0.22 },
    { t: 4.35, label: 'None', score: 0.88, hand: 'Right', box: { x: 0.59, y: 0.55, w: 0.1, h: 0.1 }, dir: [0.98, 0], spread: 0.22 },
    { t: 4.55, label: 'Open_Palm', score: 0.84, hand: 'Right', box: { x: 0.63, y: 0.55, w: 0.1, h: 0.1 }, dir: [0.90, 0], spread: 0.23 },

    // 3. Open-palm emphasis hold (6.0..6.6s)
    { t: 6.0, label: 'Open_Palm', score: 0.85, hand: 'Left', box: { x: 0.28, y: 0.58, w: 0.1, h: 0.12 }, spread: 0.27 },
    { t: 6.25, label: 'Open_Palm', score: 0.90, hand: 'Left', box: { x: 0.27, y: 0.57, w: 0.1, h: 0.12 }, spread: 0.29 },
    { t: 6.5, label: 'Open_Palm', score: 0.83, hand: 'Left', box: { x: 0.28, y: 0.58, w: 0.1, h: 0.12 }, spread: 0.26 },
  ];

  const words = [
    { w: 'Look', s: 0.85, e: 1.05 },
    { w: 'here', s: 1.06, e: 1.3 },
    { w: 'next', s: 4.15, e: 4.45 },
    { w: 'every', s: 6.1, e: 6.45 },
  ];

  const res = extractGestureCues(obs, { headBox: presenterHead, words });
  assert.equal(res.status, 'ok');
  assert.equal(res.gestures.length, 3, `expected 3 true stabilized gestures (filtered flicker + face touch): got ${res.gestures.map((g) => g.kind).join(',')}`);
  assert.ok(res.abstainedReasons.some((r) => /flicker/.test(r)), 'reports filtered flicker');
  assert.ok(res.abstainedReasons.some((r) => /face touch|occlusion/.test(r)), 'reports filtered face occlusion fidget');

  assert.equal(res.gestures[0]!.kind, 'pointing');
  assert.equal(res.gestures[0]!.speechWord, 'Look');
  // Safe target stays clear of presenter face
  assert.ok(Math.hypot(res.gestures[0]!.safeTarget.x - presenterHead.x, res.gestures[0]!.safeTarget.y - presenterHead.y) >= 0.2, 'pointing target avoids face region');

  assert.equal(res.gestures[1]!.kind, 'horizontal-sweep');
  assert.equal(res.gestures[1]!.sweep.direction, 'right');
  assert.equal(res.gestures[1]!.fromDirection, 'left', 'rightward hand sweep enters graphics from left moving rightward');

  assert.equal(res.gestures[2]!.kind, 'open-palm-emphasis');

  // Quantitative calibration check against held-out annotation
  const evalMetrics = evaluateGestureDetection(res.gestures, [
    { kind: 'pointing', t0: 0.8, t1: 1.4, apexT: 1.0 },
    { kind: 'horizontal-sweep', t0: 4.0, t1: 4.55, apexT: 4.35 },
    { kind: 'open-palm-emphasis', t0: 6.0, t1: 6.5, apexT: 6.25 },
  ]);
  assert.equal(evalMetrics.precision, 1);
  assert.equal(evalMetrics.recall, 1);
  assert.equal(evalMetrics.falsePositiveRate, 0);
  assert.ok(evalMetrics.meanApexErrorMs <= 10, `expected tight apex timing, got ${evalMetrics.meanApexErrorMs} ms`);
});

test('#174 choreography + direction integration & encoded render with gesture-anchored graphic', async (t) => {
  // 1. Direct choreography compilation aligns sweep direction + gesture apex
  const rawScene = {
    v: 1 as const,
    at: 0,
    duration: 3,
    ratio: '16:9' as const,
    groups: [{ id: 'g1', x: 0, y: 0 }],
    styles: [{ id: 's1', color: '#FFFFFF', font: 'heavy', size: 54 }],
    layers: [{ id: 'title', group: 'g1', kind: 'text' as const, style: 's1', text: 'FASTEST FLOW', x: 0.7, y: 0.35, w: 0.4, h: 0.14 }],
    choreography: [{
      lead: 'g1',
      action: 'enter' as const,
      from: 'below' as const,
      at: 0.4,
      d: 0.45,
      energy: 'snappy' as const,
      gesture: { kind: 'horizontal-sweep', direction: 'right' as const, dx: 0.25, apex: 0.65 },
    }],
  };
  const compiledScene = applyChoreography(rawScene as never, (v) => Number(v), (m) => { throw new Error(m); });
  const grpKeys = compiledScene.groups![0]!.keys!;
  assert.ok(grpKeys.length >= 3, 'gesture choreography synthesized anticipation + arrival + settle keys on group');
  assert.ok((grpKeys[0]!.x ?? 0) < 0, 'rightward gesture enters from left (negative x offset)');

  // 2. Direction beat referencing { gesture: "pointing" } + place: "gesture-target" compiles & renders via FFmpeg
  let ffBin: string | undefined;
  try {
    ffBin = (await ffmpegInfo()).ffmpeg;
  } catch {
    t.skip('ffmpeg not installed');
    return;
  }
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p19-gest-'));
  try {
    const vid = path.join(tmpDir, 'host.mp4');
    await run(ffBin, ['-y', '-f', 'lavfi', '-i', 'color=c=0x16213e:s=1280x720:r=24:d=4', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', vid]);
    const projDir = path.join(tmpDir, 'proj');
    const ctx = { project: projDir, mediaRoots: [tmpDir], outRoots: [projDir, tmpDir], detail: 'standard' as const };
    await api.importMedia(ctx, { paths: [vid] });

    const tl = emptyTimeline('16:9', 24);
    tl.clips.push(newClip(tl, 'v1', 0, 4));
    const gRes = extractGestureCues([
      { t: 1.0, label: 'Pointing_Up', score: 0.9, hand: 'Right', box: { x: 0.35, y: 0.55, w: 0.08, h: 0.1 }, tip: [0.32, 0.42], dir: [-0.6, -0.8], spread: 0.09 },
      { t: 1.2, label: 'Pointing_Up', score: 0.93, hand: 'Right', box: { x: 0.33, y: 0.5, w: 0.08, h: 0.1 }, tip: [0.29, 0.37], dir: [-0.65, -0.76], spread: 0.09 },
      { t: 1.45, label: 'Pointing_Up', score: 0.89, hand: 'Right', box: { x: 0.33, y: 0.5, w: 0.08, h: 0.1 }, tip: [0.29, 0.37], dir: [-0.65, -0.76], spread: 0.09 },
    ]);
    const analyses = new Map([[
      'v1',
      {
        schema: 'frame.footage/1' as const,
        provenance: [],
        asset: { file: vid, dur: 4, analyzedSeconds: 4, w: 1280, h: 720, fps: 24, audio: true },
        observed: { shots: [{ id: 's1', t0: 0, t1: 4, cutScore: 0, keyframe: 2, luma: 30, motion: 1, detail: 10, signature: [] }], silences: [], motion: [1, 1, 1, 1], audio: [-60, -60, -60, -60] },
        inferred: { pacing: { label: 'low' as const, cutsPerMinute: 0, meanShotSec: 4 }, quietRegions: [], moments: [], gestureCues: gRes.gestures },
        capabilities: { faces: { status: 'unavailable' as const, reason: 'none' }, ocr: { status: 'unavailable' as const, reason: 'none' } },
      } as never,
    ]]);
    const dir = validateDirection({
      beats: [{ id: 'gbeat', at: 'gesture:pointing', kind: 'keyword', title: 'Look Here', place: 'gesture-target', d: 1.8 }],
    });
    const compiled = await compileDirection(dir, {
      tl,
      words: [],
      wordsBy: { v1: [] },
      ratio: '16:9',
      captionPos: 'lower',
      analyses,
      library: [],
      assets: new Map([['v1', { kind: 'video', w: 1280, h: 720, path: vid, dur: 4 }]]),
      importLibrary: async (x) => x,
    });
    assert.equal(compiled.results[0]!.ok, true, compiled.results[0]!.why);
    const sceneOp = compiled.ops.find((o) => o.op === 'scene') as { spec: { choreography?: { gesture?: { kind: string } }[] } } | undefined;
    assert.ok(sceneOp?.spec.choreography?.[0]?.gesture?.kind === 'pointing', 'compiled scene carries gesture choreography attached to physical pointing cue');

    const ed = await api.edit(ctx, { ratio: '16:9', ops: [{ op: 'add', src: 'v1', in: 0, out: 4 }, ...compiled.ops] }) as { ok: number };
    assert.equal(ed.ok, 1);
    const outMp4 = path.join(tmpDir, 'gesture-render.mp4');
    await api.render(ctx, { out: outMp4, quality: 'draft', wait: 120 });
    assert.ok(existsSync(outMp4), 'rendered MP4 with gesture-choreographed scene succeeds cleanly');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
});

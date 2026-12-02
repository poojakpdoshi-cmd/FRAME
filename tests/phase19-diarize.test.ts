import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp, writeFileSync } from 'node:fs';
import { emptyTimeline, newClip } from '../packages/core/src/timeline.ts';
import { compileAss } from '../packages/motion/src/compile.ts';
import { captionScenes } from '../packages/motion/src/captions.ts';
import { understand } from '../packages/story/src/understanding.ts';
import { buildLongform } from '../packages/engine/src/longform.ts';
import { clusterSpeakerEmbeddings } from '../packages/media/src/diarize.ts';
import { plan as setupPlan } from '../packages/engine/src/setup.ts';
import * as api from '../packages/engine/src/api.ts';
import { Project } from '../packages/core/src/project.ts';
import { ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { run } from '../packages/media/src/exec.ts';

function vec(i: number) {
  const v = new Array<number>(12).fill(0);
  v[i % 12] = 1;
  return v;
}

test('#173 setup exposes pinned diarization models & speaker-aware captions + understanding work cleanly', async () => {
  const p = await setupPlan(['speech']);
  const ids = p.components.map((c) => c.id);
  assert.ok(ids.includes('diarize-seg'), 'setup includes pinned pyannote segmentation model');
  assert.ok(ids.includes('diarize-embed'), 'setup includes pinned 3D-Speaker embedding model');

  // Verify caption ASS & Canvas engines handle speaker turns, labels & speakerColors
  const tl = emptyTimeline('16:9', 24);
  tl.clips.push(newClip(tl, 'v1', 0, 5));
  tl.captions = {
    ...tl.captions,
    style: 'clean',
    speakerColors: true,
    speakerLabels: true,
  };
  const words = [
    { w: 'How', s: 0.2, e: 0.5, src: 'v1', i: 0, k: 0, speaker: 'SPEAKER_00' },
    { w: 'fast', s: 0.6, e: 0.9, src: 'v1', i: 1, k: 1, speaker: 'SPEAKER_00' },
    { w: 'Twice', s: 1.0, e: 1.4, src: 'v1', i: 2, k: 2, speaker: 'SPEAKER_01' },
    { w: 'as', s: 1.5, e: 1.8, src: 'v1', i: 3, k: 3, speaker: 'SPEAKER_01' },
    { w: 'fast.', s: 1.9, e: 2.3, src: 'v1', i: 4, k: 4, speaker: 'SPEAKER_01' },
  ];
  const ass = compileAss(tl, words);
  assert.ok(ass.ass.includes('[S1]'), 'ASS dialogue emits anonymous [S1] speaker label');
  assert.ok(ass.ass.includes('[S2]'), 'ASS dialogue emits anonymous [S2] speaker label');
  const scenes = captionScenes(tl, words, 5);
  assert.equal((scenes[0]!.spec as { layers: unknown[] }).layers.length, 2, 'speaker turn splits caption page');

  // Understanding Segment captures speaker metadata
  const dummyAnalysis = {
    schema: 'frame.footage/1' as const,
    provenance: { model: 'heuristic' as const, version: '1' },
    asset: { file: 'x.mp4', dur: 5, analyzedSeconds: 5, w: 1280, h: 720, fps: 24, audio: true },
    observed: {
      shots: [{ id: 's1', t0: 0, t1: 5, cutScore: 0, keyframe: 2.5, luma: 120, motion: 1, detail: 10, signature: [] }],
      silences: [], motion: new Array(10).fill(1), audio: new Array(10).fill(-20),
    },
    inferred: { pacing: { label: 'steady' as const, cutsPerMin: 12, medianShotSec: 5 }, quietRegions: [], moments: [] },
    capabilities: { faces: { status: 'unavailable' as const, reason: 'none' }, ocr: { status: 'unavailable' as const, reason: 'none' } },
  };
  const u = understand(words, dummyAnalysis as never, []);
  assert.ok(u.segments.length >= 1 && u.segments[0]!.speaker, 'understanding segment carries anonymous speaker label');
});

test('#173 longform multi-cam interview switches angles on speaker turns & inspect diarization reports honestly', async (t) => {
  let ffBin: string | undefined;
  try {
    ffBin = (await ffmpegInfo()).ffmpeg;
  } catch {
    t.skip('ffmpeg not installed');
    return;
  }
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p19-diar-'));
  try {
    const camA = path.join(tmpDir, 'camA.mp4');
    const camB = path.join(tmpDir, 'camB.mp4');
    // Shared audio pulse + speech signature so sync pairs align at ~0 offset
    const toneFilter = 'aevalsrc=0.2*sin(2*PI*300*t)*between(t\\,0.5\\,1.5)+0.25*sin(2*PI*500*t)*between(t\\,3.0\\,4.2):s=48000:d=7';
    await run(ffBin, ['-y', '-f', 'lavfi', '-i', 'color=c=0x264653:s=640x360:r=24:d=7', '-f', 'lavfi', '-i', toneFilter, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', camA]);
    await run(ffBin, ['-y', '-f', 'lavfi', '-i', 'color=c=0xe76f51:s=640x360:r=24:d=7', '-f', 'lavfi', '-i', toneFilter, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', camB]);

    const srt = path.join(tmpDir, 'camA.srt');
    writeFileSync(srt, '1\n00:00:00,200 --> 00:00:02,000\nWelcome back to the engineering interview today.\n\n2\n00:00:02,800 --> 00:00:04,800\nThanks for inviting me to explain our compiler.\n');

    const projDir = path.join(tmpDir, 'proj');
    const ctx = { project: projDir, mediaRoots: [tmpDir], detail: 'standard' as const };
    await api.importMedia(ctx, { paths: [camA, camB] });
    await api.transcribe(ctx, { asset: 'v1', engine: 'import', file: srt });

    // 1. Inspect diarization without installed ONNX models fails honestly (no pause heuristic spoof)
    const prevFrameHome = process.env.FRAME_HOME;
    process.env.FRAME_HOME = path.join(tmpDir, 'empty-home');
    let insp: { ok: number; diarization: { status: string; abstained: boolean } };
    try {
      insp = await api.inspect(ctx, { what: 'diarization', asset: 'v1' }) as { ok: number; diarization: { status: string; abstained: boolean } };
    } finally {
      if (prevFrameHome === undefined) delete process.env.FRAME_HOME;
      else process.env.FRAME_HOME = prevFrameHome;
    }
    assert.equal(insp.ok, 1);
    assert.equal(insp.diarization.status, 'unavailable');
    assert.equal(insp.diarization.abstained, true);

    // 2. Inject validated neural diarization into buildLongform -> multi-cam speaker turn cutaway generated
    const p = await Project.open(projDir);
    const diar = clusterSpeakerEmbeddings([
      { t0: 0.1, t1: 2.1, embedding: vec(0), snrDb: 22 },
      { t0: 2.7, t1: 4.9, embedding: vec(1), snrDb: 21 },
    ], 7);
    const analyses = new Map();
    analyses.set('v1', (await api.footageAnalysis(p, { asset: 'v1' })).analysis);
    analyses.set('v2', (await api.footageAnalysis(p, { asset: 'v2' })).analysis);
    const trs = await api.transcriptsFor(p, ['v1', 'v2']);
    const lf = await buildLongform(p, {
      assets: ['v1', 'v2'],
      analyses,
      words: { v1: trs.v1 ?? [], v2: trs.v2 ?? [] },
      diarization: { v1: diar },
    });
    assert.equal(lf.plan.diarization?.speakerCount, 2);
    assert.ok(lf.plan.cutaways.some((c) => c.from === 'v2' && /speaker turn/.test(c.why)), 'speaker turn drives multi-cam angle cutaway to synced v2');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

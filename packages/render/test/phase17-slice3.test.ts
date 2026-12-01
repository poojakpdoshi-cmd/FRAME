/**
 * Phase 17 Slice 3 Unit & Encoded FFmpeg Verification Tests:
 * Covers continuous eyeline reframeKeys, Strategy.framing section shot ladder + buildPlan consumption,
 * quiet negative-space layout opportunity, music mood/BPM tagging, bar-aligned music endings/swells,
 * room-tone floor, expanded SFX generation, duckEnvelope audio mix, two-pass vidstab stabilization,
 * decoded >8% clipping metric, and finish-stage shot color matching + overexposure recovery.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { emptyTimeline, newClip, Project, type Timeline, type TlWord } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { classifyAudioMood } from '../../media/src/library.ts';
import { reframeKeys } from '../../media/src/semantic.ts';
import { ffmpegInfo, probe } from '../../media/src/ffmpeg.ts';
import { direct } from '../../story/src/director.ts';
import { buildPlan } from '../../story/src/plan.ts';
import { sectionShotScale, shotFraming } from '../../story/src/treatments.ts';
import { understand } from '../../story/src/understanding.ts';
import { finalMixArgs, renderAudio } from '../src/audio.ts';
import { unitArgs } from '../src/graph.ts';
import { runInspector } from '../src/inspector.ts';
import { renderTimeline } from '../src/render.ts';
import { SFX_KINDS, sfxFile } from '../src/sfx.ts';
import * as api from '../../engine/src/api.ts';
import { produce } from '../../engine/src/production.ts';

let tmpDir: string;
let ffBin: string | undefined;
let vidNormal: string;
let vidOverexp: string;
let vidBrightClip: string;
let wavBeat: string;
let wavCalm: string;

const mkWords = (text: string, t0 = 0, step = 0.45): TlWord[] =>
  text.split(' ').map((w, i) => ({ w, s: t0 + i * step, e: t0 + i * step + step * 0.85, src: 'v1', i, k: i }));

const baseAnalysis = (dur = 12): FootageAnalysis => ({
  schema: 'frame.footage/1',
  asset: { file: 'v1.mp4', w: 1920, h: 1080, fps: 30, dur, analyzedSeconds: dur, audio: true, truncated: false },
  provenance: [],
  capabilities: {
    shots: { status: 'ok', tool: 'test' },
    motion: { status: 'ok', tool: 'test' },
    quality: { status: 'ok', tool: 'test' },
    audio: { status: 'ok', tool: 'test' },
    speech: { status: 'ok', tool: 'test' },
    faces: { status: 'ok', tool: 'Haar' },
    text: { status: 'unavailable', reason: 'test' },
  },
  observed: {
    shots: [{ id: 's1', t0: 0, t1: dur, cutScore: 0, luma: 115, motion: 1.2, detail: 0.6, signature: [], keyframe: 0 }],
    motion: [1, 1],
    audio: [-20, -20],
    silences: [],
    quality: [],
    gridActivity: [],
    faces: [{ t: 1, boxes: [{ x: 0.5, y: 0.34, w: 0.16, h: 0.22, conf: 0.9 }] }],
  },
  inferred: {
    scenes: [],
    moments: [],
    quietRegions: [{ x: 0.5, y: 0.15, w: 0.8, h: 0.24, activity: 0.04 }],
    pacing: { cutsPerMinute: 3, meanShotSec: dur, label: 'medium' },
    presenter: { x: 0.5, y: 0.45, w: 0.3, h: 0.5, confidence: 0.9, basis: 'face' },
  },
});

before(async () => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), 'frame-p17-s3-'));
  try {
    ffBin = (await ffmpegInfo()).ffmpeg;
  } catch {
    ffBin = undefined;
  }
  if (!ffBin) return;
  vidNormal = path.join(tmpDir, 'normal.mp4');
  vidOverexp = path.join(tmpDir, 'overexp.mp4');
  vidBrightClip = path.join(tmpDir, 'clipped.mp4');
  wavBeat = path.join(tmpDir, 'upbeat-128bpm.wav');
  wavCalm = path.join(tmpDir, 'calm-ambient.wav');

  assert.equal(spawnSync(ffBin, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=4', '-f', 'lavfi', '-i', 'sine=f=220:d=4:sample_rate=48000', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', vidNormal]).status, 0);
  assert.equal(spawnSync(ffBin, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xDCDCDC:s=640x360:r=24:d=4', '-f', 'lavfi', '-i', 'sine=f=260:d=4:sample_rate=48000', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', vidOverexp]).status, 0);
  assert.equal(spawnSync(ffBin, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xFFFFFF:s=320x180:r=24:d=2', '-f', 'lavfi', '-i', 'sine=f=300:d=2:sample_rate=48000', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', vidBrightClip]).status, 0);
  // Upbeat pulsed 128 BPM track (period ~0.468s) vs calm low sine
  assert.equal(spawnSync(ffBin, ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*440*t)*(0.2+0.8*gt(sin(2*PI*2.133*t),0.7))':s=48000:d=6", '-c:a', 'pcm_s16le', wavBeat]).status, 0);
  assert.equal(spawnSync(ffBin, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=196:d=6:sample_rate=48000', '-c:a', 'pcm_s16le', wavCalm]).status, 0);
});

after(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

test('#32, #47, #55, #70, #138, #140, #170: eyeline reframeKeys, section framing ladder, quiet layout opportunity, upscale unsharp', () => {
  // Continuous 1:1 square crop over 1920x1080 landscape with eyeline at y=0.22
  const rf = reframeKeys(
    {
      id: 't1', label: 'person', t0: 0, t1: 6, n: 6, score: 0.9, coverage: 1, speed: 0.1, area: 0.2,
      boxes: [[0, 0.25, 0.15, 0.25, 0.7], [2, 0.45, 0.15, 0.25, 0.7], [4, 0.65, 0.15, 0.25, 0.7]],
    },
    { w: 1920, h: 1080 },
    [9, 16],
    [{ t0: 0 }, { t0: 3.5 }],
    0.22,
  );
  assert.equal(rf.keys.length >= 3, true);
  assert.ok(rf.keys[0]!.cx < rf.keys.at(-1)!.cx, 'crop follows horizontal person travel across shots');

  // Eyeline shotFraming + <720px upscale cap + sectionShotScale
  const sfEye = shotFraming({ x: 0.5, y: 0.4, w: 0.25, h: 0.45 }, 'close', 1920, 0.28);
  assert.equal(sfEye.base, 1.34);
  assert.ok(sfEye.focus.y < 0.3, `eyeline focus keeps upper-third headroom, got ${sfEye.focus.y}`);
  const sfLow = shotFraming({ x: 0.5, y: 0.4, w: 0.25, h: 0.45 }, 'close', 480, 0.28);
  assert.equal(sfLow.clamped, true);
  assert.equal(sfLow.base, 1.25);
  assert.equal(sectionShotScale('hook', 0, undefined, 1920), 'close');
  assert.equal(sectionShotScale('hook', 0, undefined, 480), 'medium');

  // quietRegions layout opportunity + Strategy.framing.sectionPlan -> buildPlan reframe items
  const words = [
    ...mkWords('Look at how this editor saves hours on every single launch.', 0, 0.4),
    ...mkWords('Your timeline stays clean and sharp from start to finish.', 5.5, 0.4),
  ];
  const a = baseAnalysis(11);
  const u = understand(words, a, [], { genre: 'informative' });
  assert.ok(u.opportunities.some((o) => o.kind === 'layout'), 'quiet negative-space region emits layout opportunity');

  const strat = direct({ genre: 'informative', constraints: {} }, a, words, { understanding: u });
  assert.ok(strat.framing.sectionPlan?.length, 'Strategy.framing carries sectionPlan');
  assert.ok(strat.framing.eyeline !== undefined, 'Strategy.framing records eyeline');

  const plan = buildPlan({ asset: 'v1', dur: 11, analysis: a, words, library: [], ratio: '9:16', task: 'informative', baseRev: 1, framing: strat.framing, zooms: true });
  assert.ok(plan.items.some((it) => it.kind === 'reframe' && /section framing/.test(it.reason)), 'buildPlan emits section framing reframe item from Strategy.framing');

  // High-upscale clip injects unsharp filter
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 4, { base: 1.34, focus: { x: 0.5, y: 0.25 } }));
  const ua = unitArgs(tl, { idx: 0, clips: [{ clip: tl.clips[0]!, start: 0, startFrame: 0, frames: 120, transFrames: 0 }] } as never, { v1: { path: 'v1.mp4', kind: 'video', hash: 'h', audio: true, dur: 4 } }, { vcodec: 'libx264', preset: 'ultrafast', crf: 28, scale: 1 }, [], 'out.mp4', undefined, undefined, []);
  assert.match(ua.graph, /unsharp=3:3:0\.45/, 'close upscale injects unsharp clarity recovery');
});

test('#62, #76, #143, #150, #151, #154, #157: music mood/BPM tagging, bar-aligned ending & swells, roomTone, SFX & duckEnvelope render', async (t) => {
  // Mood classifier + SFX expanded kinds + finalMixArgs bar fade, swellAt, roomTone & duckEnvelope
  const calmMeta = classifyAudioMood({ title: 'Soft Ambient Piano Bed', tags: ['chill'], bpm: 78 });
  assert.equal(calmMeta.mood, 'calm');
  assert.equal(calmMeta.energy, 'low');
  const beatMeta = classifyAudioMood({ title: 'Tech Groove', bpm: 128 });
  assert.equal(beatMeta.mood, 'upbeat');

  assert.ok(SFX_KINDS.includes('ui-click') && SFX_KINDS.includes('impact') && SFX_KINDS.includes('chime') && SFX_KINDS.includes('tick') && SFX_KINDS.includes('ambience'));

  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 5));
  tl.music = { src: 'm1', vol: -18, duck: true, fade: 0.8, bpm: 120, swellAt: [3.0], resolveEnd: true };
  tl.master = { roomTone: -56 };
  const mix = finalMixArgs(tl, {
    speechList: 'speech.txt',
    music: { path: 'mus.wav', kind: 'audio', hash: 'hm', audio: true, dur: 10 },
    totalSamples: 5 * 48000,
    out: 'out.m4a',
    duckEnvelope: [{ t0: 0.5, t1: 2.0 }],
  });
  assert.match(mix.graph, /curve=qsin/, 'bar-aligned music ending uses qsin resolution fade');
  assert.match(mix.graph, /1\.33,1/, 'music section swell window applied');
  assert.match(mix.graph, /anoisesrc=c=pink.*-56dB\[rt\]/, 'roomTone noise floor mixed cleanly');
  assert.match(mix.graph, /between\(t,0\.36,2\.25\).*0\.25,1/, 'predictive duckEnvelope dips music 140ms before speech');

  if (!ffBin) { t.skip('ffmpeg not installed'); return; }
  // Real SFX WAV generation + library add audio BPM tagging + real renderAudio with duckEnvelope
  const sfxOut = await sfxFile(path.join(tmpDir, 'sfx-cache'), 'impact');
  assert.ok(existsSync(sfxOut));
  assert.ok((await probe(sfxOut)).dur > 0.2);

  const proj = path.join(tmpDir, 'proj-mus');
  const ctx = { project: proj, mediaRoots: [tmpDir], detail: 'standard' as const };
  const addBeat = await api.library(ctx, { action: 'add', paths: [wavBeat], meta: { kind: 'audio', title: 'Upbeat Launch Track', licence: { id: 'owned' } } }) as { added: { id: string; kind: string; audio?: { bpm?: number; mood: string } }[] };
  assert.equal(addBeat.added[0]!.kind, 'audio');
  assert.ok(addBeat.added[0]!.audio?.mood, 'library audio entry receives mood classification');
  await api.library(ctx, { action: 'add', paths: [wavCalm], meta: { kind: 'audio', title: 'Calm Ambient Bed', tags: ['calm', 'piano'], audio: { mood: 'calm', energy: 'low', bpm: 76 }, licence: { id: 'owned' } } });

  const lib = (await api.readLibrary(await Project.open(proj))).entries;
  const sProd = direct({ genre: 'product', constraints: { music: 'auto' } }, baseAnalysis(8), mkWords('Try Stitch today'), {
    music: lib.filter((e) => e.kind === 'audio').map((e) => ({ id: `library:${e.id}`, tags: e.tags, ...(e.audio && { audio: e.audio }) })),
  });
  assert.ok(sProd.audio.music?.startsWith('library:L'), 'music:auto picks compatible library track');

  // Render real mixed audio with duckEnvelope + roomTone + swell and confirm zero error
  const mixOut = path.join(tmpDir, 'duck-test.m4a');
  const workDir = path.join(tmpDir, 'work');
  mkdirSync(workDir, { recursive: true });
  const mixStats = await renderAudio({
    tl,
    placed: [{ clip: tl.clips[0]!, start: 0, dur: 4, startFrame: 0, frames: 120, transFrames: 0 }] as never,
    media: {
      v1: { path: vidNormal, kind: 'video', hash: 'hv', audio: true, dur: 4 },
      m1: { path: wavCalm, kind: 'audio', hash: 'hm', audio: true, dur: 6 },
    },
    sfx: [],
    frames: 120,
    duckEnvelope: [{ t0: 0.4, t1: 1.8 }],
    out: mixOut,
    stemDir: path.join(tmpDir, 'stems'),
    work: workDir,
    temps: new Set(),
  });
  assert.ok(mixStats.stems >= 1 && existsSync(mixOut));
});

test('#17, #155, #156, #159, #167: >8% pixel clipping metric, two-pass vidstab render & finish color/compress', async (t) => {
  if (!ffBin) { t.skip('ffmpeg not installed'); return; }

  // #155: clipped white video (>8% pixels > 246) triggers colour-clipping advisory with clipHighShare
  const tlClip = emptyTimeline('16:9', 24);
  tlClip.clips.push(newClip(tlClip, 'v1', 0, 2));
  const rep = await runInspector(tlClip, [], { renderedPath: vidBrightClip });
  assert.ok((rep.metrics.clipHighShare ?? 0) > 0.9, `expected clipHighShare > 0.9, got ${rep.metrics.clipHighShare}`);
  assert.ok(rep.findings.some((f) => f.code === 'colour-clipping'), 'colour-clipping advisory emitted on clipped highlights');

  // #159: two-pass vidstab render produces valid stabilized MP4 without filter errors
  const projStabDir = path.join(tmpDir, 'proj-stab');
  const imported = await api.importMedia({ project: projStabDir, mediaRoots: [tmpDir], detail: 'standard' }, { paths: [vidNormal] }) as { assets: { id: string }[] };
  const projStab = await Project.open(projStabDir);
  const tlStab = emptyTimeline('16:9', 24);
  tlStab.clips.push(newClip(tlStab, imported.assets[0]!.id, 0, 2, { stabilize: { shakiness: 4, smoothing: 8, accuracy: 8 } }));
  const rStab = await renderTimeline(projStab, tlStab, {}, { out: path.join(tmpDir, 'stab-out.mp4'), preview: true });
  assert.ok(existsSync(rStab.out) && rStab.verified.w > 0);

  // #17, #142, #148, #156, #167: multi-clip production finish applies shot match, compress & roomTone + reference cache reuse
  const projProd = path.join(tmpDir, 'proj-multi');
  const ctx = { project: projProd, mediaRoots: [tmpDir], detail: 'standard' as const };
  await api.importMedia(ctx, { paths: [vidNormal, vidOverexp] });
  const srt1 = path.join(tmpDir, 'v1s.srt');
  const srt2 = path.join(tmpDir, 'v2s.srt');
  writeFileSync(srt1, '1\n00:00:00,200 --> 00:00:03,200\nWelcome to the normal studio clip.\n');
  writeFileSync(srt2, '1\n00:00:00,200 --> 00:00:03,200\nNow compare this bright second clip.\n');
  await api.transcribe(ctx, { asset: 'v1', engine: 'import', file: srt1 });
  await api.transcribe(ctx, { asset: 'v2', engine: 'import', file: srt2 });

  const refRes = await api.reference(ctx, { asset: 'v1', style: true }) as { style?: { pacing: unknown } };
  assert.ok(refRes.style?.pacing, 'video_reference style:true returns cached StyleProfile');

  await produce(ctx, { action: 'start', id: 'pMulti', assets: ['v1', 'v2'], genre: 'informative', reference: 'v1', until: 'finish' });
  const finalTl = await (await Project.open(projProd)).timeline();
  assert.ok(finalTl.clips.length >= 2);
  assert.ok(finalTl.clips.some((c) => !!c.color), 'finish stage applied corrective/shot-matched color grade across multi-clip cuts');
  assert.ok(finalTl.clips.every((c) => !!c.audio?.comp || c.mute), 'finish stage applied dialogue compression on speech clips');
  assert.equal(finalTl.master?.roomTone, -56, 'multi-clip finish stage applies continuous -56 dB roomTone');
});

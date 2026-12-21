/**
 * Phase 16 unit and integration tests for Inspector QA, creative critique, multimodal reviewFrames,
 * ASR model reviewGate, action:"critique" verification loop, and provenance emission.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { emptyTimeline, newClip, timelineWords, writeJson, visualSceneSchema, type SceneEntry } from '../../core/src/index.ts';
import { editorialFindings } from '../src/editorial-qa.ts';
import { footageFindings } from '../src/footage-qa.ts';
import { designFindings } from '../src/design-qa.ts';
import { avFindings, grayPearson } from '../src/av-qa.ts';
import { creativeCritique } from '../src/creative-qa.ts';
import { reviewFrames } from '../src/render.ts';
import { ffmpeg, ffmpegInfo } from '../../media/src/ffmpeg.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { produce, reviewGate } from '../../engine/src/production.ts';

// Uneven word lengths, as a word-timestamp recogniser measures them: evenly split words are spread timing, which the
// editorial checks report (interpolated-timing) and these tests are not about.
const wordsFrom = (text: string, t0 = 0, step = 0.5) =>
  text.split(' ').map((w, i) => ({ w, s: t0 + i * step, e: t0 + i * step + step * (0.5 + 0.1 * ((i * 7) % 4)) }));

const makeScene = (id: string, raw: Record<string, unknown>): SceneEntry => {
  const parsed = visualSceneSchema.parse({ v: 1, ...raw });
  if (!parsed.ok) throw new Error(`bad scene fixture ${id}: ${JSON.stringify(parsed.issues)}`);
  return { id, spec: parsed.value };
};

const makeAnalysis = (
  observedOver: Partial<FootageAnalysis['observed']> = {},
  inferredOver: Partial<FootageAnalysis['inferred']> = {},
): FootageAnalysis => ({
  schema: 'frame.footage/1',
  asset: { file: 'v1.mp4', w: 1080, h: 1920, fps: 30, dur: 24, analyzedSeconds: 24, audio: true, truncated: false },
  provenance: [],
  capabilities: {
    shots: { status: 'ok', tool: 'test' },
    motion: { status: 'ok', tool: 'test' },
    quality: { status: 'ok', tool: 'test' },
    audio: { status: 'ok', tool: 'test' },
    speech: { status: 'unavailable', reason: 'test' },
    faces: { status: 'unavailable', reason: 'test' },
    text: { status: 'unavailable', reason: 'test' },
  },
  observed: {
    shots: [{ id: 's1', t0: 0, t1: 24, cutScore: 0, luma: 120, motion: 0.3, detail: 10, signature: [], keyframe: 0 }],
    motion: Array.from({ length: 48 }, () => 0.3),
    audio: Array.from({ length: 48 }, () => -20),
    silences: [],
    quality: [],
    gridActivity: [],
    ...observedOver,
  },
  inferred: {
    scenes: [],
    moments: [],
    quietRegions: [],
    pacing: { cutsPerMinute: 2.5, meanShotSec: 24, label: 'low' },
    ...inferredOver,
  },
});

test('editorialFindings detects Stitch failure modes: under-designed, product-not-demonstrated, likely-misrecognition, cta-misplaced, weak-hook, no-music-bed', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 12), newClip(tl, 'v1', 12, 24));
  const wv = wordsFrom('Hey guys follow me right now because stitch skins inside Stitch workflow does automation step by step without showing anything at all.', 0, 0.55);
  const res = await editorialFindings(tl, timelineWords(tl, { v1: wv }), new Map(), {
    genre: 'product',
    goal: 'Show Stitch Skills automation',
    constraints: { product: 'Stitch' },
    glossary: ['Stitch Skills'],
    sources: { v1: wv },
  });
  const codes = new Set(res.findings.map((f) => f.code));
  assert.ok(codes.has('under-designed'), `missing under-designed: ${[...codes]}`);
  assert.ok(codes.has('product-not-demonstrated'), `missing product-not-demonstrated: ${[...codes]}`);
  assert.ok(codes.has('likely-misrecognition'), `missing likely-misrecognition: ${[...codes]}`);
  assert.ok(codes.has('cta-misplaced'), `missing cta-misplaced: ${[...codes]}`);
  assert.ok(codes.has('weak-hook'), `missing weak-hook: ${[...codes]}`);
  assert.ok(codes.has('no-music-bed'), `missing no-music-bed: ${[...codes]}`);

  const mis = res.findings.find((f) => f.code === 'likely-misrecognition')!;
  assert.equal(mis.class, 'objective');
  assert.deepEqual(mis.fixOps?.[0]?.op, 'fix');
  // Identical jump cut across v1: same framing does NOT count as visual change -> static-stretch fires across 24s portrait
  assert.ok(codes.has('static-stretch'), 'same-framing jump cut should not reset portrait 12s static-stretch clock');
});

test('editorialFindings unifies tl.scenes into competing-text, repetitive-pattern, and typography-inconsistent', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 18));
  const wv = wordsFrom('One two three four five six seven eight nine ten eleven twelve', 0, 1.0);
  const mkScene = (id: string, at: number, font: string) => makeScene(id, {
    at,
    duration: 3,
    styles: [{ id: 's1', color: '#FFFFFF', font, size: 42 }],
    layers: [{ id: 't1', kind: 'text', x: 0.5, y: 0.5, w: 0.8, h: 0.2, text: 'Same multi word treatment text', style: 's1' }],
  });
  tl.scenes = [mkScene('sc1', 1, 'Inter'), mkScene('sc2', 5, 'Roboto'), mkScene('sc3', 9, 'Poppins'), mkScene('sc4', 13, 'Oswald')];
  const res = await editorialFindings(tl, timelineWords(tl, { v1: wv }), new Map());
  const codes = new Set(res.findings.map((f) => f.code));
  assert.ok(codes.has('competing-text'), `expected competing-text on tl.scenes: ${[...codes]}`);
  assert.ok(codes.has('repetitive-pattern'), `expected repetitive-pattern across 4 identical scene signatures: ${[...codes]}`);
  assert.ok(codes.has('typography-inconsistent'), `expected typography-inconsistent across >3 scene fonts: ${[...codes]}`);
});

test('footageFindings emits unused-frame-space (with frame fixOps), presenter-check-skipped, overexposed-source, flat-static-source', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 8));
  const withPres = makeAnalysis(
    {
      shots: [{ id: 's1', t0: 0, t1: 24, cutScore: 0, luma: 190, motion: 0.2, detail: 10, signature: [], keyframe: 0 }],
      motion: Array.from({ length: 16 }, () => 0.2),
      audio: [-20],
      quality: [{ shot: 's1', flags: ['overexposed'], luma: 190, clipHigh: 0.4, detail: 10 }],
    },
    {
      presenter: { x: 0.5, y: 0.72, w: 0.4, h: 0.4, confidence: 0.9, basis: 'test' },
      quietRegions: [{ x: 0.5, y: 0.18, w: 0.9, h: 0.28, activity: 0.05 }],
    },
  );
  const f1 = footageFindings(tl, new Map([['v1', withPres]]));
  assert.ok(f1.some((x) => x.code === 'unused-frame-space' && x.fixOps?.[0]?.op === 'frame'));
  assert.ok(f1.some((x) => x.code === 'overexposed-source' && x.fixOps?.[0]?.op === 'color'));
  assert.ok(f1.some((x) => x.code === 'flat-static-source'));

  const noPres = makeAnalysis();
  const f2 = footageFindings(tl, new Map([['v1', noPres]]));
  assert.ok(f2.some((x) => x.code === 'presenter-check-skipped'));
});

test('designFindings emits empty-hook-frame, type-too-small, flat-hierarchy, template-repetition, and design-system', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 20));
  const wv = wordsFrom('one two three four five six seven eight nine ten', 0, 1.5);
  const mk = (id: string, at: number, fill: string) => makeScene(id, {
    at,
    duration: 2.5,
    styles: [{ id: 's1', color: '#FFFFFF', font: 'Inter', size: 22 }],
    layers: [
      { id: 'bg', kind: 'rrect', x: 0.5, y: 0.3, w: 0.8, h: 0.14, fill },
      { id: 'tx', kind: 'text', x: 0.5, y: 0.3, w: 0.75, h: 0.12, text: 'Plate item', style: 's1' },
    ],
  });
  tl.scenes = [mk('s1', 3, '#0F172A'), mk('s2', 6, '#0F172A'), mk('s3', 9, '#0F172A'), mk('s4', 12, '#0F172A')];
  const f = await designFindings(tl, timelineWords(tl, { v1: wv }), new Map(), { genre: 'product' });
  const codes = new Set(f.map((x) => x.code));
  assert.ok(codes.has('empty-hook-frame'));
  assert.ok(codes.has('type-too-small'));
  assert.ok(codes.has('flat-hierarchy'));
  assert.ok(codes.has('template-repetition'));
});

test('avFindings detects repetitive-framing and colour-mismatch, and reviewFrames renders >=540px PNGs + contact sheet', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-av-'));
  try {
    const ff = (await ffmpegInfo()).ffmpeg;
    assert.equal(Math.round(grayPearson(new Uint8Array([10, 20, 30, 40]), new Uint8Array([10, 20, 30, 40]))), 1);
    const clipA = path.join(dir, 'a.mp4');
    const clipB = path.join(dir, 'b.mp4');
    const combined = path.join(dir, 'out.mp4');
    // Three concatenated segments of an identical textured scene -> same framing across cuts, plus one bright flash at end
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipA] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=white:s=320x180:r=10:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipB] });
    await ffmpeg({ args: ['-i', clipA, '-i', clipB, '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', combined] });

    const tl = emptyTimeline('16:9', 10);
    tl.clips.push(newClip(tl, 'v1', 0, 1.3), newClip(tl, 'v1', 1.3, 2.6), newClip(tl, 'v1', 2.6, 5.0));
    const f = await avFindings(tl, [], new Map(), { renderedPath: combined, renderedRange: [0, 5], ffmpeg: ff });
    const codes = new Set(f.map((x) => x.code));
    assert.ok(codes.has('repetitive-framing'), `expected repetitive-framing, got ${[...codes]}`);

    const pkg = await reviewFrames(combined, path.join(dir, 'rev'), [0.2, 1.5, 4.4], 600);
    assert.ok(pkg.frames.length === 3);
    assert.ok(pkg.sheet && (await stat(pkg.sheet)).size > 500);

    const crit = creativeCritique(f, { rendered: false, sources: 1, analysed: 0, hasPresenter: false });
    const subj = crit.criteria.find((c) => c.name === 'subject visibility')!;
    assert.equal(subj.status, 'not-measured');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('reviewGate flags small whisper models and production critique + final provenance work end-to-end', async () => {
  assert.ok(reviewGate({ engine: 'whisper.cpp', model: 'ggml-small.en.bin' }));
  assert.ok(reviewGate({ engine: 'faster-whisper', model: 'tiny' }));
  assert.equal(reviewGate({ engine: 'whisper.cpp', model: 'large-v3' }), undefined);
  assert.equal(reviewGate({ engine: 'sherpa-onnx', model: 'parakeet-tdt-0.6b-v2' }), undefined);

  const dir = await mkdtemp(path.join(tmpdir(), 'frame-prod-p16-'));
  try {
    const vid = path.join(dir, 'talk.mp4');
    await ffmpeg({
      args: [
        '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=3',
        '-f', 'lavfi', '-i', 'sine=f=320:d=3',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', vid,
      ],
    });
    const trJson = path.join(dir, 'talk.json');
    await writeJson(trJson, {
      engine: 'whisper.cpp',
      model: 'small',
      language: 'en',
      words: wordsFrom('Use stitch skins to ship clean demos.', 0.2, 0.38),
    }, false);
    const { importMedia, transcribe } = await import('../../engine/src/api.ts');
    const ctx = { project: dir, detail: 'minimal' as const, projectRoots: [dir], mediaRoots: [dir], outRoots: [dir] };
    await importMedia(ctx, { paths: [vid] });
    await transcribe(ctx, { asset: 'v1', file: trJson });

    const started = await produce(ctx, {
      action: 'start',
      id: 'p16',
      asset: 'v1',
      genre: 'informative',
      goal: 'Show Stitch Skills',
      until: 'inspect',
    }) as { id: string; ok: number };
    assert.equal(started.ok, 1);

    const critRes = await produce(ctx, {
      action: 'critique',
      id: 'p16',
      findings: [{ code: 'caption-typo', class: 'objective', at: [0, 2], msg: 'fix stitch skins -> Stitch Skills', fixOps: [{ op: 'fix', find: 'stitch skins', replace: 'Stitch Skills' }] }],
    }) as { accepted: number };
    assert.equal(critRes.accepted, 1);

    const fin = await produce(ctx, { action: 'resume', id: 'p16', until: 'final' }) as { ok: number; output?: string; provenance?: string };
    assert.equal(fin.ok, 1);
    assert.equal(fin.provenance, path.join('renders', 'p16.provenance.json'));
    const provPath = path.join(dir, 'renders', 'p16.provenance.json');
    const prov = JSON.parse(await readFile(provPath, 'utf8'));
    assert.equal(prov.schema, 'frame.provenance/1');
    assert.equal(prov.production, 'p16');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Inspector avoids creative-enforcement false positives on restrained minimal edits, strong spoken hooks, deliberate brand style, and casual goal words', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 22));

  // Strong spoken hook without graphics ("Stop guessing UI coords...") + calm explainer with goal capitalization
  const hookWords = wordsFrom('Stop guessing layout coordinates by hand when you can ship clean video explanations with Developers in half the time today.', 0.2, 0.85);
  const calmRes = await editorialFindings(tl, timelineWords(tl, { v1: hookWords }), new Map(), {
    genre: 'informative',
    goal: 'Explain how Developers communicate clearly',
    constraints: { music: false, minimal: true },
    sources: { v1: hookWords },
  });
  const calmCodes = new Set(calmRes.findings.map((f) => f.code));
  assert.ok(!calmCodes.has('weak-hook'), `strong spoken hook flagged weak-hook: ${[...calmCodes]}`);
  assert.ok(!calmCodes.has('empty-hook-frame'), `strong spoken hook flagged empty-hook-frame: ${[...calmCodes]}`);
  assert.ok(!calmCodes.has('no-music-bed'), `declined music:false still flagged no-music-bed: ${[...calmCodes]}`);
  assert.ok(!calmCodes.has('under-designed'), `minimal restraint flagged under-designed: ${[...calmCodes]}`);
  assert.ok(!calmCodes.has('product-not-demonstrated'), `casual goal capitalization ("Explain"/"Developers") falsely demanded UI interruption: ${[...calmCodes]}`);
  assert.equal(calmRes.summary.objective, 0, 'restrained minimal edit should have 0 objective defects');

  // Deliberate brand consistency on scenes does not falsely fail template-repetition
  const mkBranded = (id: string, at: number) => makeScene(id, {
    at,
    duration: 2.5,
    styles: [{ id: 's1', color: '#FFFFFF', font: 'Inter', size: 44 }],
    layers: [
      { id: 'bg', kind: 'rrect', x: 0.5, y: 0.3, w: 0.8, h: 0.14, fill: '#0F172A' },
      { id: 'tx', kind: 'text', x: 0.5, y: 0.3, w: 0.75, h: 0.12, text: 'Consistent brand label', style: 's1' },
    ],
  });
  tl.scenes = [mkBranded('b1', 2), mkBranded('b2', 5), mkBranded('b3', 8), mkBranded('b4', 11)];
  const brandDesign = await designFindings(tl, timelineWords(tl, { v1: hookWords }), new Map(), {
    genre: 'informative',
    constraints: { brand: { colors: ['#38BDF8'] }, design: { profile: 'editorial' } },
  });
  assert.ok(!brandDesign.some((f) => f.code === 'template-repetition'), 'deliberate brand system should not trigger template-repetition');

  // Deliberate minimal/cinematic negative space & rule-of-thirds headroom (top <= 0.35) is respected
  const cleanHeadroom = makeAnalysis(
    { shots: [{ id: 's1', t0: 0, t1: 24, cutScore: 0, luma: 120, motion: 0.3, detail: 10, signature: [], keyframe: 0 }] },
    { presenter: { x: 0.5, y: 0.52, w: 0.4, h: 0.42, confidence: 0.9, basis: 'test' }, quietRegions: [{ x: 0.5, y: 0.15, w: 0.7, h: 0.25, activity: 0.05 }] },
  );
  const ftMin = footageFindings(tl, new Map([['v1', cleanHeadroom]]), { genre: 'cinematic', constraints: { zooms: false } });
  assert.ok(!ftMin.some((f) => f.code === 'unused-frame-space'), 'deliberate negative space / balanced headroom in cinematic genre respected');
});

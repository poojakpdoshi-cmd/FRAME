/**
 * Phase 16 unit tests for story, captions, typography, treatments, understanding, longform, and direction/2.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultCaptions, emptyTimeline, newClip, timelineWords, applyOps, RATIOS, type TlWord } from '../../core/src/index.ts';
import { AssDoc } from '../../motion/src/ass.ts';
import { applyCaptionFixes, compileCaptions, paginate } from '../../motion/src/captions.ts';
import { soundCues } from '../src/temporal.ts';
import { gridPresenter, presenterBox, designSystem, shotFraming } from '../src/treatments.ts';
import { buildPlan } from '../src/plan.ts';
import { understand, mergeUnderstanding } from '../src/understanding.ts';
import { unitsOf, chaptersOf, narrativeOrder, type SourceInfo } from '../src/longform.ts';
import { compilePreset } from '../src/presets.ts';
import { BEAT_KINDS, DIRECTION_SCHEMA, compileDirection, script, validateDirection } from '../../engine/src/direction.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';

const wordsFrom = (text: string, t0 = 0, step = 0.45): TlWord[] =>
  text.split(' ').map((w, i) => ({ w, s: t0 + i * step, e: t0 + i * step + step * 0.8, src: 'v1', i, k: i }));

const baseAnalysis = (
  observedOver: Partial<FootageAnalysis['observed']> = {},
  inferredOver: Partial<FootageAnalysis['inferred']> = {},
): FootageAnalysis => ({
  schema: 'frame.footage/1',
  asset: { file: 'v1.mp4', w: 1920, h: 1080, fps: 30, dur: 20, analyzedSeconds: 20, audio: true, truncated: false },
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
    shots: [{ id: 's1', t0: 0, t1: 20, cutScore: 0, luma: 110, motion: 1, detail: 1, signature: [], keyframe: 0 }],
    motion: [1, 1],
    audio: [-20, -20],
    silences: [],
    quality: [],
    gridActivity: [],
    ...observedOver,
  },
  inferred: {
    scenes: [],
    moments: [],
    quietRegions: [],
    pacing: { cutsPerMinute: 3, meanShotSec: 10, label: 'medium' },
    ...inferredOver,
  },
});

test('applyCaptionFixes replaces single words and multi-word phrases while preserving punctuation', () => {
  const words = wordsFrom('Use Stitch Skins, a great AI-generated tool.');
  const fixed = applyCaptionFixes(words, [
    ['stitch skins', 'Stitch Skills'],
    ['tool', 'workflow'],
  ]);
  const text = fixed.map((w) => w.w).join(' ');
  assert.equal(text, 'Use Stitch Skills, a great AI-generated workflow.');
  assert.ok(fixed[1]!.s < fixed[2]!.e);
  // Expansion (1 token -> 2 tokens) redistributes word durations monotonically
  const expanded = applyCaptionFixes(wordsFrom('Try StitchLabs today.'), [['stitchlabs', 'Stitch Labs']]);
  assert.equal(expanded.length, 4);
  assert.equal(expanded.map((w) => w.w).join(' '), 'Try Stitch Labs today.');
  assert.ok(expanded[1]!.e <= expanded[2]!.s + 1e-6);
});

test('captions paginate and compile with emphasis words and measured fitting without crashing', () => {
  const cap = { ...defaultCaptions(), style: 'kinetic' as const, emphasis: true, emphasisWords: ['skills'], fix: [['skins', 'Skills'] as [string, string]] };
  const words = wordsFrom('Stitch skins really shine for fast video-editing workflows.');
  const pages = paginate(words, cap, 22);
  assert.ok(pages.length >= 2);
  assert.ok(pages.some((p) => p.words.some((w) => w.w.includes('Skills'))));
  const [W, H] = RATIOS['9:16'];
  const doc = new AssDoc(W, H);
  compileCaptions(doc, words, cap, 'Inter', 10, { reservePresenter: { x: 0.5, y: 0.42, w: 0.4, h: 0.35 } });
  assert.match(doc.toString(), /SKILLS/);
});

test('soundCues emit negative dB levels and skip dense speech or quiet zones', () => {
  const denseSpeech = wordsFrom('one two three four five six seven eight nine ten', 0, 0.32);
  const { cues, skipped } = soundCues(
    [
      { id: 'c_dense', t: 1.5 },
      { id: 'c_quiet', t: 6.0 },
      { id: 'c_open', t: 11.0 },
    ],
    denseSpeech,
    { kind: 'whoosh', quiet: [[5, 8]], gap: 2 },
  );
  assert.equal(skipped.length, 2);
  assert.equal(cues.length, 1);
  assert.ok(cues[0]!.vol <= -14 && cues[0]!.vol >= -30, `expected negative dB vol, got ${cues[0]!.vol}`);
});

test('treatments Haar gridPresenter fallback handles low-confidence presenter and designSystem honours referenceAccent', () => {
  const analysis = baseAnalysis(
    { gridActivity: [0.1, 0.25, 0.1, 0.15, 0.85, 0.15, 0.1, 0.7, 0.1] },
    { presenter: { x: 0.5, y: 0.5, w: 0.4, h: 0.5, confidence: 0.2, basis: 'test' } },
  );
  const grid = gridPresenter(analysis);
  assert.ok(grid, 'expected gridPresenter fallback when presenter confidence < 0.4');
  assert.ok(presenterBox(analysis, '9:16'));
  const design = designSystem(analysis, [], { referenceAccent: '#FF6B35', genre: 'product' });
  assert.equal(design.accent, '#FF6B35');
});

test('understanding merges frame.understanding/1 and flags mid-video CTA as restructure opportunity', () => {
  const words = [
    ...wordsFrom('How do we ship better demos.', 0, 0.5),
    ...wordsFrom('Follow me for more tips right now.', 4, 0.5),
    ...wordsFrom('Then compare latency versus legacy tools.', 9, 0.5),
    ...wordsFrom('Benchmarks show 3x speedup with proof.', 14, 0.5),
  ];
  const base = understand(words, baseAnalysis(), [], { product: 'Stitch', genre: 'product' });
  assert.ok(base.opportunities.some((o) => o.kind === 'restructure'), 'mid-video CTA flagged as restructure');
  assert.ok(base.segments.some((s) => s.purpose.label === 'comparison' || s.purpose.label === 'proof'));
  const merged = mergeUnderstanding(base, {
    schema: 'frame.understanding/1',
    products: ['Stitch Studio'],
    glossary: ['Stitch', 'Skills'],
    opportunities: [{ kind: 'layout', at: [1, 4], purpose: 'frame product cleanly', treatment: 'media_split' }],
  });
  assert.ok(merged.products.includes('Stitch Studio'));
  assert.ok(merged.glossary?.includes('Skills'));
  assert.equal(merged.opportunities[0]!.kind, 'layout');
});

test('longform ordinal anchoring avoids splitting middle clauses and orders chapters properly', () => {
  const sA: SourceInfo = {
    id: 'a',
    kind: 'video',
    dur: 12,
    audio: true,
    words: [
      { w: 'Welcome', s: 0.1, e: 0.4 },
      { w: 'today', s: 0.5, e: 0.8 },
      { w: 'we', s: 0.9, e: 1.1 },
      { w: 'will', s: 1.2, e: 1.5 },
      { w: 'show', s: 1.6, e: 1.9 },
      { w: 'the', s: 2.0, e: 2.2 },
      { w: 'first', s: 2.3, e: 2.6 }, // mid-sentence "first", not ordinal opener
      { w: 'workflow.', s: 2.7, e: 3.1 },
    ],
  };
  const sB: SourceInfo = {
    id: 'b',
    kind: 'video',
    dur: 10,
    audio: true,
    words: [
      { w: 'Thanks', s: 0.1, e: 0.4 },
      { w: 'for', s: 0.5, e: 0.7 },
      { w: 'watching,', s: 0.8, e: 1.2 },
      { w: 'follow', s: 1.3, e: 1.6 },
      { w: 'for', s: 1.7, e: 1.9 },
      { w: 'more.', s: 2.0, e: 2.4 },
    ],
  };
  const srcs = new Map([['a', sA], ['b', sB]]);
  const chs = chaptersOf(unitsOf([sB, sA]), srcs);
  const { chapters } = narrativeOrder(chs, srcs, ['b', 'a']);
  assert.equal(chapters[0]!.sources[0], 'a', 'intro placed before outro');
  assert.equal(chapters.at(-1)!.attributes.role, 'outro');
  assert.equal(chs.find((c) => c.sources[0] === 'a')?.attributes.ordinal, undefined);
});

test('frame.direction/2 validates and compiles extended beat kinds, script roles, and media_focus region crop', async () => {
  assert.equal(DIRECTION_SCHEMA, 'frame.direction/2');
  assert.ok(BEAT_KINDS.includes('keyword') && BEAT_KINDS.includes('hook') && BEAT_KINDS.includes('end_card') && BEAT_KINDS.includes('shot'));
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 20));
  const wv = wordsFrom('Here is Stitch workflow! First point matters. Second gain is 40 percent. Thanks for watching.', 0, 0.8);
  const sents = script(tl, { v1: wv });
  assert.ok(sents.length >= 3 && sents.every((s) => typeof s.role === 'string'));

  const dir = validateDirection({
    schema: 'frame.direction/2',
    beats: [
      { at: 0.2, kind: 'hook', title: '*Stitch* Demo', subtitle: 'Watch how fast' },
      { at: 3.0, kind: 'keyword', title: 'Zero *Setup*', d: 1.6 },
      { at: 5.5, kind: 'quote', title: 'Ship in half the time', subtitle: 'Founder' },
      { at: 7.5, kind: 'chapter', title: 'Benchmarks', section: 2 },
      { at: 9.5, kind: 'stat', stat: { value: 40, unit: '%', label: 'Faster edits' } },
      { at: 12.0, kind: 'compare', compare: { leftTitle: 'Before', leftPoints: ['Manual cuts'], rightTitle: 'After', rightPoints: ['Directed beats'] } },
      { at: 14.5, kind: 'shot', shot: 'close' },
      { at: 16.5, kind: 'end_card', title: 'Try *Stitch*', subtitle: 'Link in bio' },
    ],
  });
  const compiled = await compileDirection(dir, {
    tl,
    words: timelineWords(tl, { v1: wv }),
    wordsBy: { v1: wv },
    ratio: '9:16',
    captionPos: 'lower',
    analyses: new Map(),
    library: [],
    assets: new Map([['v1', { kind: 'video', w: 1920, h: 1080 }]]),
    importLibrary: async (id) => id,
  });
  assert.ok(compiled.results.every((r) => r.ok), JSON.stringify(compiled.results));
  const res = applyOps(tl, compiled.ops as never, { transcripts: { v1: wv }, assets: { v1: { dur: 20, kind: 'video' } } });
  assert.ok((res.tl.scenes?.length ?? 0) >= 6);

  // media_focus compiles region crop cleanly
  const focus = compilePreset({
    kind: 'media_focus',
    asset: 'i1',
    region: { x: 0.4, y: 0.3, w: 0.4, h: 0.35 },
    at: 0,
    duration: 3,
  } as never, { ratio: '9:16' });
  const imgLayer = focus.spec.layers.find((l) => l.kind === 'image') as { crop?: { x: number; w: number } } | undefined;
  assert.ok(imgLayer?.crop && imgLayer.crop.w < 1, 'media_focus sets crop window on image layer');
});

test('Phase 16 recovery: $tokens + autoCorrectScenes, section rotation, b:N beatGrid snap, marker lookup, shotFraming cap, dialogue chain', async () => {
  // 1. shotFraming caps upscale <= 1.25 on sub-720px sources, allows 1.34 on 1080p+
  const low = shotFraming({ x: 0.5, y: 0.45, w: 0.3, h: 0.4 }, 'close', 640);
  const hd = shotFraming({ x: 0.5, y: 0.45, w: 0.3, h: 0.4 }, 'close', 1920);
  assert.equal(low.base, 1.25);
  assert.equal(low.clamped, true);
  assert.equal(hd.base, 1.34);
  assert.ok(!hd.clamped);

  // 2. buildPlan emits dialogue speech chain
  const plan = buildPlan({
    asset: 'v1', dur: 12, analysis: baseAnalysis(), words: wordsFrom('Testing audio chain setup.'),
    library: [], ratio: '9:16', task: 'informative', baseRev: 0,
  });
  const audioOp = plan.items.find((i) => i.kind === 'audio')?.ops[0];
  assert.deepEqual({ hp: audioOp?.hp, eq: audioOp?.eq, deess: audioOp?.deess, comp: audioOp?.comp }, { hp: 80, eq: 'dialogue', deess: 0.2, comp: 'medium' });

  // 3. compileDirection: compose, section style rotation, b:N / snap beatGrid, UI DOM marker lookup, raw scene $token substitution
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 20));
  const wv = [
    ...wordsFrom('Opening hook statement here.', 0.4, 0.45),
    ...wordsFrom('Now look at the export panel.', 4.5, 0.45),
    ...wordsFrom('Third section shows speed.', 9.0, 0.45),
  ];
  const dir = validateDirection({
    schema: 'frame.direction/2',
    structure: [{ sentence: 'v1:1', hold: 0.3 }, 'v1:2', 'v1:3'],
    sections: [
      { id: 'intro', startSentence: 'v1:1', profile: 'tech', accent: '#FF3B30' },
      { id: 'demo', startSentence: 'v1:2', profile: 'editorial', accent: '#2563EB' },
    ],
    beats: [
      {
        at: 0.2, kind: 'compose', section: 'intro', snap: true, d: 2.5,
        layout: 'stack',
        blocks: [{ kind: 'headline', text: 'Hero Hook' }, { kind: 'stat', value: 95, unit: '%' }],
      },
      {
        at: 'b:2', kind: 'ui', section: 'demo', asset: 'library:LUI', spotlight: true, d: 3.5,
        clicks: [{ marker: 'Export CSV', t: 1 }],
      },
      {
        at: { sentence: 'v1:3' }, kind: 'scene', section: 'demo', d: 2.5,
        spec: {
          styles: [{ id: 'h', font: '$head', size: 72, color: '$text' }],
          layers: [
            { id: 'bg', kind: 'rrect', x: 0.5, y: 0.3, w: 0.6, h: 0.14, fill: '$panel', strokeColor: '$accent', strokeWidth: 3, overlap: true },
            { id: 'tx', kind: 'text', text: 'Custom Canvas', style: 'h', x: 0.5, y: 0.3, w: 0.55, h: 0.1 },
          ],
        },
      },
    ],
  });
  const libEntry = {
    id: 'LUI', file: '/tmp/ui.png', sha256: 'abc', kind: 'image' as const, added: new Date().toISOString(), bytes: 1024,
    w: 1280, h: 800, title: 'App UI', tags: ['ui'], provenance: 'screen-capture' as const, licence: { id: 'owned', status: 'declared' as const, verified: false },
    genuine: true,
    markers: [{ label: 'Export CSV', t: 0, box: { x: 0.72, y: 0.24, w: 0.14, h: 0.06 } }],
  };
  const compiled = await compileDirection(dir, {
    tl,
    words: timelineWords(tl, { v1: wv }),
    wordsBy: { v1: wv },
    ratio: '9:16',
    captionPos: 'lower',
    musicBeats: { beats: [0.24, 5.0, 10.0], downbeats: [0.24, 8.0] },
    analyses: new Map(),
    library: [libEntry],
    assets: new Map([['v1', { kind: 'video', w: 1920, h: 1080, dur: 20 }]]),
    importLibrary: async (id) => `imp_${id}`,
  });
  assert.ok(compiled.results.every((r) => r.ok), JSON.stringify(compiled.results));
  assert.equal(compiled.results[0]!.at![0], 0.24, 'snap aligned t=0.2 within +-80ms to beat 0.24');
  assert.equal(compiled.results[1]!.at![0], 5, 'b:2 resolved to second music beat at 5.0s');
  const rawSceneOp = compiled.ops.find((o) => JSON.stringify(o).includes('Custom Canvas')) as { spec: { layers: { strokeColor?: string; fill?: string }[] } };
  assert.equal(rawSceneOp.spec.layers[0]!.strokeColor, '#2563EB', '$accent resolved from demo section accent');
  assert.ok(!JSON.stringify(rawSceneOp).includes('$panel'), 'all $tokens replaced');
  const uiSceneOp = compiled.ops.find((o) => JSON.stringify(o).includes('imp_LUI')) as { spec: { layers: { id: string }[] } };
  assert.ok(uiSceneOp.spec.layers.some((l) => l.id === 'spfocus'), 'ui marker lookup compiled spotlight');
});

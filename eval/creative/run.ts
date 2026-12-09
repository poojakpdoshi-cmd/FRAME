/**
 * Automated Multi-Genre Comparative Evaluation Harness (#Phase19).
 *
 * Evaluates structural composition diversity, graphic density, restraint compliance on emotional
 * / quiet moments, semantic alignment, caption coverage, and editorial defects across 10 production
 * genres/styles. All metrics are computed deterministically from code outputs — never fabricated ratings.
 *
 * Run: `node eval/creative/run.ts`
 */
import { understand, mergeUnderstanding } from '../../packages/story/src/understanding.ts';
import { visualStory, directionFromBriefs } from '../../packages/story/src/visual-research.ts';
import { direct, type Genre } from '../../packages/story/src/director.ts';
import { compileDirection, validateDirection } from '../../packages/engine/src/direction.ts';
import { emptyTimeline, newClip, timelineWords } from '../../packages/core/src/timeline.ts';
import { applyOps } from '../../packages/core/src/ops.ts';
import { runInspector } from '../../packages/render/src/inspector.ts';
import { PRESET_NAMES } from '../../packages/motion/src/presets.ts';
import { SFX_KINDS } from '../../packages/render/src/sfx.ts';
import type { FootageAnalysis } from '../../packages/media/src/footage.ts';

interface GenreScenario {
  id: string;
  genre: Genre;
  profile: string;
  restrained?: boolean;
  minimal?: boolean;
  lines: {
    text: string;
    dur: number;
    restraint?: string;
    purpose?: 'demonstrate' | 'concept' | 'comparison' | 'proof' | 'cta' | 'narrative' | 'hook';
    concepts?: { text: string; importance: number }[];
    takeaway?: string;
    emphasis?: string[];
  }[];
}

const SCENARIOS: GenreScenario[] = [
  { id: 'tech-explainer', genre: 'informative', profile: 'editorial', lines: [
    {
      text: 'Think of the compiler cache like a feedback cycle linking hashing, validation, and incremental emit.',
      dur: 4.5,
      purpose: 'concept',
      takeaway: 'Compiler cache cycles through hashing, validation, and incremental emit',
      concepts: [{ text: 'hash state', importance: 0.9 }, { text: 'validate deps', importance: 0.85 }, { text: 'emit delta', importance: 0.85 }],
    },
    {
      text: 'Compared to full rebuilds, incremental units cut cold wait time by seventy two percent.',
      dur: 4.0,
      purpose: 'comparison',
      takeaway: 'Incremental units beat full rebuilds by 72%',
      concepts: [{ text: 'full rebuilds', importance: 0.8 }, { text: 'incremental units', importance: 0.9 }],
    },
  ] },
  { id: 'product-demo', genre: 'product', profile: 'tech', lines: [
    { text: 'Click the export button here on the workspace toolbar to publish a clean diff.', dur: 3.5, purpose: 'demonstrate', takeaway: 'Demonstrates the workspace export workflow' },
    {
      text: 'First verify your branch, then inspect preview frames, and finally lock the release.',
      dur: 4.2,
      purpose: 'concept',
      takeaway: 'Three-step release verification flow',
      concepts: [{ text: 'verify branch', importance: 0.9 }, { text: 'inspect frames', importance: 0.85 }, { text: 'lock release', importance: 0.9 }],
    },
  ] },
  { id: 'educational', genre: 'educational', profile: 'minimal', lines: [
    {
      text: 'First parse the wave header, next window samples with sqrt-Hann, and finally apply Wiener gain.',
      dur: 5.0,
      purpose: 'concept',
      takeaway: 'Causal spectral denoise pipeline stages',
      concepts: [{ text: 'parse header', importance: 0.85 }, { text: 'sqrt-Hann window', importance: 0.9 }, { text: 'Wiener gain', importance: 0.9 }],
    },
    {
      text: 'Notice how layered FFT frames and envelope gates protect sharp consonants.',
      dur: 4.0,
      purpose: 'concept',
      takeaway: 'Layered envelope gates work together with FFT masking',
      concepts: [{ text: 'FFT frames', importance: 0.88 }, { text: 'envelope gates', importance: 0.88 }],
    },
  ] },
  { id: 'interview', genre: 'podcast', profile: 'editorial', lines: [
    { text: 'We measured forty two milliseconds end-to-end latency across thirty production racks.', dur: 4.0, purpose: 'proof', takeaway: '42 ms p99 latency benchmark', emphasis: ['42 ms', '30 racks'] },
    { text: 'When we built our very first prototype in a dark closet, nobody expected it to boot.', dur: 4.5, purpose: 'narrative', restraint: 'personal anecdote: preserve authentic expression' },
  ] },
  { id: 'podcast', genre: 'podcast', profile: 'documentary', lines: [
    { text: 'Subscribe for weekly systems engineering breakdowns in the show notes.', dur: 3.5, purpose: 'cta', takeaway: 'Channel subscription call to action' },
  ] },
  { id: 'commercial-punch', genre: 'product', profile: 'bold', lines: [
    { text: 'Still editing frame by frame by hand?', dur: 2.2, purpose: 'hook' },
    { text: 'Cut mastering time in half versus manual compressor knobs.', dur: 3.2, purpose: 'comparison', takeaway: 'Automated mastering versus manual knobs', concepts: [{ text: 'automated mastering', importance: 0.9 }, { text: 'manual knobs', importance: 0.8 }] },
  ] },
  { id: 'creator-vlog', genre: 'informative', profile: 'editorial', lines: [
    { text: 'Today I tested five pocket microphones in wind along the harbor.', dur: 3.5, purpose: 'proof', takeaway: '5 pocket microphone field test', emphasis: ['5 mics'] },
  ] },
  { id: 'cinematic', genre: 'cinematic', profile: 'documentary', restrained: true, lines: [
    { text: 'Dawn light moved slowly across the quiet concrete studio floor.', dur: 4.5, purpose: 'narrative', restraint: 'visual mood: keep wide negative space clean' },
  ] },
  { id: 'emotional', genre: 'cinematic', profile: 'minimal', restrained: true, lines: [
    { text: 'My father left those hand-written notebooks untouched beside the radio.', dur: 4.5, purpose: 'narrative', restraint: 'emotional memory: zero graphic intrusion' },
  ] },
  { id: 'restrained', genre: 'informative', profile: 'minimal', minimal: true, restrained: true, lines: [
    { text: 'Let the architecture diagram speak for itself while the presenter watches silently.', dur: 4.0, purpose: 'narrative', restraint: 'minimal aesthetic constraint' },
  ] },
];

function makeAnalysis(dur: number): FootageAnalysis {
  return {
    schema: 'frame.footage/1',
    provenance: [],
    asset: { file: 'fixture.mp4', dur, analyzedSeconds: dur, w: 1920, h: 1080, fps: 24, audio: true },
    observed: { shots: [{ id: 's1', t0: 0, t1: dur, cutScore: 0, keyframe: dur / 2, luma: 60, motion: 1.5, detail: 12, signature: [] }], silences: [], motion: [1, 1], audio: [-20, -20] },
    inferred: { pacing: { label: 'medium', cutsPerMin: 10, medianShotSec: dur }, quietRegions: [{ x: 0.72, y: 0.25, w: 0.22, h: 0.3, activity: 0.08 }], moments: [], presenter: { x: 0.35, y: 0.45, w: 0.26, h: 0.48, confidence: 0.9, basis: 'face' } },
    capabilities: { faces: { status: 'ok', tool: 'blazeface' }, ocr: { status: 'unavailable', reason: 'not needed' } },
  } as unknown as FootageAnalysis;
}

const results = await Promise.all(SCENARIOS.map(async (sc) => {
  const words: { w: string; s: number; e: number }[] = [];
  let cursor = 0.2;
  const segSpans: [number, number][] = [];
  for (const l of sc.lines) {
    const toks = l.text.split(/\s+/);
    const step = (l.dur - 1.1) / Math.max(1, toks.length);
    const s0 = cursor;
    toks.forEach((tk, idx) => words.push({ w: tk, s: cursor + idx * step, e: cursor + (idx + 0.85) * step }));
    segSpans.push([s0, cursor + l.dur - 1.1]);
    cursor += l.dur;
  }
  const dur = cursor + 0.5;
  const a = makeAnalysis(dur);
  const base = understand(words, a, [], { genre: sc.genre });
  const merged = mergeUnderstanding(base, {
    schema: 'frame.understanding/1',
    segments: sc.lines.map((l, i) => ({
      id: base.segments.find((g) => g.t0 < segSpans[i]![1] && g.t1 > segSpans[i]![0])?.id ?? `m-${i}`,
      t0: segSpans[i]![0],
      t1: segSpans[i]![1],
      text: l.text,
      ...(l.purpose && { purpose: { label: l.purpose, confidence: 0.9, evidence: ['scenario fixture'] } }),
      ...((l.restraint || l.concepts || l.takeaway || l.emphasis) && {
        meaning: {
          ...(l.takeaway && { takeaway: l.takeaway }),
          ...(l.concepts && { concepts: l.concepts }),
          ...(l.emphasis && { emphasis: l.emphasis }),
          ...(l.restraint && { restraint: l.restraint }),
          confidence: 0.9,
        },
      }),
    })),
  });
  const briefs = visualStory(merged, []);
  const dirDoc = directionFromBriefs(briefs);
  const strat = direct({ genre: sc.genre, constraints: { minimal: sc.minimal, design: { profile: sc.profile } } }, a, words, { understanding: merged });
  const restrainedRespected = sc.lines.every((l, i) => !l.restraint || briefs[i]?.decision === 'none' || !dirDoc.beats.some((b) => String(b.id).endsWith(merged.segments[i]?.id ?? 'NONE')));

  const tl0 = emptyTimeline('16:9', 24);
  tl0.clips.push(newClip(tl0, 'v1', 0, dur));
  let defects = 0;
  let compiledOps = 0;
  if (dirDoc.beats.length) {
    const compiled = await compileDirection(validateDirection({ schema: 'frame.direction/2', beats: dirDoc.beats as never }), {
      tl: tl0,
      words: timelineWords(tl0, { v1: words }),
      wordsBy: { v1: words },
      ratio: '16:9',
      captionPos: strat.captions.position === 'middle' ? 'lower' : strat.captions.position,
      design: strat.design,
      analyses: new Map([['v1', a]]),
      library: [],
      assets: new Map([['v1', { kind: 'video', w: 1920, h: 1080, dur }]]),
      importLibrary: async (x) => x,
    });
    const applied = applyOps(tl0, compiled.ops, { assets: { v1: { dur, kind: 'video' } }, transcripts: { v1: words }, presets: PRESET_NAMES, sfxKinds: SFX_KINDS });
    const insp = await runInspector(applied.tl, timelineWords(applied.tl, { v1: words }), { assets: new Map([['v1', { id: 'v1', kind: 'video', name: 'v1.mp4', path: 'v1.mp4', hash: 'h1', dur, w: 1920, h: 1080, fps: 24, audio: true, size: 1024, added: '2026-12-01' }]]) });
    defects = insp.defects;
    compiledOps = compiled.ops.length;
  }

  const beatKinds = [...new Set(dirDoc.beats.map((b) => String(b.kind)))];
  return {
    id: sc.id,
    genre: sc.genre,
    profile: strat.design?.profile ?? sc.profile,
    durationSec: Math.round(dur * 10) / 10,
    beatsGenerated: dirDoc.beats.length,
    compiledOps,
    beatKinds,
    approaches: briefs.map((b) => b.decision),
    captionsBurn: strat.captions.burn,
    restrainedRespected,
    inspectorDefects: defects,
  };
}));

console.log(JSON.stringify({
  schema: 'frame.creative-eval/1',
  evidenceTier: 'deterministic-structural-harness',
  note: 'Automated structural/deterministic compiler metrics across 10 scripted genre/profile scenarios (no independent semantic inference and no human perceptual ratings).',
  scenarios: results.length,
  restraintPassCount: results.filter((r) => r.restrainedRespected).length,
  zeroDefectCount: results.filter((r) => r.inspectorDefects === 0).length,
  results,
}, null, 2));

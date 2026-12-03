/**
 * Phase 17 Slice 2 Unit & Integration Verification Tests:
 * Covers visual planning, OCR/acquisition gates, multi-region & multi-still Ken-Burns,
 * Beat.need resolution & director requirements, CTA wording/order, Segment.density cadence,
 * enriched frame.brief/1, beat-overlap/reading-rate linter, manual headDrift, and trSig invalidation.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { emptyTimeline, newClip, type TlWord } from '../../core/src/index.ts';
import { applyOps } from '../../core/src/ops.ts';
import { diagnoseScenes } from '../../motion/src/scene.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { estimateGlyphHeightPx, recommend, type LibraryEntry } from '../../media/src/library.ts';
import { ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { designFindings } from '../../render/src/design-qa.ts';
import { editingBrief } from '../src/brief.ts';
import { candidates } from '../src/creative.ts';
import { buildPlan } from '../src/plan.ts';
import { compilePreset } from '../src/presets.ts';
import { chooseTreatments, designSystem } from '../src/treatments.ts';
import { ctaWording, understand, type Segment } from '../src/understanding.ts';
import * as api from '../../engine/src/api.ts';
import { produce } from '../../engine/src/production.ts';
import { verifyAcquired } from '../../engine/src/acquire.ts';
import { compileDirection } from '../../engine/src/direction.ts';

let tmpDir: string;
let staticVid: string;
let bigImg: string;
let speechVid: string;
let ffBin: string | undefined;

const mkWords = (text: string, t0 = 0, step = 0.4): TlWord[] =>
  text.split(' ').map((w, i) => ({ w, s: t0 + i * step, e: t0 + i * step + step * 0.85, src: 'v1', i, k: i }));

const baseAnalysis = (dur = 20): FootageAnalysis => ({
  schema: 'frame.footage/1',
  asset: { file: 'v1.mp4', w: 1920, h: 1080, fps: 30, dur, analyzedSeconds: dur, audio: true, truncated: false },
  provenance: [],
  capabilities: {
    shots: { status: 'ok', tool: 'test' },
    motion: { status: 'ok', tool: 'test' },
    quality: { status: 'ok', tool: 'test' },
    audio: { status: 'ok', tool: 'test' },
    speech: { status: 'ok', tool: 'test' },
    faces: { status: 'unavailable', reason: 'test' },
    text: { status: 'unavailable', reason: 'test' },
  },
  observed: {
    shots: [{ id: 's1', t0: 0, t1: dur, cutScore: 0, luma: 110, motion: 0.4, detail: 0.5, signature: [], keyframe: 0 }],
    motion: [0.3, 0.3],
    audio: [-20, -20],
    silences: [],
    quality: [],
    gridActivity: [],
  },
  inferred: {
    scenes: [{ id: 'sec1', t0: 0, t1: dur / 2, shots: ['s1'], confidence: 0.8, basis: 'test' }, { id: 'sec2', t0: dur / 2, t1: dur, shots: ['s1'], confidence: 0.8, basis: 'test' }],
    moments: [],
    quietRegions: [{ x: 0.5, y: 0.2, w: 0.8, h: 0.3, activity: 0.05 }],
    pacing: { cutsPerMinute: 3, meanShotSec: dur, label: 'medium' },
  },
});

before(async () => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), 'frame-p17-s2-'));
  try {
    ffBin = (await ffmpegInfo()).ffmpeg;
  } catch {
    ffBin = undefined;
  }
  if (!ffBin) return;
  staticVid = path.join(tmpDir, 'static.mp4');
  bigImg = path.join(tmpDir, 'fullpage.png');
  speechVid = path.join(tmpDir, 'speech.mp4');
  assert.equal(spawnSync(ffBin, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'smptebars=s=640x360:r=10:d=2.2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', staticVid]).status, 0);
  assert.equal(spawnSync(ffBin, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=2560x1440:d=1', '-frames:v', '1', bigImg]).status, 0);
  assert.equal(spawnSync(ffBin, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=6', '-f', 'lavfi', '-i', 'sine=f=240:d=6:sample_rate=48000', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', speechVid]).status, 0);
});

after(() => {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
});

test('#19 & #37/#42: glyph height estimator + unreadable-screenshot fixOps + static video & wide screenshot verifyAcquired rejections', async () => {
  assert.ok(estimateGlyphHeightPx(400, 225, 220) < 12, 'small shown size produces illegible glyph height');
  assert.ok(estimateGlyphHeightPx(960, 620, 120, 0.35) > 15, 'cropped wider view improves glyph height');

  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 5));
  tl.scenes = [{
    id: 'smallShot',
    spec: {
      v: 1, at: 0.5, offset: 0, duration: 3, ratio: '9:16', z: 10,
      layers: [{ id: 'ui', kind: 'image', asset: 'shot1', x: 0.5, y: 0.4, w: 0.36, h: 0.14, fit: 'contain', overlap: true }],
    } as never,
  }];
  const findings = await designFindings(tl, [], new Map(), { assets: new Map([['shot1', { w: 1920, h: 1080 }]]) });
  const unread = findings.find((f) => f.code === 'unreadable-screenshot');
  assert.ok(unread, 'small card on portrait phone flagged as unreadable-screenshot');
  assert.ok(unread.fixOps?.length === 1, 'unreadable-screenshot carries zoom-wider fixOps');
  const fixSpec = unread.fixOps![0]!.spec as { layers: { id: string; w: number }[] };
  assert.ok((fixSpec.layers.find((l) => l.id === 'ui')?.w ?? 0) >= 0.78);

  if (ffBin) {
    const statReject = await verifyAcquired(ffBin, staticVid, [], { kind: 'video', w: 640, h: 360, dur: 2.2, bytes: 50000, sha256: 'abc' });
    assert.ok(statReject.some((r) => /static video capture/i.test(r)), `expected static video rejection, got ${statReject.join('; ')}`);

    const wideReject = await verifyAcquired(ffBin, bigImg, [], { kind: 'image', w: 2560, h: 1440, bytes: 100000, sha256: 'def' });
    assert.ok(wideReject.some((r) => /full-viewport capture/i.test(r)), `expected mobile glyph-height rejection, got ${wideReject.join('; ')}`);
  }
});

test('#24, #25, #48: media_focus multi-region walkthrough + multi-still Ken-Burns + ui clicks derived from regions', async () => {
  const multiReg = compilePreset({
    kind: 'media_focus', profile: 'editorial', asset: 'dash', aspect: 16 / 9, at: 1, duration: 4,
    regions: [
      { x: 0.25, y: 0.3, w: 0.3, h: 0.25, label: 'Sidebar' },
      { x: 0.72, y: 0.68, w: 0.32, h: 0.25, label: 'Revenue' },
    ],
  });
  assert.equal(multiReg.ops.length, 2, '2 regions emit 2 sequential focus scenes');

  const multiStill = compilePreset({
    kind: 'media_focus', profile: 'editorial', assets: ['img1', 'img2', 'img3'], at: 0.5, duration: 4.5,
  });
  assert.equal(multiStill.ops.length, 3, '3 stills emit 3 Ken-Burns scenes');
  assert.notEqual(multiStill.ops[0]!.spec, multiStill.ops[2]!.spec);

  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 10));
  const libEntry: LibraryEntry = {
    id: 'L1', kind: 'image', file: 'L1.png', bytes: 1024, sha256: 'hL1', title: 'Deploy UI', tags: ['deploy'], added: '2026-12-01',
    provenance: 'screen-capture', genuine: true, licence: { id: 'screen-capture', source: 'user', status: 'declared', verified: true },
    w: 1280, h: 720,
    regions: [{ text: 'Deploy button', role: 'button', box: { x: 0.78, y: 0.22, w: 0.14, h: 0.06 } }],
  };
  const compiled = await compileDirection({
    schema: 'frame.direction/2',
    beats: [{ id: 'ui1', at: 1, kind: 'ui', d: 3, asset: 'library:L1', regions: [{ marker: 'Deploy' }] }],
  }, {
    tl, words: mkWords('Click deploy to publish your app immediately'), wordsBy: { v1: mkWords('Click deploy to publish your app immediately') },
    ratio: '9:16', captionPos: 'lower', analyses: new Map([['v1', baseAnalysis(10)]]), library: [libEntry],
    assets: new Map([['v1', { kind: 'video', dur: 10 }], ['L1', { kind: 'image', w: 1280, h: 720 }]]),
    importLibrary: async () => 'L1',
  });
  assert.equal(compiled.results[0]!.ok, true);
  const uiLayers = (compiled.ops[0]!.spec as { layers: { id: string; x: number; y: number; w: number; h: number }[] }).layers;
  const scrLayer = uiLayers.find((l) => l.id === 'screen')!;
  const tapLayer = uiLayers.find((l) => l.id === 'tap0')!;
  const relX = (tapLayer.x - (scrLayer.x - scrLayer.w / 2)) / scrLayer.w;
  const relY = (tapLayer.y - (scrLayer.y - scrLayer.h / 2)) / scrLayer.h;
  assert.ok(Math.abs(relX - 0.78) < 0.03 && Math.abs(relY - 0.22) < 0.03, `ui tap0 (${relX.toFixed(2)}, ${relY.toFixed(2)}) targets derived region (0.78, 0.22)`);
});

test('#30 & #33 & #89: recommend segment in-point, Beat.need auto-resolve/unmet requirement, overlap & reading-rate linter', async () => {
  const libVid: LibraryEntry = {
    id: 'Lvid', kind: 'video', file: 'demo.mp4', bytes: 4096, sha256: 'hv', title: 'App Walkthrough', tags: ['billing', 'metrics', 'dashboard'], added: '2026-12-01',
    provenance: 'screen-capture', genuine: true, licence: { id: 'screen-capture', source: 'user', status: 'declared', verified: true },
    w: 1920, h: 1080, dur: 25,
    segments: [{ t0: 12.5, t1: 18, text: 'Billing metrics and revenue dashboard panel' }],
    regions: [{ text: 'Billing metrics', role: 'heading', box: { x: 0.4, y: 0.35, w: 0.5, h: 0.3 } }],
  };
  const rec = recommend([libVid], [{ t0: 0, t1: 4, text: 'Open the billing metrics dashboard to inspect revenue' }]);
  assert.equal(rec.recommendations.length, 1);
  assert.equal(rec.recommendations[0]!.in, 12.5);
  assert.ok(rec.recommendations[0]!.region);
  const plan = buildPlan({ asset: 'v1', dur: 10, analysis: baseAnalysis(10), words: mkWords('Open the billing metrics dashboard now'), library: [libVid], ratio: '9:16', task: 'informative', baseRev: 1 });
  const assetOp = plan.items.find((it) => it.kind === 'asset')?.ops[0] as { in?: number } | undefined;
  assert.equal(assetOp?.in, 12.5);

  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 12));
  const dir = await compileDirection({
    schema: 'frame.direction/2',
    beats: [
      { id: 'bAuto', at: 0.5, kind: 'focus', d: 3, need: 'billing metrics dashboard' },
      { id: 'bMiss', at: 4.5, kind: 'ui', d: 3, need: 'secret admin portal' },
      { id: 'bDense', at: 0.8, kind: 'title', d: 0.9, title: 'One two three four five six seven eight' },
    ],
  }, {
    tl, words: mkWords('Hello world check billing now'), wordsBy: { v1: mkWords('Hello world check billing now') },
    ratio: '9:16', captionPos: 'lower', analyses: new Map([['v1', baseAnalysis(12)]]), library: [libVid],
    assets: new Map([['v1', { kind: 'video', dur: 12 }], ['Lvid', { kind: 'video', w: 1920, h: 1080, dur: 25 }]]),
    importLibrary: async () => 'Lvid',
  });
  assert.equal(dir.results[0]!.ok, true);
  assert.match(dir.results[0]!.note ?? '', /auto-resolved to library:Lvid/);
  assert.equal(dir.results[1]!.ok, false);
  assert.deepEqual(dir.results[1]!.need, { describe: 'secret admin portal', query: 'secret admin portal', genuine: true });
  assert.match(dir.results[2]!.note ?? '', /beat-overlap:/);
  assert.match(dir.results[2]!.note ?? '', /reading-rate:/);
});

test('#58, #61, #63, #67: CTA wording + reorder, Segment density cadence, enriched editingBrief', () => {
  const cta = ctaWording('Start your Stitch trial today for faster edits.');
  assert.ok(cta.title.length >= 2 && cta.title.length <= 36);

  const u = understand(
    [
      ...mkWords('Watch how fast Stitch runs on desktop.', 0, 0.35),
      ...mkWords('Download Stitch today and try it free!', 3.2, 0.35),
      ...mkWords('First install the app, second open your timeline, third export crisp video.', 7.0, 0.4),
    ],
    baseAnalysis(12),
    [],
    { genre: 'product', product: 'Stitch' },
  );
  assert.ok(u.opportunities.some((o) => o.kind === 'restructure' && o.cta?.title), 'early CTA sentence produces restructure opportunity with cta wording');
  const uLate = understand(
    [
      ...mkWords('Watch how fast Stitch runs on desktop.', 0, 0.35),
      ...mkWords('First install the app and configure your theme.', 3.2, 0.35),
      ...mkWords('Download Stitch today and try it free!', 7.5, 0.35),
    ],
    baseAnalysis(10),
    [],
    { genre: 'product', product: 'Stitch' },
  );
  assert.ok(uLate.opportunities.some((o) => o.kind === 'cta' && o.cta?.title), 'closing CTA sentence emits cta opportunity with wording');

  const sparseSegs: Segment[] = [{ id: 'seg1', t0: 0, t1: 4, text: 'a', purpose: { label: 'explain', confidence: 0.8, evidence: [] }, referents: [], visible: { screenText: 0, presenter: false, motion: 0.2, showsScreen: false }, density: { wps: 1.5, figures: 0 } }];
  const denseSegs: Segment[] = [{ id: 'seg1', t0: 0, t1: 4, text: 'a', purpose: { label: 'explain', confidence: 0.8, evidence: [] }, referents: [], visible: { screenText: 0, presenter: false, motion: 0.2, showsScreen: false }, density: { wps: 4.0, figures: 0 } }];
  const twoOpps = [
    { id: 'o1', segment: 'seg1', at: [0.5, 2.0] as [number, number], kind: 'motion-graphic' as const, purpose: 'stat 10%', priority: 'recommended' as const, confidence: 0.8, evidence: ['figure'], treatment: 'stat', alternatives: [] },
    { id: 'o2', segment: 'seg1', at: [3.6, 5.2] as [number, number], kind: 'motion-graphic' as const, purpose: 'stat 20%', priority: 'recommended' as const, confidence: 0.8, evidence: ['figure'], treatment: 'stat', alternatives: [] },
  ];
  const des = designSystem(baseAnalysis(12), [], { genre: 'product' });
  const tSparse = chooseTreatments(twoOpps, baseAnalysis(12), des, { ratio: '9:16', captionPos: 'lower', library: [], words: mkWords('10% 20%', 0.5, 1.5), segments: sparseSegs });
  const tDense = chooseTreatments(twoOpps, baseAnalysis(12), des, { ratio: '9:16', captionPos: 'lower', library: [], words: mkWords('10% 20%', 0.5, 1.5), segments: denseSegs });
  assert.ok(tSparse.filter((t) => t.kind !== 'none').length >= 1);
  assert.equal(tDense[1]!.kind, 'none', 'dense speech enforces 2.4s breathing gap between graphics');

  const storyWords = [
    ...mkWords('Look at how this workflow runs.', 0, 0.3),
    ...mkWords('Download Stitch today for instant edits!', 2.2, 0.3),
    ...mkWords('Stitch renders two times faster cleanly.', 5.0, 0.3),
    ...mkWords('Your exported clips stay sharp every time.', 8.0, 0.3),
  ];
  const cands = candidates({ words: storyWords, dur: 11, genre: 'product', constraints: {} });
  const chron = cands.find((x) => x.id === 'chronological')!;
  assert.equal(chron.beats.at(-1), 1, 'mid-video CTA moves to closing beat when reorderOk');

  const brief = editingBrief(baseAnalysis(12), 'product', mkWords('Use Stitch Skins today to save 40 percent time'), 6) as Record<string, unknown>;
  assert.ok(brief.captionBand && brief.glossary && brief.sections && brief.understanding, 'editingBrief includes captionBand, glossary, sections, understanding');
});

test('#33, #35, #82, #87, #91: production visual-plan, director requirements, manual headDrift, trSig invalidation', async (t) => {
  if (!ffBin) { t.skip('ffmpeg not installed'); return; }
  const proj = path.join(tmpDir, 'proj');
  const ctx = { project: proj, mediaRoots: [tmpDir], detail: 'standard' as const };
  await api.importMedia(ctx, { paths: [speechVid] });
  const srt1 = path.join(tmpDir, 'v1a.srt');
  const srt2 = path.join(tmpDir, 'v1b.srt');
  writeFileSync(srt1, '1\n00:00:00,200 --> 00:00:02,200\nOpen pricing settings now.\n\n2\n00:00:02,400 --> 00:00:05,200\nDownload Stitch Skins today!\n');
  writeFileSync(srt2, '1\n00:00:00,200 --> 00:00:02,200\nOpen pricing settings screen now.\n\n2\n00:00:02,400 --> 00:00:05,200\nDownload Stitch Skills today!\n');
  await api.transcribe(ctx, { asset: 'v1', engine: 'import', file: srt1 });

  const startRes = await produce(ctx, {
    action: 'start', id: 'p1', asset: 'v1', genre: 'product', until: 'motion',
    direction: {
      schema: 'frame.direction/2',
      beats: [{ id: 'bNeed', at: 0.5, kind: 'focus', d: 2, need: 'pricing settings screen' }],
    },
  }) as { id: string; recomputed: string[] };
  assert.ok(startRes.recomputed.includes('motion'));

  const vp = await produce(ctx, { action: 'status', id: 'p1', section: 'visual-plan' }) as { visualPlan: Record<string, unknown>[]; summary: { total: number } };
  assert.ok(vp.visualPlan.length >= 1 && 'sentence' in vp.visualPlan[0]! && 'shotHint' in vp.visualPlan[0]!);

  const reqs = await produce(ctx, { action: 'status', id: 'p1', section: 'requirements' }) as { requirements: { id: string; source?: string }[] };
  assert.ok(reqs.requirements.some((r) => r.id === 'r-dir-bNeed' && r.source === 'director'), 'director Beat.need surfaces in requirements with source:director');

  // #82: manual edit outside production triggers headDrift warning when resuming/revising later stage
  await api.edit(ctx, { ops: [{ op: 'punch', at: 1, to: 1.05, d: 0.4 }], note: 'manual tweak' });
  const driftRes = await produce(ctx, { action: 'revise', id: 'p1', until: 'correct', constraints: { zooms: true } }) as { headDrift?: { manualRev: number; stage: string } };
  assert.ok(driftRes.headDrift && driftRes.headDrift.manualRev > 0, 'headDrift warning emitted on manual edit outside production');

  // #87: changing transcript file updates trSig and invalidates ingest/intelligence/roughcut
  await api.transcribe(ctx, { asset: 'v1', engine: 'import', file: srt2, force: true });
  const trRecomp = await produce(ctx, { action: 'resume', id: 'p1', until: 'roughcut' }) as { recomputed: string[] };
  assert.ok(trRecomp.recomputed.includes('ingest') && trRecomp.recomputed.includes('intelligence') && trRecomp.recomputed.includes('roughcut'));
});

test('real-footage regressions: compose explicit panel, logo non-screenshot gate, stat label timing, and scene id replace', async () => {
  const plateDarkBackdrop = compilePreset({
    kind: 'compose',
    profile: 'editorial',
    panel: '#1E3A8AE8',
    backdrop: 25,
    blocks: [
      { kind: 'kicker', text: 'RAJGURU SELECTION' },
      { kind: 'headline', text: 'Premium Formal Combo' },
    ],
    at: 1,
    duration: 2.8,
    ratio: '9:16',
  });
  assert.ok(plateDarkBackdrop.spec.layers.some((l) => l.id === 'cpanel'), 'explicit panel on compose is preserved even on dark high-contrast backdrop');

  const logoCard = compilePreset({
    kind: 'compose',
    profile: 'editorial',
    panel: '#F7F3EAEB',
    panelEnd: '#EFE8D8F5',
    blocks: [
      { kind: 'media', asset: 'logo1', aspect: 550 / 560 },
      { kind: 'kicker', text: 'RAJGURU SELECTION' },
      { kind: 'headline', text: 'Visit Store' },
    ],
    at: 2,
    duration: 3,
    ratio: '9:16',
  });
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 6));
  tl.scenes = [{ id: 'scene1', spec: logoCard.spec }];
  const sceneDiags = diagnoseScenes(tl, [], new Map([['v1', { kind: 'video', dur: 6 }], ['logo1', { kind: 'image', dur: 0 }]]));
  assert.equal(sceneDiags.issues.filter((d) => d.code === 'collision' || d.code === 'clipping').length, 0, 'compose logo + text stack has zero collision or clipping');
  const dFindings = await designFindings(tl, [], new Map(), { assets: new Map([['logo1', { w: 550, h: 560 }]]) });
  assert.equal(dFindings.some((f) => f.code === 'unreadable-screenshot'), false, 'small square brand logo is not misclassified as an unreadable UI screenshot');

  const shortStat = compilePreset({
    kind: 'stat_counter',
    profile: 'tech',
    stat: { value: 2027, unit: '', label: 'Orbital Launch Window' },
    at: 0.5,
    duration: 0.9,
    ratio: '9:16',
  });
  const slab = shortStat.spec.layers.find((l) => l.id === 'slab') as { anim?: { at?: number; out?: { at?: number } } } | undefined;
  assert.ok(slab?.anim?.at !== undefined && slab.anim.out?.at !== undefined && slab.anim.at < slab.anim.out.at - 0.35, 'short stat_counter label starts before exit');

  const updatedSpec = { ...logoCard.spec, duration: 2.5 };
  const { tl: replaced } = applyOps(tl, [{ op: 'scene', id: 'scene1', spec: updatedSpec }], { assets: { v1: { kind: 'video', dur: 6 }, logo1: { kind: 'image', dur: 0 } }, transcripts: {}, presets: [] });
  assert.equal(replaced.scenes?.length, 1);
  assert.equal(replaced.scenes?.[0]?.id, 'scene1');
  assert.equal(replaced.scenes?.[0]?.spec.duration, 2.5);
});

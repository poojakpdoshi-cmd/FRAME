/**
 * Phase 17 Slice 4 verification:
 * OFL font discovery (#74/#116), acoustic prosody & key-term emphasis (#165/#20),
 * subject track pinning (#104), glass sheen specular edge (#130),
 * rich constraints.captions object parity (#72/#117), editorial/design QA & fixOps
 * (#3/#9/#12/#13/#16/#20/#86), variant comparison (#168), house-style reuse (#166),
 * and finished thumbnail export + QA (#176).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { emptyTimeline, newClip, timelineWords, visualSceneSchema } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { SYNC_RATE } from '../../media/src/sync.ts';
import { ffmpeg, ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { OFL_FONT_PACK, discoverFontFamilies } from '../../motion/src/fonts.ts';
import { compileScenes } from '../../motion/src/scene.ts';
import { canvasModule, drawVectorFrame } from '../../motion/src/vector.ts';
import { computeWordProsody, extractEmphasisWords } from '../../speech/src/analyze.ts';
import { editorialFindings } from '../../render/src/editorial-qa.ts';
import { designFindings } from '../../render/src/design-qa.ts';
import { creativeCritique } from '../../render/src/creative-qa.ts';
import { detect as setupDetect } from '../src/setup.ts';
import { compileDirection, type Direction } from '../src/direction.ts';
import * as api from '../src/api.ts';
import { produce } from '../src/production.ts';

function synthAnalysis(file = 'a.mp4'): FootageAnalysis {
  const ok = (tool: string) => ({ status: 'ok' as const, tool });
  return {
    schema: 'frame.footage/1',
    asset: { file, dur: 12, w: 1920, h: 1080, fps: 30, audio: true, analyzedSeconds: 12, truncated: false },
    provenance: [],
    capabilities: {
      shots: ok('test'), motion: ok('test'), quality: ok('test'), audio: ok('test'),
      speech: ok('test'), faces: ok('test'), text: ok('test'),
    },
    observed: {
      shots: [{ id: 's1', t0: 0, t1: 12, cutScore: 0, keyframe: 2, luma: 0.55, motion: 0.1, detail: 0.4, signature: [0.1, 0.2] }],
      motion: [0.1, 0.1],
      silences: [],
      audio: [-18, -17],
      quality: [],
      faces: [{ t: 2, boxes: [{ x: 0.42, y: 0.22, w: 0.18, h: 0.28, conf: 0.9 }] }],
      text: [],
      gridActivity: new Array(9).fill(0.1),
      tracks: [
        {
          id: 't1',
          label: 'product',
          t0: 0,
          t1: 8,
          n: 3,
          score: 0.92,
          coverage: 1,
          speed: 0.1,
          area: 0.04,
          boxes: [
            [0.5, 0.2, 0.3, 0.12, 0.16],
            [2.0, 0.45, 0.35, 0.12, 0.16],
            [3.5, 0.68, 0.42, 0.12, 0.16],
          ],
        },
      ],
    },
    inferred: {
      scenes: [{ id: 'sc1', shots: ['s1'], t0: 0, t1: 12, confidence: 0.85, basis: 'test' }],
      moments: [{ id: 'm1', t: 2, t0: 0.5, t1: 4, score: 0.8, confidence: 0.8, evidence: ['peak'], signals: { peak: 1 } }],
      quietRegions: [{ x: 0.06, y: 0.08, w: 0.28, h: 0.18, activity: 0.04 }],
      presenter: { x: 0.42, y: 0.22, w: 0.24, h: 0.58, confidence: 0.9, basis: 'face', eyeLine: 0.31 },
      pacing: { cutsPerMinute: 6, meanShotSec: 12, label: 'low' },
    },
  };
}

test('OFL font pack, discovery, setup/help/doctor wiring (#74/#116)', async () => {
  assert.ok(OFL_FONT_PACK.length >= 5);
  assert.ok(OFL_FONT_PACK.some((f) => f.licence === 'OFL-1.1' && f.family === 'Inter'));
  const families = discoverFontFamilies();
  assert.equal(families.length, 8);
  assert.ok(families.every((f) => 'role' in f && 'family' in f && typeof f.installed === 'boolean'));

  const comps = await setupDetect();
  const ofl = comps.find((c) => c.id === 'ofl-fonts');
  assert.ok(ofl && ofl.group === 'fonts', 'ofl-fonts registered in setup');

  const dir = await mkdtemp(path.join(tmpdir(), 'frame-s4-fonts-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'standard' };
    const doc = (await api.doctor()) as { fonts?: unknown[] };
    assert.ok(Array.isArray(doc.fonts) && doc.fonts.length >= 8);
    const helpDesign = api.help('design') as { installedFonts?: unknown[] };
    assert.ok(Array.isArray(helpDesign.installedFonts) && helpDesign.installedFonts.length >= 8);
    assert.equal(ctx.detail, 'standard');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('acoustic prosody stress & glossary key-term extraction (#165)', () => {
  const words = [
    { w: 'Now', s: 0.2, e: 0.5 },
    { w: 'watch', s: 0.6, e: 0.9 },
    { w: 'Stitch', s: 1.0, e: 1.5 },
    { w: 'drop', s: 1.6, e: 2.0 },
    { w: 'latency', s: 2.1, e: 2.6 },
    { w: '40%', s: 2.7, e: 3.1 },
  ];
  const pcm = new Float32Array(SYNC_RATE * 4);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / SYNC_RATE;
    const amp = t >= 1.0 && t <= 1.5 ? 0.85 : 0.12;
    pcm[i] = amp * Math.sin(2 * Math.PI * 220 * t);
  }
  const prosody = computeWordProsody(pcm, SYNC_RATE, words);
  const stitchP = prosody.find((p) => p.w === 'Stitch')!;
  const watchP = prosody.find((p) => p.w === 'watch')!;
  assert.ok(stitchP.stress >= 0.72, `expected high stress on loud syllable, got ${stitchP.stress}`);
  assert.ok(stitchP.rmsDb > watchP.rmsDb + 8);
  const terms = extractEmphasisWords(words, ['Stitch'], 8);
  assert.ok(terms.includes('Stitch') && terms.includes('40%'));
});

test('subject track pinning attaches keyframe motion on callout and scene beats (#104)', async () => {
  const tl = emptyTimeline('16:9', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 8));
  const rawWords = [
    { w: 'Look', s: 0.5, e: 0.9 },
    { w: 'right', s: 1.0, e: 1.3 },
    { w: 'here', s: 1.4, e: 1.8 },
  ];
  const tlWords = timelineWords(tl, { v1: rawWords });
  const direction: Direction = {
    schema: 'frame.direction/2',
    beats: [
      { id: 'b-pin-call', at: 0.5, d: 3, kind: 'callout', label: 'Tracked UI', pin: { track: 't1', offset: { x: 0, y: -0.06 } } },
      {
        id: 'b-pin-scene',
        at: 1.0,
        d: 2.5,
        kind: 'scene',
        pin: { track: 'product', offset: { x: 0.04, y: -0.04 } },
        spec: {
          layers: [
            { kind: 'rrect', id: 'badge', x: 0.5, y: 0.5, w: 0.18, h: 0.09, radius: 0.02, fill: '#111827E0' },
          ],
        },
      },
    ],
  };
  const compiled = await compileDirection(direction, {
    tl,
    words: tlWords,
    wordsBy: { v1: rawWords },
    ratio: '16:9',
    captionPos: 'lower',
    analyses: new Map([['v1', synthAnalysis()]]),
    library: [],
    assets: new Map([['v1', { id: 'v1', name: 'a.mp4', kind: 'video', dur: 12, w: 1920, h: 1080 }]]),
    importLibrary: async (id) => id,
  });
  const callRes = compiled.results.find((r) => r.id === 'b-pin-call');
  const sceneRes = compiled.results.find((r) => r.id === 'b-pin-scene');
  assert.ok(callRes?.ok && /pinned to track t1/.test(callRes.note ?? ''), `callout pin note: ${callRes?.note}`);
  assert.ok(sceneRes?.ok && /pinned to track t1/.test(sceneRes.note ?? ''), `scene pin note: ${sceneRes?.note}`);

  const pinnedScenes = compiled.ops.filter((o) => o.op === 'scene').map((o) => o.spec as { layers: { keys?: { t: number; x?: number; y?: number }[] }[] });
  assert.equal(pinnedScenes.length, 2);
  for (const sp of pinnedScenes) {
    const k = sp.layers.find((l) => l.keys && l.keys.length >= 2)?.keys;
    assert.ok(k && k.length >= 2, 'expected >=2 track-pinned keyframes');
    assert.notEqual(k[0]!.x, k[k.length - 1]!.x, 'expected X coordinate to follow moving track');
  }
});

test('translucent glass rrect draws top-edge specular sheen (#130)', () => {
  const { createCanvas } = canvasModule();
  const sampleTopEdgeR = (fill: string) => {
    const tl = emptyTimeline('16:9', 30);
    tl.settings.w = 200;
    tl.settings.h = 120;
    tl.clips.push(newClip(tl, 'v1', 0, 4));
    const parsed = visualSceneSchema.parse({
      v: 1, at: 0, offset: 0, duration: 1, ratio: '16:9',
      layers: [
        { kind: 'rect', id: 'bg', bleed: true, overlap: true, x: 0.5, y: 0.5, w: 1, h: 1, fill: '#050814FF' },
        { kind: 'rrect', id: 'panel', x: 0.5, y: 0.5, w: 0.6, h: 0.6, radius: 0.04, fill },
      ],
    });
    assert.ok(parsed.ok);
    tl.scenes = [{ id: 's1', spec: parsed.value }];
    const compiled = compileScenes(tl, [], new Map());
    const run = compiled.vectors[0]!;
    const cv = createCanvas(run.w, run.h);
    const ctx = cv.getContext('2d') as never;
    drawVectorFrame(ctx, run, 5, 1, [undefined, undefined]);
    const px = cv.getContext('2d').getImageData(0, 0, run.w, run.h).data;
    // Top border row of centered 0.6-height box (y = round(0.2 * 120) = 24), x = 100.
    return px[(24 * run.w + 100) * 4]!;
  };
  const translucentR = sampleTopEdgeR('#0F172ACC');
  const opaqueR = sampleTopEdgeR('#0F172AFF');
  assert.ok(translucentR > opaqueR + 6, `top edge translucent R=${translucentR} vs opaque R=${opaqueR}`);
});

test('QA checks catch undifferentiated sections, dropped directed beats, static product, unemphasised terms + fixOps (#3/#9/#12/#13/#16/#20/#86)', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 22));
  tl.captions = { style: 'kinetic', pos: 'lower', maxWords: 6, upper: false, color: '#FFFFFF', accent: '#38BDF8', size: 42, emphasis: false, fix: [] };
  const rawWords = [
    { w: 'Welcome', s: 0.2, e: 0.5 }, { w: 'to', s: 0.6, e: 0.7 }, { w: 'our', s: 0.8, e: 1.0 },
    { w: 'fastest', s: 1.1, e: 1.5 }, { w: 'Stitch', s: 1.6, e: 2.0 }, { w: 'workflow', s: 2.1, e: 2.6 },
    { w: 'because', s: 3.0, e: 3.4 }, { w: 'Stitch', s: 3.5, e: 3.8 }, { w: 'helps', s: 3.9, e: 4.2 },
    { w: 'creators', s: 4.3, e: 4.6 }, { w: 'save', s: 4.7, e: 4.9 }, { w: '40%', s: 5.0, e: 5.3 },
    { w: 'with', s: 5.4, e: 5.7 }, { w: 'Stitch', s: 5.8, e: 6.2 }, { w: 'daily', s: 6.3, e: 6.7 },
  ];
  const tlWords = timelineWords(tl, { v1: rawWords });

  // 1) Dropped direction visual beats + unemphasised key term.
  const edDropped = await editorialFindings(tl, tlWords, new Map([['v1', synthAnalysis()]]), {
    genre: 'product',
    glossary: ['Stitch'],
    direction: { beats: [{ id: 'b1', kind: 'stat' }] },
  });
  assert.ok(edDropped.findings.some((f) => f.code === 'directed-beat-dropped'));
  const unemph = edDropped.findings.find((f) => f.code === 'unemphasised-key-term');
  assert.ok(unemph && Array.isArray(unemph.fixOps) && (unemph.fixOps[0] as { emphasisWords?: string[] }).emphasisWords?.includes('Stitch'));

  // 2) Undifferentiated sections + template-repetition + subject overlap fixOps.
  const makeCard = (id: string, at: number, x = 0.5, y = 0.5) => {
    const p = visualSceneSchema.parse({
      v: 1,
      at,
      offset: 0,
      duration: 1.5,
      ratio: '9:16',
      layers: [
        { kind: 'rrect', id: `${id}-bg`, x, y, w: 0.7, h: 0.55, radius: 0.02, fill: '#111827E6' },
        { kind: 'text', id: `${id}-tx`, text: id, x, y, w: 0.5, h: 0.12, style: 'h' },
      ],
      styles: [{ id: 'h', size: 42 }],
    });
    assert.ok(p.ok);
    return { id, spec: p.value };
  };
  tl.scenes = [makeCard('sc1', 1, 0.5, 0.5), makeCard('sc2', 3.5, 0.5, 0.5), makeCard('sc3', 6, 0.5, 0.5), makeCard('sc4', 8.5, 0.5, 0.5)];
  const edMulti = await editorialFindings(tl, tlWords, new Map([['v1', synthAnalysis()]]), {
    genre: 'product',
    glossary: ['Stitch'],
  });
  assert.ok(edMulti.findings.some((f) => f.code === 'undifferentiated-sections'));

  // 3) Static screenshot only (image layer shown for named product without video or cursor interaction).
  const pStatic = visualSceneSchema.parse({
    v: 1,
    at: 2,
    offset: 0,
    duration: 2.5,
    ratio: '9:16',
    layers: [{ kind: 'image', id: 'shot', asset: 'img1', x: 0.5, y: 0.5, w: 0.6, h: 0.4 }],
  });
  assert.ok(pStatic.ok);
  const tlStatic = { ...tl, scenes: [{ id: 'sc-img', spec: pStatic.value }] };
  const edStatic = await editorialFindings(tlStatic, tlWords, new Map([['v1', synthAnalysis()]]), {
    genre: 'product',
    goal: 'Demo Stitch UI',
    constraints: { product: 'Stitch' } as never,
    assets: new Map([['img1', { id: 'img1', name: 'dash.png', kind: 'image', dur: 0, path: 'dash.png', hash: 'h1', w: 1920, h: 1080 } as never]]),
    assetTerms: new Map([['img1', ['Stitch', 'dashboard']]]),
  });
  assert.ok(edStatic.findings.some((f) => f.code === 'static-product-only'));

  const des = await designFindings(tl, tlWords, new Map([['v1', synthAnalysis()]]), { genre: 'product' });
  const cover = des.find((f) => f.code === 'composition-covers-subject');
  const rep = des.find((f) => f.code === 'template-repetition');
  assert.ok(cover && cover.fixOps?.length, 'expected composition-covers-subject fixOps');
  assert.ok(rep && rep.detail?.reviewRequired, 'repetition requires context-sensitive creative review');
  assert.equal(rep.fixOps, undefined, 'a repetition heuristic must not impose a palette');

  const critique = creativeCritique(des, { rendered: false, sources: 1, analysed: 1, genre: 'product', hasPresenter: true });
  const vsCrit = critique.criteria.find((c) => c.name === 'visual storytelling')!;
  assert.equal(vsCrit.weight, 1.5);
  assert.equal(vsCrit.priority, 'critical');
  assert.ok(critique.criteria[0]!.findings.length > 0, 'criteria with actual findings appear first');
  const cleanCritique = creativeCritique([], { rendered: false, sources: 1, analysed: 1, genre: 'product', hasPresenter: true });
  assert.equal(cleanCritique.criteria[0]!.priority, 'critical');
});

test('produce E2E: rich captions, prosody emphasis, variants, house profile & thumbnail QA (#72/#117/#165/#166/#168/#176)', { timeout: 400_000 }, async (t) => {
  const ff = await ffmpegInfo().catch(() => undefined);
  if (!ff) { t.skip('ffmpeg not available'); return; }
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-s4-e2e-'));
  const prev = process.env.FRAME_MODELS;
  process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'debug' };
    const mk = async (name: string, color: string) => {
      const f = path.join(dir, `${name}.mp4`);
      await ffmpeg({
        args: [
          '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=24:d=8`,
          '-f', 'lavfi', '-i', `color=c=${color}:s=80x40:r=24:d=8`,
          '-filter_complex', '[0:v][1:v]overlay=20:20[v]',
          '-f', 'lavfi', '-i', "sine=frequency=240:sample_rate=44100:duration=8,volume='if(between(t,1.5,2.3),4.0,0.25)':eval=frame",
          '-map', '[v]', '-map', '2:a',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f,
        ],
      });
      return f;
    };
    const a1 = await mk('clip1', '0x1e3a8a');
    await api.importMedia(ctx, { paths: [a1] });
    const transcript = [
      { w: 'Today', s: 0.2, e: 0.6 },
      { w: 'Stitch', s: 0.7, e: 1.2 },
      { w: 'renders', s: 1.3, e: 1.48 },
      { w: 'instantly', s: 1.55, e: 2.25 },
      { w: 'with', s: 2.4, e: 2.6 },
      { w: 'zero', s: 2.7, e: 3.1 },
      { w: 'lag.', s: 3.2, e: 3.6 },
      { w: 'Try', s: 4.0, e: 4.3 },
      { w: 'Stitch', s: 4.4, e: 4.9 },
      { w: 'Skins', s: 5.0, e: 5.4 },
      { w: 'today!', s: 5.5, e: 6.1 },
    ];
    const tFile = path.join(dir, 'v1.json');
    await writeFile(tFile, JSON.stringify({ words: transcript }));
    await api.transcribe(ctx, { asset: 'v1', file: tFile });

    // 1) Start full production through final with rich caption object & design profile.
    const fin = (await produce(ctx, {
      action: 'start',
      id: 'p1',
      asset: 'v1',
      genre: 'product',
      goal: 'Showcase Stitch Skins',
      until: 'final',
      constraints: {
        ratio: '9:16',
        glossary: ['Stitch Skins'],
        captions: { style: 'boxed', accent: '#22D3EE', emphasis: true },
        design: { profile: 'tech', fonts: { head: 'Montserrat' } },
      },
    })) as Record<string, unknown>;

    const finalOut = (fin.stages as { final: { out: Record<string, unknown> } }).final.out;
    const thumbRel = finalOut.thumbnail as string | undefined;
    const thumbQa = finalOut.thumbnailQa as { ok?: number; lumaMean?: number; contrastSpan?: number } | undefined;
    assert.ok(thumbRel && thumbQa, 'final output includes thumbnail and thumbnailQa');
    assert.equal(thumbQa.ok, 1, `unexpected thumbnailQa issues: ${JSON.stringify(thumbQa)}`);
    const st = await stat(path.join(dir, thumbRel));
    assert.ok(st.size > 0);

    const p = await api.openProject(dir, false);
    const tlFinal = await p.timeline();
    assert.equal(tlFinal.captions.style, 'boxed');
    assert.equal(tlFinal.captions.accent, '#22D3EE');
    assert.ok(
      tlFinal.captions.emphasisWords?.some((w) => /stitch|skins/i.test(w))
      && tlFinal.captions.emphasisWords?.some((w) => /instantly/i.test(w)),
      `expected glossary + prosody emphasis words, got ${JSON.stringify(tlFinal.captions.emphasisWords)}`,
    );

    // 2) Variants comparison without mutating HEAD revision.
    const headBeforeVariants = (await p.manifest()).head;
    const vars = (await produce(ctx, {
      action: 'variants',
      id: 'p1',
      profiles: ['editorial', 'bold', 'minimal'],
      render: true,
    })) as { ok: number; recommended: string; variants: { profile: string; file?: string; frame?: string; qa: { defects: number } }[] };
    assert.equal(vars.ok, 1);
    assert.equal(vars.variants.length, 3);
    assert.ok(vars.variants.every((v) => !!v.file && !!v.frame), 'variant previews and frames rendered');
    assert.equal((await p.manifest()).head, headBeforeVariants, 'variants restored original HEAD cleanly');

    // 3) House-style profile approve + reuse in second production.
    const ap = (await produce(ctx, { action: 'approve', id: 'p1', name: 'house-tech' })) as { ok: number; saved: string[]; house?: Record<string, unknown> };
    assert.equal(ap.ok, 1);
    assert.ok(ap.house && (ap.house as { headFont?: string }).headFont === 'Montserrat');

    const p2 = (await produce(ctx, { action: 'start', id: 'p2', asset: 'v1', genre: 'product', profile: 'house-tech', until: 'strategy' })) as {
      strategy?: { design?: { profile?: string }; captions?: { style?: string; accent?: string } };
    };
    const st2 = (await produce({ ...ctx, detail: 'minimal' }, { action: 'status', id: 'p2' })) as { profile?: { reused: string[] } };
    assert.ok(st2.profile?.reused.includes('house'));
    assert.equal(p2.strategy?.design?.profile, 'tech');
    assert.equal(p2.strategy?.captions?.style, 'boxed');
    assert.equal(p2.strategy?.captions?.accent, '#22D3EE');
  } finally {
    if (prev === undefined) delete process.env.FRAME_MODELS;
    else process.env.FRAME_MODELS = prev;
    await rm(dir, { recursive: true, force: true });
  }
});

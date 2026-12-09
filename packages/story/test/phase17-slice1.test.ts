/**
 * Phase 17 Slice 1 tests: parametric easing, motion energy & follow-through,
 * diagram timeline/cycle layouts & isotropic arrow clipping, cameraTarget:'all' bracketing,
 * parallax 2.5D scene compilation, gated mblur, custom transitions, broll enter/exit,
 * optical source zoom, chart contrast QA, and dead explainer module removal.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import {
  ease, sampleKeys, validateKeys, parseKeys, validateEase, applyOps, emptyTimeline, newClip,
  visualSceneSchema, defaultCaptions, timelineWords, type TlWord, type Effect,
} from '../../core/src/index.ts';
import { compileScenes, diagnoseScenes } from '../../motion/src/scene.ts';
import { compilePreset } from '../src/presets.ts';
import { validateDirection, compileDirection } from '../../engine/src/direction.ts';
import { easeExpr, motionActiveEnable } from '../../render/src/effects.ts';
import { unitArgs, planUnits } from '../../render/src/graph.ts';
import { designFindings } from '../../render/src/design-qa.ts';

const wordsFrom = (text: string, t0 = 0, step = 0.45): TlWord[] =>
  text.split(' ').map((w, i) => ({ w, s: t0 + i * step, e: t0 + i * step + step * 0.8, src: 'v1', i, k: i }));

test('parametric cubic-bezier and spring easing validate, sample monotonically/with overshoot, and match easeExpr', () => {
  const bz = validateEase({ bezier: [0.22, 1, 0.36, 1] });
  const sp = validateEase({ spring: { stiffness: 260, damping: 14, mass: 1 } });
  assert.throws(() => validateEase({ bezier: [1.2, 0, 0.5, 1] }), /x1,x2 in \[0,1\]/);
  assert.throws(() => validateEase({ spring: { stiffness: 2, damping: 10 } }), /stiffness/);

  assert.equal(ease(bz, 0), 0);
  assert.equal(ease(bz, 1), 1);
  assert.ok(ease(bz, 0.25) > 0.5, 'fast ease-out curve exceeds 0.5 at p=0.25');

  assert.equal(ease(sp, 0), 0);
  assert.equal(ease(sp, 1), 1);
  // Underdamped spring overshoots 1.0 before settling back to 1.0
  const samples = Array.from({ length: 20 }, (_, i) => ease(sp, (i + 1) / 20));
  assert.ok(Math.max(...samples) > 1.02, `expected underdamped spring overshoot, got max=${Math.max(...samples)}`);

  const parsed = parseKeys('0:x=0;1:x=0.5,e=cubic-bezier(0.2 0.8 0.2 1)');
  assert.deepEqual(parsed[1]!.e, { bezier: [0.2, 0.8, 0.2, 1] });
  assert.ok(sampleKeys(parsed, 'x', 0.5) > 0.25);

  const sceneCheck = visualSceneSchema.parse({
    v: 1, at: 0, duration: 2,
    layers: [{ id: 'r', kind: 'rect', x: 0.5, y: 0.5, w: 0.2, h: 0.1, fill: '#FFFFFF', keys: [{ t: 0, o: 0 }, { t: 0.6, o: 1, e: { spring: { stiffness: 240, damping: 16 } } }] }],
  });
  assert.equal(sceneCheck.ok, true);

  const bzExpr = easeExpr(bz, 'P');
  const spExpr = easeExpr(sp, 'P');
  assert.match(bzExpr, /if\(lte\(P/);
  assert.match(spExpr, /cos\(/);
});

test('BeatStyle.energy, secondary settle follow-through, and automatic section alternation compile cleanly', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 20));
  const wv = [
    ...wordsFrom('First idea intro here.', 0.2, 0.45),
    ...wordsFrom('Second contrasting proof point.', 4.5, 0.45),
    ...wordsFrom('Third energetic wrap line.', 9.0, 0.45),
  ];
  const calm = compilePreset({ kind: 'kinetic_title', title: 'Calm Intro', variant: 'plate', energy: 'calm', at: 0, duration: 3 } as never, { ratio: '9:16' });
  const energetic = compilePreset({ kind: 'kinetic_title', title: 'Fast Punch', variant: 'plate', energy: 'energetic', at: 0, duration: 3 } as never, { ratio: '9:16' });
  const calmPlate = calm.spec.layers.find((l) => l.id === 'plate') as { keys?: { s?: number; t: number; e?: unknown }[] };
  const enerPlate = energetic.spec.layers.find((l) => l.id === 'plate') as { keys?: { s?: number; t: number; e?: unknown }[] };
  assert.ok((enerPlate?.keys?.length ?? 0) >= 5, 'energetic settle emits overshoot + settlement keyframes');
  assert.ok(enerPlate?.keys?.some((k) => (k.s ?? 1) > 1.01), 'energetic settle overshoots 1.0 before rest');
  assert.ok(calmPlate?.keys?.every((k) => !k.e || k.e === 'smooth'), 'calm uses smooth easing without overshoot');

  const dir = validateDirection({
    schema: 'frame.direction/2',
    sections: [
      { id: 's0', t0: 0, t1: 4 },
      { id: 's1', t0: 4, t1: 9 },
    ],
    beats: [
      { at: 0.4, kind: 'title', section: 's0', title: 'Opening Concept', style: { energy: 'calm' } },
      { at: 5.0, kind: 'title', section: 's1', title: 'Contrasting Section', style: { energy: 'energetic' } },
    ],
  });
  const compiled = await compileDirection(dir, {
    tl,
    words: timelineWords(tl, { v1: wv }),
    wordsBy: { v1: wv },
    ratio: '9:16',
    captionPos: 'lower',
    design: { profile: 'editorial', accent: '#38BDF8', accent2: '#818CF8', reason: 'test', maxPerTenSeconds: 2 },
    analyses: new Map(),
    library: [],
    assets: new Map([['v1', { kind: 'video', w: 1920, h: 1080, dur: 20 }]]),
    importLibrary: async (id) => id,
  });
  assert.ok(compiled.results.every((r) => r.ok));
  const sceneOps = compiled.ops.filter((o) => o.op === 'scene') as { spec: { layers: Record<string, unknown>[] } }[];
  assert.equal(sceneOps.length, 2);
  // Section 1 auto-alternates variant ('band') & secondary accent2 token
  const s1Rule = sceneOps[1]!.spec.layers.find((l) => l.id === 'rule') as { fill?: string };
  assert.equal(s1Rule?.fill, '#818CF8', 'alternating section without explicit override uses accent2');
});

test('animated_diagram supports timeline and cycle layouts with isotropic ray-clipped arrows and zero collisions', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 15));
  for (const lay of ['timeline', 'cycle'] as const) {
    const res = compilePreset({
      kind: 'animated_diagram',
      nodes: ['Capture', 'Understand', 'Direct', 'Inspect'],
      layout: lay,
      at: 0.5,
      duration: 4.5,
    } as never, { ratio: '9:16' });
    const tlTest = { ...tl, scenes: [{ id: `diag-${lay}`, spec: res.spec }] };
    const diag = diagnoseScenes(tlTest, [], new Map());
    assert.equal(diag.ok, true, `${lay} layout must have zero collision/safe-area issues: ${JSON.stringify(diag.issues)}`);
    if (lay === 'cycle') {
      const edges = res.spec.layers.filter((l) => l.id.startsWith('e')) as { view?: { w: number; h: number } }[];
      assert.equal(edges.length, 4, 'cycle closes loop from last node back to first');
      assert.ok(edges.every((e) => (e.view?.w ?? 0) >= 24 && (e.view?.h ?? 0) >= 24), 'isotropic pixel viewBox prevents distorted arrowheads');
    } else {
      assert.ok(res.spec.layers.some((l) => l.id === 'spine'), 'timeline draws progressive milestone spine');
    }
  }
});

test('cameraTarget:"all" brackets clipFx keyframes before and after scene span; mergeGroupKeys + staggerOf compose cleanly', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 12));
  tl.scenes = [{
    id: 'camAll',
    spec: {
      v: 1, at: 3, offset: 0, duration: 4, ratio: '9:16', z: 10, cameraTarget: 'all',
      camera: [{ t: 0, s: 1.12, x: 0.04 }, { t: 2, s: 1.18, x: -0.04, e: 'io' }],
      groups: [{ id: 'grp', x: 0, y: -0.05, s: 1, r: 0, opacity: 1, stagger: { each: 0.12, from: 'center', ease: 'out' }, keys: [{ t: 0, o: 0 }, { t: 0.4, o: 1 }] }],
      layers: [
        { id: 'a', kind: 'rect', group: 'grp', x: 0.3, y: 0.4, w: 0.16, h: 0.08, fill: '#38BDF8', overlap: true },
        { id: 'b', kind: 'rect', group: 'grp', x: 0.5, y: 0.4, w: 0.16, h: 0.08, fill: '#38BDF8', overlap: true },
        { id: 'c', kind: 'rect', group: 'grp', x: 0.7, y: 0.4, w: 0.16, h: 0.08, fill: '#38BDF8', overlap: true },
      ],
    } as never,
  }];
  const compiled = compileScenes(tl, [], new Map([['v1', { kind: 'video', dur: 12 }]]));
  assert.equal(compiled.layers.length, 3);
  assert.ok(compiled.clipFx?.length === 1);
  const clipKeys = compiled.clipFx![0]!.fx as Extract<Effect, { type: 'kf' }>;
  // Before t=3s clip must remain unzoomed (s=1, x=0), and after t=7s must return to neutral
  assert.equal(sampleKeys(clipKeys.keys, 's', 0), 1);
  assert.equal(sampleKeys(clipKeys.keys, 's', 2.5), 1);
  assert.ok(sampleKeys(clipKeys.keys, 's', 5) > 1.1, 'clip is zoomed in sync mid-scene');
  assert.equal(sampleKeys(clipKeys.keys, 's', 9), 1, 'clip returns to neutral scale after scene');
  assert.equal(sampleKeys(clipKeys.keys, 'x', 9), 0, 'clip returns to neutral pan after scene');
});

test('parallax stills compile to 2.5D scene depth; mblur gates on velocity; fitChain static zoom avoids double resample; graph compiles broll enter/exit + custom transitions', () => {
  const tl = emptyTimeline('16:9', 30);
  const c1 = newClip(tl, 'v1', 0, 5, { base: 1.25, focus: { x: 0.6, y: 0.4 } });
  const c2 = newClip(tl, 'v1', 5, 10);
  tl.clips.push(c1, c2);
  // All-image parallax produces 2.5D scene with depth layers
  const { tl: tlPar } = applyOps(tl, [
    { op: 'parallax', srcs: ['bg', 'fg'], at: 1, d: 3, drift: 0.08 },
    { op: 'transition', clip: c2.id, type: 'wipe-radial', d: 0.5, ease: 'io', feather: 0.04 },
    { op: 'broll', src: 'fg', at: 2, d: 2, enter: 'slide-up', exit: 'scale' },
  ], {
    transcripts: {},
    assets: { v1: { dur: 12, kind: 'video' }, bg: { dur: 0, kind: 'image' }, fg: { dur: 0, kind: 'image' } },
  });
  assert.equal(tlPar.scenes?.length, 1);
  assert.equal(tlPar.scenes![0]!.spec.layers[0]!.depth, 0);
  assert.ok((tlPar.scenes![0]!.spec.layers[1]!.depth ?? 0) > 0.5);

  const units = planUnits(tlPar.clips.map((c, idx) => ({ clip: c, frames: 150, startFrame: idx * 140, transFrames: idx ? 15 : 0 })) as never);
  const uArgs = unitArgs(tlPar, units[0]!, {
    v1: { path: 'v1.mp4', kind: 'video', hash: 'h1', audio: false, dur: 12 },
    fg: { path: 'fg.png', kind: 'image', hash: 'h2', audio: false, dur: 0 },
  }, { vcodec: 'libx264', preset: 'ultrafast', crf: 28, scale: 1 }, [], 'out.mp4', undefined, undefined, []);
  // c1 static optical base zoom crops before Lanczos without perspective filter
  assert.match(uArgs.graph, /crop=w=.*scale=1920:1080:flags=lanczos/);
  assert.doesNotMatch(uArgs.graph, /crop=w=.*perspective=.*c0/);
  assert.match(uArgs.graph, /atan2\(Y-H\/2,X-W\/2\)/, 'wipe-radial custom expression compiled');

  // Velocity-gated motion blur omits tmix when keyframes are static, enables strictly in moving span
  const activeExpr = motionActiveEnable([
    { type: 'kf', keys: [{ t: 0, s: 1 }, { t: 1, s: 1 }, { t: 1.5, s: 1.25, e: 'out' }, { t: 3, s: 1.25 }] },
  ]);
  assert.equal(activeExpr, 'between(t,1,1.5)');
  const staticExpr = motionActiveEnable([{ type: 'kf', keys: [{ t: 0, s: 1 }, { t: 2, s: 1 }] }]);
  assert.equal(staticExpr, '0');
});

test('design-qa checks chart label contrast & legacy demo modules removed from packages/motion/src', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 5));
  tl.scenes = [{
    id: 'badChart',
    spec: {
      v: 1, at: 0.5, offset: 0, duration: 3, ratio: '9:16', z: 10,
      layers: [
        { id: 'bg', kind: 'rrect', x: 0.5, y: 0.4, w: 0.8, h: 0.35, fill: '#1E293B', overlap: true },
        { id: 'ch', kind: 'chart', x: 0.5, y: 0.4, w: 0.72, h: 0.28, chartType: 'bar', data: [{ label: 'A', value: 10 }], textColor: '#222F42', mutedColor: '#F8FAFC', overlap: true },
      ],
    } as never,
  }];
  const findings = await designFindings(tl, [], new Map());
  assert.ok(findings.some((f) => f.code === 'low-contrast-chart-label'), 'low contrast chart textColor flagged objectively');

  const motionSrc = await fs.readdir(path.resolve(process.cwd(), 'packages/motion/src'));
  assert.ok(!motionSrc.includes('explainer-plan.ts') && !motionSrc.includes('explainer-canvas.mjs') && !motionSrc.includes('launch-reel.mjs'), 'demo scripts removed from packages/motion/src');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { understand } from '../src/understanding.ts';
import { chooseTreatments, designSystem, contrast } from '../src/treatments.ts';
import { compilePlan } from '../src/plan.ts';
import { STYLE_PROFILES } from '../src/presets.ts';

const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.28 }));
const analysis = (o: { presenter?: boolean; luma?: number; w?: number; h?: number } = {}) => ({
  asset: { analyzedSeconds: 40, dur: 40, w: o.w ?? 1080, h: o.h ?? 1920 },
  observed: { shots: [{ id: 's1', t0: 0, t1: 40, luma: o.luma ?? 90 }], motion: new Array(80).fill(2), text: [] },
  inferred: { sceneTypes: [], moments: [], ...(o.presenter !== false && { presenter: { x: 0.5, y: 0.55, w: 0.45, h: 0.5, confidence: 0.8 } }) },
}) as never;
const capture = [{ id: 'cap1', kind: 'image', title: 'figma canvas prompt panel', tags: ['figma', 'canvas', 'prompt', 'panel'], licence: { id: 'own', status: 'declared', verified: true }, provenance: 'screen-capture', genuine: true, bytes: 1, sha256: 'a', file: 'a.png', w: 1280, h: 800 }] as never;
const ctx = (words: ReturnType<typeof w>, extra: Record<string, unknown> = {}) => ({ ratio: '9:16', captionPos: 'lower' as const, library: capture, words, source: 'v1', ranges: [[0, 40]] as [number, number][], ...extra });

test('design system: chosen from evidence, every profile readable (text/panel ≥ 4.5:1)', () => {
  for (const [k, p] of Object.entries(STYLE_PROFILES)) assert.ok(contrast(p.palette.text.slice(0, 7), p.palette.panel.slice(0, 7)) >= 4.5, k);
  const words = w('Here you can see the Figma canvas with the prompt panel.', 0);
  const u = understand(words, analysis(), capture, { product: 'Figma' });
  assert.equal(designSystem(analysis(), u.opportunities).profile, 'tech');
  assert.equal(designSystem(analysis({ luma: 190 }), []).profile, 'minimal');
  assert.equal(designSystem(analysis(), [], { genre: 'sports' }).profile, 'sports');
  assert.equal(designSystem(analysis(), [], { genre: 'cinematic' }).profile, 'documentary');
  assert.ok(!/purple|glass/i.test(JSON.stringify(STYLE_PROFILES.tech)), 'no default purple/glass look');
});

test('a found genuine capture gets candidates; the best keeps the presenter visible and the screenshot legible', () => {
  const words = w('Here you can see the Figma canvas with the prompt panel.', 2);
  const a = analysis();
  const u = understand(words, a, capture, { product: 'Figma' });
  const [t] = chooseTreatments(u.opportunities, a, designSystem(a, u.opportunities), ctx(words));
  assert.ok(t && ['media-split', 'media-card', 'media-pip'].includes(t.kind), t?.kind);
  assert.ok(t!.alternatives.length >= 2 && t!.alternatives.some((x) => x.kind === 'full-frame'));
  const spec = t!.ops[0]!.spec as { layers: { id: string; kind: string; asset?: string; in?: number }[]; at: string };
  assert.equal(spec.at, 'tl:2');
  assert.ok(spec.layers.some((l) => l.kind === 'image' && l.asset === 'library:cap1'));
  if (t!.kind === 'media-pip') assert.ok(spec.layers.some((l) => l.kind === 'video' && l.asset === 'v1' && l.in === 2), 'speaker card shows the presenter footage, in sync');
  if (t!.kind === 'media-split') assert.ok(spec.layers.some((l) => l.kind === 'video' && l.asset === 'v1' && l.in === 2), 'presenter footage in sync, unaltered');
  // Across a cut the split would drift: it is not chosen.
  const [t2] = chooseTreatments(u.opportunities, a, designSystem(a, u.opportunities), ctx(words, { ranges: [[0, 3], [3.5, 40]] }));
  assert.ok(!['media-split', 'media-pip'].includes(t2!.kind), t2!.kind);
  // No presenter: no split; full frame competes with the card.
  const b = analysis({ presenter: false });
  const [t3] = chooseTreatments(understand(words, b, capture, { product: 'Figma' }).opportunities, b, designSystem(b, []), ctx(words));
  assert.ok(t3 && !['media-split', 'media-pip'].includes(t3.kind));
});

test('a missing capture stays a request: no treatment is fabricated', () => {
  const words = w('Here you can see the Figma canvas with the prompt panel.', 0);
  const u = understand(words, analysis(), [], { product: 'Figma' });
  assert.equal(chooseTreatments(u.opportunities, analysis(), designSystem(analysis(), []), ctx(words, { library: [] })).filter((t) => t.ops.length).length, 0);
});

test('figures: two of one unit → a comparison chart; three steps → a connected diagram; preserve → nothing', () => {
  const words = [...w('Our render time dropped from 40 minutes to 12 minutes.', 0), ...w('First record the screen, then trim the pauses, and finally add captions.', 6)];
  const a = analysis({ presenter: false, w: 1920, h: 1080 });
  const u = understand(words, a, []);
  const ts = chooseTreatments(u.opportunities, a, designSystem(a, u.opportunities), ctx(words, { ratio: '16:9', library: [] }));
  const chart = ts.find((t) => t.kind === 'comparison-chart'), steps = ts.find((t) => t.kind === 'steps-diagram');
  assert.ok(chart, JSON.stringify(u.opportunities.map((o) => [o.kind, o.purpose])));
  const layers = JSON.stringify((chart!.ops[0]!.spec as { layers: unknown[] }).layers);
  assert.match(layers, /"chart"/); assert.match(layers, /before/); assert.match(layers, /40/);
  assert.ok(steps); assert.ok(((steps!.ops[0]!.spec as { layers: unknown[] }).layers.length) >= 3);
  assert.equal(chooseTreatments(u.opportunities.map((o) => ({ ...o, kind: 'preserve' as const })), a, designSystem(a, []), ctx(words)).length, 0);
});

test('density budget: non-essential compositions within 10 s are declined with a reason', () => {
  const words = [...w('It went from 40 minutes to 12 minutes.', 0), ...w('Then from 10 percent to 30 percent.', 3), ...w('And from 5 hours to 2 hours.', 5)];
  const a = analysis({ presenter: false, w: 1920, h: 1080 });
  const opps = understand(words, a, []).opportunities.filter((o) => o.kind === 'motion-graphic').map((o) => ({ ...o, priority: 'recommended' as const }));
  const ts = chooseTreatments(opps, a, designSystem(a, []), ctx(words, { ratio: '16:9', library: [] }));
  assert.ok(ts.filter((t) => t.ops.length).length <= 2);
  if (opps.length >= 3) assert.ok(ts.some((t) => t.kind === 'none' && /density/.test(t.reasons[0]!)));
});

test('compilePlan resolves tl: and library: references at any depth', () => {
  const plan = { schema: 'frame.plan/1', task: 'x', asset: 'v1', ratio: '9:16', inputs: {}, items: [{ id: 'p1', kind: 'asset', at: [2, 4], ops: [{ op: 'scene', spec: { at: 'tl:12', layers: [{ id: 'm', asset: 'library:cap1' }] } }], reason: '', evidence: [], confidence: 0.8, deps: [], status: 'proposed' }], requests: [], notes: [] } as never;
  const r = compilePlan(plan, (id) => `asset_${id}`, { ranges: [[10, 20]] });
  const s = r.ops[0]!.spec as { at: number; layers: { asset: string }[] };
  assert.equal(s.at, 2); assert.equal(s.layers[0]!.asset, 'asset_cap1');
});

test('a comparison starts on its first spoken number after a supporting visual', () => {
  const words = [...w('Here you can see the Figma canvas with the prompt panel.', 0.4), ...w('Our render time dropped from 40 minutes to 12 minutes.', 6)];
  const a = analysis(), u = understand(words, a, capture, { product: 'Figma' });
  const treatments = chooseTreatments(u.opportunities, a, designSystem(a, u.opportunities), ctx(words));
  const chart = treatments.find((t) => t.kind === 'comparison-chart');
  assert.ok(chart, JSON.stringify(treatments));
  const firstNumber = words.find((w) => w.w === '40')!.s;
  assert.equal((chart.ops[0]!.spec as { at: string }).at, `tl:${firstNumber}`);
});

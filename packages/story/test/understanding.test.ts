import assert from 'node:assert/strict';
import { test } from 'node:test';
import { productNames, segmentContent, discoverOpportunities, understand } from '../src/understanding.ts';

const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.28 }));
const analysis = (o: { text?: { t: number; text: string; y?: number }[]; scene?: string; shots?: number } = {}) => ({
  asset: { analyzedSeconds: 30, dur: 30 }, observed: { shots: Array.from({ length: o.shots ?? 1 }, (_, k) => ({ id: `s${k + 1}`, t0: (k * 30) / (o.shots ?? 1), t1: ((k + 1) * 30) / (o.shots ?? 1) })), motion: new Array(60).fill(2), text: o.text ?? [] },
  inferred: { sceneTypes: o.scene ? [{ shot: 's1', label: o.scene, confidence: 0.8, evidence: [] }] : [], moments: [] },
}) as never;

test('product names: capitalized runs mid-sentence, repeated or multi-word; sentence starts and pronouns ignored', () => {
  const words = [...w('Today I tried Google Stitch for a landing page.', 0), ...w('Then Google Stitch made three versions.', 4), ...w('The result was clean.', 8)];
  assert.deepEqual(productNames(words), ['Google Stitch']);
  assert.deepEqual(productNames(w('it works well', 0), 'Figma'), ['Figma']);
});

test('segment purposes come with evidence; abstention below confidence', () => {
  const words = [...w('Here you can see the Figma canvas with the prompt panel.', 0), ...w('Revenue grew 40 percent last year.', 5), ...w('I love mornings.', 9)];
  const segs = segmentContent(words, analysis(), { products: ['Figma'] }).filter((x) => x.text);
  assert.deepEqual(segs.map((s) => s.purpose.label), ['demonstrate', 'claim', 'statement']);
  assert.ok(segs[0]!.purpose.evidence.some((e) => /points at/.test(e)) && segs[0]!.purpose.confidence >= 0.8);
  const u = discoverOpportunities(segs, analysis(), [], { products: ['Figma'] });
  assert.equal(u.opportunities.find((o) => o.kind === 'supporting-visual')!.priority, 'essential');
  assert.ok(!u.opportunities.some((o) => o.segment === segs[2]!.id && o.kind !== 'emphasis'), 'a plain statement gets nothing forced');
});

test('what is already on screen is preserved, not illustrated again; burned-in captions are not duplicated', () => {
  const words = w('Here you can see the Figma canvas with the prompt panel open.', 0);
  const screen = analysis({ scene: 'screen' });
  const u = understand(words, screen, [], { product: 'Figma' });
  assert.ok(!u.opportunities.some((o) => o.kind === 'supporting-visual'), 'the footage already shows the interface');
  assert.ok(u.opportunities.some((o) => o.kind === 'preserve' && o.priority === 'essential'));
  const burned = analysis({ text: [{ t: 1, text: 'Here you can see the Figma canvas with the prompt panel open', y: 0.8 }] });
  assert.equal(understand(words, burned, []).captions.needed, false);
  assert.equal(understand(words, analysis(), [], { captions: false }).captions.reason, 'explicit user instruction');
});

test('genuine-only matching: a stock image never stands in for a product interface', () => {
  const lib = [
    { id: 'stock1', kind: 'image', title: 'figma canvas prompt panel', tags: ['figma', 'canvas', 'prompt', 'panel'], licence: { id: 'CC0-1.0', status: 'declared', verified: true }, provenance: 'stock', bytes: 1, sha256: 'a', file: 'a.png' },
  ] as never;
  const u = understand(w('Here you can see the Figma canvas with the prompt panel.', 0), analysis(), lib, { product: 'Figma' });
  const o = u.opportunities.find((x) => x.kind === 'supporting-visual')!;
  assert.equal(o.need!.found, undefined);
  assert.equal(u.summary.unresolvedAssets, 1);
  const ok = [{ ...(lib as any)[0], id: 'cap1', provenance: 'screen-capture', genuine: true }] as never;
  assert.equal(understand(w('Here you can see the Figma canvas with the prompt panel.', 0), analysis(), ok, { product: 'Figma' }).opportunities.find((x) => x.kind === 'supporting-visual')!.need!.found!.asset, 'cap1');
});

test('a capture must show the named interface part: the product name alone does not match', () => {
  const lib = [{ id: 'cap1', kind: 'image', title: 'Figma setup screen', tags: ['figma', 'setup', 'screen'], licence: { id: 'own', status: 'declared', verified: true }, provenance: 'screen-capture', genuine: true, bytes: 1, sha256: 'a', file: 'a.png' }] as never;
  const at = (t: string) => understand(w(t, 0), analysis(), lib, { product: 'Figma' }).opportunities.find((x) => x.kind === 'supporting-visual');
  assert.equal(at('Here you can see the Figma setup screen.')!.need!.found!.asset, 'cap1');
  assert.equal(at('Then you click the install button in the Figma dashboard.')!.need!.found, undefined);
});

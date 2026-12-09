import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { understand, mergeUnderstanding, discoverOpportunities, type Segment } from '../src/understanding.ts';
import { oracleDocument, heldoutWords, blankAnalysis, type HeldoutExample, type Act } from '../src/semantic-eval.ts';
import { visualStory, directionFromBriefs } from '../src/visual-research.ts';
import { validateDirection } from '../../engine/src/direction.ts';

const examples = (JSON.parse(readFileSync(new URL('../../../eval/semantics/heldout.json', import.meta.url), 'utf8')) as { examples: HeldoutExample[] }).examples;
const lib = (id: string, title: string, tags: string[], extra: Record<string, unknown> = {}) => ({ id, file: `/x/${id}.png`, kind: 'image', title, tags, bytes: 1, sha256: id, licence: { id: 'CC0-1.0', status: 'declared' }, provenance: 'user', ...extra }) as never;
const run = (ex: HeldoutExample, library: never[] = []) => {
  const { words, spans } = heldoutWords(ex); const a = blankAnalysis(spans.at(-1)![1] + 1);
  const base = understand(words, a, library, { ...(ex.product && { product: ex.product }) });
  const u = mergeUnderstanding(base, oracleDocument(ex, base, spans), (segs: Segment[]) => discoverOpportunities(segs, a, library, { products: base.products }).opportunities);
  return { briefs: visualStory(u, library), spans };
};

test('visual briefs follow the meaning: act where something is missing, abstain or preserve otherwise', () => {
  const ok: Record<Act, string[]> = { visual: ['genuine-capture', 'request-genuine'], graphic: ['procedural', 'library-media', 'metaphor'], cta: ['procedural'], preserve: ['keep-footage'], none: ['none', 'keep-footage', 'caption-emphasis'] };
  let n = 0, agree = 0; const misses: string[] = [];
  for (const ex of examples) {
    const { briefs, spans } = run(ex);
    ex.sentences.forEach((s, i) => {
      const b = briefs.find((x) => x.at[0] < spans[i]![1] && x.at[1] > spans[i]![0])!;
      n++; if (ok[s.act].includes(b.decision)) agree++; else misses.push(`${ex.id}#${i} ${s.act} → ${b.decision}`);
      assert.ok(b.why.length > 5 && b.takeaway.text, 'every decision has a reason and a takeaway');
    });
  }
  assert.ok(agree / n >= 0.9, `${agree}/${n}: ${misses.join('; ')}`);
});

test('executable options are valid direction beats; a figure becomes a readable stat, steps a list, concepts a diagram', () => {
  const brief = (id: string, i: number) => { const { briefs, spans } = run(examples.find((e) => e.id === id)!); return briefs.find((x) => x.at[0] < spans[i]![1] && x.at[1] > spans[i]![0])!; };
  const stat = brief('render-benchmark', 0).options.find((o) => o.approach === 'procedural')!.beat!;
  assert.equal(stat.kind, 'stat'); assert.deepEqual((stat.stat as { value: number; unit: string }).value, 3);
  const list = brief('spice-steps', 0).options.find((o) => o.approach === 'procedural')!.beat!;
  assert.equal(list.kind, 'list'); assert.deepEqual((list.items as { text: string }[]).map((x) => x.text), ['toast the seeds', 'grind them', 'stir them into the oil']);
  const metaphor = brief('cell-energy', 2);
  assert.ok(metaphor.options.some((o) => o.approach === 'metaphor' && o.needs && !o.needs.genuine), 'a spoken image is offered as an original composition, not stock');
  let beats = 0;
  for (const e of examples) { const doc = directionFromBriefs(run(e).briefs); beats += doc.beats.length; validateDirection(doc as never); } // the public schema accepts every generated beat
  assert.ok(beats >= 5, `${beats} executable beats`);
});

test('research: relevant media only; a genuine need is never filled by a stand-in', () => {
  const library = [
    lib('L1', 'Energy drink commercial', ['energy', 'drink', 'advert']),
    lib('L2', 'Electron transport chain diagram', ['electron', 'transport', 'chain', 'mitochondria', 'proteins']),
    lib('L3', 'Generic laptop on a desk', ['laptop', 'export', 'button', 'cutline']),
  ];
  const cell = run(examples.find((e) => e.id === 'cell-energy')!, library);
  const etc = cell.briefs.find((b) => b.at[0] < cell.spans[1]![1] && b.at[1] > cell.spans[1]![0])!;
  assert.ok(etc.research.candidates.some((c) => c.asset === 'L2' && c.relevant), JSON.stringify(etc.research));
  assert.ok(!etc.research.candidates.some((c) => c.asset === 'L1' && c.relevant), 'an incidental shared word is not relevance');
  const ex = examples.find((e) => e.id === 'export-tutorial')!;
  const tut = run(ex, library);
  const b0 = tut.briefs.find((b) => b.at[0] < tut.spans[0]![1] && b.at[1] > tut.spans[0]![0])!;
  assert.equal(b0.decision, 'request-genuine', 'stock of a laptop cannot stand in for the real interface');
  assert.ok(b0.research.candidates.find((c) => c.asset === 'L3')?.why.includes('genuine capture is required'));
  // With a genuine capture in the library, the brief uses it.
  const real = run(ex, [...library, lib('L9', 'Cutline export button capture', ['cutline', 'export', 'button', 'render', 'preset'], { provenance: 'screen-capture', genuine: true })]);
  const g0 = real.briefs.find((b) => b.at[0] < real.spans[0]![1] && b.at[1] > real.spans[0]![0])!;
  assert.equal(g0.decision, 'genuine-capture'); assert.equal(g0.options[0]!.beat!.asset, 'library:L9');
});

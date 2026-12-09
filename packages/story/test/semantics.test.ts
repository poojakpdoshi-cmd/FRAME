import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { understand, mergeUnderstanding, validateUnderstanding, discoverOpportunities, semanticRequest, ABSTAIN_BELOW, type ExternalUnderstanding, type Segment } from '../src/understanding.ts';
import { scoreSemantics, oracleDocument, heldoutWords, blankAnalysis, decisionAt, type HeldoutExample } from '../src/semantic-eval.ts';
import { storyDecision } from '../src/creative.ts';

const examples = (JSON.parse(readFileSync(new URL('../../../eval/semantics/heldout.json', import.meta.url), 'utf8')) as { examples: HeldoutExample[] }).examples;
const ex = (id: string) => examples.find((e) => e.id === id)!;
const setup = (e: HeldoutExample) => { const { words, spans } = heldoutWords(e); const a = blankAnalysis(spans.at(-1)![1] + 1); const base = understand(words, a, [], { ...(e.product && { product: e.product }) }); return { words, spans, a, base, rederive: (segs: Segment[]) => discoverOpportunities(segs, a, [], { products: base.products }).opportunities }; };

test('held-out semantics: correct meaning becomes correct decisions; heuristics alone miss restraint and needs', () => {
  const h = scoreSemantics(examples), o = scoreSemantics(examples, (e, b, s) => oracleDocument(e, b, s));
  assert.ok(h.segments >= 30);
  // The pipeline turns correct semantic conclusions into the gold editorial decisions.
  assert.ok(o.decisionAccuracy >= 0.95, JSON.stringify(o.errors));
  assert.equal(o.restraintRecall, 1); assert.equal(o.missedNeeds, 0); assert.equal(o.dependencyViolations, 0);
  // Measured baseline: heuristics cannot see restraint, indirect demonstration or unfamiliar concepts.
  assert.ok(h.restraintRecall < 0.2 && h.missedNeeds >= 5 && h.decisionAccuracy < 0.7, JSON.stringify({ ...h, errors: h.errors.length }));
});

test('validation: untrusted documents are bounded and typed', () => {
  assert.throws(() => validateUnderstanding({ schema: 'frame.understanding/2' }), /schema/);
  assert.throws(() => validateUnderstanding({ schema: 'frame.understanding/1', segments: [{ id: 'g1', purpose: { label: 'sermon' } }] }), /purpose.label/);
  assert.throws(() => validateUnderstanding({ schema: 'frame.understanding/1', segments: [{ id: 'g1', meaning: { concepts: [{ text: 'x', importance: 3 }] } }] }), /importance/);
  assert.throws(() => validateUnderstanding({ schema: 'frame.understanding/1', segments: [{ purpose: { label: 'claim' } }] }), /needs an id/);
  assert.throws(() => validateUnderstanding({ schema: 'frame.understanding/1', segments: [{ id: 'g1', t0: 1, t1: 99 }] }, 20), /within the source/);
  assert.throws(() => validateUnderstanding({ schema: 'frame.understanding/1', opportunities: [{ kind: 'explosion' }] }), /kind/);
  assert.ok(validateUnderstanding({ schema: 'frame.understanding/1', segments: [{ id: 'g1', meaning: { restraint: 'grief', emphasis: ['garage'] } }] }));
});

test('merge: by id or overlap (never by order), measured evidence kept, provenance, abstention', () => {
  const e = ex('factory-fire'), { spans, base, rederive } = setup(e);
  assert.equal(decisionAt(base, ...spans[0]!), 'graphic', 'the heuristic puts a stat on "40 million dollars"');
  // The document lists the SECOND segment first and addresses the first by its span: order must not matter.
  const doc: ExternalUnderstanding = { schema: 'frame.understanding/1', segments: [
    { t0: spans[1]![0], t1: spans[1]![1], purpose: { label: 'narrative', confidence: 0.85 }, meaning: { restraint: 'the aftermath, told quietly', dependsOn: [base.segments[0]!.id] } },
    { id: base.segments[0]!.id, purpose: { label: 'narrative', confidence: 0.9 }, meaning: { restraint: 'a loss, not a statistic', emphasis: ['burned'] }, visible: { screenText: 99, presenter: false, motion: 0, showsScreen: true } },
  ] };
  const u = mergeUnderstanding(base, doc, rederive);
  assert.equal(decisionAt(u, ...spans[0]!), 'preserve', 'restraint removes the stat and preserves the moment');
  assert.equal(decisionAt(u, ...spans[1]!), 'preserve');
  assert.equal(u.segments[0]!.visible.showsScreen, false, 'a model cannot overwrite measured observations');
  assert.equal(u.segments[0]!.purpose.origin, 'model'); assert.equal(u.provenance!.model, 2);
  assert.ok(u.opportunities.find((o) => o.kind === 'preserve')!.evidence[0]!.startsWith('model:'));
  // Below the threshold: recorded, not acted on.
  const weak = mergeUnderstanding(base, { schema: 'frame.understanding/1', segments: [{ id: base.segments[0]!.id, purpose: { label: 'narrative', confidence: ABSTAIN_BELOW - 0.1 }, meaning: { restraint: 'maybe', confidence: 0.3 } }] }, rederive);
  assert.equal(decisionAt(weak, ...spans[0]!), 'graphic');
  assert.deepEqual(weak.uncertain!.map((x) => x.field), ['purpose', 'meaning']);
});

test('meaning drives decisions: audience, important concepts, model-revised purposes', () => {
  const e = ex('cell-energy'), { spans, base, rederive } = setup(e);
  const seg = (i: number) => base.segments.find((g) => g.t0 < spans[i]![1] && g.t1 > spans[i]![0])!.id;
  const doc = (audience: 'novice' | 'expert'): ExternalUnderstanding => ({ schema: 'frame.understanding/1', segments: [{ id: seg(1), purpose: { label: 'concept', confidence: 0.85 }, meaning: { audience, takeaway: 'electrons moving through proteins release energy', concepts: [{ text: 'electron transport chain', importance: 0.9 }] } }] });
  const nov = mergeUnderstanding(base, doc('novice'), rederive), exp = mergeUnderstanding(base, doc('expert'), rederive);
  const g = (u: typeof nov) => u.opportunities.filter((o) => o.segment === seg(1) && o.kind === 'motion-graphic');
  assert.equal(g(nov)[0]!.priority, 'essential', 'novices get the concept made visible');
  assert.ok(g(nov).some((o) => o.need?.query.includes('electron transport chain')), 'a research query from the concept');
  assert.equal(g(exp).length, 0, 'experts are spared the basic explanation');
  // A model revising "statement" to "demonstrate" re-derives a genuine-capture requirement.
  const l = ex('lumio-first-look'), L = setup(l);
  const id = L.base.segments.find((x) => x.t0 < L.spans[1]![1] && x.t1 > L.spans[1]![0])!.id;
  assert.equal(decisionAt(L.base, ...L.spans[1]!), 'none');
  const u = mergeUnderstanding(L.base, { schema: 'frame.understanding/1', segments: [{ id, purpose: { label: 'demonstrate', confidence: 0.9, evidence: ['"it" is the Lumio interface being dragged onto'] } }] }, L.rederive);
  const need = u.opportunities.find((o) => o.segment === id && o.kind === 'supporting-visual')!;
  assert.ok(need?.need?.genuine && /Lumio/.test(need.need.describe), JSON.stringify(need));
});

test('narrative dependencies: never opened on, cut together, separation penalised', () => {
  const e = ex('lumio-first-look'), { words, spans, base } = setup(e);
  const dur = spans.at(-1)![1] + 1;
  const deps = [1, 2, 3].map((i) => ({ at: spans[i]!, on: spans[e.sentences[i]!.dependsOn!]! }));
  for (const target of [6, 9, 14]) {
    const sd = storyDecision({ words, dur, genre: 'informative', constraints: { target }, dependencies: deps })!;
    const kept = spans.map(([p, q]) => sd.chosen.ranges.findIndex(([a, b]) => a < q && b > p));
    e.sentences.forEach((s, i) => { if (s.dependsOn !== undefined && kept[i]! >= 0) assert.ok(kept[s.dependsOn]! >= 0 && kept[s.dependsOn]! < kept[i]!, `target ${target}: sentence ${i} kept with its context`); });
  }
  void base;
});

test('the semantic request packet separates measured evidence, heuristic and model conclusions', () => {
  const { base, rederive, spans } = setup(ex('valley-dawn'));
  const u = mergeUnderstanding(base, { schema: 'frame.understanding/1', segments: [{ id: base.segments[0]!.id, purpose: { label: 'narrative', confidence: 0.9 }, meaning: { restraint: 'dawn atmosphere' } }] }, rederive);
  const r = semanticRequest(u, { id: 'p' });
  assert.equal(r.schema, 'frame.understanding/1'); assert.equal(r.abstainBelow, ABSTAIN_BELOW);
  const [a, b] = r.segments as Record<string, unknown>[];
  assert.ok(a!.model && a!.measured && !a!.heuristic, 'model conclusion marked as such');
  assert.ok(b!.heuristic && !b!.model);
  assert.match(r.submit, /action:"revise", id:"p", understanding/);
  void spans;
});

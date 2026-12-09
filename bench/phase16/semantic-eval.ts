/** Frozen-label evaluation. Labels are read only; no fitting or threshold search. */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { understand } from '../../packages/story/src/understanding.ts';
import { textDecisions, type TextLabel } from '../../packages/media/src/text-semantic.ts';

const a = { asset: { analyzedSeconds: 600, dur: 600, w: 1080, h: 1920 }, observed: { shots: [{ id: 's1', t0: 0, t1: 600, luma: 100 }], motion: new Array(1200).fill(2), text: [], audio: [] }, inferred: { sceneTypes: [], moments: [], scenes: [] } } as never;
const labels = ['interface', 'figure', 'none', 'abstain'] as const;
const heldoutFile = new URL('./heldout.json', import.meta.url), raw = fs.readFileSync(heldoutFile);
const heldout = JSON.parse(raw.toString()) as { items: { id: string; text: string; gold: TextLabel }[] };
const old = JSON.parse(fs.readFileSync(new URL('../phase14/labels.json', import.meta.url), 'utf8')) as { items: [string, TextLabel][] };
const sets = [{ name: 'phase14-baseline', items: old.items.map(([text, gold], i) => ({ id: `p14-${i}`, text, gold })) }, { name: 'phase16-heldout', items: heldout.items }];
const metrics = (gold: TextLabel[], pred: TextLabel[]) => {
  const cm = Object.fromEntries(labels.map((g) => [g, Object.fromEntries(labels.map((p) => [p, 0]))]));
  gold.forEach((g, i) => cm[g]![pred[i]!]!++);
  const certain = gold.map((g, i) => ({ g, p: pred[i]! })).filter((x) => x.g !== 'abstain');
  const decided = certain.filter((x) => x.p !== 'abstain'), correct = certain.filter((x) => x.g === x.p).length;
  return { n: gold.length, accuracy: gold.filter((g, i) => g === pred[i]).length / gold.length, certainAccuracy: correct / certain.length, decidedAccuracy: decided.filter((x) => x.g === x.p).length / Math.max(1, decided.length), coverage: decided.length / certain.length, abstention: pred.filter((p) => p === 'abstain').length / pred.length,
    classes: Object.fromEntries(labels.map((c) => { const tp = cm[c]![c]!, fp = labels.filter((g) => g !== c).reduce((s, g) => s + cm[g]![c]!, 0), fn = labels.filter((p) => p !== c).reduce((s, p) => s + cm[c]![p]!, 0); return [c, { precision: tp / Math.max(1, tp + fp), recall: tp / Math.max(1, tp + fn) }]; })), confusion: cm };
};
const results = [];
for (const set of sets) {
  const start = performance.now();
  const heuristic = set.items.map(({ text }) => {
    const u = understand(text.split(' ').map((w, i) => ({ w, s: i * 0.33, e: i * 0.33 + 0.28 })), a, []);
    const kinds = new Set(u.opportunities.map((o) => o.kind));
    return kinds.has('supporting-visual') ? 'interface' as const : kinds.has('motion-graphic') ? 'figure' as const : 'none' as const;
  });
  const heuristicMs = performance.now() - start;
  const model = await textDecisions(set.items.map((i) => i.text));
  results.push({ name: set.name, heuristic: { ...metrics(set.items.map((i) => i.gold), heuristic), ms: heuristicMs }, model: { ...model, ...(model.available && { metrics: metrics(set.items.map((i) => i.gold), model.decisions.map((d) => d.label)) }) }, predictions: set.items.map((i, k) => ({ ...i, heuristic: heuristic[k], model: model.decisions[k] })) });
}
console.log(JSON.stringify({ schema: 'frame.semantic-evaluation/1', heldoutSha256: createHash('sha256').update(raw).digest('hex'), results, limitations: ['author-labelled English text only', 'no measured real-world creative usefulness', 'prototype classifier; no fine-tuning', 'not a multimodal content model'] }, null, 2));

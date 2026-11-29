/** Phase 14: requirement detection (heuristics) on a frozen, fresh labelled set. node bench/phase14/semantic-eval.ts */
import fs from 'node:fs';
import { understand } from '../../packages/story/src/understanding.ts';
const { items } = JSON.parse(fs.readFileSync(new URL('./labels.json', import.meta.url), 'utf8')) as { items: [string, string][] };
const a = { asset: { analyzedSeconds: 600, dur: 600, w: 1080, h: 1920 }, observed: { shots: [{ id: 's1', t0: 0, t1: 600, luma: 100 }], motion: new Array(1200).fill(2), text: [], audio: [] }, inferred: { sceneTypes: [], moments: [], scenes: [] } } as never;
const cm: Record<string, Record<string, number>> = {};
const errs: string[] = [];
items.forEach(([text, gold], k) => {
  const s0 = k * 8; const words = text.split(' ').map((w, i) => ({ w, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.28 }));
  const u = understand(words, a, []);
  const kinds = new Set(u.opportunities.map((o) => o.kind));
  const pred = kinds.has('supporting-visual') ? 'interface' : kinds.has('motion-graphic') ? 'figure' : 'none';
  (cm[gold] ??= {})[pred] = (cm[gold]![pred] ?? 0) + 1;
  if (pred !== gold) errs.push(`${gold}→${pred}: ${text}`);
});
const pr = (c: string) => { const tp = cm[c]?.[c] ?? 0, fp = Object.entries(cm).reduce((s, [g, r]) => s + (g !== c ? r[c] ?? 0 : 0), 0), fn = Object.values(cm[c] ?? {}).reduce((s, v) => s + v, 0) - tp; return { precision: +(tp / Math.max(1, tp + fp)).toFixed(2), recall: +(tp / Math.max(1, tp + fn)).toFixed(2) }; };
console.log(JSON.stringify({ n: items.length, accuracy: +(items.length - errs.length) / items.length, interface: pr('interface'), figure: pr('figure'), none: pr('none'), confusion: cm, errors: errs }, null, 1));

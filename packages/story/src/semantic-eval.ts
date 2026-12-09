/**
 * Held-out evaluation of semantic decisions (#50). Scores ANY understanding — FRAME's heuristics, an agent's
 * frame.understanding/1 documents, or a future local model — against gold purposes and editorial decisions, and checks
 * that narrative dependencies survive story selection. Gold labels live only in eval/semantics; nothing here feeds
 * production heuristics.
 */
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { understand, mergeUnderstanding, discoverOpportunities, type ExternalUnderstanding, type Understanding, type Purpose } from './understanding.ts';
import { storyDecision } from './creative.ts';

export type Act = 'visual' | 'graphic' | 'cta' | 'preserve' | 'none';
export interface HeldoutSentence { text: string; purpose: Purpose; act: Act; dependsOn?: number; concept?: string }
export interface HeldoutExample { id: string; category: string; product?: string; audience?: 'novice' | 'familiar' | 'expert'; sentences: HeldoutSentence[] }

type W = { w: string; s: number; e: number };
/** Words at 0.33 s each; 1.2 s between sentences so each sentence is its own segment. */
export function heldoutWords(ex: HeldoutExample): { words: W[]; spans: [number, number][] } {
  const words: W[] = [], spans: [number, number][] = [];
  let t = 0.3;
  for (const s of ex.sentences) {
    const t0 = t;
    for (const w of s.text.split(/\s+/)) { words.push({ w, s: Math.round(t * 1000) / 1000, e: Math.round((t + 0.28) * 1000) / 1000 }); t += 0.33; }
    spans.push([t0, t - 0.05]); t += 1.2;
  }
  return { words, spans };
}

/** A footage analysis with nothing visual measured (talking-head audio only): decisions rest on meaning alone. */
export function blankAnalysis(dur: number): FootageAnalysis {
  return { asset: { analyzedSeconds: dur, dur }, observed: { shots: [{ id: 's1', t0: 0, t1: dur }], motion: new Array(Math.ceil(dur * 2)).fill(2), text: [], quality: [] }, inferred: { sceneTypes: [], moments: [], quietRegions: [] } } as never;
}

/** The editorial decision the opportunities imply for the segment covering [t0, t1]. */
export function decisionAt(u: Understanding, t0: number, t1: number): Act {
  const ops = u.opportunities.filter((o) => o.at[0] < t1 && o.at[1] > t0);
  if (ops.some((o) => o.kind === 'preserve')) return 'preserve';
  if (ops.some((o) => o.kind === 'supporting-visual')) return 'visual';
  if (ops.some((o) => o.kind === 'cta' || o.kind === 'restructure')) return 'cta';
  if (ops.some((o) => o.kind === 'motion-graphic')) return 'graphic';
  return 'none';
}

/** What a correct model would author for an example: used to verify that correct semantics become correct decisions. */
export function oracleDocument(ex: HeldoutExample, u: Understanding, spans: [number, number][]): ExternalUnderstanding {
  const idAt = (i: number) => u.segments.find((g) => g.t0 < spans[i]![1] && g.t1 > spans[i]![0])?.id;
  return {
    schema: 'frame.understanding/1',
    ...(ex.product && { products: [ex.product] }),
    segments: ex.sentences.flatMap((s, i) => {
      const id = idAt(i);
      if (!id) return [];
      return [{ id, purpose: { label: s.purpose, confidence: 0.9, evidence: ['oracle'] }, meaning: {
        ...(s.act === 'preserve' && { restraint: 'a personal or atmospheric moment that carries itself' }),
        ...(s.concept && { concepts: [{ text: s.concept, importance: 0.85 }] }),
        ...(ex.audience && { audience: ex.audience }),
        ...(s.dependsOn !== undefined && idAt(s.dependsOn) && { dependsOn: [idAt(s.dependsOn)!] }),
        confidence: 0.9,
      } }];
    }),
  };
}

export interface SemanticScore {
  segments: number; purposeAccuracy: number; decisionAccuracy: number;
  /** Acted (visual/graphic/cta) where the gold says leave it (none/preserve). */
  falseActions: number;
  /** Did not act where the gold needs a visual, graphic or action card. */
  missedNeeds: number;
  /** Gold-preserved segments that were preserved. */
  restraintRecall: number;
  /** Chosen story structures that open on, or keep without its context, a line that depends on another. */
  dependencyViolations: number;
  byCategory: Record<string, { n: number; decisions: number }>;
  errors: { example: string; sentence: number; gold: string; got: string }[];
}

/** Score an understanding source over the held-out set. `docFor` supplies an agent document per example (optional). */
export function scoreSemantics(examples: HeldoutExample[], docFor?: (ex: HeldoutExample, base: Understanding, spans: [number, number][]) => ExternalUnderstanding | undefined): SemanticScore {
  let n = 0, purposeOk = 0, decisionOk = 0, falseActions = 0, missed = 0, keepN = 0, keepOk = 0, depViol = 0;
  const byCategory: SemanticScore['byCategory'] = {}, errors: SemanticScore['errors'] = [];
  for (const ex of examples) {
    const { words, spans } = heldoutWords(ex);
    const dur = spans.at(-1)![1] + 1;
    const a = blankAnalysis(dur);
    const base = understand(words, a, [], { ...(ex.product && { product: ex.product }) });
    const doc = docFor?.(ex, base, spans);
    const u = doc ? mergeUnderstanding(base, doc, (segs) => discoverOpportunities(segs, a, [], { products: base.products }).opportunities) : base;
    const cat = (byCategory[ex.category] ??= { n: 0, decisions: 0 });
    ex.sentences.forEach((s, i) => {
      const [t0, t1] = spans[i]!;
      const seg = u.segments.find((g) => g.t0 < t1 && g.t1 > t0);
      const got = decisionAt(u, t0, t1);
      n++; cat.n++;
      if (seg?.purpose.label === s.purpose) purposeOk++;
      if (got === s.act) { decisionOk++; cat.decisions++; } else errors.push({ example: ex.id, sentence: i, gold: `${s.purpose}/${s.act}`, got: `${seg?.purpose.label ?? '?'}/${got}` });
      const acts = (x: Act) => x === 'visual' || x === 'graphic' || x === 'cta';
      if (acts(got) && !acts(s.act)) falseActions++;
      if (acts(s.act) && !acts(got)) missed++;
      if (s.act === 'preserve') { keepN++; if (got === 'preserve') keepOk++; }
    });
    // Dependencies under a tight edit: the chosen structure must not open on, or keep without its context, a dependent line.
    if (ex.sentences.some((s) => s.dependsOn !== undefined)) {
      const segOf = (i: number) => u.segments.find((g) => g.t0 < spans[i]![1] && g.t1 > spans[i]![0]);
      const dependencies = ex.sentences.flatMap((s, i) => { const on = s.dependsOn !== undefined ? segOf(s.dependsOn) : undefined, at = segOf(i); return doc && on && at && at.meaning?.dependsOn?.includes(on.id) ? [{ at: [at.t0, at.t1] as [number, number], on: [on.t0, on.t1] as [number, number] }] : []; });
      const total = spans.reduce((x, [p, q]) => x + q - p, 0);
      const sd = storyDecision({ words, dur, genre: 'informative', constraints: { target: total * 0.6 }, ...(dependencies.length && { dependencies }) });
      if (sd) {
        const kept = ex.sentences.map((_, i) => sd.chosen.ranges.findIndex(([p, q]) => p < spans[i]![1] && q > spans[i]![0]));
        ex.sentences.forEach((s, i) => {
          if (s.dependsOn === undefined || kept[i]! < 0) return;
          const dep = kept[s.dependsOn]!;
          if (dep < 0 || dep > kept[i]!) depViol++;
        });
      }
    }
  }
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { segments: n, purposeAccuracy: r(purposeOk / n), decisionAccuracy: r(decisionOk / n), falseActions, missedNeeds: missed, restraintRecall: r(keepN ? keepOk / keepN : 1), dependencyViolations: depViol, byCategory, errors };
}

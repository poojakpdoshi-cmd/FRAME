/**
 * Evaluate Phase 19 fresh suite and untouched Phase 18 heldout suite.
 *
 * Strictly separates:
 *   1. Default (`node eval/semantics/run-fresh.ts`): oracle-to-decision compiler check ONLY
 *      (feeds gold semantic labels from `heldout.json` / `fresh.json` into `mergeUnderstanding` ->
 *      `discoverOpportunities` -> `storyDecision` to test deterministic compilation, NOT AI perception).
 *   2. Gold-free packets (`node eval/semantics/run-fresh.ts --packets <dir>`): writes transcript +
 *      blank footage packets with zero gold labels for an independent agent/model.
 *   3. Independent blind inference scoring (`node eval/semantics/run-fresh.ts --docs <dir>`):
 *      validates and scores external `frame.understanding/1` documents produced without gold labels.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { scoreSemantics, heldoutWords, blankAnalysis, type HeldoutExample } from '../../packages/story/src/semantic-eval.ts';
import { understand, semanticRequest, validateUnderstanding, type ExternalUnderstanding, type Purpose, type Understanding } from '../../packages/story/src/understanding.ts';

interface FreshSentence {
  text: string;
  purpose: string;
  act: 'visual' | 'graphic' | 'cta' | 'preserve' | 'none';
  dependsOn?: number;
  concept?: string;
  takeaway?: string;
  concepts?: { text: string; importance: number }[];
  audience?: 'novice' | 'familiar' | 'expert';
  tone?: string;
  emphasis?: string[];
  restraint?: string;
}

/** Deterministic oracle mapper for compiler testing ONLY — not blind semantic inference. */
function oracleFromGold(ex: HeldoutExample, base: Understanding, spans: [number, number][]): ExternalUnderstanding {
  const idAt = (i: number) => base.segments.find((g) => g.t0 < spans[i]![1] && g.t1 > spans[i]![0])?.id ?? `seg-${i}`;
  return {
    schema: 'frame.understanding/1',
    ...(ex.product && { products: [ex.product] }),
    segments: (ex.sentences as FreshSentence[]).map((s, i) => ({
      id: idAt(i),
      t0: spans[i]![0],
      t1: spans[i]![1],
      text: s.text,
      purpose: { label: s.purpose as Purpose, confidence: 0.9, evidence: ['oracle gold fixture (compiler verification only)'] },
      meaning: {
        ...(s.takeaway && { takeaway: s.takeaway }),
        ...(s.concepts ? { concepts: s.concepts } : s.concept ? { concepts: [{ text: s.concept, importance: 0.85 }] } : {}),
        ...(s.audience ?? ex.audience ? { audience: s.audience ?? ex.audience } : {}),
        ...(s.tone && { tone: s.tone }),
        ...(s.dependsOn !== undefined && { dependsOn: [idAt(s.dependsOn)] }),
        ...(s.emphasis && { emphasis: s.emphasis }),
        ...(s.restraint ? { restraint: s.restraint } : s.act === 'preserve' ? { restraint: 'personal or atmospheric moment that carries itself' } : {}),
        confidence: 0.9,
      },
    })),
  };
}

const heldoutDoc = JSON.parse(readFileSync(new URL('./heldout.json', import.meta.url), 'utf8')) as { examples: HeldoutExample[] };
const heldout = heldoutDoc.examples;
const fresh = JSON.parse(readFileSync(new URL('./fresh.json', import.meta.url), 'utf8')) as HeldoutExample[];

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const packets = arg('--packets');
const docs = arg('--docs');
const brief = (x: ReturnType<typeof scoreSemantics>) => ({
  ...x,
  byCategory: Object.fromEntries(Object.entries(x.byCategory).map(([k, v]) => [k, `${v.decisions}/${v.n}`])),
});

if (packets) {
  mkdirSync(packets, { recursive: true });
  for (const ex of fresh) {
    const { words, spans } = heldoutWords(ex);
    const u = understand(words, blankAnalysis(spans.at(-1)![1] + 1), [], { ...(ex.product && { product: ex.product }) });
    writeFileSync(
      path.join(packets, `${ex.id}.json`),
      JSON.stringify({
        ...semanticRequest(u, { id: ex.id }),
        ...(ex.audience && { audienceNote: `intended audience: ${ex.audience}` }),
      }, null, 2),
    );
  }
  console.log(`wrote ${fresh.length} gold-free fresh packets to ${packets}`);
} else if (docs) {
  const validationErrors: { id: string; error: string }[] = [];
  const s = scoreSemantics(fresh, (ex) => {
    const f = path.join(docs, `${ex.id}.json`);
    if (!existsSync(f)) return undefined;
    try {
      return validateUnderstanding(JSON.parse(readFileSync(f, 'utf8')));
    } catch (e) {
      validationErrors.push({ id: ex.id, error: (e as Error).message });
      return undefined;
    }
  });
  console.log(JSON.stringify({
    evidenceTier: 'independent-blind-semantic-inference',
    note: 'Scored from external agent frame.understanding/1 documents authored strictly from gold-free packets.',
    freshAgentInference: brief(s),
    freshHeuristicBaseline: brief(scoreSemantics(fresh)),
    ...(validationErrors.length && { validationErrors }),
  }, null, 2));
} else {
  const scoreSet = (examples: HeldoutExample[]) => ({
    heuristicBaseline: brief(scoreSemantics(examples)),
    oracleCompilerCheck: brief(scoreSemantics(examples, (ex, base, spans) => oracleFromGold(ex, base, spans))),
  });
  console.log(JSON.stringify({
    evidenceTier: 'oracle-meaning-to-decision-compiler-check',
    note: 'oracleCompilerCheck maps gold labels into frame.understanding/1 to verify deterministic compiler & restraint rules only; NOT independent semantic understanding accuracy.',
    heldout: scoreSet(heldout),
    fresh: scoreSet(fresh),
  }, null, 2));
}

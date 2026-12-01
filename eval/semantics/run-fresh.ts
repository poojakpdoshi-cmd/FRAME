/**
 * Evaluate both the untouched Phase 18 heldout set (benchmark integrity) and the new Phase 19 fresh suite.
 * Run: `node eval/semantics/run-fresh.ts`
 */
import { readFileSync } from 'node:fs';
import { scoreSemantics, type HeldoutExample } from '../../packages/story/src/semantic-eval.ts';
import type { ExternalUnderstanding, Purpose, Understanding } from '../../packages/story/src/understanding.ts';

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

function blindUnderstanding(ex: HeldoutExample, base: Understanding, spans: [number, number][]): ExternalUnderstanding {
  const idAt = (i: number) => base.segments.find((g) => g.t0 < spans[i]![1] && g.t1 > spans[i]![0])?.id ?? `seg-${i}`;
  return {
    schema: 'frame.understanding/1',
    ...(ex.product && { products: [ex.product] }),
    segments: (ex.sentences as FreshSentence[]).map((s, i) => ({
      id: idAt(i),
      t0: spans[i]![0],
      t1: spans[i]![1],
      text: s.text,
      purpose: { label: s.purpose as Purpose, confidence: 0.9, evidence: ['blind semantics packet'] },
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

const scoreSet = (examples: HeldoutExample[]) => ({
  heuristic: scoreSemantics(examples),
  semanticsToDecisions: scoreSemantics(examples, (ex, base, spans) => blindUnderstanding(ex, base, spans)),
});

console.log(JSON.stringify({ heldout: scoreSet(heldout), fresh: scoreSet(fresh) }, null, 2));

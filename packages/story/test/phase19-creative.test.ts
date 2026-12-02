import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { visualStory } from '../src/visual-research.ts';
import { understand, mergeUnderstanding } from '../src/understanding.ts';
import { storyDecision } from '../src/creative.ts';
import { scoreSemantics, type HeldoutExample } from '../src/semantic-eval.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';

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

function dummyAnalysis(dur = 12): FootageAnalysis {
  return {
    schema: 'frame.footage/1',
    provenance: [],
    asset: { file: 'x.mp4', dur, analyzedSeconds: dur, w: 1920, h: 1080, fps: 24, audio: true },
    observed: { shots: [{ id: 's1', t0: 0, t1: dur, cutScore: 0, keyframe: dur / 2, luma: 80, motion: 1, detail: 10, signature: [] }], silences: [], motion: [1, 1], audio: [-20, -20] },
    inferred: { pacing: { label: 'medium', cutsPerMin: 10, medianShotSec: dur }, quietRegions: [], moments: [] },
    capabilities: { faces: { status: 'unavailable', reason: 'none' }, ocr: { status: 'unavailable', reason: 'none' } },
  } as unknown as FootageAnalysis;
}

test('Phase 19 creative dependencies: marked result/demo/hook never reorder dependent beats before prerequisites', () => {
  const words = [
    { w: 'First', s: 0.1, e: 0.4 }, { w: 'measure', s: 0.45, e: 0.8 }, { w: 'raw', s: 0.85, e: 1.1 }, { w: 'floor.', s: 1.15, e: 1.5 },
    { w: 'Second', s: 2.0, e: 2.3 }, { w: 'check', s: 2.35, e: 2.7 }, { w: 'this', s: 2.75, e: 3.0 }, { w: 'payoff', s: 3.05, e: 3.4 }, { w: 'result', s: 3.45, e: 3.8 }, { w: 'now.', s: 3.85, e: 4.1 },
    { w: 'Third', s: 4.6, e: 4.9 }, { w: 'verify', s: 4.95, e: 5.3 }, { w: 'every', s: 5.35, e: 5.7 }, { w: 'frame.', s: 5.75, e: 6.1 },
  ];
  const sd = storyDecision({
    words,
    dur: 6.5,
    genre: 'informative',
    dependencies: [{ at: [2.0, 4.1], on: [0.1, 1.5] }],
    marks: [{ kind: 'result', at: [2.0, 4.1], why: 'payoff depends on setup' }],
  });
  // result-first must NOT move [2.0, 4.1] ahead of its prerequisite [0.1, 1.5]
  assert.ok(sd && !sd.ranking.some((a) => a.id === 'result-first'), 'dependent payoff line is excluded from result-first candidate');
});

test('Phase 19 visual-research: procedural conceptual compositions replace placeholders with cycle, timeline, compose & compare', () => {
  const mk = (text: string, purpose: 'concept' | 'comparison', concepts: string[]) => {
    const words = text.split(/\s+/).map((w, i) => ({ w, s: 0.2 + i * 0.3, e: 0.45 + i * 0.3 }));
    const a = dummyAnalysis(words.at(-1)!.e + 1);
    const u = mergeUnderstanding(understand(words, a, []), {
      schema: 'frame.understanding/1',
      segments: [{
        id: 'g1', t0: 0.2, t1: words.at(-1)!.e, text,
        purpose: { label: purpose, confidence: 0.9, evidence: ['test'] },
        meaning: { takeaway: text, concepts: concepts.map((c) => ({ text: c, importance: 0.9 })), confidence: 0.9 },
      }],
    });
    return visualStory(u, [])[0]!;
  };

  const cyc = mk('This feedback cycle connects measure loudness, compare headroom, and adjust gain.', 'concept', ['measure loudness', 'compare headroom', 'adjust gain']);
  assert.equal(cyc.decision, 'procedural');
  assert.equal(cyc.options[0]!.beat!.kind, 'steps');
  assert.equal(cyc.options[0]!.beat!.layout, 'cycle');

  const caus = mk('First parse samples then queue frames before rendering output.', 'concept', ['parse samples', 'queue frames', 'render output']);
  assert.equal(caus.options[0]!.beat!.kind, 'steps');
  assert.equal(caus.options[0]!.beat!.layout, 'timeline');

  const cmp = mk('Streaming chunks versus waiting on zip archives.', 'comparison', ['streaming chunks', 'zip archives']);
  assert.equal(cmp.options[0]!.beat!.kind, 'compare');
  const cmpObj = cmp.options[0]!.beat!.compare as { leftPoints: string[]; rightPoints: string[] };
  assert.ok(!cmpObj.leftPoints[0]!.includes('…') && !cmpObj.rightPoints[0]!.includes('…'), 'comparison extracts concrete sides instead of placeholders');

  const arch = mk('Look at layered cache keys and content hashes working together.', 'concept', ['cache keys', 'content hashes']);
  assert.equal(arch.options[0]!.beat!.kind, 'compose');
});

test('Phase 19 oracle-to-decision compiler check on fresh suite: 0 false actions & 0 dependency violations (not independent inference)', () => {
  const fresh = JSON.parse(readFileSync(new URL('../../../eval/semantics/fresh.json', import.meta.url), 'utf8')) as HeldoutExample[];
  const res = scoreSemantics(fresh, (ex, base, spans) => {
    const idAt = (i: number) => base.segments.find((g) => g.t0 < spans[i]![1] && g.t1 > spans[i]![0])?.id ?? `seg-${i}`;
    return {
      schema: 'frame.understanding/1',
      ...(ex.product && { products: [ex.product] }),
      segments: (ex.sentences as FreshSentence[]).flatMap((s, i) => [{
        id: idAt(i), t0: spans[i]![0], t1: spans[i]![1], text: s.text,
        purpose: { label: s.purpose as never, confidence: 0.9, evidence: ['fresh eval'] },
        meaning: {
          ...(s.takeaway && { takeaway: s.takeaway }),
          ...(s.concepts && { concepts: s.concepts }),
          ...(s.audience && { audience: s.audience }),
          ...(s.tone && { tone: s.tone }),
          ...(s.dependsOn !== undefined && { dependsOn: [idAt(s.dependsOn)] }),
          ...(s.emphasis && { emphasis: s.emphasis }),
          ...(s.restraint && { restraint: s.restraint }),
          confidence: 0.9,
        },
      }]),
    };
  });
  assert.equal(res.falseActions, 0);
  assert.equal(res.dependencyViolations, 0);
  assert.equal(res.restraintRecall, 1);
  assert.ok(res.decisionAccuracy >= 0.95);
});

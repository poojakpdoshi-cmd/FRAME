import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidates, storyDecision, understand, SELECT_ONLY } from '../src/creative.ts';
import { mapToTimeline } from '../src/plan.ts';
import { reviewGate } from '../../engine/src/production.ts';

const t = (s: string, t0: number) => s.split(' ').map((w, i) => ({ w, s: t0 + i * 0.35, e: t0 + i * 0.35 + 0.3 }));
const words = [...t('So today I want to talk about saving money.', 0), ...t('The thing is most people um budget wrong.', 3.5), ...t('The thing is most people budget the wrong way.', 7), ...t('Why do 80% of budgets fail in the first month?', 11), ...t('For example you set a limit and then ignore it.', 15), ...t('That is why you need automatic transfers.', 19), ...t('Follow for more tips.', 22)];

test('understanding: retakes keep the last take, fillers are cut, roles and hooks have evidence', () => {
  const u = understand(words);
  assert.deepEqual(u.retakes, [1], 'the first "The thing is most people…" is a restarted line');
  assert.equal(u.fillers.length, 1);
  assert.deepEqual(u.beats.map((b) => b.role), ['point', 'point', 'point', 'point', 'example', 'payoff', 'cta']);
  const hook = [...u.beats].sort((a, b) => b.hook - a.hook)[0]!;
  assert.match(hook.text, /^Why do 80%/); assert.ok(hook.evidence.includes('question') && hook.evidence.includes('figure'));
});

test('bounded candidates: hook-first for talk genres, source order for cinematic or when asked', () => {
  const d = storyDecision({ words, dur: 25, genre: 'informative', constraints: { target: 20 } })!;
  assert.equal(d.chosen.id, 'hook-first');
  // Bounded: three automatic structures plus at most three opening alternatives, which are never auto-chosen.
  assert.ok(d.ranking.length <= 6 && d.chosen.seconds <= 20.5);
  assert.ok(d.chosen.ranges[0]![0] >= 10.8, 'opens on the hook');
  assert.ok(!d.chosen.ranges.some(([a, b]) => a < 5 && b > 4), 'the abandoned take is gone');
  assert.ok(d.ranking[0]!.total >= d.ranking[1]!.total && Array.isArray(d.unresolved));
  for (const c of [{ genre: 'cinematic', constraints: { target: 20 } }, { genre: 'informative', constraints: { target: 20, order: 'source' as const } }]) {
    assert.ok(candidates({ words, dur: 25, ...c }).every((x) => x.id !== 'hook-first'), c.genre);
  }
  const keep = storyDecision({ words, dur: 25, genre: 'informative', constraints: { target: 8, keep: [[22, 23]] } })!;
  assert.ok(keep.chosen.ranges.some(([a, b]) => a <= 22.2 && b >= 22.5), 'must-keep range survives a tight target');
  assert.equal(storyDecision({ words: [], dur: 5, genre: 'informative' }), undefined);
});

test('transcript review gate: clean-English results do not transfer to other languages or low confidence', () => {
  assert.equal(reviewGate({ engine: 'sherpa-onnx', model: 'parakeet-tdt', language: 'en' }), undefined);
  assert.match(reviewGate({ engine: 'sherpa-onnx', model: 'parakeet-tdt', language: 'hi' }) ?? '', /language hi/);
  assert.match(reviewGate({ engine: 'sherpa-onnx', model: 'whisper-turbo', language: 'hi' }) ?? '', /whisper/);
  assert.match(reviewGate({ engine: 'sherpa-onnx', model: 'parakeet', language: 'en', words: Array.from({ length: 30 }, (_, i) => ({ p: i < 8 ? 0.3 : 0.9 })) }) ?? '', /below 0.5/);
  assert.equal(reviewGate({ engine: 'provided' }), undefined, 'imported subtitles are the user’s');
});

test('opening alternatives (#52): result-first, demo-first and cold-open are offered, applied only when selected', () => {
  const auto = storyDecision({ words, dur: 25, genre: 'informative', constraints: { target: 22 } })!;
  assert.ok(!SELECT_ONLY.includes(auto.chosen.id), 'never chosen automatically');
  assert.ok(auto.unresolved.some((x) => /opening alternatives available/.test(x) && /cold-open/.test(x)), auto.unresolved.join(' | '));
  // The only payoff line ("That is why…") refers back, so the wording heuristic will not open on it…
  assert.ok(!candidates({ words, dur: 25, genre: 'informative', constraints: { target: 22 } }).some((c) => c.id === 'result-first'));
  // …but a director's semantic decision that it is the result does: it opens, and the CTA still closes.
  const rf = storyDecision({ words, dur: 25, genre: 'informative', constraints: { target: 22, structure: 'result-first' }, marks: [{ kind: 'result', at: [19, 21.5] }] })!;
  assert.equal(rf.chosen.id, 'result-first');
  assert.ok(rf.chosen.ranges[0]![0] >= 18.8 && rf.chosen.ranges[0]![0] < 19.2, `opens on the result: ${JSON.stringify(rf.chosen.ranges[0])}`);
  assert.ok(rf.chosen.ranges.at(-1)![0] >= 21.8, 'CTA last');
  // Cold open: a short teaser of the strongest later line, then from the top, the line playing again in place.
  const co = storyDecision({ words, dur: 25, genre: 'informative', constraints: { target: 24, structure: 'cold-open' } })!;
  assert.equal(co.chosen.id, 'cold-open');
  const [ts, te] = co.chosen.ranges[0]!;
  assert.ok(ts >= 10.8 && te - ts <= 3.5 + 0.31 && te - ts >= 1.2, `teaser of the hook: ${ts}–${te}`);
  assert.ok(co.chosen.ranges[1]![0] < 1, 'then from the top');
  assert.ok(co.chosen.ranges.slice(1).some(([a, b]) => a <= ts + 0.01 && b >= te - 0.01), 'the moment plays again in place');
  // Graphics/decisions for that moment map to its in-context occurrence, not the teaser.
  assert.ok(mapToTimeline(co.chosen.ranges, ts + 0.5)! > te - ts + 1, 'mapped after the teaser');
  // Demo-first needs a semantic decision: unavailable without a mark (reported), applied with one.
  const noDemo = storyDecision({ words, dur: 25, genre: 'informative', constraints: { target: 22, structure: 'demo-first' } })!;
  assert.notEqual(noDemo.chosen.id, 'demo-first');
  assert.ok(noDemo.unresolved.some((x) => /no span is marked as a demonstration/.test(x)));
  const demo = storyDecision({ words, dur: 25, genre: 'informative', constraints: { target: 22, structure: 'demo-first' }, marks: [{ kind: 'demo', at: [15, 18], why: 'director: the walkthrough' }] })!;
  assert.equal(demo.chosen.id, 'demo-first');
  assert.ok(demo.chosen.ranges[0]![0] >= 14.8 && demo.chosen.ranges[0]![0] < 15.2);
  // A director's result mark overrides the wording heuristic.
  const marked = candidates({ words, dur: 25, genre: 'informative', constraints: { target: 22 }, marks: [{ kind: 'result', at: [11, 14] }] }).find((c) => c.id === 'result-first')!;
  assert.ok(marked.ranges[0]![0] >= 10.8 && marked.ranges[0]![0] < 11.2 && /marked as the result/.test(marked.notes[0]!));
  // Source order is honoured: no reordered openings at all.
  assert.ok(candidates({ words, dur: 25, genre: 'informative', constraints: { order: 'source' } }).every((c) => !SELECT_ONLY.includes(c.id)));
});

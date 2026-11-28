import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidates, storyDecision, understand } from '../src/creative.ts';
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
  assert.ok(d.ranking.length <= 3 && d.chosen.seconds <= 20.5);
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

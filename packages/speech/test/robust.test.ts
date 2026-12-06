import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentCheck, loopCount, mergeChunkWords, phraseChunks, transcriptScore } from '../src/robust.ts';

const map = (spans: [number, number][], dur = 30) => ({ dur, spans: spans.map(([s, e]) => ({ s, e })), floorDb: -50, thresholdDb: -38, leadTrim: spans[0]?.[0] ?? 0, tailTrim: 0 });
const say = (from: number, to: number, step = 0.4) => { const out = []; for (let t = from; t + 0.3 <= to; t += step) out.push({ w: `w${out.length}`, s: +t.toFixed(2), e: +(t + 0.3).toFixed(2) }); return out; };

test('a skipped sentence shows: a word stretched over speech does not count as covering it', () => {
  // Whisper's real failure on a Gujarati clip: one word starts at 14.2 and is stretched to 16.0 over a sentence it skipped.
  const words = [...say(0, 14), { w: 'selection', s: 14.2, e: 19.5 }, ...say(19.6, 25)];
  const c = contentCheck(words, map([[0, 25]]), 'en');
  assert.ok(c.coverage < 0.85, `coverage ${c.coverage}`);
  assert.equal(c.verdict, 'review');
  assert.match(c.note, /byPhrase/);
});

test('non-English is never "ok": content must be read and facts confirmed', () => {
  const c = contentCheck(say(0, 10), map([[0, 10]]), 'gu');
  assert.equal(c.verdict, 'review');
  assert.match(c.note, /confirm numbers, names, sizes/);
  assert.match(c.note, /tryLangs/);
  assert.equal(contentCheck(say(0, 10), map([[0, 10]]), 'en').verdict, 'ok');
});

test('degenerate output (one looping giant word) scores zero, however "covered"', () => {
  const c = contentCheck([{ w: 'ల్ల్ల్ల్ల్ల్ల్ల్ల్ల్ల్ల్ల్ల్ల', s: 0, e: 28 }], map([[0, 28]]), 'gu');
  assert.equal(c.degenerate, true);
  assert.equal(transcriptScore(c), 0);
});

test('word loops are counted and lower the score', () => {
  assert.equal(loopCount('rate ma leit ma leit ma leit ma leit end'.split(' ')), 1);
  assert.equal(loopCount('a b c d e f'.split(' ')), 0);
  const plain = contentCheck(say(0, 10), map([[0, 10]]), 'en');
  const looped = contentCheck(say(0, 10).map((w, i) => ({ ...w, w: i > 5 && i < 12 ? 'ma' : `w${i}` })), map([[0, 10]]), 'en');
  assert.ok(looped.loops >= 1);
  assert.ok(transcriptScore(looped) < transcriptScore(plain));
});

test('a denser, complete reading beats a sparse one of the same audio', () => {
  const sparse = contentCheck(say(0, 20, 0.9), map([[0, 20]]), 'gu');
  const dense = contentCheck(say(0, 20, 0.35), map([[0, 20]]), 'hi');
  assert.ok(transcriptScore(dense) > transcriptScore(sparse));
});

test('phrase chunks split at pauses, stay short, and merge back on the clip clock without duplicates', () => {
  const spans = [[0.5, 4], [4.5, 9], [9.4, 13], [16, 20]].map(([s, e]) => ({ s: s!, e: e! }));
  const chunks = phraseChunks(spans, 22, { maxLen: 10 });
  assert.ok(chunks.every((c) => c.e - c.s <= 10.6));
  assert.equal(chunks[0]!.core[0], 0);
  assert.equal(chunks.at(-1)!.core[1], 22);
  for (let i = 1; i < chunks.length; i++) assert.equal(chunks[i]!.core[0], chunks[i - 1]!.core[1]);
  // Each chunk's engine output is relative to the chunk start; words in the padding belong to the neighbour and are dropped.
  const per = chunks.map((c) => [{ w: 'a', s: 0.05, e: 0.3 }, { w: 'b', s: 1, e: 1.3 }, { w: 'pad', s: c.e - c.s - 0.05, e: c.e - c.s }]);
  const merged = mergeChunkWords(chunks, per);
  for (let i = 1; i < merged.length; i++) assert.ok(merged[i]!.s > merged[i - 1]!.s);
  assert.ok(merged.every((w) => w.s >= 0 && w.s < 22));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spreadTiming, wholeFrameBlur, speechWithin } from '../src/perceptual-qa.ts';
import { spreadWords } from '../../speech/src/transcript.ts';
import { score } from '../../../bench/self-check/cases.ts';

// Word times shaped like a word-timestamp recogniser's (uneven lengths, some words touching, some pauses).
const MEASURED = [
  ['Hey', 0.32, 0.5], ['guys,', 0.5, 0.86], ['today', 0.98, 1.3], ['I', 1.3, 1.36], ['want', 1.36, 1.6], ['to', 1.6, 1.68],
  ['show', 1.68, 2.02], ['you', 2.02, 2.14], ['something', 2.2, 2.7], ['that', 2.7, 2.86], ['changed', 2.86, 3.34], ['how', 3.34, 3.5],
  ['I', 3.5, 3.56], ['edit.', 3.56, 4.1],
].map(([w, s, e]) => ({ w: w as string, s: s as number, e: e as number }));

test('spread word timing is recognised from the words themselves; measured timing is not', () => {
  const spread = spreadWords('Hey guys, today I want to show you something that changed how I edit.', 0.3, 4.1);
  const a = spreadTiming(spread);
  assert.equal(a.share, 1);
  assert.equal(a.spans.length, 1);
  assert.equal(spreadTiming(MEASURED).share, 0);
  // A uniform split (another tool's way of spreading) is caught too.
  const even = Array.from({ length: 10 }, (_, i) => ({ w: ['a', 'word', 'of', 'varied', 'length', 'here', 'is', 'it', 'so', 'yes'][i]!, s: i * 0.3, e: i * 0.3 + 0.28 }));
  assert.equal(spreadTiming(even).share, 1);
  // Too few words to judge.
  assert.equal(spreadTiming(spread.slice(0, 5)).share, 0);
});

test('a whole-frame blur is found where it softens the picture; a masked blur and a faint pull are not', () => {
  assert.deepEqual(wholeFrameBlur({ fx: [{ type: 'focus', at: 2, d: 0.45, amt: 1, tag: 'direct' }] }, 10), [{ from: 2, to: 2.3, kind: 'focus', tag: 'direct' }]);
  assert.deepEqual(wholeFrameBlur({ fx: [{ type: 'focus', at: 2, d: 0.45, amt: 0.2 }] }, 10), [], 'sigma 2.8 at its strongest does not soften a face');
  assert.deepEqual(wholeFrameBlur({ fx: [{ type: 'blur', mode: 'gaussian', sigma: 8 }] }, 6), [{ from: 0, to: 6, kind: 'blur' }]);
  assert.deepEqual(wholeFrameBlur({ fx: [{ type: 'mask', shape: 'rect', x: 0.5, y: 0.5, w: 0.2, h: 0.2, feather: 0, invert: false }, { type: 'blur', mode: 'gaussian', sigma: 8 }] }, 6), []);
  assert.deepEqual(wholeFrameBlur({ fx: [{ type: 'rgb', at: 1, d: 0.3, amt: 1 }] }, 6), []);
  assert.equal(Math.round(speechWithin(MEASURED, 1, 2) * 100) / 100, 1, '1–2 s is all words');
  assert.equal(Math.round(speechWithin(MEASURED, 0.86, 0.98) * 100) / 100, 0, 'the pause after "guys," is silent');
});

test('the self-check catches every fault in the evaluation corpus and passes every good edit in it', async () => {
  const s = await score();
  const failed = s.results.filter((r) => !r.pass).map((r) => `${r.id}: expected ${r.expect ?? 'ready'}, got ${r.verdict} [${r.defects.join(', ')}]${r.error ? ` ${r.error}` : ''}`);
  assert.deepEqual(failed, []);
  assert.ok(s.faults >= 5 && s.clean >= 6);
});

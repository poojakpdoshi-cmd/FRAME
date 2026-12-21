import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retainedRanges, TIGHT_PAUSE } from '../src/plan.ts';
import type { Envelope } from '../../core/src/index.ts';

const W = (w: string, s: number, e: number) => ({ w, s, e });
function env(dur: number, spans: [number, number, number][], base = -65): Envelope {
  const n = Math.round(dur / 0.01);
  const db = Array.from({ length: n }, () => base);
  for (const [a, b, v] of spans) for (let k = Math.round(a / 0.01); k < Math.round(b / 0.01) && k < n; k++) db[k] = v;
  return { hop: 0.01, db };
}
const inputs = (words: ReturnType<typeof W>[], dur: number, e?: Envelope) => ({ words, dur, env: e, analysis: { asset: { audio: true }, observed: { silences: [] } } }) as never;

test('a produced reel keeps no pause longer than a breath inside kept speech', () => {
  // Pauses of 0.5 s sit under the Director's 0.6 s threshold: they used to stay whole, padding and all.
  const words = [W('one', 0.2, 0.6), W('two', 1.1, 1.5), W('three', 2.0, 2.4)];
  const e = env(3, [[0.2, 0.6, -12], [1.1, 1.5, -12], [2.0, 2.4, -12]]);
  const { ranges } = retainedRanges(inputs(words, 3, e), 0.15, 0.6);
  assert.ok(ranges.length >= 3, JSON.stringify(ranges));
  // Silence left between words: total kept minus spoken time stays small.
  const total = ranges.reduce((s, [a, b]) => s + b - a, 0);
  assert.ok(total < 1.2 + 3 * 2 * 0.16, `kept ${total}`);
  assert.ok(TIGHT_PAUSE <= 0.3);
});

test('without audio the word gaps still get tightened', () => {
  const words = [W('one', 0.2, 0.6), W('two', 1.1, 1.5)];
  const { ranges, basis } = retainedRanges(inputs(words, 2), 0.15, 0.6);
  assert.equal(ranges.length, 2, JSON.stringify(ranges));
  assert.match(basis, /word gaps/);
});

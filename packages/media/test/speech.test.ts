import test from 'node:test';
import assert from 'node:assert/strict';
import { speechFromSamples, alignAudit } from '../src/speech.ts';

function tone(rate: number, parts: [number, number][], total: number): Float32Array {
  const x = new Float32Array(Math.round(total * rate));
  for (let i = 0; i < x.length; i++) x[i] = (Math.random() - 0.5) * 0.002; // room tone
  for (const [a, b] of parts) for (let i = Math.round(a * rate); i < Math.round(b * rate); i++) x[i] = (x[i] ?? 0) + 0.3 * Math.sin(2 * Math.PI * 220 * (i / rate));
  return x;
}

test('speech map: finds the voice above the noise floor and merges short gaps', () => {
  const m = speechFromSamples(tone(8000, [[1.6, 3.1], [3.3, 7.3]], 8.5), 8000);
  assert.deepEqual(m.spans.map((g) => [Math.round(g.s * 10) / 10, Math.round(g.e * 10) / 10]), [[1.6, 7.3]]);
  assert.ok(Math.abs(m.leadTrim - 1.6) < 0.1);
  assert.ok(m.tailTrim > 1);
});

test('align audit: interpolated words that start on dead air are flagged; matching words pass', () => {
  const m = speechFromSamples(tone(8000, [[1.6, 7.3]], 8.5), 8000);
  const even = Array.from({ length: 20 }, (_, i) => ({ w: `w${i}`, s: i * 0.3, e: i * 0.3 + 0.25 })); // 0..5.7 s spread from the clip start
  const bad = alignAudit(even, m);
  assert.equal(bad.verdict, 'words-before-voice');
  assert.ok(bad.medianOffset < 0);
  const good = alignAudit(Array.from({ length: 20 }, (_, i) => ({ w: `w${i}`, s: 1.7 + i * 0.28, e: 1.9 + i * 0.28 })), m);
  assert.equal(good.verdict, 'ok');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleTimes, type TrackPoint } from '../src/settle.ts';

// 15 samples a second over 3 s; x in frame widths.
const track = (from: number, xAt: (t: number) => number): TrackPoint[] =>
  Array.from({ length: 45 }, (_, k) => { const t = from + k / 15; return { t, x: xAt(t), y: 0 }; });
// Talking sway as measured on real takes: about 0.04 frame widths a second at most.
const sway = (t: number) => 0.01 * Math.sin(t * 4);

test('a take that starts steady has no head edge; talking sway is not a camera move', () => {
  const e = settleTimes(track(0, sway), track(7, sway), 10);
  assert.deepEqual([e.head, e.headMove, e.tail, e.tailMove], [0, 0, 10, 0]);
});

test('the recording starting: the frame swings into place, then the speaker talks', () => {
  // 0.2 frame widths of movement over the first 0.8 s (the arm reaching back, the phone settling), then sway.
  const e = settleTimes(track(0, (t) => (t < 0.8 ? 0.2 * (1 - t / 0.8) : 0) + sway(t)), track(7, sway), 10);
  assert.ok(e.head >= 0.7 && e.head <= 0.95, `head ${e.head}`);
  assert.ok(e.headMove > 0.15, `move ${e.headMove}`);
});

test('a take that is still for a moment and then swings is steady only after the swing', () => {
  const x = (t: number) => (t < 0.4 ? 0.13 : t < 1.2 ? 0.13 * (1 - (t - 0.4) / 0.8) : 0) + sway(t) * 0.3;
  const e = settleTimes(track(0, x), track(7, sway), 10);
  assert.ok(e.head >= 1.1 && e.head <= 1.35, `head ${e.head}`);
});

test('a late move is the speaker, not the recording starting', () => {
  const x = (t: number) => (t > 2 && t < 2.6 ? 0.1 * (t - 2) / 0.6 : t >= 2.6 ? 0.1 : 0);
  assert.equal(settleTimes(track(0, x), track(7, sway), 10).head, 0);
});

test('reaching for the camera at the end: steady until the move begins', () => {
  const x = (t: number) => (t > 9.2 ? 0.25 * (t - 9.2) / 0.8 : 0) + sway(t);
  const e = settleTimes(track(0, sway), track(7, x), 10);
  assert.ok(e.tail >= 9.05 && e.tail <= 9.3, `tail ${e.tail}`);
  assert.ok(e.tailMove > 0.15);
});

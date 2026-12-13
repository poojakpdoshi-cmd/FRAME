import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headOnPlain } from '../src/subject.ts';

/** A grey frame: a light wall, a dark head (an ellipse) on a wider body below it. */
function frame(gw: number, gh: number, o: { cx: number; top: number; hw: number; hh: number; noise?: boolean }): Uint8Array {
  const px = new Uint8Array(gw * gh).fill(225);
  if (o.noise) for (let i = 0; i < px.length; i++) px[i] = (i * 7919) % 256;
  const cy = o.top + o.hh / 2;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const inHead = ((x - o.cx) / (o.hw / 2)) ** 2 + ((y - cy) / (o.hh / 2)) ** 2 <= 1;
    const inBody = y > o.top + o.hh * 0.9 && Math.abs(x - o.cx) < o.hw * 1.6;
    if (inHead || inBody) px[y * gw + x] = 60;
  }
  return px;
}

test('the head on a plain wall: its top, width-based height and centre', () => {
  const gw = 90, gh = 160;
  const b = headOnPlain(frame(gw, gh, { cx: 45, top: 50, hw: 22, hh: 28 }), gw, gh)!;
  assert.ok(b, 'found');
  assert.ok(Math.abs(b.x - 0.5) < 0.03, `centred (${b.x})`);
  // Height is 1.3x the head's width: 22 * 1.3 = 28.6 of 160.
  assert.ok(Math.abs(b.h - 28.6 / gh) < 0.03, `height ${b.h}`);
  assert.ok(Math.abs(b.y - (50 + 14.3) / gh) < 0.03, `centre ${b.y}`);
});

test('a busy wall gives no head (no guess)', () => {
  const gw = 90, gh = 160;
  assert.equal(headOnPlain(frame(gw, gh, { cx: 45, top: 50, hw: 22, hh: 28, noise: true }), gw, gh), undefined);
});

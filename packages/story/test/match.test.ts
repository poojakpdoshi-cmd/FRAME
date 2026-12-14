import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchFraming, focusFor } from '../src/match.ts';

test('a take with a smaller, lower head is enlarged and centred so the head lands like the reference take', () => {
  const heads = { v1: { x: 0.5, y: 0.45, h: 0.3 }, v2: { x: 0.56, y: 0.52, h: 0.25 } };
  const clips = [{ id: 'c1', src: 'v1', base: 1 }, { id: 'c2', src: 'v2', base: 1 }, { id: 'c3', src: 'v2', base: 1 }];
  const { ops } = matchFraming(clips, heads);
  assert.equal(ops.length, 2, 'both clips of the second take, none of the reference');
  const op = ops[0] as { clip: string; base: number; focus: { x: number; y: number } };
  assert.equal(op.clip, 'c2');
  assert.equal(op.base, 1.2);
  // Zoom about the focus maps p to B·p − f·(B − 1): the head comes out where the reference's is.
  const at = (p: number, f: number) => op.base * p - f * (op.base - 1);
  assert.ok(Math.abs(at(0.56, op.focus.x) - 0.5) < 0.002 && Math.abs(at(0.52, op.focus.y) - 0.45) < 0.002);
});

test('enlargement is capped, never shrinks, and takes already matched are left alone', () => {
  const heads = { v1: { x: 0.5, y: 0.45, h: 0.4 }, v2: { x: 0.5, y: 0.45, h: 0.2 }, v3: { x: 0.505, y: 0.452, h: 0.395 } };
  const clips = [{ id: 'a', src: 'v1', base: 1 }, { id: 'b', src: 'v2', base: 1 }, { id: 'c', src: 'v3', base: 1 }];
  const { ops } = matchFraming(clips, heads, { maxScale: 1.25 });
  assert.deepEqual(ops.map((o) => [o.clip, o.base]), [['b', 1.25]]);
  assert.equal(focusFor(0.5, 0.5, 1), 0.5);
  assert.equal(focusFor(0.9, 0.1, 1.1), 1, 'clamped inside the picture');
});

test('one take, or no heads, gives nothing to match', () => {
  assert.deepEqual(matchFraming([{ id: 'a', src: 'v1', base: 1 }], { v1: { x: 0.5, y: 0.4, h: 0.3 } }).ops, []);
  assert.match(matchFraming([{ id: 'a', src: 'v1', base: 1 }], {}).notes[0]!, /no head/);
});

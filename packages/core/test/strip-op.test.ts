import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, applyOps, type OpContext, type Timeline, type Word } from '../src/index.ts';

const W = (w: string, s: number, e: number): Word => ({ w, s, e });
// Two takes with silence on both sides of the cut, so a transition has handle footage.
const ctx: OpContext = {
  transcripts: { v1: [W('one', 0.2, 1.5)], v2: [W('two', 0.6, 1.8)] },
  assets: { v1: { dur: 3, kind: 'video' }, v2: { dur: 3, kind: 'video' } },
};
function tl2(): Timeline {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 1.7), newClip(tl, 'v2', 0.4, 2));
  return tl;
}

test('strip removes only what was made under its tag, and gives transition handles back', () => {
  const before = tl2();
  const own = ['fx kf clip=c1 keys="0:s=1.1"', 'sfx pop 0.5', 'transition fade 0.3 clip=c2'];
  const tagged = [{ op: 'fx', kind: 'kf', clip: 'c1', keys: '0:s=1.2;0.5:s=1,e=out', tag: 'direct' }, { op: 'fx', kind: 'mblur', clip: 'c1', frames: 3, tag: 'direct' }, { op: 'sfx', kind: 'whoosh', at: 1, tag: 'direct' }];
  const { tl } = applyOps(before, [...own, ...tagged], ctx);
  assert.equal(tl.clips[0]!.fx!.length, 3);
  assert.equal(tl.sfx.length, 2);
  const s = applyOps(tl, ['strip direct'], ctx);
  assert.equal(s.notes[0], 'strip direct: 2 effects, 1 sfx, 0 transitions');
  assert.deepEqual(s.tl.clips[0]!.fx, [{ type: 'kf', keys: [{ t: 0, s: 1.1 }] }]);
  assert.deepEqual(s.tl.sfx.map((x) => x.kind), ['pop']);
  assert.equal(s.tl.clips[1]!.trans?.type, 'fade');
  // A tagged transition is reverted with its handles: the cut is back where it was.
  const t = applyOps(tl2(), [{ op: 'transition', type: 'fade', d: 0.3, clip: 'c2', tag: 'direct' }], ctx).tl;
  assert.ok(t.clips[1]!.trans);
  const back = applyOps(t, ['strip direct'], ctx).tl;
  assert.equal(back.clips[1]!.trans, undefined);
  assert.deepEqual(back.clips.map((c) => [c.in, c.out]), before.clips.map((c) => [c.in, c.out]));
});

test('a strip narrowed to a clip and a kind removes only those effects of the tag (the self-check fix for a blurred face)', () => {
  const tagged = [
    { op: 'fx', kind: 'focus', clip: 'c1', at: 0.4, d: 0.45, tag: 'direct' }, { op: 'fx', kind: 'rgb', clip: 'c1', at: 1, d: 0.3, tag: 'direct' },
    { op: 'fx', kind: 'focus', clip: 'c2', at: 0.2, d: 0.45, tag: 'direct' }, { op: 'sfx', kind: 'whoosh', at: 1, tag: 'direct' },
  ];
  const { tl } = applyOps(tl2(), tagged, ctx);
  const s = applyOps(tl, [{ op: 'strip', tag: 'direct', clip: 'c1', kind: 'focus' }], ctx);
  assert.equal(s.notes[0], 'strip direct on c1 (focus): 1 effects');
  assert.deepEqual(s.tl.clips[0]!.fx!.map((f) => f.type), ['rgb']);
  assert.deepEqual(s.tl.clips[1]!.fx!.map((f) => f.type), ['focus'], 'the other clip keeps its focus pull');
  assert.equal(s.tl.sfx.length, 1, 'a narrowed strip leaves sound effects alone');
  assert.throws(() => applyOps(tl, [{ op: 'strip', tag: 'direct', clip: 'c9' }], ctx));
});

test('direct is expanded by the engine, not applied by core', () => {
  assert.throws(() => applyOps(tl2(), ['direct story-explainer'], ctx), /expanded by the engine/);
});

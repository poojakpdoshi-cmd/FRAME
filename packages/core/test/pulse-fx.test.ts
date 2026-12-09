import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, applyOps, shiftFx, type OpContext, type Timeline } from '../src/index.ts';

const ctx: OpContext = { transcripts: {}, assets: { v1: { dur: 10, kind: 'video' } } };
const tl1 = (): Timeline => { const tl = emptyTimeline('9:16', 30); tl.clips.push(newClip(tl, 'v1', 0, 4), newClip(tl, 'v1', 5, 9)); return tl; };

test('pulse accents: clip time or a timeline anchor, defaults per kind, tagged, validated', () => {
  const { tl } = applyOps(tl1(), ['fx rgb clip=c1 at=1.2', 'fx flash clip=c2 at=0 amt=0.6', { op: 'fx', kind: 'focus', clip: 'c2', at: '5s', tag: 'direct' }, 'fx glitch clip=c1 at=2 d=0.3'], ctx);
  assert.deepEqual(tl.clips[0]!.fx, [{ type: 'rgb', at: 1.2, d: 0.3, amt: 1 }, { type: 'glitch', at: 2, d: 0.3, amt: 1 }]);
  // "5s" is timeline time: 1 s into the second clip.
  assert.deepEqual(tl.clips[1]!.fx, [{ type: 'flash', at: 0, d: 0.2, amt: 0.6 }, { type: 'focus', at: 1, d: 0.45, amt: 1, tag: 'direct' }]);
  assert.equal(applyOps(tl, ['strip direct'], ctx).tl.clips[1]!.fx!.length, 1);
  assert.throws(() => applyOps(tl1(), ['fx rgb clip=c1 at=1 d=5'], ctx), /d must be in \[0\.04, 3\]/);
});

test('trimming a clip head moves its accents with the picture', () => {
  assert.deepEqual(shiftFx([{ type: 'flash', at: 1.5, d: 0.2, amt: 1 }], 0.5), [{ type: 'flash', at: 1, d: 0.2, amt: 1 }]);
});

test('an accent past the end of its clip is refused', () => {
  assert.throws(() => applyOps(tl1(), ['fx flash clip=c1 at=5'], ctx), /past the end of c1/);
});

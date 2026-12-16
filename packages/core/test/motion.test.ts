/**
 * Movement on the timeline (the `motion` op's stored form): source events map through the cut, contradicted ones never
 * do, anchors find them by kind or number, a track becomes crop offsets, and a cut on action keeps the movement in shot.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, layout, resolveAnchor, type Timeline } from '../src/timeline.ts';
import { applyOps, cutOnAction } from '../src/ops.ts';
import { cropShare, followFromTrack, matchMotion, motionOnTimeline, pointInOutput, type StoredMotion } from '../src/motion.ts';

const ctx = { transcripts: {}, assets: { v1: { dur: 20, kind: 'video' } } };
const STORED: StoredMotion = {
  events: [
    { src: 'v1', t: 2.3, kind: 'start-move', what: 'box', check: { verdict: 'snapped', t: 2.0, dt: -0.3, why: '' } },
    { src: 'v1', t: 6.0, kind: 'impact', check: { verdict: 'confirmed', t: 6.0, dt: 0, why: '' } },
    { src: 'v1', t: 8.5, kind: 'point', check: { verdict: 'contradicted', t: 8.5, dt: 0, why: '' } },
    { src: 'v1', t: 12, t1: 13, kind: 'gesture', what: 'wave', check: { verdict: 'agent-only', t: 12, dt: 0, why: '' } },
  ],
  tracks: [],
};
function cut(): Timeline {
  const tl = emptyTimeline();
  tl.clips.push(newClip(tl, 'v1', 0, 5), newClip(tl, 'v1', 5.5, 14));
  return applyOps(tl, [{ op: 'motion', set: STORED }], ctx).tl;
}

test('motion events follow the cut; contradicted ones are left out', () => {
  const tl = cut();
  const m = motionOnTimeline(tl, layout(tl));
  assert.deepEqual(m.map((x) => [x.ev.kind, x.tlT]), [['start-move', 2], ['impact', 5.5], ['gesture', 11.5]]);
  assert.equal(m[2]!.tlT1, 12.5);
});

test('motion anchors: by kind, by what, by number, the nth of a kind', () => {
  const tl = cut();
  const words: never[] = [];
  assert.equal(resolveAnchor(tl, words, 'motion:impact').t, 5.5);
  assert.equal(resolveAnchor(tl, words, 'motion:box').t, 2);
  assert.equal(resolveAnchor(tl, words, 'motion:3').t, 11.5);
  assert.deepEqual(resolveAnchor(tl, words, 'motion:wave'), { t: 11.5, endT: 12.5 });
  assert.equal(matchMotion('any', motionOnTimeline(tl, layout(tl))).ev.kind, 'start-move');
  assert.throws(() => resolveAnchor(tl, words, 'motion:point'), /point/);
  assert.throws(() => resolveAnchor(tl, words, 'motion:impact#2'), /impact/);
});

test('the motion op stores only its expanded form', () => {
  assert.throws(() => applyOps(emptyTimeline(), [{ op: 'motion', src: 'v1', events: [{ t: 1, kind: 'impact' }] }], ctx), /expanded by the engine/);
});

test('a track becomes crop offsets that keep it centred', () => {
  const crop = cropShare({ w: 1920, h: 1080 }, { w: 1080, h: 1920 });
  assert.ok(Math.abs(crop.w - 0.316) < 0.001 && crop.h === 1);
  const keys = followFromTrack({ src: 'v1', what: 'box', keys: [{ t: 0, x: 0.2, y: 0.5 }, { t: 1, x: 0.5, y: 0.5 }, { t: 2, x: 0.8, y: 0.5 }] }, 0, 2, crop);
  assert.ok(keys.length >= 3);
  for (const k of keys) {
    const x = [0.2, 0.5, 0.8][Math.round(k.t)]!;
    // The tracked point lands within a few percent of the crop's centre (the keys are smoothed).
    const out = pointInOutput({ x, y: 0.5 }, { w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { cx: k.cx, cy: k.cy });
    assert.ok(Math.abs(out.x - 0.5) < 0.2, `${k.t}: ${out.x}`);
  }
  assert.ok(keys[0]!.cx < keys.at(-1)!.cx);
});

test('cut on action keeps the movement in shot and never splits a word', () => {
  const tl = cut();
  // The outgoing shot ends two frames after the start of the movement.
  const a = cutOnAction(tl, [], 1.85, 2.4);
  assert.ok(Math.abs(a.from - (2 + 2 / 30)) < 1e-6, String(a.from));
  assert.ok(Math.abs(a.to - a.from - 0.55) < 1e-6);
  assert.match(a.note, /start-move at 2s is the last thing before the join/);
  // The incoming shot opens two frames before the impact.
  const b = cutOnAction(tl, [], 4.6, 5.6);
  assert.ok(Math.abs(b.to - (5.5 - 2 / 30)) < 1e-6, String(b.to));
  assert.match(b.note, /opens on the impact/);
  // A move that would put an edge inside a word is refused.
  const c = cutOnAction(tl, [{ s: 1.95, e: 2.3 }], 1.85, 2.4);
  assert.deepEqual([c.from, c.to], [1.85, 2.4]);
  assert.match(c.note, /would split a word/);
  assert.match(cutOnAction(tl, [], 9, 9.5).note, /no movement within 0\.3 s/);
  assert.match(cutOnAction(emptyTimeline(), [], 1, 2).note, /no movements recorded/);
  // Through the op: the removed length is kept.
  const after = applyOps(tl, [{ op: 'cut', from: 1.85, to: 2.4, onAction: true }], ctx);
  assert.match(after.notes[0]!, /cut 0\.5\ds \(on action/);
});

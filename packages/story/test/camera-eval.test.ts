import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCamera, maxCameraScale, cameraOps, frameFocus } from '../src/camera.ts';
import { newClip, emptyTimeline, layout } from '../../core/src/index.ts';

test('camera policy evaluation (#10D): motivated moves protect screen/restraint/graphics and clamp upscaling cleanly', () => {
  // 1. Native resolution / 4K keeps room for motivated push-in & pull-out while holding on screen/restraint/busy graphics.
  const segs = [
    { t0: 0, t1: 3, purpose: 'hook', key: true },
    { t0: 3, t1: 6, purpose: 'screen-step', key: true, screen: true },
    { t0: 6, t1: 9, purpose: 'memory', key: true, restraint: true },
    { t0: 9, t1: 12, purpose: 'context', key: false },
    { t0: 12, t1: 15, purpose: 'proof', key: true },
  ];
  const plan = planCamera(segs, { maxScale: maxCameraScale({ w: 3840, h: 2160 }, { w: 1080, h: 1920 }), busy: [[12, 14]], perMinute: 3 });
  assert.equal(plan.moves[0]?.kind, 'push-in');
  assert.ok(plan.holds.some((h) => /screen content/.test(h.why)), 'screen content held still');
  assert.ok(plan.holds.some((h) => /left untouched/.test(h.why)), 'restraint respected');
  assert.ok(plan.holds.some((h) => /graphic is on screen/.test(h.why)), 'busy graphic span held');
  assert.ok(plan.moves.some((m) => m.kind === 'pull-out'), 'resets on non-key transition');

  // 2. Landscape 1080p -> vertical 9:16 already upscales horizontal cover by 1.78x: maxCameraScale prevents quality degradation
  //    (resulting in 0 pushes, which is why punch-in remains conservative default unless resolution/direction warrants motivated).
  assert.equal(maxCameraScale({ w: 1920, h: 1080 }, { w: 1080, h: 1920 }), 1.03);
  const clamped = planCamera([{ t0: 0, t1: 4, purpose: 'hook', key: true }], { maxScale: maxCameraScale({ w: 1920, h: 1080 }, { w: 1080, h: 1920 }), perMinute: 3 });
  assert.equal(clamped.moves.length, 0);

  // 3. Multi-source clip focus calculation adapts independently per source dimensions.
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 4), newClip(tl, 'v2', 0, 4));
  const placed = layout(tl);
  const f1 = frameFocus({ x: 0.5, y: 0.4 }, placed[0]!.clip, { w: 1080, h: 1920 }, tl.settings);
  const f2 = frameFocus({ x: 0.5, y: 0.4 }, placed[1]!.clip, { w: 1920, h: 1080 }, tl.settings);
  assert.deepEqual(f1, { x: 0.5, y: 0.4 });
  assert.deepEqual(f2, { x: 0.5, y: 0.4 });
  const ops = cameraOps(plan, placed, (f, c) => frameFocus(f, c, c.src === 'v1' ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 }, tl.settings));
  assert.ok(ops.length >= 1 && ops[0]!.op === 'fx');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, applyOps, type OpContext, type Timeline } from '../src/index.ts';

const ctx: OpContext = { transcripts: {}, assets: { v1: { dur: 12, kind: 'video' } } };

function threeClips(): Timeline {
  const tl = emptyTimeline('9:16', 30);
  for (const at of [0, 4, 8]) tl.clips.push(newClip(tl, 'v1', at, at + 4));
  return tl;
}

const layoutFx = (tl: Timeline, id: string) =>
  (tl.clips.find((c) => c.id === id)!.fx ?? []).filter((f) => f.type === 'kf' && f.tag === 'layout');
const keysOf = (tl: Timeline, id: string) => {
  const [f] = layoutFx(tl, id);
  return f && f.type === 'kf' ? f.keys.map((k) => ({ t: k.t, y: k.y })) : [];
};

test('split window inside one clip', () => {
  const { tl } = applyOps(threeClips(), [{ op: 'layout', kind: 'split', at: 1, until: 3 }], ctx);
  assert.deepEqual(tl.layout, [{ at: 1, until: 3, kind: 'split', shift: 0.25, ease: 0.3 }]);
  assert.equal(layoutFx(tl, 'c1').length, 1);
  assert.deepEqual(keysOf(tl, 'c1'), [{ t: 1, y: 0 }, { t: 1.3, y: 0.25 }, { t: 2.7, y: 0.25 }, { t: 3, y: 0 }]);
  assert.equal(layoutFx(tl, 'c2').length, 0);
  assert.equal(layoutFx(tl, 'c3').length, 0);
});

test('window spanning clips', () => {
  const { tl } = applyOps(threeClips(), [{ op: 'layout', kind: 'split', at: 2, until: 10 }], ctx);
  const k1 = keysOf(tl, 'c1');
  assert.deepEqual(k1[k1.length - 1], { t: 4, y: 0.25 });
  assert.deepEqual(keysOf(tl, 'c2')[0], { t: 0, y: 0.25 });
  const k3 = keysOf(tl, 'c3');
  assert.deepEqual(k3[k3.length - 1], { t: 2, y: 0 });
  assert.equal(k3[0]!.y, 0.25);
});

test('existing fx survive and re-running stays idempotent', () => {
  const base = threeClips();
  base.clips[1]!.fx = [{ type: 'kf', keys: [{ t: 0, s: 1 }, { t: 2, s: 1.1 }] }];
  const before = structuredClone(base.clips[1]!.fx![0]);
  const once = applyOps(base, [{ op: 'layout', kind: 'split', at: 2, until: 10 }], ctx).tl;
  assert.deepEqual(once.clips[1]!.fx![0], before);
  assert.equal(layoutFx(once, 'c2').length, 1);
  const twice = applyOps(once, [{ op: 'layout', kind: 'split', at: 2, until: 10 }], ctx).tl;
  assert.equal(layoutFx(twice, 'c2').length, 1);
  assert.deepEqual(twice.clips[1]!.fx![0], before);
});

test('full removes or trims windows in its range', () => {
  const { tl } = applyOps(threeClips(), [
    { op: 'layout', kind: 'split', at: 0, until: 12 },
    { op: 'layout', kind: 'full', at: 4, until: 8 },
  ], ctx);
  assert.deepEqual(tl.layout!.map((w) => [w.at, w.until]), [[0, 4], [8, 12]]);
  assert.equal(layoutFx(tl, 'c2').length, 0);
  assert.equal(layoutFx(tl, 'c1').length, 1);
  assert.equal(layoutFx(tl, 'c3').length, 1);
});

test('validation rejects out-of-range shift and empty windows', () => {
  assert.throws(() => applyOps(threeClips(), [{ op: 'layout', kind: 'split', at: 1, until: 3, shift: 0.6 }], ctx), { code: 'E_INPUT' });
  assert.throws(() => applyOps(threeClips(), [{ op: 'layout', kind: 'split', at: 3, until: 3 }], ctx), { code: 'E_INPUT' });
  assert.throws(() => applyOps(threeClips(), [{ op: 'layout', kind: 'split', at: 4, until: 2 }], ctx), { code: 'E_INPUT' });
});

test('layout keys follow later speed changes', () => {
  const { tl } = applyOps(threeClips(), [
    { op: 'layout', kind: 'split', at: 1, until: 3 },
    { op: 'speed', clip: 'c1', x: 2 },
  ], ctx);
  // c1 now lasts 2 s, so the window 1..3 covers its tail (local 1..2) and the head of c2 (local 0..1).
  const k1 = keysOf(tl, 'c1');
  assert.deepEqual(k1[0], { t: 1, y: 0 });
  assert.deepEqual(k1[k1.length - 1], { t: 2, y: 0.25 });
  assert.deepEqual(keysOf(tl, 'c2').at(-1), { t: 1, y: 0 });
  assert.equal(layoutFx(tl, 'c1').length, 1);
  assert.equal(layoutFx(tl, 'c2').length, 1);
  assert.equal(layoutFx(tl, 'c3').length, 0);
});

test('layout keys are re-derived after a cut, with one tagged kf per overlapping clip', () => {
  const { tl } = applyOps(threeClips(), [
    { op: 'layout', kind: 'split', at: 5, until: 7 },
    { op: 'cut', from: 0, to: 2 },
  ], ctx);
  assert.deepEqual(tl.layout!.map((w) => [w.at, w.until]), [[5, 7]]);
  let overlapping = 0;
  for (const c of tl.clips) {
    const n = (c.fx ?? []).filter((f) => f.type === 'kf' && f.tag === 'layout').length;
    assert.ok(n <= 1, `${c.id} has ${n} layout kfs`);
    overlapping += n;
  }
  assert.ok(overlapping >= 1);
  // Keys sit at the window's current clip-local position, not where it was before the cut.
  const holder = tl.clips.find((c) => (c.fx ?? []).some((f) => f.type === 'kf' && f.tag === 'layout'))!;
  const [kf] = holder.fx!.filter((f) => f.type === 'kf' && f.tag === 'layout');
  assert.ok(kf!.type === 'kf' && kf!.keys.some((k) => k.y === 0.25));
});

test('a slide whose ease crosses a cut keeps its keys in order and its motion continuous across the cut', async () => {
  const { sampleKeys, ease } = await import('../src/index.ts');
  // Slide in at 3.9 (ramp to 4.2 crosses the 4 s cut); slide out at 8.1 (ramp from 7.8 crosses the 8 s cut).
  const { tl } = applyOps(threeClips(), [{ op: 'layout', kind: 'split', at: 3.9, until: 8.1 }], ctx);
  const curve = (t: number) => (t <= 3.9 || t >= 8.1 ? 0 : 0.25 * ease('io', Math.min(1, (t - 3.9) / 0.3, (8.1 - t) / 0.3)));
  for (const [id, start] of [['c1', 0], ['c2', 4], ['c3', 8]] as const) {
    const [f] = layoutFx(tl, id);
    assert.ok(f && f.type === 'kf', `${id} has layout keys`);
    const ts = f.keys.map((k) => k.t);
    assert.deepEqual(ts, [...ts].sort((a, b) => a - b), `${id} keys in order: ${ts}`);
    // Every frame of the clip follows the one slide curve, so nothing jumps at a cut.
    for (let fr = 0; fr <= 4 * 30; fr++) {
      const t = fr / 30;
      assert.ok(Math.abs(sampleKeys(f.keys, 'y', t) - curve(start + t)) < 0.004, `${id} at ${t}: ${sampleKeys(f.keys, 'y', t)} vs ${curve(start + t)}`);
    }
  }
});

test('a split can scale the picture too: s keys ramp with the shift, and only when a window zooms', () => {
  const { tl } = applyOps(threeClips(), [{ op: 'layout', kind: 'split', at: 1, until: 3, shift: 0.15, zoom: 1.25 }], ctx);
  assert.deepEqual(tl.layout, [{ at: 1, until: 3, kind: 'split', shift: 0.15, ease: 0.3, zoom: 1.25 }]);
  const [f] = layoutFx(tl, 'c1');
  assert.ok(f && f.type === 'kf');
  const keys = f.keys.map((k) => ({ t: k.t, y: k.y, s: k.s }));
  assert.deepEqual(keys, [{ t: 1, y: 0, s: 1 }, { t: 1.3, y: 0.15, s: 1.25 }, { t: 2.7, y: 0.15, s: 1.25 }, { t: 3, y: 0, s: 1 }]);
  const plain = applyOps(threeClips(), [{ op: 'layout', kind: 'split', at: 1, until: 3 }], ctx).tl;
  const [g] = layoutFx(plain, 'c1');
  assert.ok(g && g.type === 'kf' && g.keys.every((k) => k.s === undefined), 'no scale keys without a zoom');
});

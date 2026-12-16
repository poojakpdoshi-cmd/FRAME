/**
 * FRAME's check of a reported movement against measured picture change and sound (no decoding here: the series are
 * built by hand). Reports a little off are moved to the measured frame; one where nothing happens is contradicted.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTrack, onsets, verifyEvent, type Evidence } from '../src/movement.ts';

const fps = 30;
/** 3 s of evidence from t0 = 1: quiet, then movement from 2.0 to 3.0 s (alternating levels, as block edges give). */
function moving(): Evidence {
  const activity = Array.from({ length: 90 }, (_, k) => { const t = 1 + k / fps; return t >= 2 && t < 3 ? [4, 8, 15][k % 3]! : 0; });
  return { fps, t0: 1, activity, spread: activity.map((v) => (v ? 0.1 : 0)) };
}

test('start and stop are moved to the measured frames', () => {
  const s = verifyEvent({ t: 2.3, kind: 'start-move' }, moving());
  assert.equal(s.verdict, 'snapped');
  assert.ok(Math.abs(s.t - 2) < 0.04, String(s.t));
  const ok = verifyEvent({ t: 2.02, kind: 'start-move' }, moving());
  assert.equal(ok.verdict, 'confirmed');
  const e = verifyEvent({ t: 2.8, kind: 'stop-move' }, moving());
  assert.equal(e.verdict, 'snapped');
  assert.ok(Math.abs(e.t - 2.97) < 0.04, String(e.t));
});

test('steady movement has no sharp change: an impact there is the agent\'s word only', () => {
  assert.equal(verifyEvent({ t: 2.5, kind: 'impact' }, moving()).verdict, 'agent-only');
  assert.equal(verifyEvent({ t: 2.5, kind: 'still' }, moving()).verdict, 'contradicted');
});

test('a sound onset times an impact', () => {
  const ev = { ...moving(), onsets: [{ t: 2.62, strength: 30 }] };
  const c = verifyEvent({ t: 2.4, kind: 'impact' }, ev);
  assert.equal(c.verdict, 'snapped');
  assert.equal(c.t, 2.62);
  assert.match(c.why, /sound onset/);
});

test('a hit is a sound outside the words, that the picture jumps with or that is loud', () => {
  // A breath-quiet onset during steady movement, with no jump in the picture: not a hit.
  const soft = { ...moving(), onsets: [{ t: 2.5, strength: 14 }] };
  assert.equal(verifyEvent({ t: 2.4, kind: 'impact' }, soft).verdict, 'agent-only');
  // The same onset with the picture jumping at it: a hit.
  const jump = moving(); jump.activity[45] = 60;
  assert.equal(verifyEvent({ t: 2.4, kind: 'impact' }, { ...jump, onsets: [{ t: 2.5, strength: 14 }] }).t, 2.5);
  // A loud onset inside a spoken word is the word.
  const word = { ...moving(), onsets: [{ t: 2.62, strength: 40 }], speech: [[2.6, 2.9]] as [number, number][] };
  assert.equal(verifyEvent({ t: 2.4, kind: 'impact' }, word).verdict, 'agent-only');
});

test('a point without hand landmarks stays the agent\'s word, however sharp the change near it', () => {
  const c = verifyEvent({ t: 2.4, kind: 'point' }, moving());
  assert.equal(c.verdict, 'agent-only');
  assert.match(c.why, /no hand landmarks/);
});

test('nothing moving or sounding contradicts a report', () => {
  const quiet: Evidence = { fps, t0: 1, activity: new Array(90).fill(0), spread: new Array(90).fill(0), onsets: [] };
  assert.equal(verifyEvent({ t: 2, kind: 'point' }, quiet).verdict, 'contradicted');
  assert.equal(verifyEvent({ t: 2, kind: 'still' }, quiet).verdict, 'confirmed');
});

test('a gesture apex from the footage analysis confirms a point', () => {
  const ev = { ...moving(), gestures: [{ t: 2.5, kind: 'pointing' }] };
  const c = verifyEvent({ t: 2.45, kind: 'point' }, ev);
  assert.ok(c.verdict === 'confirmed' || c.verdict === 'snapped');
  assert.equal(c.t, 2.5);
});

test('sound onsets: a click above the floor, merged within 60 ms', () => {
  const env = new Array(200).fill(0.0005);
  env[100] = 0.3; env[101] = 0.3; env[110] = 0.25;
  const o = onsets({ t0: 1, step: 0.005, env });
  assert.equal(o.length, 1);
  assert.equal(o[0]!.t, 1.5);
});

test('a track: agreeing, contradicted by jumps, unverifiable without evidence', () => {
  const keys = [0, 0.5, 1, 1.5, 2].map((t) => ({ t, x: 0.2 + t * 0.2, y: 0.5 }));
  const follows = (t: number) => ({ x: 0.2 + t * 0.2 + 0.02, y: 0.5, mass: 100 });
  assert.equal(checkTrack(keys, follows).verdict, 'confirmed');
  const elsewhere = (_t: number) => ({ x: 0.9, y: 0.1, mass: 100 });
  assert.equal(checkTrack(keys, elsewhere).verdict, 'contradicted');
  assert.equal(checkTrack(keys, () => undefined).verdict, 'agent-only');
  const jumpy = [0, 0.1, 0.2, 0.3, 0.4].map((t, i) => ({ t, x: i % 2 ? 0.9 : 0.1, y: 0.5 }));
  assert.equal(checkTrack(jumpy, follows).verdict, 'contradicted');
});

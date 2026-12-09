import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChoreography, contactTime, phraseKeys } from '../src/choreography.ts';
import { visualSceneSchema } from '../../core/src/scene.ts';

const spec = (choreography: unknown[], extra: Record<string, unknown> = {}) => {
  const r = visualSceneSchema.parse({ v: 1, at: 0, duration: 4, layers: ['a', 'b', 'c'].map((id, i) => ({ id, kind: 'rect', x: 0.2 + i * 0.3, y: 0.5, w: 0.1, h: 0.1, fill: '#FFFFFF', ...(extra[id] as object ?? {}) })), choreography });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.issues)); return r.value;
};
const bad = (m: string): never => { throw new Error(m); };
const keysOf = (s: ReturnType<typeof spec>, id: string) => (s.layers.find((l) => l.id === id) as { keys: { t: number; y?: number; s?: number; o?: number }[] }).keys;

test('hierarchy and follow-through: followers start later, travel and overshoot more, settle later', () => {
  const s = applyChoreography(spec([{ lead: 'a', follow: ['b', 'c'], at: 1, d: 0.6, drag: 0.5, overlap: 0.5 }]), (v) => v as number, bad);
  const [a, b, c] = ['a', 'b', 'c'].map((id) => keysOf(s, id));
  assert.ok(a![0]!.t < b![0]!.t && b![0]!.t < c![0]!.t, 'start order');
  assert.ok(Math.min(...b!.map((k) => k.y ?? 0)) < Math.min(...a!.map((k) => k.y ?? 0)), 'follower overshoots more');
  assert.ok(b!.at(-1)!.t - b![0]!.t > a!.at(-1)!.t - a![0]!.t, 'follower settles later');
  for (const k of [a, b, c]) assert.equal(k!.at(-1)!.y, 0, 'settles at rest');
});

test('exit reverses the hierarchy with anticipation; emphasis pulses with a smaller sympathetic follower', () => {
  const ex = applyChoreography(spec([{ lead: 'a', follow: ['b'], action: 'exit', at: 2, anticipate: 0.2 }]), (v) => v as number, bad);
  assert.ok(keysOf(ex, 'b')[0]!.t < keysOf(ex, 'a')[0]!.t, 'followers leave first');
  const ka = keysOf(ex, 'a');
  assert.ok((ka[1]!.y ?? 0) < 0 && ka.at(-1)!.o === 0, 'wind-up against the direction, then gone');
  const em = applyChoreography(spec([{ lead: 'a', follow: ['b'], action: 'emphasis', at: 1, anticipate: 0.2 }]), (v) => v as number, bad);
  const peak = (id: string) => Math.max(...keysOf(em, id).map((k) => k.s ?? 1));
  assert.ok(peak('a') > peak('b') && peak('b') > 1, 'sympathetic, smaller pulse');
  assert.ok(Math.min(...keysOf(em, 'a').map((k) => k.s ?? 1)) < 1, 'anticipation dips before the pulse');
});

test('landing puts the contact on the anchor; springs drive the main motion; conflicts are refused', () => {
  const c = { lead: 'a', at: 2, land: true, d: 0.6 } as never;
  const s = applyChoreography(spec([c]), (v) => v as number, bad);
  assert.ok(Math.abs(keysOf(s, 'a')[0]!.t + contactTime(c, 0.6) - 2) < 0.002);
  const sp = phraseKeys({ lead: 'a', ease: { spring: { stiffness: 300, damping: 14 } } } as never, 0, 0.5);
  assert.deepEqual((sp[1] as { e: unknown }).e, { spring: { stiffness: 300, damping: 14 } });
  assert.throws(() => applyChoreography(spec([{ lead: 'a' }], { a: { keys: [{ t: 0, o: 1 }] } }), (v) => v as number, bad), /already has keys/);
  assert.throws(() => applyChoreography(spec([{ lead: 'zz' }]), (v) => v as number, bad), /no layer or group/);
  assert.throws(() => applyChoreography(spec([{ lead: 'a', at: 0.1, land: true }]), (v) => v as number, bad), /before the scene/);
  const cam = applyChoreography(spec([{ lead: 'a', at: 1, camera: 'nudge' }]), (v) => v as number, bad);
  assert.ok(cam.camera!.at(-1)!.s! > 1, 'the camera responds on landing');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundaryRecords, decideTransitions, soundCues, type Boundary } from '../src/temporal.ts';

const b = (o: Partial<Boundary>): Boundary => ({ t: 10, from: 'a', to: 'b', sameSource: true, sourceJump: 5, sameShot: false, sameScene: false, lumaDelta: 30, motion: [3, 3], camera: [0, 0], speechAcross: false, speechAfter: false, sentenceEnd: true, audio: [-20, -20], role: 'section-change', ...o });

test('boundary records: jump cut inside a sentence, continuity, section change and reorder from shared evidence', () => {
  const a = { asset: { dur: 40 }, observed: { shots: [{ id: 's1', t0: 0, t1: 12, luma: 90 }, { id: 's2', t0: 12, t1: 40, luma: 160 }], motion: new Array(80).fill(4), audio: new Array(80).fill(-20), camera: new Array(80).fill({ dx: 0, dy: 0 }) }, inferred: { scenes: [{ id: 'c1', shots: ['s1'] }, { id: 'c2', shots: ['s2'] }] } } as never;
  const words = { v1: [{ w: 'one', s: 1, e: 1.3 }, { w: 'two', s: 3.2, e: 3.5 }, { w: 'end.', s: 5, e: 5.3 }, { w: 'Next', s: 14, e: 14.3 }, { w: 'part.', s: 14.4, e: 14.8 }, { w: 'Back.', s: 6, e: 6.3 }] };
  const clip = (id: string, i: number, o: number, start: number) => ({ clip: { id, src: 'v1', in: i, out: o, speed: 1 }, start, dur: o - i });
  const bs = boundaryRecords([clip('c1', 0.9, 1.4, 0), clip('c2', 3.1, 5.4, 0.5), clip('c3', 13.9, 15, 2.8), clip('c4', 5.9, 6.4, 3.9)], new Map([['v1', a]]), words);
  assert.deepEqual(bs.map((x) => x.role), ['jump-cut', 'section-change', 'reorder']);
  assert.equal(bs[1]!.lumaDelta, 70); assert.equal(bs[1]!.sentenceEnd, true); assert.equal(bs[1]!.speechAfter, true);
});

test('transition decisions: cuts by default; whip, dissolve, J/L-cut only with evidence; budgets and no repetition', () => {
  const ds = decideTransitions([
    b({ t: 2, role: 'jump-cut', sentenceEnd: false, speechAcross: true }),
    b({ t: 5, role: 'continuity' }),
    b({ t: 9, camera: [0.4, 0.3] }),
    b({ t: 20, camera: [0.4, 0.3] }),
    b({ t: 31, speechAfter: false }),
    b({ t: 36, speechAfter: true, lumaDelta: 5, sameScene: true }),
    b({ t: 50, speechAfter: false, lumaDelta: 40 }),
  ]);
  assert.deepEqual(ds.map((d) => d.kind), ['cut', 'cut', 'whip', 'l-cut', 'dissolve', 'j-cut', 'dissolve'], 'a second whip within 15 s is refused (repetition); that boundary gets an audio bridge instead');
  assert.equal(ds[2]!.ops[0]!.type, 'whip-pan-right', 'content moving right → the whip moves the same way');
  assert.match(ds[3]!.alternatives.map((a) => a.why).join(), /over the transition budget/);
  assert.match(ds[0]!.reason, /blur the words/);
  assert.ok(ds[4]!.alternatives.length >= 2);
  assert.match(ds[3]!.reason, /outgoing sound/);
  // A large brightness jump outranks a stylistic whip when both compete for the budget.
  const pr = decideTransitions([b({ t: 10, camera: [-0.3, -0.2], lumaDelta: 10 }), b({ t: 13, lumaDelta: 95, motion: [15, 0], speechAfter: true })]);
  assert.deepEqual(pr.map((d) => d.kind), ['l-cut', 'dissolve']);
  // The user declined transitions: no visual treatment, audio bridges may remain.
  assert.ok(decideTransitions([b({ t: 9, camera: [0.4, 0.3] }), b({ t: 31 })], { visual: false }).every((d) => !['whip', 'dissolve'].includes(d.kind)));
});

test('sound cues: on the entrance, under the speech, never on a word in dense speech, never crowded, never in quiet moments', () => {
  const dense = Array.from({ length: 30 }, (_, i) => ({ w: 'w', s: i * 0.33, e: i * 0.33 + 0.3 }));
  const r = soundCues([{ t: 2.1, id: 'g1' }, { t: 2.295, id: 'g2' }, { t: 12, id: 'g3' }, { t: 14, id: 'g4' }, { t: 20, id: 'g5' }], dense, { kind: 'pop', quiet: [[19, 22]] });
  assert.deepEqual(r.cues.map((c) => c.for), ['g2', 'g3']);
  assert.match(r.skipped.find((x) => x.for === 'g1')!.why, /mask dialogue/);
  assert.match(r.skipped.find((x) => x.for === 'g4')!.why, /earlier/);
  assert.match(r.skipped.find((x) => x.for === 'g5')!.why, /quiet/);
  assert.equal(r.cues[0]!.at, 2.3); assert.ok(r.cues[0]!.vol < r.cues[1]!.vol, 'quieter inside speech than in a gap');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, applyOps, settleEdges, timelineWords, layout, type OpContext, type TakeEdge, type Timeline, type Word } from '../src/index.ts';

const W = (w: string, s: number, e: number): Word => ({ w, s, e });
const edge = (head: number, headMove = 0.15, tail = 99, tailMove = 0): TakeEdge => ({ head, tail, headMove, tailMove });
const dur = () => 10;
const tl = (...clips: [string, number, number][]): Timeline => {
  const t = emptyTimeline('9:16', 30);
  for (const [src, a, b] of clips) t.clips.push(newClip(t, src, a, b));
  return t;
};

test('a take that settles before its first word simply starts where it settles', () => {
  const t = tl(['a', 0, 4], ['b', 0.1, 5]);
  const notes = settleEdges(t, { a: [W('one', 0.3, 3.8)], b: [W('two', 1.0, 4)] }, { b: edge(0.7) }, dur);
  assert.equal(t.clips[1]!.in, 0.7);
  assert.equal(t.clips[1]!.jcut, undefined);
  assert.match(notes[0]!, /c2 starts at 0.7s: before that the camera is starting \(0.6s cut, no word lost\)/);
});

test('a silent shot that is all camera-start is removed', () => {
  const t = tl(['a', 0, 4], ['b', 0, 0.4], ['b', 1, 5]);
  settleEdges(t, { a: [W('one', 0.3, 3.8)], b: [W('two', 1.1, 4)] }, { b: edge(0.9) }, dur);
  assert.deepEqual(t.clips.map((c) => [c.src, c.in]), [['a', 0], ['b', 1]]);
});

test('words before the picture settles: J-cut over the steady tail of the previous take', () => {
  // a's last word ends 3.5, it is cut at 3.6 and its picture is steady to 5; b talks from 0.1, steady from 0.8.
  const tr = { a: [W('end', 3, 3.5)], b: [W('It', 0.1, 0.3), W('will', 0.4, 0.7), W('grow', 0.9, 1.3)] };
  const t = tl(['a', 0, 3.6], ['b', 0, 3]);
  const notes = settleEdges(t, tr, { b: edge(0.8) }, dur);
  assert.equal(t.clips.length, 2);
  assert.equal(t.clips[0]!.out, 4.4, 'the outgoing shot runs on into its steady tail');
  assert.equal(t.clips[1]!.in, 0.8, 'the new picture starts steady');
  assert.equal(t.clips[1]!.jcut, 0.8, 'its first words lead in');
  assert.match(notes[0]!, /j-cut into c2: "It will" starts over c1 \(0.8s of its steady tail\); b is steady from 0.8s/);
  // Every word is still heard, at the same moment as before, and captions get them.
  const words = timelineWords(t, tr);
  assert.deepEqual(words.map((w) => w.w), ['end', 'It', 'will', 'grow']);
  assert.ok(Math.abs(words[1]!.s - 3.7) < 1e-6, `"It" at ${words[1]!.s}`);
  assert.ok(Math.abs(layout(t).reduce((s, p) => s + p.dur, 0) - 6.6) < 1e-6, 'the cut keeps its length');
});

test('not enough steady tail: the outgoing shot uses what it has, then holds its last frame', () => {
  const tr = { a: [W('end', 3, 3.5), W('next', 3.8, 4)], b: [W('It', 0.1, 0.3), W('grows', 0.4, 1.2)] };
  const t = tl(['a', 0, 3.55], ['b', 0, 3]);
  const notes = settleEdges(t, tr, { a: edge(0, 0), b: edge(0.9) }, dur);
  assert.equal(t.clips.length, 3);
  const [a, held, b] = t.clips;
  assert.ok(Math.abs(a!.out - 3.75) < 1e-9, 'up to just before its next (removed) word');
  assert.equal(held!.src, 'a');
  assert.equal(held!.mute, true);
  assert.ok(Math.abs(held!.freeze! - 0.7) < 1e-9);
  assert.equal(held!.push, 0.03, 'a longer hold gets a slow push');
  assert.equal(b!.in, 0.9);
  assert.equal(b!.jcut, 0.9);
  assert.match(notes[0]!, /0.2s of its steady tail \+ its last frame held 0.7s/);
});

test('the opening shot holds its first steady frame under its first words, then moves on from it', () => {
  const tr = { a: [W('People', 0.05, 0.2), W('are', 0.7, 0.85), W('editing', 0.9, 1.4)] };
  const t = tl(['a', 0, 0.24], ['a', 0.65, 3]);
  const notes = settleEdges(t, tr, { a: edge(0.8) }, dur);
  assert.deepEqual(t.clips.map((c) => [c.in, c.out, c.hold]), [[0, 0.24, 0.8], [0.65, 0.8, 0.8], [0.8, 3, undefined]]);
  assert.match(notes[0]!, /c1: "People" plays over the first steady frame \(a @ 0.8s\) — the opening shot has nothing to cut from/);
  assert.match(notes[1]!, /"are" plays over the first steady frame .* the same take continues/);
  assert.deepEqual(timelineWords(t, tr).map((w) => w.w), ['People', 'are', 'editing']);
});

test('a take end that moves: silence is trimmed; words still being said play over the last steady frame', () => {
  const tr = { a: [W('bye', 1, 1.5)], b: [W('this', 1, 1.4), W('video', 1.5, 2.2)] };
  const t = tl(['a', 0, 2.4], ['b', 0, 2.3]);
  const notes = settleEdges(t, tr, { a: edge(0, 0, 1.8, 0.1), b: edge(0, 0, 1.6, 0.1) }, dur);
  const F = 1 / 30;
  assert.deepEqual(t.clips.map((c) => [c.src, c.in, c.out, c.hold, c.push]), [['a', 0, 1.8, undefined, 0], ['b', 0, 1.6, undefined, 0], ['b', 1.6, 2.3, 1.6 - F, 0.03]]);
  assert.match(notes.join('\n'), /c1 ends at 1.8s: .* \(0.6s cut, no word lost\)/);
  assert.match(notes.join('\n'), /c2: "video" plays over the last steady frame \(b @ 1.57s\) — from 1.6s the camera is being reached for/);
  assert.deepEqual(timelineWords(t, tr).map((w) => w.w), ['bye', 'this', 'video']);
});

test('a take that moves from its first frame to its last holds one steady frame under all of it', () => {
  const tr = { a: [W('go', 1.1, 1.6)] };
  const t = tl(['a', 1, 1.8]);
  settleEdges(t, tr, { a: edge(0, 0, 0.9, 0.1) }, dur);
  assert.deepEqual(t.clips.map((c) => [c.in, c.out, c.hold, c.push]), [[1, 1.8, 0.9 - 1 / 30, 0.03]], 'the last steady frame, from before the clip');
});

test('clean applies take edges when the picture was measured, and says when it was not', () => {
  const ctx: OpContext = {
    transcripts: { a: [W('one', 0.1, 1.5)], b: [W('two', 0.1, 0.5), W('three', 0.6, 2)] },
    assets: { a: { dur: 3, kind: 'video' }, b: { dur: 3, kind: 'video' } },
  };
  const base = tl(['a', 0, 3], ['b', 0, 3]);
  const without = applyOps(base, ['clean'], ctx);
  assert.match(without.notes.join('\n'), /take edges: not measured/);
  const withE = applyOps(base, ['clean'], { ...ctx, edges: { b: edge(0.7) } });
  assert.match(withE.notes.join('\n'), /take edges: 1 changes\n {2}j-cut into c\d+: "two three" starts over c\d+ \(0.7s of its steady tail\)/);
  const off = applyOps(base, ['clean edges=false'], { ...ctx, edges: { b: edge(0.7) } });
  assert.doesNotMatch(off.notes.join('\n'), /take edges/);
});

test('nothing is read from the last tenth of a second of a take (a container can outlast its picture)', () => {
  // a ends 0.2 s after its out-point; b needs 0.9 s of cover.
  const tr = { a: [W('end', 3, 3.5)], b: [W('It', 0.1, 0.3), W('grows', 0.4, 1.2)] };
  const t = tl(['a', 0, 3.6], ['b', 0, 3]);
  settleEdges(t, tr, { b: edge(0.9) }, (s) => (s === 'a' ? 3.8 : 10));
  const [a, held] = t.clips;
  assert.ok(Math.abs(a!.out - 3.7) < 1e-9, `a runs to ${a!.out}, not into the last 0.1 s`);
  assert.ok(held!.in <= 3.7 - 1 / 30 + 1e-9, `held frame read at ${held!.in}`);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, applyOps, duration, type OpContext, type Timeline, type Envelope, type Word } from '../src/index.ts';

function env(dur: number, speech: [number, number][]): Envelope {
  const db = Array.from({ length: Math.round(dur / 0.01) }, () => -65);
  for (const [a, b] of speech) for (let k = Math.round(a / 0.01); k < Math.round(b / 0.01); k++) db[k] = -10;
  return { hop: 0.01, db };
}
const W = (w: string, s: number, e: number): Word => ({ w, s, e });

// v1: dead air 0-0.4, "hello" 0.4-0.8, pause 0.8-1.6 (transcript stretches "hello" over it), "world" 1.6-2.4, dead air to 3.
const v1Words = [W('hello', 0.4, 1.5), W('world', 1.6, 2.4)];
const v1Env = env(3, [[0.4, 0.8], [1.6, 2.4]]);
// v2: "again" 0-0.5, "um" 0.6-0.8, "done" 0.9-1.4, dead air to 2.
const v2Words = [W('again', 0, 0.5), W('um', 0.6, 0.8), W('done', 0.9, 1.4)];
const v2Env = env(2, [[0, 0.5], [0.6, 0.8], [0.9, 1.4]]);

const ctx = (envelopes = true): OpContext => ({
  transcripts: { v1: v1Words, v2: v2Words },
  assets: { v1: { dur: 3, kind: 'video' }, v2: { dur: 2, kind: 'video' } },
  ...(envelopes && { envelopes: { v1: v1Env, v2: v2Env } }),
});
function tl2(): Timeline {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 3), newClip(tl, 'v2', 0, 2));
  return tl;
}

test('clean tightens pauses, trims clip ends and drops fillers across clips, with reasons', () => {
  const { tl, notes } = applyOps(tl2(), [{ op: 'clean', maxPause: 0.25, breath: 0.06 }], ctx());
  // Removed: v1 head 0-0.30 (onset guard 0.36 minus breath), pause 0.86-1.50 (guard of "world" at 1.56),
  // tail 2.46-3; v2 filler 0.58-0.82, tail 1.46-2.
  const kept = 5 - (0.3 + 0.64 + 0.54 + 0.24 + 0.54);
  assert.ok(Math.abs(duration(tl) - kept) < 0.05, `duration ${duration(tl)} vs ${kept}`);
  const note = notes.join('\n');
  assert.match(note, /^clean 5 cuts/m);
  assert.match(note, /pause 0\.76s after "hello"/);
  assert.match(note, /filler "um"/);
  assert.match(note, /basis audio/);
});

test('clean without audio envelopes falls back to word gaps and says so', () => {
  const { tl, notes } = applyOps(tl2(), [{ op: 'clean', maxPause: 0.25, breath: 0.06 }], ctx(false));
  assert.match(notes.join('\n'), /basis words/);
  // The stretched "hello" hides the pause from the transcript: only the ends and the filler go.
  assert.doesNotMatch(notes.join('\n'), /pause:/);
  assert.ok(Math.abs(duration(tl) - (5 - 1.67)) < 0.05);
});

test('clean is idempotent: a second pass finds nothing', () => {
  const once = applyOps(tl2(), [{ op: 'clean', maxPause: 0.25, breath: 0.06 }], ctx()).tl;
  const { tl, notes } = applyOps(once, [{ op: 'clean', maxPause: 0.25, breath: 0.06 }], ctx());
  assert.equal(duration(tl), duration(once));
  assert.match(notes.join('\n'), /clean 0 cuts/);
});

test('clean leaves a tight timeline alone', () => {
  const tight = emptyTimeline('9:16', 30);
  tight.clips.push(newClip(tight, 'v1', 0.34, 0.86));
  const before = duration(tight);
  const { tl, notes } = applyOps(tight, [{ op: 'clean', maxPause: 0.25, breath: 0.06 }], ctx());
  assert.equal(duration(tl), before);
  assert.match(notes.join('\n'), /clean 0 cuts/);
});

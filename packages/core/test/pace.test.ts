import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPace, computeEnvelope, envelopeLevels, findStutters, findRetakes, retimeToVoice, type Envelope, type Word } from '../src/index.ts';

/** Envelope at 10 ms hops: `base` dB everywhere, overridden by [from, to, db] spans. */
function env(dur: number, spans: [number, number, number][], base = -65): Envelope {
  const n = Math.round(dur / 0.01);
  const db = Array.from({ length: n }, () => base);
  for (const [a, b, v] of spans) for (let k = Math.round(a / 0.01); k < Math.round(b / 0.01) && k < n; k++) db[k] = v;
  return { hop: 0.01, db };
}
const W = (w: string, s: number, e: number): Word => ({ w, s, e });
const near = (a: number, b: number, tol = 0.021) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);
const opts = { maxPause: 0.25, breath: 0.06 };

test('cuts a pause found in the audio even when the transcript stretched the word over it', () => {
  // Whisper glued "People" to 0.75 s; the audio shows speech only 0.10-0.20 s.
  const words = [W('People', 0.1, 0.75), W('are', 0.8, 1.0), W('editing', 1.0, 1.5)];
  const e = env(1.5, [[0.1, 0.2, -10], [0.8, 1.5, -10]]);
  const plan = planPace(words, [0.1, 1.5], e, { ...opts, ends: false });
  assert.equal(plan.basis, 'audio');
  assert.equal(plan.cuts.length, 1);
  const [c] = plan.cuts;
  assert.equal(c!.kind, 'pause');
  near(c!.s, 0.26);
  // Quiet until 0.80, but the onset of "are" is protected from 0.76.
  near(c!.e, 0.7);
  assert.match(c!.why, /People/);
});

test('splices at the quietest point, never inside a breath or click before the next word', () => {
  // Owner's reel: "trash," ends 0.50, a breath/click 0.80-0.94 (quiet by threshold but audible), a dip, "just" at 1.00.
  const words = [W('trash,', 0.1, 0.9), W('just', 1.0, 1.3)];
  const e = env(1.3, [[0.1, 0.5, -10], [0.5, 0.8, -75], [0.8, 0.94, -40], [0.94, 1.0, -72], [1.0, 1.3, -10]], -75);
  const [c] = planPace(words, [0.1, 1.3], e, { ...opts, ends: false }).cuts;
  assert.ok(c, 'a pause cut');
  // The kept audio before "just" starts in the dip, not mid-breath.
  assert.ok(c!.e >= 0.94, `cut ends at ${c!.e}, inside the breath`);
  assert.ok(c!.e <= 0.96 + 1e-9, 'onset guard respected');
});

test('keeps a pause shorter than maxPause', () => {
  const words = [W('one', 0.1, 0.4), W('two', 0.6, 0.9)];
  const e = env(1, [[0.1, 0.4, -10], [0.6, 0.9, -10]]);
  assert.deepEqual(planPace(words, [0.1, 0.9], e, { ...opts, ends: false }).cuts, []);
});

test('never cuts into a word onset', () => {
  // A soft onset at 0.50 s sits inside the quiet run.
  const words = [W('so', 0.1, 0.2), W('then', 0.5, 0.8)];
  const e = env(1, [[0.1, 0.2, -10], [0.6, 0.8, -10]]);
  const plan = planPace(words, [0.1, 0.8], e, { ...opts, ends: false });
  assert.ok(plan.cuts.length >= 1);
  for (const c of plan.cuts) assert.ok(c.e <= 0.46 + 1e-9 || c.s >= 0.6, `cut ${c.s}-${c.e} touches the onset window`);
});

test('trims dead air at the head and tail of a clip to a breath', () => {
  const words = [W('hello', 0.45, 0.9), W('there', 0.9, 2.4)];
  const e = env(3, [[0.4, 2.5, -10]]);
  const plan = planPace(words, [0, 3], e, opts);
  const head = plan.cuts.find((c) => c.kind === 'head')!;
  const tail = plan.cuts.find((c) => c.kind === 'tail')!;
  near(head.s, 0); near(head.e, 0.34);
  near(tail.s, 2.56); near(tail.e, 3);
  assert.deepEqual(planPace(words, [0, 3], e, { ...opts, ends: false }).cuts, []);
});

test('bridges short noise spikes inside a pause', () => {
  const words = [W('a', 0.0, 0.2), W('b', 1.0, 1.3)];
  const e = env(1.3, [[0, 0.2, -10], [0.5, 0.53, -12], [1.0, 1.3, -10]]);
  const plan = planPace(words, [0, 1.3], e, { ...opts, ends: false });
  assert.equal(plan.cuts.length, 1);
  near(plan.cuts[0]!.s, 0.26); near(plan.cuts[0]!.e, 0.9);
});

test('falls back to word gaps when the audio has no contrast', () => {
  const words = [W('one', 0.1, 1.0), W('two', 1.6, 2.0)];
  const flat: Envelope = { hop: 0.01, db: Array.from({ length: 210 }, (_, k) => -20 + (k % 2)) };
  const plan = planPace(words, [0.1, 2.0], flat, { ...opts, ends: false });
  assert.equal(plan.basis, 'words');
  assert.equal(plan.cuts.length, 1);
  near(plan.cuts[0]!.s, 1.06); near(plan.cuts[0]!.e, 1.54);
  // No envelope at all: the same.
  assert.equal(planPace(words, [0.1, 2.0], undefined, { ...opts, ends: false }).basis, 'words');
});

test('removes stutters and restarted phrases, keeping the final take', () => {
  const stut = [W('I', 0, 0.1), W('I', 0.15, 0.25), W('think', 0.3, 0.6)];
  assert.deepEqual(findStutters(stut).map((s) => s.w), ['I']);
  const restart = [W('the', 0, 0.1), W('first', 0.1, 0.3), W('problem', 0.3, 0.6), W('the', 0.7, 0.8), W('first', 0.8, 1.0), W('problem', 1.0, 1.3), W('is', 1.3, 1.4)];
  const plan = planPace(restart, [0, 1.4], undefined, { ...opts, ends: false });
  const r = plan.cuts.find((c) => c.kind === 'retake')!;
  near(r.s, 0); assert.ok(r.e <= 0.7 && r.e >= 0.6);
  assert.match(r.why, /the first problem/);
});

test('removes a sentence that is restarted by the next one', () => {
  const t = (txt: string, s0: number) => txt.split(' ').map((w, i) => W(w, s0 + i * 0.3, s0 + i * 0.3 + 0.25));
  const words = [...t('The first problem is tokens.', 0), ...t('The first problem is that it takes tokens.', 2)];
  const re = findRetakes(words);
  assert.equal(re.length, 1);
  near(re[0]!.s, 0); assert.ok(re[0]!.e <= 2);
  const plan = planPace(words, [0, 4.5], undefined, { ...opts, ends: false });
  assert.ok(plan.cuts.some((c) => c.kind === 'retake' && c.s <= 0.01 && c.e >= 1.2));
});

test('fillers are cut unless disabled', () => {
  const words = [W('so', 0, 0.2), W('um', 0.25, 0.45), W('yes', 0.5, 0.8)];
  assert.ok(planPace(words, [0, 0.8], undefined, { ...opts, ends: false }).cuts.some((c) => c.kind === 'filler'));
  assert.ok(!planPace(words, [0, 0.8], undefined, { ...opts, ends: false, fillers: false }).cuts.some((c) => c.kind === 'filler'));
});

test('cuts never overlap and stay inside the clip range', () => {
  const words = [W('um', 0.3, 0.5), W('hi', 1.0, 1.2), W('hi', 1.25, 1.4), W('there', 1.5, 1.8)];
  const e = env(2.5, [[0.3, 0.5, -10], [1.0, 1.8, -10]]);
  const cuts = planPace(words, [0.2, 2.2], e, opts).cuts;
  for (let i = 0; i < cuts.length; i++) {
    assert.ok(cuts[i]!.s >= 0.2 - 1e-9 && cuts[i]!.e <= 2.2 + 1e-9);
    if (i) assert.ok(cuts[i]!.s >= cuts[i - 1]!.e);
  }
});

test('computeEnvelope measures RMS level per hop', () => {
  const sr = 16000;
  const x = new Float32Array(sr);
  for (let i = 0; i < sr / 2; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / sr);
  const e = computeEnvelope(x, sr, 0.01);
  assert.equal(e.db.length, 100);
  near(e.db[10]!, -9.03, 0.2);
  assert.ok(e.db[80]! < -90);
  const lv = envelopeLevels(e);
  assert.ok(lv.speech > lv.thr && lv.thr > lv.noise);
});

test('a take ends at its last word: sound without words after it is cut, not kept as flashes', () => {
  // "…all over the world." ends 1.6 s; a dropped line 2.2-3.3 s and the phone tapped to stop at 3.85-4.1 s.
  const words = [W('the', 1.0, 1.2), W('world.', 1.2, 1.6)];
  const e = env(4.3, [[1.0, 1.6, -10], [2.2, 3.3, -14], [3.85, 4.1, -12]]);
  const plan = planPace(words, [0.9, 4.3], e, opts);
  const tail = plan.cuts.find((c) => c.kind === 'tail')!;
  assert.ok(tail.s < 1.8 && tail.e === 4.3, JSON.stringify(plan.cuts));
  assert.match(tail.why, /take ends after "world\."/);
});

test('no piece under half a second is left between two cuts', () => {
  // A take opens on a short word ("Here,") between dead air and a pause: the pause is given back, not the word cut.
  const words = [W('Here,', 0.23, 0.36), W('there', 0.68, 0.9), W('are', 0.9, 1.2), W('new', 1.2, 1.5)];
  const e = env(1.6, [[0.2, 0.37, -10], [0.68, 1.5, -10]]);
  const plan = planPace(words, [0, 1.6], e, opts);
  const kept: [number, number][] = [];
  let t = 0;
  for (const c of plan.cuts) { if (c.s > t) kept.push([t, c.s]); t = c.e; }
  if (t < 1.6) kept.push([t, 1.6]);
  for (const [s, k] of kept) assert.ok(k - s >= 0.5 || s === 0 || k === 1.6, `kept ${s}-${k}`);
  assert.ok(!plan.cuts.some((c) => c.kind === 'pause' && c.s < 0.68 && c.e > 0.36), 'the pause after "Here," stays');
});

test('a first word timed in the silence before the voice: the take starts at the voice', () => {
  // whisper.cpp timed "Here," 0.53-0.89 s (p 0.17) on a take whose voice starts at 0.90 s: the 0.4 s of silence went.
  const words = [W('Here,', 0.53, 0.89), W('there', 0.99, 1.39), W('are', 1.39, 1.69)];
  const e = env(2, [[0.9, 1.7, -10]]);
  const plan = planPace(words, [0.13, 2], e, opts);
  const head = plan.cuts.find((c) => c.kind === 'head')!;
  assert.ok(head, 'a head cut');
  assert.ok(head.e >= 0.78 && head.e <= 0.86 + 1e-9, `the take starts at ${head.e}, not a breath before the voice`);
  // A word that starts on its sound keeps its own time.
  const e2 = env(2, [[0.53, 1.7, -10]]);
  near(planPace(words, [0.13, 2], e2, opts).cuts.find((c) => c.kind === 'head')!.e, 0.43);
});

test('words timed in the silence before their voice are moved to it; others keep their time', () => {
  const words = [W('Here,', 0.53, 0.89), W('there', 0.99, 1.39), W('are', 1.39, 1.69), W('new', 2.2, 2.5)];
  // Voice 0.90-1.70; "new" said 2.20-2.50 right where it is timed.
  const e = env(3, [[0.9, 1.7, -10], [2.2, 2.5, -10]]);
  const out = retimeToVoice(words, e);
  near(out[0]!.s, 0.9, 0.011);
  assert.ok(out[0]!.e <= out[1]!.s + 1e-9, 'still in order');
  assert.deepEqual(out.slice(1), words.slice(1));
  // A word whose voice starts after the next word's time is not moved onto it: "so" stays, "then" moves to 0.70.
  const far = retimeToVoice([W('so', 0.2, 0.3), W('then', 0.4, 0.6)], env(1, [[0.7, 0.9, -10]]));
  assert.deepEqual(far[0], W('so', 0.2, 0.3));
  near(far[1]!.s, 0.7, 0.011);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPace, findRetakes, openingGreeting, landsAfter, levelTakes, applyOps, emptyTimeline, type Envelope, type Word } from '../src/index.ts';

function env(dur: number, spans: [number, number, number][], base = -65): Envelope {
  const n = Math.round(dur / 0.01);
  const db = Array.from({ length: n }, () => base);
  for (const [a, b, v] of spans) for (let k = Math.round(a / 0.01); k < Math.round(b / 0.01) && k < n; k++) db[k] = v;
  return { hop: 0.01, db };
}
const W = (w: string, s: number, e: number, p?: number): Word => ({ w, s, e, ...(p !== undefined && { p }) });
/** Words of `txt` from `s0`, 0.3 s apart. */
const say = (txt: string, s0: number, p?: number) => txt.split(' ').map((w, i) => W(w, s0 + i * 0.3, s0 + i * 0.3 + 0.25, p));
const opts = { maxPause: 0.25, breath: 0.06 };

test('best take: the last take is kept unless an earlier one is clearly cleaner', () => {
  // A speaker redoes a line because the first was wrong: keep the last.
  const redo = [...say('The first problem is tokens.', 0), ...say('The first problem is that it burns tokens.', 2)];
  const r1 = findRetakes(redo);
  assert.equal(r1.length, 1);
  assert.ok(r1[0]!.s < 0.01 && !r1[0]!.why, 'the first take goes');
  // The last take trails off unfinished and is mumbled: the editor keeps the clean first take.
  const trail = [...say('The first problem is that it burns tokens.', 0), ...say('The first problem is', 3, 0.3)];
  const r2 = findRetakes(trail);
  assert.equal(r2.length, 1);
  assert.ok(r2[0]!.s >= 3 - 1e-9, 'the trailing last take goes');
  assert.match(r2[0]!.why!, /kept take 1 of 2: the last trails off/);
  // Three takes of one line: one is kept, two go, never two kept.
  const three = [...say('So the first problem is tokens.', 0), ...say('So the first problem is', 2), ...say('So the first problem is the tokens.', 4.5)];
  assert.equal(findRetakes(three).length, 2);
});

test('best take hears energy: a flat last take loses to a lively earlier one', () => {
  const words = [...say('This changed how I edit videos.', 0), ...say('This changed how I edit videos.', 3)];
  const e = env(5, [[0, 2, -12], [3, 5, -18]]);
  const peak = (w: Word) => Math.max(...e.db.slice(Math.floor(w.s / 0.01), Math.ceil(w.e / 0.01)));
  const r = findRetakes(words, peak);
  assert.equal(r.length, 1);
  assert.ok(r[0]!.s >= 3 - 1e-9);
  assert.match(r[0]!.why!, /6 dB less energy/);
});

test('a key line lands: a pause after a number or a question keeps a beat, others are tightened', () => {
  const words = [W('It', 0, 0.2), W('saves', 0.25, 0.5), W('36%.', 0.55, 0.9), W('Why?', 1.8, 2.1), W('Because', 3.0, 3.4), W('panels', 3.45, 3.8), W('help.', 3.85, 4.1), W('Done', 5, 5.3)];
  assert.ok(landsAfter(words, 2) && landsAfter(words, 3) && !landsAfter(words, 6));
  const e = env(5.3, words.map((w) => [w.s, w.e, -12] as [number, number, number]));
  const plain = planPace(words, [0, 5.3], e, { ...opts, ends: false }).cuts.filter((c) => c.kind === 'pause');
  const landed = planPace(words, [0, 5.3], e, { ...opts, ends: false, land: 0.4 }).cuts.filter((c) => c.kind === 'pause');
  const kept = (cuts: typeof plain, s: number, e2: number) => (e2 - s) - cuts.filter((c) => c.s >= s - 1e-6 && c.e <= e2 + 1e-6).reduce((a, c) => a + c.e - c.s, 0);
  assert.ok(kept(plain, 0.9, 1.8) < 0.2, 'without land the beat after "36%." is tightened to a breath');
  assert.ok(Math.abs(kept(landed, 0.9, 1.8) - 0.4) < 0.05, `the beat after "36%." stays ~0.4 s (${kept(landed, 0.9, 1.8)})`);
  assert.ok(Math.abs(kept(landed, 2.1, 3.0) - 0.4) < 0.05, 'and after the question');
  assert.ok(kept(landed, 4.1, 5) < 0.2, 'an ordinary sentence end is still tight');
  // Re-planning the landed cut finds nothing new to cut there: the pause already is the beat.
  const again = [W('It', 0, 0.2), W('saves', 0.25, 0.5), W('36%.', 0.55, 0.9), W('Why?', 1.3, 1.6)];
  assert.ok(!planPace(again, [0, 1.6], env(1.6, again.map((w) => [w.s, w.e, -12] as [number, number, number])), { ...opts, ends: false, land: 0.4 }).cuts.length);
});

test('an opening greeting is cut, an introduction or content is not', () => {
  assert.ok(openingGreeting([...say('Hey guys, welcome back to my channel.', 0), ...say('Today we fix tokens.', 3)]));
  assert.ok(openingGreeting([...say("What's up everyone.", 0), ...say('Tokens.', 2)]));
  assert.equal(openingGreeting([...say("Hi, I'm Poojak.", 0), ...say('Tokens.', 2)]), undefined);
  assert.equal(openingGreeting([...say('Hey, this tool saves tokens.', 0), ...say('Watch.', 2)]), undefined);
  assert.equal(openingGreeting(say('Hey guys.', 0)), undefined, 'never the only sentence');
  const words = [...say('Hey guys, welcome back.', 0), ...say('Tokens cost money.', 1.5)];
  const cut = planPace(words, [0, 2.5], undefined, { ...opts, ends: false, greetings: true }).cuts.find((c) => c.kind === 'greeting');
  assert.ok(cut && cut.s <= 0 + 1e-9 && cut.e > 1.4 && cut.e < 1.5, JSON.stringify(cut));
  assert.ok(!planPace(words, [0, 2.5], undefined, { ...opts, ends: false }).cuts.some((c) => c.kind === 'greeting'), 'off unless asked');
});

test('levelling: takes meet at one speech level, small differences are left alone', () => {
  const words = { a: say('one two three four five', 0), b: say('one two three four five', 0), c: say('one two three four five', 0) };
  const at = (db: number) => env(2, [[0, 1.5, db]]);
  const t = levelTakes([{ src: 'a', in: 0, out: 2 }, { src: 'b', in: 0, out: 2 }, { src: 'c', in: 0, out: 2 }], words, { a: at(-14), b: at(-18), c: at(-14.5) });
  const g = Object.fromEntries(t.map((x) => [x.src, x.gainDb]));
  assert.deepEqual(g, { a: 0, b: 3.5, c: 0 }, 'the quiet take comes up to the others; half a dB is inaudible');
  assert.equal(levelTakes([{ src: 'a', in: 0, out: 2 }], words, { a: at(-14) }).length, 0, 'one take has nothing to match');
  const big = levelTakes([{ src: 'a', in: 0, out: 2 }, { src: 'b', in: 0, out: 2 }, { src: 'c', in: 0, out: 2 }], words, { a: at(-10), b: at(-30), c: at(-10) });
  assert.equal(big.find((x) => x.src === 'b')!.gainDb, 6, 'never more than 6 dB');
  // As an op: clip gain on the clips of each take.
  const tl = emptyTimeline('9:16', 30);
  const assets = Object.fromEntries(['a', 'b'].map((id) => [id, { id, kind: 'video', path: `${id}.mp4`, dur: 2, w: 1080, h: 1920, fps: 30, audio: true } as never]));
  const ops = [{ op: 'add', src: 'a', in: 0, out: 2 }, { op: 'add', src: 'b', in: 0, out: 2 }, { op: 'level' }];
  const res = applyOps(tl, ops, { transcripts: { a: words.a, b: words.b }, assets, envelopes: { a: at(-14), b: at(-18) } });
  assert.deepEqual(res.tl.clips.map((c) => c.vol), [0.794, 1.259]);
  assert.match(res.notes.at(-1)!, /level 2 takes .*a -2 dB, b \+2 dB/);
});

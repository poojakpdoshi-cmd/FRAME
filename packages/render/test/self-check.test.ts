import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, type TlWord } from '../../core/src/index.ts';
import { judge, settleFindings, cutFindings, dropoutFindings, CLEAN_EDGES_OP, type CheckFinding } from '../src/self-check.ts';
import { editorialFindings } from '../src/editorial-qa.ts';
import { paginate } from '../../motion/src/captions.ts';
import { underWhite, luminance } from '../../motion/src/kit.ts';

const contrastWithWhite = (hex: string) => 1.05 / (luminance(hex) + 0.05);

test('the verdict keeps defects, counts what the style does on purpose and keeps a few advisories', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 30));
  tl.layout = [{ at: 6, until: 16, kind: 'split', shift: 0.3, ease: 0.3 }];
  const f = (code: string, severity: CheckFinding['severity'], at?: [number, number], fixOps?: Record<string, unknown>[]): CheckFinding => ({ code, severity, msg: `${code} here`, ...(at && { at }), ...(fixOps && { fixOps }) });
  const v = judge([
    f('clipped-word', 'defect', [3, 4], [{ op: 'trim', clip: 'c1', in: 0.5 }]),
    f('clipped-word', 'defect', [3, 4], [{ op: 'trim', clip: 'c1', in: 0.5 }]),
    f('low-contrast-text', 'defect', [20, 22]),
    f('competing-text', 'advisory', [6, 16]), f('competing-text', 'advisory', [20, 24]),
    f('colour-mismatch', 'advisory', [15.6, 16.6]), f('colour-mismatch', 'advisory', [25, 26]),
    f('contrast-not-measured', 'advisory'),
    ...['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((c) => f(c, 'advisory')),
    f('note', 'info'),
  ], tl, { intended: { 'competing-text': 'panels over captions on purpose' } });
  assert.equal(v.verdict, 'fix');
  assert.equal(v.ok, 0);
  assert.deepEqual(v.defects.map((d) => d.code), ['clipped-word', 'low-contrast-text'], 'one copy of a defect seen twice');
  assert.equal(v.fixable, 1);
  assert.deepEqual(v.fixOps, [{ op: 'trim', clip: 'c1', in: 0.5 }]);
  assert.deepEqual(v.intended['competing-text'], { n: 2, why: 'panels over captions on purpose' });
  assert.equal(v.intended['colour-mismatch']!.n, 1, 'a colour jump where the split ends is the layout, the other one is not');
  assert.equal(v.advisories.length, 5);
  assert.ok(v.advisories.some((a) => a.code === 'colour-mismatch'));
  assert.ok(!v.advisories.some((a) => a.code === 'contrast-not-measured'), 'what measures nothing goes last');
  assert.equal(v.more, 3);
  assert.equal(judge([f('competing-text', 'advisory')], tl, {}).verdict, 'ready');
});

test('a shot that shows the camera starting or stopping is a defect FRAME can fix; a held frame is not', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0.2, 5), newClip(tl, 'v2', 0.9, 4), newClip(tl, 'v3', 0, 0.5), newClip(tl, 'v4', 1, 6.5));
  (tl.clips[2] as { hold?: number }).hold = 0.8;
  const edges = { v1: { head: 0.9, tail: 9, headMove: 0.2, tailMove: 0 }, v2: { head: 0.9, tail: 9, headMove: 0.2, tailMove: 0 }, v3: { head: 0.8, tail: 9, headMove: 0.2, tailMove: 0 }, v4: { head: 0, tail: 6, headMove: 0, tailMove: 0.3 } };
  const out = settleFindings(tl, edges);
  assert.deepEqual(out.map((x) => [x.code, x.msg.split(' ')[0]]), [['camera-settling', 'c1'], ['camera-stopping', 'c4']]);
  assert.deepEqual(out[0]!.at, [0, 0.7]);
  assert.deepEqual(out[0]!.fixOps, [CLEAN_EDGES_OP]);
  assert.ok(Math.abs(out[1]!.at![1] - out[1]!.at![0] - 0.5) < 0.011, 'the last 0.5 s of c4 shows the camera being stopped');
});

test('a J-cut does not clip the word its sound starts before the picture', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 3), newClip(tl, 'v2', 0.93, 3));
  const sources = { v2: [{ w: 'problem', s: 0.74, e: 0.98 }, { w: 'is', s: 1.05, e: 1.2 }] } as never;
  const clipped = async () => (await editorialFindings(tl, [], new Map(), { sources })).findings.filter((x) => x.code === 'clipped-word');
  assert.equal((await clipped()).length, 1, 'without the J-cut the in point cuts "problem"');
  tl.clips[1]!.jcut = 0.93;
  assert.equal((await clipped()).length, 0, 'the J-cut plays "problem" whole before the picture');
});

test('a caption page that would flash for under 0.3 s joins a neighbour', () => {
  const tl = emptyTimeline('9:16', 30);
  const c = { ...tl.captions, maxWords: 3 };
  // Paged by three words, "by up" would get a page of its own ("to" cannot end one) for 0.2 s.
  const say: [string, number, number][] = [['It', 0, 0.2], ['will', 0.22, 0.4], ['decrease.', 0.42, 0.9], ['token', 1.0, 1.2], ['usage,', 1.22, 1.5], ['by', 1.52, 1.6], ['up', 1.62, 1.7], ['to', 1.72, 1.8], ['36%.', 1.82, 2.4]];
  const words = say.map(([w, s, e], i) => ({ w, s, e, src: 'v1', i, k: 0 })) as TlWord[];
  const pages = paginate(words, c, 40);
  for (const pg of pages) assert.ok(pg.words.length < 2 || pg.e - pg.s >= 0.3, `"${pg.words.map((w) => w.w).join(' ')}" for ${(pg.e - pg.s).toFixed(2)} s`);
  assert.ok(pages.some((pg) => pg.words.map((w) => w.w).join(' ') === 'by up to 36%.'));
  assert.deepEqual(pages.flatMap((pg) => pg.words.map((w) => w.w)), say.map(([w]) => w), 'every word still shown once, in order');
});

test('a button too bright for white text is darkened just enough; others keep their colour', () => {
  assert.ok(contrastWithWhite('#2BD576') < 3.2);
  const d = underWhite('#2BD576');
  assert.notEqual(d, '#2BD576');
  assert.ok(contrastWithWhite(d) >= 3.2 && contrastWithWhite(d) < 4, `${d}: ${contrastWithWhite(d).toFixed(2)}:1`);
  for (const ok of ['#4C8DFF', '#FF4D4D', '#121722']) assert.equal(underWhite(ok), ok);
});

test('a shot too short to see is a defect; a long stretch with no word is an advisory', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 5), newClip(tl, 'v1', 6, 6.3), newClip(tl, 'v2', 0, 4));
  const words = [{ w: 'one', s: 0.2, e: 0.5 }, { w: 'two', s: 0.7, e: 1 }, { w: 'three', s: 2.2, e: 2.5 }, { w: 'four', s: 2.6, e: 2.9 }];
  const out = cutFindings(tl, words);
  const flash = out.filter((f) => f.code === 'flash-shot');
  assert.equal(flash.length, 1);
  assert.equal(flash[0]!.severity, 'defect');
  assert.deepEqual(flash[0]!.at, [5, 5.3]);
  const air = out.filter((f) => f.code === 'dead-air');
  assert.deepEqual(air.map((f) => f.at), [[1, 2.2]]);
  assert.equal(air[0]!.severity, 'advisory');
  // One shot alone is the whole edit, however short.
  const one = emptyTimeline('9:16', 30);
  one.clips.push(newClip(one, 'v1', 0, 0.3));
  assert.equal(cutFindings(one, []).length, 0);
});

test('a flashing page too wide to join a neighbour whole takes the last words of the page before it', () => {
  const tl = emptyTimeline('9:16', 30);
  const c = { ...tl.captions, maxWords: 4 };
  // "comes up on GitHub." is said in a quarter second after a pause, right before the question.
  const say: [string, number, number][] = [['or', 8, 8.2], ['some', 8.22, 8.4], ['kamaal', 8.42, 8.65], ['project', 8.7, 8.9], ['comes', 9.29, 9.35], ['up', 9.36, 9.4], ['on', 9.41, 9.45], ['GitHub.', 9.46, 9.53], ['But', 9.56, 9.7], ['who', 9.72, 9.9], ['tracks', 9.92, 10.2], ['them?', 10.22, 10.5]];
  const words = say.map(([w, s, e], i) => ({ w, s, e, src: 'v1', i, k: 0 })) as TlWord[];
  const pages = paginate(words, c, 14);
  for (const pg of pages) assert.ok(pg.words.length < 2 || pg.e - pg.s >= 0.3, `"${pg.words.map((w) => w.w).join(' ')}" for ${(pg.e - pg.s).toFixed(2)} s`);
  assert.ok(pages.some((pg) => pg.words.map((w) => w.w).join(' ') === 'project comes up on GitHub.'), pages.map((pg) => pg.words.map((w) => w.w).join(' ')).join(' | '));
  assert.deepEqual(pages.flatMap((pg) => pg.words.map((w) => w.w)), say.map(([w]) => w));
});

test('a hole of digital silence in the rendered sound is a defect; room tone and the ends are not', () => {
  const hop = 0.02;
  const level = (spans: [number, number, number][], dur = 4) => Array.from({ length: Math.round(dur / hop) }, (_, k) => spans.find(([a, b]) => k * hop >= a - 1e-9 && k * hop < b - 1e-9)?.[2] ?? -20);
  // Speech, then a take that opens 0.26 s inside its audio's lead: nothing at all, then its room, then the voice.
  const hole = dropoutFindings(level([[1.0, 1.26, -Infinity], [1.26, 1.6, -55]]), hop);
  assert.equal(hole.length, 1);
  assert.equal(hole[0]!.code, 'audio-dropout');
  assert.equal(hole[0]!.severity, 'defect');
  assert.deepEqual(hole[0]!.at, [1, 1.26]);
  // A quiet room (-60 dB), a silent first and last moment, and a 40 ms tick are no hole.
  assert.deepEqual(dropoutFindings(level([[1.0, 1.4, -60], [0, 0.2, -Infinity], [3.85, 4, -Infinity], [2.0, 2.04, -Infinity]]), hop), []);
});

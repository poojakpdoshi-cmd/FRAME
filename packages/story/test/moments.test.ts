import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMoments } from '../src/moments.ts';

/** Words from a sentence list, 0.3 s per word, 0.2 s between sentences. */
function words(...sents: string[]) {
  const out: { w: string; s: number; e: number }[] = [];
  let t = 0;
  for (const s of sents) {
    for (const w of s.split(' ')) { out.push({ w, s: t, e: t + 0.25 }); t += 0.3; }
    t += 0.2;
  }
  return out;
}
const reel = words(
  'People are editing professional style videos using Claude Code, but I see two major problems in it.',
  'The first problem is that it is taking too much token usage.',
  'The second problem is that only Claude have the better intelligence.',
  'Antigravity and Codex both have made my video trash.',
  'It will decrease your token usage by up to 36% and it has 39 total skills.',
  'Just follow me and comment FRAME.',
);
const at = (ms: ReturnType<typeof findMoments>, kind: string) => ms.filter((m) => m.kind === kind).map((m) => m.word);

test('finds the hook, new points, numbers, turns, claims and the call to action, each with a reason', () => {
  const ms = findMoments({ words: reel });
  assert.deepEqual(at(ms, 'hook'), ['People']);
  assert.deepEqual(at(ms, 'topic'), ['The', 'The']);
  assert.ok(ms.find((m) => m.kind === 'topic')!.why.includes('The first problem'));
  assert.deepEqual(at(ms, 'number'), ['two', '36%', '39']);
  assert.deepEqual(at(ms, 'contrast'), ['but']);
  assert.ok(at(ms, 'claim').includes('trash'));
  assert.ok(at(ms, 'claim').includes('only'));
  assert.deepEqual(at(ms, 'cta'), ['follow']);
  for (const m of ms) {
    assert.ok(m.why.length > 5, `reason for ${m.kind}`);
    assert.ok(m.strength > 0 && m.strength <= 1);
    assert.ok(m.end >= m.t);
  }
  // In time order.
  for (let i = 1; i < ms.length; i++) assert.ok(ms[i]!.t >= ms[i - 1]!.t);
});

test('stressed words come from the voice level relative to the words around them', () => {
  const ws = words('this is a really important point that we make today');
  const level = (k: number) => (ws[k]!.w === 'important' ? -4 : -12);
  const ms = findMoments({ words: ws, level });
  const s = ms.filter((m) => m.kind === 'stress');
  assert.deepEqual(s.map((m) => m.word), ['important']);
  assert.match(s[0]!.why, /\+8(\.0)? dB/);
  // Without levels there are no stress moments.
  assert.equal(findMoments({ words: ws }).filter((m) => m.kind === 'stress').length, 0);
});

test('key terms of the style count as stressed when they are said a little louder', () => {
  const ws = words('we use frame to edit with codex every day');
  const level = (k: number) => (ws[k]!.w === 'codex' ? -10.5 : -12);
  const ms = findMoments({ words: ws, level, keyTerms: ['Codex'] });
  assert.deepEqual(ms.filter((m) => m.kind === 'stress').map((m) => m.word), ['codex']);
});

test('the first sentence is never a new point, and an empty transcript has no moments', () => {
  const ms = findMoments({ words: words('The first thing to know is simple.') });
  assert.equal(ms.filter((m) => m.kind === 'topic').length, 0);
  assert.deepEqual(findMoments({ words: [] }), []);
});

test('a reveal and a conclusion are new points; plain follow-on sentences are not', () => {
  const ms = findMoments({ words: words('Agents edit badly.', 'Just to fix this I developed FRAME a free tool.', 'It is fast and small.', 'So now anyone can edit videos.') });
  const t = ms.filter((m) => m.kind === 'topic');
  assert.deepEqual(t.map((m) => m.word), ['Just', 'So']);
  assert.match(t[0]!.why, /^reveal/);
  assert.match(t[1]!.why, /^conclusion/);
});

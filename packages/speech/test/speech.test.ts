import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { parseWhisperCppJson, parseSubtitles, parseTranscriptJson, makeTranscript } from '../src/transcript.ts';
import { findPython } from '../src/engines.ts';
import { transliterate, transliterateWord } from '../src/hinglish.ts';
import { sentences, roughCut, searchSentences, speechStats } from '../src/analyze.ts';
import type { Word } from '../../core/src/index.ts';

/**
 * Hand-built fixture that follows the documented structure of whisper.cpp `-ojf`
 * output (segments with millisecond `offsets` and per-token entries). It is NOT a
 * captured run; it exercises the token -> word merging logic.
 */
const WCPP = {
  result: { language: 'en' },
  transcription: [
    {
      timestamps: { from: '00:00:00,000', to: '00:00:02,000' },
      offsets: { from: 0, to: 2000 },
      text: ' Generative AI rocks.',
      tokens: [
        { text: '[_BEG_]', offsets: { from: 0, to: 0 }, id: 50364, p: 0.9 },
        { text: ' Gener', offsets: { from: 100, to: 400 }, id: 1, p: 0.8 },
        { text: 'ative', offsets: { from: 400, to: 700 }, id: 2, p: 0.9 },
        { text: ' AI', offsets: { from: 760, to: 1000 }, id: 3, p: 0.95 },
        { text: ' rocks', offsets: { from: 1100, to: 1500 }, id: 4, p: 0.7 },
        { text: '.', offsets: { from: 1500, to: 1520 }, id: 5, p: 0.99 },
        { text: '[_TT_100]', offsets: { from: 2000, to: 2000 }, id: 50464, p: 0.5 },
      ],
    },
    { timestamps: { from: '00:00:02,000', to: '00:00:03,000' }, offsets: { from: 2000, to: 3000 }, text: ' Bye now' },
  ],
};

test('whisper.cpp -ojf: tokens merge into words; special tokens skipped; fallback marks approx', () => {
  const r = parseWhisperCppJson(WCPP);
  assert.equal(r.lang, 'en');
  assert.deepEqual(
    r.words.slice(0, 3).map((w) => [w.w, w.s, w.e]),
    [
      ['Generative', 0.1, 0.7],
      ['AI', 0.76, 1.0],
      ['rocks.', 1.1, 1.52],
    ],
  );
  assert.equal(r.words[3]!.w, 'Bye');
  assert.ok(r.approx, 'segment without tokens -> approximate timing');
});

test('SRT and VTT import produce ordered approximate words', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello world\n\n2\n00:00:02,500 --> 00:00:04,000\n<i>Second</i> line here\n';
  const w = parseSubtitles(srt);
  assert.deepEqual(w.map((x) => x.w), ['Hello', 'world', 'Second', 'line', 'here']);
  assert.ok(w[0]!.s === 1 && w[4]!.e <= 4);
  const vtt = 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi there\n';
  assert.deepEqual(parseSubtitles(vtt).map((x) => x.w), ['Hi', 'there']);
});

test('JSON import accepts words[] and segments[] (faster-whisper/openai dumps)', () => {
  const a = parseTranscriptJson(JSON.stringify({ words: [{ word: 'a', start: 0, end: 0.2 }] }));
  assert.equal(a.words[0]!.w, 'a');
  const b = parseTranscriptJson(JSON.stringify({ language: 'hi', segments: [{ start: 0, end: 1, text: 'x', words: [{ word: ' x', start: 0.1, end: 0.5 }] }] }));
  assert.equal(b.lang, 'hi');
  assert.equal(b.words[0]!.s, 0.1);
});

test('makeTranscript enforces monotonic non-overlapping words', () => {
  const t = makeTranscript('x', 'en', [
    { w: 'b', s: 1, e: 2 },
    { w: 'a', s: 0, e: 1.5 },
  ]);
  assert.deepEqual(t.words.map((w) => w.w), ['a', 'b']);
  assert.ok(t.words[0]!.e <= t.words[1]!.s);
});

test('Hinglish: Devanagari -> romanized with schwa deletion', () => {
  const cases: Record<string, string> = { नमस्ते: 'namaste', आज: 'aaj', हम: 'ham', करना: 'karna', बात: 'baat', दोस्तों: 'doston', अच्छा: 'accha', ज़िंदगी: 'zindagi' };
  for (const [dev, lat] of Object.entries(cases)) assert.equal(transliterateWord(dev), lat, dev);
  assert.equal(transliterate('AI बहुत powerful है'), 'AI bahut powerful hai');
});

const W = (text: string, start = 0, step = 0.4): Word[] => text.split(' ').map((w, i) => ({ w, s: start + i * step, e: start + i * step + 0.3 }));

test('sentences, stats, rough cut to target, search', () => {
  const words = [...W('Hook sentence that matters most.'), ...W('Um this is filler talk.', 3), ...W('Generative AI can create images, videos, audio, and code.', 6), ...W('Bye for now.', 12)];
  assert.equal(sentences(words).length, 4);
  const st = speechStats(words);
  assert.equal(st.fillers, 1);
  const rc = roughCut(words, { target: 6.5, maxGap: 0.3, pad: 0.05, dropFillers: true, keepFirst: true });
  assert.ok(rc.kept.includes(0), 'hook kept');
  assert.ok(rc.kept.includes(2), 'dense list sentence kept');
  assert.ok(!rc.kept.includes(1), 'filler sentence dropped');
  assert.ok(rc.est <= 6.5 * 1.1);
  const hits = searchSentences(words, 'artificial intelligence pictures');
  assert.match(hits[0]!.text, /Generative AI/);
});

test('findPython ignores non-runnable WindowsApps store stub binaries', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-py-stub-'));
  const fakeWinApps = path.join(tmp, 'WindowsApps');
  await fsp.mkdir(fakeWinApps, { recursive: true });
  await fsp.writeFile(path.join(fakeWinApps, process.platform === 'win32' ? 'python.exe' : 'python3'), '');
  const prevPath = process.env.PATH;
  const prevPy = process.env.FRAME_PYTHON;
  const prevFramePy = process.env.FRAME_PYTHON;
  const prevHome = process.env.FRAME_HOME;
  try {
    delete process.env.FRAME_PYTHON;
    delete process.env.FRAME_PYTHON;
    process.env.FRAME_HOME = tmp;
    process.env.PATH = fakeWinApps;
    assert.equal(await findPython(), undefined);
  } finally {
    if (prevPath === undefined) delete process.env.PATH; else process.env.PATH = prevPath;
    if (prevPy === undefined) delete process.env.FRAME_PYTHON; else process.env.FRAME_PYTHON = prevPy;
    if (prevFramePy === undefined) delete process.env.FRAME_PYTHON; else process.env.FRAME_PYTHON = prevFramePy;
    if (prevHome === undefined) delete process.env.FRAME_HOME; else process.env.FRAME_HOME = prevHome;
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('whisper.cpp tokens that split a multibyte character are joined before decoding (Devanagari, Gujarati…)', () => {
  // whisper.cpp writes each token's raw bytes; one 3-byte Devanagari character can span two tokens.
  const w1 = Buffer.from(' राजगुरु', 'utf8'), w2a = Buffer.from(' कं', 'utf8'), w2b = Buffer.from('ठ', 'utf8'); // ठ ends in byte 0xA0
  const tok = (b: Buffer, from: number, to: number) => [Buffer.from('{"text":"'), b, Buffer.from(`","offsets":{"from":${from},"to":${to}},"p":0.9}`)];
  const json = Buffer.concat([
    Buffer.from('{"result":{"language":"hi"},"transcription":[{"offsets":{"from":0,"to":2000},"text":"'), w1, w2a, w2b, Buffer.from('","tokens":['),
    ...tok(w1.subarray(0, 5), 0, 400), Buffer.from(','), ...tok(w1.subarray(5), 400, 1000), Buffer.from(','),
    ...tok(w2a, 1000, 1500), Buffer.from(','), ...tok(w2b, 1500, 2000), Buffer.from(']}]}'),
  ]);
  const r = parseWhisperCppJson(json);
  assert.deepEqual(r.words.map((w) => w.w), ['राजगुरु', 'कंठ']);
  assert.equal(r.lang, 'hi');
  assert.ok(r.words.every((w) => !w.w.includes('\uFFFD')));
});

test('whisper.cpp words clamped to the segment end are placed on their own; the measured words keep their times', () => {
  // Shape of a real take: whisper.cpp could not place the last four words and put them all at the segment end.
  const t = (text: string, from: number, to: number) => ({ text, offsets: { from, to }, p: 0.9 });
  const measured = [t(' Google', 5530, 6250), t(' has', 6250, 6640), t(' a', 6770, 6870), t(' new', 6870, 7340), t(' tool', 7340, 7720),
    t(' or', 8220, 8300), t(' some', 8280, 8660), t(' cool', 8660, 9180), t(' project', 9230, 9960)];
  const clamped = [t(' comes', 10000, 10000), t(' up', 10000, 10000), t(' on', 10000, 10000), t(' GitHub', 10000, 10000), t('.', 10000, 10000)];
  const r = parseWhisperCppJson({ transcription: [
    { offsets: { from: 5000, to: 10000 }, text: ' Google has a new tool or some cool project comes up on GitHub.', tokens: [...measured, ...clamped] },
    { offsets: { from: 10000, to: 12000 }, text: ' But who', tokens: [t(' But', 10600, 10800), t(' who', 10800, 11100)] },
  ] });
  assert.equal(r.approx, false);
  assert.deepEqual(r.words.slice(0, 9).map((w) => w.s), [5.53, 6.25, 6.77, 6.87, 7.34, 8.22, 8.28, 8.66, 9.23]);
  const tail = r.words.slice(9, 13);
  assert.deepEqual(tail.map((w) => w.w), ['comes', 'up', 'on', 'GitHub.']);
  assert.ok(tail[0]!.s >= 9.96 && tail[3]!.e <= 10.6, JSON.stringify(tail));
  assert.ok(tail.every((w, i) => i === 0 || w.s > tail[i - 1]!.s));
  assert.equal(r.words[13]!.s, 10.6);
});

test('a segment mostly clamped to its end is still spread whole and marked approximate', () => {
  const t = (text: string, from: number, to: number) => ({ text, offsets: { from, to } });
  const r = parseWhisperCppJson({ transcription: [{ offsets: { from: 0, to: 3000 }, text: ' a b c d',
    tokens: [t(' a', 100, 400), t(' b', 3000, 3000), t(' c', 3000, 3000), t(' d', 3000, 3000)] }] });
  assert.equal(r.approx, true);
});

test('Indic words keep their vowel signs through keyword extraction (combining marks are part of the word)', async () => {
  const { keywords } = await import('../src/analyze.ts');
  const text = 'राज गुरु सिलेक्सन मा फॉर्मल जोडी सिलेक्सन जोडी जोडी सिलेक्सन';
  const words = text.split(' ').map((w, i) => ({ w, s: i * 0.5, e: i * 0.5 + 0.4 }));
  const ks = keywords(words, 3).map((k) => k.k);
  assert.ok(ks.includes('सिलेक्सन') && ks.includes('जोडी'), JSON.stringify(ks));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Asset } from '../../core/src/project.ts';
import type { Transcript } from '../../speech/src/transcript.ts';
import { makeTranscript } from '../../speech/src/transcript.ts';
import { onPictureClock } from '../src/api.ts';

const asset = (alead: number): Asset => ({ id: 'v2', kind: 'video', path: 'take.mp4', name: 'take.mp4', hash: 'h', dur: 13.9, audio: true, alead, size: 1, added: '' });
const old = (engine = 'whisper.cpp'): Transcript => ({ v: 1, engine, lang: 'en', approx: false, createdAt: '', words: [{ w: 'Here,', s: 0.23, e: 0.59 }, { w: 'there', s: 0.69, e: 1.09 }] });

test('a transcript made on the audio clock moves onto the picture clock by the audio lead', async () => {
  const tr = await onPictureClock(old(), asset(0.298));
  assert.equal(tr!.clock, 'picture');
  assert.deepEqual(tr!.words.map((w) => [w.s, w.e]), [[0.528, 0.888], [0.988, 1.388]]);
});

test('picture-clock transcripts, imported subtitles and lead-free takes are left as they are', async () => {
  const fresh = makeTranscript('whisper.cpp', 'en', old().words);
  assert.equal(fresh.clock, 'picture');
  assert.equal(await onPictureClock(fresh, asset(0.298)), fresh);
  const subs = old('import');
  assert.equal(await onPictureClock(subs, asset(0.298)), subs);
  const none = old();
  assert.equal(await onPictureClock(none, asset(0)), none);
});

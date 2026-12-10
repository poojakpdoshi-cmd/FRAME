import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, existsSync, utimesSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzePcmEvidence, AUDIO_INTEL_SR } from '../src/audio-intel.ts';
import { sweepStaleProfiles } from '../src/chrome.ts';

/** Mono PCM from [from, to, kind, dBFS] spans: room noise everywhere, a voiced tone where `kind` is 'voice'. */
function pcm(dur: number, spans: [number, number, 'noise' | 'voice', number][]): Float32Array {
  const x = new Float32Array(Math.round(dur * AUDIO_INTEL_SR));
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (const [a, b, kind, db] of spans) {
    const amp = 10 ** (db / 20);
    for (let i = Math.round(a * AUDIO_INTEL_SR); i < Math.min(x.length, Math.round(b * AUDIO_INTEL_SR)); i++) {
      const t = i / AUDIO_INTEL_SR;
      x[i] = kind === 'noise' ? amp * Math.sqrt(3) * rnd() : amp * Math.SQRT2 * (0.6 * Math.sin(2 * Math.PI * 180 * t) + 0.3 * Math.sin(2 * Math.PI * 360 * t) + 0.1 * Math.sin(2 * Math.PI * 720 * t)) * (0.8 + 0.2 * Math.sin(2 * Math.PI * 4 * t));
    }
  }
  return x;
}

test('speech the transcript missed is not a change of room; a real jump in room noise still is', () => {
  const x = pcm(8, [
    [0, 8, 'noise', -60],
    [1, 2, 'voice', -14], // transcribed
    [2.5, 3.5, 'voice', -15], // said, but missing from the transcript
    [4, 5, 'voice', -14], // transcribed
    [6, 6.5, 'voice', -14], // transcribed
    [6.9, 8, 'noise', -38], // the next take was recorded with a fan on
  ]);
  const words = [{ w: 'one', s: 1, e: 2 }, { w: 'two', s: 4, e: 5 }, { w: 'three', s: 6, e: 6.5 }];
  const ev = analyzePcmEvidence(x, { file: 'buffer', words });
  const at = ev.discontinuities.map((d) => d.t);
  assert.ok(!at.some((t) => t > 2.2 && t < 3.8), `no jump reported for the untranscribed speech: ${JSON.stringify(ev.discontinuities)}`);
  assert.ok(ev.discontinuities.some((d) => d.t > 5 && d.deltaDb > 15), `the fan is reported: ${JSON.stringify(ev.discontinuities)}`);
});

test('browser profiles left behind a day ago are swept, recent ones are left', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'sweep-'));
  try {
    const old = path.join(tmp, 'frame-chrome-old'), fresh = path.join(tmp, 'frame-chrome-new'), other = path.join(tmp, 'not-ours');
    for (const d of [old, fresh, other]) mkdirSync(path.join(d, 'Default'), { recursive: true });
    const dayAgo = (Date.now() - 25 * 3600e3) / 1000;
    utimesSync(old, dayAgo, dayAgo);
    utimesSync(other, dayAgo, dayAgo);
    assert.equal(sweepStaleProfiles(tmp), 1);
    assert.ok(!existsSync(old) && existsSync(fresh) && existsSync(other));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { audioLead, extractSpeechWav, ffmpeg, ffmpegInfo, probe } from '../src/ffmpeg.ts';
import { audioEnvelope } from '../src/speaker.ts';

test('the audio lead is read from the stream start times', () => {
  assert.equal(audioLead('0.298000', '0.000000'), 0.298);
  assert.equal(audioLead('1.064000', '1.000000'), 0.064);
  assert.equal(audioLead('0.002', '0'), 0, 'a few ms is no lead');
  assert.equal(audioLead(undefined, undefined), 0);
});

test('audio that starts after the picture is decoded on the picture clock', async (t) => {
  let ff: string;
  try { ff = (await ffmpegInfo()).ffmpeg; } catch { t.skip('no ffmpeg'); return; }
  const dir = mkdtempSync(path.join(os.tmpdir(), 'frame-clock-'));
  try {
    // A phone-like take: 2 s of picture, a tone that starts 0.6 s into the audio stream, and that stream 0.3 s late.
    const file = path.join(dir, 'late.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=gray:s=64x64:r=30:d=2', '-itsoffset', '0.3', '-f', 'lavfi', '-i', 'aevalsrc=if(gte(t\\,0.6)\\,0.5*sin(2*PI*440*t)\\,0):s=48000:d=1.7',
      '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', file] });
    const pr = await probe(file);
    assert.ok(pr.alead !== undefined && pr.alead > 0.25 && pr.alead < 0.36, `lead ${pr.alead}`);
    const onset = (env: number[]) => env.findIndex((db) => db > -30) * 0.05;
    // The tone is heard 0.9 s into the take: the speech wav and the envelope must both say so, not 0.6 s.
    const wav = await extractSpeechWav(file, path.join(dir, 'a.wav'));
    const fromWav = onset(await audioEnvelope(ff, wav, 0.05));
    const fromFile = onset(await audioEnvelope(ff, file, 0.05));
    assert.ok(Math.abs(fromWav - 0.9) <= 0.06, `wav onset ${fromWav}`);
    assert.ok(Math.abs(fromFile - 0.9) <= 0.06, `file onset ${fromFile}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

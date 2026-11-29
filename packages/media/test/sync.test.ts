import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ffmpeg, ffmpegInfo } from '../src/ffmpeg.ts';
import { pcm, syncOffset } from '../src/sync.ts';

// A "performance": irregular bursts (speech-like onsets). Camera B starts 1.37 s later and records at a lower gain with
// its own room noise; a separate recorder starts 0.42 s earlier. Unrelated noise must abstain.
const SRC = "aevalsrc='0.6*sin(2*PI*(180+40*sin(3*t))*t)*gt(sin(2*PI*1.7*t)+sin(2*PI*0.53*t+1)+0.4*sin(2*PI*3.1*t),0.6)':s=48000:d=40";
test('audio sync: recovers known offsets to within a millisecond, gain-independent; abstains on unrelated audio', { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-sync-'));
  try {
    const ff = (await ffmpegInfo()).ffmpeg;
    const master = path.join(dir, 'a.wav'), camB = path.join(dir, 'b.wav'), rec = path.join(dir, 'c.wav'), other = path.join(dir, 'd.wav');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', SRC, master] });
    // B: starts 1.37 s into the performance (so t_a = t_b + 1.37), quieter, with noise.
    await ffmpeg({ args: ['-i', master, '-f', 'lavfi', '-i', 'anoisesrc=d=40:a=0.03:seed=3', '-filter_complex', '[0:a]atrim=start=1.37,asetpts=PTS-STARTPTS,volume=0.25[x];[x][1:a]amix=inputs=2:normalize=0[o]', '-map', '[o]', '-t', '30', camB] });
    // C: started 0.42 s before A (so t_a = t_c - 0.42).
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-i', master, '-filter_complex', '[0:a]atrim=end=0.42[s];[s][1:a]concat=n=2:v=0:a=1[o]', '-map', '[o]', '-t', '35', rec] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'anoisesrc=d=30:a=0.3:seed=9:color=pink', other] });
    const [a, b, c, d] = await Promise.all([master, camB, rec, other].map((f) => pcm(ff, f)));
    const rb = syncOffset(a!, b!), rc = syncOffset(a!, c!), rd = syncOffset(a!, d!);
    assert.ok(rb.offset !== undefined && Math.abs(rb.offset - 1.37) <= 0.001, JSON.stringify(rb));
    assert.ok(rc.offset !== undefined && Math.abs(rc.offset + 0.42) <= 0.001, JSON.stringify(rc));
    assert.ok(rb.confidence >= 0.35 && rc.confidence >= 0.35);
    assert.ok(rd.abstain && rd.offset === undefined, `unrelated audio must abstain: ${JSON.stringify(rd)}`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

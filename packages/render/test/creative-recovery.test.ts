import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { emptyTimeline, newClip, visualSceneSchema } from '../../core/src/index.ts';
import { textSampleTimes, designFindings } from '../src/design-qa.ts';
import { layerVisibleAt } from '../src/footage-qa.ts';
import { planSpeech, speechChunkArgs, SR } from '../src/audio.ts';
import { ffmpeg, ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { pcm, fineOffset, SYNC_RATE } from '../../media/src/sync.ts';
import { runBinary } from '../../media/src/exec.ts';
import { reviewSampleTimes } from '../src/review-sampling.ts';

test('late reveals, fade-outs and layer intervals are inspected only while visible', () => {
  const layer = { start: 1, end: 9.8, keys: [{ t: 0, o: 0 }, { t: 7, o: 0 }, { t: 7.4, o: 1 }, { t: 8, o: 1 }, { t: 8.4, o: 0 }] };
  const samples = textSampleTimes(layer, 10, 30);
  assert.equal(samples.length, 3);
  for (const t of samples) assert.ok(t > 8.3 && t < 9.1, String(t));
  assert.equal(layerVisibleAt(layer, .9), false);
  assert.equal(layerVisibleAt(layer, 4), false);
  assert.equal(layerVisibleAt(layer, 8.6), true);
  assert.equal(layerVisibleAt(layer, 9.7), false);
  assert.deepEqual(textSampleTimes({ opacity: 0 }, 10, 30), []);
});

test('encoded review samples animation keys and travel intervals with explicit bounded coverage', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 18));
  const sc = visualSceneSchema.parse({ v: 1, at: 0, duration: 18, layers: [{ id: 'movingDot', kind: 'ellipse', x: .3, y: .2, w: .02, h: .02, keys: [{ t: 0, o: 0 }, { t: 3.2, o: 1, x: 0 }, { t: 4.5, x: .25 }, { t: 4.7, o: 0 }] }] });
  assert.ok(sc.ok);
  tl.scenes = [{ id: 'scene', spec: sc.value }];
  const full = reviewSampleTimes(tl, [], 64);
  assert.ok(full.timestamps.includes(3.85), JSON.stringify(full));
  assert.ok(full.timestamps.includes(4.5));
  const limited = reviewSampleTimes(tl, [], 3);
  assert.equal(limited.timestamps.length, 3);
  assert.equal(limited.coverage.limited, true);
});

test('repeated artwork prompts criticism without a hardcoded palette mutation', async () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 20));
  tl.scenes = Array.from({ length: 4 }, (_, i) => {
    const parsed = visualSceneSchema.parse({ v: 1, at: i * 4, duration: 3, layers: [{ id: 'panel', kind: 'rect', x: .4, y: .2, w: .6, h: .1, fill: '#DEAE55' }] });
    assert.ok(parsed.ok);
    return { id: `scene${i}`, spec: parsed.value };
  });
  const finding = (await designFindings(tl, [], new Map())).find((f) => f.code === 'template-repetition');
  assert.ok(finding);
  assert.equal(finding.fixOps, undefined);
});

test('timestamped audio gaps survive seek, rendering and QA decoding', { timeout: 60_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-gap-recovery-'));
  try {
    const ff = (await ffmpegInfo()).ffmpeg;
    const whole = path.join(dir, 'whole.mkv'), src = path.join(dir, 'gap.mkv'), out = path.join(dir, 'stem.wav');
    // The gap is made in the packets, by stream copy: re-encoding after dropping frames (aselect) is timestamped by
    // sample count on some FFmpeg versions (8.0), which closes the gap and leaves nothing to test.
    await ffmpeg({ args: ['-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*(180+35*sin(3*t))*t)':s=48000:d=4:n=1024", '-c:a', 'pcm_s16le', whole] });
    await ffmpeg({ args: ['-i', whole, '-c', 'copy', '-bsf:a', "noise=drop='between(pts*tb,0.05,0.35)'", src] });
    const probe = await runBinary((await ffmpegInfo()).ffprobe, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', src]);
    const pts = probe.toString().trim().split(/\s+/).map(Number);
    assert.ok(pts.some((t, i) => i > 0 && t - pts[i - 1]! > 0.25), `the fixture has a 0.3 s timestamp gap (${pts.slice(0, 6).join(' ')} ...)`);
    const full = await pcm(ff, src, 4);
    const seek = await pcm(ff, src, 3, .12);
    assert.ok(Math.abs(fineOffset(seek, full.subarray(Math.round(.12 * SYNC_RATE)), .4).offset) < .002);
    const chunk = planSpeech([{ path: src, hash: 'gap-fixture', in: .12, out: 3.12, speed: 1, vol: 1, n: 3 * SR, x: 0 }])[0]!;
    await ffmpeg({ args: speechChunkArgs(chunk, out).args });
    const rendered = await pcm(ff, out, 3);
    const alignment = fineOffset(rendered, seek, .3);
    assert.ok(Math.abs(alignment.offset) < .002, JSON.stringify(alignment));
    const gap = rendered.subarray(0, Math.round(.15 * SYNC_RATE));
    assert.ok(gap.every((v) => Math.abs(v) < .0001), 'missing source samples must remain silence, not advance the next word');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { emptyTimeline, newClip, layout, parseKeys } from '../../core/src/index.ts';
import { unitArgs, planUnits } from '../src/graph.ts';
import { clipAudio } from '../src/audio.ts';

// A held clip shows one frame (at `hold`) for its whole length while its own sound plays (in..out).
test('a held picture reads one frame at its hold time, loops it for the clip, and keeps the clip sound', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 0.24, { hold: 0.8 }), newClip(tl, 'v1', 0.8, 3));
  const placed = layout(tl);
  const media = { v1: { path: 'in.mp4', kind: 'video' as const, hash: 'h', audio: true, dur: 5 } };
  const { args, graph } = unitArgs(tl, planUnits(placed)[0]!, media, { vcodec: 'libx264', preset: 'fast', crf: 18, scale: 1 }, placed, 'o.mp4', undefined, undefined);
  const ss = args.flatMap((a, i) => (a === '-ss' ? [args[i + 1]] : []));
  assert.deepEqual(ss, ['0.8'], 'the picture is read at the steady frame, not at in');
  assert.match(graph, /\[0:v\]setpts=PTS-STARTPTS,trim=end_frame=1,loop=loop=-1:size=1/);
  assert.match(graph, /trim=end_frame=7,/, 'held for the clip length (0.24 s = 7 frames)');
  const a = clipAudio(placed, media, 30);
  assert.equal(a[0]!.path, 'in.mp4', 'the held clip is heard');
  assert.equal(a[0]!.in, 0);
  assert.equal(a[0]!.out, 0.24);
});

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const count = (file: string) => spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file]).stdout.toString().trim();

// A unit that comes out short makes everything after it play ahead of the sound. Both of these did.
test('ffmpeg: a frozen last frame and gated motion blur render every planned frame', { skip: !hasFfmpeg }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-hold-'));
  try {
    // A container 1-2 frames longer than its video stream, like phone footage: the audio runs past the picture.
    const src = path.join(dir, 'in.mp4');
    assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=2', '-f', 'lavfi', '-i', 'sine=d=2.06', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]).status, 0);
    const media = { v1: { path: src, kind: 'video' as const, hash: 'h', audio: true, dur: 2.06 } };
    const tl = emptyTimeline('9:16', 30);
    const F = 1 / 30;
    tl.clips.push(
      newClip(tl, 'v1', 2.06 - F, 2.06, { freeze: 0.5, mute: true }),
      newClip(tl, 'v1', 0, 1, { fx: [{ type: 'kf', keys: parseKeys('0:s=1;0.3:s=1;0.5:s=1.2,e=out;1:s=1.2') }, { type: 'mblur', frames: 3 }] }),
    );
    const placed = layout(tl);
    const units = planUnits(placed);
    assert.equal(units.length, 2);
    units.forEach((u, k) => {
      const out = path.join(dir, `u${k}.mp4`);
      const { args, graph } = unitArgs(tl, u, media, { vcodec: 'libx264', preset: 'ultrafast', crf: 35, scale: 0.25 }, placed, out, undefined, undefined);
      if (k === 1) assert.doesNotMatch(graph, /tmix=[^,;[]*:enable=/, 'tmix is never gated itself (it drops frames)');
      const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]);
      assert.equal(r.status, 0, r.stderr.toString());
      assert.equal(count(out), String(u.frames), `unit ${k}`);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

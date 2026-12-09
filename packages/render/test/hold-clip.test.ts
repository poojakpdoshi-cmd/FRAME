import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, layout } from '../../core/src/index.ts';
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

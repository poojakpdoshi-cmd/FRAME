/** Identical PCM segment, old prefix decode vs seeking directly to the measured region. */
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { ffmpeg, ffmpegInfo } from '../../packages/media/src/ffmpeg.ts';
import { pcm, SYNC_RATE } from '../../packages/media/src/sync.ts';
const dir = process.argv[2];
if (!dir) throw new Error('usage: node bench/phase16/inspection.ts <new work folder>');
fs.mkdirSync(dir, { recursive: true });
const src = path.join(dir, 'source.wav');
await ffmpeg({ args: ['-f', 'lavfi', '-i', 'anoisesrc=d=900:r=8000:c=pink:seed=16:amplitude=0.1', '-c:a', 'pcm_s16le', src] });
const bin = (await ffmpegInfo()).ffmpeg, start = 890, seconds = 6;
let t = performance.now(); const old = await pcm(bin, src, start + seconds); const oldMs = performance.now() - t;
t = performance.now(); const next = await pcm(bin, src, seconds, start); const newMs = performance.now() - t;
const target = old.subarray(start * SYNC_RATE);
const equal = target.length === next.length && target.every((v, i) => v === next[i]);
console.log(JSON.stringify({ sourceSeconds: 900, measuredSpan: [start, start + seconds], prefix: { ms: oldMs, decodedBytes: old.byteLength }, seek: { ms: newMs, decodedBytes: next.byteLength }, byteIdentical: equal, note: 'isolated PCM retrieval, not end-to-end quality or production-time evidence' }, null, 2));
if (!equal) process.exitCode = 1;

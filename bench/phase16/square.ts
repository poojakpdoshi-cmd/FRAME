/** Synthetic labelled speaker turn: compare actual encoded visibility using each checkout's planner. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ffmpeg, ffmpegInfo } from '../../packages/media/src/ffmpeg.ts';
import { runBinary } from '../../packages/media/src/exec.ts';
const dir = process.argv[2], baseline = process.argv[3];
if (!dir || !baseline) throw new Error('usage: node bench/phase16/square.ts <new evidence folder> <phase15 checkout>');
fs.mkdirSync(dir, { recursive: true });
const source = path.join(dir, 'known-turn.mp4');
await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x304050:s=320x180:r=30:d=7', '-f', 'lavfi', '-i', 'color=c=red:s=16x40:r=30:d=7', '-filter_complex', "[0][1]overlay=x='if(lt(t,4),56,248)':y=40[v]", '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source] });
const results = [];
for (const [name, repo] of [['phase15', path.resolve(baseline)], ['phase16', process.cwd()]]) {
  const api = await import(pathToFileURL(path.join(repo!, 'packages/engine/src/api.ts')).href);
  const { buildPlan, compilePlan } = await import(pathToFileURL(path.join(repo!, 'packages/story/src/plan.ts')).href);
  const project = path.join(dir, name!), ctx = { project, mediaRoots: [dir], detail: 'debug' };
  await api.importMedia(ctx, { paths: [source] });
  await api.edit(ctx, { ratio: '1:1', ops: [{ op: 'keep', src: 'v1', ranges: [[0, 7]] }, { op: 'captions', style: 'none' }] });
  const analysis = { asset: { w: 320, h: 180, dur: 7, audio: false }, capabilities: {}, provenance: [], observed: { shots: [], silences: [], quality: [] }, inferred: { moments: [], quietRegions: [], reframe: [{ aspect: '1:1', subject: 'active speaker', crop: { w: 0.5625, h: 1 }, keys: [{ t: 0, cx: 0.28125, cy: 0.5 }, { t: 3.5, cx: 0.28125, cy: 0.5 }, { t: 4, cx: 0.71875, cy: 0.5 }], subjectInside: 1, basis: 'synthetic labelled speaker turn at 4 s, no face-model claim' }] } };
  const plan = buildPlan({ asset: 'v1', dur: 7, ratio: '1:1', task: 'informative', words: [], library: [], baseRev: 1, analysis });
  const { ops } = compilePlan({ ...plan, items: plan.items.filter((i: any) => i.kind === 'reframe') }, (id: string) => id, { ranges: [[0, 7]] });
  await api.edit(ctx, { ops });
  const file = path.join(project, 'square.mp4');
  const rendered = await api.render(ctx, { out: file, preview: true, wait: 120 });
  if (rendered.state !== 'done') throw new Error('square render failed');
  const bin = (await ffmpegInfo()).ffmpeg;
  const samples = [];
  for (const t of [1, 4.25, 5, 6]) {
    const px = await runBinary(bin, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=108:108,format=rgb24', '-f', 'rawvideo', '-'], { maxBytes: 108 * 108 * 3 + 64 });
    let redPixels = 0;
    for (let i = 0; i + 2 < px.length; i += 3) if (px[i]! > 150 && px[i + 1]! < 80 && px[i + 2]! < 80) redPixels++;
    samples.push({ t, redPixels, markerVisible: redPixels > 10 });
  }
  results.push({ name, file, samples, source: 'synthetic marker, measured encoded pixels; not real face tracking' });
}
console.log(JSON.stringify({ results }, null, 2));

/**
 * Phase 8.6: compare two FRAME versions on your own unedited reel, end to end, for blind human review.
 *
 *   node bench/phase8/compare-reel.ts --clip my-reel.mp4 --a ../frame-p7 --b . --out ./reel-test \
 *        [--srt my-reel.srt] [--genre informative] [--target 45] [--min 30]
 *
 * Runs bench/phase7/production-eval.ts once per version (separate processes, same request), then writes for
 * reviewers: `review/<name>-X.mp4`, `review/<name>-Y.mp4` (complete renders), `review/<name>-XY.mp4` (side by
 * side, same timing, order randomized), `review/form.csv` (rubric to fill) — and, outside `review/`,
 * `key.json` (which version is X/Y) and both versions' measurements. Nothing leaves the machine.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : d; };
const clip = path.resolve(arg('--clip')!), out = path.resolve(arg('--out', './reel-test')!), rootA = path.resolve(arg('--a')!), rootB = path.resolve(arg('--b', '.')!);
if (!fs.existsSync(clip)) throw new Error(`clip not found: ${clip}`);
const name = path.basename(clip).replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_');
const seg = path.join(out, 'segments'), review = path.join(out, 'review');
fs.mkdirSync(seg, { recursive: true }); fs.mkdirSync(review, { recursive: true });
fs.copyFileSync(clip, path.join(seg, `${name}${path.extname(clip)}`));
if (arg('--srt')) fs.copyFileSync(path.resolve(arg('--srt')!), path.join(seg, `${name}.srt`));
const request = { genre: arg('--genre', 'informative'), constraints: { target: Number(arg('--target', '45')), min: Number(arg('--min', '30')), ratio: '9:16', captions: true } };
fs.writeFileSync(path.join(seg, 'requests.json'), JSON.stringify({ [`${name}${path.extname(clip)}`]: request }, null, 1));

const runner = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../phase7/production-eval.ts');
for (const [label, root] of [['a', rootA], ['b', rootB]] as const) {
  console.error(`producing with ${label} (${root}) …`);
  const r = spawnSync(process.execPath, [runner, '--root', root, '--label', label, '--segments', seg, '--out', out], { stdio: ['ignore', 'ignore', 'inherit'], env: process.env });
  if (r.status !== 0) throw new Error(`version ${label} failed (exit ${r.status})`);
}
const flip = randomInt(2) === 1, X = flip ? 'b' : 'a', Y = flip ? 'a' : 'b';
const render = (l: string) => path.join(out, `${name}-${l}`, 'renders', 'reel.mp4');
fs.copyFileSync(render(X), path.join(review, `${name}-X.mp4`)); fs.copyFileSync(render(Y), path.join(review, `${name}-Y.mp4`));
// Side by side at 540×960 each, padded to the longer one; audio from X only (play Y alone to hear it).
spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', render(X), '-i', render(Y), '-filter_complex',
  '[0:v]scale=540:960:force_original_aspect_ratio=decrease,pad=540:960:(ow-iw)/2:(oh-ih)/2,setsar=1[x];[1:v]scale=540:960:force_original_aspect_ratio=decrease,pad=540:960:(ow-iw)/2:(oh-ih)/2,setsar=1[y];[x][y]hstack=inputs=2:shortest=0[v]',
  '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-crf', '23', '-preset', 'veryfast', '-c:a', 'aac', path.join(review, `${name}-XY.mp4`)], { stdio: 'inherit' });
fs.writeFileSync(path.join(review, 'form.csv'), ['reviewer,clip,version,editorial (1-5),visual (1-5),captions (1-5),pacing (1-5),audio (1-5),effects (1-5),preferred (X/Y/same),notes',
  `,${name},X,,,,,,,,`, `,${name},Y,,,,,,,,`].join('\n') + '\n');
fs.writeFileSync(path.join(out, 'key.json'), JSON.stringify({ [name]: { X: X === 'a' ? rootA : rootB, Y: Y === 'a' ? rootA : rootB } }, null, 1));
console.log(`Review package: ${review}\n  ${name}-X.mp4, ${name}-Y.mp4, ${name}-XY.mp4, form.csv (rubric: docs/phase-6/RUBRIC.md)\nKey (keep away from reviewers): ${path.join(out, 'key.json')}\nMeasurements: ${out}/production-eval-a.json, production-eval-b.json`);

/**
 * Phase 15 long-form workload: the multi-source fixture scaled to a long main recording; one production to final,
 * then a chapter revision. Prints stage times, render-unit reuse, compact payload sizes and disk use.
 *   FRAME_MODELS=<none> node bench/phase15/workload.ts --dir <work> --main <seconds>
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import * as api from '../../packages/engine/src/api.ts';
import { produce } from '../../packages/engine/src/production.ts';
import { ffmpeg } from '../../packages/media/src/ffmpeg.ts';
import { buildFixture } from './fixture.ts';
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : ''; };
const dir = path.resolve(arg('--dir')), M = Number(arg('--main') || 280);
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const ctx = { project: dir, detail: 'minimal' as const };
const t0 = Date.now();
const fx = await buildFixture(path.join(dir, 'src'), ffmpeg, { mainSeconds: M });
const order = ['outro', 'main', 'ambient', 'intro', 'angle'];
const imp = await api.importMedia(ctx, { paths: order.map((k) => fx.files[k]!) }) as { assets: { id: string }[] };
const id = Object.fromEntries(order.map((k, i) => [k, imp.assets[i]!.id]));
for (const [k, w] of Object.entries(fx.transcripts)) { const f = path.join(dir, `${k}.json`); fs.writeFileSync(f, JSON.stringify({ words: w })); await api.transcribe(ctx, { asset: id[k]!, file: f }); }
const tFix = Date.now();
const r = await produce({ ...ctx, detail: 'debug' }, { action: 'start', id: 'lf', assets: order.map((k) => id[k]!), genre: 'informative', constraints: { ratio: '16:9' }, until: 'final' } as never) as any;
const tProd = Date.now();
const minimal = JSON.stringify(await produce(ctx, { action: 'status', id: 'lf' })).length;
const sizes = Object.fromEntries(await Promise.all(['chapters', 'selection', 'sources', 'longform'].map(async (s) => [s, JSON.stringify(await produce(ctx, { action: 'status', id: 'lf', section: s })).length])));
const ch = await produce(ctx, { action: 'status', id: 'lf', section: 'chapters' }) as any;
const drop = ch.chapters.find((c: any) => c.source === id.main && c.order > 1)?.id;
const t1 = Date.now();
const rv = await produce({ ...ctx, detail: 'debug' }, { action: 'revise', id: 'lf', constraints: { chapters: { drop: [drop] } } as never, until: 'final' }) as any;
const tRev = Date.now();
const out = path.join(dir, 'renders', 'lf.mp4');
const dur = Number(execSync(`ffprobe -v error -show_entries format=duration -of csv=p=0 "${out}"`).toString());
const st = (x: any) => Object.fromEntries(Object.entries(x.stages).map(([k, s]: any) => [k, s.ms ?? null]));
console.log(JSON.stringify({ mainSeconds: M, sourceSeconds: Object.values(fx.files).length, fixtureMs: tFix - t0, productionMs: tProd - tFix, outputSeconds: dur, chapters: ch.chapters.length, stages: st(r), final: r.stages.final.out, revision: { dropped: drop, ms: tRev - t1, recomputed: rv.recomputed, final: rv.stages.final.out, preview: rv.stages.preview.out }, payloadBytes: { statusMinimal: minimal, ...sizes }, diskMB: Math.round(Number(execSync(`du -sm "${dir}"`).toString().split('\t')[0])) }, null, 1));

/**
 * Phase 12 vs Phase 11 comparison (same inputs) (synthetic presenter footage, scripted speech, real capture of FRAME's
 * own setup screen, plus a stock image that must not stand in for the product). Runs one FRAME version end to end.
 *   node bench/phase11/slice-demo.ts --root <repo> --dir <work dir> --shot <genuine.png>
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : ''; };
const root = path.resolve(arg('--root')), dir = path.resolve(arg('--dir')), shot = path.resolve(arg('--shot'));
const api = await import(pathToFileURL(path.join(root, 'packages/engine/src/api.ts')).href);
const { produce } = await import(pathToFileURL(path.join(root, 'packages/engine/src/production.ts')).href);
const { ffmpeg } = await import(pathToFileURL(path.join(root, 'packages/media/src/ffmpeg.ts')).href);
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const ctx = { project: dir, detail: 'debug', mediaRoots: [dir, path.dirname(shot)], outRoots: [dir] };
const talk = path.join(dir, 'talk.mp4'), stock = path.join(dir, 'stock-dashboard.png');
await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=33', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=33', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', talk] });
await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=#e0e7ff:s=1280x720:d=1', '-frames:v', '1', stock] });
await api.importMedia(ctx, { paths: [talk] });
const w = (t: string, s0: number) => t.split(' ').map((x: string, i: number) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.28 }));
const words = [['Most editors waste hours on setup before they cut anything.', 0.3], ['Here you can see the FRAME setup screen listing every missing engine.', 4.5], ['Then you click the install button in the FRAME dashboard.', 9.5], ['Our render time dropped from 40 minutes to 12 minutes.', 13.5], ['First record the screen, then trim the pauses, and finally add captions.', 27], ['That is why FRAME checks the machine before it downloads anything.', 17.5], ['Follow for more editing tools.', 22.5]].flatMap(([t, s]) => w(t as string, s as number));
fs.writeFileSync(path.join(dir, 'w.json'), JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: path.join(dir, 'w.json') });
await api.library(ctx, { action: 'add', paths: [shot], meta: { kind: 'image', title: 'FRAME setup screen', tags: ['frame', 'setup', 'screen', 'engine'], provenance: 'screen-capture', genuine: true, licence: { id: 'owned' } } });
await api.library(ctx, { action: 'add', paths: [stock], meta: { kind: 'image', title: 'dashboard install button', tags: ['dashboard', 'install', 'button', 'frame'], provenance: 'stock', licence: { id: 'CC0-1.0' } } });
const t0 = Date.now();
const r = await produce(ctx, { action: 'start', id: 'reel', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16' }, until: 'final' });
const tl = await (await api.openProject(dir, false)).timeline();
const lib = await api.library(ctx, { action: 'list' });
console.log(JSON.stringify({ ms: Date.now() - t0, scenes: (tl.scenes ?? []).map((e: any) => ({ at: e.spec.at, d: e.spec.duration, layers: e.spec.layers.map((l: any) => l.kind + ':' + l.id) })), plan: (r.report.plan ?? r.plan)?.items?.filter((i: any) => /asset|graphic/.test(i.kind)).map((i: any) => i.reason), broll: tl.broll.map((b: { src: string; d: number; fit: string }) => ({ src: b.src, d: b.d, fit: b.fit })), gfx: tl.gfx.map((g: { preset: string }) => g.preset), captions: tl.captions.style, ask: r.report.ask, decisions: r.report.decisions?.filter((d: string) => /content|supporting|preserve|captions/.test(d)), library: (lib.entries ?? []).map((e: { id: string; title?: string }) => `${e.id}:${e.title}`) }, null, 1));

/**
 * Phase 12 vs Phase 13 on identical inputs: synthetic presenter footage + scripted speech naming two FRAME screens;
 * a local page (loopback) showing FRAME's setup screen; capture authorized for 127.0.0.1. Runs one tree to final.
 *   node bench/phase13/compare.ts --root <repo tree> --dir <work dir>
 */
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : ''; };
const root = path.resolve(arg('--root')), dir = path.resolve(arg('--dir'));
const api = await import(pathToFileURL(path.join(root, 'packages/engine/src/api.ts')).href);
const { produce } = await import(pathToFileURL(path.join(root, 'packages/engine/src/production.ts')).href);
const { ffmpeg } = await import(pathToFileURL(path.join(root, 'packages/media/src/ffmpeg.ts')).href);
const PAGE = '<!doctype html><title>FRAME setup</title><body style="font:28px system-ui;background:#0b1220;color:#e2e8f0;margin:40px"><h1>FRAME setup screen</h1><p>Engines on this machine</p><ul><li>FFmpeg 7.1 — ok</li><li>whisper.cpp — missing engine</li><li>Python semantic models — missing engine</li></ul></body>';
const srv = createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end(PAGE); });
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`;
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const ctx = { project: dir, detail: 'minimal' };
const talk = path.join(dir, 'talk.mp4');
await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=20', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', talk] });
await api.importMedia(ctx, { paths: [talk] });
const w = (t: string, s0: number) => t.split(' ').map((x: string, i: number) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.28 }));
const words = [['Here you can see the FRAME setup screen listing every missing engine.', 0.4], ['Then you click the install button in the FRAME dashboard.', 9], ['That is why FRAME checks the machine before it downloads anything.', 14]].flatMap(([t, s]) => w(t as string, s as number));
fs.writeFileSync(path.join(dir, 'w.json'), JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: path.join(dir, 'w.json') });
const t0 = Date.now();
const r = await produce(ctx, { action: 'start', id: 'reel', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16', capture: { hosts: ['127.0.0.1'], urls: { FRAME: url } } }, until: 'final' });
const ms = Date.now() - t0;
const tl = await (await api.openProject(dir, false)).timeline();
const reqs = await produce(ctx, { action: 'status', id: 'reel', section: 'requirements' }).catch(() => ({ requirements: 'n/a (section not in this version)' }));
srv.close();
console.log(JSON.stringify({ ms, placed: { broll: tl.broll.map((b: { src: string }) => b.src), scenes: (tl.scenes ?? []).map((e: any) => e.spec.layers.filter((l: any) => l.kind === 'image' || l.kind === 'video').map((l: any) => `${l.kind}:${l.asset}`)) }, library: ((await api.library(ctx, { action: 'list' })).entries ?? []).map((e: any) => e.id), ask: r.ask ?? r.report?.ask, requirements: (reqs as any).requirements }, null, 1));

/** Complete synthetic A/V demonstration through MCP. --repo selects a baseline checkout; inputs are shared. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { makeFixture } from '../../tests/fixtures.ts';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : ''; };
const repo = path.resolve(arg('--repo') || '.'), dir = path.resolve(arg('--dir')), inputs = path.resolve(arg('--inputs'));
if (!arg('--dir') || !arg('--inputs')) throw new Error('--dir and --inputs are required');
fs.mkdirSync(dir, { recursive: true });
const { McpServer } = await import(pathToFileURL(path.join(repo, 'packages/mcp/src/server.ts')).href);
const api = await import(pathToFileURL(path.join(repo, 'packages/engine/src/api.ts')).href);
const server = new McpServer({ cwd: dir, allowedRoots: [dir], mediaRoots: [inputs], detail: 'debug' });
let calls = 0;
const call = async (name: string, args: Record<string, unknown>) => {
  calls++;
  const r = await server.callTool({ name, arguments: args });
  const j = JSON.parse((r.content as { text: string }[])[0]!.text);
  if (r.isError) throw new Error(JSON.stringify(j));
  return j;
};
const script = (lines: string[]) => lines.map((text) => ({ words: text.split(' ').map((w) => ({ w })), pause: 0.6 }));
const intro = await makeFixture(path.join(inputs, 'intro'), { w: 640, h: 360, script: script(['Welcome to this editing demonstration.', 'Keep the explanation clear and restrained.']) });
const body = await makeFixture(path.join(inputs, 'body'), { w: 640, h: 360, script: script(['Here you can see the FRAME dashboard and install button.', 'Render time dropped from forty minutes to twelve minutes.', 'Thanks for watching.']) });
// The comparison deliberately uses numeric written tokens with exact per-word TTS placements.
const bodyWords = body.words.map((w) => ({ ...w, w: w.w === 'forty' ? '40' : w.w === 'twelve' ? '12' : w.w }));
const page = createServer((_q, res) => {
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><title>FRAME integration fixture dashboard</title><style>body{background:#101b2b;color:#eff6ff;font:30px system-ui;padding:40px}button{font:inherit;padding:20px;background:#30805c;color:white}p{color:#bccbdf}</style><h1>FRAME dashboard</h1><p>Local integration fixture · synthetic footage</p><p>Install button for the test workflow</p><button onclick="this.textContent=\'Installed\'">Install engine</button><p>Runtime: local · Uploads: disabled</p>');
});
await new Promise<void>((resolve) => page.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${(page.address() as { port: number }).port}/`;
try {
  const im = await call('video_import', { paths: [intro.video, body.video] });
  for (const [k, words] of [intro.words, bodyWords].entries()) {
    const f = path.join(dir, `words-${k}.json`); fs.writeFileSync(f, JSON.stringify({ words }));
    await call('video_transcribe', { asset: im.assets[k].id, file: f });
  }
  const start = Date.now();
  const result = await call('video_plan', { mode: 'produce', action: 'start', id: 'demo', assets: im.assets.map((a: { id: string }) => a.id), genre: 'informative', constraints: { ratio: '16:9', order: 'source', product: 'FRAME', zooms: false, capture: { hosts: ['127.0.0.1'], urls: { '*': url } } }, until: 'final' });
  const ms = Date.now() - start;
  const p = await api.openProject(dir, false), tl = await p.timeline();
  const state = JSON.parse(fs.readFileSync(path.join(dir, '.tmep/productions/demo.json'), 'utf8'));
  const summary = { schema: 'frame.phase16-demo/1', repo, synthetic: true, audio: { intro: intro.tts, body: body.tts, timings: 'per-word generated and probed; not ASR evidence' }, productionMs: ms, toolCalls: calls, providerTokens: null, sourceFiles: [intro.video, body.video], file: path.join(dir, 'renders/demo.mp4'), stages: Object.fromEntries(Object.entries(result.stages).map(([k, v]: any) => [k, v.ms])), timeline: { seconds: tl.clips.reduce((s: number, c: any) => s + (c.out-c.in)/c.speed, 0), gfx: tl.gfx.length, scenes: tl.scenes?.length ?? 0, broll: tl.broll.length, captions: tl.captions.style }, requirements: state.acquisition, plan: state.plan?.items.filter((i: any) => /graphic|asset/.test(i.kind)), verification: state.stages.final.out?.verification, critique: state.stages.final.out?.critique };
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ...summary, plan: summary.plan?.map((i: any) => ({ source: i.source, kind: i.kind, reason: i.reason })), critique: summary.critique ? { criteria: summary.critique.criteria.length } : null }, null, 2));
} finally { await new Promise<void>((resolve) => page.close(() => resolve())); }

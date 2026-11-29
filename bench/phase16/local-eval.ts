/** Local creator evaluation, no network operations. Never accesses D:. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : ''; };
if (!arg('--media') || !arg('--out')) throw new Error('usage: node bench/phase16/local-eval.ts --media <folder> --out <new project folder> [--repo <checkout>]');
const media = path.resolve(arg('--media')), out = path.resolve(arg('--out')), repo = path.resolve(arg('--repo') || '.');
if (process.platform === 'win32' && [media, out, repo].some((p) => !/^C:\\/i.test(p))) throw new Error('On Windows, all evaluation paths must be on C:.');
if (fs.existsSync(out) && fs.readdirSync(out).length) throw new Error('Use an empty output project folder to preserve earlier evidence.');
const files = fs.readdirSync(media, { withFileTypes: true }).filter((e) => e.isFile() && /\.(mp4|mov|mkv|webm)$/i.test(e.name)).map((e) => path.join(media, e.name)).sort();
if (!files.length || files.length > 64) throw new Error('Expected 1..64 video files in the media folder.');
fs.mkdirSync(out, { recursive: true });
const { McpServer } = await import(pathToFileURL(path.join(repo, 'packages/mcp/src/server.ts')).href);
const server = new McpServer({ cwd: out, mediaRoots: [media], detail: 'debug' });
let calls = 0;
async function call(name: string, args: Record<string, unknown>) {
  calls++; const r = await server.callTool({ name, arguments: args });
  const j = JSON.parse((r.content as { text: string }[])[0]!.text);
  if (r.isError) throw new Error(JSON.stringify(j));
  return j;
}
const start = Date.now();
const imported = { assets: [] as any[] };
for (let i = 0; i < files.length; i += 50) imported.assets.push(...(await call('video_import', { paths: files.slice(i, i + 50) })).assets);
for (const a of imported.assets) {
  const sidecar = path.join(media, `${path.parse(a.name).name}.words.json`);
  await call('video_transcribe', { asset: a.id, ...(fs.existsSync(sidecar) ? { file: sidecar } : { engine: 'auto' }) });
}
const result = await call('video_plan', { mode: 'produce', action: 'start', id: 'creator', assets: imported.assets.map((a: { id: string }) => a.id), genre: 'informative', constraints: { ratio: '9:16', zooms: false, order: 'source' }, until: 'final' });
fs.writeFileSync(path.join(out, 'evaluation.json'), JSON.stringify({ files, sourceHashes: imported.assets, ms: Date.now() - start, toolCalls: calls, providerTokens: null, result, humanReview: 'pending: watch the complete MP4 with sound; compare against baseline with identical files, transcripts and constraints' }, null, 2));
console.log(path.join(out, 'renders/creator.mp4'));

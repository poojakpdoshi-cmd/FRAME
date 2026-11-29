/** Public MCP integration: non-video-first input, secondary-source opportunities and clip-scoped finish. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';
import { McpServer } from '../packages/mcp/src/server.ts';
import * as api from '../packages/engine/src/api.ts';

test('MCP multi-source production plans graphics and genuine acquisition for secondary sources', { timeout: 240_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p16-creative-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const server = new McpServer({ cwd: dir, detail: 'debug' });
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await server.callTool({ name, arguments: args }) as any;
      assert.ok(!r.isError, JSON.stringify(r)); return JSON.parse(r.content[0].text);
    };
    const files = [path.join(dir, 'one.mp4'), path.join(dir, 'two.mp4'), path.join(dir, 'support.png')];
    for (const [i, file] of files.slice(0, 2).entries()) await ffmpeg({ args: ['-f', 'lavfi', '-i', `testsrc2=s=320x180:r=30:d=9`, '-f', 'lavfi', '-i', `sine=frequency=${300 + i * 123}:sample_rate=48000:duration=9`, '-c:v', 'libx264', '-c:a', 'aac', '-shortest', file] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=0.1', '-frames:v', '1', files[2]!] });
    const im = await call('video_import', { paths: files });
    const said = (t: string, start: number) => t.split(' ').map((w, i) => ({ w, s: start + i * 0.35, e: start + i * 0.35 + 0.3 }));
    const texts = [said('Welcome to this independent lesson.', 0.4), [...said('Our render time dropped from 40 minutes to 12 minutes.', 0.4), ...said('Here you click the FRAME dashboard button.', 5)]];
    for (const [i, words] of texts.entries()) { const file = path.join(dir, `words-${i}.json`); await writeFile(file, JSON.stringify({ words })); await call('video_transcribe', { asset: im.assets[i].id, file }); }
    const r = await call('video_plan', { mode: 'produce', action: 'start', id: 'creative', assets: [im.assets[2].id, im.assets[0].id, im.assets[1].id], genre: 'informative', constraints: { ratio: '16:9', zooms: false, captions: false }, until: 'preview' });
    assert.equal(r.stages.preview.status, 'done');
    const state = JSON.parse(await readFile(path.join(dir, '.tmep/productions/creative.json'), 'utf8'));
    assert.equal(state.asset, im.assets[0].id, 'policy source is a video despite image-first input');
    assert.ok(state.plan.items.some((i: any) => i.source === im.assets[1].id && i.kind === 'graphic'), 'second-source graphics are planned');
    assert.ok(state.acquisition.requirements.some((i: any) => i.source === im.assets[1].id && i.status === 'open'), 'missing genuine secondary-source asset stays actionable');
    const tl = await (await api.openProject(dir, false)).timeline();
    assert.ok((tl.scenes?.length ?? 0) + tl.gfx.length > 0, 'graphics reach the rendered edit');
    assert.ok(tl.clips.every((c) => c.audio?.comp === 'medium'), 'dialogue compression is applied to each source clip');
    assert.equal(tl.captions.style, 'none');
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

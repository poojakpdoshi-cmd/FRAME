import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import * as api from '../packages/engine/src/api.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';
import { McpServer } from '../packages/mcp/src/server.ts';

test('public Inspector verifies an encoded nonzero unit range without whole-timeline duration errors', { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p16-range-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'debug' };
    const src = path.join(dir, 'in.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    await api.edit(ctx, { ratio: '16:9', ops: [{ op: 'keep', src: 'v1', ranges: [[0, 2], [2, 4], [4, 6]] }] });
    const out = path.join(dir, 'segment.mp4');
    const r = await api.render(ctx, { range: [2.4, 3.2], out, preview: true, wait: 120 }) as any;
    assert.equal(r.state, 'done'); assert.deepEqual(r.result.span, [2, 4]);
    const server = new McpServer({ cwd: dir });
    const response = await server.callTool({ name: 'video_inspect', arguments: { what: 'qa', file: out, renderedRange: r.result.span } }) as any;
    assert.ok(!response.isError, JSON.stringify(response));
    const q = JSON.parse(response.content[0].text);
    assert.ok(!q.findings.some((f: any) => /av-sync|dropped-or-duplicated/.test(f.code)), JSON.stringify(q.findings));
    assert.deepEqual(q.critique.scope.range, [2, 4]);
    await assert.rejects(api.inspect(ctx, { what: 'qa', file: out, renderedRange: [4, 2] }), /renderedRange/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

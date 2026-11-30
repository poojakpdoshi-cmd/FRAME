/**
 * Parity checks across MCP server capabilities (tools, resources, prompts, video_help) and executable markdown skills.
 * Ensures zero stale "Planned (Phase ...)" claims or nonexistent tool names appear in any skill file.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '../src/server.ts';
import { TOOLS } from '../src/tools.ts';
import { estimateTokens } from '../../../bench/tokens.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SKILLS_DIR = path.join(ROOT, 'skills');
const VALID_TOOLS = new Set(TOOLS.map((t) => t.name));

test('all skills and INDEX.md are accurate: no Planned claims and only real MCP tool names', async () => {
  const indexText = await fsp.readFile(path.join(SKILLS_DIR, 'INDEX.md'), 'utf8');
  assert.match(indexText, /FRAME Skills Index/);
  for (const tool of VALID_TOOLS) assert.ok(indexText.includes(tool), `INDEX.md missing tool ${tool}`);

  const dirs = (await fsp.readdir(SKILLS_DIR, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.ok(dirs.length >= 21, `expected >= 21 skills (16 updated + 5 new), got ${dirs.length}`);
  for (const name of ['product-demo', 'podcast', 'documentary', 'commercial', 'vlog', 'creative-direction', 'quality-control']) {
    assert.ok(dirs.includes(name), `missing expected skill directory ${name}`);
  }

  for (const file of [path.join(SKILLS_DIR, 'INDEX.md'), ...dirs.map((d) => path.join(SKILLS_DIR, d, 'SKILL.md'))]) {
    const md = await fsp.readFile(file, 'utf8');
    assert.ok(md.startsWith('---'), `${file} missing YAML frontmatter`);
    assert.ok(!/Planned\s*\(Phase/i.test(md), `${file} contains stale "Planned (Phase ...)" claim`);
    assert.ok(!/not yet implemented/i.test(md), `${file} contains stale "not yet implemented" claim`);
    const refs = [...md.matchAll(/`(video_[a-z_]+)`/g)].map((m) => m[1]!);
    for (const r of refs) {
      assert.ok(VALID_TOOLS.has(r), `${file} cites nonexistent MCP tool \`${r}\``);
    }
  }
});

test('MCP resources (frame://skills/*), prompts, and extended video_help topics work end-to-end', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-skills-parity-'));
  const srv = new McpServer({ cwd: dir });
  try {
    const init = (await srv.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } })) as any;
    assert.ok(init.result.capabilities.resources, 'resources capability advertised');
    assert.ok(init.result.capabilities.prompts, 'prompts capability advertised');

    const resList = (await srv.handle({ jsonrpc: '2.0', id: 2, method: 'resources/list' })) as any;
    const uris: string[] = resList.result.resources.map((r: { uri: string }) => r.uri);
    assert.ok(uris.includes('frame://skills/index'));
    assert.ok(uris.includes('frame://skills/product-demo'));
    assert.ok(uris.includes('frame://skills/creative-direction'));

    const idxRead = (await srv.handle({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'frame://skills/index' } })) as any;
    assert.match(idxRead.result.contents[0].text, /product-demo/);
    const badRead = (await srv.handle({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'frame://skills/nonexistent-skill' } })) as any;
    assert.equal(badRead.error.code, -32602);

    const pList = (await srv.handle({ jsonrpc: '2.0', id: 5, method: 'prompts/list' })) as any;
    const pNames = pList.result.prompts.map((p: { name: string }) => p.name);
    for (const reqP of ['produce-reel', 'product-demo', 'podcast-edit', 'review-and-critique']) {
      assert.ok(pNames.includes(reqP), `missing prompt ${reqP}`);
    }
    const pGet = (await srv.handle({ jsonrpc: '2.0', id: 6, method: 'prompts/get', params: { name: 'product-demo', arguments: { product: 'Stitch', url: 'https://example.com' } } })) as any;
    assert.match(pGet.result.messages[0].content.text, /Stitch/);
    assert.match(pGet.result.messages[0].content.text, /what:"review"/);

    for (const topic of ['workflow', 'production', 'direction', 'design', 'motion', 'presets', 'scene']) {
      const h = (await srv.handle({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'video_help', arguments: { topic } } })) as any;
      assert.equal(h.result.isError, undefined, `video_help ${topic} errored`);
      assert.ok(estimateTokens(h.result.content[0].text) < 900, `video_help ${topic} unexpectedly large`);
    }
    const dirHelp = JSON.parse(((await srv.handle({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'video_help', arguments: { topic: 'direction' } } })) as any).result.content[0].text);
    assert.equal(dirHelp.schema, 'frame.direction/2');
    assert.ok(dirHelp.beatKinds.includes('end_card'));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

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

  const dirs = (await fsp.readdir(SKILLS_DIR, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.ok(dirs.length >= 37, `expected >= 37 specialized skills (21 base + 16 deep craft skills), got ${dirs.length}`);
  for (const name of ['product-demo', 'podcast', 'documentary', 'commercial', 'vlog', 'creative-direction', 'quality-control', 'graphic-design', 'visual-hierarchy', 'font-pairing', 'kinetic-typography', 'motion-choreography', 'animation-principles', 'layered-compositions', 'cinematography', 'subject-framing', 'contextual-broll', 'interface-animation', 'creative-transitions', 'sound-design', 'music-intelligence', 'narrative-pacing', 'creative-criticism']) {
    assert.ok(dirs.includes(name), `missing expected skill directory ${name}`);
  }
  const manifest = JSON.parse(await fsp.readFile(path.join(SKILLS_DIR, 'manifest.json'), 'utf8')) as { slug: string; triggers: string[]; summary: string }[];
  assert.deepEqual(manifest.map((x) => x.slug).sort(), dirs, 'skills/manifest.json must match skills/ directories 1-to-1');
  for (const entry of manifest) {
    assert.ok(entry.triggers.length >= 3 && entry.summary.length >= 20, `manifest entry ${entry.slug} lacks triggers or summary`);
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

    // Any connecting agent is routed to the director's method, not straight to the genre-default pipeline
    assert.match(init.result.instructions, /directing-an-edit/);
    assert.ok(pNames.includes('edit-video'), 'missing genre-free edit-video prompt');
    const ev = (await srv.handle({ jsonrpc: '2.0', id: 7, method: 'prompts/get', params: { name: 'edit-video', arguments: { request: 'a calm two-minute documentary about a potter' } } })) as any;
    const evText = ev.result.messages[0].content.text;
    assert.match(evText, /directing-an-edit/);
    assert.match(evText, /what:"review"/);
    assert.match(evText, /a calm two-minute documentary about a potter/);
    for (const name of ['produce-reel', 'product-demo', 'podcast-edit']) {
      const t = ((await srv.handle({ jsonrpc: '2.0', id: 8, method: 'prompts/get', params: { name, arguments: { product: 'X', goal: 'g' } } })) as any).result.messages[0].content.text;
      assert.match(t, /directing-an-edit/, `${name} must start from the method`);
      assert.doesNotMatch(t, /alternation/, `${name} must not prescribe shot alternation`);
    }
    const wf = JSON.parse(((await srv.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'video_help', arguments: { topic: 'workflow' } } })) as any).result.content[0].text);
    assert.match(wf.start, /directing-an-edit/);
    assert.ok(wf.directed.some((s: string) => s.includes('what:"review"')));

    for (const topic of ['workflow', 'skills', 'production', 'direction', 'design', 'motion', 'presets', 'scene']) {
      const h = (await srv.handle({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'video_help', arguments: { topic } } })) as any;
      assert.equal(h.result.isError, undefined, `video_help ${topic} errored`);
      assert.ok(estimateTokens(h.result.content[0].text) < 900, `video_help ${topic} unexpectedly large`);
    }
    const dirHelp = JSON.parse(((await srv.handle({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'video_help', arguments: { topic: 'direction' } } })) as any).result.content[0].text);
    assert.equal(dirHelp.schema, 'frame.direction/2');
    assert.ok(dirHelp.beatKinds.includes('end_card'));

    // Selective skill routing on unfamiliar creative tasks retrieves top 2-3 pertinent skills without loading full library
    const queries: [Record<string, unknown>, string[]][] = [
      [{ need: 'dark mode SaaS changelog kinetic typography reveal with zoomed UI cursor click', max: 3 }, ['interface-animation', 'kinetic-typography', 'product-demo']],
      [{ need: 'sparse observational architectural documentary J-cuts and dialogue room tone', genre: 'documentary', max: 3 }, ['creative-transitions', 'sound-design', 'documentary']],
      [{ need: 'bright minimal founders interview with editorial serif font pairing and negative space', max: 3 }, ['font-pairing', 'graphic-design']],
      [{ need: 'beat-synced commercial highlight edit with speed ramp and music ducking', max: 3 }, ['music-intelligence', 'sound-design', 'commercial']],
    ];
    for (const [args, expectedAny] of queries) {
      const resp = (await srv.handle({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'video_help', arguments: { topic: 'skills', ...args } } })) as any;
      const body = resp.result.content[0].text;
      assert.ok(estimateTokens(body) < 850, `selective routing response too large (${body.length} chars)`);
      const parsed = JSON.parse(body) as { totalAvailable: number; recommended: { slug: string; uri: string }[] };
      assert.ok(parsed.totalAvailable >= 37);
      assert.ok(parsed.recommended.length <= 3 && parsed.recommended.length >= 1);
      assert.ok(expectedAny.some((slug) => parsed.recommended.some((r) => r.slug === slug)), `query ${JSON.stringify(args)} missed expected skills (${parsed.recommended.map((r) => r.slug).join(', ')})`);
    }
    const sceneHelp = JSON.parse(((await srv.handle({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'video_help', arguments: { topic: 'scene' } } })) as any).result.content[0].text);
    assert.match(sceneHelp.fields, /\bduration\b/);
    assert.match(sceneHelp.fields, /\bellipse\b/);
    assert.ok(!/\bd\b.*bg/.test(sceneHelp.fields), 'scene help should not carry stale d/bg schema names');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

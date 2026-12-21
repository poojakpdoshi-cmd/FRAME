/**
 * Phase 9 through the production API: compact answers with a route summary, one section at a time,
 * approved profiles reused, and a stale decision (transcript changed) recomputed rather than reused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';

test('production: routes, sections, approved profiles and staleness', { timeout: 400_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p9-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const mk = async (name: string, hz: number) => { const f = path.join(dir, `${name}.mp4`); await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=30', '-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000:duration=30`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f] }); return f; };
    await api.importMedia(ctx, { paths: [await mk('a', 300), await mk('b', 400)] });
    const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.35, e: s0 + i * 0.35 + 0.2 + 0.03 * ((i * 7) % 4) }));
    const words = [...w('Today I want to explain how compound interest works for normal people.', 0.3), ...w('Why do most people never start investing at all?', 6), ...w('Because they think they need a lot of money to begin.', 10), ...w('That is why starting early matters more than starting big.', 15)];
    for (const [asset, ws] of [['v1', words], ['v2', words.map((x) => (x.w === 'investing' ? { ...x, w: 'saving' } : x))]] as const) {
      const f = path.join(dir, `${asset}.json`); await writeFile(f, JSON.stringify({ words: ws })); await api.transcribe(ctx, { asset, file: f });
    }
    const r = await produce(ctx, { action: 'start', id: 'one', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16', target: 20 } }) as any;
    assert.ok(JSON.stringify(r).length < 1500, 'minimal answer');
    assert.ok(r.routes && r.routes.deterministic >= 3, JSON.stringify(r.routes));
    for (const sec of ['ask', 'decisions', 'quality', 'routes', 'timeline', 'stage:roughcut']) {
      const x = await produce(ctx, { action: 'status', id: 'one', section: sec }) as any;
      assert.equal(x.ok, 1, sec); assert.ok(Object.keys(x).length <= 6, `${sec} returns one part`);
    }
    await assert.rejects(produce(ctx, { action: 'status', id: 'one', section: 'everything' }), /unknown section/);
    const ap = await produce(ctx, { action: 'approve', id: 'one', name: 'my-style' }) as any;
    assert.deepEqual(ap.saved.sort(), ['constraints', 'story']);
    // Same footage + transcript: the approved structure and constraints are reused.
    const r2 = await produce({ ...ctx, detail: 'standard' }, { action: 'start', id: 'two', asset: 'v1', genre: 'informative', profile: 'my-style', until: 'strategy' }) as any;
    const st = await produce({ ...ctx, detail: 'debug' }, { action: 'status', id: 'two' }) as any;
    assert.equal(st.strategy.constraints?.target ?? 20, 20);
    assert.ok(r2.report.decisions.some((d: string) => /structure:/.test(d)));
    const p2 = await produce(ctx, { action: 'status', id: 'two' }) as any;
    assert.ok(p2.profile.reused.includes('constraints') && p2.profile.reused.some((x: string) => /^structure/.test(x)), JSON.stringify(p2.profile));
    // Different transcript: the structure is not reused (stale), constraints still are.
    await produce(ctx, { action: 'start', id: 'three', asset: 'v2', genre: 'informative', profile: 'my-style', until: 'strategy' });
    const p3 = await produce(ctx, { action: 'status', id: 'three' }) as any;
    assert.ok(p3.profile.stale.some((x: string) => /structure/.test(x)) && !p3.profile.reused.some((x: string) => /^structure/.test(x)), JSON.stringify(p3.profile));
    await assert.rejects(produce(ctx, { action: 'start', id: 'four', asset: 'v1', genre: 'informative', profile: 'missing' }), /not found/);
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

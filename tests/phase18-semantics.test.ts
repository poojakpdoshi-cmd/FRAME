/**
 * Semantic understanding through the public production interface (#50): FRAME's heuristics put a stat graphic on "40
 * million dollars" in a story about a fire; an agent's frame.understanding/1 (restraint, emphasis, a dependency)
 * removes it, changes the caption emphasis, and survives a later unrelated revision. The request packet separates
 * measured, heuristic and model conclusions, and a low-confidence conclusion is reported, not acted on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';

const t = (s: string, t0: number) => s.split(' ').map((w, i) => ({ w, s: t0 + i * 0.33, e: t0 + i * 0.33 + 0.28 }));
const words = [...t('We raised 40 million dollars and none of it mattered when the factory burned.', 0.3), ...t('I stood in the parking lot and watched it go.', 6), ...t('The next morning we started again from nothing.', 10)];

test('model understanding changes production decisions, persists, and abstains below confidence', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-sem-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x303030:s=720x1280:r=30:d=14', '-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000:duration=14', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16' } as never, until: 'motion' });
    const tl0 = await (await api.openProject(dir, false)).timeline();
    const statScene = (tl: typeof tl0) => (tl.scenes ?? []).some((s) => JSON.stringify(s.spec).includes('"40'));
    assert.ok(statScene(tl0), 'heuristics illustrate the figure');

    const packet = await produce(ctx, { action: 'status', id: 'p', section: 'semantics' }) as any;
    assert.equal(packet.schema, 'frame.understanding/1');
    const [g1, g2] = packet.segments;
    assert.ok(g1.measured && g1.heuristic && !g1.model);
    const understanding = { schema: 'frame.understanding/1', segments: [
      { id: g1.id, purpose: { label: 'narrative', confidence: 0.9, evidence: ['the figure is irony: the money did not matter'] }, meaning: { takeaway: 'the loss outweighed the money', restraint: 'a loss, not a statistic', emphasis: ['mattered', 'burned'], tone: 'serious' } },
      { id: g2.id, purpose: { label: 'narrative', confidence: 0.85 }, meaning: { dependsOn: [g1.id], restraint: 'the aftermath, told quietly' } },
      { id: packet.segments[2].id, purpose: { label: 'hook', confidence: 0.4, evidence: ['maybe a turning point'] } },
    ] };
    await assert.rejects(produce(ctx, { action: 'revise', id: 'p', understanding: { ...understanding, segments: [{ id: g1.id, purpose: { label: 'eulogy' } }] } } as never), /purpose.label/);
    await produce(ctx, { action: 'revise', id: 'p', understanding, until: 'motion' } as never);
    const tl1 = await (await api.openProject(dir, false)).timeline();
    assert.ok(!statScene(tl1), 'restraint: no stat on a loss');
    assert.ok(!tl1.clips.some((c) => (c.zoom ?? []).length), 'no punch-ins on preserved moments');
    assert.deepEqual(tl1.captions.emphasisWords?.slice(0, 2), ['mattered', 'burned'], 'the model\'s emphasis leads the captions');
    const after = await produce(ctx, { action: 'status', id: 'p', section: 'semantics' }) as any;
    assert.ok(after.segments[0].model && after.uncertain?.some((x: any) => x.field === 'purpose' && x.proposed === 'hook'), 'low confidence recorded, not acted on');
    assert.ok(JSON.stringify(await produce(ctx, { action: 'status', id: 'p', section: 'ask' })).includes('was not acted on'));
    // An unrelated revision later keeps the semantic decisions.
    await produce(ctx, { action: 'revise', id: 'p', constraints: { sfx: false } as never, until: 'motion' } as never);
    assert.ok(!statScene(await (await api.openProject(dir, false)).timeline()), 'persists across revisions');
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

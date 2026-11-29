/**
 * Phase 14 through the public production interface: boundary evidence → transition decisions executed in the edit
 * (an audio bridge, a cross-dissolve where a hard cut would flash), rendered with sound; the Inspector's rendered-output
 * checks find no abrupt cut; a user's "no transitions" removes the visual ones. Synthetic multi-shot fixture
 * (bench/phase14/fixture.ts) — deterministic correctness only, not evidence of creative quality.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';
import { buildFixture, words } from '../bench/phase14/fixture.ts';

test('temporal: evidence-based transitions and audio bridges execute, render and pass the audiovisual Inspector', { timeout: 900_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p14-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = await buildFixture(path.join(dir, 'src'), ffmpeg);
    await api.importMedia(ctx, { paths: [src] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words: words() })); await api.transcribe(ctx, { asset: 'v1', file: tf });

    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '16:9' }, until: 'final' });
    const t = await produce(ctx, { action: 'status', id: 'p', section: 'temporal' }) as any;
    assert.ok(t.boundaries >= 4, JSON.stringify(t));
    const kinds = t.transitions.map((d: any) => d.kind);
    assert.ok(kinds.filter((k: string) => k === 'cut').length >= 2, 'most boundaries stay cuts');
    const soft = t.transitions.find((d: any) => d.kind === 'dissolve');
    assert.ok(soft && /brightness jump/.test(soft.reason), JSON.stringify(t.transitions));
    assert.ok(kinds.some((k: string) => k === 'j-cut' || k === 'l-cut'), 'an audio bridge at a section change');
    assert.ok(t.records.every((r: any) => typeof r.lumaDelta === 'number' && r.role), 'compact evidence per boundary');
    const tl = await (await api.openProject(dir, false)).timeline();
    assert.ok(tl.clips.some((c) => c.trans?.type === 'fade'), 'the cross-dissolve is in the edit');
    assert.ok(tl.clips.some((c) => c.jcut || c.lcut), 'the audio bridge is in the edit');
    const out = path.join(dir, 'renders', 'p.mp4');
    assert.ok((await stat(out)).size > 100_000);
    const q = await api.inspect(ctx, { what: 'qa', file: out }) as any;
    assert.ok(!q.findings.some((f: any) => ['abrupt-cut', 'unintended-freeze', 'transition-repetition', 'transition-density'].includes(f.code)), JSON.stringify(q.findings.map((f: any) => f.code)));

    // The user declines transitions: no visual transition; audio bridges are editing, not effects, and may remain.
    await produce(ctx, { action: 'revise', id: 'p', constraints: { transitions: false } as never, until: 'fine' });
    const t2 = await produce(ctx, { action: 'status', id: 'p', section: 'temporal' }) as any;
    assert.ok(!t2.transitions.some((d: any) => d.kind === 'dissolve' || d.kind === 'whip'), JSON.stringify(t2.transitions));
    const tl2 = await (await api.openProject(dir, false)).timeline();
    assert.ok(!tl2.clips.some((c) => c.trans), 'no visual transition after the user declined them');
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

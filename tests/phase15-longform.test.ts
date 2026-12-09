/**
 * Phase 15 through the public production interface: an unordered multi-source collection becomes one production —
 * duplicates found, a second angle synced by audio and used for cutaways, the clean retake chosen over the flubbed take,
 * chapters ordered by intro/outro cues (not file order), speech-free footage preserved, rendered with sound and
 * A/V sync measured on the output; a chapter revision recomputes only the affected stages.
 * Synthetic fixture (bench/phase15/fixture.ts) — deterministic correctness only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';
import { buildFixture, MAIN_OFFSET } from '../bench/phase15/fixture.ts';

test('long-form: unordered multi-source collection → index, sync, takes, chapters, order → render → selective revision', { timeout: 1_200_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p15-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const fx = await buildFixture(path.join(dir, 'src'), ffmpeg);
    const order = ['outro', 'main', 'ambient', 'intro', 'angle', 'ambient-copy'];
    const imp = await api.importMedia(ctx, { paths: order.map((k) => fx.files[k]!) }) as { assets: { id: string }[] };
    const id = Object.fromEntries(order.map((k, i) => [k, imp.assets[i]!.id]));
    for (const [k, w] of Object.entries(fx.transcripts)) { const f = path.join(dir, `${k}.json`); await writeFile(f, JSON.stringify({ words: w })); await api.transcribe(ctx, { asset: id[k]!, file: f }); }

    const r = await produce({ ...ctx, detail: 'debug' }, { action: 'start', id: 'lf', assets: order.map((k) => id[k]!), genre: 'informative', constraints: { ratio: '16:9' }, until: 'final' } as never) as any;
    const src = await produce(ctx, { action: 'status', id: 'lf', section: 'sources' }) as any;
    assert.equal(id['ambient-copy'], id.ambient, 'a byte-identical file is merged at import');
    assert.equal(src.sources.filter((s: any) => s.id === id.ambient).length, 1, 'and considered once');
    assert.equal(src.sources.find((s: any) => s.id === id.angle).angleOf, id.main, 'second angle recognised');
    const pair = src.sync.find((s: any) => [s.a, s.b].includes(id.main) && [s.a, s.b].includes(id.angle));
    const off = pair.a === id.main ? pair.offset : -pair.offset;
    assert.ok(Math.abs(off - MAIN_OFFSET) <= 0.005, `sync ${JSON.stringify(pair)}`);
    assert.ok(src.sync.filter((s: any) => s !== pair).every((s: any) => s.abstain), 'unrelated recordings abstain');
    const ch = await produce(ctx, { action: 'status', id: 'lf', section: 'chapters' }) as any;
    const seq = ch.chapters.map((c: any) => c.source);
    assert.equal(seq[0], id.intro, `intro first despite file order: ${JSON.stringify(ch.chapters)}`);
    assert.equal(seq.at(-1), id.outro, 'outro last');
    const amb = ch.chapters.find((c: any) => c.source === id.ambient);
    assert.ok(amb && amb.strategy.preserve && !amb.speech, 'speech-free footage preserved uninterrupted');
    const sel = await produce(ctx, { action: 'status', id: 'lf', section: 'selection' }) as any;
    const take = sel.takes.find((t: any) => /best version of each line/.test(t.reason));
    assert.ok(take && take.rejected[0].why.match(/filler|trails off/), JSON.stringify(sel.takes));
    const tl = await (await api.openProject(dir, false)).timeline();
    assert.ok(tl.clips[0]!.src === id.intro && tl.clips.at(-1)!.src === id.outro);
    assert.ok(!tl.clips.some((c) => c.src === id.angle), 'the alternate angle is not cut in as a clip (it has no own speech)');
    assert.ok(tl.broll.some((b) => b.src === id.angle), 'synced angle used as cutaway');
    const out = path.join(dir, 'renders', 'lf.mp4');
    assert.ok((await stat(out)).size > 200_000);
    const q = await api.inspect(ctx, { what: 'qa', file: out }) as any;
    assert.ok(!q.findings.some((f: any) => f.code === 'audio-out-of-sync' || f.code === 'unintended-freeze'), JSON.stringify(q.findings.map((f: any) => f.code)));
    assert.ok(q.findings.some((f: any) => f.code === 'av-sync-measured'), 'sync measured on the rendered output');
    const units0 = r.stages.final.out.units;

    // Selective revision: drop the ambient chapter → no re-analysis; render units of unchanged material are reused.
    const rv = await produce({ ...ctx, detail: 'debug' }, { action: 'revise', id: 'lf', constraints: { chapters: { drop: [amb.id] } } as never, until: 'final' }) as any;
    assert.ok(!rv.recomputed.includes('ingest') && !rv.recomputed.includes('intelligence'), `${rv.recomputed}`);
    const tl2 = await (await api.openProject(dir, false)).timeline();
    assert.ok(!tl2.clips.some((c) => c.src === id.ambient));
    assert.ok(rv.stages.final.out.unitsCached > 0, `render units reused after a chapter revision: ${JSON.stringify(rv.stages.final.out)} (first render ${units0} units)`);
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; if (!process.env.FRAME_KEEP_TEST_DIR) await rm(dir, { recursive: true, force: true }); else console.log('DIR', dir); }
});

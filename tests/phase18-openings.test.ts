/**
 * Opening alternatives (audit #52) through the public production interface: the automatic choice never applies a
 * cold open / result-first / demo-first (it reports them), and a director's named structure does — verified on the
 * timeline (teaser clip first, then from the top with the moment again in place) and on the encoded preview length.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg, probe as ffprobe } from '../packages/media/src/ffmpeg.ts';
import { layout } from '../packages/core/src/index.ts';

const t = (s: string, t0: number) => s.split(' ').map((w, i) => ({ w, s: t0 + i * 0.35, e: t0 + i * 0.35 + 0.3 }));
const words = [...t('So today I want to talk about saving money.', 0.3), ...t('Most people budget the wrong way.', 3.5), ...t('Why do 80% of budgets fail in the first month?', 6.5), ...t('For example you set a limit and then ignore it.', 10.5), ...t('Automatic transfers fix this for good.', 14.5), ...t('Follow for more tips.', 17.5)];

test('cold open selected by direction: teaser, then from the top; never chosen automatically', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-open-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=720x1280:r=30:d=20', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=20', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16', graphics: false } as never, until: 'roughcut' });
    const story0 = JSON.stringify([await produce(ctx, { action: 'status', id: 'p', section: 'decisions' }), await produce(ctx, { action: 'status', id: 'p', section: 'ask' })]);
    assert.ok(!/"structure":"cold-open"/.test(story0), 'not applied automatically');
    assert.match(story0, /opening alternatives available[^"]*cold-open/, 'offered as an alternative');

    await produce(ctx, { action: 'revise', id: 'p', direction: { structure: 'cold-open', beats: [] }, until: 'preview' } as never);
    const tl = await (await api.openProject(dir, false)).timeline();
    const pl = layout(tl);
    const first = tl.clips[0]!;
    assert.ok(first.in >= 6.3 && first.in < 6.7 && first.out - first.in <= 3.85, `teaser of the strongest line first: ${first.in}–${first.out}`);
    assert.ok(tl.clips[1]!.in < 0.5, 'then from the top');
    assert.ok(tl.clips.slice(1).some((c) => c.in <= first.in + 0.01 && c.out >= first.out - 0.01), 'the moment plays again in place');
    const total = pl.reduce((m, q) => Math.max(m, q.start + q.dur), 0);
    const probe = await ffprobe(path.join(dir, 'renders', 'p-preview.mp4'));
    assert.ok(Math.abs(probe.dur - total) < 0.15, `encoded preview carries the teaser: ${probe.dur} vs ${total}`);
    await assert.rejects(produce(ctx, { action: 'revise', id: 'p', direction: { structure: 'teaser-ish', beats: [] } } as never), /direction.structure must be one of/);
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

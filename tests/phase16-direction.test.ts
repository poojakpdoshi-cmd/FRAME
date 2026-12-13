/**
 * Creative direction through the public production interface: an AI director's beats (frame.direction/1) are anchored
 * to speech, compiled with FRAME's design system, take precedence over heuristic visuals, persist across revisions,
 * recompute only the stages they affect, and are reported beat by beat (refusals included). Synthetic footage —
 * this tests the mechanism, not creative quality.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';

const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.18 + 0.03 * ((i * 7) % 4) }));
const SCRIPT = [
  ['Most editors lose hours before they make a single cut.', 0.4],
  ['Here you can see the FRAME setup screen listing every missing engine.', 4.6],
  ['Our render time dropped from 40 minutes to 12 minutes.', 10.2],
  ['That is why FRAME checks the machine before it downloads anything.', 15.4],
] as const;

test('direction: beats anchored to speech compile, override heuristics, persist and recompute selectively', { timeout: 900_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-dir-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const talk = path.join(dir, 'talk.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=21', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=21', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', talk] });
    await api.importMedia(ctx, { paths: [talk] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words: SCRIPT.flatMap(([t, s]) => w(t, s)) })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    const shot = path.join(dir, 'setup.png'), stock = path.join(dir, 'stock.png');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc=s=1280x800:d=1', '-frames:v', '1', shot] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=1280x800:d=1', '-frames:v', '1', stock] });
    await api.library(ctx, { action: 'add', paths: [shot], meta: { kind: 'image', title: 'FRAME setup screen', tags: ['frame', 'setup', 'screen'], provenance: 'screen-capture', genuine: true, licence: { id: 'owned' } } });
    await api.library(ctx, { action: 'add', paths: [stock], meta: { kind: 'image', title: 'dashboard', tags: ['dashboard'], provenance: 'stock', licence: { id: 'CC0-1.0' } } });

    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16' }, until: 'roughcut' });
    const sc = await produce(ctx, { action: 'status', id: 'p', section: 'script' }) as any;
    assert.equal(sc.script.length, 4); assert.match(sc.script.find((x: any) => x.id === 'v1:3').text, /render time/, 'stable source-based sentence ids');

    const direction = { beats: [
      { at: '@most editors lose hours', kind: 'title', title: 'Hours lost before the first cut', d: 2.4, why: 'hook: state the problem in the viewer\'s words' },
      { at: '@setup screen', kind: 'card', asset: 'library:L1', title: 'FRAME setup', d: 3.5, why: 'show the screen being described' },
      { at: { sentence: 'v1:3' }, kind: 'chart', title: 'Render time (minutes)', chart: { chartType: 'bar', data: [{ label: 'before', value: 40 }, { label: 'after', value: 12 }], highlight: 'after' }, d: 4, why: 'make the improvement visible' },
      { at: '@checks the machine', kind: 'sfx', type: 'whoosh', why: 'mark the payoff' },
      { at: '@downloads anything', kind: 'card', asset: 'library:L2', why: 'deliberately invalid: stock must not stand in for a product screen' },
      { at: '@a phrase nobody said', kind: 'keyword', title: 'Missing', why: 'deliberately invalid anchor' },
    ] };
    const r = await produce({ ...ctx, detail: 'debug' }, { action: 'revise', id: 'p', direction, until: 'final' } as never) as any;
    assert.ok(!r.recomputed.includes('strategy') && !r.recomputed.includes('roughcut'), `a direction recomputes only visual stages: ${r.recomputed}`);
    const res = (await produce(ctx, { action: 'status', id: 'p', section: 'direction' }) as any).results;
    assert.deepEqual(res.map((x: any) => x.ok), [true, true, true, true, false, false], JSON.stringify(res));
    assert.match(res[4].why, /stock, not a genuine capture/);
    assert.match(res[5].why, /nobody said|not found|no phrase|anchor/i);
    const tl = await (await api.openProject(dir, false)).timeline();
    const kinds = (tl.scenes ?? []).map((e) => e.spec.layers.map((l) => l.kind).join('+'));
    assert.ok(kinds.some((k) => k.includes('chart')) && kinds.some((k) => k.includes('image')), JSON.stringify(kinds));
    assert.ok(tl.sfx.some((x) => x.kind === 'whoosh'), 'directed sound cue');
    // The heuristic chart for the same sentence was replaced by the director's (one chart, the director's title).
    const charts = (tl.scenes ?? []).filter((e) => e.spec.layers.some((l) => l.kind === 'chart'));
    assert.equal(charts.length, 1); assert.ok(JSON.stringify(charts[0]).includes('Render time (minutes)'));
    assert.ok((await stat(path.join(dir, 'renders', 'p.mp4'))).size > 50_000);

    // Persistence: an unrelated revision (captions off) keeps the director's beats.
    await produce(ctx, { action: 'revise', id: 'p', constraints: { captions: false } as never, until: 'fine' });
    const tl2 = await (await api.openProject(dir, false)).timeline();
    assert.ok((tl2.scenes ?? []).some((e) => JSON.stringify(e).includes('Hours lost before the first cut')), 'directed title survives revisions');

    // Enriched section:"script" + sentence-list Direction.structure + compose + section styles + raw $token scene + music beat b:2.
    const scEnriched = await produce(ctx, { action: 'status', id: 'p', section: 'script' }) as any;
    assert.ok(scEnriched.script.every((s: any) => typeof s.dur === 'number' && typeof s.srcEnd === 'number' && s.visual?.luma !== undefined));
    const musicPath = path.join(dir, 'bed.wav');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=44100:duration=12', '-af', 'tremolo=f=2:d=0.8', musicPath] });
    const impM = await api.importMedia(ctx, { paths: [musicPath] }) as { assets: { id: string }[] };
    const mid = impM.assets[0]!.id;
    const rev2 = await produce(ctx, {
      action: 'revise',
      id: 'p',
      constraints: { music: mid, captions: true } as never,
      direction: {
        schema: 'frame.direction/2',
        structure: [{ sentence: 'v1:3', hold: 0.3 }, 'v1:1', 'v1:4'],
        sections: [
          { id: 'proof', startSentence: 'v1:3', profile: 'tech', accent: '#22C55E' },
          { id: 'why', startSentence: 'v1:1', profile: 'editorial', accent: '#3B82F6' },
        ],
        beats: [
          {
            at: { sentence: 'v1:3' }, kind: 'compose', section: 'proof', d: 2.8,
            layout: 'stack',
            blocks: [{ kind: 'headline', text: '3.3x Faster' }, { kind: 'stat', value: 12, unit: 'min', label: 'Render time' }],
          },
          {
            at: { sentence: 'v1:1' }, kind: 'scene', section: 'why', d: 2.2,
            spec: {
              styles: [{ id: 'h', font: '$head', size: 64, color: '$text' }],
              layers: [
                { id: 'card', kind: 'rrect', x: 0.5, y: 0.3, w: 0.55, h: 0.14, fill: '$panel', strokeColor: '$accent', strokeWidth: 3, overlap: true },
                { id: 'txt', kind: 'text', text: 'Why FRAME Checks First', style: 'h', x: 0.5, y: 0.3, w: 0.5, h: 0.1 },
              ],
            },
          },
        ],
      },
      until: 'final',
    } as never) as any;
    assert.ok(rev2.recomputed.includes('roughcut'), 'sentence structure revision recomputes roughcut');
    const scReordered = await produce(ctx, { action: 'status', id: 'p', section: 'script' }) as any;
    const keptInOrder = scReordered.script.filter((s: any) => s.t !== null).sort((a: any, b: any) => a.t - b.t);
    assert.equal(keptInOrder[0].id, 'v1:3', 'sentence v1:3 reordered to open the edit');
    const tl3 = await (await api.openProject(dir, false)).timeline();
    assert.ok(JSON.stringify(tl3.scenes).includes('#22C55E') && JSON.stringify(tl3.scenes).includes('#3B82F6'), 'per-section accent differentiation compiled to timeline');
    assert.ok((await stat(path.join(dir, 'renders', 'p.mp4'))).size > 50_000);
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

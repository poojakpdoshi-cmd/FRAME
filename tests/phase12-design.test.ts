/**
 * Phase 12 through the public production interface: creative opportunities become designed compositions
 * (a genuine capture in a card / split / contained cutaway, a comparison chart for two spoken figures, a connected
 * diagram for spoken steps), rendered end to end; a missing genuine capture stays a request; the Inspector measures
 * text contrast on decoded frames. Footage and the "screenshot" here are synthetic test patterns (labelled as such).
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
  ['Here you can see the FRAME setup screen listing every missing engine.', 0.4],
  ['Our render time dropped from 40 minutes to 12 minutes.', 6.5],
  ['First record the screen, then trim the pauses, and finally add captions.', 12],
  ['Then you click the install button in the FRAME dashboard.', 19.5],
  ['That is why FRAME checks the machine before it downloads anything.', 24],
] as const;

test('production: opportunities → designed compositions, rendered; requests stay requests; decoded-frame contrast', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p12-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const talk = path.join(dir, 'talk.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=30', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', talk] });
    await api.importMedia(ctx, { paths: [talk] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words: SCRIPT.flatMap(([t, s]) => w(t, s)) })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    const shot = path.join(dir, 'setup-screen.png');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc=s=1280x800:d=1', '-frames:v', '1', shot] });
    await api.library(ctx, { action: 'add', paths: [shot], meta: { kind: 'image', title: 'FRAME setup screen', tags: ['frame', 'setup', 'screen', 'engine'], provenance: 'screen-capture', genuine: true, licence: { id: 'owned' } } });

    const r = await produce({ ...ctx, detail: 'debug' }, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16' }, until: 'final' }) as any;
    assert.ok(r.strategy.design?.profile, 'one design system for the production');
    const tl = await (await api.openProject(dir, false)).timeline();
    const scenes = tl.scenes ?? [];
    const kinds = (k: string) => scenes.filter((e) => e.spec.layers.some((l) => l.kind === k));
    assert.equal(kinds('chart').length, 1, `comparison chart for "from 40 minutes to 12 minutes": ${JSON.stringify(scenes.map((e) => e.spec.layers.map((l) => l.kind)))}`);
    const diagram = scenes.find((e) => e.spec.layers.filter((l) => l.kind === 'text' && /Record|Trim|Add captions/i.test((l as any).text ?? '')).length >= 3);
    assert.ok(diagram, 'steps diagram with the spoken steps');
    const visual = kinds('image').length + tl.broll.length;
    assert.equal(visual, 1, `the genuine capture placed exactly once: ${JSON.stringify({ b: tl.broll, s: kinds('image').map((e) => [e.spec.at, e.spec.layers.map((l) => l.id)]), items: r.plan?.items?.filter((i: any) => i.kind === 'asset').map((i: any) => [i.id, i.at, i.reason]) })}`);
    for (const e of kinds('image')) for (const l of e.spec.layers.filter((x) => x.kind === 'image')) assert.equal((l as any).fit, 'contain');
    // Design coherence: every composition uses the production's design system (one accent).
    const accents = new Set(scenes.flatMap((e) => e.spec.layers.filter((l) => l.kind === 'text' && (l as any).bg).map((l) => String((l as any).bg).slice(0, 7).toLowerCase())));
    assert.ok(accents.size <= 1, `one accent: ${[...accents]}`);
    // Complete render.
    const fin = path.join(dir, r.stages?.final?.out?.file ?? 'renders/p.mp4');
    assert.ok((await stat(fin)).size > 50_000, 'final render written');
    // Missing capture → request, never a substitute.
    const m = await produce(ctx, { action: 'status', id: 'p' }) as any;
    assert.ok(m.ask.some((a: any) => a.kind === 'input' && /genuine screenshot/.test(a.q)), JSON.stringify(m.ask));
    // Inspector: no measured contrast defect in FRAME's own compositions.
    const q = await api.inspect(ctx, { what: 'qa', file: fin, constraints: { ratio: '9:16' } }) as any;
    assert.ok(!q.findings.some((f: any) => f.code === 'low-contrast-text'), JSON.stringify(q.findings.filter((f: any) => f.code === 'low-contrast-text')));

    // A deliberately poor composition (grey text on grey) is caught on decoded pixels.
    await api.edit(ctx, { ops: [{ op: 'scene', spec: { v: 1, at: 13, duration: 2, z: 20, styles: [{ id: 'g', color: '#8A8A8A', size: 60 }], layers: [{ id: 'bg', kind: 'rect', x: 0.5, y: 0.3, w: 0.8, h: 0.12, fill: '#777777' }, { id: 't', kind: 'text', text: 'Hard to read', x: 0.5, y: 0.3, w: 0.7, h: 0.08, style: 'g', overlap: true }] } }] } as never);
    const bad = path.join(dir, 'renders', 'bad.mp4');
    const rr = await api.render(ctx, { out: bad, preview: true, wait: 600 } as never) as any;
    assert.equal(rr.state, 'done', JSON.stringify(rr));
    const q2 = await api.inspect(ctx, { what: 'qa', file: bad }) as any;
    const f = q2.findings.find((x: any) => x.code === 'low-contrast-text');
    assert.ok(f && f.class === 'objective' && f.detail.ratio < 3, JSON.stringify(q2.findings.map((x: any) => x.code)));
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; if (!process.env.FRAME_KEEP_TEST_DIR) await rm(dir, { recursive: true, force: true }); else console.log('DIR', dir); }
});

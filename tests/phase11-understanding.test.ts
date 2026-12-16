/**
 * Phase 11 vertical slice through the public production interface: FRAME decides where the audience needs to see
 * something, places a genuine capture where one exists, asks for one where it does not (never substituting a stock
 * image for a product interface), keeps essential visuals even under a no-assets genre policy, and does not add
 * captions to speech-free footage.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';

const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.18 + 0.03 * ((i * 7) % 4) }));
const SCRIPT = [
  ['Most editors waste hours on setup before they cut anything.', 0.3],
  ['Here you can see the FRAME setup screen listing every missing engine.', 4.5],
  ['Then you click the install button in the FRAME dashboard.', 9.5],
  ['Over 80 percent of the setup time simply disappears.', 13.5],
  ['That is why FRAME checks the machine before it downloads anything.', 17.5],
  ['Follow for more editing tools.', 22.5],
] as const;

test('production: supporting visuals where needed, genuine only, requests when missing, captions only for speech', { timeout: 400_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p11-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const talk = path.join(dir, 'talk.mp4'), quiet = path.join(dir, 'quiet.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=26', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=26', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', talk] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=30:d=12', '-f', 'lavfi', '-i', 'anoisesrc=d=12:a=0.02', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', quiet] });
    await api.importMedia(ctx, { paths: [talk, quiet] });
    const words = SCRIPT.flatMap(([t, s]) => w(t, s));
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    // Library: a genuine capture of the setup screen, and a stock "dashboard" image that must NOT stand in for the product.
    const shot = path.join(dir, 'setup-screen.png'), stock = path.join(dir, 'stock-dashboard.png');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=#101828:s=1280x720:d=1', '-frames:v', '1', shot] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=#e0e7ff:s=1280x720:d=1', '-frames:v', '1', stock] });
    await api.library(ctx, { action: 'add', paths: [shot], meta: { kind: 'image', title: 'FRAME setup screen', tags: ['frame', 'setup', 'screen', 'engine'], provenance: 'screen-capture', genuine: true, licence: { id: 'owned' } } });
    await api.library(ctx, { action: 'add', paths: [stock], meta: { kind: 'image', title: 'dashboard install button', tags: ['dashboard', 'install', 'button', 'frame'], provenance: 'stock', licence: { id: 'CC0-1.0' } } });

    const r = await produce({ ...ctx, detail: 'debug' }, { action: 'start', id: 'p', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16' }, until: 'final' }) as any;
    const u = r.strategy.understanding;
    const vis = u.opportunities.filter((o: any) => o.kind === 'supporting-visual');
    const ess = vis.find((o: any) => o.priority === 'essential');
    assert.ok(ess && ess.at[0] >= 4 && ess.at[0] < 6 && ess.need.found, `essential visual at "Here you can see…" with a genuine asset: ${JSON.stringify(vis)}`);
    const rec = vis.find((o: any) => o.at[0] >= 9 && o.at[0] < 10.5);
    assert.ok(rec && !rec.need.found, `the dashboard line needs a genuine capture; the stock image is not used: ${JSON.stringify(rec)}`);
    assert.ok(u.opportunities.some((o: any) => o.kind === 'motion-graphic' && o.at[0] >= 13 && o.at[0] < 14), 'figure → graphic opportunity');
    assert.equal(u.captions.needed, true);
    const tl = await (await api.openProject(dir, false)).timeline();
    const lib = (await api.library(ctx, { action: 'list' }) as any).entries ?? [];
    // Phase 12: the genuine capture is placed exactly once — as a designed composition (card / split) or a contained
    // full-frame cutaway, whichever scores best; never cropped, never the stock image.
    const imgs = (tl.scenes ?? []).flatMap((e) => e.spec.layers.filter((l: any) => l.kind === 'image').map((l: any) => ({ at: e.spec.at, asset: l.asset, fit: l.fit })));
    const shotId = lib.find((e: any) => e.provenance === 'screen-capture')?.id, stockId = lib.find((e: any) => e.provenance === 'stock')?.id;
    assert.equal(tl.broll.length + imgs.length, 1, `exactly one placed visual: ${JSON.stringify({ broll: tl.broll, imgs })}`);
    if (tl.broll.length) assert.equal(tl.broll[0]!.fit, 'blur', 'screenshots stay readable in 9:16 (contained over a blurred fill)');
    else assert.equal(imgs[0]!.fit, 'contain', 'screenshots are contained, never cropped');
    assert.ok(!JSON.stringify(tl).includes(`"${stockId}"`) || !stockId, 'the stock image never appears');
    void shotId;
    assert.notEqual(tl.captions.style, 'none');
    const m = await produce(ctx, { action: 'status', id: 'p' }) as any;
    assert.ok(m.ask.some((a: any) => a.kind === 'input' && /asset needed .*genuine screenshot/.test(a.q)), JSON.stringify(m.ask));
    const sec = await produce(ctx, { action: 'status', id: 'p', section: 'opportunities' }) as any;
    assert.ok(sec.opportunities.length >= 3 && sec.summary.unresolvedAssets >= 1);
    void lib;

    // Same content under a genre whose policy has no assets: the essential, genuine visual still goes in.
    const c = await produce({ ...ctx, detail: 'debug' }, { action: 'start', id: 'c', asset: 'v1', genre: 'podcast', constraints: { ratio: '9:16' }, until: 'assets' }) as any;
    const tl2 = await (await api.openProject(dir, false)).timeline();
    assert.equal(tl2.broll.length + (tl2.scenes ?? []).filter((e) => e.spec.layers.some((l: any) => l.kind === 'image')).length, 1, `essential visual kept under the podcast policy (${JSON.stringify(c.stages.assets.out)})`);

    // Speech-free footage: no captions, preserve the visual moment.
    const q = await produce({ ...ctx, detail: 'debug' }, { action: 'start', id: 'q', asset: 'v2', genre: 'informative', constraints: { ratio: '9:16' }, until: 'strategy' }) as any;
    assert.equal(q.strategy.captions.burn, false);
    assert.match(q.strategy.captions.reason, /no (speech|transcript)/);
    assert.ok(q.strategy.understanding.opportunities.every((o: any) => o.kind === 'preserve'), 'speech-free footage: preserve only, nothing forced');
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

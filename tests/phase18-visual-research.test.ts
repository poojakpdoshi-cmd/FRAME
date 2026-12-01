/**
 * Visual storytelling research (#58) through the public production interface: an agent submits its understanding of
 * an explainer, reads section:"visual-plan" (takeaway, what is shown, what is missing, decision, ranked options with
 * beats) and submits the plan's own `apply` direction unchanged. The explanations render on the encoded preview where
 * something was missing, and the segment the agent asked to keep stays uncovered.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg, ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';

const W = 180, H = 320;
async function rgb(file: string, t: number) {
  const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H},format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * H * 3 + 16 });
  return new Uint8Array(b.buffer, b.byteOffset, W * H * 3);
}
const drawn = (px: Uint8Array) => { let n = 0; for (let i = 0; i < W * H; i++) if (Math.abs(px[i * 3]! - 48) + Math.abs(px[i * 3 + 1]! - 48) + Math.abs(px[i * 3 + 2]! - 48) > 30) n++; return n / (W * H); };
const t = (s: string, t0: number) => s.split(' ').map((w, i) => ({ w, s: t0 + i * 0.33, e: t0 + i * 0.33 + 0.28 }));
const words = [...t('Your cells need a way to turn food into usable energy.', 0.3), ...t('Mitochondria do that by passing electrons along a chain of proteins.', 5), ...t('In our tests the treated cells made 40 percent more energy.', 10.5), ...t('I still remember the first time I saw it under the microscope.', 15.5)];

test('from understanding to a rendered explanation: the visual plan\'s own beats, restraint respected', { timeout: 600_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-vis-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x303030:s=720x1280:r=30:d=21', '-f', 'lavfi', '-i', 'sine=frequency=200:sample_rate=48000:duration=21', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'educational', constraints: { ratio: '9:16', captions: false, graphics: false } as never, until: 'strategy' });
    const sem = await produce(ctx, { action: 'status', id: 'p', section: 'semantics' }) as any;
    const id = (i: number) => sem.segments[i].id;
    const understanding = { schema: 'frame.understanding/1', segments: [
      { id: id(0), purpose: { label: 'concept', confidence: 0.85 }, meaning: { audience: 'novice', takeaway: 'cells turn food into energy', concepts: [{ text: 'food', importance: 0.75 }, { text: 'cellular energy', importance: 0.85 }] } },
      { id: id(1), purpose: { label: 'concept', confidence: 0.9 }, meaning: { audience: 'novice', takeaway: 'electrons pass along proteins to release energy', concepts: [{ text: 'electrons', importance: 0.8 }, { text: 'protein chain', importance: 0.85 }, { text: 'energy', importance: 0.7 }], dependsOn: [id(0)] } },
      { id: id(2), purpose: { label: 'proof', confidence: 0.85 }, meaning: { takeaway: 'measured: 40 percent more energy' } },
      { id: id(3), purpose: { label: 'narrative', confidence: 0.85 }, meaning: { restraint: 'a personal memory; let it breathe' } },
    ] };
    await produce(ctx, { action: 'revise', id: 'p', understanding, until: 'strategy' } as never);
    const vp = await produce(ctx, { action: 'status', id: 'p', section: 'visual-plan' }) as any;
    const row = (i: number) => vp.visualPlan.find((r: any) => r.segment === id(i));
    assert.equal(row(1).takeaway.origin, 'model'); assert.ok(row(1).missing && row(1).options[0].beat, JSON.stringify(row(1)));
    assert.equal(row(1).options[0].beat.kind, 'steps', 'a relation between parts becomes a diagram');
    assert.deepEqual(row(1).options[0].beat.nodes, ['electrons', 'protein chain', 'energy'], 'nodes in the spoken (causal) order');
    assert.deepEqual(row(0).options[0].beat.nodes, ['food', 'cellular energy']);
    assert.equal(row(2).options.find((o: any) => o.approach === 'procedural').beat.kind, 'stat');
    assert.equal(row(3).decision, 'keep-footage');
    assert.ok(vp.apply?.direction?.beats?.length >= 2, JSON.stringify(vp.apply));
    assert.ok(!vp.apply.direction.beats.some((b: any) => b.id === `vis-${id(3)}`), 'nothing planned on the kept moment');

    await produce(ctx, { action: 'revise', id: 'p', direction: vp.apply.direction, until: 'preview' } as never);
    const res = (await produce(ctx, { action: 'status', id: 'p', section: 'direction' }) as any).results;
    assert.ok(res.every((x: any) => x.ok), JSON.stringify(res));
    const file = path.join(dir, 'renders', 'p-preview.mp4');
    const spans = res.map((x: any) => x.at as [number, number]);
    for (const [a, b] of spans) assert.ok(drawn(await rgb(file, a + Math.min(1.5, (b - a) * 0.6))) > 0.03, `explanation visible at ${a}`);
    const tl = await (await api.openProject(dir, false)).timeline();
    const lastSceneEnd = Math.max(...(tl.scenes ?? []).map((s) => (s.spec.at as number) + s.spec.duration));
    const total = tl.clips.reduce((x, c) => x + (c.out - c.in) / c.speed, 0);
    assert.ok(drawn(await rgb(file, Math.min(total - 0.3, Math.max(lastSceneEnd + 0.8, total - 1.5)))) < 0.01, 'the personal memory stays uncovered');
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir); else await rm(dir, { recursive: true, force: true }); }
});

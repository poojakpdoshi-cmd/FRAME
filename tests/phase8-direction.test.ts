/**
 * Phase 8 through the production API: the Director chooses a story structure (hook-first, retake removed),
 * creative revisions are previewed and judged against the Inspector, policy-disallowed alternatives are
 * refused, and objective defects stay at zero.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';

test('production: story structure and verified creative revisions', { timeout: 400_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p8-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'debug' };
    const src = path.join(dir, 'talk.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=32', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=32', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.35, e: s0 + i * 0.35 + 0.2 + 0.03 * ((i * 7) % 4) }));
    const words = [...w('Today I want to explain how compound interest works for normal people.', 0.3), ...w('The first thing you need is a regular saving habit.', 5), ...w('The first thing you need is a monthly saving habit every month.', 9),
      ...w('Why do most people never start investing at all?', 13.5), ...w('Because they think they need a lot of money to begin.', 17.3), ...w('In fact you can start with a small amount each week.', 21.5), ...w('That is why starting early matters more than starting big.', 26)];
    const truth = path.join(dir, 'words.json'); await writeFile(truth, JSON.stringify({ words }));
    await api.transcribe(ctx, { asset: 'v1', file: truth });
    const r = await produce(ctx, { action: 'start', id: 'p8', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16', target: 30 } }) as any;
    const st = r.strategy.story;
    assert.equal(st.structure, 'hook-first', JSON.stringify(st.ranking));
    assert.match(st.hook.text, /^Why do most people/);
    assert.equal(st.cleaned.retakes, 1);
    assert.equal(r.stages.roughcut.out.structure, 'hook-first');
    const tl = await (await api.openProject(dir, false)).timeline();
    assert.ok(tl.clips[0]!.in >= 13, `the edit opens on the hook (first clip in=${tl.clips[0]!.in})`);
    assert.ok(!tl.clips.some((c) => c.in < 8 && c.out > 6), 'the abandoned take is cut');
    const out = r.stages.correct.out;
    if (process.env.FRAME_TEST_LOG) console.log(JSON.stringify({ creative: out.creative, attempts: out.attempts, unresolved: out.unresolved }));
    assert.equal(out.objectiveRemaining, 0, JSON.stringify(out.unresolved));
    for (const c of out.creative) assert.ok(['accepted', 'rejected', 'refused', 'proposed'].includes(c.verdict) && c.reason);
    // Compact interface: the minimal view is small and carries only what an agent acts on.
    const m = await produce({ ...ctx, detail: 'minimal' }, { action: 'status', id: 'p8' }) as any;
    assert.equal(m.objective, 0); assert.match(m.structure, /hook-first/); assert.ok(Array.isArray(m.ask) && m.ask.every((a: any) => ['creative', 'review', 'input'].includes(a.kind)));
    assert.ok(JSON.stringify(m).length < 1500, `minimal view ${JSON.stringify(m).length} chars`);
    // A single 28 s take with no visual change: a punch-in is a taste call. Its finding clears for any added motion,
    // so clearing it proves nothing; the alternative is proposed for review with its ops and the take is left alone.
    const r3 = await produce(ctx, { action: 'start', id: 'long', asset: 'v1', genre: 'informative', constraints: { ratio: '9:16', captions: false, graphics: false }, overrides: { roughcut: { ops: [{ op: 'format', ratio: '9:16' }, { op: 'keep', src: 'v1', ranges: [[0, 29]] }] }, motion: { skip: true } } }) as any;
    if (process.env.FRAME_TEST_LOG) console.log(JSON.stringify(r3.stages.correct.out.creative));
    const alt = r3.stages.correct.out.creative.find((c: any) => c.finding === 'static-stretch');
    assert.ok(alt && alt.verdict === 'proposed' && alt.subjective && alt.ops?.some((o: any) => o.op === 'punch'), JSON.stringify(r3.stages.correct.out.creative));
    assert.ok(!r3.stages.correct.out.creative.some((c: any) => c.verdict === 'accepted' && ['static-stretch', 'repetitive-framing', 'unused-frame-space'].includes(c.finding)), 'decorative fixes are never auto-applied');
    assert.ok(!((await (await api.openProject(dir, false)).timeline()).clips[0]!.fx ?? []).some((e) => e.type === 'kf'), 'the held take is not punched into automatically');
    // Cinematic: zooms are off by policy, so a punch-in alternative is refused rather than applied.
    const r2 = await produce(ctx, { action: 'start', id: 'cin', asset: 'v1', genre: 'cinematic', constraints: { ratio: '9:16', captions: false } }) as any;
    assert.equal(r2.strategy.story.structure, 'chronological');
    assert.ok(r2.stages.correct.out.creative.every((c: any) => c.verdict !== 'accepted' || !c.ops.some((o: any) => o.op === 'punch')));
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

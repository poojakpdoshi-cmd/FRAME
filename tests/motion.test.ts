/**
 * Movement an agent saw, through the public interface: the `motion` op records what a video-watching agent reported
 * (some of it a little late, one movement made up), FRAME checks each against the picture and sound and moves it to the
 * frame it happens on; the edit then uses the checked movements (anchors, a follow crop, cut on action) and the
 * self-check holds the cut to them. A generated clip: a box crosses the frame from 2 to 4 s; a flash and a click at 6 s.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { Project } from '../packages/core/src/project.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';

const codes = (c: { defects: { code: string }[]; advisories: { code: string }[]; info?: { code: string }[] }) => [...c.defects, ...c.advisories].map((x) => x.code);

test('motion: record what an agent saw, check it, and edit with it', { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-motion-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'debug' };
    const f = path.join(dir, 'box.mp4');
    await ffmpeg({ args: ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:640x360:r=30:d=10', '-f', 'lavfi', '-i', 'color=white:48x48:r=30:d=10',
      '-f', 'lavfi', '-i', "aevalsrc='if(between(t,6,6.03),sin(2*PI*1000*t),0)':s=48000:d=10",
      '-filter_complex', "[0][1]overlay=x='if(lt(t,2),80,if(lt(t,4),80+(t-2)*200,480))':y=156:eval=frame,drawbox=x=0:y=0:w=640:h=360:color=white:t=fill:enable='eq(n,180)'[out]",
      '-map', '[out]', '-map', '2:a', '-t', '10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', f] });
    await api.importMedia(ctx, { paths: [f] });
    // Words every 0.8 s, none between 5.5 and 6.6 s (the flash).
    const words = Array.from({ length: 12 }, (_, i) => ({ w: `w${i}`, s: 0.2 + i * 0.8, e: 0.7 + i * 0.8 })).filter((w) => w.e < 5.5 || w.s > 6.6);
    await writeFile(path.join(dir, 'w.json'), JSON.stringify({ language: 'en', words }));
    await api.transcribe(ctx, { asset: 'v1', file: path.join(dir, 'w.json') });
    await api.edit(ctx, { ops: [{ op: 'format', ratio: '9:16' }, { op: 'keep', src: 'v1', ranges: [[0, 10]] }] });
    assert.match((await api.inspect(ctx, { what: 'next' }) as any).stages.join('\n'), /skip movement: no movements recorded/);

    // The watch copy: small, the time burned in, no render.
    const watch = await api.inspect(ctx, { what: 'watch', asset: 'v1' }) as any;
    assert.equal(watch.base, 'source');
    assert.ok((await stat(path.join(dir, watch.file))).size > 1000);
    const cut = await api.inspect(ctx, { what: 'watch' }) as any;
    assert.equal(cut.base, 'timeline');
    assert.ok(Math.abs(cut.dur - 10) < 0.05, String(cut.dur));

    // What the agent reported: the start 0.3 s late, the stop early, the click late, a point that never happened.
    const ed = await api.edit(ctx, { ops: ['motion v1 2.3=start-move/box 3.8=stop-move/box 6.2=impact@0.79,0.5 8.5=point 9.0=still by=agent',
      { op: 'motion', src: 'v1', tracks: [{ what: 'box', keys: [{ t: 2, x: 0.16, y: 0.5 }, { t: 3, x: 0.47, y: 0.5 }, { t: 4, x: 0.79, y: 0.5 }] }] }] }) as any;
    assert.match(ed.did.join('\n'), /motion by agent: 5 events \(3 snapped, 1 contradicted, 1 confirmed\)/);
    const tl = await (await Project.open(dir)).timeline();
    const ev = (tl.meta.motion as any).events as { kind: string; check: { verdict: string; t: number } }[];
    const at = (k: string) => ev.find((e) => e.kind === k)!.check;
    assert.ok(Math.abs(at('start-move').t - 2.0) <= 0.07, JSON.stringify(at('start-move')));
    assert.ok(Math.abs(at('stop-move').t - 4.0) <= 0.07, JSON.stringify(at('stop-move')));
    assert.ok(Math.abs(at('impact').t - 6.0) <= 0.02, JSON.stringify(at('impact')));
    assert.equal(at('point').verdict, 'contradicted');
    assert.equal(at('still').verdict, 'confirmed');
    assert.equal((tl.meta.motion as any).tracks[0].check.verdict, 'confirmed');

    const seen = await api.inspect(ctx, { what: 'motion' }) as any;
    assert.equal(seen.events.length, 5);
    assert.match(seen.events.join('\n'), /impact@0\.79,0\.5 \(cut 6s\)[^\n]*snapped → 6s/);
    assert.match(seen.events.join('\n'), /point \(cut 8\.5s\)[^\n]*contradicted/);

    // Anchors: an effect lands on the measured frame; a contradicted movement is never used.
    const fx = await api.edit(ctx, { ops: [{ op: 'sfx', kind: 'whoosh', at: 'motion:impact' }] }) as any;
    assert.match(fx.did.join('\n'), /whoosh@6\b/);
    await assert.rejects(api.edit(ctx, { ops: [{ op: 'sfx', kind: 'whoosh', at: 'motion:point' }] }), /point/);

    // The self-check: the 9:16 crop loses the box (fixable by following it), a graphic covers the click, a sound is late.
    await api.edit(ctx, { ops: [{ op: 'scene', spec: { v: 1, at: 5.5, duration: 1.5, layers: [{ id: 'card', kind: 'rect', x: 0.5, y: 0.5, w: 0.5, h: 0.3, fill: '#ffffff', overlap: true }] } }, { op: 'sfx', kind: 'whoosh', at: 6.2 }] } as never);
    const c1 = await api.inspect(ctx, { what: 'check' }) as any;
    assert.ok(codes(c1).includes('subject-leaves-crop'), JSON.stringify(c1.defects));
    assert.ok(codes(c1).includes('effect-off-motion'), JSON.stringify(c1.advisories));
    assert.match(JSON.stringify(c1), /agent-motion-unchecked|1 contradicted/);
    const fixed = await api.inspect(ctx, { what: 'check', fix: true }) as any;
    assert.ok(fixed.fixed?.ops.some((o: any) => o.op === 'reframe' && o.follow === 'motion:box'), JSON.stringify(fixed.fixed));
    const follow = (await (await Project.open(dir)).timeline()).clips[0]!.follow!;
    assert.ok(follow.length >= 3 && follow[0]!.cx < 0.1 && follow.at(-1)!.cx > 0.8, JSON.stringify(follow));
    const c2 = await api.inspect(ctx, { what: 'check' }) as any;
    assert.ok(!codes(c2).includes('subject-leaves-crop'), JSON.stringify(c2.defects));
    assert.ok(codes(c2).includes('graphic-covers-motion'), JSON.stringify(c2.defects));

    // Cut on action: the join moves onto the click, the click kept.
    const onAction = await api.edit(ctx, { ops: [{ op: 'cut', from: 5.8, to: 6.3, onAction: true }] }) as any;
    assert.match(onAction.did.join('\n'), /on action: moved 0\.27s; the impact at 6s is the last thing before the join/);
    assert.match((await api.inspect(ctx, { what: 'motion' }) as any).events.join('\n'), /impact@0\.79,0\.5 \(cut 6s\)/);

    // A join that drops the box mid-crossing.
    await api.edit(ctx, { ops: [{ op: 'cut', from: 3.2, to: 5.0 }] });
    assert.ok(codes(await api.inspect(ctx, { what: 'check' }) as any).includes('cut-mid-action'));
    assert.match((await api.inspect(ctx, { what: 'next' }) as any).stages.join('\n'), /done movement: 5 movement\(s\), 1 track\(s\)/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

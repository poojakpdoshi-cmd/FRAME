/** Phase 10 reliability: damaged production state recovers from its backup or fails clearly; renders refuse early on a full disk. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';
import { ensureDiskSpace, estimateRenderBytes } from '../packages/render/src/render.ts';

test('damaged production state: recovered from the last good backup, else a clear E_CORRUPT', { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-p10-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'a.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=8', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const f = path.join(dir, 'w.json'); await writeFile(f, JSON.stringify({ words: 'This is a short test of recovery today.'.split(' ').map((w, i) => ({ w, s: 0.5 + i * 0.4, e: 0.8 + i * 0.4 })) }));
    await api.transcribe(ctx, { asset: 'v1', file: f });
    await produce(ctx, { action: 'start', id: 'r', asset: 'v1', genre: 'informative', until: 'strategy' });
    const state = path.join(dir, '.tmep', 'productions', 'r.json');
    await writeFile(state, '{"schema": "frame.production/1", broken');
    const s = await produce({ ...ctx, detail: 'debug' }, { action: 'status', id: 'r' }) as any;
    assert.equal(s.ok, 1, 'recovered from backup');
    await writeFile(state, '{ broken'); await writeFile(`${state}.bak`, 'also broken');
    await assert.rejects(produce(ctx, { action: 'status', id: 'r' }), (e: any) => e.code === 'E_CORRUPT' && /no usable backup/.test(e.message));
  } finally { if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev; await rm(dir, { recursive: true, force: true }); }
});

test('renders refuse early when the disk is too small', async () => {
  const need = estimateRenderBytes(1080, 1920, 60, 'high');
  assert.ok(need > 50e6 && need < 2e9, `estimate ${need}`);
  await assert.rejects(ensureDiskSpace(tmpdir(), Number.MAX_SAFE_INTEGER), (e: any) => e.code === 'E_NO_SPACE' && /free disk space/.test(e.hint));
  await ensureDiskSpace(tmpdir(), 1);
});

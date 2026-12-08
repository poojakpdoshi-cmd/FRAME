import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as api from '../packages/engine/src/api.ts';

test('layout split slides the picture down so the top of the frame shows the background', { timeout: 120_000 }, async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'frame-layout-'));
  t.after(() => rm(project, { recursive: true, force: true, maxRetries: 5 }));
  const ctx = { project, detail: 'standard' } as const;
  function ff(args: string[]) {
    const result = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', ...args]);
    assert.equal(result.status, 0, String(result.stderr ?? result.error));
    return result.stdout;
  }
  const file = path.join(project, 'bright.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=white:s=270x480:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  await api.importMedia(ctx, { paths: [file] });
  await api.edit(ctx, { ops: ['add v1', { op: 'loudness', lufs: 0 }, { op: 'layout', kind: 'split', at: 0, until: 2, shift: 0.25 }] });
  const job = await api.render(ctx, { preview: true, parallel: 1, wait: 60 });
  if (job.state !== 'done') assert.fail(JSON.stringify(await api.status({ ...ctx, detail: 'debug' }, { job: job.job as string })));
  const out = path.join(project, job.out as string);
  const luma = ff(['-ss', '1.0', '-i', out, '-vf', 'scale=270:480', '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
  assert.equal(luma.length, 270 * 480);
  const mean = (y0: number, y1: number) => {
    let sum = 0;
    for (let i = y0 * 270; i < y1 * 270; i++) sum += luma[i]!;
    return sum / ((y1 - y0) * 270);
  };
  assert.ok(mean(0, 100) < 20, `top rows are background: ${mean(0, 100)}`);
  assert.ok(mean(240, 400) > 100, `lower rows are the picture: ${mean(240, 400)}`);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { admitRender } from '../src/admission.ts';
import { ownerTag } from '../src/recovery.ts';

test('admission: sweeps dead-PID leases, enforces cross-process memory backpressure, scales parallelism, and honours abort', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-admit-test-'));
  try {
    // 1. Seed a dead-PID lease consuming 99999 MB -> must be swept immediately without blocking
    const deadTag = ownerTag(999999);
    await fsp.writeFile(
      path.join(dir, `lease-${deadTag}-dead.lease.json`),
      JSON.stringify({
        id: `lease-${deadTag}-dead`,
        pid: 999999,
        hostTag: deadTag.split('-')[0],
        host: os.hostname(),
        estUnitMB: 500,
        allocatedMB: 99999,
        par: 2,
        startedAt: Date.now() - 1000,
        heartbeatAt: Date.now() - 1000,
      }),
    );

    // 2. Host has 1600 MB free -> 72% safe budget = 1152 MB. Render 1 asks par=2 at estUnitMB=420, audio=240.
    // 420 + 240 = 660 <= 1152, 2*420 + 240 = 1080 <= 1152 -> Render 1 gets par=2, allocatedMB=1080.
    const g1 = await admitRender({ estUnitMB: 420, requestedPar: 2, budgetMB: 1024, audioOverheadMB: 240, freeMBOverride: 1600, admissionDir: dir });
    assert.equal(g1.admittedPar, 2);
    assert.equal(g1.allocatedMB, 1080);

    // 3. Render 2 arrives while Render 1 holds 1080/1152 MB -> remaining 72 MB < minProcessMB (660 MB) -> queues until g1 releases!
    let queuedCalled = false;
    let g2Resolved = false;
    const p2 = admitRender({
      estUnitMB: 420,
      requestedPar: 2,
      budgetMB: 1024,
      audioOverheadMB: 240,
      freeMBOverride: 1600,
      admissionDir: dir,
      onQueue: () => { queuedCalled = true; },
    }).then((g) => {
      g2Resolved = true;
      return g;
    });

    await new Promise((r) => setTimeout(r, 250));
    assert.equal(queuedCalled, true, 'backpressure callback fired when memory headroom exhausted');
    assert.equal(g2Resolved, false, 'second render blocks cleanly rather than over-committing RAM');

    // 4. Aborting a queued third render fails cleanly with E_CANCELLED
    const ac = new AbortController();
    const p3 = admitRender({
      estUnitMB: 420,
      requestedPar: 1,
      budgetMB: 1024,
      audioOverheadMB: 240,
      freeMBOverride: 1600,
      admissionDir: dir,
      signal: ac.signal,
    });
    setTimeout(() => ac.abort(), 80);
    await assert.rejects(() => p3, { code: 'E_CANCELLED' });

    // Release g1 -> g2 unblocks cleanly
    await g1.release();
    const g2 = await p2;
    assert.equal(g2Resolved, true);
    assert.ok(g2.waitedMs >= 150);
    await g2.release();

    // 5. Shared-host concurrency scaling: with 2500 MB free (safe=1800), Render A takes 1080, Render B fits (720 >= 660) and scales down from par=2 -> par=1
    const gA = await admitRender({ estUnitMB: 420, requestedPar: 2, budgetMB: 1024, audioOverheadMB: 240, freeMBOverride: 2500, admissionDir: dir });
    const gB = await admitRender({ estUnitMB: 420, requestedPar: 2, budgetMB: 1024, audioOverheadMB: 240, freeMBOverride: 2500, admissionDir: dir });
    assert.equal(gA.admittedPar, 2);
    assert.equal(gB.admittedPar, 1, 'concurrent render gracefully scales down unit parallelism instead of crashing');
    await gB.release();
    await gA.release();
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

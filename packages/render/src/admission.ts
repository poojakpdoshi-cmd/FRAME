/**
 * Phase 20 — Cross-process resource-aware render admission & backpressure.
 *
 * Independent CLI processes, MCP servers, and parallel render workers on the same machine
 * coordinate memory commitments through an atomic lock-protected lease directory rather than
 * blindly assuming each process owns the full host budget. Dead or stale leases are reclaimed
 * automatically via PID liveness + heartbeat expiry, and `AbortSignal` interrupts queued waits.
 */
import os from 'node:os';
import path from 'node:path';
import { promises as fsp, openSync, writeFileSync, closeSync, readFileSync, readdirSync, statSync, unlinkSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { TmepError } from '../../core/src/index.ts';
import { ownerTag, processIsGone } from './recovery.ts';

export interface RenderLeaseRecord {
  id: string;
  pid: number;
  hostTag: string;
  host: string;
  estUnitMB: number;
  allocatedMB: number;
  par: number;
  startedAt: number;
  heartbeatAt: number;
}

export interface AdmissionOptions {
  estUnitMB: number;
  requestedPar: number;
  budgetMB: number;
  audioOverheadMB?: number;
  freeMBOverride?: number;
  admissionDir?: string;
  maxWaitMs?: number;
  signal?: AbortSignal;
  onQueue?: (info: { activeRenders: number; committedMB: number; freeMB: number; waitedMs: number }) => void;
}

export interface AdmissionGrant {
  id: string;
  admittedPar: number;
  allocatedMB: number;
  budgetMB: number;
  freeMB: number;
  activeAtStart: number;
  committedAtStartMB: number;
  waitedMs: number;
  release: () => Promise<void>;
}

const HOST_TAG = ownerTag(process.pid).split('-')[0]!;
const LOCK_STALE_MS = 10_000;
const LEASE_STALE_MS = 45_000;
const HEARTBEAT_MS = 5_000;

export function admissionDir(override?: string): string {
  return override ?? process.env.FRAME_ADMISSION_DIR ?? process.env.TMEP_ADMISSION_DIR ?? path.join(os.tmpdir(), 'frame-render-leases');
}

function hostFreeMemoryMB(override?: number): number {
  if (override !== undefined && Number.isFinite(override) && override > 0) return Math.round(override);
  const env = Number(process.env.FRAME_HOST_FREE_MB);
  if (Number.isFinite(env) && env > 0) return Math.round(env);
  return Math.max(64, Math.round(os.freemem() / 1_048_576));
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new TmepError('E_CANCELLED', 'render cancelled while waiting for memory headroom'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(t);
      reject(new TmepError('E_CANCELLED', 'render cancelled while waiting for memory headroom'));
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function withDirLockSync<T>(dir: string, fn: () => T): T {
  mkdirSync(dir, { recursive: true });
  const lockPath = path.join(dir, 'admit.lock');
  const token = `${process.pid}:${HOST_TAG}:${Date.now()}:${randomBytes(4).toString('hex')}`;
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      const fd = openSync(lockPath, 'wx');
      try { writeFileSync(fd, token); } finally { closeSync(fd); }
      break;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw e;
      try {
        const raw = readFileSync(lockPath, 'utf8');
        const st = statSync(lockPath);
        const [pidStr, tag] = raw.split(':');
        const pid = Number(pidStr);
        const deadSameHost = tag === HOST_TAG && Number.isFinite(pid) && processIsGone(pid);
        const emptyAbandoned = !raw && Date.now() - st.mtimeMs > 1500;
        const expired = Date.now() - st.mtimeMs > LOCK_STALE_MS;
        if (deadSameHost || emptyAbandoned || expired) {
          try { unlinkSync(lockPath); continue; } catch { /* raced */ }
        }
      } catch { /* disappeared */ }
      if (Date.now() > deadline) {
        try { unlinkSync(lockPath); continue; } catch { /* fall through */ }
        break;
      }
      const until = Date.now() + 8;
      while (Date.now() < until) { /* brief spin under lock contention */ }
    }
  }
  try {
    return fn();
  } finally {
    try {
      if (readFileSync(lockPath, 'utf8') === token) unlinkSync(lockPath);
    } catch { /* already gone */ }
  }
}

async function sweepAndReadLeases(dir: string): Promise<RenderLeaseRecord[]> {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const live: RenderLeaseRecord[] = [];
  const now = Date.now();
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith('.lease.json')) continue;
    const p = path.join(dir, e.name);
    let rec: RenderLeaseRecord | undefined;
    try {
      rec = JSON.parse(await fsp.readFile(p, 'utf8')) as RenderLeaseRecord;
    } catch {
      const age = await fsp.stat(p).then((s) => now - s.mtimeMs, () => LEASE_STALE_MS + 1);
      if (age > 2000) await fsp.rm(p, { force: true }).catch(() => {});
      continue;
    }
    const dead = rec.hostTag === HOST_TAG && processIsGone(rec.pid);
    const stale = !Number.isFinite(rec.heartbeatAt) || now - rec.heartbeatAt > LEASE_STALE_MS;
    if (dead || stale) {
      await fsp.rm(p, { force: true }).catch(() => {});
      continue;
    }
    live.push(rec);
  }
  return live;
}

/**
 * Admit a render under shared cross-process host memory headroom.
 * Applies backpressure when active sibling renders already fill safe host commit space, and
 * gracefully scales down per-render unit parallelism when sharing the machine.
 */
export async function admitRender(opts: AdmissionOptions): Promise<AdmissionGrant> {
  const dir = admissionDir(opts.admissionDir);
  const audioOverheadMB = Math.max(64, opts.audioOverheadMB ?? 320);
  const estUnitMB = Math.max(64, Math.round(opts.estUnitMB));
  const requestedPar = Math.max(1, Math.round(opts.requestedPar));
  const minProcessMB = estUnitMB + audioOverheadMB;
  const maxWaitMs = opts.maxWaitMs ?? 180_000;
  const tStart = Date.now();
  const leaseId = `lease-${ownerTag(process.pid)}-${randomBytes(4).toString('hex')}`;
  const leasePath = path.join(dir, `${leaseId}.lease.json`);

  let notifiedQueue = false;
  for (;;) {
    if (opts.signal?.aborted) {
      throw new TmepError('E_CANCELLED', 'render cancelled before admission');
    }
    const freeMB = hostFreeMemoryMB(opts.freeMBOverride);
    const safeHostMB = Math.max(minProcessMB, Math.floor(freeMB * 0.72));
    const waitedMs = Date.now() - tStart;

    let decision:
      | { granted: true; grant: Omit<AdmissionGrant, 'release'> }
      | { granted: false; activeRenders: number; committedMB: number }
      | undefined;

    await fsp.mkdir(dir, { recursive: true });
    // Sweep asynchronously outside lock first so dead leases vanish cleanly, then commit under lock.
    const swept = await sweepAndReadLeases(dir);
    withDirLockSync(dir, () => {
      const now = Date.now();
      const files = new Set(swept.map((s) => `${s.id}.lease.json`));
      // Include any newly written leases since the async sweep under the same atomic directory lock.
      let committedMB = 0;
      let activeCount = 0;
      for (const s of swept) {
        committedMB += s.allocatedMB;
        activeCount++;
      }
      try {
        // Re-scan synchronously inside lock for files added right after sweep.
        const curNames = (readDirSyncSafe(dir)).filter((n) => n.endsWith('.lease.json') && !files.has(n));
        for (const n of curNames) {
          try {
            const rec = JSON.parse(readFileSync(path.join(dir, n), 'utf8')) as RenderLeaseRecord;
            if (!(rec.hostTag === HOST_TAG && processIsGone(rec.pid)) && now - rec.heartbeatAt <= LEASE_STALE_MS) {
              committedMB += rec.allocatedMB;
              activeCount++;
            }
          } catch { /* ignore transient temp */ }
        }
      } catch { /* ignore */ }

      const remMB = safeHostMB - committedMB;
      const timedOut = waitedMs >= maxWaitMs;
      if (activeCount > 0 && remMB < minProcessMB && !timedOut) {
        decision = { granted: false, activeRenders: activeCount, committedMB };
        return;
      }

      const maxUnitBudgetFromHost = activeCount > 0
        ? Math.max(estUnitMB, remMB - audioOverheadMB)
        : Math.max(estUnitMB, safeHostMB - audioOverheadMB);
      const effectiveBudgetMB = Math.max(estUnitMB, Math.min(opts.budgetMB, maxUnitBudgetFromHost));
      const admittedPar = Math.max(1, Math.min(requestedPar, Math.floor(effectiveBudgetMB / estUnitMB)));
      const allocatedMB = admittedPar * estUnitMB + audioOverheadMB;

      const rec: RenderLeaseRecord = {
        id: leaseId,
        pid: process.pid,
        hostTag: HOST_TAG,
        host: os.hostname(),
        estUnitMB,
        allocatedMB,
        par: admittedPar,
        startedAt: now,
        heartbeatAt: now,
      };
      writeFileSync(leasePath, JSON.stringify(rec));
      decision = {
        granted: true,
        grant: {
          id: leaseId,
          admittedPar,
          allocatedMB,
          budgetMB: effectiveBudgetMB,
          freeMB,
          activeAtStart: activeCount,
          committedAtStartMB: committedMB,
          waitedMs,
        },
      };
    });

    if (decision && decision.granted) {
      const granted = decision.grant;
      let released = false;
      const hb = setInterval(() => {
        if (released) return;
        try {
          const cur = JSON.parse(readFileSync(leasePath, 'utf8')) as RenderLeaseRecord;
          cur.heartbeatAt = Date.now();
          writeFileSync(leasePath, JSON.stringify(cur));
        } catch { /* lease gone */ }
      }, HEARTBEAT_MS);
      hb.unref?.();

      return {
        ...granted,
        release: async () => {
          if (released) return;
          released = true;
          clearInterval(hb);
          await fsp.rm(leasePath, { force: true }).catch(() => {});
        },
      };
    }

    const q = decision as { activeRenders: number; committedMB: number };
    if (!notifiedQueue) {
      notifiedQueue = true;
      opts.onQueue?.({ activeRenders: q.activeRenders, committedMB: q.committedMB, freeMB, waitedMs });
    }
    const jitter = 120 + Math.floor(Math.random() * 140);
    await sleepAbortable(jitter, opts.signal);
  }
}

function readDirSyncSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

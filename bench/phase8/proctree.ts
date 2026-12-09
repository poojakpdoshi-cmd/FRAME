/**
 * Phase 8: full process-tree memory. Runs a command and samples the summed RSS of it and all descendants
 * (Node, Python model workers, FFmpeg) every 200 ms from /proc (Linux). Prints peak tree RSS, peak per
 * executable, wall time and the size of the model directory.
 *
 *   node bench/phase8/proctree.ts [--models <dir>] -- <command> [args...]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const sep = process.argv.indexOf('--');
const mi = process.argv.indexOf('--models');
const models = mi > 0 && mi < sep ? process.argv[mi + 1] : process.env.FRAME_MODELS;
const [cmd, ...args] = process.argv.slice(sep + 1);
if (!cmd || process.platform !== 'linux') { console.error('usage: proctree.ts [--models dir] -- cmd args (Linux /proc only)'); process.exit(2); }

const page = 4096;
function tree(root: number): { pid: number; name: string; rss: number }[] {
  const kids = new Map<number, number[]>(), info = new Map<number, { name: string; rss: number }>();
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const st = fs.readFileSync(`/proc/${d}/stat`, 'utf8'), close = st.lastIndexOf(')');
      const name = st.slice(st.indexOf('(') + 1, close), f = st.slice(close + 2).split(' ');
      const ppid = Number(f[1]), rss = Number(f[21]) * page;
      info.set(Number(d), { name, rss });
      (kids.get(ppid) ?? kids.set(ppid, []).get(ppid)!).push(Number(d));
    } catch { /* exited */ }
  }
  const out: { pid: number; name: string; rss: number }[] = [], todo = [root];
  while (todo.length) { const p = todo.pop()!; const i = info.get(p); if (i) out.push({ pid: p, ...i }); todo.push(...(kids.get(p) ?? [])); }
  return out;
}
const dirSize = (d?: string): number => { if (!d || !fs.existsSync(d)) return 0; let n = 0; for (const f of fs.readdirSync(d)) { const p = path.join(d, f), s = fs.statSync(p); n += s.isDirectory() ? dirSize(p) : s.size; } return n; };

const t0 = Date.now();
const child = spawn(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] });
let peak = 0, atPeak: string[] = []; const byName = new Map<string, number>();
const iv = setInterval(() => {
  const t = tree(child.pid!);
  const tot = t.reduce((s, p) => s + p.rss, 0);
  if (tot > peak) { peak = tot; atPeak = t.filter((p) => p.rss > 50 * 1048576).map((p) => { let c = ''; try { c = fs.readFileSync(`/proc/${p.pid}/cmdline`, 'utf8').replace(/\0/g, ' ').slice(0, 160); } catch { /* gone */ } return `${Math.round(p.rss / 1048576)}MB ${c}`; }); }
  const sum = new Map<string, number>(); for (const p of t) sum.set(p.name, (sum.get(p.name) ?? 0) + p.rss);
  for (const [k, v] of sum) byName.set(k, Math.max(byName.get(k) ?? 0, v));
}, 200);
child.on('close', (code) => {
  clearInterval(iv);
  const mb = (x: number) => Math.round(x / 1048576);
  console.error(JSON.stringify({ exit: code, wallMs: Date.now() - t0, peakTreeMB: mb(peak), peakByExecutableMB: Object.fromEntries([...byName].map(([k, v]) => [k, mb(v)])), modelDirMB: mb(dirSize(models)), ...(process.env.PROCTREE_PEAK && { atPeak }) }));
  process.exit(code ?? 1);
});

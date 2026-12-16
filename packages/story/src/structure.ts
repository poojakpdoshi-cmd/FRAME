/**
 * Structure fitting: lines up a talk whose sentences carry story roles against a structure from the library, the way
 * an editor checks a paper edit against the shape they are cutting to. Sentences with the same role in a row are one
 * run; a run fills the next beat that takes its role (a beat that repeats takes several); a run no beat can take in
 * order is out of place; a must-have beat no run fills is missing. Dynamic programming finds the best line-up.
 *
 * Pure and explainable: every finding says which beat, where, and why. The self-check turns findings into advisories
 * (story is a judgement; the style can mark a finding as intended).
 */
import type { StoryRole } from './roles.ts';
import type { Structure } from './structures.ts';

export interface RoleUnit { t0: number; t1: number; role?: StoryRole | undefined; text?: string }
export interface FitBeat { slot: number; role: StoryRole; t0: number; t1: number; units: number[] }
export interface StructureFinding { code: string; severity: 'defect' | 'advisory' | 'info'; msg: string; at?: number }
export interface StructureFit {
  id: string; genre: string; name: string;
  /** 0..1: must-have beats found (70%) and runs in order (30%), plus a little for optional beats found. */
  score: number;
  /** For ranking fits that score the same: optional beats found, and runs in the beat named for their own role. */
  rank: number;
  coverage: number;
  order: number;
  beats: FitBeat[];
  missing: StoryRole[];
  misplaced: { unit: number; role: StoryRole; t: number; inStructure: boolean }[];
  findings: StructureFinding[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const fmt = (t: number) => `${t.toFixed(1)} s`;

interface Run { role: StoryRole; units: number[]; t0: number; t1: number }

function runsOf(units: RoleUnit[]): Run[] {
  const out: Run[] = [];
  units.forEach((u, k) => {
    if (!u.role || u.role === 'aside') { const last = out.at(-1); if (last) last.t1 = Math.max(last.t1, u.t1); return; }
    const last = out.at(-1);
    if (last && last.role === u.role && last.units.at(-1) === k - 1) { last.units.push(k); last.t1 = u.t1; }
    else out.push({ role: u.role, units: [k], t0: u.t0, t1: u.t1 });
  });
  return out;
}

const takes = (b: Structure['beats'][number], r: StoryRole) => b.role === r || !!b.alt?.includes(r);

/** Fits a labelled talk (units in time order) to a structure. `dur` is the edit's length in seconds. */
export function fitStructure(units: RoleUnit[], s: Structure, dur: number): StructureFit {
  const runs = runsOf(units);
  const slots = s.beats, n = runs.length, m = slots.length;
  const W = (j: number) => (slots[j]!.must ? 2 : 1);
  const MISS = (j: number) => (slots[j]!.must ? 2 : 0);
  const SKIP = 1;
  // dp[i][j]: best score after i runs, the last filled beat being j-1 (j = 0: none yet).
  const NEG = -1e9;
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(NEG));
  const from = Array.from({ length: n + 1 }, () => new Array<[number, number, 'skip' | 'stay' | 'next']>(m + 1));
  dp[0]![0] = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= m; j++) {
      const v = dp[i]![j]!;
      if (v <= NEG) continue;
      const set = (jj: number, val: number, how: 'skip' | 'stay' | 'next') => { if (val > dp[i + 1]![jj]!) { dp[i + 1]![jj] = val; from[i + 1]![jj] = [i, j, how]; } };
      set(j, v - SKIP, 'skip');
      if (j > 0 && takes(slots[j - 1]!, runs[i]!.role)) set(j, v, 'stay');
      let miss = 0;
      for (let s2 = j; s2 < m; s2++) {
        if (takes(slots[s2]!, runs[i]!.role)) set(s2 + 1, v + W(s2) - miss, 'next');
        miss += MISS(s2);
      }
    }
  }
  let best = NEG, bj = 0;
  for (let j = 0; j <= m; j++) {
    let miss = 0;
    for (let s2 = j; s2 < m; s2++) miss += MISS(s2);
    if (dp[n]![j]! - miss > best) { best = dp[n]![j]! - miss; bj = j; }
  }
  // Walk back: which beat each run filled.
  const slotOf = new Array<number>(n).fill(-1);
  for (let i = n, j = bj; i > 0;) {
    const [pi, pj, how] = from[i]![j]!;
    if (how !== 'skip') slotOf[i - 1] = j - 1;
    i = pi; j = pj;
  }

  const beats: FitBeat[] = [];
  runs.forEach((r, i) => {
    const sl = slotOf[i]!;
    if (sl < 0) return;
    const b = beats.find((x) => x.slot === sl);
    if (b) { b.units.push(...r.units); b.t1 = r.t1; } else beats.push({ slot: sl, role: slots[sl]!.role, t0: r.t0, t1: r.t1, units: [...r.units] });
  });
  const filled = new Set(beats.map((b) => b.slot));
  const missing = slots.flatMap((b, j) => (b.must && !filled.has(j) ? [b.role] : []));
  const misplaced = runs.flatMap((r, i) => (slotOf[i]! < 0 ? [{ unit: r.units[0]!, role: r.role, t: r2(r.t0), inStructure: slots.some((b) => takes(b, r.role)) }] : []));
  const mustN = slots.filter((b) => b.must).length, optN = m - mustN;
  const coverage = mustN ? (mustN - missing.length) / mustN : 1;
  const order = 1 - misplaced.length / Math.max(1, runs.length);
  const optFound = slots.filter((b, j) => !b.must && filled.has(j)).length;
  const score = r2(Math.min(1, 0.7 * coverage + 0.3 * order + (optN ? 0.02 * optFound / optN : 0)));
  const placedRuns = runs.filter((_, i) => slotOf[i]! >= 0);
  const own = placedRuns.filter((r) => slots[slotOf[runs.indexOf(r)]!]!.role === r.role).length;
  const rank = 0.7 * coverage + 0.3 * order + (optN ? 0.02 * optFound / optN : 0) + (placedRuns.length ? 0.01 * own / placedRuns.length : 0);

  const findings: StructureFinding[] = [];
  for (const role of missing) findings.push({ code: 'missing-beat', severity: 'advisory', msg: `${s.name}: no ${role} beat (${slots.find((b) => b.role === role)!.why})` });
  for (const x of misplaced) {
    findings.push(x.inStructure
      ? { code: 'beat-order', severity: 'advisory', msg: `${s.name}: a ${x.role} at ${fmt(x.t)} comes out of the structure's order`, at: x.t }
      : { code: 'extra-beat', severity: 'info', msg: `${s.name}: a ${x.role} at ${fmt(x.t)} has no place in this structure (keep it short or cut it)`, at: x.t });
  }
  for (const b of beats) {
    const spec = slots[b.slot]!, len = b.t1 - b.t0;
    if (spec.len && len > spec.len[1]! + 0.5) findings.push({ code: 'beat-too-long', severity: 'advisory', msg: `${s.name}: the ${b.role} runs ${fmt(len)} (at most ${spec.len[1]} s)`, at: r2(b.t0) });
    const runsIn = runs.filter((_, i) => slotOf[i] === b.slot).length;
    if (spec.repeat && runsIn > spec.repeat[1]!) findings.push({ code: 'beat-repeats', severity: 'info', msg: `${s.name}: ${runsIn} ${b.role} stretches (at most ${spec.repeat[1]})`, at: r2(b.t0) });
    if (spec.at && dur > 0 && b.t0 / dur < spec.at[0]! - 0.02) {
      findings.push({ code: b.role === 'cta' ? 'cta-not-at-end' : 'beat-early', severity: 'advisory', msg: `${s.name}: the ${b.role} starts at ${fmt(b.t0)}, ${Math.round((b.t0 / dur) * 100)}% in (from ${Math.round(spec.at[0]! * 100)}%)`, at: r2(b.t0) });
    }
  }
  // Hook timing and asks.
  const first = units.find((u) => u.t1 > u.t0);
  if (first && first.t0 > s.hook.firstWordBy) findings.push({ code: 'slow-open', severity: 'advisory', msg: `the first word comes at ${fmt(first.t0)} (by ${s.hook.firstWordBy} s)`, at: 0 });
  const hook = beats.find((b) => b.role === 'hook' && b.slot === 0);
  if (!hook && slots[0]!.role === 'hook' && units.length) findings.push({ code: 'late-hook', severity: 'advisory', msg: `${s.name}: the opening is not a hook (the key line should land in the first ${s.hook.landsBy} s)`, at: 0 });
  else if (hook && hook.t0 > s.hook.landsBy) findings.push({ code: 'late-hook', severity: 'advisory', msg: `${s.name}: the hook starts at ${fmt(hook.t0)} (by ${s.hook.landsBy} s)`, at: r2(hook.t0) });
  const asks = units.filter((u) => u.role === 'cta');
  if (s.cta && asks.length > s.cta.maxAsks) {
    const runsOfCta = runs.filter((r) => r.role === 'cta').length;
    if (runsOfCta > s.cta.maxAsks) findings.push({ code: 'many-asks', severity: 'advisory', msg: `${runsOfCta} separate calls to action (one ask converts better)`, at: r2(asks[1]!.t0) });
  }
  return { id: s.id, genre: s.genre, name: s.name, score, rank: Math.round(rank * 10000) / 10000, coverage: r2(coverage), order: r2(order), beats, missing, misplaced, findings };
}

/** Every structure ranked for this talk; `open` when the best two are within 0.05 (the editor should choose). */
export function chooseStructure(units: RoleUnit[], structures: Structure[], dur: number): { fits: StructureFit[]; best?: StructureFit; open: boolean } {
  const fits = structures.map((s) => fitStructure(units, s, dur)).sort((a, b) => b.rank - a.rank || a.findings.length - b.findings.length);
  return { fits, ...(fits[0] && { best: fits[0] }), open: fits.length > 1 && fits[0]!.score - fits[1]!.score < 0.05 };
}

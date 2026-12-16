/**
 * Craft checks: professional editing rules the self-check applies once the editor has chosen a structure (the `story`
 * op). The structure's own findings (a missing beat, one out of order, a late hook, more than one ask) come from the
 * fitter; this adds the rhythm of the cut. All are advisories: story and rhythm are judgements, and a style can mark
 * one as intended.
 */
import type { Timeline } from '../../core/src/index.ts';
import { layout } from '../../core/src/timeline.ts';
import type { StructureFit } from '../../story/src/structure.ts';
import type { Structure } from '../../story/src/structures.ts';
import type { CheckFinding } from './self-check.ts';

const r2 = (x: number) => Math.round(x * 100) / 100;

/** The fitter's findings as self-check findings. */
export function structureFindings(fit: StructureFit): CheckFinding[] {
  return fit.findings.map((f) => ({ code: f.code, severity: f.severity, msg: f.msg, ...(f.at !== undefined && { at: [f.at, f.at] as [number, number] }) }));
}

/**
 * Metronomic cutting: when every shot lasts about as long as the last, the cut has a beat the viewer stops noticing.
 * Shots are counted from the cuts between takes and the split-screen windows. A cut with b-roll is left alone (its
 * picture changes are not all counted here).
 */
export function rhythmFindings(tl: Timeline, rhythm: Structure['rhythm']): CheckFinding[] {
  if (tl.broll.length || rhythm.minSpread === undefined) return [];
  const placed = layout(tl);
  const dur = Math.max(0, ...placed.map((x) => x.start + x.dur));
  const changes = new Set<number>([0, r2(dur)]);
  for (const x of placed) changes.add(r2(x.start));
  for (const w of tl.layout ?? []) { changes.add(r2(w.at)); changes.add(r2(w.until)); }
  const t = [...changes].filter((x) => x >= 0 && x <= dur).sort((a, b) => a - b);
  const shots = t.slice(1).map((x, i) => x - t[i]!).filter((d) => d > 0.05);
  if (shots.length < 6) return [];
  const mean = shots.reduce((a, b) => a + b, 0) / shots.length;
  const sd = Math.sqrt(shots.reduce((a, b) => a + (b - mean) ** 2, 0) / shots.length);
  const cv = sd / mean;
  if (cv >= rhythm.minSpread) return [];
  return [{ code: 'metronomic-cutting', severity: 'advisory', msg: `${shots.length} shots all about ${mean.toFixed(1)} s long (spread ${cv.toFixed(2)}, under ${rhythm.minSpread}): vary them, holding the reveal and quickening the list` }];
}

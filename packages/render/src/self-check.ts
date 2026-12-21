/**
 * Self-check: FRAME judges its own edit the way an editor reviews a cut before handing it over.
 *
 * The render inspector and the editorial checks report everything they can measure, which on a styled reel is a
 * long list: a style's panels over captions, its sound cues on stressed words, its five type families are all
 * "findings" to a generic checker. The self-check reads that list against what the edit set out to do:
 * - a defect (an objective fault: a clipped word, a flashing caption, unreadable text, picture and sound apart)
 *   stays a defect whatever the style;
 * - an advisory the style pack declares intended (`checks.intended`) is counted, with the pack's reason, not shown;
 * - a colour jump where a split screen starts or ends is the layout changing, not a mismatched cut;
 * - the rest are kept, the most useful first.
 * It also checks what the generic checks cannot: whether a shot still shows the camera being started or stopped
 * (from the take edges read from the picture).
 * The verdict is short on purpose: an agent (or the owner) reads a few lines, not forty findings.
 */
import { layout, type Timeline, type TakeEdge } from '../../core/src/index.ts';
import { critiqueScene } from '../../story/src/graphics-critic.ts';

export interface CheckFinding {
  code: string;
  severity: 'defect' | 'advisory' | 'info';
  msg: string;
  at?: [number, number];
  fixOps?: Record<string, unknown>[];
}

export interface CheckLine { code: string; msg: string; at?: [number, number]; fix?: true }

export interface Verdict {
  ok: 0 | 1;
  /** `ready`: nothing objective is wrong. `fix`: defects to fix (those with `fix` FRAME can fix itself). */
  verdict: 'ready' | 'fix';
  defects: CheckLine[];
  /** Advisories worth a look, most useful first (at most `maxAdvisories`). */
  advisories: CheckLine[];
  /** Advisories left out of `advisories` for length. */
  more: number;
  /** What the style does on purpose, by finding code: how many and why. */
  intended: Record<string, { n: number; why: string }>;
  /** Defects FRAME can fix by itself (their ops are in `fixOps`). */
  fixable: number;
  fixOps: Record<string, unknown>[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** `clean` with only the take edges on: it re-reads where each take settles and keeps every other cut as it is. */
export const CLEAN_EDGES_OP = { op: 'clean', maxPause: 3, retakes: false, fillers: false, stutters: false, ends: false, edges: true } as const;

/**
 * Shots that show the recording starting or stopping: the picture (not a held frame) reaches into the part of its
 * take before the camera settled or after it started moving again.
 */
export function settleFindings(tl: Timeline, edges: Record<string, TakeEdge | undefined>): CheckFinding[] {
  const out: CheckFinding[] = [];
  const F = 1 / tl.settings.fps;
  for (const p of layout(tl)) {
    const c = p.clip as typeof p.clip & { hold?: number; freeze?: number };
    const E = edges[c.src];
    if (!E || c.hold !== undefined) continue;
    const sp = c.speed || 1;
    const pic: [number, number] = c.freeze ? [c.in, c.in + F] : [c.in, c.out];
    if (E.headMove > 0 && pic[0] < E.head - F / 2) {
      const d = Math.min(p.dur, (Math.min(E.head, pic[1]) - pic[0]) / sp);
      out.push({ code: 'camera-settling', severity: 'defect', msg: `${c.id} shows ${c.src} ${r2(pic[0])}–${r2(Math.min(E.head, pic[1]))} s while the camera is still settling (steady from ${r2(E.head)} s)`, at: [r2(p.start), r2(p.start + d)], fixOps: [{ ...CLEAN_EDGES_OP }] });
    }
    if (E.tailMove > 0 && pic[1] > E.tail + F / 2) {
      const d = Math.min(p.dur, (pic[1] - Math.max(E.tail, pic[0])) / sp);
      out.push({ code: 'camera-stopping', severity: 'defect', msg: `${c.id} shows ${c.src} ${r2(Math.max(E.tail, pic[0]))}–${r2(pic[1])} s while the camera is being stopped (steady until ${r2(E.tail)} s)`, at: [r2(p.start + p.dur - d), r2(p.start + p.dur)], fixOps: [{ ...CLEAN_EDGES_OP }] });
    }
  }
  return out;
}

/**
 * The graphics critic's `fix` findings on the timeline's visual scenes, as advisories (a design lead's note, not a
 * defect: the scene still renders). Code `graphics-<critic code>`; `at` is the scene's start when it has a number.
 */
export function graphicsFindings(tl: Timeline): CheckFinding[] {
  const out: CheckFinding[] = [];
  for (const { id, spec } of tl.scenes ?? []) {
    let r: ReturnType<typeof critiqueScene>;
    try { r = critiqueScene(spec, { ...(tl.settings?.w && { W: tl.settings.w }), ...(tl.settings?.h && { H: tl.settings.h }) }); } catch { continue; }
    const t0 = typeof spec.at === 'number' ? spec.at : undefined;
    for (const f of r.findings) {
      if (f.severity !== 'fix') continue;
      out.push({ code: `graphics-${f.code}`, severity: 'advisory', msg: `scene ${id}: ${f.msg}. Fix: ${f.fix}`, ...(t0 !== undefined && { at: [r2(t0), r2(t0 + spec.duration)] as [number, number] }) });
    }
  }
  return out;
}

/** A shot shorter than this flashes past: no one reads it as a shot. */
export const FLASH_SHOT = 0.4;
/** Talk with no word for this long, inside the edit (not its ends), is dead air a cut should have taken out. */
export const DEAD_AIR = 0.5;
/** The op that cuts dead air down to a breath, from the audio. */
export const CLEAN_PAUSES_OP = { op: 'clean', maxPause: 0.3, edges: false } as const;

/**
 * The rhythm of the cut: a shot too short to see (a sliver of a take left between two cuts) is a defect; a stretch
 * with no word, inside the edit, is an advisory (a pause can be meant). `words` are timeline words in order.
 */
export function cutFindings(tl: Timeline, words: { w: string; s: number; e: number }[]): CheckFinding[] {
  const out: CheckFinding[] = [];
  const placed = layout(tl);
  for (const p of placed) {
    const c = p.clip as typeof p.clip & { hold?: number; freeze?: number };
    if (c.hold !== undefined || c.freeze) continue;
    if (p.dur < FLASH_SHOT - 1e-6 && placed.length > 1) out.push({ code: 'flash-shot', severity: 'defect', msg: `${c.id} plays ${r2(p.dur)} s of ${c.src} (${r2(c.in)}–${r2(c.out)} s): a shot this short flashes past; join it to a neighbour or cut it`, at: [r2(p.start), r2(p.start + p.dur)] });
  }
  for (let k = 1; k < words.length; k++) {
    const a = words[k - 1]!, b = words[k]!;
    if (b.s - a.e >= DEAD_AIR) out.push({ code: 'dead-air', severity: 'advisory', msg: `${r2(b.s - a.e)} s with no word between "${a.w}" and "${b.w}": a short-form cut keeps about 0.15 s`, at: [r2(a.e), r2(b.s)], fixOps: [{ ...CLEAN_PAUSES_OP }] });
  }
  return out;
}

/** Digital silence (dB): a recording's room never measures this low; only missing audio does. */
const DIGITAL_SILENCE = -90;
/** The shortest hole in the sound that is heard as one (s). */
const DROPOUT = 0.08;

/**
 * Holes in the rendered sound: digital silence between stretches that have a room. A take whose audio stream starts
 * after its picture (phones: ~0.3 s) plays nothing when a clip opens inside that lead; the room tone vanishes and
 * comes back, heard as the sound cutting out. `env` is the rendered audio's level (dB) every `hop` seconds.
 */
export function dropoutFindings(env: number[], hop: number): CheckFinding[] {
  const out: CheckFinding[] = [];
  const room = (k0: number, k1: number) => { const v = env.slice(Math.max(0, k0), Math.max(0, k1)).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)]! : -Infinity; };
  const side = Math.round(0.5 / hop), edge = Math.round(0.3 / hop);
  for (let k = edge; k < env.length - edge; k++) {
    if (!(env[k]! <= DIGITAL_SILENCE)) continue;
    let j = k;
    while (j < env.length && env[j]! <= DIGITAL_SILENCE) j++;
    if ((j - k) * hop >= DROPOUT - 1e-9 && j < env.length - edge && room(k - side, k) > DIGITAL_SILENCE + 10 && room(j, j + side) > DIGITAL_SILENCE + 10) {
      out.push({ code: 'audio-dropout', severity: 'defect', msg: `the sound drops to digital silence for ${r2((j - k) * hop)} s at ${r2(k * hop)} s: a clip opens before its take's audio starts (or the source has a gap); start it at the voice`, at: [r2(k * hop), r2(j * hop)] });
    }
    k = j;
  }
  return out;
}

/** Advisories that measure nothing on their own (shown last). */
const LOW = new Set(['contrast-not-measured', 'agent-motion-unchecked']);

/**
 * The verdict: defects kept, intended advisories counted with their reason, the rest ranked and capped.
 * `intended` maps a finding code to why the style does it (from the pack's `checks.intended`).
 */
export function judge(findings: CheckFinding[], tl: Timeline, o: { intended?: Record<string, string>; maxAdvisories?: number } = {}): Verdict {
  const intendedWhy = o.intended ?? {};
  const edges = (tl.layout ?? []).flatMap((w) => [w.at, w.until]);
  const nearLayoutEdge = (at?: [number, number]) => !!at && edges.some((t) => Math.abs((at[0] + at[1]) / 2 - t) <= 0.6);
  const short = (f: CheckFinding): CheckLine => ({ code: f.code, msg: f.msg.length > 160 ? `${f.msg.slice(0, 157)}...` : f.msg, ...(f.at && { at: f.at }), ...(f.fixOps?.length && { fix: true as const }) });
  const defects: CheckFinding[] = [], advisories: CheckFinding[] = [];
  const intended: Verdict['intended'] = {};
  const count = (code: string, why: string) => { (intended[code] ??= { n: 0, why }).n++; };
  for (const f of findings) {
    if (f.severity === 'defect') { defects.push(f); continue; }
    if (f.severity !== 'advisory') continue;
    if (intendedWhy[f.code]) { count(f.code, intendedWhy[f.code]!); continue; }
    if (f.code === 'colour-mismatch' && nearLayoutEdge(f.at)) { count(f.code, 'the split screen starts or ends here: the picture changes on purpose'); continue; }
    advisories.push(f);
  }
  // Two copies of one defect (the inspector and the editorial checks can both see it) are one.
  const seen = new Set<string>();
  const uniq = defects.filter((f) => { const k = `${f.code}|${f.at?.join(',') ?? ''}`; if (seen.has(k)) return false; seen.add(k); return true; });
  advisories.sort((a, b) => Number(LOW.has(a.code)) - Number(LOW.has(b.code)));
  const max = o.maxAdvisories ?? 5;
  const fixOps: Record<string, unknown>[] = [];
  const opSeen = new Set<string>();
  for (const f of uniq) for (const op of f.fixOps ?? []) { const k = JSON.stringify(op); if (!opSeen.has(k)) { opSeen.add(k); fixOps.push(op); } }
  return {
    ok: uniq.length ? 0 : 1,
    verdict: uniq.length ? 'fix' : 'ready',
    defects: uniq.map(short),
    advisories: advisories.slice(0, max).map(short),
    more: Math.max(0, advisories.length - max),
    intended,
    fixable: uniq.filter((f) => f.fixOps?.length).length,
    fixOps,
  };
}

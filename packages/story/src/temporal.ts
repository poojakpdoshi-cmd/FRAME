/**
 * FRAME Phase 14 — temporal and audiovisual reasoning.
 *
 * 1. Boundary records: for every clip boundary of the edit, compact evidence from the shared footage analysis and the
 *    transcript — source continuity, shot/scene change, brightness change, motion and camera direction on both sides,
 *    speech across the cut, the pause removed, audio level on both sides.
 * 2. Transition decisions: each boundary gets the treatment its evidence motivates — usually a plain cut — with a
 *    reason, a confidence and bounded alternatives; a budget prevents repetition and over-stimulation. Genre is not a
 *    switch: it only shifts budgets; content evidence decides.
 * 3. Sound cues: graphic and composition entrances get a cue only when it will not mask speech or break a quiet moment,
 *    placed exactly on the visual entrance and levelled against the speech around it.
 *
 * All rules are transparent and evidence-based; nothing here is learned, and none of it claims emotional understanding.
 */
import type { FootageAnalysis } from '../../media/src/footage.ts';

export interface PlacedLike { clip: { id: string; src: string; in: number; out: number; speed: number }; start: number; dur: number }
export interface WordLike { w: string; s: number; e: number }
export interface Boundary {
  /** Timeline time of the cut, and the clips on either side. */
  t: number; from: string; to: string;
  sameSource: boolean; sourceJump: number; sameShot: boolean; sameScene: boolean;
  lumaDelta: number; motion: [number, number]; camera: [number, number];
  /** Is a sentence still running across the cut? Is speech present right after it? */
  speechAcross: boolean; speechAfter: boolean; sentenceEnd: boolean;
  audio: [number, number];
  /** Kind of boundary in narrative terms. */
  role: 'jump-cut' | 'continuity' | 'section-change' | 'reorder';
}
import type { MatchCutAnalysis } from '../../media/src/matchcut.ts';
export type TreatmentKind = 'cut' | 'j-cut' | 'l-cut' | 'dissolve' | 'whip' | 'matchcut' | 'fade-through-black';
export interface TransitionDecision {
  boundary: number; t: number; to: string; from: string; kind: TreatmentKind; d: number; confidence: number; reason: string;
  alternatives: { kind: TreatmentKind; why: string }[]; ops: Record<string, unknown>[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const at = <T>(arr: T[] | undefined, t: number, step = 0.5): T | undefined => (arr && arr.length ? arr[Math.max(0, Math.min(arr.length - 1, Math.floor(t / step)))] : undefined);
const shotAt = (a: FootageAnalysis, t: number) => a.observed.shots.find((s) => t >= s.t0 - 1e-3 && t < s.t1 + 1e-3);
const sceneAt = (a: FootageAnalysis, shot?: string) => (shot ? a.inferred.scenes.find((s) => s.shots.includes(shot))?.id : undefined);

export function boundaryRecords(placed: PlacedLike[], analyses: Map<string, FootageAnalysis>, words: Record<string, WordLike[] | undefined>): Boundary[] {
  const out: Boundary[] = [];
  for (let i = 1; i < placed.length; i++) {
    const A = placed[i - 1]!, B = placed[i]!;
    const aa = analyses.get(A.clip.src), ab = analyses.get(B.clip.src);
    const ta = A.clip.out - 0.05, tb = B.clip.in + 0.05;
    const sa = aa && shotAt(aa, ta), sb = ab && shotAt(ab, tb);
    const sameSource = A.clip.src === B.clip.src, jump = sameSource ? B.clip.in - A.clip.out : Infinity;
    const wa = words[A.clip.src] ?? [], wb = words[B.clip.src] ?? [];
    const lastA = [...wa].reverse().find((w) => w.e <= A.clip.out + 0.05 && w.s >= A.clip.in - 0.05);
    const firstB = wb.find((w) => w.s >= B.clip.in - 0.05 && w.e <= B.clip.out + 0.05);
    const sentenceEnd = !lastA || /[.!?…]["')\]]?$/.test(lastA.w);
    const speechAfter = !!firstB && firstB.s - B.clip.in < 0.3;
    const sameShot = sameSource && !!sa && sa === sb, sameScene = sameSource && !!sa && !!sb && sceneAt(aa!, sa.id) === sceneAt(ab!, sb.id);
    // Roles: a reorder jumps back in source time; inside one shot a removed pause is a jump cut (mid-sentence) or a
    // continuity cut (between sentences); a finished sentence followed by different material is a section change;
    // a cut across shots in mid-sentence keeps the sentence's continuity.
    const role: Boundary['role'] = sameSource && jump < -0.05 ? 'reorder' : sameShot ? (sentenceEnd ? 'continuity' : 'jump-cut') : sentenceEnd ? 'section-change' : 'continuity';
    const cam = (a: FootageAnalysis | undefined, t: number) => at(a?.observed.camera, t)?.dx ?? 0;
    out.push({
      t: r2(B.start), from: A.clip.id, to: B.clip.id, sameSource, sourceJump: r2(Number.isFinite(jump) ? jump : 999), sameShot, sameScene,
      lumaDelta: r2(Math.abs((sa?.luma ?? 0) - (sb?.luma ?? 0))),
      motion: [r2(at(aa?.observed.motion, ta) ?? 0), r2(at(ab?.observed.motion, tb) ?? 0)],
      camera: [r2(cam(aa, ta)), r2(cam(ab, tb))],
      speechAcross: !sentenceEnd && speechAfter, speechAfter, sentenceEnd,
      audio: [r2(at(aa?.observed.audio, ta) ?? -90), r2(at(ab?.observed.audio, tb) ?? -90)],
      role,
    });
  }
  return out;
}

/**
 * Decide each boundary's treatment. Defaults to the cut; anything else needs evidence:
 *  - dissolve (softening): a section change with a large brightness jump (≥ 60 levels) — a hard cut would flash
 *  - whip: horizontal camera motion in the same direction on both sides (one side ≥ 0.2, the other ≥ 0.1 frame widths/s)
 *  - dissolve (section): a finished sentence into visually different material with little motion
 *  - J-cut: a section change where the next section starts speaking at once (the voice leads the picture in)
 *  - L-cut: a section change into a held moment (the outgoing sound carries under the new picture)
 * Visual candidates are chosen by priority under a budget (≥ `minGap` s apart, never the same visual treatment twice in
 * a row); a boundary that loses its visual treatment falls back to an audio bridge or a cut. Audio bridges ≤ 1 per 8 s.
 * Jump cuts inside continuous speech and cuts with speech running across them stay cuts.
 */
export function decideTransitions(bs: Boundary[], o: { visual: boolean; minGap?: number; preferDissolve?: boolean; matchCuts?: Record<string, MatchCutAnalysis> } = { visual: true }): TransitionDecision[] {
  const minGap = o.minGap ?? 6;
  type Cand = { kind: TreatmentKind; d: number; confidence: number; reason: string; ops: Record<string, unknown>[]; prio: number; alts: TransitionDecision['alternatives'] };
  const visual: (Cand | undefined)[] = bs.map((b) => {
    if (!o.visual || b.role === 'jump-cut' || b.role === 'continuity' || b.speechAcross) return undefined;
    const mc = o.matchCuts?.[`${b.from}->${b.to}`] ?? o.matchCuts?.[`${b.from}:${b.to}`];
    if (mc?.matched && mc.alignment) {
      return {
        kind: 'matchcut',
        d: 0.12,
        confidence: mc.confidence,
        prio: 0.95,
        reason: mc.reason,
        ops: [{ op: 'matchcut', fromClip: b.from, toClip: b.to, mode: 'feature', d: 0.12, align: { out: mc.alignment.out, in: mc.alignment.in, confidence: mc.alignment.confidence, inliers: mc.alignment.inliers, method: mc.alignment.method } }],
        alts: [{ kind: 'cut', why: 'plain cut drops the geometric continuity across frames' }],
      };
    }
    const ax = Math.abs(b.camera[0]), bx = Math.abs(b.camera[1]);
    if (b.lumaDelta >= 60) return { kind: 'dissolve', d: 0.3, confidence: 0.7, prio: 0.9, reason: `a ${Math.round(b.lumaDelta)}-level brightness jump at a section change: a short dissolve avoids a jarring flash`, ops: [{ op: 'transition', clip: b.to, type: 'fade', d: 0.3 }], alts: [{ kind: 'cut', why: 'the flash would read as an error' }, { kind: 'fade-through-black', why: 'heavier; marks a bigger break than the content has' }] };
    if (Math.sign(b.camera[0]) === Math.sign(b.camera[1]) && Math.max(ax, bx) >= 0.2 && Math.min(ax, bx) >= 0.1) return { kind: 'whip', d: 0.28, confidence: 0.6, prio: 0.6, reason: `the camera moves ${b.camera[0] < 0 ? 'right' : 'left'} on both sides (${b.camera[0]}, ${b.camera[1]} frame widths/s): the movement carries the cut`, ops: [{ op: 'transition', clip: b.to, type: b.camera[0] < 0 ? 'whip-pan-left' : 'whip-pan-right' }], alts: [{ kind: 'cut', why: 'a plain cut also works; the whip only rides the existing movement' }] };
    const calm = Math.max(...b.motion) < 12, different = !b.sameScene || b.lumaDelta > 20;
    if (b.sentenceEnd && different && calm && (o.preferDissolve || b.lumaDelta > 20 || !b.speechAfter)) return { kind: 'dissolve', d: o.preferDissolve ? 0.6 : 0.4, confidence: 0.55, prio: 0.5, reason: `a new section after a finished sentence, visually different (brightness Δ${b.lumaDelta}), little motion: a short dissolve marks the change`, ops: [{ op: 'transition', clip: b.to, type: 'fade', d: o.preferDissolve ? 0.6 : 0.4 }], alts: [{ kind: 'cut', why: 'faster; loses the sense of a new section' }, { kind: 'j-cut', why: 'keeps pace when the next line starts at once' }] };
    return undefined;
  });
  // Choose visual treatments by priority under the budget.
  const chosen = new Map<number, Cand>();
  for (const i of visual.map((c, i) => [c, i] as const).filter(([c]) => c).sort((x, y) => y[0]!.prio - x[0]!.prio || x[1] - y[1]).map(([, i]) => i)) {
    const c = visual[i]!, t = bs[i]!.t;
    const near = [...chosen.keys()].some((k) => Math.abs(bs[k]!.t - t) < minGap);
    const prev = [...chosen.keys()].filter((k) => k < i).sort((a, b) => b - a)[0], next = [...chosen.keys()].filter((k) => k > i).sort((a, b) => a - b)[0];
    const repeat = (prev !== undefined && chosen.get(prev)!.kind === c.kind && t - bs[prev]!.t < 15) || (next !== undefined && chosen.get(next)!.kind === c.kind && bs[next]!.t - t < 15);
    if (!near && !repeat) chosen.set(i, c);
  }
  const out: TransitionDecision[] = [];
  let lastAudio = -Infinity;
  bs.forEach((b, i) => {
    const push = (c: Omit<Cand, 'prio'>) => out.push({ boundary: i, t: b.t, from: b.from, to: b.to, kind: c.kind, d: c.d, confidence: r2(c.confidence), reason: c.reason, alternatives: c.alts, ops: c.ops });
    const v = chosen.get(i);
    if (v) return push(v);
    const lost = visual[i] ? [{ kind: visual[i]!.kind, why: `motivated (${visual[i]!.reason.split(':')[0]}) but over the transition budget` }] : [];
    if (b.role === 'jump-cut' || b.speechAcross) return push({ kind: 'cut', d: 0, confidence: 0.9, reason: b.role === 'jump-cut' ? 'a pause removed inside one shot and one sentence: a transition would blur the words; reframing handles the jump' : 'speech runs across the cut: keep it a clean cut', ops: [], alts: [] });
    if (b.role === 'continuity') return push({ kind: 'cut', d: 0, confidence: 0.8, reason: 'continuous material (same shot, or a cut inside a sentence): a clean cut keeps continuity', ops: [], alts: [{ kind: 'dissolve', why: 'would suggest time passing where none does' }] });
    if (b.t - lastAudio >= 8 && b.sentenceEnd) {
      lastAudio = b.t;
      if (b.speechAfter) return push({ kind: 'j-cut', d: 0.35, confidence: 0.6, reason: 'a new section begins speaking at once: the voice leads the new picture in (audio bridge)', ops: [{ op: 'jcut', clip: b.to, d: 0.35 }], alts: [{ kind: 'cut', why: 'acceptable; the voice would arrive with the picture' }, ...lost] });
      return push({ kind: 'l-cut', d: 0.3, confidence: 0.5, reason: 'a section ends on a held moment: the outgoing sound carries briefly under the new picture (audio bridge)', ops: [{ op: 'lcut', clip: b.from, d: 0.3 }], alts: [{ kind: 'cut', why: 'acceptable' }, ...lost] });
    }
    return push({ kind: 'cut', d: 0, confidence: 0.7, reason: 'a section change, but the budget or evidence does not motivate more than a cut', ops: [], alts: lost });
  });
  return out;
}

/**
 * Sound cues for visual entrances (graphics, compositions). A cue is added only when it serves the entrance and cannot
 * hurt the dialogue: never on a word being spoken in dense speech, never twice within `gap` s, never in quiet
 * preserved stretches; its level sits under the local speech level.
 */
export function soundCues(entrances: { t: number; id: string }[], words: WordLike[], o: { kind: string; quiet?: [number, number][]; gap?: number } ): { cues: { at: number; kind: string; vol: number; for: string; why: string }[]; skipped: { for: string; why: string }[] } {
  const cues: { at: number; kind: string; vol: number; for: string; why: string }[] = [], skipped: { for: string; why: string }[] = [];
  let last = -Infinity;
  for (const e of [...entrances].sort((x, y) => x.t - y.t)) {
    const near = words.filter((w) => w.e > e.t - 1.5 && w.s < e.t + 1.5);
    const density = near.length / 3, onWord = words.some((w) => e.t > w.s + 0.02 && e.t < w.e - 0.02);
    if ((o.quiet ?? []).some(([a, b]) => e.t >= a && e.t <= b)) { skipped.push({ for: e.id, why: 'quiet, preserved moment: silence serves it' }); continue; }
    if (e.t - last < (o.gap ?? 4)) { skipped.push({ for: e.id, why: `another cue ${r2(e.t - last)} s earlier` }); continue; }
    if (onWord && density > 2.2) { skipped.push({ for: e.id, why: `lands on a spoken word in dense speech (${r2(density)} words/s): it would mask dialogue` }); continue; }
    const vol = density > 1.5 ? -24 : density > 0 ? -20 : -16;
    cues.push({ at: r2(e.t), kind: o.kind, vol, for: e.id, why: density ? `entrance in a speech gap (${r2(density)} words/s nearby): a subtle cue at ${vol} dB` : `entrance without speech: a clear cue at ${vol} dB` });
    last = e.t;
  }
  return { cues, skipped };
}

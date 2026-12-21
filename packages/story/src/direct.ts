/**
 * Effect direction: which effect goes on which moment, under a style's grammar, with the reason for each.
 *
 * Input is the edited timeline (placed clips, timeline words) and the moments found in it (moments.ts). A style's
 * grammar maps moment kinds to effects in priority order; the director places them greedily (rule priority, then
 * strength), keeps a minimum gap and a per-minute budget, never repeats the same effect twice in a row, and hides
 * jump cuts by alternating the framing. Everything compiles to existing ops (fx kf/mblur, transition, sfx), so the
 * result stays editable and every placement says why it is there.
 *
 * No effect may cost a word: a transition overlaps its two shots, so one is placed only at a cut where silent footage
 * covers it, shortened to fit; motion effects (whip, pull, shake) are clip keyframes and overlap nothing. Re-running
 * replaces the previous direction: every op it emits is tagged 'direct' and a `strip direct` goes first.
 */
import type { Moment, MomentKind } from './moments.ts';
import { parseKeys, sampleKeys } from '../../core/src/index.ts';

/** Effects the director can compile. `transition:<type>` uses any FRAME transition at a cut. A grammar entry may
 * stack effects on one moment with '+', e.g. 'punch-hard+rgb'. */
export const DIRECT_EFFECTS = ['punch', 'punch-hard', 'push', 'pull', 'whip', 'shake', 'rgb', 'flash', 'focus', 'glitch'] as const;
export type DirectEffect = (typeof DIRECT_EFFECTS)[number] | `transition:${string}`;
/** Whether a grammar entry names only effects the director can place (`transitions` lists the valid types). */
export function isDirectEntry(entry: string, transitions: readonly string[]): boolean {
  return entry.split('+').every((e) => (DIRECT_EFFECTS as readonly string[]).includes(e) || (e.startsWith('transition:') && transitions.includes(e.slice(11))));
}

export interface EffectRule {
  on: MomentKind;
  /** Effects for this moment kind, in preference order; the rule does not use the same one twice running. */
  do: string[];
  /** Sound under the effect (an sfx kind). */
  sfx?: string;
  /** Only moments at least this strong (0-1). */
  min?: number;
}
export interface EffectGrammar {
  /** Hide jump cuts by alternating wide and tight framing ('leave' keeps every cut at the same framing). */
  jumpCuts?: 'alternate' | 'leave';
  /** The tight framing for alternate jump cuts. */
  tight?: number;
  /** Most motivated effects per minute. */
  perMin: number;
  /** Seconds between two effects. */
  minGap: number;
  /** In priority order: earlier rules win the budget. */
  rules: EffectRule[];
}
export interface DirectClip { id: string; start: number; dur: number; src: string }
export interface DirectInput {
  clips: DirectClip[];
  /** Timeline words, used to measure the silence at a cut. */
  words: { w: string; s: number; e: number }[];
  moments: Moment[];
  grammar: EffectGrammar;
  /** Largest total scale the source supports (framing x effect). */
  maxScale?: number;
  /** Subject focus (frame fractions) for the tight framing. */
  focus?: { x: number; y: number };
  /** How long a transition into this clip can be without overlapping a word (the engine pads the cut with silent
   * source footage). Without it the silence between the timeline words at the cut is the limit. */
  transitionFits?: (clipId: string, type: string, d: number) => number;
  /** The style's longest stretch without a visual change: a quieter stretch gets a slow push across its middle. */
  maxStatic?: number;
}
export interface Placement { t: number; moment: MomentKind | 'static'; word: string; effect: string; why: string }
export interface Direction { ops: Record<string, unknown>[]; placements: Placement[]; notes: string[] }

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** A cut this close to a moment carries the moment's effect. */
const CUT_SNAP = 0.35;
/** Shortest stretch worth its own framing: a flick of tight framing shorter than this reads as a glitch. */
const MIN_HOLD = 0.8;
/** Everything the director emits carries this tag, so a re-run replaces it (`strip direct`). */
const TAG = 'direct';
/** A move under 0.6 s with motion blur hides upscaling: whips and pulls may go this much past the held-framing limit. */
const BURST = 1.1;

/** When a style says nothing about movements, a measured movement (impact, point…) takes a punch-in or a shake. */
export const ACTION_RULE: EffectRule = { on: 'action', do: ['punch', 'shake'], min: 0.6 };

export function planDirection(i: DirectInput): Direction {
  const g0 = i.grammar;
  // Movements in the picture are the strongest motivation an effect can have: they go first when the style has no rule.
  const g = i.moments.some((m) => m.kind === 'action') && !g0.rules.some((r) => r.on === 'action') ? { ...g0, rules: [ACTION_RULE, ...g0.rules] } : g0;
  const clips = [...i.clips].sort((a, b) => a.start - b.start);
  const dur = clips.length ? clips.at(-1)!.start + clips.at(-1)!.dur : 0;
  const maxScale = i.maxScale ?? 1.15;
  const ops: Record<string, unknown>[] = [], placements: Placement[] = [], notes: string[] = [];
  if (!clips.length) return { ops, placements, notes };
  const blurred = new Set<string>();
  const clipAt = (t: number) => clips.find((c) => t >= c.start - 1e-6 && t < c.start + c.dur) ?? clips.at(-1)!;
  const cutNear = (t: number) => clips.slice(1).reduce<DirectClip | undefined>((b, c) => (Math.abs(c.start - t) <= CUT_SNAP && (!b || Math.abs(c.start - t) < Math.abs(b.start - t)) ? c : b), undefined);
  // Silence around a cut: from the last word that ends before it to the first word that starts after it.
  const silenceAt = (t: number) => {
    const before = i.words.filter((w) => w.e <= t + 0.02).at(-1)?.e ?? 0;
    const after = i.words.find((w) => w.s >= t - 0.02)?.s ?? dur;
    return Math.max(0, after - before);
  };

  // 1. Jump cuts: alternate wide and tight framing at each cut, unless a stretch is too short to read. Effects are
  // sized against this framing, so it is decided first.
  const tight = r3(Math.min(g.tight ?? 1.06, maxScale));
  const base = new Map<string, number>();
  let alternated = 0;
  if (g.jumpCuts === 'alternate' && tight > 1.005) {
    let cur = 1;
    clips.forEach((c, k) => {
      if (k > 0 && c.dur >= MIN_HOLD && clips[k - 1]!.dur >= MIN_HOLD * 0.5) { cur = cur > 1 ? 1 : tight; alternated++; }
      base.set(c.id, cur);
      if (cur > 1) ops.push(kf(c.id, [[0, cur]]));
    });
    notes.push(`jump cuts: alternated wide/${tight} framing on ${alternated} of ${clips.length - 1} cuts so the speaker does not jump in place`);
  }
  const room = (c: DirectClip) => maxScale / (base.get(c.id) ?? 1);

  // 2. Which moments get an effect: rule priority, then strength; only moments some effect of the rule fits; spaced
  // by minGap; within the per-minute budget.
  const budget = Math.max(1, Math.floor((g.perMin * dur) / 60));
  const ruleOf = (m: Moment) => g.rules.findIndex((r) => r.on === m.kind && m.strength >= (r.min ?? 0));
  const cands = i.moments.map((m) => ({ m, r: ruleOf(m) })).filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || b.m.strength - a.m.strength || a.m.t - b.m.t);
  type Fit = { e: string; out: Record<string, unknown>[]; how: string };
  const chosen: { m: Moment; r: number; fits: Fit[] }[] = [];
  const skipped: string[] = [];
  for (const c of cands) {
    if (chosen.length >= budget) { skipped.push(`${c.m.kind} "${c.m.word}"@${c.m.t} (budget ${g.perMin}/min)`); continue; }
    const near = chosen.find((x) => Math.abs(x.m.t - c.m.t) < g.minGap);
    if (near) { skipped.push(`${c.m.kind} "${c.m.word}"@${c.m.t} (${r2(Math.abs(near.m.t - c.m.t))}s from ${near.m.kind} "${near.m.word}")`); continue; }
    const tried = g.rules[c.r]!.do.map((e) => ({ e, got: compileEntry(e, c.m) }));
    const fits = tried.flatMap((x) => (typeof x.got === 'string' ? [] : [{ e: x.e, ...x.got }]));
    if (!fits.length) { skipped.push(`${c.m.kind} "${c.m.word}"@${c.m.t} (${tried.map((x) => `${x.e}: ${x.got as string}`).join('; ')})`); continue; }
    chosen.push({ ...c, fits });
  }
  chosen.sort((a, b) => a.m.t - b.m.t);

  // 3. Effects, in time order: the rule's first effect that fits, but not the one this rule used last time (variety)
  // and not the one just placed (no back-to-back repeats), unless nothing else fits.
  const ruleLast = new Map<number, string>();
  const trans: Record<string, unknown>[] = [];
  let last = '';
  for (const { m, r, fits } of chosen) {
    const rule = g.rules[r]!;
    const pick = fits.find((x) => x.e !== ruleLast.get(r) && x.e !== last) ?? fits.find((x) => x.e !== last) ?? fits[0]!;
    ruleLast.set(r, pick.e);
    last = pick.e;
    for (const o of pick.out) {
      if (o.kind === 'mblur') { if (blurred.has(String(o.clip))) continue; blurred.add(String(o.clip)); }
      (o.op === 'transition' ? trans : ops).push(o);
    }
    if (rule.sfx) ops.push({ op: 'sfx', kind: rule.sfx, at: r2(Math.max(0, m.t - 0.05)), vol: -16, tag: TAG });
    placements.push({ t: m.t, moment: m.kind, word: m.word, effect: pick.e + (rule.sfx ? `+${rule.sfx}` : ''), why: `${m.why} -> ${pick.how}` });
  }
  // 4. Static stretches: the style wants a visual change at least every maxStatic seconds. A stretch with no cut and
  // no effect gets a slow push across its middle, which splits it in two.
  if (i.maxStatic) {
    const marks = [...new Set([0, dur, ...clips.map((c) => c.start), ...placements.map((p) => p.t)])].sort((a, b) => a - b);
    for (let k = 1; k < marks.length; k++) {
      const gs = marks[k - 1]!, gap = marks[k]! - gs;
      if (gap <= i.maxStatic + 1e-6) continue;
      const t = gs + gap / 2 - 0.2, c = clipAt(t);
      const d = r2(Math.min(2.5, gs + gap - t - 0.2, c.start + c.dur - t)), to = r3(Math.min(1.06, room(c)));
      if (d < 1 || to < 1.03) { notes.push(`static ${r2(gap)}s at ${r2(gs)}s left as is: no room for a push`); continue; }
      ops.push(kf(c.id, [[t - c.start, 1], [t - c.start + d, to, 0, 0, 'smooth']]));
      placements.push({ t: r2(t), moment: 'static', word: '', effect: 'push', why: `${r2(gap)}s with no visual change (the style wants one every ${i.maxStatic}s) -> slow push to ${to}x over ${d}s` });
    }
    placements.sort((a, b) => a.t - b.t);
  }
  if (skipped.length) notes.push(`not placed: ${skipped.slice(0, 8).join('; ')}${skipped.length > 8 ? ` (+${skipped.length - 8})` : ''}`);
  // The previous direction goes first; transitions go last: they move clip edges, and every other op is anchored to
  // a clip by then.
  return { ops: [{ op: 'strip', tag: TAG }, ...spill(ops), ...trans], placements, notes };

  /**
   * An effect that outlasts its shot carries on into the next ones: its curve is cut at the cut and continued,
   * sampled frame by frame, on the other side, so a short shot never snaps the frame back mid-move.
   */
  function spill(list: Record<string, unknown>[]): Record<string, unknown>[] {
    const STEP = 1 / 30;
    const at = new Map(i.clips.map((c, k) => [c.id, k]));
    const blurred = new Map(list.filter((o) => o.kind === 'mblur').map((o) => [o.clip as string, o.frames as number]));
    const key = (t: number, s: number, x: number, y: number, first: boolean) => {
      const lim = Math.max(0, (s - 1) / 2), cl = (v: number) => r3(Math.max(-lim, Math.min(lim, v)));
      return `${r3(t)}:s=${r3(s)},x=${cl(x)},y=${cl(y)}${first ? '' : ',e=linear'}`;
    };
    return list.flatMap((o) => {
      const k = o.op === 'fx' && o.kind === 'kf' && typeof o.keys === 'string' ? at.get(o.clip as string) : undefined;
      if (k === undefined) return [o];
      const c = i.clips[k]!;
      const ks = parseKeys(o.keys);
      const T = ks[ks.length - 1]!.t;
      if (ks.length < 2 || T <= c.dur + 1e-3) return [o];
      const v = (t: number) => [sampleKeys(ks, 's', t), sampleKeys(ks, 'x', t), sampleKeys(ks, 'y', t)] as const;
      const sampled = (clip: string, from: number, to: number, off: number) => {
        const pts: string[] = [];
        for (let t = from; t < to - 1e-6; t += STEP) pts.push(key(t, ...v(t + off), !pts.length));
        pts.push(key(to, ...v(to + off), !pts.length));
        return { op: 'fx', kind: 'kf', clip, keys: pts.join(';'), tag: TAG };
      };
      // This shot: its own keys up to the cut, then the curve sampled to the cut.
      const own = ks.filter((q) => q.t < c.dur - 1e-3);
      const lastOwn = own[own.length - 1]?.t ?? 0;
      const head = own.map((q, j) => key(q.t, ...v(q.t), !j));
      const tailPts = sampled(c.id, lastOwn, c.dur, 0).keys.split(';').slice(1).map((p) => (p.includes(',e=') ? p : `${p},e=linear`));
      const out: Record<string, unknown>[] = [{ ...o, keys: [...head, ...tailPts].join(';') }];
      // The shots after it, for as long as the curve runs.
      for (let n = k + 1; n < i.clips.length; n++) {
        const d = i.clips[n]!;
        const off = d.start - c.start;
        if (off >= T - 1e-3) break;
        out.push(sampled(d.id, 0, Math.min(d.dur, T - off), off));
        const fr = blurred.get(c.id);
        if (fr) out.push(blur(d.id, fr));
      }
      return out;
    });
  }

  /** A tagged transform on a clip: keys are [clip-local t, scale, x?, y?, ease?], scaled about the subject's focus. */
  function kf(clip: string, keys: [number, number, number?, number?, string?][]): Record<string, unknown> {
    const f = i.focus ?? { x: 0.5, y: 0.5 };
    const pos = keys.map(([, s, dx = 0, dy = 0]) => {
      const lim = (s - 1) / 2, cl = (v: number) => r3(Math.max(-lim, Math.min(lim, v)));
      return [cl((f.x - 0.5) * (1 - s) + dx), cl((f.y - 0.5) * (1 - s) + dy)] as const;
    });
    // Each property is keyed on its own: once x or y moves, every key states it, so it comes back to 0 with the scale.
    const anyX = pos.some(([x]) => x), anyY = pos.some(([, y]) => y);
    const k = keys.map(([t, s, , , e], j) => {
      const [x, y] = pos[j]!;
      return `${r3(t)}:s=${r3(s)}${anyX ? `,x=${x}` : ''}${anyY ? `,y=${y}` : ''}${j && e ? `,e=${e}` : ''}`;
    });
    return { op: 'fx', kind: 'kf', clip, keys: k.join(';'), tag: TAG };
  }
  function blur(clip: string, frames: number): Record<string, unknown> {
    return { op: 'fx', kind: 'mblur', clip, frames, tag: TAG };
  }

  /** A grammar entry: one effect, or several stacked with '+'; it fits only if every part fits. */
  function compileEntry(entry: string, m: Moment): { out: Record<string, unknown>[]; how: string } | string {
    const parts = entry.split('+').map((e) => ({ e, got: compile(e as DirectEffect, m) }));
    const bad = parts.find((x) => typeof x.got === 'string');
    if (bad) return parts.length > 1 ? `${bad.e}: ${bad.got as string}` : (bad.got as string);
    const ok = parts.map((x) => x.got as { out: Record<string, unknown>[]; how: string });
    return { out: ok.flatMap((x) => x.out), how: ok.map((x) => x.how).join(' + ') };
  }
  function pulse(clip: string, kind: string, at: number, d: number): Record<string, unknown> {
    return { op: 'fx', kind, clip, at: r3(at), d: r2(d), tag: TAG };
  }

  function compile(e: DirectEffect, m: Moment): { out: Record<string, unknown>[]; how: string } | string {
    const c = clipAt(m.t);
    const local = r3(Math.max(0, m.t - c.start));
    const left = c.start + c.dur - m.t;
    const cap = room(c);
    if (e === 'punch' || e === 'punch-hard') {
      // Snap in, hold, ease back: the punch op's shape, as a tagged transform.
      const to = r3(Math.min(e === 'punch' ? 1.1 : 1.16, cap));
      if (to < 1.03) return 'no zoom room left at this framing';
      const d = r2(Math.min(e === 'punch' ? 0.6 : 0.45, Math.max(0.25, left)));
      const up = Math.min(e === 'punch' ? 0.12 : 0.06, d * 0.25), down = Math.min(0.3, d * 0.25);
      return { out: [kf(c.id, [[local, 1], [local + up, to, 0, 0, 'out'], [Math.max(local + up + 0.05, local + d - down), to, 0, 0, 'linear'], [local + d, 1, 0, 0, 'io']])], how: `${e === 'punch' ? 'punch-in' : 'hard punch-in'} ${to}x for ${d}s` };
    }
    if (e === 'push') {
      const to = r3(Math.min(1.08, cap));
      if (to < 1.03) return 'no zoom room left at this framing';
      if (left < 1) return 'shot ends too soon for a push';
      const d = r2(Math.min(left, Math.min(3, Math.max(1.2, m.end - m.t))));
      return { out: [kf(c.id, [[local, 1], [local + d, to, 0, 0, 'smooth']])], how: `slow push to ${to}x over ${d}s` };
    }
    if (e === 'pull') {
      // An entrance: the shot starts close and settles to its framing, so the first frame already moves.
      const from = r3(Math.min(1.18, cap * BURST));
      if (from < 1.05) return 'no zoom room for a pull';
      return { out: [kf(c.id, [[local, from], [local + 0.55, 1, 0, 0, 'out']]), blur(c.id, 3)], how: `opens at ${from}x and pulls back in 0.55s (motion-blurred)` };
    }
    if (e === 'whip') {
      // A whip-in on the incoming shot of a cut: fast slide and zoom settle with motion blur, no audio overlap.
      const cut = cutNear(m.t);
      if (!cut) return 'no cut within 0.35s to whip into';
      const s = r3(Math.min(1.2, room(cut) * BURST));
      if (s < 1.06) return 'no zoom room for a whip';
      return { out: [kf(cut.id, [[0, s, ((s - 1) / 2) * 0.9], [0.18, 1, 0, 0, 'out']]), blur(cut.id, 4)], how: `whip-in on the cut at ${r2(cut.start)}s (0.18s, motion-blurred)` };
    }
    if (e === 'shake') {
      // An impact: a short decaying shake at a slight scale so no edge shows.
      if (left < 0.35) return 'shot ends too soon for a shake';
      const a = 0.012, s = r3(Math.min(1.04, cap));
      if (s < 1.03) return 'no zoom room for a shake';
      const k: [number, number, number, number][] = [[0, 1, 0, 0], [0.04, s, a, -a * 0.7], [0.08, s, -a * 0.8, a * 0.6], [0.13, s, a * 0.5, a * 0.4], [0.19, s, -a * 0.3, -a * 0.25], [0.26, 1, 0, 0]];
      return { out: [kf(c.id, k.map(([t, sc, x, y]) => [local + t, sc, x, y, 'linear']))], how: 'impact shake 0.26s' };
    }
    if (e === 'rgb' || e === 'glitch') {
      // Accents on the word itself.
      const d = e === 'rgb' ? 0.3 : 0.2;
      if (left < d) return 'shot ends too soon';
      return { out: [pulse(c.id, e, local, d)], how: `${e === 'rgb' ? 'RGB split' : 'glitch'} ${d}s` };
    }
    if (e === 'flash' || e === 'focus') {
      // Into the incoming shot of a cut when there is one (no audio overlap, unlike a transition), else on the word.
      const cut = cutNear(m.t), tgt = cut ?? c, at = cut ? 0 : local, d = e === 'flash' ? 0.2 : 0.45;
      if (tgt.dur - at < d) return 'shot ends too soon';
      const what = e === 'flash' ? 'white flash' : 'focus pull';
      return { out: [pulse(tgt.id, e, at, d)], how: cut ? `${what} into the cut at ${r2(cut.start)}s (${d}s)` : `${what} on the word (${d}s)` };
    }
    if (e.startsWith('transition:')) {
      const cut = cutNear(m.t);
      if (!cut) return 'no cut within 0.35s for a transition';
      const type = e.slice(11);
      const quiet = i.transitionFits ? i.transitionFits(cut.id, type, 0.3) : silenceAt(cut.start) * 0.8;
      const d = r2(Math.min(0.3, quiet));
      if (d < 0.15) return `only ${r2(quiet)}s of silent footage at the cut: a transition would blur words`;
      return { out: [{ op: 'transition', clip: cut.id, type, d, tag: TAG }], how: `${type} transition ${d}s on the cut at ${r2(cut.start)}s (over silent footage)` };
    }
    return `unknown effect "${e}"`;
  }
}

/**
 * Cinematic camera intelligence (#102): motivated moves on existing footage instead of a punch-in schedule.
 *
 * Each segment (timeline time) gets a decision with its reason:
 *  - push-in   on a statement that carries the piece (hook, payoff/proof, a takeaway the model marked important, or
 *              emphasis), slow and eased across the sentence, centred on the subject's eyeline;
 *  - pull-out  back to the wide when a new idea starts after a push (a reset, not a bounce);
 *  - drift     a barely perceptible creep through a long static stretch;
 *  - hold      where movement would hurt: a moment marked to be left alone, readable screen content, or a graphic on
 *              screen (the composition is already moving), and after a push (no repetition).
 * Moves respect a per-minute budget and a minimum spacing, keep the focus point steady in frame (offsets compensate the
 * scale), never reveal the frame edge, and never zoom past what the source resolution supports (≤ 15 % upscale).
 * They compile to the clip transform keyframes (fx kf), so they stay editable and render on the existing path.
 */
import type { Placed } from '../../core/src/index.ts';

export interface CameraSegment { t0: number; t1: number; purpose: string; key?: boolean; restraint?: boolean; screen?: boolean; why?: string }
export interface CameraContext {
  /** Subject focus point in frame fractions (eyeline). */
  focus?: { x: number; y: number };
  /** Largest scale the source resolution supports. */
  maxScale: number;
  /** Timeline spans with graphics on screen. */
  busy?: [number, number][];
  perMinute?: number;
}
export interface CameraMove { kind: 'push-in' | 'pull-out' | 'drift'; at: [number, number]; from: number; to: number; focus: { x: number; y: number }; why: string }
export interface CameraPlan { moves: CameraMove[]; holds: { at: [number, number]; why: string }[] }

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The largest scale the source supports in this output (cover fit), allowing at most 15 % upscaling. */
export function maxCameraScale(src: { w?: number; h?: number }, out: { w: number; h: number }): number {
  if (!src.w || !src.h) return 1.08;
  const cover = Math.max(out.w / src.w, out.h / src.h); // output px per source px at scale 1
  return r3(Math.min(1.25, Math.max(1.03, (1 / cover) * 1.15)));
}

export function planCamera(segs: CameraSegment[], ctx: CameraContext): CameraPlan {
  const moves: CameraMove[] = [], holds: CameraPlan['holds'] = [];
  const focus = ctx.focus ?? { x: 0.5, y: 0.42 };
  const total = segs.length ? segs.at(-1)!.t1 - segs[0]!.t0 : 0;
  // Pushes and drifts spend the budget; a pull-out restores the frame and never does.
  const budget = Math.max(2, Math.ceil(((ctx.perMinute ?? 3) * total) / 60));
  const spent = () => moves.filter((m) => m.kind !== 'pull-out').length;
  const pushTo = (s: number) => r3(Math.min(ctx.maxScale, s + Math.min(0.1, ctx.maxScale - 1)));
  let scale = 1, lastStart = -Infinity, lastKind: CameraMove['kind'] | undefined;
  for (const g of segs) {
    const dur = g.t1 - g.t0;
    const busy = (ctx.busy ?? []).some(([a, b]) => Math.min(b, g.t1) - Math.max(a, g.t0) > dur * 0.4);
    const hold = (why: string) => { holds.push({ at: [r3(g.t0), r3(g.t1)], why }); };
    if (g.restraint) { hold('left untouched by direction'); continue; }
    if (g.screen) { hold('screen content stays readable and still'); continue; }
    if (busy) { hold('a graphic is on screen: the camera does not fight the composition'); continue; }
    const spaced = g.t0 - lastStart >= 2.5, room = spent() < budget && spaced;
    if (g.key && room && lastKind !== 'push-in' && dur >= 1.2 && ctx.maxScale > 1.03) {
      const to = pushTo(scale);
      if (to > scale + 0.02) { moves.push({ kind: 'push-in', at: [r3(g.t0 + 0.1), r3(g.t1)], from: scale, to, focus, why: g.why ?? `${g.purpose}: the statement that carries the piece` }); scale = to; lastStart = g.t0; lastKind = 'push-in'; continue; }
    }
    if (scale > 1.001 && !g.key && spaced) {
      moves.push({ kind: 'pull-out', at: [r3(g.t0), r3(Math.min(g.t1, g.t0 + 1.4))], from: scale, to: 1, focus, why: 'a new idea: reset to the wide' }); scale = 1; lastStart = g.t0; lastKind = 'pull-out'; continue;
    }
    if (dur >= 7 && room && scale < 1.001 && ctx.maxScale > 1.03 && g.t0 - lastStart >= 6) {
      moves.push({ kind: 'drift', at: [r3(g.t0), r3(g.t1)], from: 1, to: r3(Math.min(ctx.maxScale, 1.03)), focus, why: `a ${Math.round(dur)} s static stretch: a slow creep keeps it alive` }); scale = r3(Math.min(ctx.maxScale, 1.03)); lastStart = g.t0; lastKind = 'drift'; continue;
    }
    hold(g.key && lastKind === 'push-in' ? 'already close: holding the framing (no repeated push)' : g.key ? 'move budget or spacing reached' : 'nothing motivates a move');
  }
  return { moves, holds };
}

/** Offsets that keep the focus point where it is while scaling about the frame centre, clamped to never reveal an edge. */
function offsets(s: number, f: { x: number; y: number }): { x: number; y: number } {
  const lim = (s - 1) / 2;
  const c = (v: number) => r3(Math.max(-lim, Math.min(lim, v)));
  return { x: c((f.x - 0.5) * (1 - s)), y: c((f.y - 0.5) * (1 - s)) };
}

/**
 * Where a SOURCE point appears in the output frame for a clip: cover fit (window centred by cx/cy) and the static
 * optical crop (base B around `focus`), the same geometry the renderer uses. The camera must hold that point steady.
 */
export function frameFocus(p: { x: number; y: number }, c: Placed['clip'], src: { w?: number; h?: number }, out: { w: number; h: number }): { x: number; y: number } {
  const sa = src.w && src.h ? src.w / src.h : out.w / out.h, oa = out.w / out.h;
  const bw = sa > oa ? oa / sa : 1, bh = sa > oa ? 1 : sa / oa; // visible window (source fractions) at scale 1
  const x0 = (1 - bw) * c.cx, y0 = (1 - bh) * c.cy;
  const B = c.fit === 'cover' && c.base > 1 ? c.base : 1, f = c.focus ?? { x: 0.5, y: 0.45 };
  const wx = x0 + f.x * bw * (1 - 1 / B), wy = y0 + f.y * bh * (1 - 1 / B);
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return { x: r3(clamp((p.x - wx) / (bw / B))), y: r3(clamp((p.y - wy) / (bh / B))) };
}

/** fx kf ops per clip (clip-local seconds) for a plan; the camera state carries across clips. `toFrame` maps the
 * plan's (source) focus into each clip's frame. */
export function cameraOps(plan: CameraPlan, placed: Placed[], toFrame: (f: { x: number; y: number }, c: Placed['clip']) => { x: number; y: number } = (f) => f): Record<string, unknown>[] {
  if (!plan.moves.length) return [];
  // Camera state as timeline keys: hold the previous state until a move starts, arrive at its end.
  const keys: { t: number; s: number; f: { x: number; y: number } }[] = [{ t: 0, s: 1, f: plan.moves[0]!.focus }];
  for (const m of plan.moves) { keys.push({ t: m.at[0], s: m.from, f: m.focus }, { t: m.at[1], s: m.to, f: m.focus }); }
  const sample = (t: number) => {
    let a = keys[0]!; for (const k of keys) { if (k.t <= t) a = k; }
    const b = keys.find((k) => k.t > t);
    if (!b || b.s === a.s) return a.s;
    const p = (t - a.t) / Math.max(1e-6, b.t - a.t); const e = p * p * (3 - 2 * p);
    return a.s + (b.s - a.s) * e;
  };
  const ops: Record<string, unknown>[] = [];
  for (const q of placed) {
    const t0 = q.start, t1 = q.start + q.dur;
    const inner = keys.filter((k) => k.t > t0 + 0.01 && k.t < t1 - 0.01);
    if (!inner.length && Math.abs(sample(t0) - 1) < 1e-3 && Math.abs(sample(t1) - 1) < 1e-3) continue;
    const pts = [{ t: t0, s: sample(t0) }, ...inner.map((k) => ({ t: k.t, s: k.s })), { t: t1 - 0.01, s: sample(t1 - 0.01) }];
    const seen = new Set<number>(); const f = toFrame(plan.moves[0]!.focus, q.clip);
    const kf = pts.map((k) => ({ t: Math.round((k.t - t0) * 100) / 100, s: r3(k.s) })).filter((k) => (seen.has(k.t) ? false : (seen.add(k.t), true)))
      .map((k, i) => { const o = offsets(k.s, f); return `${k.t}:s=${k.s},x=${o.x},y=${o.y}${i ? ',e=smooth' : ''}`; }).join(';');
    ops.push({ op: 'fx', kind: 'kf', clip: q.clip.id, keys: kf });
  }
  return ops;
}

/**
 * Movement in the footage, as an agent that watched it reported it (`motion` op) and as FRAME measured it.
 *
 * Events and tracks are stored on the timeline's meta against the source and its seconds, so they follow later cuts and
 * are undone with the revision. Each carries FRAME's own check: confirmed, snapped (moved to the measured frame),
 * agent-only (nothing measured either way) or contradicted (the picture and sound say otherwise; never used by edits).
 */
import { FrameError } from './errors.ts';
import type { Placed, Timeline } from './timeline.ts';

/** A small fixed list so checks and uses can rely on it. */
export const MOTION_KINDS = ['point', 'reach', 'gesture', 'enter', 'exit', 'turn', 'look', 'impact', 'peak', 'start-move', 'stop-move', 'still', 'camera-move'] as const;
export type MotionKind = (typeof MOTION_KINDS)[number];
export const isMotionKind = (k: string): k is MotionKind => (MOTION_KINDS as readonly string[]).includes(k);

export type MotionVerdict = 'confirmed' | 'snapped' | 'agent-only' | 'contradicted';
export interface MotionCheck { verdict: MotionVerdict; /** Measured source time (the agent's when nothing was measured). */ t: number; /** Measured minus reported, seconds. */ dt: number; why: string }
export interface MotionEvent {
  src: string;
  /** Source seconds, as reported. */
  t: number;
  t1?: number;
  kind: MotionKind;
  what?: string;
  dir?: string;
  /** Where in the frame (source frame fractions). */
  at?: { x: number; y: number };
  note?: string;
  by?: string;
  check?: MotionCheck;
}
export interface MotionTrack {
  src: string;
  what: string;
  by?: string;
  /** Source seconds, frame fractions, increasing t. */
  keys: { t: number; x: number; y: number }[];
  check?: { verdict: MotionVerdict; agree?: number; why: string };
}
export interface StoredMotion { events: MotionEvent[]; tracks: MotionTrack[] }

export function storedMotion(tl: Timeline): StoredMotion | undefined {
  const m = tl.meta?.motion as StoredMotion | undefined;
  return m && Array.isArray(m.events) ? { events: m.events, tracks: Array.isArray(m.tracks) ? m.tracks : [] } : undefined;
}

/** An event edits may use: not contradicted. Its time is the measured one. */
export const usable = (e: MotionEvent) => e.check?.verdict !== 'contradicted';
export const eventTime = (e: MotionEvent) => e.check && e.check.verdict !== 'contradicted' ? e.check.t : e.t;

export interface TimelineMotion { tlT: number; tlT1?: number; ev: MotionEvent }

/** The usable events that are in the cut, in timeline order (source time mapped through the clips that show it). */
export function motionOnTimeline(tl: Timeline, placed: Placed[]): TimelineMotion[] {
  const m = storedMotion(tl);
  if (!m) return [];
  const toTl = (src: string, t: number) => {
    for (const p of placed) {
      const c = p.clip;
      if (c.src === src && t >= c.in - 1e-6 && t <= c.out + 1e-6) return p.start + Math.min(p.dur, Math.max(0, (t - c.in) / c.speed));
    }
    return undefined;
  };
  const out: TimelineMotion[] = [];
  for (const ev of m.events) {
    if (!usable(ev)) continue;
    const tlT = toTl(ev.src, eventTime(ev));
    if (tlT === undefined) continue;
    const tlT1 = ev.t1 !== undefined ? toTl(ev.src, ev.t1 + (eventTime(ev) - ev.t)) : undefined;
    out.push({ tlT: Math.round(tlT * 1000) / 1000, ...(tlT1 !== undefined && tlT1 > tlT && { tlT1: Math.round(tlT1 * 1000) / 1000 }), ev });
  }
  return out.sort((a, b) => a.tlT - b.tlT);
}

/** `motion:<kind|N|any>[#n]`: the n-th usable event of that kind on the timeline, or the N-th of all. */
export function matchMotion(key: string, list: TimelineMotion[]): TimelineMotion {
  const body = key.trim().toLowerCase();
  const m = /^(.*?)(?:#(\d+))?$/.exec(body)!;
  const what = m[1] || 'any';
  const nth = Number(m[2] ?? 1);
  let hit: TimelineMotion | undefined;
  if (/^\d+$/.test(what)) hit = list[Number(what) - 1];
  else {
    const pool = what === 'any' ? list : list.filter((x) => x.ev.kind === what || x.ev.what?.toLowerCase() === what);
    hit = pool[nth - 1];
  }
  if (!hit) {
    const have = list.map((x) => `${x.ev.kind}@${x.tlT}`).slice(0, 8).join(', ');
    throw new FrameError('E_ANCHOR', `motion "${key}" not found on the timeline`, list.length ? `usable movements: ${have}` : 'record movements with the motion op first (video_inspect {what:"watch"})');
  }
  return hit;
}

/** The share of the source frame a cover crop to the output keeps. */
export function cropShare(src: { w: number; h: number }, out: { w: number; h: number }): { w: number; h: number } {
  return { w: Math.min(1, (src.h * out.w) / out.h / src.w), h: Math.min(1, (src.w * out.h) / out.w / src.h) };
}
/** A clip's crop offset at a source time: its follow keys (linear, held at the ends) when it has them, else cx/cy. */
export function cropOffsetAt(c: { cx: number; cy: number; follow?: { t: number; cx: number; cy: number }[] }, t: number): { cx: number; cy: number } {
  const f = c.follow;
  if (!f?.length) return { cx: c.cx, cy: c.cy };
  if (t <= f[0]!.t) return { cx: f[0]!.cx, cy: f[0]!.cy };
  for (let i = 1; i < f.length; i++) if (t < f[i]!.t) { const a = f[i - 1]!, b = f[i]!, u = (t - a.t) / (b.t - a.t); return { cx: a.cx + (b.cx - a.cx) * u, cy: a.cy + (b.cy - a.cy) * u }; }
  return { cx: f.at(-1)!.cx, cy: f.at(-1)!.cy };
}
/** A point of the source frame (fractions) in the output frame after the cover crop at offset (cx, cy). */
export function pointInOutput(pt: { x: number; y: number }, src: { w: number; h: number }, out: { w: number; h: number }, off: { cx: number; cy: number }): { x: number; y: number } {
  const k = Math.max(out.w / src.w, out.h / src.h);
  const sw = src.w * k, sh = src.h * k;
  return { x: (pt.x * sw - (sw - out.w) * off.cx) / out.w, y: (pt.y * sh - (sh - out.h) * off.cy) / out.h };
}
/** Kinds whose position is where they are aimed (what is pointed at, looked at, reached for), not where they happen. */
export const AIMED_KINDS: readonly MotionKind[] = ['point', 'look', 'reach'];
/** A subject centre (frame fraction) as the crop offset that centres it (clip cx/cy and follow keys are offsets). */
export const centreOffset = (centre: number, crop: number) => (crop >= 0.999 ? 0.5 : Math.round(Math.min(1, Math.max(0, (centre - crop / 2) / (1 - crop))) * 1000) / 1000);

/**
 * Follow keys (crop offsets) that keep a tracked subject centred: a centred moving average (about 0.5 s) so the crop
 * glides instead of chasing every key, limited to [from, to] source seconds, at most 400 keys.
 */
export function followFromTrack(tr: MotionTrack, from: number, to: number, crop: { w: number; h: number }): { t: number; cx: number; cy: number }[] {
  const keys = tr.keys.filter((k) => k.t >= from - 0.5 && k.t <= to + 0.5);
  if (!keys.length) return [];
  const sm = keys.map((k) => {
    const near = keys.filter((q) => Math.abs(q.t - k.t) <= 0.25);
    const avg = (f: (q: (typeof keys)[number]) => number) => near.reduce((s, q) => s + f(q), 0) / near.length;
    return { t: Math.round(k.t * 1000) / 1000, cx: centreOffset(avg((q) => q.x), crop.w), cy: centreOffset(avg((q) => q.y), crop.h) };
  });
  const step = Math.max(1, Math.ceil(sm.length / 400));
  const out = sm.filter((_, i) => i % step === 0);
  return out.filter((k, i) => i === 0 || k.t > out[i - 1]!.t);
}

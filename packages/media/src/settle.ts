/**
 * Take edges: when the picture settles after a recording starts, and when it starts moving again before it stops.
 *
 * A speaker who props up a phone and presses record is seen reaching back and the frame swinging into place for
 * the first half-second or more, and usually starts talking before that is over; the same happens in reverse at
 * the end. The audio cannot show it, so `clean` keeps it. An editor never shows it.
 *
 * Method: follow the frame's dominant texture in its middle band (a talking head's torso) against a reference
 * frame well inside the take. The difference is clipped, so a hand gesturing in front of the body does not move
 * the estimate; the best shift is refined to a sub-pixel. `settleTimes` reads the two position tracks (pure, so
 * it is tested without video).
 */
import { stream } from './footage.ts';

/** Position of the tracked texture relative to the reference frame, in fractions of frame width (x) and height (y). */
export interface TrackPoint { t: number; x: number; y: number }

export interface TakeEdges {
  v: 1;
  /** Source second the picture is steady from (0 when it starts steady). */
  head: number;
  /** Source second the picture stays steady until (the media duration when it ends steady). */
  tail: number;
  /** How far the picture travelled before `head` / after `tail`, in fractions of frame width. */
  headMove: number;
  tailMove: number;
}

const AW = 180, AH = 320;
const FPS = 15;
/** Seconds of each end that are examined. */
export const EDGE_WINDOW = 3;
/** Moving: faster than this (frame widths per second; ~108 px/s on a 1080-wide frame; talking sway is ~40) ... */
const VMAX = 0.1;
/** ... over a run that travels at least this far (a frame width fraction; talking sway stays under ~0.03) ... */
const MIN_MOVE = 0.06;
/** ... and starts this early in the take: later movement is the speaker, not the recording starting. */
const START_BY = 1.5;
/** Pauses shorter than this inside a movement do not end it. */
const BRIDGE = 0.2;

const dist = (a: TrackPoint, b: TrackPoint) => Math.hypot(a.x - b.x, (a.y - b.y) * (AH / AW));

/** Speeds between consecutive points, from positions smoothed over three samples. */
function speeds(tr: TrackPoint[]): { t0: number; t1: number; v: number }[] {
  const sm = tr.map((p, i) => {
    const w = tr.slice(Math.max(0, i - 1), i + 2);
    return { t: p.t, x: w.reduce((s, q) => s + q.x, 0) / w.length, y: w.reduce((s, q) => s + q.y, 0) / w.length };
  });
  return sm.slice(1).map((p, i) => ({ t0: sm[i]!.t, t1: p.t, v: dist(p, sm[i]!) / Math.max(1e-3, p.t - sm[i]!.t) }));
}

/**
 * When the recording-start movement is over: the end of the last fast run that travels far and starts early.
 * The window's start when there is none (the take starts steady).
 */
function settleFrom(tr: TrackPoint[]): { t: number; move: number } {
  const start = tr[0]?.t ?? 0;
  if (tr.length < 3) return { t: start, move: 0 };
  const runs: { t0: number; t1: number }[] = [];
  for (const s of speeds(tr)) {
    if (s.v < VMAX) continue;
    const last = runs[runs.length - 1];
    if (last && s.t0 - last.t1 <= BRIDGE + 1e-6) last.t1 = s.t1;
    else runs.push({ t0: s.t0, t1: s.t1 });
  }
  let t = start, move = 0;
  for (const r of runs) {
    if (r.t0 - start > START_BY) break;
    const seg = tr.filter((p) => p.t >= r.t0 - 1e-6 && p.t <= r.t1 + 1e-6);
    let travel = 0;
    for (const p of seg) for (const q of seg) travel = Math.max(travel, dist(p, q));
    if (travel >= MIN_MOVE) { t = r.t1; move = Math.max(move, travel); }
  }
  return { t, move };
}

/** Steady from `head` and until `tail`, read from position tracks of the take's first and last seconds. */
export function settleTimes(head: TrackPoint[], tail: TrackPoint[], dur: number): TakeEdges {
  const h = settleFrom(head);
  // The tail is the head read backwards (time measured from the end).
  const rev = tail.map((p) => ({ ...p, t: dur - p.t })).reverse();
  const tl = settleFrom(rev);
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return { v: 1, head: r3(h.move ? Math.max(0, h.t) : 0), tail: r3(tl.move ? Math.min(dur, dur - tl.t) : dur), headMove: r3(h.move), tailMove: r3(tl.move) };
}

/** Track the middle band of `[from, from + secs]` against the frame at `refAt` (seconds into the window). */
export async function trackBand(bin: string, file: string, from: number, secs: number, refAt: number, signal?: AbortSignal): Promise<TrackPoint[]> {
  const N = AW * AH;
  const frames: Buffer[] = [];
  let carry: Buffer = Buffer.alloc(0);
  await stream(bin, ['-v', 'error', '-ss', String(from), '-t', String(secs), '-i', file, '-an', '-vf', `fps=${FPS},scale=${AW}:${AH}:flags=area,format=gray`, '-f', 'rawvideo', '-'], (b) => {
    carry = carry.length ? Buffer.concat([carry, b]) : b;
    let o = 0;
    while (carry.length - o >= N) { frames.push(Buffer.from(carry.subarray(o, o + N))); o += N; }
    carry = carry.subarray(o);
  }, signal);
  if (!frames.length) return [];
  const ref = frames[Math.min(frames.length - 1, Math.max(0, Math.round(refAt * FPS)))]!;
  const R = 44;
  const pts: number[] = [];
  for (let y = Math.round(AH * 0.45); y < Math.round(AH * 0.85); y += 2) {
    for (let x = Math.round(AW * 0.1); x < Math.round(AW * 0.9); x += 2) if (y - R >= 0 && y + R < AH && x - R >= 0 && x + R < AW) pts.push(y * AW + x);
  }
  if (!pts.length) return [];
  return frames.map((cur, k) => {
    // Where does the reference texture sit in this frame? Clipped difference: occluders cost at most 24.
    const cost = (dx: number, dy: number) => {
      const off = dy * AW + dx;
      let s = 0;
      for (const p of pts) { const d = Math.abs(cur[p + off]! - ref[p]!); s += d < 24 ? d : 24; }
      return s / pts.length;
    };
    let bx = 0, by = 0, best = Infinity;
    for (let dy = -R; dy <= R; dy += 4) for (let dx = -R; dx <= R; dx += 4) { const s = cost(dx, dy); if (s < best) { best = s; bx = dx; by = dy; } }
    const cx = bx, cy = by;
    for (let dy = cy - 3; dy <= cy + 3; dy++) for (let dx = cx - 3; dx <= cx + 3; dx++) {
      if (Math.abs(dx) > R || Math.abs(dy) > R) continue;
      const s = cost(dx, dy); if (s < best) { best = s; bx = dx; by = dy; }
    }
    const sub = (a: number, b: number, c: number) => { const d = a - 2 * b + c; return d > 1e-9 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * d))) : 0; };
    const ex = Math.abs(bx) < R ? sub(cost(bx - 1, by), best, cost(bx + 1, by)) : 0;
    const ey = Math.abs(by) < R ? sub(cost(bx, by - 1), best, cost(bx, by + 1)) : 0;
    return { t: from + k / FPS, x: (bx + ex) / AW, y: (by + ey) / AH };
  });
}

/** Both ends of a take. Short takes share one window. */
export async function takeEdges(bin: string, file: string, dur: number, signal?: AbortSignal): Promise<TakeEdges> {
  const w = Math.min(EDGE_WINDOW, dur);
  const head = await trackBand(bin, file, 0, w, w * 0.85, signal);
  const from = Math.max(0, dur - w);
  const tail = await trackBand(bin, file, from, w, w * 0.15, signal);
  return settleTimes(head, tail, dur);
}

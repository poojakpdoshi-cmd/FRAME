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
  /** 2: head and tail also account for something in front of the lens (a hand or arm reaching to the phone). */
  v: 2;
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
  return { v: 2, head: r3(h.move ? Math.max(0, h.t) : 0), tail: r3(tl.move ? Math.min(dur, dur - tl.t) : dur), headMove: r3(h.move), tailMove: r3(tl.move) };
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

/** A reading of how much of the frame differs strongly from the steady picture. */
export interface OcclPoint { t: number; f: number }

/** A frame this disturbed has something in front of the camera. */
export const OCC_HI = 0.3;
/** Back to the steady picture. */
export const OCC_LO = 0.18;
/** The disturbed run must begin (head) / end (tail) within this many seconds of the take's edge. */
export const OCC_START_BY = 0.6;
/** The picture must stay below OCC_LO this long to count as steady. */
export const OCC_HOLD = 0.3;
/** Gaps below OCC_HI shorter than this inside a disturbed run are bridged. */
export const OCC_BRIDGE = 0.3;
/** Seconds of each end examined for occlusion. */
export const OCC_WINDOW = 5;
/** A block differs strongly when its mean moves by more than this (gray levels). */
const OCC_BLOCK_DIFF = 40;

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Head side: where the picture is steady again after something large covered the lens at the take's start. */
function occlHead(pts: OcclPoint[]): { t: number; occl: number } | undefined {
  const i0 = pts.findIndex((p) => p.f >= OCC_HI);
  if (i0 < 0 || pts[i0]!.t > OCC_START_BY) return undefined;
  let last = i0, occl = pts[i0]!.f;
  for (let i = i0 + 1; i < pts.length; i++) {
    const p = pts[i]!;
    if (p.f < OCC_HI) continue;
    if (p.t - pts[last]!.t > OCC_BRIDGE + 1e-6) break;
    last = i; occl = Math.max(occl, p.f);
  }
  for (let i = last + 1; i < pts.length; i++) {
    const t = pts[i]!.t;
    let ok = true;
    for (let j = i; j < pts.length && pts[j]!.t <= t + OCC_HOLD + 1e-6; j++) if (pts[j]!.f >= OCC_LO) { ok = false; break; }
    if (ok) return { t, occl };
  }
  return { t: pts[pts.length - 1]!.t, occl };
}

/**
 * Something large in front of the lens at the start or end of a take (the speaker reaching to the phone to press
 * record or stop), read from the fraction of the frame that differs from the steady picture. Pure; the tail is
 * the head read backwards. `head` is 0 and `tail` is `dur` when there is none.
 */
export function occlusionEdges(head: OcclPoint[], tail: OcclPoint[], dur: number): { head: number; tail: number; headOccl: number; tailOccl: number } {
  const h = occlHead([...head].sort((a, b) => a.t - b.t));
  const rev = tail.map((p) => ({ t: dur - p.t, f: p.f })).sort((a, b) => a.t - b.t);
  const tl = occlHead(rev);
  return { head: h ? r3(h.t) : 0, tail: tl ? r3(dur - tl.t) : dur, headOccl: h ? r3(h.occl) : 0, tailOccl: tl ? r3(tl.occl) : 0 };
}

/** Mean of each 4x4 block of a gray frame (w x h bytes), row-major. */
export function blockMeans(frame: Uint8Array, w: number, h: number): Float32Array {
  const bw = Math.floor(w / 4), bh = Math.floor(h / 4);
  const out = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let s = 0;
    for (let y = 0; y < 4; y++) { const o = (by * 4 + y) * w + bx * 4; s += frame[o]! + frame[o + 1]! + frame[o + 2]! + frame[o + 3]!; }
    out[by * bw + bx] = s / 16;
  }
  return out;
}

/** Per-block median over several block-mean arrays (the steady reference). */
export function medianBlocks(frames: Float32Array[]): Float32Array {
  const n = frames[0]?.length ?? 0;
  const out = new Float32Array(n);
  const col: number[] = [];
  for (let i = 0; i < n; i++) {
    col.length = 0;
    for (const f of frames) col.push(f[i]!);
    col.sort((a, b) => a - b);
    const m = col.length >> 1;
    out[i] = col.length % 2 ? col[m]! : (col[m - 1]! + col[m]!) / 2;
  }
  return out;
}

/** Fraction (0..1) of 4x4 blocks whose mean differs from the reference block mean by more than 40 gray levels. */
export function occlusionFraction(frame: Uint8Array, ref: Float32Array, w: number, h: number): number {
  const cur = blockMeans(frame, w, h);
  if (!cur.length) return 0;
  let n = 0;
  for (let i = 0; i < cur.length; i++) if (Math.abs(cur[i]! - (ref[i] ?? 0)) > OCC_BLOCK_DIFF) n++;
  return n / cur.length;
}

/** Gray AW x AH frames of `[from, from + secs]` at `fps`, one ffmpeg read. */
async function grayFrames(bin: string, file: string, from: number, secs: number, fps: number, signal?: AbortSignal): Promise<Buffer[]> {
  const N = AW * AH;
  const frames: Buffer[] = [];
  let carry: Buffer = Buffer.alloc(0);
  await stream(bin, ['-v', 'error', '-ss', String(from), '-t', String(secs), '-i', file, '-an', '-vf', `fps=${fps},scale=${AW}:${AH}:flags=area,format=gray`, '-f', 'rawvideo', '-'], (b) => {
    carry = carry.length ? Buffer.concat([carry, b]) : b;
    let o = 0;
    while (carry.length - o >= N) { frames.push(Buffer.from(carry.subarray(o, o + N))); o += N; }
    carry = carry.subarray(o);
  }, signal);
  return frames;
}

/** Occlusion readings of both ends (at most four ffmpeg reads; three for a short take). */
async function occlusionTracks(bin: string, file: string, dur: number, signal?: AbortSignal): Promise<{ head: OcclPoint[]; tail: OcclPoint[] }> {
  const short = dur < 2 * OCC_WINDOW + 1;
  const hw = short ? [0, dur * 0.45] : [0, OCC_WINDOW];
  const tw = short ? [dur * 0.55, dur] : [dur - OCC_WINDOW, dur];
  const refs = (from: number, secs: number) => grayFrames(bin, file, from, secs, 3, signal).then((fs) => medianBlocks(fs.map((f) => blockMeans(f, AW, AH))));
  let hRef: Float32Array, tRef: Float32Array;
  if (short) hRef = tRef = await refs(dur * 0.4, dur * 0.2);
  else { hRef = await refs(OCC_WINDOW, 2); tRef = await refs(dur - OCC_WINDOW - 2, 2); }
  if (!hRef.length || !tRef.length) throw new Error('no reference frames');
  const track = async (from: number, to: number, ref: Float32Array): Promise<OcclPoint[]> =>
    (await grayFrames(bin, file, from, to - from, FPS, signal)).map((f, k) => ({ t: from + k / FPS, f: occlusionFraction(f, ref, AW, AH) }));
  return { head: await track(hw[0]!, hw[1]!, hRef), tail: await track(tw[0]!, tw[1]!, tRef) };
}

/**
 * Both ends of a take. Short takes share one window. The camera-motion reading is merged with the occlusion
 * reading: the take is steady from the later head and until the earlier tail. If the occlusion reading fails the
 * motion-only result stands.
 */
export async function takeEdges(bin: string, file: string, dur: number, signal?: AbortSignal): Promise<TakeEdges> {
  const w = Math.min(EDGE_WINDOW, dur);
  const head = await trackBand(bin, file, 0, w, w * 0.85, signal);
  const from = Math.max(0, dur - w);
  const tail = await trackBand(bin, file, from, w, w * 0.15, signal);
  const m = settleTimes(head, tail, dur);
  let o: ReturnType<typeof occlusionEdges>;
  try {
    const t = await occlusionTracks(bin, file, dur, signal);
    o = occlusionEdges(t.head, t.tail, dur);
  } catch {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted');
    return m;
  }
  const useHead = o.head > m.head, useTail = o.tail < m.tail;
  const h = useHead ? o.head : m.head;
  const tl = Math.max(h, useTail ? o.tail : m.tail);
  return {
    v: 2,
    head: h,
    tail: tl,
    headMove: useHead ? r3(Math.max(m.headMove, o.headOccl)) : m.headMove,
    tailMove: useTail ? r3(Math.max(m.tailMove, o.tailOccl)) : m.tailMove,
  };
}

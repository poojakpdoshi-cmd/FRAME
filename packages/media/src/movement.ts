/**
 * Movement measured on this machine, to check what a video-watching agent reported (the `motion` op): picture change
 * frame by frame (where in the frame, and how widely), sound onsets, and where a moving thing's change sits. Plain FFmpeg
 * decoding at low resolution: no model, no download, no network.
 *
 * The verifier looks within ±0.75 s of the reported time (reviews of today's video agents report timing errors of that
 * order) for the frame the movement really happens on, and says how sure it is:
 *   confirmed     the measurement agrees within 2 frames
 *   snapped       moved to the measured frame
 *   agent-only    the window has movement or sound, but nothing that answers this kind of event
 *   contradicted  nothing moves and nothing sounds there (or a detector still sees what was said to leave)
 */
import { stream } from './footage.ts';
import type { MotionCheck, MotionKind, MotionVerdict } from '../../core/src/motion.ts';

/** Picture grid: frames are scaled to this, so a block is a 16th of the frame each way. */
export const GRID = 96;
const BLOCK = 16, NB = GRID / BLOCK;
/** Mean absolute difference (0-255) of a block that counts as movement; codec noise stays well under it. */
const MOVING = 4;
/** How far from the reported time the measurement looks. */
export const WINDOW = 0.75;
/** A sound onset this far above the moment before it (dB) is a hit even when the picture does not jump with it. */
const LOUD_HIT = 30;

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export interface PictureWindow { t0: number; fps: number; frames: Uint8Array[] }

/** Frames of [from, from + secs] at `fps`, GRID × GRID grey. Frame k shows t0 + k / fps. */
export async function pictureWindow(bin: string, file: string, from: number, secs: number, fps: number, signal?: AbortSignal): Promise<PictureWindow> {
  const N = GRID * GRID;
  const frames: Uint8Array[] = [];
  let carry: Buffer = Buffer.alloc(0);
  const start = Math.max(0, from);
  await stream(bin, ['-v', 'error', '-ss', String(r3(start)), '-t', String(r3(secs)), '-i', file, '-an', '-vf', `fps=${fps},scale=${GRID}:${GRID}:flags=area,format=gray`, '-f', 'rawvideo', '-'], (b) => {
    carry = carry.length ? Buffer.concat([carry, b]) : b;
    let o = 0;
    while (carry.length - o >= N) { frames.push(new Uint8Array(carry.subarray(o, o + N))); o += N; }
    carry = carry.subarray(o);
  }, signal);
  return { t0: start, fps, frames };
}

/** Per frame (k ≥ 1; frame 0 repeats frame 1): the block differences against the previous frame, row-major NB × NB. */
export function blockChange(win: PictureWindow): number[][] {
  const out: number[][] = [];
  for (let k = 1; k < win.frames.length; k++) {
    const a = win.frames[k - 1]!, b = win.frames[k]!;
    const blocks = new Array<number>(NB * NB).fill(0);
    for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
      const i = y * GRID + x;
      blocks[((y / BLOCK) | 0) * NB + ((x / BLOCK) | 0)]! += Math.abs(b[i]! - a[i]!);
    }
    out.push(blocks.map((s) => s / (BLOCK * BLOCK)));
  }
  if (out.length) out.unshift(out[0]!);
  return out;
}

/** Movement per frame: the mean of the two most changed blocks (a small thing moving shows; the frame's size does not dilute it). */
export const activity = (blocks: number[][]) => blocks.map((b) => { const s = [...b].sort((x, y) => y - x); return ((s[0] ?? 0) + (s[1] ?? 0)) / 2; });
/** Movement per frame near a point (frame fractions): the mean change of the blocks within `r` of it. */
export function regionActivity(blocks: number[][], at: { x: number; y: number }, r = 0.17): number[] {
  const near: number[] = [];
  for (let by = 0; by < NB; by++) for (let bx = 0; bx < NB; bx++) {
    const cx = (bx + 0.5) / NB, cy = (by + 0.5) / NB;
    if (Math.abs(cx - at.x) <= r && Math.abs(cy - at.y) <= r) near.push(by * NB + bx);
  }
  if (!near.length) near.push(Math.min(NB - 1, (at.y * NB) | 0) * NB + Math.min(NB - 1, (at.x * NB) | 0));
  return blocks.map((b) => Math.max(...near.map((i) => b[i]!)));
}
/** Share of blocks moving per frame: near 1 when the camera moves (everything changes at once). */
export const spread = (blocks: number[][]) => blocks.map((b) => b.filter((v) => v >= MOVING).length / b.length);

/** Where the change of frame k sits (its weighted centre) and how much of the frame changed. */
export function changeCentre(win: PictureWindow, k: number): { x: number; y: number; mass: number } | undefined {
  if (k < 1 || k >= win.frames.length) return undefined;
  const a = win.frames[k - 1]!, b = win.frames[k]!;
  let sx = 0, sy = 0, sw = 0, n = 0;
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const d = Math.abs(b[y * GRID + x]! - a[y * GRID + x]!);
    if (d < 16) continue;
    sx += (x + 0.5) * d; sy += (y + 0.5) * d; sw += d; n++;
  }
  if (n < 3) return undefined;
  return { x: sx / sw / GRID, y: sy / sw / GRID, mass: n / (GRID * GRID) };
}

export interface AudioWindow { t0: number; step: number; env: number[] }

/** Sound level of [from, from + secs] in 5 ms steps (RMS, linear); undefined when the file has no sound there. */
export async function audioWindow(bin: string, file: string, from: number, secs: number, signal?: AbortSignal): Promise<AudioWindow | undefined> {
  const RATE = 16000, HOP = 80;
  const chunks: Buffer[] = [];
  const start = Math.max(0, from);
  try {
    await stream(bin, ['-v', 'error', '-ss', String(r3(start)), '-t', String(r3(secs)), '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], (b) => chunks.push(b), signal);
  } catch {
    return undefined;
  }
  const buf = Buffer.concat(chunks);
  const n = Math.floor(buf.length / 4);
  if (n < HOP) return undefined;
  const env: number[] = [];
  for (let o = 0; o + HOP <= n; o += HOP) {
    let s = 0;
    for (let i = 0; i < HOP; i++) { const v = buf.readFloatLE((o + i) * 4); s += v * v; }
    env.push(Math.sqrt(s / HOP));
  }
  return { t0: start, step: HOP / RATE, env };
}

/** Sound onsets: the level rises 12 dB or more above the last 20 ms, to at least -45 dBFS. */
export function onsets(aw: AudioWindow): { t: number; strength: number }[] {
  const db = aw.env.map((v) => 20 * Math.log10(v + 1e-6));
  const out: { t: number; strength: number }[] = [];
  for (let k = 4; k < db.length; k++) {
    const before = Math.min(db[k - 1]!, db[k - 2]!, db[k - 3]!, db[k - 4]!);
    const rise = db[k]! - before;
    if (rise < 12 || db[k]! < -45) continue;
    const last = out.at(-1);
    const t = aw.t0 + k * aw.step;
    const strength = Math.round(Math.min(60, rise) * 10) / 10;
    if (last && t - last.t < 0.06) { if (strength > last.strength) { last.t = r3(t); last.strength = strength; } continue; }
    out.push({ t: r3(t), strength });
  }
  return out;
}

export interface Evidence {
  fps: number;
  /** Frame k of the series is at t0 + k / fps. */
  t0: number;
  /** Movement per frame: the whole frame (activity), near the reported point (region), and how widely (spread). */
  activity: number[];
  region?: number[];
  spread: number[];
  /** Sound onsets; undefined when there is no sound. */
  onsets?: { t: number; strength: number }[];
  /** Gesture apexes found by the footage analysis (hand landmarks), source seconds. */
  gestures?: { t: number; kind: string }[];
  /** Whether a detector sees the named subject at a time (undefined: no detector record then). */
  present?: (t: number) => boolean | undefined;
  /** Spoken words [start, end] (source seconds): a sound onset inside one is speech, not a hit. */
  speech?: [number, number][];
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : 0; };
const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : 0; };

/**
 * A held change of state: `q` frames (0.3 s) quiet on one side, movement on the other for `m` frames (0.2 s), most of
 * them above `lo` and one reaching `hi`. A presenter who never quite stops moving has no such edge.
 */
const settled = (xs: number[], lo: number) => xs.every((v) => v < lo);
const moving = (xs: number[], lo: number, hi: number) => xs.length > 0 && xs.filter((v) => v >= lo).length >= 0.6 * xs.length && Math.max(...xs) >= hi;
/** First frames of movement after quiet. */
function risingEdges(s: number[], lo: number, hi: number, fps: number): number[] {
  const q = Math.max(3, Math.round(0.3 * fps)), m = Math.max(3, Math.round(0.2 * fps));
  const out: number[] = [];
  for (let k = 1; k < s.length; k++) {
    if (s[k]! < lo) continue;
    const before = s.slice(Math.max(1, k - q), k);
    if (before.length >= Math.min(q, k - 1) && before.length && settled(before, lo) && moving(s.slice(k, k + m), lo, hi)) out.push(k);
  }
  return out;
}
/** Last frames of movement before quiet. */
function fallingEdges(s: number[], lo: number, hi: number, fps: number): number[] {
  const q = Math.max(3, Math.round(0.3 * fps)), m = Math.max(3, Math.round(0.2 * fps));
  const out: number[] = [];
  for (let k = 1; k < s.length - 1; k++) {
    if (s[k]! < lo) continue;
    const after = s.slice(k + 1, k + 1 + q);
    if (after.length >= Math.min(q, s.length - 1 - k) && settled(after, lo) && moving(s.slice(Math.max(1, k - m + 1), k + 1), lo, hi)) out.push(k);
  }
  return out;
}
/**
 * Sharp peaks: a local maximum standing out of its neighbourhood (the frames 3 to 8 away): twice their median and a
 * quarter above their highest. Steady movement, however uneven frame to frame, has no such peak.
 */
function peaks(s: number[]): number[] {
  const out: number[] = [];
  for (let k = 1; k < s.length; k++) {
    const v = s[k]!;
    if (v < MOVING * 1.5 || v < (s[k - 1] ?? 0) || v <= (s[k + 1] ?? 0)) continue;
    const nb = s.filter((_, j) => j >= 1 && Math.abs(j - k) >= 3 && Math.abs(j - k) <= 8);
    if (!nb.length || (v >= 2 * median(nb) && v > 1.25 * Math.max(...nb))) out.push(k);
  }
  return out;
}

const KIND_GESTURE: Partial<Record<MotionKind, RegExp>> = { point: /point/, gesture: /./, reach: /point|sweep/ };

/** Check one reported event against the evidence measured around it (source seconds). */
export function verifyEvent(ev: { t: number; t1?: number; kind: MotionKind; what?: string }, e: Evidence, win = WINDOW): MotionCheck {
  const tOf = (k: number) => e.t0 + k / e.fps;
  const near = (t: number) => Math.abs(t - ev.t) <= win + 1e-6;
  const s = e.region ?? e.activity;
  const inWin = s.map((_, k) => k).filter((k) => k >= 1 && near(tOf(k)));
  const quietAll = inWin.every((k) => e.activity[k]! < MOVING);
  const sounds = (e.onsets ?? []).filter((o) => near(o.t));
  // Speech is full of sharp onsets, and a quiet room has breaths and clicks: a hit is a sound outside the words that
  // the picture jumps with (a sharp peak of change within 2 frames), or one loud enough to be a hit off-picture.
  const jumps = peaks(e.activity);
  const seen = (t: number) => { const k = Math.round((t - e.t0) * e.fps); return jumps.some((j) => Math.abs(j - k) <= 2); };
  const hits = sounds.filter((o) => !(e.speech ?? []).some(([a, b]) => o.t >= a - 0.04 && o.t <= b) && (o.strength >= LOUD_HIT || seen(o.t)));
  const verdictAt = (t: number, how: string): MotionCheck => {
    const dt = r3(t - ev.t);
    const v: MotionVerdict = Math.abs(dt) <= 2 / e.fps + 1e-6 ? 'confirmed' : 'snapped';
    return { verdict: v, t: r3(t), dt, why: v === 'confirmed' ? `${how} at ${r3(t)} s` : `${how} at ${r3(t)} s (${dt > 0 ? '+' : ''}${dt} s from the report)` };
  };
  const nearest = (ks: number[]) => ks.filter((k) => near(tOf(k))).sort((a, b) => Math.abs(tOf(a) - ev.t) - Math.abs(tOf(b) - ev.t))[0];
  const none = (what: string): MotionCheck => quietAll && !sounds.length
    ? { verdict: 'contradicted', t: ev.t, dt: 0, why: `nothing moves${e.onsets ? ' or sounds' : ''} within ${win} s of ${ev.t} s` }
    : { verdict: 'agent-only', t: ev.t, dt: 0, why: `the picture moves near ${ev.t} s, but no ${what} was measured` };
  const base = pct(s.slice(1), 0.2);
  const lo = Math.max(MOVING * 0.5, base * 1.5), hi = Math.max(MOVING, base * 3);
  // A detector that still sees the subject is stronger than any picture change.
  if (e.present && (ev.kind === 'exit' || ev.kind === 'enter')) {
    const probe = ev.kind === 'exit' ? ev.t + 0.8 : ev.t - 0.8;
    if (e.present(probe) === true && e.present(ev.kind === 'exit' ? ev.t + 1.5 : ev.t - 1.5) === true) {
      return { verdict: 'contradicted', t: ev.t, dt: 0, why: `the detector still sees ${ev.what ?? 'the subject'} at ${r3(probe)} s` };
    }
  }
  switch (ev.kind) {
    case 'impact': case 'peak': {
      const o = hits.sort((a, b) => Math.abs(a.t - ev.t) - Math.abs(b.t - ev.t) || b.strength - a.strength)[0];
      if (o) return verdictAt(o.t, `sound onset (+${o.strength} dB)`);
      const k = nearest(peaks(s));
      return k !== undefined ? verdictAt(tOf(k), 'picture change peak') : none(`sound${e.speech?.length ? ' outside the words' : ''} or sharp change`);
    }
    case 'start-move': case 'enter': {
      const k = nearest(risingEdges(s, lo, hi, e.fps));
      if (k !== undefined) return verdictAt(tOf(k), ev.kind === 'enter' ? 'change starts in the frame' : 'movement starts');
      const p = ev.kind === 'enter' ? nearest(peaks(s)) : undefined;
      return p !== undefined ? verdictAt(tOf(p), 'picture change peak') : none('start of movement');
    }
    case 'stop-move': case 'exit': {
      const k = nearest(fallingEdges(s, lo, hi, e.fps));
      if (k !== undefined) return verdictAt(tOf(k), ev.kind === 'exit' ? 'last change before the frame settles' : 'movement stops');
      return none('end of movement');
    }
    case 'still': {
      const w = inWin.filter((k) => Math.abs(tOf(k) - ev.t) <= 0.3);
      if (w.length && w.every((k) => s[k]! < MOVING)) return { verdict: 'confirmed', t: ev.t, dt: 0, why: `no block changes within 0.3 s of ${ev.t} s` };
      const moving = w.filter((k) => s[k]! >= MOVING).length;
      if (w.length && moving >= 0.8 * w.length && median(w.map((k) => s[k]!)) >= MOVING * 1.5) return { verdict: 'contradicted', t: ev.t, dt: 0, why: `the picture keeps moving around ${ev.t} s` };
      return { verdict: 'agent-only', t: ev.t, dt: 0, why: 'some movement near it; not clearly still or moving' };
    }
    case 'camera-move': {
      const k = nearest(risingEdges(e.spread, 0.3, 0.6, e.fps));
      if (k !== undefined) return verdictAt(tOf(k), 'the whole frame starts to move');
      return none('whole-frame movement');
    }
    default: {
      // point, reach, gesture, turn, look: only hand landmarks can time them. The sharpest picture change is not a point
      // (on a presenter it is as often a nod or a word), so without landmarks the report stays the agent's word.
      const re = KIND_GESTURE[ev.kind];
      const g = re ? (e.gestures ?? []).filter((x) => re.test(x.kind) && near(x.t)).sort((a, b) => Math.abs(a.t - ev.t) - Math.abs(b.t - ev.t))[0] : undefined;
      if (g) return verdictAt(g.t, `${g.kind} apex (hand landmarks)`);
      return none(`${ev.kind} (${re && !e.gestures ? 'no hand landmarks: video_inspect {what:"footage", asset, semantic:true, gestures:true}' : 'no hand landmarks for it'})`);
    }
  }
}

/**
 * Check a track: does something move where the agent says, when it says? Keys are compared with a detector's box when
 * one sees the subject, else with where the picture changes. Jumps faster than 3 frame widths a second are not physical.
 */
export function checkTrack(keys: { t: number; x: number; y: number }[], at: (t: number) => { x: number; y: number; mass: number } | undefined,
  box?: (t: number) => { x: number; y: number; w: number; h: number } | undefined): { verdict: MotionVerdict; agree?: number; why: string } {
  let jumps = 0;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1]!, b = keys[i]!, dt = Math.max(1 / 60, b.t - a.t);
    if (Math.hypot(b.x - a.x, b.y - a.y) / dt > 3) jumps++;
  }
  if (keys.length > 2 && jumps / (keys.length - 1) > 0.2) return { verdict: 'contradicted', why: `${jumps} of ${keys.length - 1} steps jump faster than 3 frame widths a second` };
  let seen = 0, agree = 0;
  const how = new Set<string>();
  for (const k of keys) {
    const b = box?.(k.t);
    if (b) {
      seen++; how.add('detector box');
      if (k.x >= b.x - 0.05 && k.x <= b.x + b.w + 0.05 && k.y >= b.y - 0.05 && k.y <= b.y + b.h + 0.05) agree++;
      continue;
    }
    const c = at(k.t);
    if (!c) continue;
    seen++; how.add('picture change');
    if (Math.hypot(c.x - k.x, c.y - k.y) <= 0.12) agree++;
  }
  if (seen < keys.length / 2) return { verdict: 'agent-only', ...(seen && { agree: r3(agree / seen) }), why: `only ${seen} of ${keys.length} keys have local evidence` };
  const share = r3(agree / seen);
  const by = [...how].join(' and ');
  if (share >= 0.7) return { verdict: 'confirmed', agree: share, why: `${Math.round(share * 100)}% of ${seen} keys agree with the ${by}` };
  if (share <= 0.4) return { verdict: 'contradicted', agree: share, why: `only ${Math.round(share * 100)}% of ${seen} keys agree with the ${by}` };
  return { verdict: 'agent-only', agree: share, why: `${Math.round(share * 100)}% of ${seen} keys agree with the ${by}` };
}

/** Measure what verifyEvent needs around one event of a file. */
export async function measureAround(bin: string, file: string, ev: { t: number; t1?: number; at?: { x: number; y: number } }, o: { fps: number; audio: boolean; dur: number; signal?: AbortSignal }): Promise<Omit<Evidence, 'gestures' | 'present'>> {
  const from = Math.max(0, ev.t - WINDOW - 0.25);
  const to = Math.min(o.dur, (ev.t1 ?? ev.t) + WINDOW + 0.25);
  const fps = Math.max(5, Math.min(60, Math.round(o.fps) || 30));
  const win = await pictureWindow(bin, file, from, Math.max(0.2, to - from), fps, o.signal);
  const blocks = blockChange(win);
  const aw = o.audio ? await audioWindow(bin, file, from, Math.max(0.2, to - from), o.signal) : undefined;
  return {
    fps, t0: win.t0, activity: activity(blocks), spread: spread(blocks),
    ...(ev.at && { region: regionActivity(blocks, ev.at) }),
    ...(aw && { onsets: onsets(aw) }),
  };
}

/** What the footage analysis already knows (optional): gesture apexes and detector tracks. */
export interface AnalysisHints {
  gestures?: { t: number; kind: string }[];
  /** Spoken words [start, end] of the source (its transcript). */
  speech?: [number, number][];
  /** Detector tracks: label and top-left boxes [t, x, y, w, h] (frame fractions). */
  tracks?: { label: string; boxes: [number, number, number, number, number][] }[];
}
/** The detector label a subject's name stands for (people by any name are 'person'). */
const labelOf = (what?: string) => !what ? undefined : /^(person|presenter|speaker|host|man|woman|he|she|player|people|subject)$/i.test(what.trim()) ? 'person' : what.trim().toLowerCase();
function boxNear(tracks: AnalysisHints['tracks'], label: string | undefined, t: number): { x: number; y: number; w: number; h: number } | undefined {
  if (!tracks || !label) return undefined;
  for (const tr of tracks) {
    if (tr.label !== label) continue;
    let best: (typeof tr.boxes)[number] | undefined, bd = Infinity;
    for (const b of tr.boxes) { const d = Math.abs(b[0] - t); if (d < bd) { bd = d; best = b; } }
    if (best && bd <= 0.75) return { x: best[1], y: best[2], w: best[3], h: best[4] };
  }
  return undefined;
}

/** Most events measured per op; the rest stay the agent's word. */
export const MAX_MEASURED = 200;

/**
 * Check every event and track of one source in place (their `check`). Each event costs one short decode of the
 * picture (and the sound) around it; a track one decode of its span at up to 15 frames a second (at most 30 s).
 */
export async function checkMovement(bin: string, media: { file: string; fps: number; audio: boolean; dur: number }, events: { t: number; t1?: number; kind: MotionKind; what?: string; at?: { x: number; y: number }; check?: MotionCheck }[],
  tracks: { what: string; keys: { t: number; x: number; y: number }[]; check?: { verdict: MotionVerdict; agree?: number; why: string } }[], hints: AnalysisHints = {}, signal?: AbortSignal): Promise<void> {
  let n = 0;
  for (const ev of events) {
    if (++n > MAX_MEASURED) { ev.check = { verdict: 'agent-only', t: ev.t, dt: 0, why: `not measured (more than ${MAX_MEASURED} events in one op)` }; continue; }
    const m = await measureAround(bin, media.file, ev, { fps: media.fps, audio: media.audio, dur: media.dur, signal });
    const label = labelOf(ev.what);
    const present = hints.tracks && label && hints.tracks.some((tr) => tr.label === label) ? (t: number) => !!boxNear(hints.tracks, label, t) : undefined;
    ev.check = verifyEvent(ev, { ...m, ...(hints.gestures && { gestures: hints.gestures }), ...(hints.speech && { speech: hints.speech }), ...(present && { present }) });
  }
  for (const tr of tracks) {
    const a = tr.keys[0]!.t, b = Math.min(tr.keys.at(-1)!.t, a + 30);
    const fps = Math.max(5, Math.min(15, Math.round(media.fps) || 15));
    const win = await pictureWindow(bin, media.file, Math.max(0, a - 0.1), b - a + 0.2, fps, signal);
    const at = (t: number) => changeCentre(win, Math.round((t - win.t0) * fps));
    const label = labelOf(tr.what);
    tr.check = checkTrack(tr.keys.filter((k) => k.t <= b), at, hints.tracks && label ? (t) => boxNear(hints.tracks, label, t) : undefined);
  }
}

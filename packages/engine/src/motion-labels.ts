/**
 * The `motion` op: movement a video-watching agent reported (GPT-6.3 Astra in Codex, Claude through the watch copy,
 * any agent or a person), anchored to the source and checked by FRAME before any edit uses it.
 *
 *   motion v1 12.4=point@0.62,0.40 13.1-14.0=enter:left/presenter 20.2=impact/ball by=astra
 *   motion 3.2=impact          (no source: timeline seconds of the cut, as burned into the watch copy of the cut)
 *
 * Event: <t>[-<t1>]=<kind>[:<dir>][/<what>][@<x>,<y>]  (what: underscores for spaces; x, y: frame fractions).
 * A new event replaces an old one of the same source and kind within 0.25 s; a track replaces the source's track of the
 * same name; `clear` drops what the op's sources had first.
 */
import { FrameError, isMotionKind, MOTION_KINDS, tlToSrc, type MotionEvent, type MotionKind, type MotionTrack, type Placed, type StoredMotion } from '../../core/src/index.ts';

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const EVENT = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?=([a-z-]+)(?::([a-z-]+))?(?:\/([^@]+))?(?:@(\d*\.?\d+),(\d*\.?\d+))?$/i;

/** The op string's own syntax (times are not op keys elsewhere). */
export function parseMotionString(line: string): Record<string, unknown> {
  const toks = line.trim().split(/\s+/).slice(1);
  const o: Record<string, unknown> = { op: 'motion' };
  const events: Record<string, unknown>[] = [];
  for (const tok of toks) {
    if (tok === 'clear') { o.clear = true; continue; }
    const kv = /^(by|src)=(.+)$/.exec(tok);
    if (kv) { o[kv[1]!] = kv[2]; continue; }
    const m = EVENT.exec(tok);
    if (m) {
      events.push({ t: Number(m[1]), ...(m[2] && { t1: Number(m[2]) }), kind: m[3]!.toLowerCase(), ...(m[4] && { dir: m[4].toLowerCase() }),
        ...(m[5] && { what: m[5].replace(/_/g, ' ') }), ...(m[6] && { at: { x: Number(m[6]), y: Number(m[7]) } }) });
      continue;
    }
    if (!o.src && !events.length && /^[a-z][\w-]*$/i.test(tok)) { o.src = tok; continue; }
    throw new FrameError('E_INPUT', `motion: cannot read '${tok}'`, 'motion [src] <t>[-<t1>]=<kind>[:<dir>][/<what>][@x,y] …, e.g. motion v1 12.4=point@0.62,0.40 20.2=impact/ball');
  }
  if (events.length) o.events = events;
  return o;
}

export interface MotionDeps {
  placed: Placed[];
  assets: Record<string, { dur: number; kind: string } | undefined>;
  before?: StoredMotion;
  /** Measure and set `check` on each event and track of one source. */
  check: (src: string, events: MotionEvent[], tracks: MotionTrack[]) => Promise<void>;
}

type RawEvent = { t: number; t1?: number; kind: string; what?: string; dir?: string; at?: { x: number; y: number }; note?: string };
type RawTrack = { what: string; keys: { t: number; x: number; y: number }[] };

/** The stored op for a `motion` op: every event and track anchored to its source and checked. */
export async function expandMotion(o: Record<string, unknown>, d: MotionDeps): Promise<{ ops: Record<string, unknown>[]; note: string }> {
  const raw = (o.events as RawEvent[] | undefined) ?? [];
  const rawTracks = (o.tracks as RawTrack[] | undefined) ?? [];
  if (!raw.length && !rawTracks.length && !o.clear) throw new FrameError('E_INPUT', 'motion: no events or tracks', 'motion v1 12.4=point@0.62,0.40 20.2=impact');
  const by = typeof o.by === 'string' ? o.by : undefined;
  const src = typeof o.src === 'string' ? o.src : undefined;
  if (src) {
    const a = d.assets[src];
    if (!a) throw new FrameError('E_NOT_FOUND', `motion: no asset ${src}`);
    if (a.kind !== 'video') throw new FrameError('E_INPUT', `motion: ${src} is not a video`);
  }
  // Source and source seconds of a reported time.
  const place = (t: number, what: string): { src: string; t: number; clipOut?: number; p?: Placed } => {
    if (src) {
      if (t > d.assets[src]!.dur + 0.05) throw new FrameError('E_RANGE', `motion: ${what} at ${t} s is past the end of ${src} (${r3(d.assets[src]!.dur)} s)`);
      return { src, t };
    }
    const hit = tlToSrc(d.placed, t);
    if (!hit) throw new FrameError('E_RANGE', `motion: ${what} at ${t} s is not on the timeline`, 'without a source, times are timeline seconds (the watch copy of the cut); name the take for its own seconds: motion v1 …');
    return { src: hit.p.clip.src, t: hit.srcT, clipOut: hit.p.clip.out, p: hit.p };
  };
  const events: MotionEvent[] = raw.map((e, i) => {
    const kind = String(e.kind).toLowerCase();
    if (!isMotionKind(kind)) throw new FrameError('E_INPUT', `motion: unknown kind '${e.kind}'`, `kinds: ${MOTION_KINDS.join(', ')}`);
    if (e.t1 !== undefined && e.t1 < e.t) throw new FrameError('E_INPUT', `motion: event ${i + 1} ends (${e.t1} s) before it starts (${e.t} s)`);
    const at = place(e.t, `event ${i + 1}`);
    let t1: number | undefined;
    if (e.t1 !== undefined) t1 = src ? place(e.t1, `event ${i + 1} end`).t : Math.min(at.clipOut ?? Infinity, at.p!.clip.in + (e.t1 - at.p!.start) * at.p!.clip.speed);
    return { src: at.src, t: r3(at.t), ...(t1 !== undefined && t1 > at.t && { t1: r3(t1) }), kind: kind as MotionKind, ...(e.what && { what: e.what }), ...(e.dir && { dir: e.dir }),
      ...(e.at && { at: { x: r3(e.at.x), y: r3(e.at.y) } }), ...(e.note && { note: e.note }), ...(by && { by }) };
  });
  const tracks: MotionTrack[] = [];
  for (const tr of rawTracks) {
    tr.keys.forEach((k, i) => { if (i && k.t <= tr.keys[i - 1]!.t) throw new FrameError('E_INPUT', `motion: track '${tr.what}' keys must have increasing t`); });
    // A track across a cut becomes one track per source it shows.
    const parts = new Map<string, MotionTrack['keys']>();
    for (const k of tr.keys) {
      let at: { src: string; t: number };
      try { at = place(k.t, `track '${tr.what}'`); } catch (e) { if (src) throw e; continue; }
      const list = parts.get(at.src) ?? [];
      if (!list.length || at.t > list.at(-1)!.t) list.push({ t: r3(at.t), x: r3(k.x), y: r3(k.y) });
      parts.set(at.src, list);
    }
    for (const [s, keys] of parts) if (keys.length >= 2) tracks.push({ src: s, what: tr.what, ...(by && { by }), keys });
    if (![...parts.values()].some((k) => k.length >= 2)) throw new FrameError('E_RANGE', `motion: track '${tr.what}' has fewer than 2 keys on the timeline`);
  }
  // FRAME's own check of every event and track, one source at a time.
  const srcs = [...new Set([...events.map((e) => e.src), ...tracks.map((t) => t.src)])];
  for (const s of srcs) await d.check(s, events.filter((e) => e.src === s), tracks.filter((t) => t.src === s));
  // Merge with what the timeline had.
  const cleared = o.clear ? new Set(src ? [src] : srcs.length ? srcs : (d.before?.events ?? []).map((e) => e.src).concat((d.before?.tracks ?? []).map((t) => t.src))) : new Set<string>();
  const old = d.before ?? { events: [], tracks: [] };
  const keptEvents = old.events.filter((e) => !cleared.has(e.src) && !events.some((n) => n.src === e.src && n.kind === e.kind && Math.abs(n.t - e.t) <= 0.25));
  const keptTracks = old.tracks.filter((t) => !cleared.has(t.src) && !tracks.some((n) => n.src === t.src && n.what.toLowerCase() === t.what.toLowerCase()));
  const set: StoredMotion = {
    events: [...keptEvents, ...events].sort((a, b) => a.src.localeCompare(b.src) || a.t - b.t),
    tracks: [...keptTracks, ...tracks],
  };
  const count = (xs: { check?: { verdict: string } }[]) => {
    const c: Record<string, number> = {};
    for (const x of xs) c[x.check?.verdict ?? 'unchecked'] = (c[x.check?.verdict ?? 'unchecked'] ?? 0) + 1;
    return Object.entries(c).map(([k, v]) => `${v} ${k}`).join(', ');
  };
  const lines = events.filter((e) => e.check && e.check.verdict !== 'confirmed').slice(0, 8)
    .map((e) => `  ${e.src} ${e.t}s ${e.kind}${e.what ? `/${e.what}` : ''}: ${e.check!.verdict}${e.check!.verdict === 'snapped' ? ` to ${e.check!.t}s` : ''} (${e.check!.why})`);
  const note = `motion${by ? ` by ${by}` : ''}: ${events.length} event${events.length === 1 ? '' : 's'}${events.length ? ` (${count(events)})` : ''}`
    + `${tracks.length ? `, ${tracks.length} track${tracks.length === 1 ? '' : 's'} (${count(tracks)})` : ''}; ${set.events.length} events and ${set.tracks.length} tracks stored`;
  return { ops: [{ op: 'motion', set }], note: [note, ...lines].join('\n') };
}

/** One line per stored event for `inspect motion`. */
export function eventLine(e: MotionEvent, tlT: number | undefined): string {
  const c = e.check;
  const where = e.at ? `@${e.at.x},${e.at.y}` : '';
  const span = e.t1 !== undefined ? `-${e.t1}` : '';
  const verdict = c ? `${c.verdict}${c.verdict === 'snapped' ? ` → ${c.t}s` : ''}: ${c.why}` : 'unchecked';
  return `${e.src} ${e.t}${span}s ${e.kind}${e.dir ? `:${e.dir}` : ''}${e.what ? `/${e.what}` : ''}${where}${tlT !== undefined ? ` (cut ${tlT}s)` : ' (not in the cut)'}${e.by ? ` by ${e.by}` : ''} — ${verdict}`;
}

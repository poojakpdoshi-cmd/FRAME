/**
 * Pace intelligence: decide where a talking-head cut should be tightened, from evidence.
 *
 * Two signals are combined:
 *  - the transcript (word onsets, fillers, stutters, restarted phrases and sentences), and
 *  - the speech-energy envelope of the source audio, because speech recognisers often stretch a word
 *    over the pause that follows it ("People" 0.09-0.75 s when the voice stops at 0.20 s).
 *
 * The quiet threshold adapts to each clip (relative to its own speech and noise levels), so phone noise
 * floors and quiet speakers both work. A word onset is never cut. Every cut carries the reason it was
 * made. Pure functions: the engine supplies the envelope.
 */
import type { Word } from './timeline.ts';

export interface Envelope {
  /** Seconds per frame. */
  hop: number;
  /** RMS level per frame, dBFS. Frame k covers [k*hop, (k+1)*hop). */
  db: number[];
}
export interface PaceOptions {
  /** Pauses longer than this are tightened (s). */
  maxPause: number;
  /** Air kept on each side of a cut (s). */
  breath: number;
  retakes?: boolean;
  fillers?: boolean;
  stutters?: boolean;
  /** Trim dead air at the head and tail of each clip. */
  ends?: boolean;
}
export type PaceKind = 'pause' | 'head' | 'tail' | 'filler' | 'stutter' | 'retake';
export interface PaceCut { s: number; e: number; kind: PaceKind; why: string }
export interface Levels { noise: number; speech: number; thr: number; contrast: number }
export interface PacePlan { cuts: PaceCut[]; basis: 'audio' | 'words'; levels?: Levels }

const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'hmm', 'mm', 'uhm']);
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']+/gu, '');
export function isFiller(w: string): boolean {
  return FILLERS.has(norm(w));
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
/** Onset guard: never cut from 40 ms before a word starts to 100 ms after. */
const ONSET_PRE = 0.04;
const ONSET_POST = 0.1;
/** Quiet runs separated by a blip this short are one pause (clicks, lip noise). */
const BRIDGE = 0.04;
/** Audio is used only when speech stands this far above the noise floor (dB). */
const MIN_CONTRAST = 15;
const MIN_CUT = 0.05;
/** The shortest piece of a take left between two cuts. */
const MIN_KEEP = 0.5;
/** The shortest quiet that ends (or starts) a take. */
const END_GAP = 0.15;

/** RMS level per hop (dBFS), from mono samples (float -1..1 or 16-bit PCM). */
export function computeEnvelope(x: Float32Array | Int16Array, sampleRate: number, hop = 0.01): Envelope {
  const scale = x instanceof Int16Array ? 1 / 32768 : 1;
  const n = Math.max(1, Math.round(hop * sampleRate));
  const db: number[] = [];
  for (let i = 0; i + n <= x.length; i += n) {
    let s = 0;
    for (let j = i; j < i + n; j++) { const v = x[j]! * scale; s += v * v; }
    db.push(Math.round(10 * Math.log10(1e-12 + s / n) * 10) / 10);
  }
  return { hop, db };
}

/** Noise floor (10th percentile), speech level (90th) and the adaptive quiet threshold over [from, to). */
export function envelopeLevels(env: Envelope, from = 0, to = Infinity): Levels {
  const k0 = Math.max(0, Math.floor(from / env.hop + 1e-9));
  const k1 = Math.min(env.db.length, Number.isFinite(to) ? Math.ceil(to / env.hop - 1e-9) : env.db.length);
  const v = env.db.slice(k0, Math.max(k0, k1)).sort((a, b) => a - b);
  if (!v.length) return { noise: -120, speech: -120, thr: -120, contrast: 0 };
  const q = (p: number) => v[Math.floor(p * (v.length - 1))]!;
  const noise = q(0.1), speech = q(0.9);
  const thr = Math.min(speech - 15, Math.max(noise + 10, speech - 26));
  return { noise, speech, thr, contrast: speech - noise };
}

/**
 * True when the audio is below the take's speech threshold from `before` seconds before `t` to `after` seconds after
 * it: a cut there splices silence, whatever the transcript says. For an out point the side that is cut away (after)
 * is what must be silent; a word decaying 30 ms before the cut is heard whole. Recognisers often stretch a word's end to the next word's start
 * (whisper.cpp "Multiverse." 14.05–15.19 s while the voice stops at 14.86 s), so word times alone over-report clipping.
 */
export function quietAt(env: Envelope, t: number, before = 0.05, after = 0.05, levels: Levels = envelopeLevels(env)): boolean {
  const k0 = Math.max(0, Math.floor((t - before) / env.hop)), k1 = Math.ceil((t + after) / env.hop);
  if (k0 >= env.db.length) return true;
  for (let k = k0; k < Math.min(k1, env.db.length); k++) if (env.db[k]! >= levels.thr) return false;
  return true;
}

/** Quiet runs inside [a, b), with blips up to BRIDGE merged. Frames past the end of the audio count as quiet. */
function quietRuns(env: Envelope, a: number, b: number, thr: number): [number, number][] {
  const hop = env.hop;
  const k0 = Math.floor(a / hop + 1e-9), k1 = Math.ceil(b / hop - 1e-9);
  const runs: [number, number][] = [];
  let start = -1;
  for (let k = k0; k <= k1; k++) {
    const quiet = k < k1 && (k >= env.db.length || env.db[k]! < thr);
    if (quiet && start < 0) start = k;
    if (!quiet && start >= 0) { runs.push([Math.max(a, start * hop), Math.min(b, k * hop)]); start = -1; }
  }
  const out: [number, number][] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (last && r[0] - last[1] <= BRIDGE + 1e-9) last[1] = r[1];
    else out.push([r[0], r[1]]);
  }
  return out;
}

/**
 * The splice point in [from, to] where the audio on both sides is quietest (a boundary between two
 * frames, scored by the louder of the two). Among points within 3 dB of the quietest, the one nearest
 * `prefer` wins, so uniform silence keeps the planned breath.
 */
function quietest(env: Envelope, from: number, to: number, prefer: number): number {
  const hop = env.hop;
  const k0 = Math.ceil(from / hop - 1e-9), k1 = Math.floor(to / hop + 1e-9);
  if (k1 < k0) return prefer;
  const score = (k: number) => Math.max(env.db[k - 1] ?? -120, env.db[k] ?? -120);
  let min = Infinity;
  for (let k = k0; k <= k1; k++) min = Math.min(min, score(k));
  let best = prefer, dist = Infinity;
  for (let k = k0; k <= k1; k++) {
    if (score(k) > min + 3) continue;
    const d = Math.abs(k * hop - prefer);
    if (d < dist - 1e-9) { dist = d; best = k * hop; }
  }
  return best;
}

/** Remove protected windows from a span; returns the remaining parts. */
function subtract(span: [number, number], guards: [number, number][]): [number, number][] {
  let parts: [number, number][] = [span];
  for (const [gs, ge] of guards) {
    const next: [number, number][] = [];
    for (const [s, e] of parts) {
      if (ge <= s || gs >= e) { next.push([s, e]); continue; }
      if (gs > s) next.push([s, gs]);
      if (ge < e) next.push([ge, e]);
    }
    parts = next;
  }
  return parts;
}

const FUNCTION_WORDS = new Set('i a an the and but or so to of in on at it is be we you he she they my your our that this for if do'.split(' '));
const DELIBERATE = new Set(['very', 'really', 'no', 'so', 'go']);

/** A short function word said twice in a row ("I I think", "the the"): the first one is a stutter. */
export function findStutters(words: Word[]): { s: number; e: number; w: string }[] {
  const out: { s: number; e: number; w: string }[] = [];
  for (let k = 1; k < words.length; k++) {
    const a = words[k - 1]!, b = words[k]!;
    const na = norm(a.w);
    if (!na || na !== norm(b.w) || b.s - a.e >= 0.4 || /[.!?,;:]$/.test(a.w)) continue;
    if (na.length > 4 || !FUNCTION_WORDS.has(na) || DELIBERATE.has(na)) continue;
    out.push({ s: a.s, e: b.s, w: a.w });
  }
  return out;
}

/** A phrase of 2-5 words said again immediately ("the first problem the first problem is"): keep the last take. */
function findRestarts(words: Word[]): { s: number; e: number; text: string }[] {
  const t = words.map((w) => norm(w.w));
  const out: { s: number; e: number; text: string }[] = [];
  for (let i = 0; i < t.length; i++) {
    for (let n = 5; n >= 2; n--) {
      if (i + 2 * n > t.length) continue;
      let same = true;
      for (let j = 0; j < n && same; j++) same = !!t[i + j] && t[i + j] === t[i + n + j];
      if (!same) continue;
      out.push({ s: words[i]!.s, e: words[i + n]!.s, text: words.slice(i, i + n).map((w) => w.w).join(' ') });
      i += n - 1;
      break;
    }
  }
  return out;
}

/** Sentences at terminal punctuation or a 0.75 s gap; a sentence whose opening is repeated by one of the next two is a retake. */
export function findRetakes(words: Word[]): { s: number; e: number; text: string }[] {
  const sents: Word[][] = [];
  let cur: Word[] = [];
  words.forEach((w, k) => {
    cur.push(w);
    const nx = words[k + 1];
    if (/[.!?]$/.test(w.w) || !nx || nx.s - w.e >= 0.75) { sents.push(cur); cur = []; }
  });
  const out: { s: number; e: number; text: string }[] = [];
  for (let k = 0; k < sents.length; k++) {
    const a = sents[k]!.map((w) => norm(w.w)).filter(Boolean);
    for (const j of [k + 1, k + 2]) {
      const sj = sents[j];
      if (!sj) continue;
      const b = sj.map((w) => norm(w.w)).filter(Boolean);
      let m = 0;
      while (m < a.length && m < b.length && a[m] === b[m]) m++;
      if (m >= 3 || (m >= 2 && m >= 0.6 * Math.min(a.length, b.length))) {
        out.push({ s: sents[k]![0]!.s, e: sents[k + 1]![0]!.s, text: sents[k]!.map((w) => w.w).join(' ') });
        break;
      }
    }
  }
  return out;
}

/** How far past a word's timed end its voice may start and still be that word. */
const LATE_VOICE = 0.4;

/**
 * Where each word's voice starts. A recogniser often times a word in the silence before it, most of all a take's
 * first word: whisper.cpp put "Here," at 0.53-0.89 s (p 0.17) on a take whose voice starts at 0.90 s. A word that
 * starts in a real quiet (END_GAP or more) starts where the sound does, if that comes before the next word and
 * within LATE_VOICE of its timed end; any other word keeps its time.
 */
export function voiceOnsets(words: Word[], env: Envelope, levels: Levels = envelopeLevels(env)): number[] {
  if (levels.contrast < MIN_CONTRAST) return words.map((w) => w.s);
  return words.map((w, i) => {
    const limit = Math.min(words[i + 1]?.s ?? Infinity, w.e + LATE_VOICE);
    const k0 = Math.floor(w.s / env.hop + 1e-9), k1 = Math.min(env.db.length, Math.floor(limit / env.hop + 1e-9));
    let k = k0;
    while (k < k1 && env.db[k]! < levels.thr) k++;
    return k < k1 && (k - k0) * env.hop >= END_GAP - 1e-9 ? r3(k * env.hop) : w.s;
  });
}

/** The words with each one moved to its voice (see voiceOnsets), keeping their order and their length where there is room. */
export function retimeToVoice(words: Word[], env: Envelope | undefined): Word[] {
  if (!env || !words.length) return words;
  const on = voiceOnsets(words, env);
  if (on.every((s, i) => s === words[i]!.s)) return words;
  return words.map((w, i) => {
    if (on[i] === w.s) return w;
    const next = on[i + 1] ?? Infinity;
    return { ...w, s: on[i]!, e: r3(Math.min(next, Math.max(w.e, on[i]! + (w.e - w.s)))) };
  });
}

/**
 * Plan the tightening of one clip: source range `range` of a source whose transcript is `words` and
 * whose speech-energy envelope is `env` (optional). Returns non-overlapping cuts in source seconds.
 */
export function planPace(words: Word[], range: [number, number], env: Envelope | undefined, o: PaceOptions): PacePlan {
  const [a, b] = range;
  const breath = o.breath;
  const ends = o.ends ?? true;
  const ws = words.filter((w) => w.s >= a - 1e-6 && w.s < b);
  const raw: PaceCut[] = [];
  const add = (s: number, e: number, kind: PaceKind, why: string) => {
    const cs = Math.max(a, s), ce = Math.min(b, e);
    if (ce - cs >= MIN_CUT - 1e-9) raw.push({ s: r3(cs), e: r3(ce), kind, why });
  };
  const before = (t: number) => [...ws].reverse().find((w) => w.s < t)?.w;
  const after = (t: number) => ws.find((w) => w.s >= t)?.w;
  // Levels of the whole recording (same mic, same room), not of this clip: re-planning a clip that was
  // already tightened then sees the same threshold and finds nothing new to cut.
  const lv = env ? envelopeLevels(env) : undefined;
  const audio = !!lv && lv.contrast >= MIN_CONTRAST;
  // A word timed in the silence before its voice is guarded from where the voice starts.
  const onsets = audio && env ? voiceOnsets(ws, env, lv) : ws.map((w) => w.s);
  const firstOnset = onsets[0] ?? b;
  const lastOnset = onsets[onsets.length - 1] ?? a;

  if (audio && env && lv) {
    const guards = onsets.map((s): [number, number] => [s - ONSET_PRE, s + ONSET_POST]);
    for (const run of quietRuns(env, a, b, lv.thr)) {
      for (const [s, e] of subtract(run, guards)) {
        const atHead = s <= a + env.hop / 2 + 1e-9 && e <= firstOnset + 1e-9;
        const atTail = e >= b - env.hop / 2 - 1e-9 && s >= lastOnset;
        // Splice where it is quietest within two breaths of each edge: a cut that lands inside a breath or
        // a mouth click leaves a fragment that sounds like a syllable ("…trash, [t͡s] just" heard as "let's").
        const cutIn = () => quietest(env, s + 0.01, Math.min(e, s + 2 * breath), s + breath);
        const cutOut = () => quietest(env, Math.max(s, e - 2 * breath), e, e - breath);
        if (atHead || atTail) {
          if (!ends) continue;
          if (atHead) add(a, cutOut(), 'head', `dead air before "${after(e) ?? 'speech'}" (${r3(e - a)}s)`);
          else add(cutIn(), b, 'tail', `dead air after "${before(s) ?? 'speech'}" (${r3(b - s)}s)`);
        } else if (e - s >= o.maxPause - 1e-9) {
          add(cutIn(), cutOut(), 'pause', `pause ${r3(e - s)}s after "${before(s) ?? '?'}" (quiet ${r3(s)}-${r3(e)})`);
        }
      }
    }
    // Before the take's first word and after its last, a sound that is not a word is the take starting or ending:
    // a line begun and dropped, the phone picked up to stop. The first quiet after the last word ends the take,
    // the last quiet before the first word starts it, however loud what lies beyond.
    if (ends && ws.length) {
      const pieces = quietRuns(env, a, b, lv.thr).flatMap((run) => subtract(run, guards));
      // A dip inside the last word (a stop consonant: the d of "world") is no end: the quiet must last a beat.
      const tail = pieces.find(([s, e]) => s >= lastOnset && e - s >= END_GAP);
      if (tail && tail[1] < b - env.hop / 2 - 1e-9) {
        add(quietest(env, tail[0] + 0.01, Math.min(tail[1], tail[0] + 2 * breath), tail[0] + breath), b, 'tail', `the take ends after "${before(tail[0]) ?? 'speech'}": ${r3(b - tail[0])}s of sound without words cut`);
      }
      const head = [...pieces].reverse().find(([s, e]) => e <= firstOnset + 1e-9 && e - s >= END_GAP);
      if (head && head[0] > a + env.hop / 2 + 1e-9) {
        add(a, quietest(env, Math.max(head[0], head[1] - 2 * breath), head[1], head[1] - breath), 'head', `the take starts before "${after(head[1]) ?? 'speech'}": ${r3(head[1] - a)}s of sound without words cut`);
      }
    }
  } else {
    for (let k = 1; k < ws.length; k++) {
      const p = ws[k - 1]!, n = ws[k]!;
      if (n.s - p.e > o.maxPause) add(p.e + breath, n.s - breath, 'pause', `pause ${r3(n.s - p.e)}s after "${p.w}" (word gap)`);
    }
    if (ends && ws.length) {
      add(a, firstOnset - breath, 'head', `dead air before "${ws[0]!.w}" (${r3(firstOnset - a)}s)`);
      const last = ws[ws.length - 1]!;
      add(last.e + breath, b, 'tail', `dead air after "${last.w}" (${r3(b - last.e)}s)`);
    }
  }
  if (o.fillers ?? true) for (const w of ws) if (isFiller(w.w)) add(w.s - 0.02, w.e + 0.02, 'filler', `filler "${w.w}"`);
  if (o.stutters ?? true) for (const st of findStutters(ws)) add(st.s, st.e - 0.02, 'stutter', `stutter "${st.w} ${st.w}"`);
  if (o.retakes ?? true) {
    for (const r of findRestarts(ws)) add(r.s, r.e - 0.02, 'retake', `restarted "${r.text}" (kept the last take)`);
    for (const r of findRetakes(ws)) add(r.s, r.e - 0.02, 'retake', `sentence retaken: "${r.text}"`);
  }

  // Union overlapping cuts; the longest component names the merged cut.
  raw.sort((x, y) => x.s - y.s);
  const cuts: PaceCut[] = [];
  let best = 0;
  for (const c of raw) {
    const last = cuts[cuts.length - 1];
    if (last && c.s <= last.e + 0.02) {
      if (c.e - c.s > best) { last.kind = c.kind; last.why = c.why; best = c.e - c.s; }
      last.e = Math.max(last.e, c.e);
    } else {
      cuts.push({ ...c });
      best = c.e - c.s;
    }
  }
  // No piece shorter than MIN_KEEP is left between two cuts: a third of a second of picture reads as a glitch.
  // A piece with nothing said goes (at the clip's edge too, itself a cut to another take); a piece with a word in it
  // keeps it by giving back the shorter pause cut beside it.
  for (let guard = 0; guard < 100; guard++) {
    let changed = false;
    for (let k = 0; k <= cuts.length && !changed; k++) {
      const prev = cuts[k - 1], next = cuts[k];
      const ks = prev ? prev.e : a, ke = next ? next.s : b;
      if (ke - ks >= MIN_KEEP || ke - ks <= 0 || (!prev && !next)) continue;
      const spoken = onsets.some((s) => s >= ks - 1e-6 && s < ke);
      if (!spoken) {
        if (prev && next) { prev.e = next.e; prev.why = `${prev.why}; ${r3(ke - ks)}s without words between cuts`; cuts.splice(k, 1); }
        else if (prev) prev.e = b;
        else next!.s = a;
        changed = true;
      } else if (prev && next) {
        const back = [prev, next].filter((c): c is PaceCut => !!c && c.kind === 'pause').sort((x, y) => (x.e - x.s) - (y.e - y.s))[0];
        if (back) { cuts.splice(cuts.indexOf(back), 1); changed = true; }
      }
    }
    if (!changed) break;
  }
  return { cuts, basis: audio ? 'audio' : 'words', ...(lv && { levels: lv }) };
}

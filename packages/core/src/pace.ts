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
  /**
   * Let a key line land: after a question, an exclamation or a sentence with a number, keep a pause of this
   * many seconds instead of tightening it to a breath (an editor leaves a beat for the point to sink in).
   */
  land?: number;
  /** Cut a take that opens on a bare greeting ("Hey guys, welcome back to my channel."): open on what matters. */
  greetings?: boolean;
}
export type PaceKind = 'pause' | 'head' | 'tail' | 'filler' | 'stutter' | 'retake' | 'greeting';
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

const ENDS_SENTENCE = /[.!?]['"”’)\]]*$/;

/** Sentences at terminal punctuation or a 0.75 s gap. */
export function sentencesOf(words: Word[]): Word[][] {
  const sents: Word[][] = [];
  let cur: Word[] = [];
  words.forEach((w, k) => {
    cur.push(w);
    const nx = words[k + 1];
    if (ENDS_SENTENCE.test(w.w) || !nx || nx.s - w.e >= 0.75) { sents.push(cur); cur = []; }
  });
  return sents;
}

/** Loudness of a take's delivery: the median of each word's peak level (dBFS), or undefined without audio. */
function deliveryLevel(ws: Word[], level?: (w: Word) => number | undefined): number | undefined {
  const v = ws.map((w) => level?.(w)).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : undefined;
}

/**
 * What is wrong with one take of a line, as an editor hears it: it trails off unfinished, the recogniser
 * could not make words out (mumbled), it is said with less energy than the best take, or it stumbles
 * (fillers and stutters are cut anyway, but each cut leaves a jump).
 */
function takeFlaws(ws: Word[], longest: number, loudest: number | undefined, level?: (w: Word) => number | undefined): { n: number; why: string[] } {
  const why: string[] = [];
  let n = 0;
  const words = ws.filter((w) => norm(w.w)).length;
  if (!ENDS_SENTENCE.test(ws[ws.length - 1]?.w ?? '') && words < 0.7 * longest) { n += 2; why.push('trails off'); }
  const unclear = ws.filter((w) => w.p !== undefined && w.p < 0.5).length;
  if (unclear >= 2) { n += 1; why.push(`${unclear} unclear words`); }
  const lv = deliveryLevel(ws, level);
  if (lv !== undefined && loudest !== undefined && loudest - lv >= 3) { n += loudest - lv >= 5 ? 2 : 1; why.push(`${Math.round(loudest - lv)} dB less energy`); }
  const rough = ws.filter((w) => isFiller(w.w)).length + findStutters(ws).length;
  if (rough) { n += 0.5 * rough; why.push(`${rough} stumble${rough > 1 ? 's' : ''}`); }
  return { n, why };
}

/**
 * Retaken sentences: a sentence whose opening is repeated by one of the next two is another take of the
 * same line. Takes of one line form a group; the editor keeps one and cuts the rest. The last take is kept
 * (a speaker redoes a line because the earlier one was wrong) unless an earlier take is clearly cleaner:
 * the last one trails off, is mumbled, is said with less energy or stumbles more. Returns the takes to cut.
 */
export function findRetakes(words: Word[], level?: (w: Word) => number | undefined): { s: number; e: number; text: string; why?: string }[] {
  const sents = sentencesOf(words);
  const next = new Map<number, number>();
  for (let k = 0; k < sents.length; k++) {
    const a = sents[k]!.map((w) => norm(w.w)).filter(Boolean);
    for (const j of [k + 1, k + 2]) {
      const sj = sents[j];
      if (!sj) continue;
      const b = sj.map((w) => norm(w.w)).filter(Boolean);
      let m = 0;
      while (m < a.length && m < b.length && a[m] === b[m]) m++;
      if (m >= 3 || (m >= 2 && m >= 0.6 * Math.min(a.length, b.length))) { next.set(k, j); break; }
    }
  }
  const out: { s: number; e: number; text: string; why?: string }[] = [];
  const seen = new Set<number>();
  const text = (k: number) => sents[k]!.map((w) => w.w).join(' ');
  const range = (k: number) => ({ s: sents[k]![0]!.s, e: sents[k + 1]?.[0]?.s ?? sents[k]![sents[k]!.length - 1]!.e + 0.05 });
  for (let k = 0; k < sents.length; k++) {
    if (seen.has(k) || !next.has(k)) continue;
    // A take whose later version already belongs to a group (two takes both retaken by one line) just goes.
    if (seen.has(next.get(k)!)) { seen.add(k); out.push({ ...range(k), text: text(k) }); continue; }
    const group = [k];
    for (let j = next.get(k); j !== undefined && !seen.has(j); j = next.get(j)) group.push(j);
    group.forEach((g) => seen.add(g));
    const longest = Math.max(...group.map((g) => sents[g]!.filter((w) => norm(w.w)).length));
    const loudest = Math.max(...group.map((g) => deliveryLevel(sents[g]!, level) ?? -Infinity));
    const flaws = group.map((g) => takeFlaws(sents[g]!, longest, Number.isFinite(loudest) ? loudest : undefined, level));
    let keep = group.length - 1;
    for (let i = group.length - 2; i >= 0; i--) if (flaws[i]!.n <= flaws[group.length - 1]!.n - 1.5 && flaws[i]!.n < flaws[keep]!.n) keep = i;
    const lastWhy = flaws[group.length - 1]!.why.join(', ');
    group.forEach((g, i) => {
      if (i === keep) return;
      const why = keep === group.length - 1 ? undefined : `kept take ${keep + 1} of ${group.length}: the last ${lastWhy}`;
      out.push({ ...range(g), text: text(g), ...(why && { why }) });
    });
  }
  return out.sort((x, y) => x.s - y.s);
}

/** A take that opens on a bare greeting: the sentence and the onset of the one after it. */
const GREETING = /^(?:(?:hi|hey|hello|hiya|yo|namaste|whats up|what's up)(?: (?:there|guys|everyone|everybody|folks|friends|all|yall|y'all|team))*)?(?: ?(?:and )?welcome(?: back)?(?: (?:guys|everyone|everybody))?(?: to (?:my|the|our) channel)?)?$/;
export function openingGreeting(words: Word[]): { s: number; next: number; text: string } | undefined {
  const sents = sentencesOf(words);
  const first = sents[0], second = sents[1];
  if (!first || !second) return undefined;
  const t = first.map((w) => norm(w.w)).filter(Boolean).join(' ');
  if (!t || !GREETING.test(t)) return undefined;
  return { s: first[0]!.s, next: second[0]!.s, text: first.map((w) => w.w).join(' ') };
}

const NUMBER_WORDS = new Set('zero one two three four five six seven eight nine ten eleven twelve fifteen twenty thirty forty fifty hundred thousand million billion percent double triple half twice'.split(' '));

/** Does the word at `k` end a line that should land: a question, an exclamation, or a sentence with a number in it? */
export function landsAfter(ws: Word[], k: number): boolean {
  const w = ws[k]?.w ?? '';
  if (/[?!]['"”’)\]]*$/.test(w)) return true;
  if (!ENDS_SENTENCE.test(w)) return false;
  let i = k;
  while (i > 0 && !ENDS_SENTENCE.test(ws[i - 1]!.w)) i--;
  return ws.slice(i, k + 1).some((x) => /\d/.test(x.w) || NUMBER_WORDS.has(norm(x.w)));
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
  const firstOnset = ws[0]?.s ?? b;
  const lastOnset = ws[ws.length - 1]?.s ?? a;

  if (audio && env && lv) {
    const guards = ws.map((w): [number, number] => [w.s - ONSET_PRE, w.s + ONSET_POST]);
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
          const land = o.land && landsAfter(ws, ws.findLastIndex((w) => w.s < s)) ? o.land : 0;
          if (land && e - s <= land + breath) continue; // the pause already is the beat
          if (land) add(quietest(env, Math.max(s + 0.01, s + land - 2 * breath), Math.min(e, s + land), s + land - breath), cutOut(), 'pause', `pause ${r3(e - s)}s after "${before(s) ?? '?'}" kept to ${land}s: the line lands`);
          else add(cutIn(), cutOut(), 'pause', `pause ${r3(e - s)}s after "${before(s) ?? '?'}" (quiet ${r3(s)}-${r3(e)})`);
        }
      }
    }
  } else {
    for (let k = 1; k < ws.length; k++) {
      const p = ws[k - 1]!, n = ws[k]!;
      const land = o.land && landsAfter(ws, k - 1) ? o.land : 0;
      if (land) { if (n.s - p.e > Math.max(o.maxPause, land + breath)) add(p.e + land - breath, n.s - breath, 'pause', `pause ${r3(n.s - p.e)}s after "${p.w}" kept to ${land}s: the line lands`); }
      else if (n.s - p.e > o.maxPause) add(p.e + breath, n.s - breath, 'pause', `pause ${r3(n.s - p.e)}s after "${p.w}" (word gap)`);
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
    const peak = env ? (w: Word) => { const k0 = Math.max(0, Math.floor(w.s / env.hop)), k1 = Math.min(env.db.length, Math.ceil(w.e / env.hop)); return k1 > k0 ? Math.max(...env.db.slice(k0, k1)) : undefined; } : undefined;
    for (const r of findRetakes(ws, peak)) add(r.s, r.e - 0.02, 'retake', r.why ? `retaken "${r.text}": ${r.why}` : `sentence retaken: "${r.text}"`);
  }
  if (o.greetings) {
    const g = openingGreeting(ws);
    if (g) add(Math.max(a, g.s - ONSET_PRE), g.next - ONSET_PRE, 'greeting', `opens on a greeting "${g.text}": start on what matters`);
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
  return { cuts, basis: audio ? 'audio' : 'words', ...(lv && { levels: lv }) };
}

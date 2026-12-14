/**
 * Normalized transcript format + parsers for engine outputs and imported subtitles.
 * All engines are reduced to: words [{w, s, e, p?}] in source seconds.
 */
import type { Word } from '../../core/src/index.ts';
import { FrameError, r2 } from '../../core/src/index.ts';

export interface Transcript {
  v: 1;
  engine: string;
  model?: string;
  lang: string;
  /** true when word times were interpolated rather than measured. */
  approx: boolean;
  words: Word[];
  createdAt: string;
  /**
   * 'picture': word times are on the picture's clock (the speech audio was padded by the audio stream's lead).
   * Absent on transcripts made before that, whose times run early by the lead.
   */
  clock?: 'picture';
}

export function makeTranscript(engine: string, lang: string, words: Word[], extra: { model?: string; approx?: boolean } = {}): Transcript {
  if (words.some(w => !Number.isFinite(w.s) || !Number.isFinite(w.e) || w.s < 0 || w.e <= w.s))
    throw new FrameError('E_INPUT', 'transcript contains invalid word timestamps');
  const clean = words
    .map((w) => ({ ...w, w: w.w.trim(), s: r2(w.s, 3), e: r2(Math.max(w.e, w.s + 0.01), 3) }))
    .filter((w) => w.w.length > 0)
    .sort((a, b) => a.s - b.s);
  // Enforce monotonic, non-overlapping word times (engines occasionally overlap).
  for (let i = 1; i < clean.length; i++) {
    const prev = clean[i - 1]!;
    if (clean[i]!.s <= prev.s) throw new FrameError('E_INPUT', 'transcript contains simultaneous word starts; realignment required');
    if (clean[i]!.s < prev.e) prev.e = clean[i]!.s;
  }
  return { v: 1, engine, model: extra.model, lang, approx: extra.approx ?? false, words: clean, createdAt: new Date().toISOString(), clock: 'picture' };
}

// ---------- whisper.cpp (-ojf / --output-json-full) ----------
interface WcppToken {
  text: string;
  offsets?: { from: number; to: number };
  p?: number;
}
interface WcppSegment {
  offsets: { from: number; to: number };
  text: string;
  tokens?: WcppToken[];
}
interface WcppJson {
  result?: { language?: string };
  transcription?: WcppSegment[];
}

/**
 * whisper.cpp full JSON: tokens carry millisecond offsets. Tokens whose text starts with
 * a space begin a new word; other tokens are sub-word continuations. Special tokens like
 * "[_BEG_]" / "[_TT_123]" are skipped. Falls back to proportional timing per segment when
 * tokens are absent (marks transcript approx).
 *
 * Pass the file as a Buffer. whisper.cpp writes each token's raw bytes, and one character of Devanagari, Gujarati,
 * Tamil, Chinese… (2–4 bytes in UTF-8) often spans two tokens; decoding each token on its own turns both halves into
 * U+FFFD. From a Buffer, token texts stay bytes (latin1) until a word is complete, then decode once. Only ASCII
 * whitespace separates words there: 0xA0 is a UTF-8 continuation byte, not a space.
 */
export function parseWhisperCppJson(json: string | Buffer | WcppJson): { lang: string; words: Word[]; approx: boolean } {
  const raw = Buffer.isBuffer(json);
  const j: WcppJson = raw ? JSON.parse(json.toString('latin1')) : typeof json === 'string' ? JSON.parse(json) : json;
  const dec = (s: string) => (raw && !/[^\x00-\xff]/.test(s) ? Buffer.from(s, 'latin1').toString('utf8') : s);
  const atrim = (s: string) => s.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
  if (!Array.isArray(j.transcription)) throw new FrameError('E_ENGINE_FAILED', 'whisper.cpp JSON has no transcription array');
  const words: Word[] = [];
  let approx = false;
  for (const [si, seg] of j.transcription.entries()) {
    const toks = (seg.tokens ?? []).filter((t) => !/^[ \t\r\n]*\[_[A-Z]+_?\d*\][ \t\r\n]*$/.test(t.text) && !/^[ \t\r\n]*\[_/.test(t.text) && t.offsets);
    const segment: Word[] = [];
    if (toks.length) {
      let cur: Word | undefined;
      const probs: number[] = [];
      const flush = () => {
        if (cur) cur.w = atrim(dec(cur.w));
        if (cur && cur.w) {
          if (probs.length) cur.p = r2(probs.reduce((a, b) => a + b, 0) / probs.length, 3);
          segment.push(cur);
        }
        probs.length = 0;
      };
      for (const t of toks) {
        const s = t.offsets!.from / 1000;
        const e = t.offsets!.to / 1000;
        const startsWord = /^[ \t\r\n]/.test(t.text) || !cur;
        const isPunct = /^[.,!?;:%)"'\]]+$/.test(atrim(t.text));
        if (startsWord && !isPunct) {
          flush();
          cur = { w: atrim(t.text), s, e };
        } else if (cur) {
          cur.w += atrim(t.text);
          cur.e = Math.max(cur.e, e);
        }
        if (typeof t.p === 'number') probs.push(t.p);
      }
      flush();
      const next = j.transcription[si + 1]?.tokens?.find((t) => t.offsets && !/^[ \t\r\n]*\[_/.test(t.text))?.offsets?.from;
      placeUnplaced(segment, words.at(-1)?.e ?? 0, seg.offsets.to / 1000, next !== undefined ? next / 1000 : undefined);
    }
    if (segment.length && segment.every((w, i) => Number.isFinite(w.s) && Number.isFinite(w.e) &&
        w.s >= 0 && w.e >= w.s && w.s > (segment[i - 1]?.s ?? words.at(-1)?.s ?? -1))) {
      // A quantized token can be zero-length even though its start is measured: give it a short end, up to the next
      // word. A few such tokens ("If", "you") do not make word timing approximate; more than half of a segment being
      // zero-length does (the timing is then no better than a segment spread).
      let zero = 0;
      segment.forEach((w, i) => { if (w.e === w.s) { zero++; w.e = r2(Math.min(w.s + 0.12, segment[i + 1]?.s ?? w.s + 0.12), 3); if (w.e <= w.s) w.e = w.s + 0.01; } });
      if (zero > Math.max(1, segment.length * 0.5)) approx = true;
      words.push(...segment);
    } else if (atrim(dec(seg.text))) {
      const rawFrom = (seg.offsets?.from ?? 0) / 1000;
      const rawTo = (seg.offsets?.to ?? 0) / 1000;
      // Skip zero-span or negative-span segments (real whisper.cpp hallucinates these on noisy/ambient spans)
      if (!Number.isFinite(rawFrom) || !Number.isFinite(rawTo) || rawFrom < 0 || rawTo <= rawFrom) continue;
      const minStart = words.length ? r2(words.at(-1)!.e + 0.005, 3) : 0;
      const segFrom = Math.max(rawFrom, minStart);
      if (rawTo <= segFrom + 0.02) continue;
      approx = true;
      words.push(...spreadWords(dec(seg.text), segFrom, rawTo));
    }
  }
  // Ensure strict monotonic start/end invariants for makeTranscript even on quantized boundaries.
  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1]!;
    const cur = words[i]!;
    if (cur.s <= prev.s) cur.s = r2(prev.s + 0.01, 3);
    if (cur.e <= cur.s) cur.e = r2(cur.s + 0.01, 3);
  }
  return { lang: j.result?.language ?? 'und', words, approx };
}

/** Proportional word timing by character length (used only when no usable word times exist). */
/**
 * whisper.cpp clamps the tokens it could not place to the segment's end, so a segment can end in a run of words that
 * all start at the same instant ("comes up on GitHub" all at 10.000). One such run used to throw away the whole
 * segment's measured times and spread every word, so captions ran up to a second off for 30 words because 4 were
 * unknown. Only the unplaced run is spread now, between its measured neighbours (or up to the next segment's first
 * word). More than half the segment unplaced is left alone: the caller then spreads it all and marks it approximate.
 */
function placeUnplaced(seg: Word[], floor: number, segEnd: number, nextStart: number | undefined): void {
  const bad = seg.map((w, i) => !Number.isFinite(w.s) || (i > 0 && w.s <= seg[i - 1]!.s));
  for (let i = seg.length - 2; i >= 0; i--) if (bad[i + 1] && Math.abs(seg[i]!.s - seg[i + 1]!.s) < 0.001) bad[i] = true;
  const n = bad.filter(Boolean).length;
  if (!n || n > seg.length / 2) return;
  for (let a = 0; a < seg.length; a++) {
    if (!bad[a]) continue;
    let b = a;
    while (b + 1 < seg.length && bad[b + 1]) b++;
    const lo = a > 0 ? seg[a - 1]!.e : floor;
    const after = b + 1 < seg.length ? seg[b + 1]!.s : nextStart !== undefined && nextStart > lo ? nextStart : segEnd;
    const hi = after > lo + 0.02 * (b - a + 1) ? after : lo + 0.1 * (b - a + 1);
    const run = seg.slice(a, b + 1);
    const placed = spreadWords(run.map((w) => w.w).join(' '), lo, hi);
    if (placed.length !== run.length) return;
    run.forEach((w, k) => { w.s = r2(placed[k]!.s, 3); w.e = r2(placed[k]!.e, 3); });
    a = b;
  }
}

export function spreadWords(text: string, s: number, e: number): Word[] {
  if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e <= s) return [];
  const toks = text.trim().split(/\s+/).filter(Boolean);
  if (!toks.length) return [];
  const total = toks.reduce((a, t) => a + t.length + 1, 0);
  const out: Word[] = [];
  let cur = s;
  for (const t of toks) {
    const d = ((e - s) * (t.length + 1)) / total;
    const wStart = cur;
    const wEnd = Math.max(wStart + 0.01, cur + d * 0.92);
    out.push({ w: t, s: wStart, e: wEnd });
    cur += Math.max(0.01, d);
  }
  return out;
}

// ---------- faster-whisper helper output ----------
export function parseFasterWhisperJson(json: string): { lang: string; words: Word[] } {
  const j = JSON.parse(json) as { language?: string; words?: { w: string; s: number; e: number; p?: number }[] };
  if (!Array.isArray(j.words)) throw new FrameError('E_ENGINE_FAILED', 'faster-whisper helper returned no words');
  return { lang: j.language ?? 'und', words: j.words.map((w) => ({ w: w.w, s: w.s, e: w.e, p: w.p })) };
}

// ---------- subtitle / JSON import ----------
const tc = (s: string): number => {
  const m = /(?:(\d+):)?(\d+):(\d+)[.,](\d+)/.exec(s.trim());
  if (!m) throw new FrameError('E_INPUT', `bad timecode "${s}"`);
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(`0.${m[4]}`);
};

/** SRT / WebVTT -> words (approximate word timing inside each cue). */
export function parseSubtitles(text: string): Word[] {
  const words: Word[] = [];
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/);
  for (const b of blocks) {
    const lines = b.split('\n').filter((l) => l.trim() && l.trim() !== 'WEBVTT');
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const [a, z] = lines[ti]!.split('-->');
    const body = lines
      .slice(ti + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (body) words.push(...spreadWords(body, tc(a!), tc(z!.split(/\s+/).filter(Boolean)[0]!)));
  }
  return words;
}

/**
 * Generic JSON import. Accepts:
 *  - {words:[{w|word|text, s|start, e|end}]}            (FRAME / WhisperX-like)
 *  - {segments:[{start,end,text,words?:[{word,start,end}]}]}  (openai-whisper / faster-whisper dumps)
 *  - whisper.cpp -ojf output
 */
export function parseTranscriptJson(text: string): { words: Word[]; lang?: string; approx: boolean } {
  const j = JSON.parse(text) as Record<string, unknown>;
  if (Array.isArray(j.transcription)) {
    const r = parseWhisperCppJson(j as WcppJson);
    return { words: r.words, lang: r.lang, approx: r.approx };
  }
  const pick = (o: Record<string, unknown>): Word => ({
    w: String(o.w ?? o.word ?? o.text ?? ''),
    s: Number(o.s ?? o.start),
    e: Number(o.e ?? o.end),
  });
  if (Array.isArray(j.words)) return { words: (j.words as Record<string, unknown>[]).map(pick), lang: (j.language ?? j.lang) as string | undefined, approx: j.approx === true };
  if (Array.isArray(j.segments)) {
    const words: Word[] = [];
    let approx = false;
    for (const seg of j.segments as Record<string, unknown>[]) {
      if (Array.isArray(seg.words) && seg.words.length) words.push(...(seg.words as Record<string, unknown>[]).map(pick));
      else {
        approx = true;
        words.push(...spreadWords(String(seg.text ?? ''), Number(seg.start), Number(seg.end)));
      }
    }
    return { words, lang: j.language as string | undefined, approx };
  }
  throw new FrameError('E_INPUT', 'unrecognized transcript JSON', 'expected {words:[...]}, {segments:[...]} or whisper.cpp -ojf output');
}

export function transcriptText(words: Word[]): string {
  return words.map((w) => w.w).join(' ');
}

/**
 * Transcripts you can build an edit on, for noisy rooms and languages Whisper handles poorly.
 *
 * Why (measured on a Gujarati retail clip, 2026-12-06): one Whisper pass over the raw audio, language auto-detected, silently
 * dropped a whole sentence (the sizes "28 to 44, L to 6XL") and misheard "imported material". The timing audit still said "ok"
 * because the words it did produce sat on speech. The approved hand edit of the same clip had cleaned the audio first, tried
 * Gujarati and Hindi modes (Hindi read Gujarati better), and re-transcribed phrase by phrase to recover the missing sentence.
 *
 * This module does those three things, and measures what timing audits cannot: how much of the measured speech has any words
 * at all (`coverage`), and whether the content still needs a human or agent read (`verdict`).
 */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { r2, type Word } from '../../core/src/index.ts';
import { run } from '../../media/src/exec.ts';
import type { SpeechMap, SpeechSpan } from '../../media/src/speech.ts';

/** Mild clean-up before recognition: rumble out, steady room noise down. Not used for the edit's own audio. */
export const ASR_CLEAN_FILTER = 'highpass=f=80,afftdn=nr=12:nf=-40';

export async function cleanSpeechWav(ffmpegBin: string, wav: string, out: string, signal?: AbortSignal): Promise<string> {
  await fsp.mkdir(path.dirname(out), { recursive: true });
  const res = await run(ffmpegBin, ['-y', '-v', 'error', '-i', wav, '-af', ASR_CLEAN_FILTER, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', out], { signal });
  if (res.code) throw new Error(`audio clean-up failed: ${res.stderr.slice(-400)}`);
  return out;
}

/**
 * Pure: group measured speech spans into chunks of at most `maxLen` seconds, split at pauses, padded by `pad` seconds.
 * Each chunk is recognised on its own, so one long Whisper context cannot skip a sentence.
 */
export function phraseChunks(spans: SpeechSpan[], dur: number, o: { maxLen?: number; pad?: number } = {}): { s: number; e: number; core: [number, number] }[] {
  const maxLen = o.maxLen ?? 12, pad = o.pad ?? 0.25;
  const groups: SpeechSpan[] = [];
  for (const sp of spans) {
    const last = groups[groups.length - 1];
    if (last && sp.e - last.s <= maxLen) last.e = sp.e; else groups.push({ ...sp });
  }
  return groups.map((g, i) => {
    // The core is where this chunk's words belong: halfway into the pause on each side, so no word is kept twice or lost.
    const prev = groups[i - 1], next = groups[i + 1];
    const c0 = prev ? (prev.e + g.s) / 2 : 0, c1 = next ? (g.e + next.s) / 2 : dur;
    return { s: r2(Math.max(0, g.s - pad), 3), e: r2(Math.min(dur, g.e + pad), 3), core: [r2(c0, 3), r2(c1, 3)] as [number, number] };
  });
}

export async function cutWav(ffmpegBin: string, wav: string, s: number, e: number, out: string, signal?: AbortSignal): Promise<string> {
  const res = await run(ffmpegBin, ['-y', '-v', 'error', '-ss', String(s), '-to', String(e), '-i', wav, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', out], { signal });
  if (res.code) throw new Error(`could not cut ${s}-${e}: ${res.stderr.slice(-300)}`);
  return out;
}

/** Pure: put chunk transcripts back on the clip's clock, keeping each word only in its own chunk's core. */
export function mergeChunkWords(chunks: { s: number; core: [number, number] }[], perChunk: (Word[] | undefined)[]): Word[] {
  const out: Word[] = [];
  chunks.forEach((c, i) => {
    for (const w of perChunk[i] ?? []) {
      const s = r2(w.s + c.s, 3), e = r2(w.e + c.s, 3);
      if (s < c.core[0] || s >= c.core[1]) continue;
      if (out.length && s <= out[out.length - 1]!.s) continue;
      out.push({ ...w, s, e: Math.max(e, s + 0.01) });
    }
  });
  return out;
}

export interface ContentCheck {
  /** Share of measured speech time that has words on it (0–1). Low = the engine skipped speech. */
  coverage: number;
  /** Mean word confidence from the engine, when it reports one. */
  meanP?: number;
  /** Words per second of measured speech. Natural speech is about 1.5–4; far below means words were skipped or merged. */
  density: number;
  /** The engine looped or produced one giant "word" (a known Whisper failure on noisy or low-resource audio). */
  degenerate: boolean;
  /** Runs of words the engine repeated 3+ times in a row: a stuck decoder, and usually missing speech after it. */
  loops: number;
  /** Measured speech with no words at all, longest first. */
  uncovered: string[];
  verdict: 'ok' | 'review';
  reasons: string[];
  note: string;
}

const ENGLISH = /^(en|english)$/i;

/** Pure: how far to trust a transcript's content, from measured speech plus the engine's own confidence. */
/** Pure: how many times a run of 1–3 words repeats 3+ times in a row ("rate ma rate ma rate ma"). */
export function loopCount(ws: string[]): number {
  const norm = ws.map((w) => w.toLowerCase().replace(/[.,!?।]/gu, ''));
  let loops = 0;
  for (let i = 0; i < norm.length; ) {
    let hit = 0;
    for (let n = 1; n <= 3 && !hit; n++) {
      let reps = 1;
      while (i + (reps + 1) * n <= norm.length && norm.slice(i + reps * n, i + (reps + 1) * n).join(' ') === norm.slice(i, i + n).join(' ')) reps++;
      if (reps >= 3) hit = reps * n;
    }
    if (hit) { loops++; i += hit; } else i++;
  }
  return loops;
}

export function contentCheck(words: Word[], map: SpeechMap, lang: string): ContentCheck {
  const reasons0: string[] = [];
  const speech = map.spans.reduce((t, g) => t + (g.e - g.s), 0);
  let covered = 0;
  const holes: { s: number; e: number }[] = [];
  for (const g of map.spans) {
    // A word "covers" its own time plus a little slack: Whisper word ends are short.
    // A word covers at most ~0.9 s: Whisper stretches a word's end across speech it skipped, which must not count as covered.
    const inside = words.filter((w) => w.e + 0.2 > g.s && w.s - 0.2 < g.e).map((w) => [Math.max(g.s, w.s - 0.2), Math.min(g.e, Math.min(w.e, w.s + 0.9) + 0.2)] as const).sort((a, b) => a[0] - b[0]);
    let cur = g.s;
    for (const [a, b] of inside) {
      if (a > cur + 0.6) holes.push({ s: cur, e: a });
      if (b > cur) { covered += b - Math.max(cur, a); cur = b; }
    }
    if (g.e > cur + 0.6) holes.push({ s: cur, e: g.e });
  }
  const coverage = speech > 0 ? r2(Math.min(1, covered / speech), 2) : 1;
  const ps = words.map((w) => w.p).filter((p): p is number => typeof p === 'number');
  const meanP = ps.length ? r2(ps.reduce((a, b) => a + b, 0) / ps.length, 2) : undefined;
  const density = speech > 0 ? r2(words.length / speech, 2) : 0;
  const loops = loopCount(words.map((w) => w.w));
  if (loops) reasons0.push(`${loops} repeated phrase loop${loops > 1 ? 's' : ''} (the engine got stuck repeating words)`);
  const degenerate = words.some((w) => w.e - w.s > 3 || w.w.length > 40 || /(.{1,4})\1{6,}/u.test(w.w)) || (speech > 5 && density < 0.5);
  const uncovered = holes.sort((a, b) => (b.e - b.s) - (a.e - a.s)).slice(0, 6).map((h) => `${r2(h.s)}-${r2(h.e)}`);
  const reasons: string[] = [...reasons0];
  if (degenerate) reasons.push(`the engine output is degenerate (${words.length} words for ${r2(speech)} s of speech, or a looping or over-long word): discard it`);
  if (coverage < 0.85) reasons.push(`only ${Math.round(coverage * 100)}% of the measured speech has words (missing: ${uncovered.slice(0, 3).join(', ')} s): the engine skipped speech`);
  if (meanP !== undefined && meanP < 0.6) reasons.push(`low engine confidence (mean ${meanP})`);
  if (!ENGLISH.test(lang)) reasons.push(`language "${lang}": speech recognition is often wrong in content even when its timing is right`);
  const verdict = reasons.length ? 'review' : 'ok';
  const note = verdict === 'ok'
    ? 'words cover the measured speech and the engine is confident'
    : `Do not put this transcript's facts on screen unchecked. ${coverage < 0.85 ? 'Re-run transcribe with byPhrase:true (recognises each phrase on its own) and clean:true. ' : ''}${!ENGLISH.test(lang) ? 'Try other language modes with tryLangs (e.g. ["gu","hi"]: Hindi mode often reads Gujarati better). ' : ''}Read each sentence against the audio, and confirm numbers, names, sizes, prices and claims with the user before using them in captions or graphics.`;
  return { coverage, ...(meanP !== undefined && { meanP }), density, degenerate, loops, uncovered, verdict, reasons, note };
}

/** Pure: rank transcripts of the same audio: coverage first, then word density (skipped or merged words), then confidence. */
export function transcriptScore(c: ContentCheck): number {
  if (c.degenerate) return 0;
  return r2(c.coverage * (0.5 + 0.5 * (c.meanP ?? 0.6)) * Math.min(1, c.density / 1.5) * Math.max(0.6, 1 - 0.12 * c.loops), 3);
}

/**
 * Story reader: what each sentence of a talk does in the story (its role), in any language, in three layers.
 *
 *  1. Signals that need no words: the opening line is the hook; a question, a figure, a name, a louder sentence, a
 *     long pause before it, a click on screen during it. These work in every language.
 *  2. The language's cue lexicon (packages/speech/lexicons/<lang>.json): "follow", "in this video", "first",
 *     "for example" and their Hindi and Hinglish equivalents. A language with no lexicon skips this layer.
 *  3. Labels: the editor's (or the driving agent's) own reading, from the `story` op. They always win.
 *
 * Every reading says which layer it came from and how sure it is; below ABSTAIN the reader names a guess but gives no
 * role, so nothing downstream acts on a weak reading.
 */
import { cue, lexicon, readingLang } from '../../speech/src/lexicon.ts';
import type { StoryRole } from './roles.ts';

export const ABSTAIN = 0.5;
export type ReadLayer = 'label' | 'lexicon' | 'signal' | 'none';
export interface ReadWord { w: string; s: number; e: number }
export interface ReadSentence {
  /** 1-based, as the sentence table shows it. */
  n: number;
  k0: number; k1: number; t0: number; t1: number;
  text: string;
  /** Signals: ? question, ! exclaim, # figure, @ name, ↑ louder, ⏸ long pause before, ▶ click on screen. */
  tags: string[];
  role?: StoryRole | undefined;
  /** The best reading even when too weak to act on. */
  guess?: StoryRole | undefined;
  conf: number;
  layer: ReadLayer;
  why: string;
}
export interface ReadInput {
  words: ReadWord[];
  /** The recogniser's language; the words' script corrects it (Latin-letter Hindi reads as Hinglish). */
  lang?: string | undefined;
  /** Product, tool and people names. */
  names?: string[] | undefined;
  /** Peak voice level of word k (dBFS). */
  level?: ((k: number) => number | undefined) | undefined;
  /** Timeline seconds where the screen recording clicks or types. */
  clicks?: number[] | undefined;
  /** Labelled roles by sentence number (1-based). */
  labels?: Record<number, StoryRole> | undefined;
}

const END = /[.!?।॥؟。！？]$/;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Sentences: end punctuation in any script, or a 0.6 s gap. */
export function sentenceSpans(ws: ReadWord[]): [number, number][] {
  const out: [number, number][] = [];
  let a = 0;
  ws.forEach((w, k) => {
    const nx = ws[k + 1];
    if (END.test(w.w) || !nx || nx.s - w.e >= 0.6) { out.push([a, k]); a = k + 1; }
  });
  return out;
}

/** Cues in the order they decide a sentence (first match wins), with how sure each is. */
const CUES: { key: string; role: StoryRole; conf: number; mode?: 'lead' }[] = [
  { key: 'cta', role: 'cta', conf: 0.75 },
  { key: 'recap', role: 'recap', conf: 0.7 },
  { key: 'promise', role: 'promise', conf: 0.65 },
  { key: 'reveal', role: 'reveal', conf: 0.62 },
  { key: 'step', role: 'step', conf: 0.6, mode: 'lead' },
  { key: 'comparison', role: 'comparison', conf: 0.6 },
  { key: 'example', role: 'example', conf: 0.6 },
  { key: 'objection', role: 'objection', conf: 0.6 },
  { key: 'myth', role: 'context', conf: 0.58 },
  { key: 'stakes', role: 'stakes', conf: 0.55 },
  { key: 'problem', role: 'problem', conf: 0.58 },
  { key: 'turn', role: 'turn', conf: 0.55, mode: 'lead' },
  { key: 'lesson', role: 'lesson', conf: 0.55 },
  { key: 'result', role: 'result', conf: 0.55 },
  { key: 'demo', role: 'demo', conf: 0.52 },
];

export function readStory(i: ReadInput): { lang: string; lexicon: boolean; sentences: ReadSentence[] } {
  const ws = i.words;
  const lang = readingLang(ws, i.lang);
  const hasLex = !!lexicon(lang);
  const spans = sentenceSpans(ws);
  const names = (i.names ?? []).map((n) => n.toLowerCase()).filter(Boolean);
  const sentLevel = spans.map(([a, b]) => {
    if (!i.level) return undefined;
    const v = ws.slice(a, b + 1).map((_, j) => i.level!(a + j)).filter((x): x is number => x !== undefined).sort((p, q) => p - q);
    return v.length ? v[Math.floor(v.length / 2)] : undefined;
  });
  const known = sentLevel.filter((x): x is number => x !== undefined).sort((p, q) => p - q);
  const medLevel = known.length ? known[Math.floor(known.length / 2)]! : undefined;

  const sentences = spans.map(([a, b], j): ReadSentence => {
    const text = ws.slice(a, b + 1).map((w) => w.w).join(' ');
    const low = text.toLowerCase();
    const t0 = r2(ws[a]!.s), t1 = r2(ws[b]!.e);
    const tags: string[] = [];
    if (/[?؟？]/.test(text)) tags.push('?');
    if (/[!！]/.test(text)) tags.push('!');
    if (/\p{N}|[%$€£₹¥]/u.test(text)) tags.push('#');
    const named = names.filter((n) => low.includes(n));
    if (named.length) tags.push(`@${named[0]}`);
    if (medLevel !== undefined && sentLevel[j] !== undefined && sentLevel[j]! - medLevel >= 3) tags.push('↑');
    if (a > 0 && ws[a]!.s - ws[a - 1]!.e >= 0.8) tags.push('⏸');
    const clicked = (i.clicks ?? []).some((c) => c >= t0 - 0.3 && c <= t1 + 0.3);
    if (clicked) tags.push('▶');

    const base = { n: j + 1, k0: a, k1: b, t0, t1, text, tags };
    const label = i.labels?.[j + 1];
    if (label) return { ...base, role: label, guess: label, conf: 1, layer: 'label', why: 'labelled' };

    let guess: StoryRole | undefined, conf = 0, layer: ReadLayer = 'none', why = 'no cue';
    if (hasLex) {
      for (const c of CUES) {
        const re = cue(lang, c.key, c.mode ?? 'phrase');
        const m = re?.exec(c.mode === 'lead' ? low.replace(/^[^\p{L}\p{N}]+/u, '') : low);
        if (!m) continue;
        guess = c.role; conf = c.conf; layer = 'lexicon'; why = `"${m[0].trim()}"`;
        if (c.key === 'reveal' && named.length) { conf = Math.max(conf, 0.75); why += ` with ${named[0]}`; }
        if (c.key === 'demo' && clicked) { conf = 0.7; why += ' and a click on screen'; }
        break;
      }
      // A figure with a proof word is proof; a proof word alone is too weak.
      if (!guess) {
        const p = cue(lang, 'proof')?.exec(low);
        if (p) { guess = 'proof'; conf = tags.includes('#') ? 0.62 : 0.42; layer = 'lexicon'; why = `"${p[0]}"${tags.includes('#') ? ' with a figure' : ''}`; }
      }
    }
    if (!guess && clicked) { guess = 'demo'; conf = 0.6; layer = 'signal'; why = 'a click on screen while it is said'; }
    if (!guess && tags.includes('#')) { guess = 'proof'; conf = 0.42; layer = 'signal'; why = 'a figure'; }
    // The opening line is the hook, whatever it says.
    if (j === 0) {
      const hookCue = hasLex ? cue(lang, 'hook')?.exec(low) : null;
      const sure = tags.includes('?') || !!hookCue;
      return { ...base, role: 'hook', guess: 'hook', conf: sure ? 0.8 : 0.65, layer: 'signal', why: `opening line${tags.includes('?') ? ', a question' : hookCue ? `, "${hookCue[0]}"` : ''}` };
    }
    return { ...base, ...(conf >= ABSTAIN && guess && { role: guess }), ...(guess && { guess }), conf: r2(conf), layer, why };
  });
  return { lang, lexicon: hasLex, sentences };
}

/** The compact table an agent reads to label the talk: one line per sentence. */
export function sentenceTable(s: ReadSentence[]): string[] {
  return s.map((x) => {
    const role = x.role ? `${x.role}${x.layer === 'label' ? '' : `~${x.conf}`}` : x.guess ? `(${x.guess}?)` : '-';
    const text = x.text.length > 90 ? `${x.text.slice(0, 87)}…` : x.text;
    return `${x.n} ${x.t0.toFixed(1)}-${x.t1.toFixed(1)} ${role}${x.tags.length ? ` ${x.tags.join(' ')}` : ''} | ${text}`;
  });
}

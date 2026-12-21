/**
 * Cue lexicons: the words a language uses for the story moves FRAME reads (a call to action, a reveal, a problem, a
 * turn, an example, a step, a recap…), as data, one file per language: `packages/speech/lexicons/<lang>.json`.
 *
 * A cue is either a list of phrases (matched whole, case-insensitively, at letter boundaries that work in any script:
 * Devanagari vowel signs count as part of the word) or `{re, flags}`, a pattern kept verbatim. English keeps the
 * patterns FRAME has always used verbatim, so English decisions do not change. Keys are dotted: `cta.word` falls back
 * to `cta` when a language gives only the general cue.
 *
 * Adding a language is adding one file. A language with no file still works: the story reader then uses signals that
 * need no words (position, punctuation, figures, names, voice level, clicks) and the agent's own labels.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LEXICON_SCHEMA = 'frame.lexicon/1';

export type CueSpec = string[] | { re: string; flags?: string; note?: string };
export interface Lexicon {
  schema: typeof LEXICON_SCHEMA;
  lang: string;
  name: string;
  /** Writing system of the words this lexicon matches (Latin, Devanagari…). */
  script: string;
  cues: Record<string, CueSpec>;
  /** Spoken numbers and their value ("three" → 3). */
  numbers?: Record<string, number>;
  /** Words that carry little meaning (left out of titles and stress). */
  stop?: string[];
  /** Hesitations ("um", "uh"). */
  fillers?: string[];
  /** Frequent words that mark a mixed-language transcript as this language (Hinglish "hai", "kya"). */
  markers?: string[];
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'lexicons');
const cache = new Map<string, Lexicon | null>();
const reCache = new Map<string, RegExp | null>();

/** Languages with a lexicon file. */
export function listLexicons(root = ROOT): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
}

/** The base language code: 'en-US' → 'en', 'HI' → 'hi'. */
export const baseLang = (lang: string | undefined): string => (lang ?? '').toLowerCase().split(/[-_]/)[0] ?? '';

export function lexicon(lang: string | undefined, root = ROOT): Lexicon | undefined {
  const id = (lang ?? '').toLowerCase() === 'hinglish' ? 'hinglish' : baseLang(lang);
  if (!id) return undefined;
  const key = `${root}|${id}`;
  if (!cache.has(key)) {
    const file = join(root, `${id}.json`);
    let lx: Lexicon | null = null;
    if (existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Lexicon;
      if (raw.schema !== LEXICON_SCHEMA || raw.lang !== id || typeof raw.cues !== 'object') throw new Error(`lexicon ${file} is not ${LEXICON_SCHEMA} for '${id}'`);
      lx = raw;
    }
    cache.set(key, lx);
  }
  return cache.get(key) ?? undefined;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Letters, combining marks (vowel signs) and digits: what a word is made of in any script. */
const W = '[\\p{L}\\p{M}\\p{N}]';

/**
 * The cue as a pattern. `mode` 'phrase' finds it anywhere in a text at word boundaries; 'word' matches one whole
 * normalised word; 'lead' only at the start. Verbatim patterns are used as they are, whatever the mode.
 */
export function cue(lang: string | undefined, key: string, mode: 'phrase' | 'word' | 'lead' = 'phrase', root = ROOT): RegExp | undefined {
  const lx = lexicon(lang, root);
  if (!lx) return undefined;
  const ck = `${root}|${lx.lang}|${key}|${mode}`;
  if (reCache.has(ck)) return reCache.get(ck) ?? undefined;
  let spec: CueSpec | undefined;
  for (let k = key; k; k = k.includes('.') ? k.slice(0, k.lastIndexOf('.')) : '') { spec = lx.cues[k]; if (spec) break; }
  let re: RegExp | null = null;
  if (spec && !Array.isArray(spec)) re = new RegExp(spec.re, spec.flags ?? '');
  else if (spec?.length) {
    const alts = [...spec].sort((a, b) => b.length - a.length).map((p) => esc(p.toLowerCase()).replace(/\s+/g, '\\s+')).join('|');
    re = mode === 'word' ? new RegExp(`^(?:${alts})$`, 'iu')
      : mode === 'lead' ? new RegExp(`^(?:${alts})(?!${W})`, 'iu')
      : new RegExp(`(?<!${W})(?:${alts})(?!${W})`, 'iu');
  }
  reCache.set(ck, re);
  return re ?? undefined;
}

/** Number words of the language ("teen" → 3). */
export const numberWords = (lang: string | undefined): Record<string, number> => lexicon(lang)?.numbers ?? {};
export const stopWords = (lang: string | undefined): Set<string> => new Set(lexicon(lang)?.stop ?? []);

/**
 * The lexicon to read a transcript with. The recogniser's language decides, corrected by the words' script: Hindi
 * written in Latin letters (transliterated captions, or Hinglish speech) reads with the Hinglish lexicon, and English
 * words full of Hinglish markers ("ye", "hai", "kya") too. No language and Latin script reads as English, as FRAME
 * always has.
 */
export function readingLang(words: { w: string }[], declared?: string): string {
  const text = words.slice(0, 400).map((w) => w.w).join(' ');
  const deva = (text.match(/\p{Script=Devanagari}/gu) ?? []).length;
  const latin = (text.match(/\p{Script=Latin}/gu) ?? []).length;
  const base = baseLang(declared);
  if (deva > latin) return ['hi', 'mr', 'ne', 'sa'].includes(base) ? base : 'hi';
  const hing = lexicon('hinglish');
  if (latin && hing?.markers?.length) {
    const toks = text.toLowerCase().split(/\s+/).map((t) => t.replace(/[^\p{L}]/gu, '')).filter(Boolean);
    const mk = new Set(hing.markers);
    const share = toks.filter((t) => mk.has(t)).length / Math.max(1, toks.length);
    if (base === 'hi' || ((!base || base === 'en' || base === 'und') && share >= 0.08)) return 'hinglish';
  }
  return !base || base === 'und' || base === 'auto' ? (latin ? 'en' : 'und') : base;
}

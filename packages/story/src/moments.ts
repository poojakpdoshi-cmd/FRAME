/**
 * Moment finder: where in a talking-head edit something happens that deserves an effect, and why.
 *
 * Reads timeline words (and, when given, each word's voice level) and labels:
 *  - hook      the opening line;
 *  - topic     a new point the speaker announces: an enumerator ("The second problem…"), a reveal
 *              ("I developed…"), or a conclusion ("So…"); never the opening sentence;
 *  - number    a figure ("36%", "two");
 *  - contrast  a turn ("but", "however") at the start of a clause;
 *  - claim     an absolute or loaded word ("only", "never", "trash");
 *  - stress    a word said louder than the words around it (voice level), lower bar for the style's key terms;
 *  - cta       the call to action ("follow", "comment", "save").
 * Deterministic and explainable: every moment carries its evidence. Effects are chosen elsewhere (direct.ts).
 */
import { cue, lexicon, stopWords } from '../../speech/src/lexicon.ts';

/** 'action': a movement in the picture (the motion op, checked by FRAME); never found from the words. */
export type MomentKind = 'hook' | 'topic' | 'number' | 'contrast' | 'claim' | 'stress' | 'cta' | 'action';
export const MOMENT_KINDS: readonly MomentKind[] = ['hook', 'topic', 'number', 'contrast', 'claim', 'stress', 'cta', 'action'];
export interface Moment { kind: MomentKind; t: number; end: number; word: string; strength: number; why: string }
export interface MomentInput {
  /** Words in timeline order and timeline seconds. */
  words: { w: string; s: number; e: number }[];
  /** Peak voice level of word k (dBFS), from the source audio. */
  level?: (k: number) => number | undefined;
  /** The style's key terms (product names and the like): stressed at a lower bar. */
  keyTerms?: string[];
  /** The speech's language (a lexicon id: 'en', 'hi', 'hinglish'…); English when absent or without a lexicon. */
  lang?: string;
}

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}%']+/gu, '');
const r2 = (x: number) => Math.round(x * 100) / 100;
/** The language's cues (English: the patterns FRAME has always used, kept verbatim in lexicons/en.json). */
function cues(lang: string | undefined) {
  const L = lexicon(lang) ? lang : 'en';
  const never = /$^/;
  return {
    NUM_WORD: cue(L, 'word.number', 'word') ?? never, ENUMERATOR: cue(L, 'word.enumerator', 'word') ?? never,
    REVEAL: cue(L, 'reveal.moment') ?? never, CONCLUSION: cue(L, 'conclusion', 'lead') ?? never,
    TURN: cue(L, 'word.turn', 'word') ?? never, CLAIM: cue(L, 'word.claim', 'word') ?? never, CTA: cue(L, 'word.cta', 'word') ?? never,
    STOP: stopWords(L),
  };
}
const quote = (ws: { w: string }[], from: number, n = 6) => ws.slice(from, from + n).map((w) => w.w).join(' ') + (ws.length > from + n ? '…' : '');

export function findMoments(i: MomentInput): Moment[] {
  const ws = i.words;
  if (!ws.length) return [];
  const { NUM_WORD, ENUMERATOR, REVEAL, CONCLUSION, TURN, CLAIM, CTA, STOP } = cues(i.lang);
  const out: Moment[] = [];
  const add = (kind: MomentKind, k: number, strength: number, why: string, endK = k) =>
    out.push({ kind, t: r2(ws[k]!.s), end: r2(ws[endK]!.e), word: ws[k]!.w.replace(/[.,!?;:"]+$/, ''), strength: r2(Math.min(1, Math.max(0.05, strength))), why });

  // Sentences: terminal punctuation or a 0.6 s gap.
  const sents: [number, number][] = [];
  let s0 = 0;
  ws.forEach((w, k) => {
    const nx = ws[k + 1];
    if (/[.!?।॥؟。！？]$/.test(w.w) || !nx || nx.s - w.e >= 0.6) { sents.push([s0, k]); s0 = k + 1; }
  });

  add('hook', 0, 1, `opening line: "${quote(ws, 0)}"`, sents[0]![1]);
  // New points are announced by the speaker: an enumerator, a reveal, or a conclusion. (Lexical novelty is not
  // used: in a short reel nearly every sentence shares no words with the last, so it marks everything.)
  sents.forEach(([a, b], n) => {
    if (n === 0) return;
    const lead = ws.slice(a, Math.min(b + 1, a + 3)).map((w) => norm(w.w));
    const text = ws.slice(a, b + 1).map((w) => norm(w.w)).join(' ');
    if (lead.some((x) => ENUMERATOR.test(x))) add('topic', a, 0.9, `new point: "${quote(ws, a)}"`, b);
    else if (REVEAL.test(text)) add('topic', a, 0.85, `reveal: "${quote(ws, a)}"`, b);
    else if (CONCLUSION.test(text)) add('topic', a, 0.5, `conclusion: "${quote(ws, a)}"`, b);
  });

  const sentOf = (t: number) => sents.findIndex(([, b]) => t <= r2(ws[b]!.e));
  const keys = new Set((i.keyTerms ?? []).map(norm));
  const levels = i.level ? ws.map((_, k) => i.level!(k)) : undefined;
  ws.forEach((w, k) => {
    const x = norm(w.w);
    if (!x) return;
    if (/\d/.test(x) || NUM_WORD.test(x)) add('number', k, 0.8, `figure "${w.w.replace(/[.,!?]+$/, '')}"`);
    const clauseStart = k === 0 || /[,;:.!?।॥؟。！？]$/.test(ws[k - 1]!.w) || sents.some(([a]) => a === k);
    if (TURN.test(x) && clauseStart) add('contrast', k, 0.6, `turn: "${quote(ws, k, 5)}"`);
    if (CLAIM.test(x)) add('claim', k, 0.6, `strong claim "${w.w.replace(/[.,!?]+$/, '')}"`);
    // One call to action per sentence: "follow me and comment" is one ask.
    if (CTA.test(x) && !out.some((m) => m.kind === 'cta' && sentOf(m.t) === sentOf(w.s))) add('cta', k, 0.9, `call to action: "${quote(ws, k, 4)}"`);
    if (levels && (x.length >= 4 || keys.has(x)) && !STOP.has(x)) {
      const lv = levels[k];
      if (lv === undefined) return;
      const near = ws.map((v, j) => ({ j, t: v.s })).filter((v) => v.j !== k && Math.abs(v.t - w.s) <= 3).map((v) => levels[v.j]).filter((v): v is number => v !== undefined).sort((p, q) => p - q);
      if (!near.length) return;
      const med = near[Math.floor(near.length / 2)]!;
      const diff = lv - med;
      const bar = keys.has(x) ? 1.5 : 3;
      if (diff >= bar) add('stress', k, diff / 8 + (keys.has(x) ? 0.25 : 0), `stressed "${w.w.replace(/[.,!?]+$/, '')}" (+${diff.toFixed(1)} dB over the words around it${keys.has(x) ? ', key term' : ''})`);
    }
  });
  return out.sort((a, b) => a.t - b.t || MOMENT_KINDS.indexOf(a.kind) - MOMENT_KINDS.indexOf(b.kind));
}

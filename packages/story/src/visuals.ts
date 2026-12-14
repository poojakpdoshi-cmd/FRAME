/**
 * Story visuals: FRAME decides the panels of a talking-head explainer from what is said.
 *
 * The words (timeline seconds, caption fixes applied) are cut into beats: sentences, split again where one sentence
 * carries two ideas ("…by up to 36% | and it has 39 total skills | so Codex or Antigravity can…") and before a call to
 * action. Each beat gets one kind from what it says (a percentage with a direction, a count, "only X", "not necessary
 * to have X", two or more names, a problem, a reveal, a call to action), and each kind has one panel that acts the
 * claim out. Panels never invent a figure: with no number spoken, a panel shows a level or a contrast with no digits.
 *
 * Consecutive panel beats form a split window (dark panel above, speaker below); the hook, the reveal and plain talk
 * stay full face. Layout switches land just before a caption page, never on one. Captions get meaning: names on a
 * blue box, problem words on a red one, gains and numbers on a green one, on the seam in split windows and under the
 * chin in full face.
 *
 * Pure: the engine expands `visuals <style>` with this (it supplies the words, the caption page starts and the
 * pack); the result is ordinary ops (layout, scene, captions, sfx) plus a note per decision.
 */
import { panelBackdrop, panelText, chapterStrip, compareBars, beforeAfter, countUp, checklist, socialCta, sceneStyles } from '../../motion/src/panels.ts';
import { fadeIn, pop, rise, seq, uiBadge, uiButton, uiCursor, type KitBox, type KitKey, type KitLayer, type KitTheme, type KitTone } from '../../motion/src/kit.ts';
import { productNames } from './understanding.ts';

export interface VWord { w: string; s: number; e: number }
export interface VisualsInput {
  /** Timeline words in order, caption fixes applied. */
  words: VWord[];
  dur: number;
  theme: KitTheme;
  /** Tools and products in the talk; found from capitalised runs when absent. */
  names?: string[];
  /** The product being promoted; else the revealed name, else the commented word. */
  brand?: string;
  /** Caption page starts (timeline s): layout switches land just before one. */
  pageStarts?: number[];
  /** Seconds the opening stays full face at least. */
  hookFull?: number;
  /** Longest split window (s): the beat that would run past it stays full face, and the next one opens a new window. */
  maxSplitRun?: number;
  fps?: number;
  /** How far the picture slides down in a split window (frame heights). */
  shift?: number;
  /** Caption fonts, so key words keep the caption face on their box. */
  captionFont?: string;
  /** Pictures of the product the talk is about (screenshots of the site or app, imported as image assets). With them,
   *  the reveal and the talk about the product show the product itself, not a drawn panel. */
  screens?: VScreen[];
  /** The product's address: the browser bar's title, and the result when the speaker says to search for it. */
  site?: { domain: string; title?: string };
  /** The presenter's head (centre and height, frame fractions), measured: a split frames the face from it. */
  head?: { x: number; y: number; h: number };
  /** Caption height in full face (frame heights, 0.66 by default): above the head or on the chest when the face sits low. */
  captionY?: number;
  /** The captions' words per page before the visuals op (it raises it to CAPTION_WORDS). */
  captionWords?: number;
  /** The brand's logo (an imported image asset) and its width/height, for the end card. Its colour comes in `theme.accent`. */
  logo?: { asset: string; aspect?: number };
  /** A closing card after the last word for `d` seconds (the engine holds the last frame under it): the logo, the
   *  brand, its address and a follow button clicked, with `follow` as its line ("Follow for daily AI news"). */
  end?: { d: number; follow?: string };
  /** A thin progress line across the top for the whole reel (it keeps people watching to the end). */
  progress?: boolean;
}

/** Brand colours of tools a talk names (fill, glyph): a card's icon in its own colour reads as that tool at a glance. */
const NAME_COLORS: Record<string, [string, string]> = {
  openai: ['#10A37F', '#FFFFFF'], chatgpt: ['#10A37F', '#FFFFFF'], anthropic: ['#D97757', '#FFFFFF'], claude: ['#D97757', '#FFFFFF'],
  google: ['#4285F4', '#FFFFFF'], gemini: ['#8E75B2', '#FFFFFF'], github: ['#F0F6FC', '#0D1117'], meta: ['#0866FF', '#FFFFFF'],
  microsoft: ['#00A4EF', '#FFFFFF'], copilot: ['#00A4EF', '#FFFFFF'], nvidia: ['#76B900', '#FFFFFF'], apple: ['#E5E5EA', '#111111'],
  amazon: ['#FF9900', '#111111'], aws: ['#FF9900', '#111111'], perplexity: ['#20808D', '#FFFFFF'], mistral: ['#FA520F', '#FFFFFF'],
  xai: ['#F2F2F2', '#111111'], grok: ['#F2F2F2', '#111111'], deepseek: ['#4D6BFE', '#FFFFFF'], 'hugging face': ['#FFD21E', '#111111'],
  cursor: ['#F2F2F2', '#111111'], youtube: ['#FF0033', '#FFFFFF'], instagram: ['#E1306C', '#FFFFFF'], tiktok: ['#111111', '#FFFFFF'],
  qwen: ['#615CED', '#FFFFFF'], llama: ['#0866FF', '#FFFFFF'], codex: ['#10A37F', '#FFFFFF'], notion: ['#F2F2F2', '#111111'],
};
export function nameColor(name: string, fallback: string): [string, string] {
  const k = name.toLowerCase().replace(/\s+/g, ' ').trim();
  return NAME_COLORS[k] ?? NAME_COLORS[k.replace(/\s/g, '')] ?? [fallback, '#FFFFFF'];
}

/** Sound under the visuals: what each kind of event sounds like, and how loud (dB), so the edit is heard as well as seen. */
const CUE_VOL: Record<string, number> = { whoosh: -15, swoosh: -19, pop: -21, 'ui-click': -15, tick: -25, ding: -19, impact: -16, chime: -14, click: -16 };
/** Two sounds closer than this are one: the second is dropped (a clatter reads as a mistake). */
const CUE_GAP = 0.18;
/** A product picture: its asset, the words that call for it ("ask", "listen"), and the part to show. */
export interface VScreen {
  asset: string; cue?: string[]; /** The part to show: its centre (x, y) and size, fractions of the picture, as a scene image crop. */
  crop?: { x: number; y: number; w: number; h: number };
  /** Where a cursor clicks on the picture (its fractions) when a cue word is said, and the picture's width/height. */
  point?: [number, number]; aspect?: number;
  /** The CSS width the page was captured at (390 for a phone): the self-check reads its text at that size. */
  page?: number;
  /** A screen recording (a video asset) instead of a picture: its length, and when (s into it) its cursor clicks,
   *  types or lands on what it shows. The recording is cut so its first such moment falls on the cue word. */
  video?: number; clicks?: number[];
}
export type BeatKind = 'hook' | 'cta' | 'reveal' | 'product' | 'change' | 'count' | 'swap' | 'lockin' | 'names' | 'verdict' | 'problem' | 'plain';
export const SPLIT_KINDS: readonly BeatKind[] = ['cta', 'product', 'change', 'count', 'swap', 'lockin', 'names', 'verdict', 'problem'];
/** Which beat keeps its panel when a split runs too long: a figure or a call to action over a list of names. */
const PRIORITY: Record<BeatKind, number> = { cta: 5, product: 4, change: 5, count: 4, swap: 4, lockin: 4, verdict: 3, problem: 3, names: 1, hook: 0, reveal: 0, plain: 0 };
export interface Beat { kind: BeatKind; t0: number; t1: number; k0: number; k1: number; text: string; why: string; chapter?: { n: number; label: string }; full?: boolean;
  /** A product beat: which screen it shows, and whether it acts out a search for the product. */
  screen?: number; search?: boolean }
/** In a split, the head's height and centre (frame fractions) in the lower card. */
const HEAD_H = 0.3, HEAD_Y = 0.72;
export interface VWindow { at: number; until: number; shift: number; zoom?: number; beats: number[] }
export interface VisualsPlan { beats: Beat[]; windows: VWindow[]; ops: Record<string, unknown>[]; notes: string[]; names: string[]; brand?: string }

/** Captions under panels: whole phrases of at least this many words, each page shown at once (no word fading in,
 *  no grey words waiting their turn): one- and two-word pages flicker. */
export const CAPTION_WORDS = 4;
export const captionPaging = (cur?: number) => ({ maxWords: Math.max(CAPTION_WORDS, cur ?? 0), motion: 'phrase' as const });
type Crop = { x: number; y: number; w: number; h: number };
type Pan = { x?: number; y?: number; at: number; d: number; e: string };

export const VISUALS_TAG = 'visuals';
export const VISUALS_SCENE_PREFIX = 'vs-';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}%'-]+/gu, '');
const bare = (w: string) => w.replace(/[.,!?;:"]+$/u, '');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const STOP = new Set('the a an and or but so to of in on at it is are was were be been this that these those i you he she we they me my your our their his her them us do does did have has had not no can could will would should just very really also about into over than too there here what which who when where why how all any some more most such own same other each both up down out off then only its'.split(' '));
const NUM_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, another: 0, next: 0, last: 0 };

const CTA_RE = /\b(follow (me|us|for|along)|subscribe|comments?\b|save (this|it)|share (this|it|you|the)|link in|like and)/;
const REVEAL_RE = /\bi(?: have|'ve)? (developed|built|made|created|launched|designed|wrote)\b|\bintroducing\b|\bmeet\b/;
const SWAP_RE = /\b(not necessary|no need|don't need|do not need|instead of|not only|no longer|without)\b/;
const UP_RE = /\b(increase|increases|boost|boosts|raise|raises|grow|grows|improve|improves|more)\b/;
const DOWN_RE = /\b(decrease|decreases|reduce|reduces|cut|cuts|lower|lowers|drop|drops|save|saves|less)\b/;
const NEG_RE = /\b(too much|too many|trash|worse|worst|broken|broke|wrong|expensive|waste|wasted|bad|terrible|useless|lock-?in|problem|problems)\b/;
/** Talk about the product itself: "my website", "you can also listen…", "search on Google". */
const PRODUCT_RE = /\b(my|our|this) (website|site|app|tool|product|platform|extension)\b|\b(website|webapp)\b|\byou can(?:'t|not)? (?:also |just |even |now )?(see|listen|ask|search|read|use|try|find|get|watch|chat|track)\b|\bsearch\b|\bnew (articles|features?|updates)\b/;
const SEARCH_RE = /\bsearch\b/;
const escRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const POS_RE = /\b(can|now|easily|works)\b/;
const NEG_WORDS = ['problem', 'problems', 'trash', 'worse', 'worst', 'broken', 'wrong', 'expensive', 'waste', 'useless', 'terrible'];
const GAIN_WORDS = ['decrease', 'reduce', 'free', 'faster', 'cheaper', 'save'];
const ADJ_BADGES: [RegExp, string, KitTone][] = [[/\bfree\b/, 'Free', 'ok'], [/\bopen[- ]source\b/, 'Open source', 'accent'], [/\blocal\b|\boffline\b/, 'Local', 'accent'], [/\bfast(er)?\b/, 'Fast', 'ok']];

// ---------------------------------------------------------------- names

interface NameHit { name: string; k: number; t: number }
/** Name occurrences in words[k0..k1], longest names first, no overlaps. */
function nameHits(ws: VWord[], k0: number, k1: number, names: string[]): NameHit[] {
  const toks = names.map((n) => ({ name: n, parts: n.split(/\s+/).map(norm) })).sort((a, b) => b.parts.length - a.parts.length);
  const used = new Set<number>(), out: NameHit[] = [];
  for (let k = k0; k <= k1; k++) {
    for (const n of toks) {
      if (k + n.parts.length - 1 > k1) continue;
      if (n.parts.every((p, j) => !used.has(k + j) && norm(ws[k + j]!.w) === p)) {
        n.parts.forEach((_, j) => used.add(k + j));
        out.push({ name: n.name, k, t: ws[k]!.s });
        break;
      }
      // A one-word name said as two ("Open AI" for OpenAI).
      if (n.parts.length === 1 && k + 1 <= k1 && !used.has(k) && !used.has(k + 1) && norm(ws[k]!.w) + norm(ws[k + 1]!.w) === n.parts[0]) {
        used.add(k); used.add(k + 1);
        out.push({ name: n.name, k, t: ws[k]!.s });
        break;
      }
    }
  }
  return out.sort((a, b) => a.k - b.k);
}
/** Distinct names in order of first mention, a shorter name dropped when it is part of a longer one also mentioned. */
const distinct = (hits: NameHit[]) => {
  const all = [...new Set(hits.map((h) => h.name))];
  return all.filter((n) => !all.some((m) => m !== n && m.toLowerCase().startsWith(`${n.toLowerCase()} `)));
};

// ---------------------------------------------------------------- beats

/** Sentence spans: end punctuation, a 0.6 s gap, or a capitalised word (not a name, not "I") after one with no stop. */
function sentenceSpans(ws: VWord[], nameTok: Set<string>): [number, number][] {
  const out: [number, number][] = [];
  let a = 0;
  for (let k = 0; k < ws.length; k++) {
    const nx = ws[k + 1];
    const capNext = !!nx && /^\p{Lu}\p{Ll}/u.test(nx.w) && !nameTok.has(norm(nx.w)) && !/^I('|$)/.test(nx.w) && !/[,;:]$/.test(ws[k]!.w);
    if (/[.!?]$/.test(ws[k]!.w) || !nx || nx.s - ws[k]!.e >= 0.6 || capNext) { out.push([a, k]); a = k + 1; }
  }
  return out;
}

/** Clause spans inside a sentence: before a call to action, and at and/so/but when both sides are long enough. */
function clauseSpans(ws: VWord[], a: number, b: number, nameTok: Set<string>): [number, number][] {
  const cuts: number[] = [];
  const from = (j: number) => ws.slice(j, b + 1).map((w) => norm(w.w)).join(' ');
  const opens = (j: number) => j <= b && CTA_RE.exec(from(j))?.index === 0;
  for (let k = a + 1; k <= b; k++) {
    const before = k - (cuts.at(-1) ?? a), after = b - k + 1, x = norm(ws[k]!.w);
    if (cuts.at(-1) === k - 1) continue;
    // "…with FRAME | just follow me": a call to action starts its own beat, and the adverb before it goes with it.
    if (before >= 4 && (opens(k) || (/^(just|so|please|now|and)$/.test(x) && opens(k + 1)))) { cuts.push(k); continue; }
    // "Antigravity and Codex" is one list, not two clauses.
    const between = nameTok.has(norm(ws[k - 1]!.w)) && k < b && nameTok.has(norm(ws[k + 1]!.w));
    if (/^(and|so|but)$/.test(x) && before >= 4 && after >= 4 && !between) cuts.push(k);
  }
  const spans: [number, number][] = [];
  let s = a;
  for (const c of cuts) if (c > s) { spans.push([s, c - 1]); s = c; }
  spans.push([s, b]);
  return spans;
}

function classify(text: string, hits: NameHit[], first: boolean): { kind: BeatKind; why: string } {
  const pct = /(\d+(?:\.\d+)?)\s*%/.exec(text);
  const names = distinct(hits);
  if (first) return { kind: 'hook', why: 'opening line' };
  if (CTA_RE.test(text)) return { kind: 'cta', why: `call to action ("${CTA_RE.exec(text)![0]}")` };
  if (REVEAL_RE.test(text) && names.length) return { kind: 'reveal', why: `reveal ("${REVEAL_RE.exec(text)![0]} ${names[0]}")` };
  if (pct && (UP_RE.test(text) || DOWN_RE.test(text))) return { kind: 'change', why: `${pct[0]} with a direction ("${(DOWN_RE.exec(text) ?? UP_RE.exec(text))![0]}")` };
  if (/(^|\s)\d+\s+\p{L}/u.test(text) && !pct) return { kind: 'count', why: `a count ("${/\d+\s+\S+(\s+\S+)?/.exec(text)![0]}")` };
  if (SWAP_RE.test(text) && names.length) return { kind: 'swap', why: `"${SWAP_RE.exec(text)![0]}" with ${names.join(', ')}` };
  if (/\bonly\b/.test(text) && names.length) return { kind: 'lockin', why: `"only ${names[0]}"` };
  if (names.length && /\b(trash|worse|worst|broken|broke|useless|terrible|bad)\b/.test(text)) return { kind: 'verdict', why: `"${/\b(trash|worse|worst|broken|broke|useless|terrible|bad)\b/.exec(text)![0]}" about ${names.join(', ')}` };
  if (names.length >= 2) return { kind: 'names', why: `${names.length} names (${names.join(', ')})` };
  if (NEG_RE.test(text)) return { kind: 'problem', why: `"${NEG_RE.exec(text)![0]}"` };
  return { kind: 'plain', why: 'no visual cue' };
}

/** "first problem" → 1, with the subject the speaker names ("too much token usage" → "token usage"). */
function chapterOf(ws: VWord[], a: number, b: number, lock?: string): { n: number; label: string } | undefined {
  const t = ws.slice(a, b + 1).map((w) => norm(w.w));
  const i = t.findIndex((x, j) => x in ORDINAL && /^(problem|issue|mistake|reason|thing)s?$/.test(t[j + 1] ?? ''));
  if (i < 0) return undefined;
  const n = ORDINAL[t[i]!] || 0;
  return { n, label: (lock ? `only ${lock}` : subjectAfter(t, /^(much|many)$/) ?? t[i + 1]!).toUpperCase() };
}

/** The noun phrase after the first word that matches `lead` (stop words skipped, up to 2 words). */
function subjectAfter(t: string[], lead: RegExp): string | undefined {
  const i = t.findIndex((x) => lead.test(x));
  if (i < 0) return undefined;
  const out: string[] = [];
  for (let j = i + 1; j < t.length && out.length < 2; j++) {
    if (STOP.has(t[j]!) || /\d/.test(t[j]!)) { if (out.length) break; continue; }
    if (/^(in|for|by|with|of|on)$/.test(t[j]!)) break;
    out.push(t[j]!);
  }
  return out.length ? out.join(' ') : undefined;
}

// ---------------------------------------------------------------- planning

export function planVisuals(i: VisualsInput): VisualsPlan {
  const ws = i.words, T = i.theme, fps = i.fps ?? 30, F = 1 / fps, shift = i.shift ?? 0.3;
  const notes: string[] = [];
  if (!ws.length) return { beats: [], windows: [], ops: [], notes: ['visuals: no words'], names: [] };
  /** Sounds of the visuals (timeline s): a whoosh as a window opens, a click as the cursor clicks, a pop as a card lands. */
  const cues: { kind: string; at: number }[] = [];
  let s0Now = 0;
  const cue = (kind: string, at: number) => { if (Number.isFinite(at) && at >= 0) cues.push({ kind, at: r3(at) }); };
  const cueRel = (kind: string, t: number) => cue(kind, s0Now + t);
  // The brand is a name too: without it "AI Multiverse." split its sentence at the capital and no reveal found it.
  const listed = i.names?.length ? i.names : productNames(ws as never);
  const names = i.brand && !listed.some((n) => n.toLowerCase() === i.brand!.toLowerCase()) ? [...listed, i.brand] : listed;
  const nameTok = new Set(names.flatMap((n) => n.split(/\s+/).map(norm)));
  const text = (a: number, b: number) => ws.slice(a, b + 1).map((w) => norm(w.w)).join(' ');

  // Beats: classified clauses; plain clauses join the beat before them in the same sentence, like kinds merge.
  const beats: Beat[] = [];
  sentenceSpans(ws, nameTok).forEach(([a, b], si) => {
    const spans = si === 0 ? [[a, b] as [number, number]] : clauseSpans(ws, a, b, nameTok);
    spans.forEach(([c0, c1], ci) => {
      const tx = text(c0, c1), hits = nameHits(ws, c0, c1, names);
      const { kind, why } = classify(tx, hits, si === 0);
      const prev = beats.at(-1);
      const sameSentence = ci > 0;
      // Names that a count's sentence goes on to credit ("39 skills, so Codex or Antigravity can also edit…") are its details.
      const creditsCount = kind === 'names' && sameSentence && prev?.kind === 'count' && !NEG_RE.test(tx);
      if (prev && ((kind === 'plain' && sameSentence) || creditsCount || (kind === prev.kind && (kind === 'cta' || kind === 'names')))) {
        prev.k1 = c1; prev.t1 = ws[c1]!.e; prev.text += ` ${ws.slice(c0, c1 + 1).map((w) => w.w).join(' ')}`;
        return;
      }
      // A problem with names already on screen is a verdict on them ("…made my video trash").
      const k = kind === 'problem' && prev && (prev.kind === 'names') ? 'verdict' : kind;
      const lock = k === 'lockin' ? distinct(hits)[0] : undefined;
      beats.push({ kind: k, t0: ws[c0]!.s, t1: ws[c1]!.e, k0: c0, k1: c1, text: ws.slice(c0, c1 + 1).map((w) => w.w).join(' '), why: kind === 'problem' && k === 'verdict' ? `${why} about the names on screen` : why, ...(chapterOf(ws, c0, c1, lock) && { chapter: chapterOf(ws, c0, c1, lock)! }) });
    });
  });

  // The brand: given, else the name a reveal introduces, else the word after "comment".
  const reveal = beats.find((b) => b.kind === 'reveal');
  const commentK = ws.findIndex((w, k) => norm(w.w) === 'comment' && k + 1 < ws.length);
  const brand = i.brand ?? (reveal ? distinct(nameHits(ws, reveal.k0, reveal.k1, names)).at(-1) : undefined) ?? (commentK >= 0 ? bare(ws[commentK + 1]!.w) : undefined);
  const others = distinct(nameHits(ws, 0, ws.length - 1, names)).filter((n) => n !== brand);

  // The product on screen. With pictures of it, the reveal and the talk about it show the product itself, not a drawn
  // panel. After the reveal the talk is about the product (a demo), so plain lines there show it too; a short aside
  // ("Thank you.") stays on the face, and a figure, a swap or the call to action keeps its own panel.
  if (i.screens?.length) {
    const sc = i.screens, used = new Set<number>();
    const pick = (b: Beat, prev: Beat | undefined): number => {
      const t = text(b.k0, b.k1);
      let best = -1, score = 0;
      sc.forEach((x, j) => { const n = (x.cue ?? []).filter((c) => new RegExp(`(^| )${escRe(c.toLowerCase())}`).test(t)).length; if (n > score) { score = n; best = j; } });
      if (best >= 0) return best;
      if (prev?.kind === 'product' && prev.screen !== undefined) return prev.screen;
      const fresh = sc.findIndex((_, j) => !used.has(j));
      return fresh >= 0 ? fresh : 0;
    };
    let demo = false;
    const out: Beat[] = [];
    beats.forEach((b, k) => {
      const tx = text(b.k0, b.k1), said = PRODUCT_RE.exec(tx)?.[0] ?? (brand && nameHits(ws, b.k0, b.k1, [brand]).length ? brand : undefined);
      if (k === 0 || !['reveal', 'plain', 'names'].includes(b.kind) || (b.kind !== 'reveal' && !said && !(demo && b.k1 - b.k0 >= 3))) { out.push(b); return; }
      const why = b.kind === 'reveal' ? `the reveal shows ${brand ?? 'the product'} itself` : said ? `talk about the product ("${said}")` : 'the demo goes on after the reveal';
      demo = true;
      // Plain clauses were joined into one beat; each clause gets the picture its words call for
      // ("…new articles | and … the AI news here, | but you can also listen … ask questions" → articles, then the assistant).
      clauseSpans(ws, b.k0, b.k1, nameTok).forEach(([c0, c1], j) => {
        const part: Beat = { ...b, kind: 'product', why, k0: c0, k1: c1, t0: ws[c0]!.s, t1: ws[c1]!.e, text: ws.slice(c0, c1 + 1).map((w) => w.w).join(' ') };
        if (j) delete part.chapter;
        if (i.site && SEARCH_RE.test(text(c0, c1))) part.search = true;
        part.screen = pick(part, out.at(-1));
        used.add(part.screen);
        out.push(part);
      });
    });
    beats.splice(0, beats.length, ...out);
    // Neighbouring product beats with the same picture are one beat.
    for (let k = beats.length - 1; k > 0; k--) {
      const a = beats[k - 1]!, b = beats[k]!;
      if (a.kind === 'product' && b.kind === 'product' && a.screen === b.screen && !a.search && !b.search) {
        a.k1 = b.k1; a.t1 = b.t1; a.text += ` ${b.text}`;
        beats.splice(k, 1);
      }
    }
  }

  // A short aside between two split beats ("Thank you.") stays in the split with the beat before it: a second of
  // full face between two panels reads as a glitch, not a beat.
  for (let k = beats.length - 2; k > 0; k--) {
    const a = beats[k - 1]!, b = beats[k]!, c = beats[k + 1]!;
    if (b.kind === 'plain' && b.k1 - b.k0 <= 2 && b.t1 - b.t0 < 1.5 && SPLIT_KINDS.includes(a.kind) && SPLIT_KINDS.includes(c.kind)) {
      notes.push(`  ${r3(b.t0)}s "${b.text}" stays in the split: a short aside between two panels`);
      a.k1 = b.k1; a.t1 = b.t1; a.text += ` ${b.text}`;
      beats.splice(k, 1);
    }
  }

  // Windows: runs of split beats. Switches land a frame before the caption page that holds the beat's first word.
  const pages = [...(i.pageStarts ?? [])].sort((a, b) => a - b);
  const snap = (t: number) => {
    const p = pages.filter((x) => x <= t + 0.02).at(-1) ?? t;
    return r3(Math.max(0, Math.floor((p - 0.005) * fps) / fps));
  };
  const hookEnd = Math.max(i.hookFull ?? 2, beats[0]?.t1 ?? 0);
  // The picture in a split: slid down so the face sits in the lower card. With the head measured, it is scaled so the
  // head fills HEAD_H of the frame's height, centred at HEAD_Y: without that, a head framed for the full
  // frame lands low and small in the card, its chin cut by the card's edge.
  const pic = (() => {
    if (!i.head) return { shift };
    const zoom = r3(Math.min(1.6, Math.max(1, HEAD_H / i.head.h)));
    return { shift: r3(Math.min(0.4, Math.max(0, HEAD_Y - (0.5 + zoom * (i.head.y - 0.5))))), ...(zoom > 1.01 && { zoom }) };
  })();
  if (i.head) notes.push(`  split framing: head at y ${i.head.y} (${i.head.h} tall) → picture ×${pic.zoom ?? 1}, down ${pic.shift}`);
  const windows: VWindow[] = [];
  beats.forEach((b, k) => {
    if (!SPLIT_KINDS.includes(b.kind) || b.t0 < hookEnd - 0.05) return;
    const w = windows.at(-1);
    if (w && w.beats.at(-1) === k - 1) {
      const limit = i.maxSplitRun ?? 14;
      if (b.t1 - w.at <= limit) { w.beats.push(k); return; }
      // Too long a split: the face comes back for the weaker of the last beat and this one, unless both carry the
      // point (a number, a change, a swap, the call to action): a run of strong panels may go on to 1.8× the limit (2.2× for the product itself on screen).
      const p = w.beats.at(-1)!, pb = beats[p]!;
      if (PRIORITY[pb.kind] >= 4 && PRIORITY[b.kind] >= 4 && b.t1 - w.at <= limit * (pb.kind === 'product' && (b.kind === 'product' || b.kind === 'cta') ? 2.2 : 1.8)) {
        w.beats.push(k);
        notes.push(`  ${r3(b.t0)}s split continues past ${limit}s: the ${pb.kind} and the ${b.kind} both carry the point`);
        return;
      }
      if (w.beats.length >= 2 && PRIORITY[pb.kind] < PRIORITY[b.kind]) {
        w.beats.pop();
        pb.full = true;
        notes.push(`  ${r3(pb.t0)}s full face, ${pb.kind}: the split would run past ${limit}s, and this beat says less than the ${b.kind} after it`);
        windows.push({ at: snap(b.t0), until: 0, ...pic, beats: [k] });
      } else {
        b.full = true;
        notes.push(`  ${r3(b.t0)}s full face, ${b.kind}: the split has run ${r3(b.t0 - w.at)}s (limit ${limit}s), so the face comes back`);
      }
    } else windows.push({ at: snap(b.t0), until: 0, ...pic, beats: [k] });
  });
  for (const w of windows) {
    const next = beats[w.beats.at(-1)! + 1];
    w.until = next ? snap(next.t0) : r3(i.dur + 1);
  }
  const kept = windows.filter((w) => {
    const ok = Math.min(w.until, i.dur) - w.at >= 2;
    if (!ok) notes.push(`  ${r3(w.at)}-${r3(w.until)}s stays full face: a split this short would only flash`);
    return ok;
  });

  // ---------------------------------------------------------------- scenes
  const ops: Record<string, unknown>[] = [];
  const P: KitBox = { x: 0.5, y: 0.275, w: 0.84, h: 0.29 }, STRIP: KitBox = { x: 0.5, y: 0.045, w: 0.9, h: 0.04 };
  const CARD: KitBox = { x: 0.5, y: 0.262, w: 0.94, h: 0.37 };
  /** The picture area of the app window, under its title bar. */
  const PIC: KitBox = (() => { const top = CARD.y - CARD.h / 2 + 0.05, h = r3(CARD.h - 0.05 - 0.014); return { x: 0.5, y: r3(top + h / 2 + 0.002), w: r3(CARD.w - 0.024), h }; })();
  const clampN = (v: number, a: number, b: number) => r3(Math.min(b, Math.max(a, v)));
  /** Where point p of a screen lands in a box showing crop c of it (cover fit); undefined when it is cut off. */
  const placeOn = (sc: VScreen, c: Crop, box: KitBox, p: [number, number]): [number, number] | undefined => {
    if (!sc.aspect) return undefined;
    const A = (sc.aspect * c.w) / c.h, B = (box.w * 1080) / (box.h * 1920);
    const cx0 = Math.max(0, Math.min(1 - c.w, c.x - c.w / 2)), cy0 = Math.max(0, Math.min(1 - c.h, c.y - c.h / 2));
    let u = (p[0] - cx0) / c.w, v = (p[1] - cy0) / c.h;
    if (A > B) u = (u - 0.5) * (A / B) + 0.5; else v = (v - 0.5) * (B / A) + 0.5;
    return u > 0.04 && u < 0.96 && v > 0.06 && v < 0.94 ? [r3(box.x - box.w / 2 + u * box.w), r3(box.y - box.h / 2 + v * box.h)] : undefined;
  };
  /** A screen in a box from t0 to t1. A page left still for many seconds reads as a freeze-frame, so on a long beat it
   *  scrolls down, as a screen recording would; where the cursor must click is scrolled into view first. Returns the
   *  layer, where the click lands and when the scroll lets it, and the picture as it ends (for the next beat to cross from). */
  const shot = (id: string, sc: VScreen, box: KitBox, t0: number, t1: number, keys: KitKey[], click: boolean, tCue?: number) => {
    if (sc.video) {
      // A recording plays from where its first click comes on the cue word (or from its start), as long as it lasts.
      const span = Math.max(0.1, t1 - t0), m = sc.clicks?.[0];
      const vin = r3(Math.max(0, Math.min(sc.video - Math.min(span, sc.video) - 0.05, m !== undefined && tCue !== undefined ? m - (tCue - t0) : 0)));
      const end = Number.isFinite(t1) ? r3(Math.min(t1, t0 + sc.video - vin - 0.05)) : r3(t0 + sc.video - vin - 0.05);
      const layer: KitLayer = { id, kind: 'video', asset: sc.asset, ...box, fit: 'cover', radius: 20, in: vin, start: r3(t0), end, overlap: true, keys: keys.map((k) => ({ ...k, t: r3(Math.max(0, k.t - t0)) })) };
      for (const c of sc.clicks ?? []) { const t = t0 + (c - vin); if (t > t0 + 0.1 && t < end) cueRel('ui-click', t); }
      return { layer, point: undefined, ready: t0, end: undefined as KitLayer | undefined, video: true };
    }
    const c = sc.crop, full: Crop = { x: 0.5, y: 0.5, w: 1, h: 1 };
    let pan: Pan | undefined, endC = c, ready = t0;
    const p = click ? sc.point : undefined;
    if (c && p && !placeOn(sc, c, box, p)) {
      const c2 = { ...c, x: placeOn(sc, { ...c, y: p[1] }, box, p) ? c.x : clampN(p[0], c.w / 2, 1 - c.w / 2), y: clampN(p[1] - 0.12 * c.h, c.h / 2, 1 - c.h / 2) };
      if (placeOn(sc, c2, box, p)) { pan = { ...(c2.x !== c.x && { x: c2.x }), y: c2.y, at: r3(t0 + 0.4), d: 0.9, e: 'io' }; endC = c2; ready = r3(t0 + 1.3); }
    } else if (c && !p && c.h <= 0.7) {
      const span = r3(t1 - t0 - 1.4), dy = Math.min(1 - c.h / 2 - c.y, 0.12 * span);
      if (span >= 1.5 && dy >= 0.04) { pan = { y: r3(c.y + dy), at: r3(t0 + 0.8), d: span, e: 'io' }; endC = { ...c, y: r3(c.y + dy) }; }
    }
    const layer: KitLayer = { id, kind: 'image', asset: sc.asset, ...box, fit: 'cover', radius: 20, ...(c && { crop: c }), ...(pan && { pan }), ...(sc.page && { page: sc.page }), overlap: true, keys };
    return { layer, point: p ? placeOn(sc, endC ?? full, box, p) : undefined, ready, end: { ...layer, ...(endC && { crop: endC }), pan: undefined } as KitLayer | undefined, video: false };
  };
  const EXTRA: Record<string, unknown>[] = [
    { id: 'x-serif', font: 'serif-italic', size: 84, color: T.ink },
    { id: 'x-big-danger', font: T.fonts.strong, size: 140, color: T.danger },
    { id: 'x-big-ok', font: T.fonts.strong, size: 150, color: T.ok },
    { id: 'x-stamp', font: 'heavy', size: 96, color: T.danger, tracking: 0.08 },
    { id: 'x-title', font: T.fonts.mono, size: 34, color: '#B4BDCB' },
    { id: 'x-icon', font: T.fonts.mono, size: 44, color: '#FFFFFF' },
    { id: 'x-icon-dark', font: T.fonts.mono, size: 44, color: '#0D1117' },
    { id: 'x-q', font: 'heavy', size: 120, color: '#FFFFFF' },
  ];
  const styles = (layers: KitLayer[]) => typeScale(sceneStyles(T, layers, EXTRA.filter((s) => layers.some((l) => l.style === s.id))));
  const tOf = (k: number) => ws[k]!.s;
  const findWord = (b: Beat, re: RegExp) => { for (let k = b.k0; k <= b.k1; k++) if (re.test(norm(ws[k]!.w))) return k; return -1; };

  // `enter`: the first scene of a window, where the picture is still sliding down for 0.3 s: nothing lands on it before then.
  // Inside a window (not `enter`) the app window is already up: it stays, and the picture crosses from `prev`, the one the beat before ended on.
  const panelFor = (b: Beat, rel: (t: number) => number, enter = false, d = Infinity, prev?: KitLayer): KitLayer[] => {
    const floor = enter ? 0.35 : 0;
    const hits = nameHits(ws, b.k0, b.k1, names), nm = distinct(hits), tx = text(b.k0, b.k1).split(' ');
    const head: KitLayer[] = [], out: KitLayer[] = [];
    if (b.chapter) head.push(...chapterStrip(`${b.kind}-ch`, STRIP, b.chapter.n || 1, b.chapter.label, T, Math.max(floor, rel(b.t0))));
    const at = Math.max(floor, rel(b.t0) + 0.1);
    // The app window the panel sits in: its title says what is measured, its badge the verdict.
    let title = tx.filter((w) => !STOP.has(w)).slice(0, 4).join(' '), badge: { text: string; tone: KitTone } | undefined;
    switch (b.kind) {
      case 'problem': {
        const subj = subjectAfter(tx, /^(much|many)$/) ?? b.chapter?.label.toLowerCase() ?? 'the problem';
        // The speaker's own word for it: "too much" first, then a strong word, then "problem".
        let negK = findWord(b, /^(much|many)$/);
        if (negK > b.k0 && norm(ws[negK - 1]!.w) !== 'too') negK = -1;
        if (negK < 0) negK = findWord(b, /^(trash|worse|worst|broken|wrong|expensive|waste|useless|terrible)$/);
        if (negK < 0) negK = findWord(b, /^problems?$/);
        const word = negK >= 0 && /^(much|many)$/.test(norm(ws[negK]!.w)) ? `Too ${norm(ws[negK]!.w)}` : cap(negK >= 0 ? bare(ws[negK]!.w) : 'Problem');
        // What the bar measures: the phrase after the subject ("…token usage in just editing of one video" → "Editing one video").
        const sj = tx.indexOf(subj.split(' ').at(-1)!);
        const tail = sj >= 0 && /^(in|for|per|on|when|while)$/.test(tx[sj + 1] ?? '') ? tx.slice(sj + 2).filter((w) => !STOP.has(w)).slice(0, 4).join(' ') : '';
        out.push(...level(`pb`, P, { label: cap(tail || subj), word, at, land: rel(negK >= 0 ? tOf(negK) : b.t0 + 1) }));
        title = subj;
        badge = { text: word.toUpperCase(), tone: 'danger' };
        break;
      }
      case 'lockin': {
        const x = nm[0]!, rest = others.filter((o) => o !== x && !x.startsWith(o) && !o.startsWith(x)).slice(0, 3);
        const head = (() => { const j = tx.findIndex((w) => w === 'have' || w === 'has'); const k = tx.indexOf('than'); return j >= 0 ? tx.slice(j + 1, k > j ? k : undefined).filter((w, n) => n || w !== 'the').join(' ') : ''; })();
        title = head || `only ${x}`;
        badge = { text: `ONLY ${x.toUpperCase()}`, tone: 'accent' };
        const otherK = findWord(b, /^(other|others|any|every)$/), tOther = otherK >= 0 ? rel(tOf(otherK)) : at + 1;
        const rows = [{ label: x, value: 92, tone: 'accent' as const, at: rel(hits[0]!.t) }, ...rest.map((r, n) => ({ label: r, value: 18 + 4 * n, tone: 'danger' as const, at: tOther + n * 0.2 }))];
        const rowH = 0.095, top = 0.145;
        rows.forEach((r, n) => out.push(...compareBars(`lk${n}`, { x: 0.5, y: r3(top + rowH * (n + 0.5)), w: 0.88, h: rowH }, [r], { at: r.at, max: 100, values: false }, T)
          .map((l) => (/-(label|track)0$/.test(String(l.id)) ? { ...l, keys: fadeIn(at + 0.1 * n) } : l))));
        break;
      }
      case 'names': {
        const neg = NEG_RE.test(tx.join(' ')), pos = !neg && POS_RE.test(tx.join(' '));
        const items = nm.slice(0, 5).map((n) => ({ label: n, ok: !neg, at: rel(hits.find((h) => h.name === n)!.t) }));
        if (neg || pos) out.push(...checklist('nm', { x: 0.5, y: 0.27, w: 0.88, h: Math.min(0.3, 0.07 * items.length + 0.04) }, items, T));
        else out.push(...nameRows('nm', items));
        break;
      }
      case 'verdict': {
        const prevNames = (() => { const k = beats.indexOf(b); const p = beats[k - 1]; return p ? distinct(nameHits(ws, p.k0, p.k1, names)) : []; })();
        const all = [...new Set([...prevNames, ...nm])].slice(0, 5);
        const negK = findWord(b, /^(trash|worse|worst|broken|wrong|useless|terrible|bad)$/);
        const tNeg = rel(negK >= 0 ? tOf(negK) : b.t0 + 0.5);
        const lead = negK >= 0 ? ws.slice(Math.max(b.k0, negK - 3), negK + 1).map((w) => bare(w.w)).join(' ') : b.text.split(' ').slice(0, 4).join(' ');
        title = lead.toLowerCase();
        badge = { text: 'RESULT', tone: 'danger' };
        // Each name is struck off as it is said; names from the line before are already on the list.
        const when = (n: string, k: number) => { const h = hits.find((x) => x.name === n); return h ? rel(h.t) : at + 0.2 * k; };
        out.push(...checklist('vd', { x: 0.5, y: 0.235, w: 0.88, h: Math.min(0.24, 0.075 * all.length + 0.03) }, all.map((n, k) => ({ label: n, ok: false, at: when(n, k) })), T));
        if (negK >= 0) {
          const stamp: KitBox = { x: 0.5, y: 0.385, w: 0.5, h: 0.085 };
          out.push({ id: 'vd-stamp', kind: 'rrect', ...stamp, radius: 18, fill: `${T.danger}1F`, strokeColor: T.danger, strokeWidth: 5, overlap: true, keys: seq([{ t: 0, o: 0 }], pop(tNeg, 0.25)) });
          out.push(textL('vd-word', { ...stamp, w: stamp.w * 0.86, h: stamp.h * 0.8 }, bare(ws[negK]!.w).toUpperCase(), 'x-stamp', seq([{ t: 0, o: 0 }], pop(tNeg, 0.25))));
        }
        break;
      }
      case 'change': {
        const pct = /(\d+(?:\.\d+)?)\s*%/.exec(b.text)!, v = Number(pct[1]), down = DOWN_RE.test(tx.join(' '));
        const pctK = findWord(b, /\d/), subj = subjectAfter(tx, /^(your|the|my|our)$/) ?? 'result';
        const who = brand ?? 'it';
        title = `${subj} · same edit`;
        badge = { text: `${/\bup to\b|\bupto\b/.test(b.text.toLowerCase()) ? 'UP TO ' : ''}${down ? '−' : '+'}${v}%`, tone: 'ok' };
        out.push(...compareBars('ch0', { x: 0.5, y: 0.1825, w: 0.88, h: 0.075 }, [{ label: `Without ${who}`, value: down ? 100 : 100 - v, tone: 'danger' }], { at: at + 0.1, max: 100, values: false }, T));
        out.push(...compareBars('ch1', { x: 0.5, y: 0.2575, w: 0.88, h: 0.075 }, [{ label: `With ${who}`, value: down ? 100 - v : 100, tone: 'ok' }], { at: at + 0.7, max: 100, values: false }, T));
        if (/\bup to\b|\bupto\b/.test(b.text.toLowerCase())) out.push(textL('ch-up', { x: 0.5, y: 0.307, w: 0.88, h: 0.026 }, 'Up to', 'pn-label', fadeIn(rel(tOf(pctK)) - 0.25)));
        out.push(textL('ch-pct', { x: 0.5, y: 0.386, w: 0.7, h: 0.11 }, `${down ? '−' : '+'}${v}%`, 'x-big-ok', pop(rel(tOf(pctK)), 0.3)));
        break;
      }
      case 'count': {
        const k = findWord(b, /^\d+$/), v = Number(norm(ws[k]!.w));
        const label = ws.slice(k + 1, Math.min(b.k1, k + 2) + 1).map((w) => bare(w.w)).filter((w) => !STOP.has(w.toLowerCase())).join(' ') || 'total';
        // Names the sentence credits after the number become its details: a ✓ row each, landing when said, with the brand chip.
        // A name after "like"/"than"/"as" is the comparison ("…like Claude do"), not one of them.
        const credited = distinct(hits.filter((h) => h.k > k && !/^(like|than|as|unlike)$/.test(norm(ws[h.k - 1]?.w ?? '')))).filter((n) => n !== brand).slice(0, 3);
        if (!credited.length) {
          out.push(...countUp('ct', P, { value: v, label, at: Math.max(at, rel(tOf(k)) - 0.5), dur: 0.5 }, T));
        } else {
          out.push(...countUp('ct', { x: 0.25, y: 0.27, w: 0.38, h: 0.27 }, { value: v, label, at: Math.max(at, rel(tOf(k)) - 0.5), dur: 0.5 }, T));
          const modal = findWord(b, /^(can|could|will|now)$/);
          const what = modal >= 0 ? ws.slice(modal + 1, b.k1 + 1).map((w) => norm(w.w)).filter((w) => !STOP.has(w) && !nameTok.has(w)).slice(0, 3).join(' ') : '';
          const firstAt = rel(hits.find((h) => h.name === credited[0])!.t);
          if (what) { try { out.push(textL('ct-h', { x: 0.69, y: 0.165, w: 0.5, h: 0.024 }, what.toUpperCase(), 'pn-label', fadeIn(Math.max(at, firstAt - 0.3)), 'left')); } catch { /* too long: no header */ } }
          const rows: KitBox = { x: 0.66, y: r3(0.2 + 0.0375 * credited.length), w: 0.56, h: r3(0.075 * credited.length) };
          const when = credited.map((n) => rel(hits.find((h) => h.name === n)!.t));
          out.push(...checklist('ct-ok', rows, credited.map((n, j) => ({ label: n, ok: true, at: when[j]! })), T));
          const cw = brand ? badgeW(`+ ${brand}`, 'ok', 0.042, 0.2, 0.26) : 0;
          if (brand) credited.forEach((_, j) => out.push(...uiBadge(`ct-b${j}`, { x: r3(0.935 - cw / 2), y: r3(rows.y - rows.h / 2 + 0.075 * (j + 0.5)), w: cw, h: 0.042 }, `+ ${brand}`, 'ok', T, seq([{ t: 0, o: 0 }], pop(when[j]! + 0.25)))));
        }
        title = [brand?.toLowerCase(), label].filter(Boolean).join(' · ');
        if (label.split(' ').length <= 2) badge = { text: `${v} ${label.split(' ').at(-1)!.toUpperCase()}`, tone: 'accent' };
        break;
      }
      case 'swap': {
        const x = nm[0]!, after = nm.slice(1).filter((n) => n !== brand);
        const notK = findWord(b, /^(not|no|don't|instead|without)$/);
        const useK = after.length ? hits.find((h) => h.name === after[0])!.k : b.k1;
        const afterText = `${after.join(' or ') || 'Anything'}${brand && nm.includes(brand) ? ` + ${brand}` : ''}`;
        out.push(...beforeAfter('sw', P, `${x} only`, afterText, { at, strikeAt: rel(tOf(notK >= 0 ? notK : b.k0)) + 0.3, afterAt: rel(tOf(useK)) }, T)
          .map((l) => (l.id === 'sw-before' ? { ...l, keys: [{ t: at, o: 0 }, { t: r3(at + 0.22), o: 1, e: 'out' }] } : l)));
        badge = { text: 'NOW', tone: 'ok' };
        break;
      }
      case 'cta': {
        const saveK = findWord(b, /^save$/), cK = findWord(b, /^comments?$/);
        // "comment AI" → the word; "tell me in the comments what else you can add" → the question asked, not "what".
        const after = cK >= 0 ? ws.slice(cK + 1, b.k1 + 1).map((w) => bare(w.w)) : [];
        const asked = /^(what|which|how|why|where|who)$/i.test(after[0] ?? '') ? after.slice(0, 5) : [];
        while (asked.length > 2 && STOP.has(asked.at(-1)!.toLowerCase())) asked.pop();
        const comment = asked.length >= 2 ? `${cap(asked.join(' ').toLowerCase())}?` : after[0] && !STOP.has(after[0].toLowerCase()) ? after[0] : (brand ?? 'Nice!');
        const adj = reveal ? ADJ_BADGES.filter(([re]) => re.test(reveal.text.toLowerCase())).map(([, l]) => l) : [];
        const tagline = adj.length ? adj.join(' · ') : 'Follow for more';
        const end = rel(b.t1);
        const saveAt = saveK >= 0 ? rel(tOf(saveK)) : end - 0.6;
        if (i.screens?.length) {
          const first = beats.find((x) => x.kind === 'product' && !x.search) ?? beats.find((x) => x.kind === 'product');
          out.push(...commentCta(i.screens[first?.screen ?? 0]!, comment, enter ? at : 0, cK >= 0 ? rel(tOf(cK)) : at + 0.3, Math.min(d, end + 1.2), enter));
          title = i.site?.domain ?? brand?.toLowerCase() ?? '';
          break;
        }
        const box: KitBox = { x: 0.5, y: 0.26, w: 0.88, h: 0.34 };
        out.push(...socialCta('cta', box, { brand: brand ?? 'Follow', tagline, comment, at, saveAt }, T));
        const bw = box.w * 0.44, sx = r3(box.x + bw / 2 + 0.01), sy = r3(box.y - box.h / 2 + box.h * 0.88);
        if (saveAt - 0.8 > at + 0.6) out.push(...uiCursor('cur', [0.86, 0.3], [sx + 0.11, sy + 0.018], saveAt - 0.8, saveAt - 0.05, T, { size: 0.045 }));
        break;
      }
      case 'product': {
        const sc = i.screens![b.screen ?? 0]!;
        title = i.site?.domain ?? brand?.toLowerCase() ?? '';
        // "…you can search on Google": the picture gives way to the search when the word is said.
        const sK = b.search ? findWord(b, SEARCH_RE) : -1, tS = sK >= 0 ? rel(tOf(sK)) : -1;
        const img = tS > at + 0.8 || sK < 0;
        if (img) {
          const t0 = enter ? at : 0;
          const cueK = (sc.cue ?? []).map((x) => findWord(b, new RegExp(`^${escRe(x.toLowerCase().split(' ')[0]!)}`))).filter((k) => k >= 0).sort((a, z) => a - z)[0];
          const sh = shot('pr-img', sc, PIC, t0, sK >= 0 ? tS - 0.2 : d, enter ? rise(t0, 0.4, 0.01) : fadeIn(0, 0.3), true, cueK !== undefined ? rel(tOf(cueK)) : undefined);
          if (sK >= 0 && !sh.video) sh.layer.keys = seq(sh.layer.keys as KitKey[], [{ t: r3(tS - 0.2), o: 1 }, { t: r3(tS + 0.05), o: 0 }]);
          out.push(sh.layer);
          // A cursor clicks what the speaker talks about ("ask questions" → the question box), when the cue word is said.
          // A screen recording has its own cursor, clicking on the cue word.
          if (sh.point) {
            const t1 = r3(Math.max(at + 0.9, sh.ready + 0.6, cueK !== undefined ? rel(tOf(cueK)) : at + 1.2));
            out.push(...uiCursor('pr-cur', [0.9, 0.44], sh.point, r3(t1 - 0.6), t1, T, { size: 0.045, ...(sK >= 0 && { out: r3(tS - 0.3) }) }));
            cueRel('ui-click', t1);
          }
        }
        if (sK >= 0) out.push(...searchPanel(b, rel, img ? tS : at, sc, d));
        break;
      }
      default: break;
    }
    // The picture the beat before ended on fades under this beat's own.
    const under: KitLayer[] = !enter && prev ? [{ ...prev, id: 'prev-img', keys: [{ t: 0, o: 1 }, { t: 0.32, o: 1 }, { t: 0.34, o: 0 }] }] : [];
    // The call to action without pictures of the product is its own card; everything else sits in an app window.
    return b.kind === 'cta' && !i.screens?.length ? [...head, ...out] : [...head, ...windowCard('win', CARD, title, Math.max(floor, at - 0.1), badge, !enter), ...under, ...out];
  };

  // A dark card that slides down with the picture and slides up with it at the window's end (the panels' windows
  // cover where grid lines would be). Below it the face sits in a rounded card: a dark frame over the bottom half
  // with a rounded hole, drawn as one path (the hole runs the other way round, so the nonzero fill leaves it open).
  const FACE = (() => {
    const W = 1080, H = 960, x0 = 44, x1 = W - 44, y0 = 42, y1 = H - 30, r = 40;
    const hole = `M ${x0 + r} ${y0} Q ${x0} ${y0} ${x0} ${y0 + r} L ${x0} ${y1 - r} Q ${x0} ${y1} ${x0 + r} ${y1} L ${x1 - r} ${y1} Q ${x1} ${y1} ${x1} ${y1 - r} L ${x1} ${y0 + r} Q ${x1} ${y0} ${x1 - r} ${y0} Z`;
    return { d: `M 0 0 L ${W} 0 L ${W} ${H} L 0 ${H} Z ${hole}`, view: { w: W, h: H } };
  })();
  const backdrop = (enter: boolean): KitLayer[] => [
    ...panelBackdrop('bd', undefined, T, enter ? [{ t: 0, o: 1, y: -shift }, { t: 0.3, y: 0, e: 'io' }] : [{ t: 0, o: 1 }]).filter((l) => l.id === 'bd').map((l) => ({ ...l, bleed: true })),
    { id: 'face', kind: 'path', ...FACE, x: 0.5, y: 0.75, w: 1, h: 0.5, fill: T.surface, stroke: 0, bleed: true, overlap: true,
      keys: enter ? [{ t: 0, o: 0 }, { t: 0.3, o: 1, e: 'io' }] : [{ t: 0, o: 1 }] },
  ];

  let n = 0;
  /** The picture a beat's panel ends on: its last product image still up at the end, where its scroll stopped. */
  const endPic = (layers: KitLayer[]): KitLayer | undefined => {
    const im = layers.filter((l) => l.kind === 'image' && /^(pr-img|sr-home|cta-img)$/.test(String(l.id)) && ((l.keys as KitKey[] | undefined)?.filter((k) => k.o !== undefined).at(-1)?.o ?? 1) > 0).at(-1);
    if (!im) return undefined;
    const c = im.crop as Crop | undefined, pn = im.pan as Pan | undefined;
    const { pan: _p, keys: _k, ...rest } = im;
    return { ...rest, ...(c && pn && { crop: { ...c, x: pn.x ?? c.x, y: pn.y ?? c.y } }) } as KitLayer;
  };
  for (const w of kept) {
    let prevPic: KitLayer | undefined;
    // Inside a window the captions stay put, so a panel changes on its beat's first word, not on a caption page that may start earlier.
    const starts = w.beats.map((k, j) => (j === 0 ? w.at : r3(Math.max(0, Math.floor((beats[k]!.t0 - 0.005) * fps) / fps))));
    w.beats.forEach((k, j) => {
      const b = beats[k]!, s0 = starts[j]!, s1 = j + 1 < starts.length ? starts[j + 1]! : Math.min(w.until, i.dur);
      const d = r3(s1 - s0);
      if (d < 0.3) return;
      const rel = (t: number) => r3(t - s0);
      s0Now = s0;
      if (j > 0) cue('swoosh', s0);
      let panel: KitLayer[] = [];
      try { panel = panelFor(b, rel, j === 0, d, prevPic); prevPic = endPic(panel); } catch (e) { notes.push(`  ${r3(s0)}s ${b.kind}: no panel (${(e as Error).message.slice(0, 120)})`); }
      let layers = [...backdrop(j === 0), ...panel];
      const last = j === w.beats.length - 1 && w.until <= i.dur;
      if (last) layers = exit(layers, d, shift, F);
      // Keys stay inside each layer's own span (they are relative to its start, and it may end early).
      layers = layers.map((l) => {
        const span = (typeof l.end === 'number' ? Math.min(l.end, d) : d) - (typeof l.start === 'number' ? l.start : 0);
        return { ...l, render: 'canvas', ...(l.keys ? { keys: clampKeys(l.keys as KitKey[], span - F) } : {}) };
      });
      ops.push({ op: 'scene', id: `${VISUALS_SCENE_PREFIX}${++n}-${b.kind}`, spec: { v: 1, at: r3(s0), duration: d, ratio: '9:16', styles: styles(layers), layers } });
      notes.push(`  ${r3(s0)}s split, ${b.kind}${b.chapter ? ` (chapter ${b.chapter.n || ''} ${b.chapter.label})` : ''}: ${b.why} — "${b.text.slice(0, 60)}"`);
    });
  }

  // Full-face extras: the hook's title and the reveal's card, above the head.
  const hook = beats[0];
  if (hook && hook.kind === 'hook') {
    const t = hook.text.split(' ').map(bare);
    const k = t.findIndex((x) => x.toLowerCase() in NUM_WORDS || /^\d+$/.test(x));
    if (k >= 0) {
      const phrase: string[] = [];
      for (let j = k; j < t.length && phrase.length < 4; j++) { phrase.push(t[j]!); if (j > k && !/^(big|major|main|huge|biggest|simple|easy|common|key|real|other)$/i.test(t[j]!)) break; }
      const title = `${cap(phrase.join(' ').toLowerCase())}.`;
      // On screen from the number to just after the line, and gone before a split window starts.
      const at = snap(ws[hook.k0 + k]!.s), end = Math.min(i.dur, hook.t1 + 0.6, kept[0]?.at ?? Infinity);
      const d = r3(end - at);
      let titleL: KitLayer | undefined;
      try { titleL = panelText(T, 'ht', { x: 0.5, y: 0.1, w: 0.86, h: 0.075 }, title, 'x-serif', { keys: rise(0.05, 0.4, 0.02), extra: EXTRA }); } catch { notes.push(`  hook title "${title}" does not fit one line: left out`); }
      if (titleL && d >= 0.8) {
        const plate: KitLayer = { id: 'ht-plate', kind: 'rrect', x: 0.5, y: 0.1, w: 0.92, h: 0.095, radius: 28, fill: `${T.surface}D9`, overlap: true, keys: fadeIn(0, 0.2) };
        const layers = [plate, titleL].map((l) => ({ ...l, render: 'canvas', keys: [...clampKeys(l.keys as KitKey[], d - 0.35), { t: r3(d - 0.3), o: 1 }, { t: r3(d - F), o: 0 }] }));
        ops.push({ op: 'scene', id: `${VISUALS_SCENE_PREFIX}hook-title`, spec: { v: 1, at, duration: d, ratio: '9:16', styles: styles(layers), layers } });
        notes.push(`  ${at}s full face, hook: title "${title}" (the number the opening line promises)`);
      }
    } else notes.push(`  0s full face, hook: no number in the opening line, no title`);
  }
  // The tool the opening line names, as an app card at the top: what is being done in it, then its name when it is
  // said, a progress line running. It leaves before the hook's title takes the same place.
  if (hook && hook.kind === 'hook') {
    const hookHits = nameHits(ws, hook.k0, hook.k1, names).filter((h) => h.name !== brand);
    const tool = hookHits[0], tools = distinct(hookHits);
    if (tools.length >= 2) ops.push(...hookStack(hook, hookHits.filter((h, j) => hookHits.findIndex((x) => x.name === h.name) === j)));
    else if (tool) {
      let a = -1;
      for (let k = hook.k0; k < tool.k; k++) { const x = norm(ws[k]!.w); if (/ing$/.test(x) && x.length > 4 && !STOP.has(x) && !/^(using|thing|nothing|something|everything)$/.test(x)) { a = k; break; } }
      const act = a >= 0 ? ws.slice(a, tool.k).map((w) => bare(w.w)) : [];
      while (act.length && /^(using|with|in|on|via|through|by|inside)$/i.test(act.at(-1)!)) act.pop();
      const numK = ws.slice(hook.k0, hook.k1 + 1).findIndex((w) => norm(w.w) in NUM_WORDS || /^\d+$/.test(norm(w.w)));
      const titleAt = numK >= 0 ? snap(ws[hook.k0 + numK]!.s) : r3(hook.t1 + 0.3);
      const at = snap(a >= 0 ? ws[a]!.s : tool.t), d = r3(Math.min(titleAt, kept[0]?.at ?? Infinity, i.dur) - at - F);
      if (d >= 1.2) {
        const tName = r3(Math.max(0.15, tool.t - at));
        const out: KitLayer[] = [
          { id: 'hc', kind: 'rrect', x: 0.5, y: 0.085, w: 0.92, h: 0.105, radius: 28, fill: '#171E2BEB', strokeColor: '#2A3344', strokeWidth: 3, overlap: true, keys: rise(0, 0.3, 0.015) },
          { id: 'hc-ic', kind: 'rrect', x: 0.115, y: 0.085, w: 0.1, h: 0.056, radius: 18, fill: T.accent, overlap: true, keys: rise(0, 0.3, 0.015) },
          textL('hc-g', { x: 0.115, y: 0.085, w: 0.08, h: 0.03 }, '>_', 'x-icon', rise(0, 0.3, 0.015)),
          { id: 'hc-tr', kind: 'rect', x: 0.5, y: 0.13, w: 0.86, h: 0.004, fill: T.line, overlap: true, keys: fadeIn(0.2) },
          { id: 'hc-bar', kind: 'rect', x: 0.5, y: 0.13, w: 0.86, h: 0.004, fill: T.accent, overlap: true, keys: [{ t: 0, o: 1 }], reveal: { from: 'left', at: 0.2, d: r3(Math.max(0.5, d - 0.4)), e: 'linear' } },
        ];
        if (act.length) { try { out.push(textL('hc-l', { x: 0.575, y: 0.063, w: 0.73, h: 0.022 }, act.join(' ').toUpperCase(), 'pn-label', fadeIn(0.1), 'left')); } catch { /* too long for one line: no label */ } }
        try { out.push(textL('hc-t', { x: 0.575, y: 0.098, w: 0.73, h: 0.045 }, tool.name, 'kit-title', seq([{ t: 0, o: 0 }], pop(tName)), 'left')); } catch { /* left out */ }
        const layers = out.map((l) => ({ ...l, render: 'canvas', ...(l.keys ? { keys: [...clampKeys(l.keys as KitKey[], d - 0.3), { t: r3(d - 0.25), o: 1 }, { t: r3(d - F), o: 0 }] } : {}) }));
        ops.push({ op: 'scene', id: `${VISUALS_SCENE_PREFIX}hook-card`, spec: { v: 1, at, duration: d, ratio: '9:16', styles: styles(layers), layers } });
        notes.push(`  ${at}s full face, hook: ${tool.name} app card${act.length ? ` ("${act.join(' ')}")` : ''} — the tool the opening line names`);
      }
    }
  }
  if (reveal && brand && !kept.some((w) => w.beats.includes(beats.indexOf(reveal)))) {
    const at = snap(reveal.t0), end = (() => { const nx = beats[beats.indexOf(reveal) + 1]; return nx ? snap(nx.t0) : i.dur; })(), d = r3(end - at);
    const bK = nameHits(ws, reveal.k0, reveal.k1, names).find((h) => h.name === brand);
    const tB = r3((bK ? bK.t : reveal.t0) - at);
    const adj = ADJ_BADGES.filter(([re]) => re.test(reveal.text.toLowerCase()));
    const adjAt = (re: RegExp) => { for (let k = reveal.k0; k <= reveal.k1; k++) if (re.test(norm(ws[k]!.w) + (ws[k + 1] ? ` ${norm(ws[k + 1]!.w)}` : ''))) return r3(ws[k]!.s - at); return tB + 0.5; };
    const bw = Math.max(0.26, ...adj.slice(0, 3).map(([, label, tone]) => badgeW(label, tone, 0.042, 0.26, 0.3)));
    const layers: KitLayer[] = [
      { id: 'rv-card', kind: 'rrect', x: 0.5, y: 0.12, w: 0.84, h: 0.17, radius: T.radius ?? 22, fill: T.surface, strokeColor: T.line, strokeWidth: 2, overlap: true, keys: pop(tB) },
      panelText(T, 'rv-name', { x: 0.5, y: 0.093, w: 0.8, h: 0.1 }, brand, 'pn-big', { keys: pop(r3(tB + 0.06)) }),
      ...adj.slice(0, 3).flatMap(([re, label, tone], k) => uiBadge(`rv-b${k}`, { x: r3(0.5 + (k - (Math.min(adj.length, 3) - 1) / 2) * (bw + 0.03)), y: 0.168, w: bw, h: 0.042 }, label, tone, T, pop(Math.max(tB + 0.3, adjAt(re))))),
    ].map((l) => ({ ...l, render: 'canvas', overlap: true, ...(l.keys ? { keys: clampKeys(l.keys as KitKey[], d - F) } : {}) }));
    if (d >= 1) {
      cue('ding', at + tB);
      ops.push({ op: 'scene', id: `${VISUALS_SCENE_PREFIX}reveal`, spec: { v: 1, at, duration: d, ratio: '9:16', styles: styles(layers), layers } });
      notes.push(`  ${at}s full face, reveal: ${brand} card${adj.length ? ` with ${adj.map((a) => a[1]).join(', ')}` : ''} — ${reveal.why}`);
    }
  }
  for (const b of beats) if (!SPLIT_KINDS.includes(b.kind) && b.kind !== 'hook' && b.kind !== 'reveal') notes.push(`  ${r3(b.t0)}s full face, ${b.kind}: ${b.why} — "${b.text.slice(0, 50)}"`);

  // ---------------------------------------------------------------- layout, captions, sound
  ops.unshift({ op: 'layout', kind: 'full', at: 0, until: r3(i.dur + 1) }, ...kept.map((w) => ({ op: 'layout', kind: 'split', at: w.at, until: w.until, shift: w.shift, ...(w.zoom && { zoom: w.zoom }), ease: 0.3 })));
  ops.push(captionOp(ws, names, kept, pages, T, i, brand));
  for (const w of kept) cue('whoosh', w.at);
  for (const b of beats) {
    if (!kept.some((w) => w.beats.includes(beats.indexOf(b)))) continue;
    const k = b.kind === 'change' ? findWord(b, /\d/) : b.kind === 'count' ? findWord(b, /^\d+$/) : -1;
    if (k >= 0) cue('ding', r3(tOf(k) + 0.05));
    if (b.kind === 'cta') { const s = findWord(b, /^save$/); if (s >= 0) cue('click', r3(tOf(s))); }
  }
  ops.push(...endExtras());
  // One sound per moment: sorted, and one that follows another within CUE_GAP is dropped.
  const total = i.dur + (i.end?.d ?? 0);
  let lastCue = -Infinity;
  for (const c of [...cues].sort((a, b) => a.at - b.at)) {
    if (c.at > total - 0.1 || c.at - lastCue < CUE_GAP) continue;
    ops.push({ op: 'sfx', kind: c.kind, at: c.at, vol: CUE_VOL[c.kind] ?? -18, tag: VISUALS_TAG });
    lastCue = c.at;
  }
  notes.unshift(`visuals: ${beats.length} beats, ${kept.length} split windows (${r3(kept.reduce((s, w) => s + Math.min(w.until, i.dur) - w.at, 0))}s of ${r3(i.dur)}s), names ${names.join(', ') || 'none'}${brand ? `, brand ${brand}` : ''}`);
  // Text was fitted at the kit's sizes; the scene shows some styles larger (typeScale). Fit each such text again at the
  // size it is shown, stepping down to the kit's 85%/70% variant where it would clip (wider faces on other machines).
  for (const o of ops) {
    if (o.op !== 'scene') continue;
    const spec = o.spec as { layers: KitLayer[]; styles: unknown };
    spec.layers = spec.layers.map((l) => {
      const st = typeof l.style === 'string' ? l.style : undefined, k = st ? scaleOf(st) : 1;
      if (l.kind !== 'text' || !st || k === 1 || typeof l.text !== 'string' || typeof l.w !== 'number' || typeof l.h !== 'number') return l;
      try {
        const r = panelText(T, String(l.id), { x: l.x as number, y: l.y as number, w: l.w / k, h: l.h / k }, l.text, st.replace(/-(85|70)$/, ''), { extra: EXTRA });
        return r.style === st ? l : { ...l, style: r.style };
      } catch { return l; }
    });
    spec.styles = styles(spec.layers);
  }
  return { beats, windows: kept, ops, notes, names, ...(brand && { brand }) };

  // -------------------------------------------------------------- local panel helpers
  /** The closing card (after the last word) and the progress line. */
  function endExtras(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    const total = r3(i.dur + (i.end?.d ?? 0));
    if (i.end && i.end.d >= 1) {
      const d = r3(i.end.d), at = r3(i.dur);
      const name = brand ?? i.site?.domain ?? '';
      const L: KitLayer[] = [{ id: 'end-bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, fill: '#0B0F17', bleed: true, overlap: true, keys: fadeIn(0, 0.25) }];
      const lw = 0.3, lh = i.logo?.aspect ? r3(Math.min(0.2, (lw * 1080) / (i.logo.aspect * 1920))) : 0.17;
      if (i.logo) L.push({ id: 'end-logo', kind: 'image', asset: i.logo.asset, x: 0.5, y: 0.33, w: lw, h: lh, fit: 'contain', radius: 0, overlap: true, keys: pop(0.15, 0.35) });
      else if (name) {
        L.push({ id: 'end-mark', kind: 'rrect', x: 0.5, y: 0.33, w: 0.24, h: r3((0.24 * 9) / 16), radius: 36, fill: T.accent, overlap: true, keys: pop(0.15, 0.35) });
        const ini = name.split(/\s+/).map((x) => x.charAt(0).toUpperCase()).join('').slice(0, 2);
        try { L.push(textL('end-ini', { x: 0.5, y: 0.33, w: 0.18, h: 0.07 }, ini, 'x-q', pop(0.15, 0.35))); } catch { /* left out */ }
      }
      if (name) { try { L.push(textL('end-name', { x: 0.5, y: 0.47, w: 0.86, h: 0.07 }, name, 'kit-title', rise(0.3, 0.4, 0.02))); } catch { /* left out */ } }
      if (i.site?.domain) {
        const pill: KitBox = { x: 0.5, y: 0.55, w: 0.62, h: 0.05 };
        L.push({ id: 'end-pill', kind: 'rrect', ...pill, radius: 50, fill: `${T.accent}33`, strokeColor: T.accent, strokeWidth: 3, overlap: true, keys: rise(0.45, 0.4, 0.02) });
        try { L.push(textL('end-dom', { ...pill, w: 0.56, h: 0.028 }, i.site.domain, 'x-title', rise(0.45, 0.4, 0.02))); } catch { /* left out */ }
      }
      const btn: KitBox = { x: 0.5, y: 0.66, w: 0.4, h: 0.055 };
      const tClick = r3(Math.min(d - 0.45, 1.25));
      try { L.push(textL('end-line', { x: 0.5, y: 0.61, w: 0.86, h: 0.026 }, i.end.follow ?? 'Follow for more', 'pn-label', fadeIn(0.6))); } catch { /* left out */ }
      L.push(...uiButton('end-follow', btn, 'Follow', T, { keys: seq(fadeIn(0.6), [{ t: tClick, o: 1 }, { t: r3(tClick + 0.1), o: 0 }]) }));
      L.push(...uiButton('end-following', btn, 'Following', T, { fill: T.ok, keys: seq([{ t: 0, o: 0 }], pop(tClick, 0.28)) }));
      if (tClick - 0.6 > 0.7) L.push(...uiCursor('end-cur', [0.85, 0.8], [r3(btn.x + 0.06), r3(btn.y + 0.012)], r3(tClick - 0.55), tClick, T, { size: 0.045 }));
      const layers = L.map((l) => ({ ...l, render: 'canvas', ...(l.keys ? { keys: clampKeys(l.keys as KitKey[], d - F) } : {}) }));
      out.push({ op: 'scene', id: `${VISUALS_SCENE_PREFIX}end`, spec: { v: 1, at, duration: d, ratio: '9:16', z: 96, styles: styles(layers), layers } });
      cue('chime', at + 0.1); cue('ui-click', at + tClick);
      notes.push(`  ${at}s end card ${d}s: ${name || 'the brand'}${i.site?.domain ? `, ${i.site.domain}` : ''}, a follow button clicked`);
    }
    if (i.progress) {
      const layers: KitLayer[] = [
        { id: 'pg-track', kind: 'rect', x: 0.5, y: 0.004, w: 1, h: 0.006, fill: '#FFFFFF40', bleed: true, overlap: true, render: 'canvas', keys: [{ t: 0, o: 1 }] },
        { id: 'pg-bar', kind: 'rect', x: 0.5, y: 0.004, w: 1, h: 0.006, fill: T.accent, bleed: true, overlap: true, keys: [{ t: 0, o: 1, x: -1 }, { t: r3(total - F), x: 0, e: 'linear' }] },
      ];
      out.push({ op: 'scene', id: `${VISUALS_SCENE_PREFIX}progress`, spec: { v: 1, at: 0, duration: total, ratio: '9:16', z: 97, styles: [], layers } });
      notes.push(`  progress line over ${total}s`);
    }
    return out;
  }
  // Faces differ by machine (a Mac's heavy and mono faces are wider than Windows'): a planner style that does not fit
  // steps down to 85% and then 70% of its size, like the kit's, before the text is given up.
  function textL(id: string, box: KitBox, t: string, style: string, keys: KitKey[], align: 'left' | 'center' = 'center'): KitLayer {
    try {
      return panelText(T, id, box, t, style, { keys, align, extra: EXTRA });
    } catch (e) {
      const base = EXTRA.find((s) => s.id === style);
      if (!base) throw e;
      for (const p of [85, 70]) {
        const id2 = `${style}-${p}`;
        if (!EXTRA.some((s) => s.id === id2)) EXTRA.push({ ...base, id: id2, size: Math.round(((base.size as number) * p) / 100) });
        try { return panelText(T, id, box, t, id2, { keys, align, extra: EXTRA }); } catch { /* smaller still */ }
      }
      throw e;
    }
  }
  /** The narrowest badge width (from `min`, up to `max`) whose text fits in this machine's face. */
  function badgeW(text: string, tone: KitTone, h: number, min: number, max = 0.4): number {
    for (let w = min; w <= max + 1e-9; w = r3(w + 0.01)) {
      try { const k = scaleOf(`kit-${tone}`); panelText(T, 'probe', { x: 0.5, y: 0.5, w: (w * 0.9) / k, h: (h * 0.7) / k }, text, `kit-${tone}`); return r3(w); } catch { /* wider */ }
    }
    return max;
  }
  /** The opening names several tools ("OpenAI has a new model… Google has a new tool…"): an alert card for each,
   *  landing when it is said, with what is new; on the question after it ("But who tracks them?") a "?" lands over them. */
  function hookStack(hook: Beat, hits: NameHit[]): Record<string, unknown>[] {
    const list = hits.slice(0, 4);
    const at = snap(list[0]!.t), next = beats[1];
    const asks = next && next.kind === 'plain' && /\?$/.test(next.text.trim()) ? next : undefined;
    const end = Math.min(i.dur, kept[0]?.at ?? Infinity, (asks ? asks.t1 : hook.t1) + 0.5);
    const d = r3(end - at - F);
    if (d < 1.2) return [];
    // Below the top 12% (the app's own bar sits there), large enough to read, clear of the head.
    const rowH = 0.07, step = 0.08, top = 0.15;
    const NEWS = /^(project|repo|release|update|paper|launch|feature|model|tool)s?$/;
    const layers: KitLayer[] = [];
    list.forEach((h, j) => {
      const y = r3(top + step * j), t = r3(Math.max(0.05, h.t - at - 0.05));
      // What is new: "has a new model" → NEW MODEL; else the noun near the name ("some project comes up on GitHub") → PROJECT.
      const seg = ws.slice(h.k + 1, list[j + 1]?.k ?? hook.k1 + 1).map((w) => norm(w.w));
      const nw = seg.indexOf('new');
      const near = ws.slice(Math.max(list[j - 1] ? list[j - 1]!.k + 1 : hook.k0, h.k - 6), h.k).map((w) => norm(w.w));
      const what = nw >= 0 && seg[nw + 1] ? `new ${seg[nw + 1]}` : (seg.find((w) => NEWS.test(w)) ?? near.find((w) => NEWS.test(w)) ?? '');
      const k = rise(t, 0.3, 0.02);
      cue('pop', at + t);
      // The tool's icon in its own colour: OpenAI green, Anthropic clay, Google blue.
      const [fill, ink] = nameColor(h.name, T.accent);
      layers.push({ id: `hs${j}`, kind: 'rrect', x: 0.5, y, w: 0.92, h: rowH, radius: 26, fill: '#171E2BEB', strokeColor: '#2A3344', strokeWidth: 3, overlap: true, keys: k });
      layers.push({ id: `hs${j}-ic`, kind: 'rrect', x: 0.11, y, w: 0.09, h: 0.05, radius: 14, fill, overlap: true, keys: k });
      try { layers.push(textL(`hs${j}-g`, { x: 0.11, y, w: 0.07, h: 0.03 }, h.name.charAt(0).toUpperCase(), ink !== '#FFFFFF' ? 'x-icon-dark' : 'x-icon', k)); } catch { /* no glyph */ }
      try { layers.push(textL(`hs${j}-n`, { x: 0.41, y, w: 0.44, h: 0.042 }, h.name, 'kit-title', k, 'left')); } catch { /* too long: a card without its name */ }
      if (what) { try { layers.push(textL(`hs${j}-w`, { x: 0.8, y, w: 0.24, h: 0.026 }, what.toUpperCase(), 'pn-label', rise(r3(t + 0.15), 0.3, 0.02))); } catch { /* left out */ } }
    });
    if (asks) {
      const tq = r3(asks.t0 - at), qy = r3(top + (step * (list.length - 1)) / 2);
      // A question mark lands over the cards. They stay as they are: faded, their labels would sink into the face behind them.
      const q = seq([{ t: 0, o: 0 }], pop(r3(tq + 0.15), 0.3));
      cue('impact', at + tq + 0.15);
      layers.push({ id: 'hs-q-bg', kind: 'ellipse', x: 0.5, y: qy, w: 0.2, h: r3((0.2 * 9) / 16), fill: T.danger, overlap: true, keys: q });
      try { layers.push(textL('hs-q', { x: 0.5, y: qy, w: 0.14, h: 0.08 }, '?', 'x-q', q)); } catch { /* left out */ }
    }
    const out = layers.map((l) => {
      const ks = l.keys as KitKey[];
      // They leave together, quickly and upwards, as the split comes in: a slow fade washes them out over the face.
      return { ...l, render: 'canvas', keys: [...clampKeys(ks, d - 0.2), { t: r3(d - 0.18), o: r3(valueAt(ks, 'o', d - 0.2) ?? 1), y: 0 }, { t: r3(d - F), o: 0, y: -0.04, e: 'in' }] };
    });
    notes.push(`  ${at}s full face, hook: ${list.length} alert cards (${list.map((h) => h.name).join(', ')}), each when it is said${asks ? `; a "?" lands over them on "${asks.text}"` : ''}`);
    return [{ op: 'scene', id: `${VISUALS_SCENE_PREFIX}hook-stack`, spec: { v: 1, at, duration: d, ratio: '9:16', styles: styles(out), layers: out } }];
  }
  /** A search for the product: its name typed into a search bar as it is said, then its result with a picture of it, clicked. */
  function searchPanel(b: Beat, rel: (t: number) => number, t0: number, sc: VScreen, d = Infinity): KitLayer[] {
    const site = i.site!, q = brand ?? site.domain;
    const hit = brand ? nameHits(ws, b.k0, b.k1, [brand]).find((x) => rel(x.t) >= t0 - 0.05) : undefined;
    const tQ = r3(Math.max(t0 + 0.4, hit ? rel(hit.t) - 0.1 : t0 + 0.6)), typeD = r3(Math.min(0.8, 0.05 * q.length)), tR = r3(tQ + typeD + 0.35);
    const bar: KitBox = { x: 0.5, y: 0.175, w: 0.86, h: 0.064 }, card: KitBox = { x: 0.5, y: 0.33, w: 0.86, h: 0.2 };
    const out: KitLayer[] = [
      { id: 'sr-bar', kind: 'rrect', ...bar, radius: 60, fill: '#0F1520', strokeColor: '#3A4458', strokeWidth: 3, overlap: true, keys: rise(t0, 0.3, 0.01) },
      { id: 'sr-ic', kind: 'icon', name: 'search', fill: T.muted, x: r3(bar.x - bar.w / 2 + 0.055), y: bar.y, w: 0.04, h: r3(0.04 * 9 / 16), overlap: true, keys: rise(t0, 0.3, 0.01) },
      { ...textL('sr-q', { x: r3(bar.x + 0.04), y: bar.y, w: r3(bar.w - 0.18), h: 0.03 }, q, 'kit-body', fadeIn(tQ, 0.04), 'left'), reveal: { from: 'left', at: tQ, d: typeD, e: 'linear' } },
      { id: 'sr-card', kind: 'rrect', ...card, radius: 26, fill: T.surface, strokeColor: T.line, strokeWidth: 2, overlap: true, keys: rise(tR, 0.35, 0.015) },
    ];
    // The result's thumbnail is a still: a picture of the product (a recording's own frames move).
    const th = sc.video ? i.screens?.find((x) => !x.video) : sc;
    if (th) out.push({ id: 'sr-th', kind: 'image', asset: th.asset, x: r3(card.x + card.w / 2 - 0.15), y: card.y, w: 0.26, h: 0.16, fit: 'cover', radius: 16, ...(th.crop && { crop: th.crop }), glance: true, overlap: true, keys: rise(r3(tR + 0.1), 0.35, 0.015) });
    const col = (y: number, hh: number): KitBox => ({ x: r3(card.x - card.w / 2 + 0.03 + 0.25), y, w: 0.5, h: hh });
    const [head, sub] = (site.title ?? q).split(/\s+[–—|-]\s+/);
    for (const [id, box, t, st] of [['sr-dom', col(0.27, 0.024), site.domain, 'x-title'], ['sr-t', col(0.32, 0.04), head ?? q, 'kit-body'], ['sr-s', col(0.375, 0.03), sub ?? '', 'kit-small']] as const) {
      if (!t) continue;
      try { out.push(textL(id, box, t, st, rise(r3(tR + 0.05), 0.35, 0.015), 'left')); } catch { /* too long for the column: left out */ }
    }
    out.push(...uiCursor('sr-cur', [0.9, 0.45], [0.3, 0.325], r3(tR + 0.45), r3(tR + 1.05), T, { size: 0.045 }));
    cueRel('tick', tQ); cueRel('pop', tR); cueRel('ui-click', r3(tR + 1.05));
    // The click opens the site: its page comes up in the window (a search that never lands reads as unfinished).
    const tO = r3(tR + 1.2);
    if (d - tO >= 0.8) {
      // The search under it is gone once the page is up (hidden text is still text to the checks).
      const gone = r3(tO + 0.4);
      return [...out.map((l) => ({ ...l, end: gone })), shot('sr-home', sc, PIC, tO, d, rise(tO, 0.35, 0.01), false).layer];
    }
    return out;
  }
  /** The call to action under the product: its page on top, the question asked typed as a comment when "comments" is
   *  said, then posted (the cursor clicks Post, which turns to Posted). Up from the first frame: no empty card. */
  function commentCta(sc: VScreen, comment: string, t0: number, tSaid: number, d: number, enter: boolean): KitLayer[] {
    const tC = r3(Math.max(tSaid, t0 + (enter ? 0.4 : 0.15)));
    const pic: KitBox = { x: 0.5, y: 0.2, w: PIC.w, h: 0.13 };
    const field: KitBox = { x: 0.5, y: 0.315, w: 0.87, h: 0.064 }, fl = field.x - field.w / 2;
    const typeD = r3(Math.min(1.2, 0.035 * comment.length)), tP = r3(Math.min(d - 0.7, Math.max(tC + typeD + 0.7, tC + 1.2)));
    const k0 = enter ? rise(t0, 0.35, 0.01) : [{ t: 0, o: 1 }];
    const out: KitLayer[] = [
      { ...shot('cta-img', sc, pic, t0, d, enter ? rise(t0, 0.4, 0.01) : fadeIn(0, 0.3), false).layer, radius: 16 },
      { id: 'cta-field', kind: 'rrect', ...field, radius: 40, fill: '#0F1520', strokeColor: '#3A4458', strokeWidth: 3, overlap: true, keys: k0 },
      { id: 'cta-av', kind: 'ellipse', x: r3(fl + 0.05), y: field.y, w: 0.05, h: r3((0.05 * 9) / 16), fill: T.accent, overlap: true, keys: k0 },
    ];
    if (tC >= 0.5) try { out.push(textL('cta-ph', { x: r3(fl + 0.09 + 0.3), y: field.y, w: 0.6, h: 0.026 }, 'Add a comment…', 'pn-label', seq(k0, [{ t: r3(tC - 0.05), o: 1 }, { t: r3(tC + 0.05), o: 0 }]), 'left')); } catch { /* left out */ }
    try { out.push({ ...textL('cta-c', { x: r3(fl + 0.09 + 0.36), y: field.y, w: 0.72, h: 0.032 }, comment, 'kit-body', fadeIn(tC, 0.04), 'left'), reveal: { from: 'left', at: tC, d: typeD, e: 'linear' } }); } catch { /* too long for the field: left out */ }
    const btn: KitBox = { x: 0.76, y: 0.398, w: 0.26, h: 0.05 };
    try { out.push(textL('cta-dom', { x: 0.33, y: btn.y, w: 0.5, h: 0.026 }, i.site?.domain ?? brand ?? '', 'x-title', k0, 'left')); } catch { /* left out */ }
    out.push(...uiButton('cta-post', btn, 'Post', T, { keys: seq(k0, [{ t: tP, o: 1 }, { t: r3(tP + 0.12), o: 0 }]) }));
    out.push(...uiButton('cta-posted', btn, 'Posted', T, { fill: T.ok, keys: seq([{ t: 0, o: 0 }], pop(tP, 0.28)) }));
    if (tP - 0.7 > tC) { out.push(...uiCursor('cta-cur', [0.9, 0.3], [r3(btn.x + 0.03), r3(btn.y + 0.012)], r3(tP - 0.6), r3(tP - 0.02), T, { size: 0.045 })); cueRel('ui-click', r3(tP - 0.02)); }
    cueRel('tick', tC); cueRel('ding', tP);
    return out;
  }
  /** An app window as in a screen recording: three dots, a mono title, a status badge on the right. */
  function windowCard(id: string, box: KitBox, title: string, at: number, badge?: { text: string; tone: KitTone }, still = false): KitLayer[] {
    const top = box.y - box.h / 2, left = box.x - box.w / 2, right = box.x + box.w / 2, bar = 0.05, cy = r3(top + bar / 2);
    // Already up (a later beat in the same window): it stays, no fade.
    const keys = still ? [{ t: 0, o: 1 }] : fadeIn(Math.max(0, at), 0.25);
    const bw = badge ? badgeW(badge.text, badge.tone, 0.04, r3(Math.min(0.34, 0.06 + 0.024 * badge.text.length)), 0.42) : 0;
    const tw = r3(box.w - 0.16 - bw - 0.04);
    const out: KitLayer[] = [
      { id, kind: 'rrect', ...box, radius: 30, fill: '#171E2B', strokeColor: '#2A3344', strokeWidth: 3, overlap: true, keys },
      { id: `${id}-sep`, kind: 'rect', x: box.x, y: r3(top + bar), w: r3(box.w - 0.004), h: 0.0012, fill: '#2A3344', overlap: true, keys },
      ...[0, 1, 2].map((k): KitLayer => ({ id: `${id}-dot${k}`, kind: 'ellipse', x: r3(left + 0.04 + k * 0.026), y: cy, w: 0.016, h: 0.009, fill: [T.danger, '#F5B73A', T.ok][k]!, overlap: true, keys })),
    ];
    if (title) {
      try { out.push(textL(`${id}-t`, { x: r3(left + 0.13 + tw / 2), y: cy, w: tw, h: r3(bar * 0.62) }, title.toLowerCase(), 'x-title', keys, 'left')); } catch { /* a title too long for the bar is left out */ }
    }
    if (badge) { out.push(...uiBadge(`${id}-b`, { x: r3(right - 0.03 - bw / 2), y: cy, w: bw, h: 0.04 }, badge.text, badge.tone, T, seq([{ t: 0, o: 0 }], pop(Math.max(0, at) + 0.25)))); cueRel('pop', Math.max(0, at) + 0.25); }
    return out;
  }
  /** A level filling into red with the speaker's word for it ("Too much"), no figure. */
  function level(id: string, box: KitBox, o: { label: string; word: string; at: number; land: number }): KitLayer[] {
    const top = box.y - box.h / 2, barW = box.w * 0.9, nSeg = 10, gap = 0.006, segW = (barW - gap * (nSeg - 1)) / nSeg, barY = top + box.h * 0.82, barH = Math.min(0.04, box.h * 0.14);
    const fill = Math.max(0.6, o.land - o.at);
    const out: KitLayer[] = [
      textL(`${id}-label`, { x: box.x, y: top + box.h * 0.1, w: barW, h: box.h * 0.14 }, o.label, 'pn-label', fadeIn(o.at), 'left'),
      textL(`${id}-word`, { x: box.x, y: top + box.h * 0.45, w: barW, h: box.h * 0.36 }, o.word, 'x-big-danger', seq([{ t: 0, o: 0 }], pop(o.land, 0.3))),
      { id: `${id}-track`, kind: 'rrect', x: box.x, y: r3(barY), w: r3(barW + 0.01), h: r3(barH + 0.008), radius: 14, fill: T.line, overlap: true, keys: fadeIn(o.at) },
    ];
    for (let k = 0; k < 9; k++) out.push({ id: `${id}-seg${k}`, kind: 'rrect', x: r3(box.x - barW / 2 + segW / 2 + k * (segW + gap)), y: r3(barY), w: r3(segW), h: r3(barH), radius: 8, fill: k >= 6 ? T.danger : T.accent, overlap: true, keys: fadeIn(r3(o.at + 0.2 + fill * (k / 8)), 0.15) });
    return out;
  }
  /** Name cards stacked, each popping in when the name is said. */
  function nameRows(id: string, items: { label: string; at: number }[]): KitLayer[] {
    const rowH = Math.min(0.08, 0.28 / items.length), top = 0.27 - (rowH * items.length) / 2;
    return items.flatMap((it, k) => {
      const y = r3(top + rowH * (k + 0.5));
      return [
        { id: `${id}-card${k}`, kind: 'rrect', x: 0.5, y, w: 0.8, h: r3(rowH * 0.8), radius: 24, fill: T.surface, strokeColor: T.accent, strokeWidth: 3, overlap: true, keys: rise(it.at, 0.3, 0.015) },
        textL(`${id}-t${k}`, { x: 0.5, y, w: 0.72, h: r3(rowH * 0.5) }, it.label, 'kit-title', rise(it.at, 0.3, 0.015)),
      ];
    });
  }
}

/** Phone-size type: the kit's small sizes (26-38 px of 1920) are too small on a phone. */
const TYPE: Record<string, number> = { 'pn-label': 32, 'kit-small': 36, 'kit-mono': 38, 'kit-body': 46, 'kit-accent': 38, 'kit-ok': 38, 'kit-danger': 38, 'kit-title': 60, 'kit-button': 40 };
const KIT_SIZE: Record<string, number> = { 'pn-label': 26, 'kit-small': 28, 'kit-mono': 30, 'kit-body': 38, 'kit-accent': 30, 'kit-ok': 30, 'kit-danger': 30, 'kit-title': 54, 'kit-button': 36 };
/** How much larger the scene shows a kit style than the kit measured it (1 for styles it does not scale). */
function scaleOf(style: string): number {
  const base = style.replace(/-(85|70)$/, ''), want = TYPE[base], was = KIT_SIZE[base];
  return want && was ? want / was : 1;
}
function typeScale(styles: Record<string, unknown>[]): Record<string, unknown>[] {
  return styles.map((st) => {
    const base = String(st.id).replace(/-(85|70)$/, '');
    const want = TYPE[base], was = KIT_SIZE[base];
    return want && was ? { ...st, size: Math.round((st.size as number) * want / was) } : st;
  });
}

const PROPS = ['o', 's', 'x', 'y', 'r'] as const;
/** Value of `p` at `t` (linear between keys, held outside them); undefined when no key sets it. */
function valueAt(keys: KitKey[], p: (typeof PROPS)[number], t: number): number | undefined {
  const ks = keys.filter((k) => k[p] !== undefined).sort((a, b) => a.t - b.t);
  if (!ks.length) return undefined;
  if (t <= ks[0]!.t) return ks[0]![p];
  for (let j = 1; j < ks.length; j++) {
    const a = ks[j - 1]!, b = ks[j]!;
    if (t <= b.t) return a[p]! + (b[p]! - a[p]!) * (t - a.t) / (b.t - a.t || 1);
  }
  return ks.at(-1)![p];
}

/** Keys at or past the layer's end collapse into one key a frame before it, holding the state there. */
function clampKeys(keys: KitKey[], lim: number): KitKey[] {
  const L = r3(lim);
  if (keys.every((k) => k.t <= L)) return keys;
  const fin: KitKey = { t: L };
  for (const p of PROPS) { const v = valueAt(keys, p, L); if (v !== undefined) fin[p] = r3(v); }
  return [...keys.filter((k) => k.t < L - 1e-6), fin];
}

/** Last scene of a window: content fades out, the backdrop slides up with the picture (the layout ramp is 0.3 s). */
function exit(layers: KitLayer[], d: number, shift: number, F: number): KitLayer[] {
  const a = r3(d - 0.3), b = r3(d - 0.15);
  if (a <= 0.05) return layers;
  return layers.map((l) => {
    const keys = (l.keys as KitKey[] | undefined) ?? [{ t: 0, o: 1 }];
    if (l.id === 'bd') return { ...l, keys: [...keys.filter((k) => k.t < a), { t: a, y: 0 }, { t: r3(d - F), y: r3(-shift), e: 'io' }] };
    // Keys are relative to the layer's own start; a layer gone before the fade (a count-up digit) is left alone.
    const st = typeof l.start === 'number' ? l.start : 0;
    if ((typeof l.end === 'number' && l.end <= b + 1e-6) || a - st <= 0.02) return l;
    const la = r3(a - st), lb = r3(b - st);
    const o = valueAt(keys, 'o', la) ?? 1;
    if (o === 0) return l;
    return { ...l, keys: [...keys.filter((k) => k.t < la), { t: la, o: r3(o) }, { t: lb, o: 0, e: 'in' }] };
  });
}

/** How much larger a punch line's caption is shown. */
const PUNCH_SCALE = 1.35;

/** Captions with meaning: names blue, problems red, gains and numbers green, each on a box; seam in splits, chin in full face. */
function captionOp(ws: VWord[], names: string[], wins: VWindow[], pages: number[], T: KitTheme, i: VisualsInput, brand?: string): Record<string, unknown> {
  const brandTok = new Set((brand ?? '').split(/\s+/).map(norm).filter(Boolean));
  const nameWords = new Set(names.flatMap((n) => n.split(/\s+/)));
  const tone = (w: string): KitTone | undefined => {
    const x = norm(w);
    if (!x) return undefined;
    if ([...nameWords].some((n) => norm(n) === x)) return 'accent';
    if (/\d/.test(x)) return 'ok';
    if (NEG_WORDS.includes(x)) return 'danger';
    if (GAIN_WORDS.includes(x)) return 'ok';
    return undefined;
  };
  const emph = new Set<string>();
  for (const w of ws) if (tone(w.w)) emph.add(bare(w.w).replace(/^[("']+/, ''));
  // Hook number phrases ("two major problems") read as one red box.
  ws.forEach((w, k) => { if (norm(w.w) in NUM_WORDS && ws[k + 1] && ws[k + 2] && NEG_WORDS.includes(norm(ws[k + 2]!.w))) [w, ws[k + 1]!].forEach((x) => emph.add(bare(x.w))); });
  const inSplit = (t: number) => wins.some((w) => t >= w.at - 0.01 && t < w.until);
  const starts = pages.length ? pages : [0];
  const ranges: { from: number; to: number; y: number; accent: string; stroke: number; scale?: number; motion?: 'pop' }[] = [];
  starts.forEach((p, k) => {
    const to = starts[k + 1] ?? i.dur + 1;
    const pw = ws.filter((w) => w.s >= p - 0.01 && w.s < to);
    const tn = pw.map((w) => tone(w.w) ?? (norm(w.w) in NUM_WORDS && emph.has(bare(w.w)) ? 'danger' : undefined)).find(Boolean) as KitTone | undefined;
    const split = inSplit(p + 0.02);
    const y = split ? 0.475 : (i.captionY ?? 0.66), accent = T[tn ?? 'accent'], stroke = split ? 0 : 0.06;
    // A page takes the first range holding its start, and the rendered start can sit a millisecond either side of
    // the planned one: ranges end 20 ms before the next page, where the next range already begins, so they never touch.
    const end = r3(to - 0.02);
    // A punch line in full face (a short question or exclamation, or the brand said) lands big, word by word.
    const lastW = pw.at(-1)?.w ?? '';
    const punch = !split && pw.length >= 2 && pw.length <= 5 && (/[?!]["')]*$/.test(lastW) || (brandTok.size > 0 && pw.some((w) => brandTok.has(norm(w.w)))));
    const last = ranges.at(-1);
    if (!punch && last && !last.scale && last.y === y && last.stroke === stroke && (last.accent === accent || !tn)) last.to = end;
    else ranges.push({ from: r3(Math.max(0, p - 0.02)), to: end, y, accent, stroke, ...(punch && { scale: PUNCH_SCALE, motion: 'pop' as const }) });
  });
  return {
    op: 'captions', ...captionPaging(i.captionWords), highlight: 'none', emphasis: true, emphasisBox: true, emphasisWords: [...emph],
    ...(i.captionFont && { emphasisFont: i.captionFont }), shadow: true, y: i.captionY ?? 0.66, stroke: 0.06,
    ranges: ranges.slice(0, 32),
  };
}

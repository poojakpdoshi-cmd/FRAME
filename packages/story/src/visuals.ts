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
import { fadeIn, pop, rise, seq, uiBadge, uiCursor, type KitBox, type KitKey, type KitLayer, type KitTheme, type KitTone } from '../../motion/src/kit.ts';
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
}
export type BeatKind = 'hook' | 'cta' | 'reveal' | 'change' | 'count' | 'swap' | 'lockin' | 'names' | 'verdict' | 'problem' | 'plain';
export const SPLIT_KINDS: readonly BeatKind[] = ['cta', 'change', 'count', 'swap', 'lockin', 'names', 'verdict', 'problem'];
/** Which beat keeps its panel when a split runs too long: a figure or a call to action over a list of names. */
const PRIORITY: Record<BeatKind, number> = { cta: 5, change: 5, count: 4, swap: 4, lockin: 4, verdict: 3, problem: 3, names: 1, hook: 0, reveal: 0, plain: 0 };
export interface Beat { kind: BeatKind; t0: number; t1: number; k0: number; k1: number; text: string; why: string; chapter?: { n: number; label: string }; full?: boolean }
export interface VWindow { at: number; until: number; shift: number; beats: number[] }
export interface VisualsPlan { beats: Beat[]; windows: VWindow[]; ops: Record<string, unknown>[]; notes: string[]; names: string[]; brand?: string }

export const VISUALS_TAG = 'visuals';
export const VISUALS_SCENE_PREFIX = 'vs-';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}%'-]+/gu, '');
const bare = (w: string) => w.replace(/[.,!?;:"]+$/u, '');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const STOP = new Set('the a an and or but so to of in on at it is are was were be been this that these those i you he she we they me my your our their his her them us do does did have has had not no can could will would should just very really also about into over than too there here what which who when where why how all any some more most such own same other each both up down out off then only its'.split(' '));
const NUM_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ORDINAL: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, another: 0, next: 0, last: 0 };

const CTA_RE = /\b(follow (me|us|for|along)|subscribe|comment\b|save (this|it)|share (this|it|you|the)|link in|like and)/;
const REVEAL_RE = /\bi (developed|built|made|created|launched|designed|wrote)\b|\bintroducing\b|\bmeet\b/;
const SWAP_RE = /\b(not necessary|no need|don't need|do not need|instead of|not only|no longer|without)\b/;
const UP_RE = /\b(increase|increases|boost|boosts|raise|raises|grow|grows|improve|improves|more)\b/;
const DOWN_RE = /\b(decrease|decreases|reduce|reduces|cut|cuts|lower|lowers|drop|drops|save|saves|less)\b/;
const NEG_RE = /\b(too much|too many|trash|worse|worst|broken|broke|wrong|expensive|waste|wasted|bad|terrible|useless|lock-?in|problem|problems)\b/;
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
  const names = i.names?.length ? i.names : productNames(ws as never);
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

  // Windows: runs of split beats. Switches land a frame before the caption page that holds the beat's first word.
  const pages = [...(i.pageStarts ?? [])].sort((a, b) => a - b);
  const snap = (t: number) => {
    const p = pages.filter((x) => x <= t + 0.02).at(-1) ?? t;
    return r3(Math.max(0, Math.floor((p - 0.005) * fps) / fps));
  };
  const hookEnd = Math.max(i.hookFull ?? 2, beats[0]?.t1 ?? 0);
  const windows: VWindow[] = [];
  beats.forEach((b, k) => {
    if (!SPLIT_KINDS.includes(b.kind) || b.t0 < hookEnd - 0.05) return;
    const w = windows.at(-1);
    if (w && w.beats.at(-1) === k - 1) {
      const limit = i.maxSplitRun ?? 14;
      if (b.t1 - w.at <= limit) { w.beats.push(k); return; }
      // Too long a split: the face comes back for the weaker of the last beat and this one, unless both carry the
      // point (a number, a change, a swap, the call to action): a run of strong panels may go on to 1.8× the limit.
      const p = w.beats.at(-1)!, pb = beats[p]!;
      if (PRIORITY[pb.kind] >= 4 && PRIORITY[b.kind] >= 4 && b.t1 - w.at <= limit * 1.8) {
        w.beats.push(k);
        notes.push(`  ${r3(b.t0)}s split continues past ${limit}s: the ${pb.kind} and the ${b.kind} both carry the point`);
        return;
      }
      if (w.beats.length >= 2 && PRIORITY[pb.kind] < PRIORITY[b.kind]) {
        w.beats.pop();
        pb.full = true;
        notes.push(`  ${r3(pb.t0)}s full face, ${pb.kind}: the split would run past ${limit}s, and this beat says less than the ${b.kind} after it`);
        windows.push({ at: snap(b.t0), until: 0, shift, beats: [k] });
      } else {
        b.full = true;
        notes.push(`  ${r3(b.t0)}s full face, ${b.kind}: the split has run ${r3(b.t0 - w.at)}s (limit ${limit}s), so the face comes back`);
      }
    } else windows.push({ at: snap(b.t0), until: 0, shift, beats: [k] });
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
  const EXTRA: Record<string, unknown>[] = [
    { id: 'x-serif', font: 'serif-italic', size: 84, color: T.ink },
    { id: 'x-big-danger', font: T.fonts.strong, size: 140, color: T.danger },
    { id: 'x-big-ok', font: T.fonts.strong, size: 150, color: T.ok },
    { id: 'x-stamp', font: 'heavy', size: 96, color: T.danger, tracking: 0.08 },
    { id: 'x-title', font: T.fonts.mono, size: 34, color: T.muted },
    { id: 'x-icon', font: T.fonts.mono, size: 44, color: '#FFFFFF' },
  ];
  const styles = (layers: KitLayer[]) => typeScale(sceneStyles(T, layers, EXTRA.filter((s) => layers.some((l) => l.style === s.id))));
  const tOf = (k: number) => ws[k]!.s;
  const findWord = (b: Beat, re: RegExp) => { for (let k = b.k0; k <= b.k1; k++) if (re.test(norm(ws[k]!.w))) return k; return -1; };

  // `enter`: the first scene of a window, where the picture is still sliding down for 0.3 s: nothing lands on it before then.
  const panelFor = (b: Beat, rel: (t: number) => number, enter = false): KitLayer[] => {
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
        const saveK = findWord(b, /^save$/), cK = findWord(b, /^comment$/);
        const comment = cK >= 0 && cK < b.k1 ? bare(ws[cK + 1]!.w) : (brand ?? 'Nice!');
        const adj = reveal ? ADJ_BADGES.filter(([re]) => re.test(reveal.text.toLowerCase())).map(([, l]) => l) : [];
        const tagline = adj.length ? adj.join(' · ') : 'Follow for more';
        const end = rel(b.t1);
        const saveAt = saveK >= 0 ? rel(tOf(saveK)) : end - 0.6;
        const box: KitBox = { x: 0.5, y: 0.26, w: 0.88, h: 0.34 };
        out.push(...socialCta('cta', box, { brand: brand ?? 'Follow', tagline, comment, at, saveAt }, T));
        const bw = box.w * 0.44, sx = r3(box.x + bw / 2 + 0.01), sy = r3(box.y - box.h / 2 + box.h * 0.88);
        if (saveAt - 0.8 > at + 0.6) out.push(...uiCursor('cur', [0.86, 0.3], [sx + 0.11, sy + 0.018], saveAt - 0.8, saveAt - 0.05, T, { size: 0.045 }));
        break;
      }
      default: break;
    }
    // The call to action is its own card; everything else sits in an app window.
    return b.kind === 'cta' ? [...head, ...out] : [...head, ...windowCard('win', CARD, title, Math.max(floor, at - 0.1), badge), ...out];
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
  for (const w of kept) {
    // Inside a window the captions stay put, so a panel changes on its beat's first word, not on a caption page that may start earlier.
    const starts = w.beats.map((k, j) => (j === 0 ? w.at : r3(Math.max(0, Math.floor((beats[k]!.t0 - 0.005) * fps) / fps))));
    w.beats.forEach((k, j) => {
      const b = beats[k]!, s0 = starts[j]!, s1 = j + 1 < starts.length ? starts[j + 1]! : Math.min(w.until, i.dur);
      const d = r3(s1 - s0);
      if (d < 0.3) return;
      const rel = (t: number) => r3(t - s0);
      let panel: KitLayer[] = [];
      try { panel = panelFor(b, rel, j === 0); } catch (e) { notes.push(`  ${r3(s0)}s ${b.kind}: no panel (${(e as Error).message.slice(0, 120)})`); }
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
    const tool = nameHits(ws, hook.k0, hook.k1, names).find((h) => h.name !== brand);
    if (tool) {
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
      ops.push({ op: 'scene', id: `${VISUALS_SCENE_PREFIX}reveal`, spec: { v: 1, at, duration: d, ratio: '9:16', styles: styles(layers), layers } });
      notes.push(`  ${at}s full face, reveal: ${brand} card${adj.length ? ` with ${adj.map((a) => a[1]).join(', ')}` : ''} — ${reveal.why}`);
    }
  }
  for (const b of beats) if (!SPLIT_KINDS.includes(b.kind) && b.kind !== 'hook' && b.kind !== 'reveal') notes.push(`  ${r3(b.t0)}s full face, ${b.kind}: ${b.why} — "${b.text.slice(0, 50)}"`);

  // ---------------------------------------------------------------- layout, captions, sound
  ops.unshift({ op: 'layout', kind: 'full', at: 0, until: r3(i.dur + 1) }, ...kept.map((w) => ({ op: 'layout', kind: 'split', at: w.at, until: w.until, shift: w.shift, ease: 0.3 })));
  ops.push(captionOp(ws, names, kept, pages, T, i));
  for (const w of kept) ops.push({ op: 'sfx', kind: 'whoosh', at: w.at, tag: VISUALS_TAG });
  for (const b of beats) {
    if (!kept.some((w) => w.beats.includes(beats.indexOf(b)))) continue;
    const k = b.kind === 'change' ? findWord(b, /\d/) : b.kind === 'count' ? findWord(b, /^\d+$/) : -1;
    if (k >= 0) ops.push({ op: 'sfx', kind: 'ding', at: r3(tOf(k) + 0.05), tag: VISUALS_TAG });
    if (b.kind === 'cta') { const s = findWord(b, /^save$/); if (s >= 0) ops.push({ op: 'sfx', kind: 'click', at: r3(tOf(s)), tag: VISUALS_TAG }); }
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
  /** An app window as in a screen recording: three dots, a mono title, a status badge on the right. */
  function windowCard(id: string, box: KitBox, title: string, at: number, badge?: { text: string; tone: KitTone }): KitLayer[] {
    const top = box.y - box.h / 2, left = box.x - box.w / 2, right = box.x + box.w / 2, bar = 0.05, cy = r3(top + bar / 2);
    const keys = fadeIn(Math.max(0, at), 0.25);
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
    if (badge) out.push(...uiBadge(`${id}-b`, { x: r3(right - 0.03 - bw / 2), y: cy, w: bw, h: 0.04 }, badge.text, badge.tone, T, seq([{ t: 0, o: 0 }], pop(Math.max(0, at) + 0.25))));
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

/** Captions with meaning: names blue, problems red, gains and numbers green, each on a box; seam in splits, chin in full face. */
function captionOp(ws: VWord[], names: string[], wins: VWindow[], pages: number[], T: KitTheme, i: VisualsInput): Record<string, unknown> {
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
  const ranges: { from: number; to: number; y: number; accent: string; stroke: number }[] = [];
  starts.forEach((p, k) => {
    const to = starts[k + 1] ?? i.dur + 1;
    const pw = ws.filter((w) => w.s >= p - 0.01 && w.s < to);
    const tn = pw.map((w) => tone(w.w) ?? (norm(w.w) in NUM_WORDS && emph.has(bare(w.w)) ? 'danger' : undefined)).find(Boolean) as KitTone | undefined;
    const split = inSplit(p + 0.02);
    const y = split ? 0.475 : 0.66, accent = T[tn ?? 'accent'], stroke = split ? 0 : 0.06;
    // A page takes the first range holding its start, and the rendered start can sit a millisecond either side of
    // the planned one: ranges end 20 ms before the next page, where the next range already begins, so they never touch.
    const end = r3(to - 0.02);
    const last = ranges.at(-1);
    if (last && last.y === y && last.stroke === stroke && (last.accent === accent || !tn)) last.to = end;
    else ranges.push({ from: r3(Math.max(0, p - 0.02)), to: end, y, accent, stroke });
  });
  return {
    op: 'captions', highlight: 'none', emphasis: true, emphasisBox: true, emphasisWords: [...emph],
    ...(i.captionFont && { emphasisFont: i.captionFont }), shadow: true, y: 0.66, stroke: 0.06,
    ranges: ranges.slice(0, 32),
  };
}

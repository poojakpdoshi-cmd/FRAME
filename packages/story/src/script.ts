import { bool, num, obj, oneOf, str, FrameError, type Infer } from '../../core/src/index.ts';
import { DIAGRAM_LIMITS, THEMES, iconForLabel, validateDiagram, type DiagramCharacter, type DiagramKind, type DiagramSpec } from './diagrams.ts';
import { actionForText } from './character.ts';
import { propForText, type PropName } from './props.ts';
import { critiqueSequence } from './graphics-critic.ts';
import { compileStoryboard, storyboardSchema, STORYBOARD_FPS } from './storyboard.ts';

const optionsSchema = obj({
  wpm: num({ min: 60, max: 240 }).default(150),
  narration: str({ pattern: /^a[1-9]\d*$/ }).optional(),
  theme: oneOf(Object.keys(THEMES)).default('midnight'),
  /** turn hooks, feelings and calls to action into animated character scenes */
  characters: bool().default(true),
});

type Storyboard = Infer<typeof storyboardSchema>;
type Scene = Storyboard['scenes'][number];
/** Objects a person can hold up in one hand. */
const HOLDABLE = new Set<PropName>(['phone', 'camera', 'book', 'coins', 'money', 'lightbulb', 'mail', 'trophy']);
const sentenceSplitter = new Intl.Segmenter('en', { granularity: 'sentence' });
const wordSplitter = new Intl.Segmenter('en', { granularity: 'word' });
const SEQ_WORDS = 'first(?:ly)?|second(?:ly)?|third(?:ly)?|fourth|next|then|after that|finally|lastly|step\\s*\\d+';
const sequence = new RegExp(`^(?:${SEQ_WORDS})\\b[,:.)-]?\\s+`, 'iu');
const inlineSequence = new RegExp(`[,;]\\s+(?:and\\s+)?(?=(?:${SEQ_WORDS.replace('first(?:ly)?|', '')})\\b)`, 'iu');
const vague = /^(?:a|an|and|but|do|does|go|he|her|here|him|i|is|it|me|my|no|now|or|our|she|so|that|the|them|then|there|these|they|thing|things|this|those|to|us|very|was|we|what|who|why|will|with|yes|you|your)$/iu;

function words(text: string): string[] {
  return [...wordSplitter.segment(text)].filter(({ isWordLike }) => isWordLike).map(({ segment }) => segment);
}

// Words that open a clause or modifier, so a label may end just before them.
const boundary = /^(?:after|at|because|before|by|during|each|every|for|from|in|into|on|per|since|so|than|through|to|until|when|where|which|while|whereas|with|without)$/iu;
// Words a label must not end on.
const weakEnd = /^(?:a|an|and|as|at|by|for|from|her|his|in|into|its|my|of|on|or|our|that|the|their|this|to|with|your)$/iu;
const sentenceCase = (text: string) => text.charAt(0).toLocaleUpperCase('en') + text.slice(1);
const trimWeak = (tokens: string[]) => {
  const out = [...tokens];
  while (out.length > 1 && weakEnd.test(out.at(-1)!)) out.pop();
  return out.join(' ').replace(/[,;:]+$/u, '');
};

/**
 * Fit a script excerpt into a display label. In order of preference: the whole phrase,
 * the phrase without articles, the longest leading clause that stops before a clause
 * boundary, and only then a word cut marked with an ellipsis. Never ends on a function word.
 */
function label(text: string, limit: number, shortened: () => void): string {
  const clean = text.trim().replace(/\s+/gu, ' ').replace(/[.!;:,]+$/u, '');
  if (clean.length <= limit) return sentenceCase(clean);
  shortened();
  const compact = clean.replace(/(^|\s)(?:a|an|the)\s+/giu, '$1');
  if (compact.length <= limit) return sentenceCase(compact);
  for (const variant of [clean, compact]) {
    const tokens = variant.split(' ');
    for (let end = tokens.length - 1; end >= 2; end--) {
      if (!boundary.test(tokens[end]!)) continue;
      const phrase = trimWeak(tokens.slice(0, end));
      if (phrase.includes(' ') && phrase.length <= limit) return sentenceCase(phrase);
    }
  }
  const tokens = compact.split(' ');
  let end = tokens.length;
  while (end > 0 && tokens.slice(0, end).join(' ').length > limit - 1) end--;
  if (!end) return sentenceCase(clean.slice(0, Math.max(1, limit - 1)).trimEnd()) + '…';
  return sentenceCase(trimWeak(tokens.slice(0, end))) + '…';
}

// ---------------------------------------------------------------------------------------------------------------
// Units: the sentences (and numbered lines) of the script
// ---------------------------------------------------------------------------------------------------------------

interface Unit { text: string; para: number; item: boolean; words: number; at: number }
const ABBREV = /\b(?:vs|etc|e\.g|i\.e|mr|mrs|ms|dr|st)\.\s*$/iu;
const itemLine = /^\s*(?:\d{1,2}[.)]|[-*•–])\s+/u;

function splitScript(script: string): Unit[] {
  const units: Unit[] = [];
  let para = 0, blank = false;
  for (const line of script.split(/\r?\n/u)) {
    if (!line.trim()) { blank = true; continue; }
    if (blank && units.length) para++;
    blank = false;
    if (itemLine.test(line)) { units.push({ text: line.replace(itemLine, '').trim(), para, item: true, words: 0, at: 0 }); continue; }
    const segments: string[] = [];
    for (const { segment } of [...sentenceSplitter.segment(line)].flatMap(({ segment }) => segment.split(/(?<=[.!?])\s+(?=[\d$€£₹])/u).map((segment) => ({ segment })))) {
      if (segments.length && ABBREV.test(segments.at(-1)!)) segments[segments.length - 1] += segment; else segments.push(segment);
    }
    for (const segment of segments) {
      const text = segment.trim();
      for (const piece of sequence.test(text) ? text.split(inlineSequence) : [text]) units.push({ text: piece.trim(), para, item: false, words: 0, at: 0 });
    }
  }
  const kept = units.filter((unit) => words(unit.text).length);
  let at = 0;
  for (const unit of kept) { unit.words = words(unit.text).length; unit.at = at; at += unit.words; }
  return kept;
}

// ---------------------------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------------------------

const NUMW: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const toN = (s: string) => (/^\d+$/u.test(s) ? Number(s) : NUMW[s.toLowerCase()] ?? 0);
const YEAR = /\b(?:1[5-9]\d\d|20\d\d)\b/gu;
const MONTH_DATE = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(?:\d{1,2},?\s+)?(?:1[5-9]\d\d|20\d\d)\b/giu;
const NUMBER_WORD = '\\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const HUB_NOUN = 'types?|kinds?|parts?|ways?|places?|channels?|pillars?|areas?|platforms?|categories';
const LIST_NOUN = 'things|reasons|mistakes|tips|steps|rules|habits|signs|ideas|tricks|hacks|lessons|secrets|questions|tools|strategies|myths|principles|benefits|examples|facts';
const COUNTED = new RegExp(`\\b(${NUMBER_WORD})\\s+(?:[a-z'-]+\\s+)?(${HUB_NOUN}|${LIST_NOUN})\\b(?:\\s+(?:of|to|for)\\s+([^:,.;]+))?`, 'iu');
const isHubNoun = (noun: string) => new RegExp(`^(?:${HUB_NOUN})$`, 'iu').test(noun);
const CYCLE = /\b(?:loop(?:s|ed|ing)?|cycle|cycles|repeat(?:s|ed|ing)?|again and again|over and over|feeds? (?:back|into)|round and round|flywheel|vicious circle|virtuous circle)\b/iu;
const FUNNEL = /\b(?:funnel|narrow(?:s|ed|ing)?|fewer|only\s+(?:\d+|a few|one|two|three|four|five)\s+(?:of them|of those|out of|in)|out of(?: every| all)?|drop[- ]?off)\b/iu;
const TREE = /\b(?:splits?|breaks?|divides?|forks?)\s+(?:down\s+)?(?:in)?to\b|\bbranch(?:es|ing)?\b|\bcategories,?\s+each with\b/iu;
const VENN = /\bwhere\s+(.+?)\s+(?:meets?|and)\s+(.+?)(?:[,.;!?]|$)|\boverlap(?:s|ping)?\b|\bintersection\b|\bsweet spot\b/iu;
const VERSUS = /\b(?:vs\.?|versus|compared (?:to|with)|instead of|rather than|unlike|(?:better|worse|faster|slower|cheaper|easier|harder|stronger|weaker|smarter|safer|riskier) than)\b/iu;
const CAUSE = /,\s+(?:which|so|and so|and then|then)\s+|\s+(?:that|which|this)\s+(?:leads? to|results? in|causes?|means?)\s+|\s+(?:leads? to|results? in)\s+|\s*(?:→|->)\s*/iu;
const CTA = /^(?:so\s+|and\s+|now\s+)?(?:please\s+)?(?:follow|subscribe|comment|share|save|like|dm|tap|click|download|join|sign up|try|grab|check out|get|send|tell|drop)\b|\blink in (?:my |the )?(?:bio|description)\b|\bsee you\b/iu;
const CONTRAST_START = /^(?:in contrast|by contrast|on the other hand|meanwhile|conversely|however|but|instead|whereas|while)\b[,\s]/iu;
const NEGATIVE = /\b(?:burn(?:s|ed)?\s+(?:you\s+)?out|slow(?:er|s)?|hard(?:er)?|costly|expensive|waste[sd]?|tedious|painful|boring|manual|tired|risky|fails?|breaks?|worse|bad|drains?|stuck|struggles?|limit(?:s|ed)?|misses?|loses?|drags?)\b/iu;
const POSITIVE = /\b(?:scales?|scaled|fast(?:er)?|easy|easier|cheap(?:er)?|saves?|better|grows?|wins?|free|simple|automatic|boosts?|gains?|clear|smooth|works?)\b/iu;

/** Items of a comma / "and" / "then" list. */
function splitList(text: string): string[] {
  return text.split(/\s*(?:[,;]|→|->|\s[-–—]\s)\s*(?:(?:and|then|or|plus|&)\s+)?|\s+(?:and|then|plus|&)\s+/iu)
    .map((s) => s.trim().replace(/^(?:and|then|or|first|next|finally|lastly)\s+/iu, '').replace(/[.!?]+$/u, ''))
    .filter((s) => words(s).length);
}
const afterColon = (text: string) => (text.includes(':') ? text.slice(text.indexOf(':') + 1) : text);
const pronoun = /^(?:you|we|i|they|people|creators)\s+(?:can\s+|should\s+|will\s+|just\s+)?/iu;
const stepBody = (text: string) => text.replace(sequence, '').replace(pronoun, '').trim().replace(/[.!?]+$/u, '');
const clean = (text: string) => text.trim().replace(/\s+/gu, ' ').replace(/^[,;:\s—-]+|[,;:\s—-]+$/gu, '');

function findStat(text: string): { raw: string; value: number; unit: string; prefix: string; rest: string } | undefined {
  for (const m of text.matchAll(/([$€£₹])?\s?(\d[\d,]*(?:\.\d+)?)(\s?(?:%|percent\b|million\b|billion\b|thousand\b|times\b)|[xX×kKmMbB](?![A-Za-z0-9]))?/gu)) {
    const [raw, pre, digits, suffix] = m;
    const s = suffix?.trim().toLowerCase();
    if (!pre && !s) continue;
    const value = parseFloat(digits!.replace(/,/gu, ''));
    if (!Number.isFinite(value)) continue;
    const unit = !s ? '' : s === '%' || s === 'percent' ? '%' : s === 'x' || s === '×' || s === 'times' ? 'x' : s === 'k' || s === 'thousand' ? 'k' : s === 'm' || s === 'million' ? 'M' : 'B';
    let rest = clean(text.replace(raw!, ' '));
    if (m.index === 0) rest = rest.replace(/^(?:(?:of|in|for|on|the|a|an|is|are|was|were|to|from)\s+)+/iu, '');
    return { raw: raw!.trim(), value, unit, prefix: pre ?? '', rest };
  }
  const m = /\b(doubled|tripled|quadrupled)\b/iu.exec(text);
  if (m) return { raw: m[1]!, value: { doubled: 2, tripled: 3, quadrupled: 4 }[m[1]!.toLowerCase() as 'doubled'], unit: 'x', prefix: '', rest: clean(text) };
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Drafts: one planned scene, before it is compiled into frames and a diagram spec
// ---------------------------------------------------------------------------------------------------------------

interface Item { src: string; at: number; note?: string; value?: number; good?: boolean }
interface Draft {
  kind: DiagramKind; why: string; srcText: string; /** word index of the scene's first word */ at: number; /** frame */ start: number; para: number; shrink: number;
  title?: string; items: Item[]; center?: Item; columns?: [Item[], Item[]]; columnTitles?: [string, string]; unit?: string; prefix?: string;
  accent?: string; cta?: boolean; hook?: boolean; group?: number; part?: [number, number]; stat?: Item;
  character?: DiagramCharacter; prop?: PropName;
}

interface Idea { units: Unit[]; mode: 'single' | 'run' | 'list' | 'dates' | 'contrast' | 'change'; heading?: Unit; N?: number; noun?: string }

interface Ctx { wpm: number; fr: (wordIndex: number) => number }

function accentOf(text: string): string | undefined {
  const num = /(?:[$€£₹]\s?)?\d[\d,.]*(?:%|[xXkKmMbB]\b)?/u.exec(text);
  if (num) return num[0];
  const ws = words(text).filter((w) => /\p{L}/u.test(w) && !vague.test(w) && w.length >= 4);
  return ws.reduce<string | undefined>((best, w) => (!best || w.length > best.length ? w : best), undefined);
}

function headlineDraft(u: Unit | { text: string; at: number; para: number }, why: string, extra: Partial<Draft> = {}): Draft {
  const text = u.text.replace(/^(?:and|so|but)\s+/iu, '').trim();
  return { kind: 'headline', why, srcText: text, at: u.at, start: 0, para: u.para, shrink: 1, items: [], title: text.replace(/[.!]+$/u, ''), accent: accentOf(text), ...extra };
}

const wordsBefore = (u: Unit, index: number) => u.at + (index > 0 ? words(u.text.slice(0, index)).length : 0);
const locate = (u: Unit, phrase: string, from = 0) => {
  const index = u.text.toLowerCase().indexOf(phrase.trim().toLowerCase().slice(0, 18), from);
  return index < 0 ? u.at : wordsBefore(u, index);
};

const countOf = (text: string) => { const m = COUNTED.exec(text); return m ? { n: toN(m[1]!), noun: m[2]!.toLowerCase(), of: m[3] ? clean(m[3]) : undefined } : undefined; };

// ----- classification of one idea -----

function classifyYears(units: Unit[], text: string): Draft | undefined {
  const years = [...new Set([...text.matchAll(YEAR)].map((m) => m[0]))];
  const dated = [...text.matchAll(MONTH_DATE)].length;
  if (units.length === 1 && years.length + dated < 2) return undefined;
  const items: Item[] = [];
  const dateOf = (s: string) => /* a month date wins over a bare year */ (s.match(MONTH_DATE)?.[0] ?? s.match(YEAR)?.[0])?.trim();
  const strip = (s: string, date: string) => clean(s.replace(date, '').replace(/\b(?:back\s+)?(?:in|by|since|until|after|from|around|circa|during)\s*(?=[,;:]|$|\s)/giu, ' ').replace(/^(?:back|then|by|in|and)\s+/iu, ''));
  if (units.length === 1) {
    const u = units[0]!;
    const parts = u.text.split(/\s*;\s*|,\s*(?:and\s+)?|\s+(?=(?:in|by|since|until|after|from)\s+(?:1[5-9]\d\d|20\d\d)\b)/iu).filter(Boolean);
    const merged: string[] = [];
    for (const part of parts) { if (merged.length && !dateOf(part)) merged[merged.length - 1] += `, ${part}`; else merged.push(part); }
    let cursor = 0;
    for (const part of merged) {
      const date = dateOf(part);
      if (!date) continue;
      const at = u.text.indexOf(part, cursor); cursor = Math.max(cursor, at);
      items.push({ src: strip(part, date) || part, at: wordsBefore(u, at), note: date });
    }
  } else {
    for (const u of units) { const date = dateOf(u.text); if (date) items.push({ src: strip(u.text, date) || u.text, at: u.at, note: date }); }
  }
  if (items.length < 2) return undefined;
  const list = items.map((it) => it.note!).join(', ');
  if (items.length === 2) {
    return { kind: 'before-after', why: `two dates mentioned (${list}) but a timeline needs three → before-after`, srcText: text, at: units[0]!.at, start: 0, para: units[0]!.para, shrink: 1,
      items: items.map((it) => ({ ...it, src: `${it.note}: ${it.src}`, note: undefined })), title: 'Then and now' };
  }
  return { kind: 'timeline', why: `${items.length} dates mentioned (${list}) → timeline`, srcText: text, at: units[0]!.at, start: 0, para: units[0]!.para, shrink: 1, items, title: 'How it changed' };
}

function classifyCompare(u: Unit): Draft | undefined {
  const text = u.text;
  const base = { srcText: text, at: u.at, start: 0, para: u.para, shrink: 1, items: [] as Item[] };
  const whileSides = text.split(/,\s+while\s+|,?\s+whereas\s+/iu);
  if (whileSides.length === 2 && whileSides.every((side) => words(side).length >= 3)) {
    return { ...base, kind: 'compare', why: 'a while/whereas clause sets two claims against each other → compare',
      columns: [[{ src: whileSides[0]!, at: u.at }], [{ src: whileSides[1]!, at: locate(u, whileSides[1]!) }]] };
  }
  const colon = text.indexOf(':');
  const vs = VERSUS.exec(text);
  const orQuestion = /\?$/u.test(text.trim()) && /\sor\s/iu.test(text) && words(text).length <= 14;
  if (!vs && !orQuestion) return undefined;
  const head = vs && colon > vs.index ? text.slice(0, colon) : text.replace(/\?$/u, '');
  const detail = vs && colon > vs.index ? text.slice(colon + 1) : '';
  const split = vs ? new RegExp(vs[0].replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu') : /\sor\s/iu;
  const sides = head.split(split).map((s) => clean(s.replace(/^(?:which is better|compare|choose)\s*[:,]?\s*/iu, ''))).filter(Boolean);
  if (sides.length !== 2) return undefined;
  const word = vs?.[0].toLowerCase() ?? '';
  let verdict: [boolean, boolean] | undefined;
  if (/^(?:better|faster|cheaper|easier|stronger|smarter|safer) than|^instead of|^rather than/u.test(word)) verdict = [true, false];
  else if (/^(?:worse|slower|harder|weaker|riskier) than/u.test(word)) verdict = [false, true];
  let parts = detail ? splitList(detail).map((p) => p.replace(/^(?:one|the former|the latter|the other|the first|the second|it)\s+/iu, '')) : [];
  const why = vs ? `"${vs[0].toLowerCase()}" sets two options against each other → compare` : 'an "X or Y?" question sets two options against each other → compare';
  const titles: [string, string] = [label(sides[0]!, 24, () => {}), label(sides[1]!, 24, () => {})];
  if (parts.length >= 2 && parts.length % 2 === 0 && parts.length <= 6) {
    const half = parts.length / 2;
    const cols: [Item[], Item[]] = [parts.slice(0, half).map((src) => ({ src, at: locate(u, src, colon) })), parts.slice(half).map((src) => ({ src, at: locate(u, src, colon) }))];
    if (half === 1) {
      const [a, b] = [parts[0]!, parts[1]!];
      const neg = (s: string) => NEGATIVE.test(s) && !POSITIVE.test(s), pos = (s: string) => POSITIVE.test(s) && !NEGATIVE.test(s);
      if ((neg(a) && !neg(b)) || (pos(b) && !pos(a))) verdict = [false, true];
      else if ((neg(b) && !neg(a)) || (pos(a) && !pos(b))) verdict = [true, false];
      if (verdict) { cols[0][0]!.good = verdict[0]; cols[1][0]!.good = verdict[1]; }
    }
    return { ...base, kind: 'compare', why, columns: cols, columnTitles: titles };
  }
  parts = [];
  const cols: [Item[], Item[]] = [[{ src: sides[0]!, at: u.at, ...(verdict && { good: verdict[0] }) }], [{ src: sides[1]!, at: locate(u, sides[1]!), ...(verdict && { good: verdict[1] }) }]];
  return { ...base, kind: 'compare', why, columns: cols };
}

function classifyChange(u: Unit): Draft | undefined {
  const text = u.text;
  const tidy = (s: string) => clean(s).replace(/^(?:we|you|i|they|it)\s+/iu, '');
  const pairs: { m: RegExpExecArray | null; why: string }[] = [
    { m: /\bused to\s+(.+?)[,;]?\s+(?:but\s+)?(?:now|today|these days|nowadays)\b[,\s]*(.+)/iu.exec(text), why: '"used to … now" describes a change → before-after' },
    { m: /\bbefore\b[,:]?\s*(.+?)[,;.]\s*(?:and\s+)?after\b[,:]?\s*(.+)/iu.exec(text), why: '"before … after" describes a change → before-after' },
    { m: /\bstop\s+(.+?)[,;.]?\s+(?:and\s+)?start\s+(.+)/iu.exec(text), why: '"stop … start" swaps one habit for another → before-after' },
    { m: /\b(?:go(?:es|ing)?|went|move[sd]?|shift(?:s|ed)?|turn(?:s|ed)?|chang(?:e|ed|es)|switch(?:ed|es)?|grew|grow)\s+from\s+([^\d]+?)\s+to\s+([^\d]+?)[.!]?$/iu.exec(text), why: '"from X to Y" describes a change → before-after' },
  ];
  for (const { m, why } of pairs) {
    if (!m || !words(m[1]!).length || !words(m[2]!).length) continue;
    return { kind: 'before-after', why, srcText: text, at: u.at, start: 0, para: u.para, shrink: 1, title: 'Before and after',
      items: [{ src: tidy(m[1]!), at: u.at }, { src: tidy(m[2]!), at: locate(u, m[2]!.slice(0, 12)) }] };
  }
  return undefined;
}

function classifySingle(u: Unit): Draft {
  const text = u.text;
  const base = { srcText: text, at: u.at, start: 0, para: u.para, shrink: 1 };
  const head = (why: string) => headlineDraft(u, why);
  // stat
  const stat = findStat(text);
  if (stat) {
    const item: Item = { src: stat.rest || text, at: u.at, value: stat.value };
    return { ...base, kind: 'stat', why: `"${stat.raw}" is a number with a unit → stat`, items: [item], unit: stat.unit || undefined, prefix: stat.prefix || undefined, stat: item, accent: stat.raw };
  }
  // timeline
  const dated = classifyYears([u], text);
  if (dated) return dated;
  // compare
  const compare = classifyCompare(u);
  if (compare) return compare;
  // before-after
  const change = classifyChange(u);
  if (change) return change;
  // cycle
  if (CYCLE.test(text)) {
    const trimmed = text.replace(/[,;—-]?\s*(?:then|and|so|which)?\s*(?:the\s+)?(?:loop|cycle|process)\s+(?:repeats?|starts? again|begins again|restarts?)\b.*$/iu, '');
    const steps = splitList(afterColon(trimmed));
    if (steps.length >= 3) return { ...base, kind: 'cycle', why: `loop wording with ${steps.length} stages → cycle`, title: 'The loop', items: steps.map((src) => ({ src, at: locate(u, src) })) };
    const back = /^(.+?)\s+(?:loops?|feeds?|cycles?|circles?|goes?|flows?)\s+back\s+(?:in)?to\s+(.+?)[.!]?$/iu.exec(text);
    if (back) return { ...base, kind: 'flow', why: 'loop wording but only two stages → flow', title: 'The loop', items: [{ src: back[1]!, at: u.at }, { src: back[2]!, at: locate(u, back[2]!) }] };
    return head(`loop wording but only ${steps.length} stage → headline`);
  }
  // funnel
  if (FUNNEL.test(text)) {
    const steps = splitList(afterColon(text));
    if (steps.length >= 3) return { ...base, kind: 'funnel', why: `"${FUNNEL.exec(text)![0].toLowerCase()}" with ${steps.length} shrinking stages → funnel`, title: 'The funnel', items: steps.map((src) => ({ src, at: locate(u, src) })) };
  }
  // hub: counted parts, or a thing at the centre
  const counted = countOf(text);
  const items = splitList(afterColon(text.includes(':') ? text : '')).filter(Boolean);
  if (counted && text.includes(':') && items.length >= 2) {
    const mapped = items.map((src) => ({ src, at: locate(u, src, text.indexOf(':')) }));
    if (isHubNoun(counted.noun) && items.length >= 3) {
      return { ...base, kind: 'hub', why: `"${counted.n} ${counted.noun}" names parts of one thing → hub`, center: { src: counted.of ?? `${counted.n} ${counted.noun}`, at: u.at }, items: mapped };
    }
    return { ...base, kind: 'list', why: `"${counted.n} ${counted.noun}" followed by its items → list`, title: `${counted.n} ${counted.noun}`, items: mapped };
  }
  const centre = /^(.+?)\s+(?:connects?|powers?|drives?|sits? at the (?:centre|center) of|is at the (?:centre|center) of)\s+(.+?)[.!]?$/iu.exec(text);
  if (centre) {
    const spokes = splitList(centre[2]!);
    if (spokes.length >= 3) return { ...base, kind: 'hub', why: `"${centre[1]}" connects several things → hub`, center: { src: centre[1]!, at: u.at }, items: spokes.map((src) => ({ src, at: locate(u, src) })) };
  }
  // tree
  const tree = TREE.exec(text);
  if (tree) {
    const kids = splitList(afterColon(text.slice(tree.index + tree[0].length)));
    const root = clean(text.slice(0, tree.index).replace(/^(?:every|each|all|the|your|this)\s+/iu, ''));
    if (kids.length >= 2 && words(root).length) return { ...base, kind: 'tree', why: `"${tree[0].toLowerCase()}" → tree`, center: { src: root, at: u.at }, items: kids.map((src) => ({ src, at: locate(u, src) })) };
  }
  // venn
  const venn = VENN.exec(text);
  if (venn) {
    let sets: string[] = [], overlap = 'Sweet spot';
    if (venn[1] && venn[2]) {
      sets = [clean(venn[1]), clean(venn[2])];
      const before = clean(text.slice(0, venn.index).replace(/\s+(?:is|are|lives?|happens?|sits?)\s*$/iu, '').replace(/^(?:your|the|that|this)\s+/iu, ''));
      if (before && words(before).length <= 3) overlap = before;
    } else {
      const both = /^(.+?)\s+and\s+(.+?)\s+(?:overlap|intersect)/iu.exec(text);
      if (both) { sets = [clean(both[1]!), clean(both[2]!)]; overlap = 'Overlap'; }
    }
    if (sets.length === 2) return { ...base, kind: 'venn', why: `"${venn[0].split(/\s+/u).slice(0, 2).join(' ').toLowerCase()}" describes where two things overlap → venn`, center: { src: overlap, at: u.at }, items: sets.map((src) => ({ src, at: locate(u, src) })) };
  }
  // flow: cause→effect chain
  const pieces = text.split(CAUSE).map(clean).filter(Boolean);
  if (pieces.length >= 2 && pieces.every((p) => words(p).length >= 2)) {
    return { ...base, kind: 'flow', why: 'a cause → effect chain (which / so / leads to) → flow', title: /\bhow\b.*\bworks?\b/iu.test(text) ? 'How it works' : undefined, items: pieces.map((src) => ({ src, at: locate(u, src) })) };
  }
  // list: a colon followed by comma items
  const colon = text.indexOf(':');
  if (colon > 0 && words(text.slice(0, colon)).length <= 10) {
    const rest = splitList(text.slice(colon + 1));
    if (rest.length >= 3) return { ...base, kind: 'list', why: 'a colon followed by comma items → list', title: label(text.slice(0, colon), 40, () => {}), items: rest.map((src) => ({ src, at: locate(u, src, colon) })) };
  }
  if (/\?$/u.test(text.trim())) return head('a question → headline');
  if (words(text).length <= 8) return head('a short punchy claim (8 words or fewer) → headline');
  return head('no stronger structure found → headline');
}

// ----- ideas -----

function groupIdeas(units: Unit[]): Idea[] {
  const isSeq = (x?: Unit) => !!x && !x.item && sequence.test(x.text);
  const startsFirst = (x?: Unit) => !!x && /^(?:first(?:ly)?|step\s*1)\b/iu.test(x.text);
  const hasYear = (x?: Unit) => !!x && !x.item && (new RegExp(YEAR.source, 'u').test(x.text) || new RegExp(MONTH_DATE.source, 'iu').test(x.text));
  const isCta = (x?: Unit) => !!x && x === units.at(-1) && CTA.test(x.text);
  const runAt = (j: number) => (isSeq(units[j]) && isSeq(units[j + 1]) && !startsFirst(units[j + 1])) || (!!units[j]?.item && !!units[j + 1]?.item);
  const ideas: Idea[] = [];
  for (let i = 0; i < units.length;) {
    const u = units[i]!;
    const take = (from: number, ok: (x: Unit, n: number) => boolean) => { const out: Unit[] = []; for (let j = from; j < units.length && ok(units[j]!, out.length); j++) out.push(units[j]!); return out; };
    // heading line before a run of steps or numbered items
    if (!isSeq(u) && !u.item && /[?:]$/u.test(u.text) && runAt(i + 1)) {
      const body = units[i + 1]!.item ? take(i + 1, (x) => x.item) : collectRun(i + 1);
      ideas.push({ units: body, mode: units[i + 1]!.item ? 'list' : 'run', heading: u });
      i += 1 + body.length; continue;
    }
    if (isSeq(u) && runAt(i)) { const body = collectRun(i); ideas.push({ units: body, mode: 'run' }); i += body.length; continue; }
    if (u.item && units[i + 1]?.item) { const body = take(i, (x) => x.item); ideas.push({ units: body, mode: 'list' }); i += body.length; continue; }
    // "N things:" followed by its items in the next sentences
    const counted = u.item ? undefined : countOf(u.text);
    if (counted && counted.n >= 2 && !u.text.includes(':') && !isCta(u)) {
      const body = take(i + 1, (x, n) => n < counted.n && !isCta(x) && !countOf(x.text) && !isSeq(x));
      if (body.length >= 2) { ideas.push({ units: body, mode: 'list', heading: u, N: counted.n, noun: counted.noun }); i += 1 + body.length; continue; }
    }
    if (hasYear(u) && hasYear(units[i + 1]) && !isSeq(u)) { const body = take(i, (x) => hasYear(x) && !isSeq(x)); ideas.push({ units: body, mode: 'dates' }); i += body.length; continue; }
    const next = units[i + 1];
    if (next && /\bused to\b|\bbefore\b/iu.test(u.text) && /^(?:but\s+)?(?:now|today|these days|nowadays)\b/iu.test(next.text)) { ideas.push({ units: [u, next], mode: 'change' }); i += 2; continue; }
    if (next && words(u.text).length >= 3 && words(next.text).length >= 3 && CONTRAST_START.test(next.text) && !isCta(next)) { ideas.push({ units: [u, next], mode: 'contrast' }); i += 2; continue; }
    ideas.push({ units: [u], mode: 'single' });
    i++;
  }
  return ideas;
  function collectRun(from: number): Unit[] {
    const out: Unit[] = [units[from]!];
    for (let j = from + 1; j < units.length && isSeq(units[j]) && !startsFirst(units[j]); j++) {
      out.push(units[j]!);
      if (/^(?:finally|lastly)\b/iu.test(units[j]!.text)) break;
    }
    return out;
  }
}

function ideaDraft(idea: Idea, ctx: Ctx): Draft[] {
  const [first] = idea.units;
  const at = first!.at, para = first!.para;
  const base = { srcText: idea.units.map((u) => u.text).join(' '), at, start: 0, para, shrink: 1 };
  const bodies = idea.units.map((u) => stepBody(u.text));
  const item = (u: Unit, src: string): Item => ({ src, at: u.at });
  if (idea.mode === 'single') return [classifySingle(first!)];
  if (idea.mode === 'dates') {
    const timeline = classifyYears(idea.units, base.srcText);
    return [timeline ?? headlineDraft(first!, 'dates found but not enough to chart → headline')];
  }
  if (idea.mode === 'contrast') {
    const [a, b] = idea.units as [Unit, Unit];
    return [{ ...base, kind: 'compare', why: 'two sentences set side by side (in contrast / meanwhile) → compare', items: [],
      columns: [[{ src: a.text, at: a.at }], [{ src: b.text.replace(CONTRAST_START, ''), at: b.at }]] }];
  }
  if (idea.mode === 'change') {
    const [a, b] = idea.units as [Unit, Unit];
    const tidy = (s: string) => clean(s).replace(/^(?:we|you|i|they|it)\s+/iu, '');
    const before = /\bused to\s+(.+)/iu.exec(a.text)?.[1] ?? a.text.replace(/^before\b[,\s]*/iu, '');
    return [{ ...base, kind: 'before-after', why: '"used to … now" across two sentences describes a change → before-after', title: 'Before and after',
      items: [item(a, tidy(before)), item(b, tidy(b.text.replace(/^(?:but\s+)?(?:now|today|these days|nowadays)\b[,\s]*/iu, '')))] }];
  }
  const n = bodies.length;
  const heading = idea.heading;
  const headTitle = heading ? label(heading.text, 40, () => {}) : undefined;
  if (idea.mode === 'list') {
    const noun = idea.noun ?? (heading ? countOf(heading.text)?.noun : undefined);
    const listy = !!noun && !/^steps?$/iu.test(noun);
    const countTitle = noun ? `${n} ${noun}` : undefined;
    if (noun && isHubNoun(noun) && n >= 3 && n <= 5) {
      return [{ ...base, kind: 'hub', why: `"${noun}" introduce parts of one thing → hub`, center: { src: countOf(heading!.text)?.of ?? countTitle!, at: heading!.at }, items: idea.units.map((u, k) => item(u, bodies[k]!)) }];
    }
    const stepsLike = !listy && /\bsteps?\b|\bhow\b/iu.test(heading?.text ?? '');
    return [{ ...base, kind: stepsLike ? 'flow' : 'list', why: stepsLike ? 'numbered steps → flow' : noun ? `"${noun}" introduce a list of items → list` : 'a numbered / bulleted run → list',
      title: countTitle ?? headTitle ?? `${n} points`, items: idea.units.map((u, k) => item(u, bodies[k]!.replace(/^(?:one|two|three|four|five|six|seven|eight|nine|ten|number\s+\d+|#\d+)[,:.]?\s+/iu, ''))) }];
  }
  // sequence run
  const closer = /^(?:then\s+|and\s+)?(?:the\s+)?(?:loop|cycle|process)\s+(?:repeats?|starts? again|begins again|restarts?)/iu;
  const steps = idea.units.map((u, k) => ({ u, body: bodies[k]! })).filter(({ body }) => !closer.test(body));
  const cyclic = CYCLE.test(base.srcText) && steps.length >= 3;
  const stepItems = steps.map(({ u, body }) => item(u, body));
  if (cyclic) return [{ ...base, kind: 'cycle', why: `sequence words with loop wording and ${steps.length} stages → cycle`, title: 'The loop', items: stepItems }];
  const how = /\bhow\b.*\bworks?\b|\bwork\b/iu.test(heading?.text ?? '');
  return [{ ...base, kind: 'flow', why: 'sequence words (first / then / finally) → flow', title: how ? 'How it works' : headTitle && !heading!.text.endsWith('?') ? headTitle : `${steps.length} steps`, items: stepItems }];
}

// ---------------------------------------------------------------------------------------------------------------
// Draft → diagram spec
// ---------------------------------------------------------------------------------------------------------------

const ICON_KINDS = new Set<DiagramKind>(['flow', 'cycle', 'hub', 'timeline', 'list', 'funnel', 'tree', 'venn']);

function specOf(d: Draft, duration: number, ctx: Ctx, mark: () => void): DiagramSpec {
  const lim = DIAGRAM_LIMITS[d.kind];
  const cap = Math.max(8, Math.floor(lim.labelChars * d.shrink));
  const fit = (s: string, limit = cap) => label(s, limit, mark);
  const suffix = d.part ? ` (${d.part[0]}/${d.part[1]})` : '';
  let last = -1;
  // cues follow the narration but stay at least 0.2 s apart, inside the scene
  const cueOf = (item: Item) => { last = Math.min(duration * 0.85, Math.max(last < 0 ? 0 : last + 0.2, (ctx.fr(item.at) - d.start) / STORYBOARD_FPS)); return Math.round(last * 1000) / 1000; };
  const make = (item: Item, withCue = true) => {
    const text = fit(item.src);
    const icon = ICON_KINDS.has(d.kind) ? iconForLabel(text) : undefined;
    return { label: text, ...(icon && { icon }), ...(item.note && { note: item.note.slice(0, 80) }), ...(item.value !== undefined && { value: item.value }),
      ...(item.good !== undefined && { good: item.good }), ...(withCue && { cue: cueOf(item) }) };
  };
  const title = d.title ? { title: label(d.title, 40 - suffix.length, mark) + suffix } : {};
  // the key word of a headline is set in the accent colour
  const accented = (text: string) => {
    const i = d.accent ? text.toLowerCase().indexOf(d.accent.toLowerCase()) : -1;
    return i < 0 || text.includes('*') ? text : `${text.slice(0, i)}*${text.slice(i, i + d.accent!.length)}*${text.slice(i + d.accent!.length)}`;
  };
  switch (d.kind) {
    case 'headline': return { kind: 'headline', title: accented(label(d.title ?? d.srcText, Math.max(24, Math.floor(84 * d.shrink)), mark)), items: [] };
    case 'scene': {
      const text = label(d.title ?? d.srcText, 60, mark);
      return { kind: 'scene', ...(d.cta ? { items: [{ label: text }] } : { title: accented(text), items: [] }), character: d.character!, ...(d.prop && { prop: d.prop }) };
    }
    case 'stat': return { kind: 'stat', items: [make(d.items[0]!, false)], ...(d.unit && { unit: d.unit }), ...(d.prefix && { prefix: d.prefix }) };
    case 'compare': {
      const cols = d.columns!;
      return { kind: 'compare', items: [], columns: [cols[0].map((it) => make(it)), cols[1].map((it) => make(it))],
        ...(d.columnTitles && { columnTitles: d.columnTitles }) };
    }
    case 'hub': case 'tree': case 'venn': {
      const c = d.center!;
      const center = { ...make(c, false), label: fit(c.src + (d.kind === 'venn' ? '' : suffix), cap) };
      return { kind: d.kind, items: d.items.map((it) => make(it)), center };
    }
    default: return { kind: d.kind, ...title, items: d.items.map((it) => make(it)) };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Rhythm: splitting, alternatives, timing
// ---------------------------------------------------------------------------------------------------------------

let groupSeq = 0;
function splitAt(d: Draft, idx: number[], ctx: Ctx): Draft[] {
  const bounds = [0, ...idx, d.items.length];
  const group = d.group ?? ++groupSeq;
  return bounds.slice(0, -1).map((from, k) => {
    const items = d.items.slice(from, bounds[k + 1]);
    return { ...d, items, group, part: [k + 1, bounds.length - 1] as [number, number], hook: k ? false : d.hook,
      at: k ? items[0]!.at : d.at, start: k ? ctx.fr(items[0]!.at) : d.start, why: k ? d.why : d.why };
  });
}

/** Even chunk boundaries for n items into pieces of at most `max` (and at least `min`) items. */
function chunkBounds(n: number, min: number, max: number): number[] {
  let k = Math.ceil(n / max);
  while (k > 1 && Math.floor(n / k) < min) k--;
  const out: number[] = []; let at = 0;
  for (let j = 0; j < k - 1; j++) { at += Math.floor(n / k) + (j < n % k ? 1 : 0); out.push(at); }
  return out;
}

const splittable = (d: Draft) => !d.part && !!d.items.length && d.kind !== 'compare' && d.kind !== 'stat' && d.items.length >= 2 * DIAGRAM_LIMITS[d.kind].min;

function alternative(d: Draft): Draft | undefined {
  const why = `${d.why}; switched from ${d.kind} so the same layout is not repeated`;
  const keep = { ...d, why };
  switch (d.kind) {
    case 'flow': case 'cycle': case 'funnel': return d.items.length >= 2 ? { ...keep, kind: 'list' } : undefined;
    case 'list': return d.items.length >= 2 ? { ...keep, kind: 'flow' } : undefined;
    case 'hub': return { ...keep, kind: 'list', title: d.title ?? d.center?.src, center: undefined };
    case 'tree': return d.items.length >= 3 && d.items.length <= 5 ? { ...keep, kind: 'hub' } : { ...keep, kind: 'list', title: d.center?.src, center: undefined };
    case 'timeline': return { ...keep, kind: 'list', items: d.items.map((it) => ({ ...it, src: `${it.note}: ${it.src}`, note: undefined })) };
    case 'compare': {
      const cols = d.columns!;
      if (cols[0].length === 1 && cols[1].length === 1) return { ...keep, kind: 'before-after', columns: undefined, columnTitles: undefined, title: 'Before and after', items: [{ ...cols[0][0]!, good: undefined }, { ...cols[1][0]!, good: undefined }] };
      return undefined;
    }
    case 'before-after': return { ...keep, kind: 'compare', title: undefined, items: [], columns: [[d.items[0]!], [d.items[1]!]] };
    case 'venn': return { ...keep, kind: 'compare', items: [], center: undefined, columns: [[d.items[0]!], [d.items[1]!]] };
    case 'stat': return { ...headlineDraft({ text: d.srcText, at: d.at, para: d.para }, d.why), why, start: d.start, cta: d.cta, group: d.group };
    case 'headline': return d.stat ? { ...keep, kind: 'stat', items: [d.stat], title: undefined } : undefined;
    case 'scene': return { ...keep, kind: 'headline', character: undefined, prop: undefined };
  }
}

function settle(drafts: Draft[], total: number): void {
  for (let i = 0; i < drafts.length - 1; i++) {
    const dur = drafts[i + 1]!.start - drafts[i]!.start;
    if (dur >= 60) continue;
    const need = 60 - dur;
    const after = (drafts[i + 2]?.start ?? total) - (drafts[i + 1]!.start + need);
    if (after >= 60) drafts[i + 1]!.start += need;
  }
  // a short last scene borrows from the one before it
  for (let i = drafts.length - 1; i > 0; i--) {
    const dur = (drafts[i + 1]?.start ?? total) - drafts[i]!.start;
    const need = 60 - dur;
    if (need > 0 && drafts[i]!.start - drafts[i - 1]!.start - need >= 60) drafts[i]!.start -= need;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// planScript
// ---------------------------------------------------------------------------------------------------------------

/** Generate an editable storyboard of motion-graphics diagrams, one scene per idea, without opening or changing a project. */
export function planScript(script: unknown, options: unknown = {}) {
  if (typeof script !== 'string' || !script.trim() || script.length > 20000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(script)) {
    throw new FrameError('E_INPUT', 'script must be non-empty plain text of at most 20,000 characters');
  }
  const parsed = optionsSchema.parse(options);
  if (!parsed.ok) throw new FrameError('E_INPUT', parsed.issues.map(({ path, msg }) => `${path}: ${msg}`).join('; '));
  const { wpm, narration, theme, characters } = parsed.value;
  const units = splitScript(script);
  const content = words(units.map((unit) => unit.text.replace(sequence, '')).join(' '));
  if (!content.some((word) => /\p{L}/u.test(word) && !vague.test(word))) {
    throw new FrameError('E_INPUT', 'script has no clear subject or action for the supported templates; add explicit content or author a storyboard');
  }
  units.forEach((unit, n) => {
    if (!words(unit.text.replace(sequence, '')).some((word) => /\p{L}/u.test(word) && !vague.test(word))) {
      throw new FrameError('E_INPUT', `passage ${n + 1} has no clear subject or action; make that passage explicit`);
    }
  });

  const ctx: Ctx = { wpm, fr: (w) => Math.round(w * 60 * STORYBOARD_FPS / wpm) };
  const totalWords = units.reduce((a, unit) => a + unit.words, 0);
  const total = ctx.fr(totalWords);
  const ideas = groupIdeas(units);
  const warnings = ['Timing is estimated from speaking pace, without speech alignment.'];
  const lastUnit = units.at(-1)!;

  // 1. ideas → drafts (the first idea opens with a hook, a final call to action is its own headline)
  let drafts: Draft[] = [];
  ideas.forEach((idea, n) => {
    const made = ideaDraft(idea, ctx);
    for (const d of made) d.start = ctx.fr(idea.heading && n > 0 ? idea.heading.at : d.at);
    if (n === 0) {
      const [firstUnit] = idea.units;
      if (idea.mode === 'single') { drafts.push(headlineDraft(firstUnit!, 'the first sentence is the hook → headline', { hook: true, start: 0 })); return; }
      if (idea.heading) {
        drafts.push(headlineDraft(idea.heading, 'the opening line is the hook → headline', { hook: true, start: 0 }));
        for (const d of made) d.start = ctx.fr(idea.units[0]!.at);
      } else {
        const span = ctx.fr(idea.units.at(-1)!.at + idea.units.at(-1)!.words) - ctx.fr(firstUnit!.at);
        if (span >= 120) {
          const hookText = made[0]!.kind === 'compare' ? 'The difference' : made[0]!.kind === 'timeline' || made[0]!.kind === 'before-after' ? 'How it changed' : 'How it works';
          drafts.push(headlineDraft({ text: hookText, at: firstUnit!.at, para: firstUnit!.para }, 'a multi-sentence opening gets a short generated hook → headline', { hook: true, start: 0, srcText: idea.units.map((u) => u.text).join(' ') }));
          for (const d of made) d.start += 60;
        } else warnings.push('The opening idea is too short to afford a separate hook scene; it opens the reel instead.');
      }
    } else if (idea.mode === 'single' && idea.units[0] === lastUnit && CTA.test(lastUnit.text)) {
      drafts.push(headlineDraft(lastUnit, 'the last line is a call to action → headline', { cta: true, start: ctx.fr(lastUnit.at) }));
      return;
    }
    drafts.push(...made);
  });
  if (drafts.length) drafts[0]!.start = 0;
  // an idea that only ever contained the hook keeps the hook's own timing
  drafts = drafts.flatMap((d) => {
    const lim = DIAGRAM_LIMITS[d.kind];
    if (d.items.length <= lim.max || d.kind === 'compare') return [d];
    return splitAt(d, chunkBounds(d.items.length, lim.min, lim.max), ctx);
  });

  // 2. no scene longer than 9 s: split at an item boundary near the middle
  for (let pass = 0; pass < 3; pass++) {
    const out: Draft[] = [];
    let changed = false;
    drafts.forEach((d, i) => {
      const end = drafts[i + 1]?.start ?? total;
      if (end - d.start <= 270 || !splittable(d)) { out.push(d); return; }
      const lim = DIAGRAM_LIMITS[d.kind];
      const middle = (d.start + end) / 2;
      let best = -1;
      for (let k = lim.min; k <= d.items.length - lim.min; k++) if (best < 0 || Math.abs(ctx.fr(d.items[k]!.at) - middle) < Math.abs(ctx.fr(d.items[best]!.at) - middle)) best = k;
      if (best < 0) { out.push(d); return; }
      out.push(...splitAt(d, [best], ctx)); changed = true;
    });
    drafts = out;
    if (!changed) break;
  }

  // 2b. people: a headline whose words carry a gesture or a feeling becomes an animated character, at most one scene in three
  if (characters) {
    let lastScene = -3;
    drafts.forEach((d, i) => {
      if (d.kind !== 'headline' || i - lastScene < 3) return;
      const found = actionForText(d.srcText);
      const action = found ?? (d.cta ? 'wave' : undefined);
      if (!action) return;
      const prop = propForText(d.srcText);
      const act = prop && HOLDABLE.has(prop) && (action === 'present' || action === 'explain' || action === 'point') ? 'hold' : action;
      drafts[i] = { ...d, kind: 'scene', character: { action: act, side: i % 2 ? 'left' : 'right' }, ...(prop && { prop }),
        why: `${d.why}; ${found ? 'its words suggest' : 'a call to action gets'} a person who ${act === 'hold' ? 'holds the object' : act === 'stressed' ? 'looks stressed' : `${act}s`} → animated character${prop ? ` with a ${prop}` : ''}` };
      lastScene = i;
    });
  }

  // 3. variety: never the same layout twice in a row
  for (let i = 1; i < drafts.length; i++) {
    const prev = drafts[i - 1]!, cur = drafts[i]!;
    if (cur.kind !== prev.kind || (cur.group !== undefined && cur.group === prev.group)) continue;
    const alt = alternative(cur);
    if (!alt) continue;
    const siblings = cur.group === undefined ? [i] : drafts.map((d, j) => (d.group === cur.group ? j : -1)).filter((j) => j >= 0);
    for (const j of siblings) drafts[j] = j === i ? alt : { ...(alternative(drafts[j]!) ?? drafts[j]!), start: drafts[j]!.start };
  }

  // 4. compile, run the graphics critic, repair density and wordiness (at most two passes)
  const assemble = () => {
    settle(drafts, total);
    if (drafts.length > 16) throw new FrameError('E_RANGE', 'script requires more than 16 scenes; shorten it or split it into multiple storyboards');
    const excerpts: number[] = [];
    const scenes = drafts.map((d, i): Scene => {
      const frames = Math.max(6, (drafts[i + 1]?.start ?? total) - d.start);
      if (frames > 1800) throw new FrameError('E_RANGE', `scene ${i + 1} exceeds 60 seconds at ${wpm} WPM; split or shorten that passage`);
      let shortened = false;
      const mark = () => { shortened = true; };
      let spec = specOf(d, frames / STORYBOARD_FPS, ctx, mark);
      const valid = validateDiagram(spec);
      if (!valid.ok) {
        d.why = `${d.why}; ${d.kind} did not fit its limits (${valid.errors[0]}) → headline`;
        Object.assign(d, headlineDraft({ text: d.srcText, at: d.at, para: d.para }, d.why), { start: d.start, cta: d.cta, hook: d.hook, group: undefined, part: undefined, kind: 'headline' as const });
        spec = specOf(d, frames / STORYBOARD_FPS, ctx, mark);
      }
      if (shortened) excerpts.push(i + 1);
      const transition = i > 0 && (d.cta || d.para !== drafts[i - 1]!.para) ? 'fade' as const : 'cut' as const;
      return { frames, transition, template: 'diagram', diagram: spec, theme } as Scene;
    });
    const storyboard: Storyboard = { v: 1, script, narration, scenes };
    return { storyboard, compiled: compileStoryboard(storyboard), excerpts };
  };
  let built = assemble();
  let critic = critiqueSequence(built.compiled.scenes.map((s) => s.spec));
  for (let pass = 0; pass < 2; pass++) {
    const fixes = critic.findings.filter((f) => f.severity === 'fix' && f.scene !== undefined && (f.code === 'density' || f.code === 'wordy'));
    if (!fixes.length) break;
    const touched = new Set<Draft>();
    const next: Draft[] = [];
    let changed = false;
    drafts.forEach((d, i) => {
      const mine = fixes.filter((f) => f.scene === i);
      if (!mine.length || touched.has(d)) { next.push(d); return; }
      if (mine.some((f) => f.code === 'density') && splittable(d)) {
        const mid = Math.floor(d.items.length / 2);
        const parts = splitAt(d, [mid], ctx);
        const end = drafts[i + 1]?.start ?? total;
        if (parts[1]!.start - parts[0]!.start >= 60 && end - parts[1]!.start >= 60) { next.push(...parts); changed = true; return; }
      }
      if (mine.some((f) => f.code === 'wordy') && d.shrink > 0.7) { d.shrink = 0.7; changed = true; }
      next.push(d);
    });
    if (!changed) break;
    drafts = next;
    built = assemble();
    critic = critiqueSequence(built.compiled.scenes.map((s) => s.spec));
  }
  for (const n of built.excerpts) warnings.push(`Scene ${n}: on-screen labels are excerpts. The script is preserved.`);
  warnings.push(`Graphics critic: score ${critic.score}/100, ${critic.findings.length} finding${critic.findings.length === 1 ? '' : 's'} left.`);
  for (const f of critic.findings.slice(0, 12)) warnings.push(`Critic${f.scene !== undefined ? ` scene ${f.scene + 1}` : ''} [${f.code}, ${f.severity}]: ${f.msg}. ${f.fix}`);
  if (critic.findings.length > 12) warnings.push(`…and ${critic.findings.length - 12} more critic findings.`);

  const decisions = drafts.map((d, i) => ({ scene: i + 1, kind: d.kind, why: d.why }));
  return { storyboard: built.storyboard, frames: total, warnings, decisions, critic: { score: critic.score, findings: critic.findings } };
}

/**
 * Caption compiler: timeline words -> animated ASS events.
 * Uses measured glyph widths, phrase-aware line breaking, safe-zone clamping,
 * and zero-reflow active-word highlighting.
 */
import type { Captions, SceneEntry, Timeline, TlWord } from '../../core/src/index.ts';
import { AssDoc, tagColor, escapeText, ms } from './ass.ts';
import { canvasModule, ensureCanvasFont } from './vector.ts';
import { resolveFont } from './fonts.ts';
import { transliterateWord, hasDevanagari } from '../../speech/src/hinglish.ts';

export interface CaptionPage {
  words: TlWord[];
  s: number;
  e: number;
}

export interface CaptionLayout {
  x: number;
  y: number;
  size: number;
  maxChars: number;
  maxWidthPx: number;
}

export interface CaptionLayoutOptions {
  safeTop?: number;
  safeBottom?: number;
  reservePresenter?: { x: number; y: number; w: number; h: number };
  avoidZones?: { x: number; y: number; w: number; h: number }[];
}

/** Collect foreground graphic boxes from timeline scenes so captions never relocate on top of upper graphics. */
export function sceneCaptionAvoidZones(tl: Timeline): { x: number; y: number; w: number; h: number }[] {
  return (tl.scenes ?? []).flatMap((s) =>
    s.spec.layers
      .filter((l) => l.kind !== 'video' && (l.w < 0.96 || l.h < 0.96))
      .map((l) => ({ x: l.x, y: l.y, w: l.w, h: l.h })),
  );
}

export function captionLayout(c: Captions, w: number, h: number, opts: CaptionLayoutOptions = {}): CaptionLayout {
  const portrait = h > w * 1.2;
  const square = !portrait && h > w * 0.9;
  const base = portrait ? w * 0.076 : square ? w * 0.068 : h * 0.062;
  const size = Math.round(base * c.size);
  // Use the same conservative two-line extent as scene validation and collision checks.
  const halfH = size * (c.style === 'kinetic' ? 1.6 : 1.4);
  const safeTop = (opts.safeTop ?? (portrait ? 0.08 : 0.06)) * h;
  const safeBottom = (opts.safeBottom ?? (portrait ? 0.21 : 0.12)) * h;

  let y = c.y !== undefined
    ? h * c.y
    : c.pos === 'upper'
      ? h * (portrait ? 0.22 : 0.16)
      : c.pos === 'middle'
        ? h * 0.5
        : h * (portrait ? 0.70 : 0.84);

  // Clamp within platform safe zones
  y = Math.max(safeTop + halfH, Math.min(h - safeBottom - halfH, y));

  const hitsZone = (cy: number) =>
    (opts.avoidZones ?? []).some((z) => {
      const zTop = (z.y - z.h / 2) * h;
      const zBot = (z.y + z.h / 2) * h;
      return cy + halfH > zTop && cy - halfH < zBot;
    });

  // Avoid reserved presenter region if provided (without jumping over active graphic overlays).
  // An explicit `y` is an authored placement decision and is only clamped to the safe area.
  if (opts.reservePresenter && c.y === undefined) {
    const rp = opts.reservePresenter;
    const rpTop = (rp.y - rp.h / 2) * h;
    const rpBot = (rp.y + rp.h / 2) * h;
    if (y + halfH > rpTop && y - halfH < rpBot) {
      const above = rpTop - halfH - 12;
      const below = rpBot + halfH + 12;
      const aboveOk = above >= safeTop + halfH && !hitsZone(above);
      const belowLimit = opts.avoidZones?.length && c.pos === 'lower' ? Math.max(h - safeBottom - halfH, h * 0.84 - halfH) : h - safeBottom - halfH;
      const belowOk = below <= belowLimit && !hitsZone(below);
      if (c.pos === 'lower') {
        if (belowOk) y = below;
        else if (aboveOk) y = above;
      } else {
        if (aboveOk) y = above;
        else if (belowOk) y = below;
      }
    }
  }

  return {
    x: w / 2,
    y,
    size,
    maxChars: portrait ? 16 : square ? 20 : 34,
    maxWidthPx: Math.round(w * (portrait ? 0.72 : 0.68)),
  };
}

export function makeWidthMeasurer(font: string, size: number, weight = 700): (text: string) => number {
  try {
    const { createCanvas } = canvasModule();
    // Register the face before the first lookup: the canvas caches whatever a family resolves to on first use,
    // so measuring an unregistered "Segoe UI Semibold" pinned a condensed fallback that the captions were then drawn in.
    const f = resolveFont(font);
    if (f.file && f.name === font) ensureCanvasFont(f.name, f.file);
    const ctx = createCanvas(1, 1).getContext('2d');
    ctx.font = `${weight} ${size}px "${font}"`;
    return (text: string) => ctx.measureText(text).width;
  } catch {
    return (text: string) => text.length * size * 0.56;
  }
}

const FILLER = /^(um+|uh+|erm|er|ah|hmm+|mm+|uhm)$/i;
const SHORT_FUNC = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'is', 'at', 'by', 'with']);
/** Words a caption page or line should not end on: they lean on the next word, so a break after them reads as a stall. */
const DANGLING = new Set([...SHORT_FUNC, 'but', 'into', 'onto', 'from', 'as', 'that', 'than', 'if', 'so', 'because', 'their', 'our', 'your', 'my',
  'his', 'her', 'its', 'this', 'these', 'those', 'could', 'can', 'will', 'would', 'should', 'are', 'was', 'were', 'be', 'not', 'no', 'very', 'about',
  // A subject pronoun or a modifier that opens a clause: "click on the button you | have to fix it" reads as a stall.
  'you', 'we', 'they', 'i', 'he', 'she', 'it', 'next', 'just', 'also', 'then', 'have', 'has', 'had', 'do', 'does']);
const bareWord = (w: string) => w.replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}']+$/gu, '');
/** True when breaking between a and b would split a unit a reader holds together: a multi-word name or an authored emphasis phrase. */
function boundPair(a: string, b: string, c: Captions): boolean {
  if (/[.!?,;:]$/.test(a)) return false;
  const x = bareWord(a), y = bareWord(b);
  if (!x || !y) return false;
  const phrase = `${x} ${y}`.toLowerCase();
  if (c.emphasisWords?.some((ew) => ` ${ew.toLowerCase()} `.includes(` ${phrase} `))) return true;
  const cap = (t: string) => /^\p{Lu}/u.test(t) && !['I', 'A'].includes(t);
  if (cap(x) && cap(y)) return true; // Kyber Galaxy, New York
  if (/^\d[\d,.]*$/.test(x) && /^\p{L}/u.test(y) && y.length <= 8) return true; // 8 feet, 3 days
  return false;
}
/**
 * Where to end a page that is full: walk back from the end to the latest boundary that neither strands a leaning word
 * nor splits a bound pair, keeping at least two words on the page. Returns the number of words to keep on the page.
 */
function pageBreak(cur: TlWord[], next: TlWord | undefined, c: Captions): number {
  for (let j = cur.length; j >= 2; j--) {
    const last = cur[j - 1]!.w, after = j < cur.length ? cur[j]!.w : next?.w;
    if (DANGLING.has(bareWord(last).toLowerCase())) continue;
    if (after !== undefined && boundPair(last, after, c)) continue;
    return j;
  }
  return cur.length;
}
const normFix = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}']/gu, '');
const replaceTokenCore = (token: string, rep: string) => {
  const m = /^([^\p{L}\p{M}\p{N}']*)(.*?)([^\p{L}\p{M}\p{N}']*)$/u.exec(token);
  return m && m[2] ? `${m[1]}${rep}${m[3]}` : rep;
};

/** Apply single-word and multi-word caption fixes cleanly before pagination so line widths and page timing stay exact. */
export function applyCaptionFixes(words: TlWord[], fix: [string, string][]): TlWord[] {
  if (!fix.length || !words.length) return words;
  let cur = words.map((w) => ({ ...w }));
  for (const [findRaw, repRaw] of fix) {
    const findParts = findRaw.trim().split(/\s+/).filter(Boolean);
    if (!findParts.length) continue;
    const findNorms = findParts.map(normFix).filter(Boolean);
    if (!findNorms.length) continue;
    const repParts = repRaw.trim().split(/\s+/).filter(Boolean);
    const rawSingleLower = findParts.length === 1 ? findParts[0]!.toLowerCase() : '';
    const matchesSlice = (slice: TlWord[]) => {
      if (slice.length !== findNorms.length) return false;
      if (slice.length === 1) {
        const w = slice[0]!;
        const outer = w.w.replace(/^[^\p{L}\p{M}\p{N}']+|[^\p{L}\p{M}\p{N}']+$/gu, '').toLowerCase();
        return normFix(w.w) === findNorms[0] || outer === rawSingleLower;
      }
      return slice.every((w, j) => normFix(w.w) === findNorms[j]);
    };
    const next: TlWord[] = [];
    for (let i = 0; i < cur.length; ) {
      const slice = cur.slice(i, i + findNorms.length);
      if (matchesSlice(slice)) {
        const s0 = slice[0]!.s, eLast = slice.at(-1)!.e;
        const pre = (/^([^\p{L}\p{M}\p{N}']*)/u.exec(slice[0]!.w)?.[1]) ?? '';
        const post = (/([^\p{L}\p{M}\p{N}']*)$/u.exec(slice.at(-1)!.w)?.[1]) ?? '';
        if (!repParts.length) { i += findNorms.length; continue; }
        if (repParts.length === slice.length) {
          repParts.forEach((rp, j) => {
            const text = `${j === 0 ? pre : ''}${rp}${j === repParts.length - 1 ? post : ''}`;
            next.push({ ...slice[j]!, w: text });
          });
        } else {
          const totalDur = Math.max(0.05 * repParts.length, eLast - s0);
          const weights = repParts.map((rp) => Math.max(1, rp.length));
          const sumW = weights.reduce((a, b) => a + b, 0);
          let cursor = s0;
          repParts.forEach((rp, j) => {
            const span = j === repParts.length - 1 ? Math.max(0.04, eLast - cursor) : totalDur * (weights[j]! / sumW);
            const end = j === repParts.length - 1 ? Math.max(cursor + 0.04, eLast) : cursor + span;
            const text = `${j === 0 ? pre : ''}${rp}${j === repParts.length - 1 ? post : ''}`;
            next.push({ ...slice[0]!, w: text, s: cursor, e: end });
            cursor = end;
          });
        }
        i += findNorms.length;
      } else {
        next.push(cur[i]!);
        i++;
      }
    }
    cur = next;
  }
  return cur;
}

export function displayWord(w: string, c: Captions): string {
  let t = w;
  for (const [find, rep] of c.fix) {
    if (find.trim().includes(' ')) continue;
    const fNorm = normFix(find);
    const outer = t.replace(/^[^\p{L}\p{M}\p{N}']+|[^\p{L}\p{M}\p{N}']+$/gu, '').toLowerCase();
    if ((fNorm && normFix(t) === fNorm) || outer === find.trim().toLowerCase()) t = replaceTokenCore(t, rep);
  }
  if (c.script === 'latin' && hasDevanagari(t)) t = transliterateWord(t);
  t = t.replace(/^[,;:]+|[,;:]+$/g, '');
  return c.upper ? t.toLocaleUpperCase() : t;
}

/** Group words into short caption pages (break on pauses, punctuation, measured width). */
const SPEAKER_COLORS = ['#FFFFFF', '#60A5FA', '#34D399', '#F472B6', '#FBBF24', '#A78BFA'];
function speakerIndex(sp?: string): number {
  if (!sp) return -1;
  const m = /(\d+)$/.exec(sp);
  return m ? Math.max(0, parseInt(m[1]!, 10)) : Math.abs([...sp].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 0));
}
function speakerHex(sp: string | undefined, c: Captions): string {
  if (!c.speakerColors || !sp) return c.color;
  const idx = speakerIndex(sp);
  if (idx === 0) return c.color;
  return SPEAKER_COLORS[idx % SPEAKER_COLORS.length]!;
}
function speakerPrefix(words: TlWord[], c: Captions): string {
  if (!c.speakerLabels) return '';
  const sp = words.find((w) => w.speaker)?.speaker;
  if (!sp) return '';
  const idx = speakerIndex(sp);
  return `[S${idx >= 0 ? idx + 1 : sp}] `;
}

export function paginate(
  words: TlWord[],
  c: Captions,
  maxChars: number,
  measure?: (text: string) => number,
  maxWidthPx?: number,
): CaptionPage[] {
  const fixedWords = applyCaptionFixes(words, c.fix);
  const cNoFix: Captions = { ...c, fix: [] };
  const pages: CaptionPage[] = [];
  let cur: TlWord[] = [];
  let chars = 0;
  const flush = () => {
    if (cur.length) pages.push({ words: cur, s: cur[0]!.s, e: cur[cur.length - 1]!.e });
    cur = [];
    chars = 0;
  };
  for (let i = 0; i < fixedWords.length; i++) {
    const w = fixedWords[i]!;
    if (FILLER.test(w.w.replace(/[^\w]/g, ''))) continue;
    const disp = displayWord(w.w, cNoFix);
    const len = disp.length;
    const prev = cur[cur.length - 1];
    const nextToks = [...cur.map((x) => displayWord(x.w, cNoFix)), disp];
    const tooWide = measure && maxWidthPx
      ? measure(nextToks.join(' ')) > maxWidthPx * 1.9
      : chars + len + 1 > maxChars * 2;
    const speakerTurn = (c.speakerColors || c.speakerLabels) && prev?.speaker && w.speaker && prev.speaker !== w.speaker;
    const full = cur.length >= c.maxWords || tooWide || (cur.length > 0 && w.s - cur[0]!.s > 2.6);
    if (cur.length && (speakerTurn || (prev && w.s - prev.e > 0.45))) flush();
    else if (cur.length && full) {
      // A full page breaks at the nearest natural phrase boundary, carrying the tail into the next page.
      const keep = pageBreak(cur, w, c);
      const carry = cur.slice(keep);
      cur = cur.slice(0, keep);
      flush();
      cur = carry;
      chars = carry.reduce((n, x) => n + displayWord(x.w, cNoFix).length + 1, 0);
    }
    cur.push(w);
    chars += len + 1;
    if (/[.!?,;:।]$/.test(w.w) && cur.length >= Math.min(2, c.maxWords)) flush();
  }
  flush();
  // A page of two or more words on screen for under 0.3 s cannot be read: it joins a neighbour that has the room
  // (the word limit gives way here; the width limit does not).
  const fits = (ws: TlWord[]) => {
    const t = ws.map((x) => displayWord(x.w, cNoFix)).join(' ');
    return measure && maxWidthPx ? measure(t) <= maxWidthPx * 1.9 : t.length <= maxChars * 2;
  };
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i]!, next = pages[i + 1], prev = pages[i - 1];
    const shown = (next ? Math.min(next.s, p.e + 0.6) : p.e + 0.5) - p.s;
    if (p.words.length < 2 || shown >= 0.3) continue;
    if (next && fits([...p.words, ...next.words])) { next.words = [...p.words, ...next.words]; next.s = p.s; pages.splice(i--, 1); }
    else if (prev && fits([...prev.words, ...p.words])) { prev.words = [...prev.words, ...p.words]; prev.e = p.e; pages.splice(i--, 1); }
    else if (prev && prev.words.length > 1) {
      // Too wide to join whole ("comes up on GitHub." said in a quarter second after a pause): it takes the last words
      // of the page before, the fewest that start it early enough to be read.
      const end = next ? next.s : p.e + 0.5;
      for (let k = 1; k < prev.words.length; k++) {
        const ws = [...prev.words.slice(-k), ...p.words];
        if (!fits(ws) || end - ws[0]!.s < 0.3) continue;
        prev.words = prev.words.slice(0, -k); prev.e = prev.words.at(-1)!.e;
        p.words = ws; p.s = ws[0]!.s;
        break;
      }
    }
  }
  for (let i = 0; i < pages.length; i++) {
    const next = pages[i + 1];
    const p = pages[i]!;
    p.e = next ? Math.min(next.s, p.e + 0.6) : p.e + 0.5;
  }
  return pages;
}

const EMPH_LEXICON = new Set(['never', 'always', 'free', 'stop', 'secret', 'best', 'worst', 'zero', 'only', 'every', 'guide']);
function isEmphasizedWord(raw: string, c: Captions): boolean {
  if (!c.emphasis) return false;
  const clean = normFix(raw);
  if (!clean) return false;
  if (c.emphasisWords?.some((ew) => ew.toLowerCase().split(/\s+/).some((tok) => normFix(tok) === clean))) return true;
  if (/\d/.test(clean) || /!$/.test(raw)) return true;
  if (/^[A-Z]{3,}$/.test(raw.replace(/[^A-Za-z]/g, '')) && raw.replace(/[^A-Za-z]/g, '').length >= 3) return true;
  return EMPH_LEXICON.has(clean);
}

/** One caption word as the canvas engine draws it: its display text, whether it is emphasised, and the font it is set in. */
export interface CaptionWord { text: string; emphasized: boolean; font: string }

/** Emphasis words take `emphasisFont` (canvas engine); every other word keeps the caption font. */
export function captionPageWords(words: TlWord[], c: Captions): CaptionWord[] {
  const base = resolveFont(c.font ?? 'heavy').name;
  const emph = c.emphasisFont ? resolveFont(c.emphasisFont).name : base;
  const cNoFix: Captions = { ...c, fix: [] };
  return words.map((wd) => {
    const emphasized = c.emphasis && isEmphasizedWord(wd.w, c);
    return { text: displayWord(wd.w, cNoFix), emphasized, font: emphasized ? emph : base };
  });
}

function lineBreak(tokens: string[], rawWords: string[], maxWidthPx: number, measure: (t: string) => number): number | undefined {
  if (tokens.length < 2) return undefined;
  const full = tokens.join(' ');
  if (measure(full) <= maxWidthPx) return undefined;

  let best = 1;
  let bestScore = Infinity;
  for (let i = 0; i < tokens.length - 1; i++) {
    const left = tokens.slice(0, i + 1).join(' ');
    const right = tokens.slice(i + 1).join(' ');
    const w1 = measure(left);
    const w2 = measure(right);
    let penalty = Math.abs(w1 - w2);
    if (w1 > maxWidthPx) penalty += (w1 - maxWidthPx) * 3;
    if (w2 > maxWidthPx) penalty += (w2 - maxWidthPx) * 3;
    // Prefer breaking after punctuation, discourage stranding short function words at line end
    if (/[,;:।]$/.test(rawWords[i] ?? '')) penalty -= maxWidthPx * 0.25;
    if (DANGLING.has(bareWord(tokens[i] ?? '').toLowerCase())) penalty += maxWidthPx * 0.3;
    if (rawWords[i + 1] !== undefined && boundPair(rawWords[i] ?? '', rawWords[i + 1]!, {} as Captions)) penalty += maxWidthPx * 0.5;
    if (penalty < bestScore) {
      bestScore = penalty;
      best = i + 1;
    }
  }
  return best;
}

export function compileCaptions(
  doc: AssDoc,
  words: TlWord[],
  c: Captions,
  font: string,
  dur: number,
  opts: CaptionLayoutOptions = {},
): number {
  if (c.style === 'none' || !words.length) return 0;
  const L = captionLayout(c, doc.w, doc.h, opts);
  const measure = makeWidthMeasurer(font, L.size);
  const outline = c.stroke !== undefined ? Math.round(L.size * c.stroke) : Math.max(3, Math.round(L.size * 0.075));
  const boxed = c.style === 'boxed';
  doc.style({
    name: 'Cap',
    font,
    bold: true,
    size: L.size,
    color: c.style === 'karaoke' ? c.accent : c.color,
    outline: boxed ? '#111111' : '#000000',
    back: '#000000',
    outlineW: boxed ? Math.round(L.size * 0.22) : outline,
    shadow: boxed || c.stroke === 0 ? 0 : Math.round(L.size * 0.04),
    borderStyle: boxed ? 3 : 1,
    align: 5,
    spacing: c.upper ? 1 : 0,
  });
  const pages = paginate(words, c, L.maxChars, measure, L.maxWidthPx);
  const cNoFix: Captions = { ...c, fix: [] };
  const accent = tagColor(c.accent);
  const base = tagColor(c.color);
  const pos = `\\an5\\pos(${Math.round(L.x)},${Math.round(L.y)})`;
  let n = 0;
  for (const p of pages) {
    const cNoFix: Captions = { ...c, fix: [] };
    const pageSp = p.words.find((w) => w.speaker)?.speaker;
    const spCol = tagColor(speakerHex(pageSp, c));
    const prefix = speakerPrefix(p.words, c);
    const rawToks = p.words.map((w) => displayWord(w.w, cNoFix));
    const toks = prefix && rawToks.length ? [`${prefix}${rawToks[0]!}`, ...rawToks.slice(1)] : rawToks;
    const emph = p.words.map((w) => isEmphasizedWord(w.w, c));
    const br = lineBreak(toks, p.words.map((w) => w.w), L.maxWidthPx, measure);
    const join = (parts: string[]) => parts.map((t, i) => (br !== undefined && i === br ? `\\N${t}` : i === 0 ? t : ` ${t}`)).join('');
    const end = Math.min(p.e, dur);
    if (c.style === 'karaoke') {
      const parts = p.words.map((w, i) => {
        const next = p.words[i + 1];
        const k = Math.max(1, Math.round(((next ? next.s : w.e) - w.s) * 100));
        return `{\\kf${k}}${escapeText(toks[i]!)}`;
      });
      const lead = Math.max(0, Math.round((p.words[0]!.s - p.s) * 100));
      doc.add({ start: p.s, end, style: 'Cap', text: `{${pos}${c.speakerColors && pageSp ? `\\c${spCol}` : ''}\\fad(60,60)}${lead ? `{\\k${lead}}` : ''}${join(parts)}`, layer: 2 });
      n++;
      continue;
    }
    if (c.style === 'clean' || boxed) {
      const parts = toks.map((t, j) => (emph[j] ? `{\\c${accent}}${escapeText(t)}{\\c${spCol}}` : escapeText(t)));
      doc.add({ start: p.s, end, style: 'Cap', text: `{${pos}${c.speakerColors && pageSp ? `\\c${spCol}` : ''}\\fad(70,70)}${join(parts)}`, layer: 2 });
      n++;
      continue;
    }
    // kinetic: zero-reflow active-word emphasis (no inline font scaling that shifts neighboring words)
    p.words.forEach((w, i) => {
      const s = i === 0 ? p.s : w.s;
      const e = i === p.words.length - 1 ? end : p.words[i + 1]!.s;
      if (e <= s) return;
      const fadeIn = i === 0 ? 70 : 0;
      const fadeOut = i === p.words.length - 1 ? 70 : 0;
      const enter = fadeIn || fadeOut ? `\\fad(${fadeIn},${fadeOut})` : '';
      const parts = toks.map((t, j) =>
        j === i
          ? `{\\c${accent}\\bord${outline + (emph[j] ? 3 : 2)}\\t(0,${ms(0.12)},\\bord${outline})}${escapeText(t)}{\\c${spCol}\\bord${outline}}`
          : emph[j]
            ? `{\\c${accent}}${escapeText(t)}{\\c${spCol}}`
            : escapeText(t),
      );
      doc.add({ start: s, end: e, style: 'Cap', text: `{${pos}${c.speakerColors && pageSp ? `\\c${spCol}` : ''}${enter}}${join(parts)}`, layer: 2 });
      n++;
    });
  }
  return n;
}

const lum = (hex: string) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!; };
/** Motion personalities: a choice of how words arrive, not one universal style. */
const CAPTION_MOTION: Record<NonNullable<Captions['motion']>, Record<string, unknown> | undefined> = {
  pop: { by: 'spoken', d: 0.16, e: 'out', overshoot: 0.18, from: { o: 0, s: 0.55, y: 0.12 } },
  rise: { by: 'spoken', d: 0.28, e: 'expo', from: { o: 0, y: 0.45 } },
  reveal: { by: 'spoken', d: 0.1, e: 'out', from: { o: 0.3 } },
  phrase: { by: 'line', d: 0.3, stagger: 0.06, e: 'expo', from: { o: 0, y: 0.22 } },
  none: undefined,
};

/**
 * Canvas caption engine: each caption page becomes a scene text layer whose words are locked to their spoken times
 * (layer-local word times are derived by the scene compiler from the same timeline words), with the chosen motion
 * personality, glossary fixes, emphasis words in the accent colour and an optional active-word highlight. Pages are
 * chunked into sequential scenes (≤ 24 layers each) so render units stay within their layer budget and each chunk
 * rasterizes as one cached frame sequence. Layout, safe areas and avoid zones are the same as the ASS engine's.
 */
export function captionScenes(tl: Timeline, words: TlWord[], dur: number, opts: CaptionLayoutOptions = {}): SceneEntry[] {
  const font = tl.captions.font ?? 'heavy', measureFont = resolveFont(font).name;
  const c = tl.captions;
  if (c.style === 'none' || !words.length) return [];
  const { w: W, h: H } = tl.settings;
  const L = captionLayout(c, W, H, opts);
  const pages = paginate(words, c, L.maxChars, makeWidthMeasurer(measureFont, L.size), L.maxWidthPx);
  const boxed = c.style === 'boxed';
  const motion = c.motion ?? (c.style === 'clean' ? 'phrase' : c.style === 'karaoke' ? 'reveal' : 'pop');
  const hl = c.highlight ?? (c.style === 'karaoke' ? 'color' : 'none');
  const darkOnAccent = lum(c.accent) > 0.55;
  const highlight = hl === 'color' ? { color: c.accent } : hl === 'box' ? { box: c.accent, color: darkOnAccent ? '#0B0B0B' : '#FFFFFF' } : hl === 'scale' ? { scale: 1.12, color: c.accent } : undefined;
  const base = CAPTION_MOTION[motion];
  const lineH = L.size * 1.22, pad = boxed ? Math.round(L.size * 0.28) : 0;
  const boxW = Math.min(1, (L.maxWidthPx + pad * 2 + L.size * 0.6) / W), boxH = Math.min(0.5, (lineH * 2 + pad * 2 + L.size * 0.3) / H);
  // Outline: default heavy black stroke; `stroke` scales it, and 0 removes it for ink-on-background captions.
  const strokeOf = (s: number | undefined) => (boxed ? {} : s === 0 ? {} : { strokeColor: '#000000', strokeWidth: Math.max(2, Math.round(L.size * (s ?? 0.075))) });
  const style = { id: 'cap', color: c.color, font, size: Math.round(L.size), upper: c.upper, ...(c.tracking !== undefined && { tracking: c.tracking }), ...strokeOf(c.stroke) };
  // Per-span overrides (authored decisions such as light captions over a dark insert) get their own style.
  const ranges = (c.ranges ?? []).filter((r) => r.to > r.from);
  const rangeStyles = ranges.map((r, i) => ({ ...style, id: `cap${i + 1}`, ...(r.color && { color: r.color }), ...(r.stroke !== undefined && { strokeWidth: 0, ...strokeOf(r.stroke) }), ...(r.scale && r.scale > 1 && { size: Math.round(L.size * r.scale) }) }));
  const rangeOf = (t: number) => ranges.findIndex((r) => t >= r.from && t < r.to);
  const shadowOf = (on: boolean | undefined) => (on ? { shadow: { color: lum(c.color) > 0.5 ? '#000000A6' : '#FFFFFF59', blur: Math.round(L.size * 0.35), x: 0, y: Math.round(L.size * 0.06) } } : {});
  const out: SceneEntry[] = [];
  for (let i0 = 0; i0 < pages.length; i0 += 24) {
    const chunk = pages.slice(i0, i0 + 24);
    const t0 = Math.max(0, chunk[0]!.s - 0.02), t1 = Math.min(dur, Math.max(...chunk.map((p, k) => Math.min(pages[i0 + k + 1]?.s ?? dur, p.e + 0.35))));
    if (t1 - t0 < 0.05) continue;
    const layers = chunk.map((p, kk) => {
      const next = pages[i0 + kk + 1]?.s ?? dur;
      const end = Math.min(next, p.e + 0.35, dur);
      const pageSp = p.words.find((w) => w.speaker)?.speaker;
      const prefix = speakerPrefix(p.words, c);
      const wordsTxt = captionPageWords(p.words, c).map((wd) => (wd.emphasized ? `*${wd.text}*` : wd.text)).join(' ');
      const text = `${prefix}${wordsTxt}`;
      const pageColor = c.speakerColors && pageSp ? speakerHex(pageSp, c) : undefined;
      const ri = rangeOf(p.s), r = ri >= 0 ? ranges[ri] : undefined;
      const py = r?.y !== undefined ? Math.max(0.06, Math.min(0.94, r.y)) : L.y / H;
      // A punch line: its own size and motion (its words land one by one, larger).
      const k = r?.scale && r.scale > 1 ? r.scale : 1;
      const pageBase = r?.motion ? CAPTION_MOTION[r.motion] : base;
      const pageAnim = pageBase ? { ...pageBase, ...(highlight && pageBase.by === 'spoken' && { highlight }) } : undefined;
      return {
        id: `p${i0 + kk}`, kind: 'text', style: r ? `cap${ri + 1}` : 'cap', text, x: L.x / W, y: py, w: k > 1 ? Math.min(0.96, boxW * 1.08) : boxW, h: Math.min(0.5, boxH * k),
        start: Math.round((p.s - t0) * 1000) / 1000, end: Math.round((end - t0) * 1000) / 1000,
        wrap: true, maxLines: 2, overlap: true, ...(c.emphasis && { accentColor: r?.accent ?? c.accent }),
        ...(c.emphasisFont && { accentFont: c.emphasisFont }), ...(c.emphasis && c.emphasisBox && { accentBox: true }),
        ...(pageColor && { color: pageColor }),
        ...shadowOf(r?.shadow ?? c.shadow),
        ...(boxed && { bg: '#000000CC', pad, radius: Math.round(L.size * 0.3) }),
        ...(pageAnim && { anim: { ...pageAnim, ...(next - p.e > 0.3 && { out: { at: Math.max(0.05, end - p.s - 0.14), d: 0.14, to: { o: 0 } } }) } }),
      };
    });
    out.push({ id: `captions-${out.length + 1}`, spec: { v: 1, at: Math.round(t0 * 1000) / 1000, duration: Math.round((t1 - t0) * 1000) / 1000, z: 90, styles: [style, ...rangeStyles], layers } as never });
  }
  return out;
}

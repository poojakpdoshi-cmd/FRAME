/**
 * Diagram compiler: turns a small, declarative DiagramSpec (flow, cycle, hub, timeline, compare, stat, list, funnel,
 * tree, venn, before-after, headline) into Visual Scene content (styles, layers, camera) that the Canvas rasterizer
 * draws. Every scene gets the same professional treatment: a gradient wall with drifting glows and a faint grid,
 * depth cards with icon badges, connectors that draw on with arrowheads, sequential focus, a slow camera push and a
 * short exit fade. Layout is computed in pixels of a reference frame (1080 wide, 9:16 by default) and written as
 * frame fractions, so the output is deterministic and independent of the render size.
 */
import { ease as easeAt, FrameError, type Ease } from '../../core/src/index.ts';
import { canvasModule, ensureCanvasFont, parseAccentMarkup, wrapMeasuredText } from '../../motion/src/vector.ts';
import { resolveFont } from '../../motion/src/fonts.ts';
import { ICONS, iconFor } from '../../motion/src/icons.ts';
import { CHARACTER_ACTIONS, compileCharacter, EXPRESSIONS, type CharacterAction, type Expression } from './character.ts';
import { compileProp, PROP_NAMES, propPalette, type PropName } from './props.ts';

// ---------------------------------------------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------------------------------------------

export type DiagramKind = 'flow' | 'cycle' | 'hub' | 'timeline' | 'compare' | 'stat' | 'list' | 'funnel' | 'tree' | 'venn' | 'before-after' | 'headline' | 'scene';
/** An animated person for a `scene`: what they do, their face, a LOOKS index, and the side the content is on. */
export interface DiagramCharacter { action: CharacterAction; expression?: Expression; look?: number; side?: 'left' | 'right' }
export interface DiagramItem { label: string; icon?: string; note?: string; value?: number; good?: boolean; /** seconds into the scene this item should appear */ cue?: number }
export interface DiagramSpec {
  kind: DiagramKind; title?: string; items: DiagramItem[];
  /** hub / tree root, venn overlap label */
  center?: DiagramItem;
  /** compare columns */
  columns?: [DiagramItem[], DiagramItem[]];
  columnTitles?: [string, string]; unit?: string; prefix?: string; focus?: 'sequential' | 'none';
  /** scene: the character, and an illustrated object beside them (or in their hand for action hold) */
  character?: DiagramCharacter; prop?: PropName;
}
export interface DiagramTheme {
  bg: [string, string]; card: string; cardEdge: string; text: string; muted: string; accent: string; accent2: string;
  good: string; bad: string; headFont: string; bodyFont: string;
}
export type DiagramRatio = '9:16' | '1:1' | '16:9';
export interface DiagramContent {
  styles: { id: string; font: string; size: number; color: string }[];
  layers: Record<string, unknown>[];
  camera?: Record<string, unknown>[];
}
export interface DiagramResult { content: DiagramContent; notes: string[]; /** entrance time of each item, seconds */ cues: number[] }
export interface DiagramOptions {
  duration: number; theme?: DiagramTheme | string; ratio?: DiagramRatio; seed?: string;
  /** Scene layer cap to respect (default 32, the scene schema's limit). Storyboard fades reserve one. */
  maxLayers?: number;
}

// ---------------------------------------------------------------------------------------------------------------
// Colour helpers and themes
// ---------------------------------------------------------------------------------------------------------------

const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
const rgb = (c: string): [number, number, number] => { const n = parseInt(c.slice(1, 7), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const luminance = (c: string) => { const [r, g, b] = rgb(c); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
/** WCAG 2.x contrast ratio of two #RRGGBB colours. */
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const alpha = (c: string, a: number) => c.slice(0, 7) + hex2(a * 255);
export function mix(a: string, b: string, t: number): string {
  const p = rgb(a), q = rgb(b);
  return '#' + [0, 1, 2].map((i) => hex2(p[i]! + (q[i]! - p[i]!) * t)).join('');
}
/** The first of the theme's ink colours (or black / white) that reads on `bg` at 4.5:1. */
function readableOn(bg: string, th: DiagramTheme): string {
  const options = [th.text, '#FFFFFF', '#0B1020', th.bg[0]];
  return options.find((o) => contrast(o, bg) >= 4.5) ?? (contrast('#FFFFFF', bg) > contrast('#0B1020', bg) ? '#FFFFFF' : '#0B1020');
}

export const THEMES: Record<string, DiagramTheme> = {
  midnight: { bg: ['#0A1230', '#2B2275'], card: '#16224A', cardEdge: '#3A4C8A', text: '#F4F7FF', muted: '#B4C0E0', accent: '#2DD4BF', accent2: '#8B93FF', good: '#4ADE80', bad: '#FB7185', headFont: 'heavy', bodyFont: 'bold' },
  paper: { bg: ['#FBF7F0', '#F0E7D8'], card: '#FFFFFF', cardEdge: '#DCCFB8', text: '#1F2430', muted: '#575F73', accent: '#B23538', accent2: '#2F6F8F', good: '#1B7F46', bad: '#B42318', headFont: 'serif', bodyFont: 'semibold' },
  neon: { bg: ['#07070C', '#150B2B'], card: '#15152A', cardEdge: '#3B3470', text: '#F6F5FF', muted: '#B0AFD0', accent: '#A78BFA', accent2: '#C6F432', good: '#A3E635', bad: '#FB7185', headFont: 'heavy', bodyFont: 'bold' },
  clean: { bg: ['#FFFFFF', '#E9EEF6'], card: '#FFFFFF', cardEdge: '#CBD5E3', text: '#0F172A', muted: '#475569', accent: '#1D4ED8', accent2: '#0284C7', good: '#15803D', bad: '#B91C1C', headFont: 'heavy', bodyFont: 'semibold' },
};

/** A theme from storyboard design fields over a base theme; any override that would fall under 4.5:1 is ignored. */
export function themeFromDesign(d: { text?: string; accent?: string; accent2?: string; panel?: string; headFamily?: string; bodyFamily?: string } | undefined, base = 'midnight'): DiagramTheme {
  const b = THEMES[base] ?? THEMES.midnight!;
  if (!d) return b;
  const t: DiagramTheme = { ...b };
  const six = (v: string | undefined) => (v && /^#[0-9a-fA-F]{6}/.test(v) ? v.slice(0, 7) : undefined);
  const text = six(d.text), accent = six(d.accent), accent2 = six(d.accent2), panel = six(d.panel);
  if (text && [t.bg[0], t.bg[1], t.card].every((bg) => contrast(text, bg) >= 4.5)) t.text = text;
  if (accent && [t.bg[0], t.bg[1], t.card].every((bg) => contrast(accent, bg) >= 4.5)) t.accent = accent;
  if (accent2) t.accent2 = accent2;
  if (panel && contrast(t.text, panel) >= 4.5 && contrast(t.accent, panel) >= 4.5 && contrast(t.muted, panel) >= 4.5) t.card = panel;
  if (d.headFamily) t.headFont = d.headFamily;
  if (d.bodyFamily) t.bodyFont = d.bodyFamily;
  return t;
}

// ---------------------------------------------------------------------------------------------------------------
// Limits and validation
// ---------------------------------------------------------------------------------------------------------------

export const DIAGRAM_KINDS: readonly DiagramKind[] = ['flow', 'cycle', 'hub', 'timeline', 'compare', 'stat', 'list', 'funnel', 'tree', 'venn', 'before-after', 'headline', 'scene'];
/** Item counts and label lengths per kind, chosen so a scene stays inside the 32-layer cap and every label can fit. */
export const DIAGRAM_LIMITS: Record<DiagramKind, { min: number; max: number; labelChars: number }> = {
  flow: { min: 2, max: 6, labelChars: 48 },
  cycle: { min: 3, max: 6, labelChars: 32 },
  hub: { min: 3, max: 5, labelChars: 28 },
  timeline: { min: 3, max: 5, labelChars: 40 },
  compare: { min: 2, max: 6, labelChars: 48 },
  stat: { min: 1, max: 1, labelChars: 48 },
  list: { min: 2, max: 6, labelChars: 48 },
  funnel: { min: 3, max: 5, labelChars: 36 },
  tree: { min: 2, max: 4, labelChars: 30 },
  venn: { min: 2, max: 3, labelChars: 24 },
  'before-after': { min: 2, max: 2, labelChars: 64 },
  headline: { min: 0, max: 2, labelChars: 120 },
  scene: { min: 0, max: 1, labelChars: 60 },
};

const SPEC_KEYS = new Set(['kind', 'title', 'items', 'center', 'columns', 'columnTitles', 'unit', 'prefix', 'focus', 'character', 'prop']);
const ITEM_KEYS = new Set(['label', 'icon', 'note', 'value', 'good', 'cue']);
const CTRL = /[\x00-\x09\x0b-\x1f\x7f]/;

function checkItem(it: unknown, path: string, labelChars: number, errors: string[]): void {
  if (!it || typeof it !== 'object' || Array.isArray(it)) { errors.push(`${path}: must be an object`); return; }
  const o = it as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!ITEM_KEYS.has(k)) errors.push(`${path}.${k}: unknown field`);
  if (typeof o.label !== 'string' || !o.label.trim()) errors.push(`${path}.label: required, a non-empty string`);
  else {
    if (CTRL.test(o.label)) errors.push(`${path}.label: control characters are not allowed`);
    if (o.label.length > labelChars) errors.push(`${path}.label: ${o.label.length} characters, at most ${labelChars} for this kind`);
  }
  if (o.icon !== undefined && (typeof o.icon !== 'string' || !o.icon)) errors.push(`${path}.icon: must be a string`);
  if (o.note !== undefined && (typeof o.note !== 'string' || o.note.length > 80 || CTRL.test(o.note))) errors.push(`${path}.note: a string of at most 80 characters`);
  if (o.value !== undefined && (typeof o.value !== 'number' || !Number.isFinite(o.value))) errors.push(`${path}.value: must be a finite number`);
  if (o.good !== undefined && typeof o.good !== 'boolean') errors.push(`${path}.good: must be true or false`);
  if (o.cue !== undefined && (typeof o.cue !== 'number' || !(o.cue >= 0) || o.cue > 600)) errors.push(`${path}.cue: seconds between 0 and 600`);
}

export function validateDiagram(spec: unknown): { ok: true; spec: DiagramSpec } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { ok: false, errors: ['diagram: must be an object'] };
  const s = spec as Record<string, unknown>;
  for (const k of Object.keys(s)) if (!SPEC_KEYS.has(k)) errors.push(`diagram.${k}: unknown field`);
  if (typeof s.kind !== 'string' || !(DIAGRAM_KINDS as readonly string[]).includes(s.kind)) {
    errors.push(`diagram.kind: unknown kind ${JSON.stringify(s.kind)}; one of ${DIAGRAM_KINDS.join(', ')}`);
    return { ok: false, errors };
  }
  const kind = s.kind as DiagramKind;
  const lim = DIAGRAM_LIMITS[kind];
  if (s.title !== undefined && (typeof s.title !== 'string' || !s.title.trim() || s.title.length > 120 || CTRL.test(s.title))) errors.push('diagram.title: a string of 1 to 120 characters');
  if (s.unit !== undefined && (typeof s.unit !== 'string' || s.unit.length > 16)) errors.push('diagram.unit: a string of at most 16 characters');
  if (s.prefix !== undefined && (typeof s.prefix !== 'string' || s.prefix.length > 8)) errors.push('diagram.prefix: a string of at most 8 characters');
  if (s.focus !== undefined && s.focus !== 'sequential' && s.focus !== 'none') errors.push('diagram.focus: "sequential" or "none"');
  if (!Array.isArray(s.items)) errors.push('diagram.items: must be an array');
  const items = Array.isArray(s.items) ? s.items : [];
  const cols = s.columns;
  if (cols !== undefined) {
    if (kind !== 'compare') errors.push('diagram.columns: only compare uses columns');
    else if (!Array.isArray(cols) || cols.length !== 2 || !cols.every(Array.isArray)) errors.push('diagram.columns: two arrays of items');
    else (cols as unknown[][]).forEach((col, ci) => {
      if (col.length < 1 || col.length > 3) errors.push(`diagram.columns[${ci}]: 1 to 3 items (got ${col.length})`);
      col.forEach((it, i) => checkItem(it, `diagram.columns[${ci}][${i}]`, lim.labelChars, errors));
    });
  }
  const count = kind === 'compare' && Array.isArray(cols) && cols.length === 2 && cols.every(Array.isArray) ? (cols as unknown[][]).reduce((a, c) => a + c.length, 0) : items.length;
  if (Array.isArray(s.items)) {
    if (count < lim.min) errors.push(`diagram.items: ${kind} needs at least ${lim.min} item${lim.min === 1 ? '' : 's'} (got ${count})`);
    if (count > lim.max) errors.push(`diagram.items: ${kind} takes at most ${lim.max} items (got ${count})`);
    if (kind === 'compare' && cols === undefined && items.length % 2) errors.push('diagram.items: compare splits items into two equal columns; give an even number or use columns');
    if (kind === 'compare' && cols === undefined && items.length / 2 > 3) errors.push('diagram.items: compare shows at most 3 rows per column');
    items.forEach((it, i) => checkItem(it, `diagram.items[${i}]`, lim.labelChars, errors));
    if (kind === 'stat' && items.length === 1 && (items[0] as DiagramItem | undefined)?.value === undefined) errors.push('diagram.items[0].value: stat needs a number');
  }
  if (s.center !== undefined) checkItem(s.center, 'diagram.center', lim.labelChars, errors);
  if (s.columnTitles !== undefined && !(Array.isArray(s.columnTitles) && s.columnTitles.length === 2 && s.columnTitles.every((t) => typeof t === 'string' && t.length > 0 && t.length <= 24))) errors.push('diagram.columnTitles: two strings of at most 24 characters');
  if ((kind === 'hub' || kind === 'tree') && !s.center && !s.title) errors.push(`diagram.center: ${kind} needs a center (or a title to use as the root)`);
  if (kind === 'headline' && !s.title && !items.length) errors.push('diagram.title: headline needs a title or one item');
  if (s.character !== undefined || kind === 'scene') {
    const ch = s.character as Record<string, unknown> | undefined;
    if (kind !== 'scene') errors.push('diagram.character: only scene uses a character');
    else if (!ch || typeof ch !== 'object') errors.push('diagram.character: scene needs {action, expression?, look?, side?}');
    else {
      for (const k of Object.keys(ch)) if (!['action', 'expression', 'look', 'side'].includes(k)) errors.push(`diagram.character.${k}: unknown field`);
      if (!(CHARACTER_ACTIONS as readonly unknown[]).includes(ch.action)) errors.push(`diagram.character.action: one of ${CHARACTER_ACTIONS.join(', ')}`);
      if (ch.expression !== undefined && !(EXPRESSIONS as readonly unknown[]).includes(ch.expression)) errors.push(`diagram.character.expression: one of ${EXPRESSIONS.join(', ')}`);
      if (ch.look !== undefined && !(Number.isInteger(ch.look) && (ch.look as number) >= 0)) errors.push('diagram.character.look: a whole number (a LOOKS index)');
      if (ch.side !== undefined && ch.side !== 'left' && ch.side !== 'right') errors.push('diagram.character.side: "left" or "right"');
    }
  }
  if (s.prop !== undefined && (kind !== 'scene' || !(PROP_NAMES as readonly unknown[]).includes(s.prop))) errors.push(`diagram.prop: scene only, one of ${PROP_NAMES.join(', ')}`);
  // Cues must rise: item i cannot appear before item i-1.
  const cues = items.map((it) => (it as DiagramItem | undefined)?.cue).filter((c): c is number => typeof c === 'number');
  if (cues.some((c, i) => i && c < cues[i - 1]!)) errors.push('diagram.items: cue times must not decrease');
  return errors.length ? { ok: false, errors } : { ok: true, spec: spec as DiagramSpec };
}

// ---------------------------------------------------------------------------------------------------------------
// Icons by keyword
// ---------------------------------------------------------------------------------------------------------------

/** About 250 common explainer words mapped onto the 31 built-in icons. */
export const ICON_KEYWORDS: Record<string, string> = {};
const kw = (icon: string, words: string) => words.split(/\s+/).filter(Boolean).forEach((w) => { ICON_KEYWORDS[w] = icon; });
kw('arrow', 'input output request response send receive deliver delivery transfer route path pass forward next move flow stream pipeline entry exit');
kw('play', 'start begin play watch run trigger activate execute');
kw('rocket', 'launch ship deploy publish release boost startup liftoff');
kw('bolt', 'speed fast power energy electric electricity current voltage charge sun sunlight solar storm lightning spark instant battery wire wires');
kw('cloud', 'cloud rain water weather vapor evaporation condensation precipitation storage server upload download backup host hosting');
kw('globe', 'world global web website internet network earth planet international climate ocean country map geography');
kw('gear', 'process system engine tool tools setting settings configure mechanism machine factory build assemble convert transform pipeline function operate workflow');
kw('code', 'code program software script algorithm compile developer api debug function programming');
kw('chart', 'data analyze analysis analytics measure count total report metrics statistics stats compare group sort dashboard');
kw('trend', 'grow growth increase rise revenue profit sales scale improve trend rate gain');
kw('clock', 'time hour minute second wait delay schedule deadline duration slow later');
kw('money', 'money cash cost price pay payment budget fee salary income dollar rupee invest investment buy bank save');
kw('lock', 'lock secure security private privacy password protect protection encrypt safe block guard');
kw('chat', 'chat message talk say speak discuss question answer comment reply feedback conversation ask');
kw('user', 'user person customer client human creator individual me you owner student worker');
kw('users', 'people team teams community audience crowd family society employees members');
kw('bulb', 'idea insight tip learn think thought concept creative solution realize understand lesson');
kw('book', 'book read reading study course guide education knowledge story school library');
kw('target', 'goal aim target focus strategy objective mission purpose marketing');
kw('search', 'search find look discover research explore inspect detect scan locate');
kw('check', 'check verify confirm approve success done correct valid complete yes win');
kw('cross', 'cross error fail failure wrong reject deny remove delete stop no mistake bug problem issue risk');
kw('star', 'star best quality rating review favorite premium top');
kw('sparkle', 'ai magic smart automatic automate generate clean polish shine');
kw('heart', 'love like health care heart life kind');
kw('fire', 'fire hot viral trending burn heat urgent');
kw('image', 'image picture photo visual design art graphic cell cells silicon');
kw('video', 'video film movie clip footage reel record camera animation');
kw('audio', 'audio sound music voice noise podcast wave signal');
kw('mic', 'microphone mic interview speech');
kw('text', 'text write writing document doc article note notes copy email letter essay');
kw('phone', 'phone mobile app smartphone device call');

const stems = (w: string): string[] => [w, w.replace(/(ies)$/, 'y'), w.replace(/(es|s)$/, ''), w.replace(/(ing|ed|er|ly)$/, ''), w.replace(/(ing|ed)$/, 'e')];
/** An icon name for a label by keyword, or undefined when no word of it is known. */
export function iconForLabel(label: string): string | undefined {
  const words = label.toLowerCase().replace(/\*/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  for (const w of words) for (const s of stems(w)) { const hit = ICON_KEYWORDS[s]; if (hit && ICONS[hit]) return hit; }
  for (const w of words) { const hit = iconFor(w); if (hit && ICONS[hit]) return hit; }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------------------------------------------

type Obj = Record<string, unknown>;
interface Rect { cx: number; cy: number; w: number; h: number }
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const r5 = (n: number) => Math.round(n * 100000) / 100000;
const f1 = (n: number) => String(Math.round(n * 10) / 10);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const left = (r: Rect) => r.cx - r.w / 2;
const right = (r: Rect) => r.cx + r.w / 2;
const top = (r: Rect) => r.cy - r.h / 2;
const bottom = (r: Rect) => r.cy + r.h / 2;
function hashOf(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rngOf(seed: string): () => number { let a = hashOf(seed) || 1; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function overlaps(a: Rect, b: Rect, gap = 0): boolean {
  return left(a) < right(b) + gap && right(a) > left(b) - gap && top(a) < bottom(b) + gap && bottom(a) > top(b) - gap;
}
function anyOverlap(rs: Rect[], gap: number): boolean {
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) if (overlaps(rs[i]!, rs[j]!, gap)) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// Text measuring and fitting
// ---------------------------------------------------------------------------------------------------------------

const LH = 1.22; // the renderer's default lineHeight
const MIN_FONT = 40;
type Measure = { measureText(s: string): { width: number } };
const measureCache = new Map<string, { ctx: Measure; name: string } | null>();
const isBold = (role: string) => role !== 'regular' && role !== 'mono';
function measurer(role: string, size: number): Measure {
  let m = measureCache.get(role);
  if (m === undefined) {
    try {
      const font = resolveFont(role);
      ensureCanvasFont(font.name, font.file);
      m = { ctx: canvasModule().createCanvas(8, 8).getContext('2d') as unknown as Measure, name: font.name };
    } catch { m = null; }
    measureCache.set(role, m);
  }
  if (!m) return { measureText: (s: string) => ({ width: s.length * 0.55 * size }) };
  (m.ctx as unknown as { font: string }).font = `${isBold(role) ? '700 ' : ''}${size}px "${m.name}"`;
  return m.ctx;
}
function wrapLines(role: string, size: number, text: string, width: number, maxLines?: number, ellipsis = false): string[] {
  return wrapMeasuredText(measurer(role, size) as unknown as Parameters<typeof wrapMeasuredText>[0], parseAccentMarkup(text).plain, Math.max(8, width - 4), maxLines, ellipsis);
}
function textWidth(role: string, size: number, text: string): number { return measurer(role, size).measureText(text).width; }

interface Fit { size: number; lines: string[]; truncated: boolean }
/** The largest size from `max` down to the 40 px floor at which `text` fits w x h; then an ellipsis on the last line. */
function fitText(role: string, text: string, w: number, h: number, o: { max: number; min?: number; maxLines?: number }): Fit {
  const min = Math.max(MIN_FONT, o.min ?? MIN_FONT);
  const cap = o.maxLines ?? 99;
  for (let size = Math.max(o.max, min); size >= min; size -= 2) {
    const lines = wrapLines(role, size, text, w);
    if (lines.length <= cap && lines.length * size * LH <= h + 0.5) return { size, lines, truncated: false };
  }
  const allowed = Math.max(1, Math.min(cap, Math.floor(h / (min * LH))));
  const full = wrapLines(role, min, text, w);
  return { size: min, lines: wrapLines(role, min, text, w, allowed, true), truncated: full.length > allowed };
}

// ---------------------------------------------------------------------------------------------------------------
// Frame, context and layer plumbing
// ---------------------------------------------------------------------------------------------------------------

interface Frame { W: number; H: number; x0: number; x1: number; y0: number; y1: number; portrait: boolean; landscape: boolean }
function frameOf(ratio: DiagramRatio): Frame {
  if (ratio === '16:9') return { W: 1920, H: 1080, x0: 115, x1: 1805, y0: 86, y1: 994, portrait: false, landscape: true };
  if (ratio === '1:1') return { W: 1080, H: 1080, x0: 65, x1: 1015, y0: 86, y1: 994, portrait: false, landscape: false };
  // 9:16: 6% sides, 10% top, and the bottom 22% stays clear for captions.
  return { W: 1080, H: 1920, x0: 65, x1: 1015, y0: 192, y1: 1498, portrait: true, landscape: false };
}

interface K { t: number; s?: number; o?: number; x?: number; y?: number; e?: Ease }
interface Pt { t: number; v: number; e?: Ease }
type Tracks = Partial<Record<'s' | 'o' | 'x' | 'y', Pt[]>>;

interface C {
  W: number; H: number; D: number; Tmax: number; u: number; fr: Frame; th: DiagramTheme; spec: DiagramSpec;
  layers: Obj[]; notes: string[]; styles: { id: string; font: string; size: number; color: string }[];
  rand: () => number; cues: number[]; focus: boolean; maxLayers: number; camera?: Obj[]; shadow: Obj;
  exitAt: number;
}

function styleId(c: C, font: string, size: number, color: string): string {
  const hit = c.styles.find((s) => s.font === font && s.size === size && s.color === color);
  if (hit) return hit.id;
  const id = `t${c.styles.length}`;
  c.styles.push({ id, font, size, color });
  return id;
}
const px = (c: C, r: Rect): Obj => ({ x: r5(r.cx / c.W), y: r5(r.cy / c.H), w: Math.max(0.001, r5(r.w / c.W)), h: Math.max(0.001, r5(r.h / c.H)) });

/** Merge per-property tracks into keys; points that share a time share a key. */
function merge(tr: Tracks): K[] {
  const map = new Map<number, K>();
  for (const prop of ['s', 'o', 'x', 'y'] as const) {
    for (const p of tr[prop] ?? []) {
      const ms = Math.round(p.t * 1000);
      const k = map.get(ms) ?? { t: ms / 1000 };
      k[prop] = p.v;
      if (p.e && !k.e) k.e = p.e;
      map.set(ms, k);
    }
  }
  return [...map.values()].sort((a, b) => a.t - b.t);
}
/** Clamp times into the layer's life, merge keys closer than 2 ms, round values; at most 16 keys. */
function finalKeys(keys: K[], tMax: number): Obj[] {
  const out: K[] = [];
  for (const k of [...keys].sort((a, b) => a.t - b.t)) {
    const t = r3(clamp(k.t, 0, tMax));
    const prev = out.at(-1);
    if (prev && t - prev.t < 0.002) { Object.assign(prev, { ...k, t: prev.t }); continue; }
    out.push({ ...k, t });
  }
  if (out.length > 16) throw new FrameError('E_INPUT', `diagram: a layer needs ${out.length} keys, at most 16 are allowed`);
  return out.map((k) => ({
    t: k.t, ...(k.s !== undefined && { s: r4(k.s) }), ...(k.o !== undefined && { o: r4(clamp(k.o, 0, 1)) }),
    ...(k.x !== undefined && { x: r5(k.x) }), ...(k.y !== undefined && { y: r5(k.y) }), ...(k.e && { e: k.e }),
  }));
}

function add(c: C, layer: Obj, keys?: K[], tMax?: number): Obj {
  const l: Obj = { render: 'canvas', overlap: true, ...layer };
  if (keys?.length) l.keys = finalKeys(keys, tMax ?? c.Tmax);
  c.layers.push(l);
  return l;
}

// --- Per-item schedule -----------------------------------------------------------------------------------------

interface Sch { tIn: number; dIn: number; next?: number; dDim: number; active: boolean; sA: number; s0: number; ov: number; rise: number; dim: number; exitAt: number; exitEnd: number }
function schedule(c: C, tIn: number, next: number | undefined, o: { active?: boolean; s0?: number; ov?: number; rise?: number } = {}): Sch {
  let dIn = 0.4 * c.u;
  if (next !== undefined) dIn = Math.min(dIn, Math.max(0.12, (next - tIn) * 0.9));
  const exitEnd = c.Tmax;
  const exitAt = Math.min(c.exitAt, exitEnd - 0.02);
  return { tIn, dIn, next, dDim: 0.3 * c.u, active: o.active ?? false, sA: o.active ? 1.04 : 1, s0: o.s0 ?? 0.92, ov: o.ov ?? 0, rise: o.rise ?? 0.012, dim: 0.6, exitAt: Math.max(exitAt, tIn + dIn + 0.01), exitEnd };
}
function cardState(s: Sch, t: number): { s: number; o: number; rise: number } {
  const a = s.tIn, c2 = s.tIn + s.dIn, b = a + (c2 - a) * 0.6;
  let sc: number;
  if (s.ov) sc = t < b ? s.s0 + (s.sA + s.ov - s.s0) * easeAt('out', (t - a) / (b - a)) : s.sA + s.ov - s.ov * easeAt('io', (t - b) / (c2 - b));
  else sc = s.s0 + (s.sA - s.s0) * easeAt('out', (t - a) / s.dIn);
  const p = easeAt('out', (t - a) / s.dIn);
  let o = p;
  const rise = s.rise * (1 - p);
  if (s.active && s.next !== undefined && t > s.next) {
    const q = easeAt('io', (t - s.next) / s.dDim);
    sc = s.sA + (1 - s.sA) * q;
    o = 1 - (1 - s.dim) * q;
  }
  if (t > s.exitAt) o *= 1 - easeAt('io', (t - s.exitAt) / Math.max(0.01, s.exitEnd - s.exitAt));
  return { s: sc, o, rise };
}
function waypoints(s: Sch): { t: number; e?: Ease }[] {
  const w: { t: number; e?: Ease }[] = [];
  if (s.tIn > 0.004) w.push({ t: 0 });
  w.push({ t: s.tIn });
  if (s.ov) w.push({ t: s.tIn + s.dIn * 0.6, e: 'out' }, { t: s.tIn + s.dIn, e: 'io' });
  else w.push({ t: s.tIn + s.dIn, e: 'out' });
  if (s.active && s.next !== undefined) w.push({ t: s.next }, { t: s.next + s.dDim, e: 'io' });
  w.push({ t: s.exitAt }, { t: s.exitEnd, e: 'io' });
  return w;
}
/** Keys for one layer of an item: the card's entrance / focus / exit, with the layer's own offset so it scales with the card. */
function itemKeys(c: C, s0: Sch, o: { dx?: number; dy?: number; delay?: number; pop?: number; soft?: boolean } = {}): K[] {
  // `soft` layers (labels, icons) dim less than the card shell so earlier items stay readable
  const s: Sch = o.soft ? { ...s0, dim: 0.85 } : s0;
  const dx = o.dx ?? 0, dy = o.dy ?? 0;
  const popAt = o.pop !== undefined ? s.tIn + o.pop : undefined;
  const popF = (t: number) => {
    if (popAt === undefined) return 1;
    if (t <= popAt) return 0.55;
    if (t < popAt + 0.26) return 0.55 + 0.59 * easeAt('out', (t - popAt) / 0.26);
    if (t < popAt + 0.42) return 1.14 - 0.14 * easeAt('io', (t - popAt - 0.26) / 0.16);
    return 1;
  };
  const times = waypoints(s);
  if (popAt !== undefined) times.push({ t: popAt }, { t: popAt + 0.26, e: 'out' }, { t: popAt + 0.42, e: 'io' });
  const tr: Tracks = { s: [], o: [], x: [], y: [] };
  for (const { t, e } of times) {
    const q = cardState(s, t);
    tr.s!.push({ t, v: q.s * popF(t), e });
    tr.x!.push({ t, v: ((q.s - 1) * dx) / c.W, e });
    tr.y!.push({ t, v: q.rise + ((q.s - 1) * dy) / c.H, e });
  }
  const delay = o.delay ?? 0;
  const oStart = s.tIn + delay;
  for (const { t, e } of waypoints(s)) {
    if (t <= s.tIn) { tr.o!.push({ t, v: 0 }); continue; }
    if (delay > 0 && t < s.tIn + s.dIn - 0.001) continue;
    tr.o!.push({ t, v: cardState(s, t).o, e: e ?? undefined });
  }
  if (delay > 0) tr.o!.push({ t: oStart, v: 0 });
  return merge(tr);
}
/** Keys for a plain layer that only fades and rises in, then fades out with everything. */
function fadeKeys(c: C, tIn: number, o: { rise?: number } = {}): K[] {
  return itemKeys(c, schedule(c, tIn, undefined, { s0: 1, rise: o.rise ?? 0.012 }));
}
function exitKeys(c: C): K[] { return [{ t: c.exitAt, o: 1 }, { t: c.Tmax, o: 0, e: 'io' }]; }

// ---------------------------------------------------------------------------------------------------------------
// Background
// ---------------------------------------------------------------------------------------------------------------

function background(c: C): void {
  const { th, W, H } = c;
  add(c, { id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, gradient: { type: 'linear', angle: 100, stops: [{ offset: 0, color: th.bg[0] }, { offset: 1, color: th.bg[1] }] } }, [{ t: 0, s: 1.2 }]);
  // Soft glows: radial gradients fade to nothing, which reads as a heavy blur, and drift 3-6% across the whole scene.
  const blobs = [{ col: th.accent, o: 0.18 }, { col: th.accent2, o: 0.16 }, ...(c.fr.landscape ? [{ col: th.accent, o: 0.12 }] : [])];
  blobs.forEach((b, i) => {
    const bx = 0.2 + c.rand() * 0.6, by = 0.2 + c.rand() * 0.6;
    const dir = c.rand() < 0.5 ? -1 : 1, dir2 = c.rand() < 0.5 ? -1 : 1;
    const dx = dir * (0.03 + c.rand() * 0.03), dy = dir2 * (0.03 + c.rand() * 0.03);
    const s0 = 1.1 + c.rand() * 0.4;
    const S = Math.min(W, H);
    add(c, { id: `glow${i}`, kind: 'ellipse', x: r5(bx), y: r5(by), w: r5(S / W), h: r5(S / H), bleed: true, opacity: b.o,
      gradient: { type: 'radial', angle: 0, stops: [{ offset: 0, color: alpha(b.col, 1) }, { offset: 1, color: alpha(b.col, 0) }] } },
    [{ t: 0, s: s0, x: 0, y: 0 }, { t: c.Tmax, s: s0 + 0.15, x: dx, y: dy, e: 'io' }]);
  });
  // Faint line grid, one path layer.
  const step = 120, d: string[] = [];
  for (let x = step; x < W; x += step) d.push(`M${x} 0 V${H}`);
  for (let y = step; y < H; y += step) d.push(`M0 ${y} H${W}`);
  add(c, { id: 'grid', kind: 'path', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, view: { w: W, h: H }, d: d.join(' '), color: th.text, stroke: 2, opacity: 0.06 },
    [{ t: 0, x: 0, y: 0 }, { t: c.Tmax, x: 0.012, y: 0.008, e: 'linear' }]);
}

// ---------------------------------------------------------------------------------------------------------------
// Connectors
// ---------------------------------------------------------------------------------------------------------------

interface Seg { d: string; len: number; t0: number; t1: number }
type P2 = [number, number];
const pt = (p: P2) => `${f1(p[0])} ${f1(p[1])}`;
const dist = (a: P2, b: P2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const CHEV = 30, CHEV_ANGLE = (32 * Math.PI) / 180;
/** An open chevron at `tip` pointing along (dx, dy); drawn as the last stroke of a connector. */
function chevron(tip: P2, dx: number, dy: number): { d: string; len: number } {
  const n = Math.hypot(dx, dy) || 1, ux = -dx / n, uy = -dy / n;
  const rot = (a: number): P2 => [tip[0] + (ux * Math.cos(a) - uy * Math.sin(a)) * CHEV, tip[1] + (ux * Math.sin(a) + uy * Math.cos(a)) * CHEV];
  return { d: `M${pt(rot(CHEV_ANGLE))} L${pt(tip)} L${pt(rot(-CHEV_ANGLE))}`, len: CHEV * 2 };
}
function polySeg(points: P2[], t0: number, t1: number, head = true): Seg {
  let d = `M${pt(points[0]!)}`;
  let len = 0;
  for (let i = 1; i < points.length; i++) { d += ` L${pt(points[i]!)}`; len += dist(points[i - 1]!, points[i]!); }
  if (head && points.length > 1) {
    const a = points.at(-2)!, b = points.at(-1)!, ch = chevron(b, b[0] - a[0], b[1] - a[1]);
    d += ` ${ch.d}`; len += ch.len;
  }
  return { d, len, t0, t1 };
}
/** A clockwise elliptical arc from angle a0 to a1 (radians) around (cx, cy), with an arrowhead. */
function arcSeg(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, t0: number, t1: number): Seg {
  const at = (a: number): P2 => [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  let len = 0;
  const N = 48;
  for (let i = 0; i < N; i++) { const a = a0 + ((a1 - a0) * (i + 0.5)) / N; len += Math.hypot(rx * Math.sin(a), ry * Math.cos(a)) * ((a1 - a0) / N); }
  const p0 = at(a0), p1 = at(a1);
  const ch = chevron(p1, -rx * Math.sin(a1), ry * Math.cos(a1));
  return { d: `M${pt(p0)} A${f1(rx)} ${f1(ry)} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(p1)} ${ch.d}`, len: len + ch.len, t0, t1 };
}
/** One full-frame path layer per five connectors (the draw track holds twelve keys); each draws on between its t0 and t1. */
function connectors(c: C, segs: Seg[], id = 'links', o: { stroke?: number; color?: string } = {}): void {
  for (let g = 0; g * 5 < segs.length; g++) {
    const part = segs.slice(g * 5, g * 5 + 5);
    const total = part.reduce((a, s) => a + s.len, 0) || 1;
    const draw: Obj[] = [{ t: 0, to: 0 }];
    let acc = 0, lastT = 0;
    for (const s of part) {
      const t0 = r3(clamp(s.t0, lastT + 0.002, c.Tmax - 0.05));
      const t1 = r3(clamp(s.t1, t0 + 0.05, c.Tmax - 0.01));
      if (t0 > lastT + 0.002 || draw.length === 1) draw.push({ t: t0, to: r4(Math.min(1, acc / total)) });
      acc += s.len;
      draw.push({ t: t1, to: r4(Math.min(1, acc / total)), e: 'out' });
      lastT = t1;
    }
    if (draw.length === 2 && draw[1]!.t === draw[0]!.t) draw.splice(1, 1);
    add(c, { id: g ? `${id}${g}` : id, kind: 'path', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, view: { w: c.W, h: c.H }, d: part.map((s) => s.d).join(' '),
      color: o.color ?? c.th.accent, stroke: o.stroke ?? 6, glow: 8, cap: 'round', draw }, exitKeys(c));
  }
}
/** A connector between two card rects: straight when they share a row or column, otherwise an elbow. */
function link(a: Rect, b: Rect, t0: number, t1: number, m = 16): Seg {
  if (Math.abs(a.cx - b.cx) < 2) {
    const down = b.cy > a.cy;
    return polySeg([[a.cx, down ? bottom(a) + m : top(a) - m], [b.cx, down ? top(b) - m : bottom(b) + m]], t0, t1);
  }
  if (Math.abs(a.cy - b.cy) < 2) {
    const rt = b.cx > a.cx;
    return polySeg([[rt ? right(a) + m : left(a) - m, a.cy], [rt ? left(b) - m : right(b) + m, b.cy]], t0, t1);
  }
  const down = b.cy > a.cy;
  const ya = down ? bottom(a) + m : top(a) - m, yb = down ? top(b) - m : bottom(b) + m;
  const ym = (ya + yb) / 2;
  return polySeg([[a.cx, ya], [a.cx, ym], [b.cx, ym], [b.cx, yb]], t0, t1);
}
/** Draw times for the connector into item i: it finishes just before the item appears. */
function linkTimes(c: C, prevCue: number, cue: number): [number, number] {
  const t1 = Math.max(prevCue + 0.12, cue - 0.04);
  const t0 = Math.max(prevCue + 0.06, t1 - 0.4 * c.u - 0.05);
  return [t0, Math.max(t1, t0 + 0.08)];
}

// ---------------------------------------------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------------------------------------------

type Variant = 'row' | 'stack' | 'plain' | 'mark';
interface Job {
  id: string; geo: Rect; variant: Variant; item: DiagramItem; sch: Sch; num: number;
  mark?: 'good' | 'bad'; muted?: boolean; edge?: string; dateTop?: boolean; noBadge?: boolean;
}
const badgeD = (v: Variant, g: Rect) => (v === 'row' ? clamp(Math.min(g.h * 0.9, g.h - 24), 64, 110) : clamp(g.h * 0.4, 76, 110));
const markD = (g: Rect) => clamp(g.h * 0.32, 56, 76);
interface Area { x0: number; x1: number; y0: number; y1: number; align: 'left' | 'center' }
function textArea(v: Variant, g: Rect, noBadge = false): Area {
  const L = left(g), R = right(g), T = top(g), B = bottom(g);
  if (v === 'row') return { x0: noBadge ? L + 28 : L + 26 + badgeD(v, g) + 22, x1: R - 26, y0: T + 14, y1: B - 14, align: 'left' };
  if (v === 'mark') return { x0: L + 22 + markD(g) + 18, x1: R - 22, y0: T + 12, y1: B - 12, align: 'left' };
  if (v === 'stack') return { x0: L + 20, x1: R - 20, y0: T + 16 + badgeD(v, g) + 6, y1: B - 12, align: 'center' };
  return { x0: L + 26, x1: R - 26, y0: T + 14, y1: B - 14, align: 'center' };
}
const NOTE_H = Math.ceil(MIN_FONT * LH) + 2;

function resolveIcon(c: C, item: DiagramItem, mark?: 'good' | 'bad'): string | undefined {
  if (mark) return mark === 'good' ? 'check' : 'cross';
  if (item.icon) {
    if (ICONS[item.icon]) return item.icon;
    c.notes.push(`icon "${item.icon}" is not a built-in icon; chose one from the label`);
  }
  return iconForLabel(item.label);
}

/** One label size for the whole diagram: the largest at which every label fits its card. */
function pickSize(c: C, jobs: Job[], max: number, maxLines = 3): number {
  let size = max;
  for (const j of jobs) {
    const a = textArea(j.variant, j.geo, j.noBadge);
    const h = a.y1 - a.y0 - (j.item.note ? NOTE_H + 8 : 0);
    size = Math.min(size, fitText(c.th.bodyFont, j.item.label, a.x1 - a.x0, Math.max(h, MIN_FONT * LH), { max, maxLines }).size);
  }
  return size;
}

function textLayer(c: C, id: string, text: string, box: Rect, o: {
  role: string; size: number; color: string; align?: 'left' | 'center' | 'right'; maxLines?: number; ellipsis?: boolean;
  keys?: K[]; anim?: Obj; bg?: string; pad?: number; radius?: number; tMax?: number; extra?: Obj;
}): void {
  add(c, { id, kind: 'text', text, style: styleId(c, o.role, o.size, o.color), align: o.align ?? 'center', valign: 'middle', wrap: true,
    ...(o.ellipsis && o.maxLines && { maxLines: o.maxLines, ellipsis: true }), accentColor: c.th.accent,
    ...(o.bg && { bg: o.bg, pad: o.pad ?? 16, radius: o.radius ?? 22 }), ...(o.anim && { anim: o.anim }), ...px(c, box), ...o.extra }, o.keys, o.tMax);
}
function iconLayer(c: C, id: string, name: string, box: Rect, color: string, keys?: K[]): void {
  add(c, { id, kind: 'icon', name, color, fill: color, stroke: 0, ...px(c, box) }, keys);
}
function shadowOf(c: C): Obj { return c.shadow; }

function emitCard(c: C, j: Job, size: number): void {
  const th = c.th, g = j.geo, idx = j.id.replace(/^card/, '');
  const keysFor = (o?: { dx?: number; dy?: number; delay?: number; pop?: number }) => itemKeys(c, j.sch, o);
  const soft = (o?: { dx?: number; dy?: number; delay?: number; pop?: number }) => itemKeys(c, j.sch, { ...o, soft: true });
  add(c, { id: j.id, kind: 'rrect', ...px(c, g), radius: 28, overlap: false, fill: j.muted ? mix(th.card, th.bg[0], 0.35) : th.card, strokeColor: j.edge ?? th.cardEdge, strokeWidth: j.edge ? 4 : 2, shadow: shadowOf(c) }, keysFor());
  const area = textArea(j.variant, g, j.noBadge);
  const tw = area.x1 - area.x0;
  const iconName = resolveIcon(c, j.item, j.mark);
  const col = j.mark ? (j.mark === 'good' ? th.good : th.bad) : th.accent;
  if (j.variant === 'row' || j.variant === 'stack') {
    const d = badgeD(j.variant, g);
    const b: Rect = j.variant === 'row' ? { cx: left(g) + 26 + d / 2, cy: g.cy, w: d, h: d } : { cx: g.cx, cy: top(g) + 16 + d / 2, w: d, h: d };
    if (!j.noBadge) {
      add(c, { id: `badge${idx}`, kind: 'ellipse', ...px(c, b), fill: alpha(col, 0.18) }, soft({ dx: b.cx - g.cx, dy: b.cy - g.cy }));
      const ik = soft({ dx: b.cx - g.cx, dy: b.cy - g.cy, delay: 0.1, pop: 0.1 });
      if (iconName) iconLayer(c, `icon${idx}`, iconName, { cx: b.cx, cy: b.cy, w: d * 0.55, h: d * 0.55 }, col, ik);
      else textLayer(c, `icon${idx}`, String(j.num), { cx: b.cx, cy: b.cy, w: d * 0.8, h: d * 0.8 }, { role: th.headFont, size: Math.max(MIN_FONT, Math.round(d * 0.5)), color: col, keys: ik });
    }
  } else if (j.variant === 'mark' && iconName) {
    const d = markD(g);
    const b: Rect = { cx: left(g) + 22 + d / 2, cy: g.cy, w: d, h: d };
    iconLayer(c, `icon${idx}`, iconName, b, col, soft({ dx: b.cx - g.cx, dy: 0, delay: 0.1, pop: 0.1 }));
  }
  // label (and optional note), centred as a block in the text area
  const ah = area.y1 - area.y0;
  let note = j.item.note;
  let labelAvail = ah - (note ? NOTE_H + 8 : 0);
  if (note && labelAvail < size * LH) { c.notes.push(`note on "${j.item.label}" dropped: the card has no room for it`); note = undefined; labelAvail = ah; }
  const fit = fitText(th.bodyFont, j.item.label, tw, Math.max(labelAvail, size * LH), { max: size, min: size, maxLines: Math.max(1, Math.floor(labelAvail / (size * LH))) });
  const lines = fit.lines.length;
  const labelH = Math.ceil(lines * size * LH + 6);
  const total = labelH + (note ? NOTE_H + 8 : 0);
  let y = area.y0 + (ah - total) / 2;
  const cx = (area.x0 + area.x1) / 2;
  const textKeys = (cy: number) => soft({ dx: cx - g.cx, dy: cy - g.cy, delay: 0.1 });
  const place = (kind: 'label' | 'note') => {
    if (kind === 'label') {
      const cy = y + labelH / 2; y += labelH + 8;
      const txt = fit.truncated ? fit.lines.join('\n') : j.item.label;
      if (fit.truncated) c.notes.push(`label "${j.item.label}" truncated to fit its card`);
      textLayer(c, `label${idx}`, txt, { cx, cy, w: tw, h: labelH }, { role: th.bodyFont, size, color: th.text, align: area.align, maxLines: Math.max(lines, 1), ellipsis: fit.truncated, keys: textKeys(cy) });
    } else {
      const cy = y + NOTE_H / 2; y += NOTE_H + 8;
      const nf = fitText(th.bodyFont, note!, tw, NOTE_H, { max: MIN_FONT, maxLines: 1 });
      if (nf.truncated) c.notes.push(`note "${note}" truncated to fit its card`);
      textLayer(c, `note${idx}`, nf.truncated ? nf.lines.join('\n') : note!, { cx, cy, w: tw, h: NOTE_H }, { role: th.bodyFont, size: MIN_FONT, color: j.dateTop ? th.accent : th.muted, align: area.align, maxLines: 1, ellipsis: nf.truncated, keys: textKeys(cy) });
    }
  };
  if (note && j.dateTop) { place('note'); place('label'); } else { place('label'); if (note) place('note'); }
}

/** Card jobs for items laid out in `geos`; sizes are chosen together so the diagram has one type scale. */
function cards(c: C, jobs: Job[], max: number, maxLines = 3): void {
  const size = pickSize(c, jobs, max, maxLines);
  for (const j of jobs) emitCard(c, j, size);
}

/** One accent outline that glides from card to card: the active item. Needs equal-sized cards. */
function focusRing(c: C, geos: Rect[], cues: number[]): void {
  const g0 = geos[0]!;
  if (geos.some((g) => Math.abs(g.w - g0.w) > 1 || Math.abs(g.h - g0.h) > 1) || geos.length > 7) return;
  const u = c.u, d0 = 0.4 * u;
  const tr: Tracks = { s: [{ t: cues[0]!, v: 0.92 }, { t: cues[0]! + d0, v: 1.04, e: 'out' }], o: [], x: [], y: [] };
  tr.o!.push({ t: cues[0]!, v: 0 }, { t: cues[0]! + d0, v: 1, e: 'out' }, { t: c.exitAt, v: 1 }, { t: c.Tmax, v: 0, e: 'io' });
  geos.forEach((g, i) => {
    const px0 = (g.cx - g0.cx) / c.W, py0 = (g.cy - g0.cy) / c.H;
    if (i === 0) { tr.x!.push({ t: cues[0]!, v: 0 }); tr.y!.push({ t: cues[0]!, v: 0 }); return; }
    const p = geos[i - 1]!;
    const t = cues[i]!;
    const dm = Math.max(0.05, Math.min(0.35 * u, (cues[i + 1] ?? Infinity) - t - 0.02));
    tr.x!.push({ t, v: (p.cx - g0.cx) / c.W }, { t: t + dm, v: px0, e: 'out' });
    tr.y!.push({ t, v: (p.cy - g0.cy) / c.H }, { t: t + dm, v: py0, e: 'out' });
  });
  add(c, { id: 'ring', kind: 'rrect', ...px(c, { cx: g0.cx, cy: g0.cy, w: g0.w + 12, h: g0.h + 12 }), radius: 34, strokeColor: c.th.accent, strokeWidth: 5 }, merge(tr));
}

// ---------------------------------------------------------------------------------------------------------------
// Title
// ---------------------------------------------------------------------------------------------------------------

function addTitle(c: C): { y0: number } {
  const { fr, th, spec } = c;
  let y0 = fr.y0;
  if (spec.title) {
    const w = fr.x1 - fr.x0;
    const fit = fitText(th.headFont, spec.title, w, 2 * 80 * LH, { max: fr.landscape ? 72 : 80, min: 64, maxLines: 2 });
    if (fit.truncated) c.notes.push(`title "${spec.title}" truncated to fit two lines`);
    const h = Math.ceil(fit.lines.length * fit.size * LH + 6);
    const box: Rect = { cx: c.W / 2, cy: fr.y0 + h / 2, w, h };
    textLayer(c, 'title', fit.truncated ? fit.lines.join('\n') : spec.title, box, { role: th.headFont, size: fit.size, color: th.text, maxLines: fit.lines.length, ellipsis: fit.truncated, keys: fadeKeys(c, 0.05 * c.u) });
    y0 = fr.y0 + h + 40;
  }
  return { y0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------------------------------------------

function camera(c: C, centers?: P2[]): void {
  const end = 1.02;
  const keys: Obj[] = [{ t: 0, s: 1, x: 0, y: 0 }];
  const follow = c.fr.portrait && centers && centers.length > 4;
  if (follow) {
    const last = c.Tmax - Math.min(0.7, c.D * 0.2);
    centers!.forEach((p, i) => {
      const t = Math.min(c.cues[i]! + 0.25 * c.u, last - 0.1);
      keys.push({ t: r3(t), s: r4(1 + (end - 1) * (t / c.Tmax)), x: r4(clamp(-(p[0] / c.W - 0.5) * 0.08, -0.03, 0.03)), y: r4(clamp(-(p[1] / c.H - 0.5) * 0.14, -0.06, 0.06)), e: 'io' });
    });
    keys.push({ t: r3(last), s: end, x: 0, y: 0, e: 'io' });
  }
  keys.push({ t: r3(c.Tmax), s: end, x: 0, y: 0, e: follow ? 'linear' : 'io' });
  const clean: Obj[] = [];
  for (const k of keys) if (!clean.length || (k.t as number) - (clean.at(-1)!.t as number) >= 0.002) clean.push(k);
  c.camera = clean;
}

// ---------------------------------------------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------------------------------------------

interface Region { x0: number; x1: number; y0: number; y1: number }
const regionRect = (r: Region): Rect => ({ cx: (r.x0 + r.x1) / 2, cy: (r.y0 + r.y1) / 2, w: r.x1 - r.x0, h: r.y1 - r.y0 });

function mkSch(c: C, i: number, o: { active?: boolean; s0?: number; ov?: number } = {}): Sch {
  return schedule(c, c.cues[i]!, c.cues[i + 1], { ...o, active: c.focus && (o.active ?? true) });
}

function gridDims(c: C, n: number, list: boolean): { cols: number; rows: number } {
  const { fr } = c;
  const cols = fr.landscape ? (n <= 4 ? n : Math.ceil(n / 2)) : fr.portrait ? (n <= 4 || list ? 1 : 2) : (n <= 3 || list ? 1 : 2);
  return { cols, rows: Math.ceil(n / cols) };
}

function layoutGrid(c: C, n: number, reg: Region, o: { cols: number; gapX: number; gapY: number; maxH: number; maxW: number }): Rect[] {
  const rows = Math.ceil(n / o.cols), width = reg.x1 - reg.x0, height = reg.y1 - reg.y0;
  const cw = Math.min(o.maxW, (width - (o.cols - 1) * o.gapX) / o.cols);
  const ch = Math.min(o.maxH, (height - (rows - 1) * o.gapY) / rows);
  const gapY = rows > 1 ? Math.min(o.gapY * 1.8, (height - rows * ch) / (rows - 1)) : 0;
  const gapX = o.cols > 1 ? Math.min(o.gapX * 1.4, (width - o.cols * cw) / (o.cols - 1)) : 0;
  const bw = o.cols * cw + (o.cols - 1) * gapX, bh = rows * ch + (rows - 1) * gapY;
  const x0 = (reg.x0 + reg.x1) / 2 - bw / 2, y0 = (reg.y0 + reg.y1) / 2 - bh / 2;
  return Array.from({ length: n }, (_, i) => ({ cx: x0 + (i % o.cols) * (cw + gapX) + cw / 2, cy: y0 + Math.floor(i / o.cols) * (ch + gapY) + ch / 2, w: cw, h: ch }));
}

function buildFlow(c: C, reg: Region, isList: boolean): void {
  const items = c.spec.items, n = items.length, fr = c.fr;
  const { cols } = gridDims(c, n, isList);
  const geos = layoutGrid(c, n, reg, isList
    ? { cols, gapX: 24, gapY: 26, maxH: fr.landscape ? 300 : 230, maxW: fr.landscape ? 1500 : 907 }
    : { cols, gapX: 100, gapY: 76, maxH: cols > 1 ? 300 : n <= 2 ? 340 : 260, maxW: cols === 1 ? 907 : 600 });
  const variant: Variant = geos[0]!.w >= 1.7 * geos[0]!.h ? 'row' : 'stack';
  const jobs = geos.map((g, i): Job => ({ id: `card${i}`, geo: g, variant, item: items[i]!, sch: mkSch(c, i), num: i + 1 }));
  if (!isList) {
    const segs: Seg[] = [];
    for (let i = 1; i < n; i++) { const [t0, t1] = linkTimes(c, c.cues[i - 1]!, c.cues[i]!); segs.push(link(geos[i - 1]!, geos[i]!, t0, t1)); }
    connectors(c, segs);
  }
  cards(c, jobs, variant === 'row' ? 52 : 46);
  if (c.focus) focusRing(c, geos, c.cues);
  camera(c, geos.map((g): P2 => [g.cx, g.cy]));
}

function ellipseFit(c: C, n: number, reg: Region, start: number, sizes: { w: number; h: number }, rxMax: number, ryK: number, minSize: { w: number; h: number }, extra: Rect[] = [], extraGap = 28, gap = 24): { geos: Rect[]; rx: number; ry: number } {
  const cx = (reg.x0 + reg.x1) / 2, cy = (reg.y0 + reg.y1) / 2;
  let w = sizes.w, h = sizes.h;
  let best: { geos: Rect[]; rx: number; ry: number } | undefined;
  for (let it = 0; it < 24; it++) {
    const rx = Math.min(rxMax, (reg.x1 - reg.x0 - w) / 2);
    const ry = Math.min(rx * ryK, (reg.y1 - reg.y0 - h) / 2);
    const geos = Array.from({ length: n }, (_, i): Rect => {
      const a = start + (i * 2 * Math.PI) / n;
      return { cx: cx + rx * Math.cos(a), cy: cy + ry * Math.sin(a), w, h };
    });
    best = { geos, rx, ry };
    if (!anyOverlap([...geos, ...extra], gap) && !geos.some((g) => extra.some((e) => overlaps(g, e, extraGap)))) return best;
    w = Math.max(minSize.w, w * 0.95); h = Math.max(minSize.h, h * 0.95);
    if (w === minSize.w && h === minSize.h && it > 14) break;
  }
  return best!;
}

function buildCycle(c: C, reg: Region): void {
  const items = c.spec.items, n = items.length, { th } = c;
  const cx = (reg.x0 + reg.x1) / 2, cy = (reg.y0 + reg.y1) / 2;
  const base = c.fr.portrait ? { w: 380, h: 290 } : c.fr.landscape ? { w: 470, h: 260 } : { w: 380, h: 260 };
  const ryK = c.fr.portrait ? (n >= 5 ? 1.7 : 1.35) : 1;
  const { geos, rx, ry } = ellipseFit(c, n, reg, -Math.PI / 2, base, c.W * 0.4, ryK, c.fr.portrait ? { w: 280, h: 230 } : { w: 210, h: 170 }, [], 28, 90);
  const jobs = geos.map((g, i): Job => ({ id: `card${i}`, geo: g, variant: 'stack', item: items[i]!, sch: mkSch(c, i), num: i + 1 }));
  const segs: Seg[] = [];
  const outside = (a: number, g: Rect) => {
    const x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a);
    const m = 0.02 * c.W; // arcs stop about 2% of the width short of every card
    return x < left(g) - m || x > right(g) + m || y < top(g) - m || y > bottom(g) + m;
  };
  for (let i = 0; i < n; i++) {
    const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / n, a1 = a0 + (2 * Math.PI) / n;
    let s = a0, e = a1;
    while (s < a1 && !outside(s, geos[i]!)) s += 0.01;
    while (e > a0 && !outside(e, geos[(i + 1) % n]!)) e -= 0.01;
    if (e - s < 0.1) { c.notes.push(`connector ${i + 1} skipped: the cards leave no room for an arrow`); continue; }
    const t0t1 = i + 1 < n ? linkTimes(c, c.cues[i]!, c.cues[i + 1]!) : [c.cues[i]! + 0.5 * c.u, c.cues[i]! + 1.0 * c.u] as [number, number];
    segs.push(arcSeg(cx, cy, rx, ry, s, e, t0t1[0], Math.min(t0t1[1], c.Tmax - 0.4)));
  }
  connectors(c, segs);
  cards(c, jobs, 46, 3);
  if (c.focus) focusRing(c, geos, c.cues);
  camera(c, geos.map((g): P2 => [g.cx, g.cy]));
}

function buildHub(c: C, reg: Region): void {
  const items = c.spec.items, n = items.length, th = c.th;
  const cx = (reg.x0 + reg.x1) / 2, cy = (reg.y0 + reg.y1) / 2;
  const centerItem: DiagramItem = c.spec.center ?? { label: c.spec.title ?? 'Hub' };
  let cw = c.fr.portrait ? 400 : 480, ch = c.fr.portrait ? 300 : 280;
  const itemBase = c.fr.portrait ? { w: 350, h: 290 } : c.fr.landscape ? { w: 430, h: 260 } : { w: 350, h: 260 };
  // diamond layout for even counts keeps items off the centre card's flanks
  const start = n % 2 === 0 ? -Math.PI / 2 + Math.PI / n : -Math.PI / 2;
  let fit: { geos: Rect[]; rx: number; ry: number } | undefined, centerGeo: Rect = { cx, cy, w: cw, h: ch };
  for (let it = 0; it < 10; it++) {
    centerGeo = { cx, cy, w: cw, h: ch };
    fit = ellipseFit(c, n, reg, start, itemBase, c.W * 0.4, c.fr.portrait ? 1.7 : 1.1, c.fr.portrait ? { w: 250, h: 220 } : { w: 200, h: 170 }, [centerGeo], c.fr.portrait ? 110 : 60);
    if (!anyOverlap([...fit.geos, centerGeo], 20)) break;
    cw *= 0.92; ch *= 0.92;
  }
  const { geos } = fit!;
  const cue0 = Math.max(0.02, Math.min(0.45, c.cues[0]! - 0.5));
  const centerJob: Job = { id: 'cardc', geo: centerGeo, variant: 'stack', item: centerItem, sch: schedule(c, cue0, c.cues[0], { active: false, ov: 0.03 }), num: 0 };
  const jobs = geos.map((g, i): Job => ({ id: `card${i}`, geo: g, variant: 'stack', item: items[i]!, sch: mkSch(c, i), num: i + 1 }));
  const segs: Seg[] = geos.map((g, i) => {
    const dx = g.cx - cx, dy = g.cy - cy;
    // from the centre card's edge to the item card's edge along the line between centres, 18 px short of each
    const edge = (r: Rect, sx: number, sy: number, m: number): P2 => {
      const k = 1 / Math.max(Math.abs(sx) / (r.w / 2 + m), Math.abs(sy) / (r.h / 2 + m), 1e-6);
      return [r.cx + sx * k, r.cy + sy * k];
    };
    const [t0, t1] = linkTimes(c, cue0, c.cues[i]!);
    return polySeg([edge(centerGeo, dx, dy, 14), edge(g, -dx, -dy, 14)], Math.max(t0, c.cues[i]! - 0.45 * c.u), t1);
  });
  connectors(c, segs, 'spokes');
  cards(c, [centerJob], 56, 3);
  cards(c, jobs, 44, 3);
  if (c.focus) focusRing(c, geos, c.cues);
  camera(c, geos.map((g): P2 => [g.cx, g.cy]));
  c.cues = [cue0, ...c.cues];
}

function buildTimeline(c: C, reg: Region): void {
  const items = c.spec.items, n = items.length, th = c.th;
  const cx = c.W / 2;
  const height = reg.y1 - reg.y0;
  const pitch = Math.min(height / n, 270);
  const y0 = (reg.y0 + reg.y1) / 2 - (pitch * n) / 2 + pitch / 2;
  const cardW = cx - 66 - c.fr.x0 > 560 ? 560 : cx - 66 - c.fr.x0;
  const cardH = Math.min(pitch - 12, 220);
  const geos = items.map((_, i): Rect => ({ cx: i % 2 === 0 ? cx - 66 - cardW / 2 : cx + 66 + cardW / 2, cy: y0 + i * pitch, w: cardW, h: cardH }));
  // spine: draws down to each node just before it appears
  const spineTop = geos[0]!.cy, spineLen = geos[n - 1]!.cy - spineTop;
  const draw: Obj[] = [{ t: 0, to: 0 }];
  for (let i = 1; i < n; i++) {
    const [t0, t1] = linkTimes(c, c.cues[i - 1]!, c.cues[i]!);
    draw.push({ t: r3(t0), to: r4((geos[i - 1]!.cy - spineTop) / spineLen) }, { t: r3(t1), to: r4((geos[i]!.cy - spineTop) / spineLen), e: 'out' });
  }
  add(c, { id: 'spine', kind: 'path', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, view: { w: c.W, h: c.H }, d: `M${f1(cx)} ${f1(spineTop)} L${f1(cx)} ${f1(geos[n - 1]!.cy)}`, color: th.accent, stroke: 6, glow: 8, draw }, exitKeys(c));
  const jobs = geos.map((g, i): Job => ({ id: `card${i}`, geo: g, variant: 'plain', item: items[i]!, sch: mkSch(c, i), num: i + 1, dateTop: true, noBadge: true }));
  cards(c, jobs, 46, 3);
  // nodes on the spine
  items.forEach((it, i) => {
    const d = 104, g = geos[i]!;
    const node: Rect = { cx, cy: g.cy, w: d, h: d };
    const sch = mkSch(c, i);
    add(c, { id: `node${i}`, kind: 'ellipse', ...px(c, node), fill: th.card, strokeColor: th.accent, strokeWidth: 4, shadow: shadowOf(c) }, itemKeys(c, sch, { dx: cx - g.cx, dy: 0, soft: true }));
    const name = resolveIcon(c, it);
    const ik = itemKeys(c, sch, { dx: cx - g.cx, dy: 0, delay: 0.1, pop: 0.1, soft: true });
    if (name) iconLayer(c, `nodeicon${i}`, name, { cx, cy: g.cy, w: 58, h: 58 }, th.accent, ik);
    else textLayer(c, `nodeicon${i}`, String(i + 1), { cx, cy: g.cy, w: 90, h: 70 }, { role: th.headFont, size: 48, color: th.accent, keys: ik });
  });
  if (c.focus) focusRing(c, geos, c.cues);
  camera(c, geos.map((g): P2 => [g.cx, g.cy]));
}

function buildCompare(c: C, reg: Region): void {
  const { th, spec, fr } = c;
  const cols: [DiagramItem[], DiagramItem[]] = spec.columns ?? [spec.items.slice(0, spec.items.length / 2), spec.items.slice(spec.items.length / 2)];
  const rows = Math.max(cols[0].length, cols[1].length);
  const gap = 60, colW = Math.min(fr.landscape ? 760 : 460, (reg.x1 - reg.x0 - gap) / 2);
  const cx = c.W / 2, xs = [cx - gap / 2 - colW / 2, cx + gap / 2 + colW / 2];
  const hasHead = Boolean(spec.columnTitles);
  const headH = hasHead ? 100 : 0;
  const rowsTop = reg.y0 + (hasHead ? headH + 30 : 0);
  const rowGap = 24;
  const rowH = Math.min(rows === 1 ? 420 : 280, (reg.y1 - rowsTop - (rows - 1) * rowGap) / rows);
  const blockH = rows * rowH + (rows - 1) * rowGap;
  const topY = hasHead ? rowsTop + Math.max(0, (reg.y1 - rowsTop - blockH) / 2) : (reg.y0 + reg.y1) / 2 - blockH / 2;
  const jobs: Job[] = [];
  let seq = 0;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < 2; k++) {
      const it = cols[k]![r];
      if (!it) continue;
      const geo: Rect = { cx: xs[k]!, cy: topY + r * (rowH + rowGap) + rowH / 2, w: colW, h: rowH };
      const mark = it.good === undefined ? undefined : it.good ? 'good' : 'bad';
      jobs.push({ id: `card${seq}`, geo, variant: mark ? 'mark' : 'row', item: it, sch: schedule(c, c.cues[seq]!, c.cues[seq + 1], { active: false }), num: seq + 1, mark });
      seq++;
    }
  }
  const headY = reg.y0 + headH / 2;
  if (hasHead) {
    spec.columnTitles!.forEach((t, k) => {
      const fit = fitText(th.headFont, t, colW - 140, 80, { max: 56, min: 44, maxLines: 1 });
      textLayer(c, `head${k}`, fit.truncated ? fit.lines.join('\n') : t, { cx: xs[k]!, cy: headY, w: colW - 140, h: Math.ceil(fit.size * LH + 6) }, { role: th.headFont, size: fit.size, color: th.text, maxLines: 1, ellipsis: fit.truncated, keys: fadeKeys(c, (0.1 + 0.12 * k) * c.u) });
      if (fit.truncated) c.notes.push(`column title "${t}" truncated`);
    });
  }
  const vsY = hasHead ? headY : topY + rowH / 2;
  const vs: Rect = { cx, cy: vsY, w: 88, h: 88 };
  const onAccent = readableOn(th.accent, th);
  add(c, { id: 'vs', kind: 'ellipse', ...px(c, vs), fill: th.accent, shadow: shadowOf(c) }, fadeKeys(c, 0.2 * c.u));
  textLayer(c, 'vstext', 'VS', { cx, cy: vsY, w: 84, h: 56 }, { role: th.headFont, size: MIN_FONT, color: onAccent, keys: fadeKeys(c, 0.25 * c.u) });
  const marked = jobs.filter((j) => j.variant === 'mark'), plain = jobs.filter((j) => j.variant !== 'mark');
  const size = Math.min(marked.length ? pickSize(c, marked, 48) : 48, plain.length ? pickSize(c, plain, 48) : 48);
  for (const j of jobs) emitCard(c, j, size);
  camera(c);
}

function buildStat(c: C, reg: Region): void {
  const { th, spec } = c;
  const it = spec.items[0]!;
  const value = it.value ?? 0;
  const pct = spec.unit === '%';
  const dec = Math.min(2, (String(value).split('.')[1] ?? '').length);
  const unit = spec.unit ?? '';
  const fmt = (v: number) => {
    const [i, f] = v.toFixed(dec).split('.');
    return `${spec.prefix ?? ''}${i!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}${/^[A-Za-z]{3,}/.test(unit) ? ' ' : ''}${unit}`;
  };
  const cx = c.W / 2;
  const labelH = 150;
  const R = Math.min(c.fr.landscape ? 640 : 760, reg.y1 - reg.y0 - labelH - 60, reg.x1 - reg.x0);
  const blockH = R + 40 + labelH;
  const ringCy = (reg.y0 + reg.y1) / 2 - blockH / 2 + R / 2;
  const t0 = it.cue ?? Math.max(0.3, 0.12 * c.D);
  const dur = clamp(Math.min(1.0, c.D * 0.5), 0.3, 1.1);
  const track = 30;
  const rv = (((R - track - 8) / 2) * 1000) / R;
  add(c, { id: 'dialtrack', kind: 'ellipse', ...px(c, { cx, cy: ringCy, w: R - track - 8, h: R - track - 8 }), strokeColor: alpha(th.text, 0.16), strokeWidth: track }, fadeKeys(c, 0.1 * c.u, { rise: 0 }));
  const draw: Obj[] = [{ t: 0, to: 0 }, { t: r3(t0), to: 0 }, { t: r3(t0 + dur), to: r4(pct ? clamp(value / 100, 0, 1) : 1), e: 'out' }];
  add(c, { id: 'dial', kind: 'path', ...px(c, { cx, cy: ringCy, w: R, h: R }), view: { w: 1000, h: 1000 },
    d: `M500 ${f1(500 - rv)} A${f1(rv)} ${f1(rv)} 0 0 1 500 ${f1(500 + rv)} A${f1(rv)} ${f1(rv)} 0 0 1 500 ${f1(500 - rv)}`, color: th.accent, stroke: track, glow: 14, cap: 'round', draw }, fadeKeys(c, 0.1 * c.u, { rise: 0 }));
  // the number: stepped text layers, eased out, sized to sit inside the ring
  const inner = R * 0.66;
  const probe = fmt(value);
  let size = 260;
  while (size > 96 && textWidth(th.headFont, size, probe) > inner) size -= 4;
  if (textWidth(th.headFont, size, probe) > inner) c.notes.push('stat number shrunk to fit inside the ring');
  const N = clamp(Math.floor(dur / 0.05), 6, 16);
  const steps: { t: number; text: string }[] = [];
  for (let i = 0; i <= N; i++) {
    const text = fmt(value * easeAt('out', i / N));
    if (steps.at(-1)?.text !== text) steps.push({ t: t0 + (dur * i) / N, text });
  }
  const boxN: Rect = { cx, cy: ringCy, w: inner + 40, h: Math.ceil(size * LH) };
  steps.forEach((st, i) => {
    // the first step ("0") appears a beat before the count so the number can fade in
    const start = r3(clamp(i === 0 ? st.t - 0.4 * c.u : st.t, 0, c.Tmax - 0.2));
    const end = i + 1 < steps.length ? r3(Math.max(start + 0.034, steps[i + 1]!.t)) : undefined;
    const rel = (t: number) => Math.max(0, t - start);
    const keys: K[] = [];
    if (i === 0) keys.push({ t: 0, o: 0, s: 0.86 }, { t: 0.3 * c.u, o: 1, s: 1, e: 'out' });
    if (i === steps.length - 1) {
      if (!keys.length) keys.push({ t: 0, s: 1, o: 1 });
      keys.push({ t: 0.16, s: 1.07, e: 'out' }, { t: 0.4, s: 1, e: 'io' });
      keys.push({ t: Math.max(0.45, rel(c.exitAt)), o: 1 }, { t: Math.max(0.5, rel(c.Tmax)), o: 0, e: 'io' });
    }
    textLayer(c, `num${i}`, st.text, boxN, { role: th.headFont, size, color: th.text, keys: keys.length ? keys : undefined, tMax: Math.max(0.05, (end ?? c.D) - start - 0.04), extra: { start, ...(end !== undefined && { end }) } });
  });
  // label under the ring
  const lb: Rect = { cx, cy: ringCy + R / 2 + 40 + labelH / 2, w: reg.x1 - reg.x0, h: labelH };
  const fit = fitText(th.bodyFont, it.label, lb.w, labelH, { max: 56, maxLines: 2 });
  if (fit.truncated) c.notes.push(`label "${it.label}" truncated`);
  textLayer(c, 'label', fit.truncated ? fit.lines.join('\n') : it.label, { ...lb, h: Math.ceil(fit.lines.length * fit.size * LH + 6) }, { role: th.bodyFont, size: fit.size, color: th.text, maxLines: fit.lines.length, ellipsis: fit.truncated, keys: fadeKeys(c, t0 + 0.2 * c.u) });
  c.cues = [t0];
  camera(c);
}

function buildFunnel(c: C, reg: Region): void {
  const items = c.spec.items, n = items.length, th = c.th;
  const cx = c.W / 2, widthMax = Math.min(reg.x1 - reg.x0, c.fr.landscape ? 1200 : 950), gap = 14;
  const sh = Math.min(c.fr.landscape ? 180 : 230, (reg.y1 - reg.y0 - (n - 1) * gap) / n);
  const total = n * sh + (n - 1) * gap;
  const y0 = (reg.y0 + reg.y1) / 2 - total / 2;
  const shrink = 0.52;
  const wTop = (i: number) => widthMax * (1 - (shrink * i) / n);
  const stages = items.map((it, i) => {
    const wt = wTop(i), wb = wTop(i + 1);
    const fill = mix(th.accent, th.accent2, n > 1 ? i / (n - 1) : 0);
    return { it, wt, wb, fill, cy: y0 + i * (sh + gap) + sh / 2 };
  });
  // one label size: the narrowest stage's text width decides
  const sizes = stages.map((s) => fitText(th.bodyFont, s.it.label, s.wb - 60, sh - 20, { max: 48, maxLines: 2 }).size);
  const size = Math.min(...sizes);
  stages.forEach((s, i) => {
    const geo: Rect = { cx, cy: s.cy, w: s.wt, h: sh };
    const sch = mkSch(c, i, { active: false });
    const inset = (s.wt - s.wb) / 2 / s.wt;
    add(c, { id: `card${i}`, kind: 'polygon', ...px(c, geo), points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: r4(1 - inset), y: 1 }, { x: r4(inset), y: 1 }], fill: s.fill, shadow: shadowOf(c) }, itemKeys(c, sch));
    const ink = readableOn(s.fill, th);
    const area = { w: s.wb - 60, h: sh - 20 };
    const fit = fitText(th.bodyFont, s.it.label, area.w, area.h, { max: size, min: size, maxLines: Math.max(1, Math.floor(area.h / (size * LH))) });
    if (fit.truncated) c.notes.push(`label "${s.it.label}" truncated to fit its stage`);
    const lh = Math.ceil(fit.lines.length * size * LH + 6);
    textLayer(c, `label${i}`, fit.truncated ? fit.lines.join('\n') : s.it.label, { cx, cy: s.cy, w: area.w, h: lh }, { role: th.bodyFont, size, color: ink, maxLines: fit.lines.length, ellipsis: fit.truncated, keys: itemKeys(c, sch, { delay: 0.1 }) });
  });
  camera(c);
}

function buildTree(c: C, reg: Region): void {
  const { th, fr } = c;
  const items = c.spec.items, n = items.length;
  const rootItem: DiagramItem = c.spec.center ?? { label: c.spec.title ?? 'Root' };
  const grand = items.map((it) => (it.note ? it.note.split('|').map((s) => s.trim()).filter(Boolean).slice(0, 2) : []));
  const grid = fr.portrait && n === 4;
  let hasGrand = !grid && grand.some((g) => g.length);
  if (grid && grand.some((g) => g.length)) c.notes.push('grandchildren dropped: four children use the two-by-two layout');
  const cx = c.W / 2;
  // vertical budget: root, gap, children, then the grandchild pills; squeeze the card heights when the frame is short
  const need = (g: number) => 190 + 120 + 230 + (g ? 56 + 42 + 42 + (g - 1) * 96 : 0);
  let nGrand = hasGrand ? Math.max(...grand.map((g) => g.length)) : 0;
  const room = reg.y1 - reg.y0;
  const dims = (g: number) => {
    const sq = Math.min(1, room / need(g));
    return { sq, rootH: Math.max(140, Math.round(190 * sq)), childH: Math.max(170, Math.round(230 * sq)), rowGap: Math.max(70, Math.round(120 * sq)) };
  };
  const pillGap = (sq: number) => Math.round(56 * Math.max(sq, 0.7));
  const lastBottom = (g: number) => { const d = dims(g); return reg.y0 + d.rootH + d.rowGap + d.childH + (g ? pillGap(d.sq) + 42 + (g - 1) * 96 + 40 : 0); };
  while (nGrand > 0 && lastBottom(nGrand) > reg.y1 + 0.5) {
    nGrand--;
    if (nGrand) grand.forEach((g) => g.splice(nGrand));
    c.notes.push(nGrand ? 'second grandchild dropped: not enough height' : 'grandchildren dropped: not enough height');
  }
  if (!nGrand) hasGrand = false;
  const { sq, rootH, childH, rowGap } = dims(nGrand);
  const rootGeo: Rect = { cx, cy: reg.y0 + rootH / 2, w: Math.min(620, reg.x1 - reg.x0), h: rootH };
  const rootJob: Job = { id: 'cardc', geo: rootGeo, variant: 'row', item: rootItem, sch: schedule(c, Math.max(0.02, Math.min(0.45, c.cues[0]! - 0.5)), c.cues[0], { active: false }), num: 0 };
  const segs: Seg[] = [];
  const childGeos: Rect[] = [];
  if (grid) {
    const w = 400, y1 = bottom(rootGeo) + rowGap + childH / 2, y2 = y1 + childH + 56;
    items.forEach((_, i) => childGeos.push({ cx: cx + (i % 2 ? 1 : -1) * (w / 2 + 44), cy: i < 2 ? y1 : y2, w, h: childH }));
  } else {
    const w = Math.min(fr.landscape ? 420 : 330, (reg.x1 - reg.x0 - (n - 1) * 30) / n);
    const gapX = n > 1 ? Math.min(60, (reg.x1 - reg.x0 - n * w) / (n - 1)) : 0;
    const x0 = cx - (n * w + (n - 1) * gapX) / 2;
    items.forEach((_, i) => childGeos.push({ cx: x0 + i * (w + gapX) + w / 2, cy: bottom(rootGeo) + rowGap + childH / 2, w, h: childH }));
  }
  items.forEach((_, i) => {
    const g = childGeos[i]!;
    const [t0, t1] = linkTimes(c, rootJob.sch.tIn, c.cues[i]!);
    if (grid) {
      const rt = g.cx > cx;
      segs.push(polySeg([[cx, bottom(rootGeo) + 16], [cx, g.cy], [rt ? left(g) - 16 : right(g) + 16, g.cy]], t0, t1));
    } else {
      const ym = bottom(rootGeo) + rowGap / 2 + 4;
      segs.push(polySeg([[cx, bottom(rootGeo) + 16], [cx, ym], [g.cx, ym], [g.cx, top(g) - 16]], t0, t1));
    }
  });
  const jobs = childGeos.map((g, i): Job => ({ id: `card${i}`, geo: g, variant: 'stack', item: { ...items[i]!, note: undefined }, sch: schedule(c, c.cues[i]!, c.cues[i + 1], { active: false }), num: i + 1 }));
  // grandchildren: one pill (a text layer with a rounded background) each, joined to their parent by a short stem
  const pills: { id: string; geo: Rect; text: string; at: number }[] = [];
  if (hasGrand) {
    items.forEach((_, i) => {
      const g = childGeos[i]!;
      grand[i]!.forEach((text, k) => {
        const geo: Rect = { cx: g.cx, cy: bottom(g) + pillGap(sq) + 42 + k * 96, w: g.w, h: 80 };
        const at = c.cues[i]! + (0.45 + 0.2 * k) * c.u;
        pills.push({ id: `pill${i}-${k}`, geo, text, at });
        if (k === 0) segs.push(polySeg([[g.cx, bottom(g) + 12], [g.cx, top(geo) - 12]], at - 0.4 * c.u, at - 0.04));
      });
    });
  }
  connectors(c, segs);
  cards(c, [rootJob], 50, 2);
  cards(c, jobs, 44, 3);
  const pairs = c.maxLayers - c.layers.length + 2 >= 2 * pills.length; // the grid and a glow can still be dropped
  if (pills.length && !pairs) c.notes.push('grandchild pills lost their outline to stay inside the layer budget');
  for (const p of pills) {
    const fit = fitText(th.bodyFont, p.text, p.geo.w - 40, 44 * LH, { max: MIN_FONT, maxLines: 1 });
    if (fit.truncated) c.notes.push(`grandchild "${p.text}" truncated`);
    const sch = schedule(c, p.at, undefined, { s0: 0.9 });
    const txt = fit.truncated ? fit.lines.join('\n') : p.text;
    if (pairs) {
      add(c, { id: `${p.id}bg`, kind: 'rrect', ...px(c, p.geo), radius: p.geo.h / 2, overlap: false, fill: th.card, strokeColor: th.cardEdge, strokeWidth: 2 }, itemKeys(c, sch));
      textLayer(c, p.id, txt, { ...p.geo, w: p.geo.w - 24 }, { role: th.bodyFont, size: MIN_FONT, color: th.text, maxLines: 1, ellipsis: fit.truncated, keys: itemKeys(c, sch, { delay: 0.05, soft: true }) });
    } else {
      textLayer(c, p.id, txt, p.geo, { role: th.bodyFont, size: MIN_FONT, color: th.text, maxLines: 1, ellipsis: fit.truncated, bg: th.card, pad: 16, radius: 26, keys: itemKeys(c, sch) });
    }
  }
  c.cues = [rootJob.sch.tIn, ...c.cues];
  camera(c);
}

function buildVenn(c: C, reg: Region): void {
  const { th } = c;
  const items = c.spec.items, n = items.length;
  const cx = c.W / 2, cy = (reg.y0 + reg.y1) / 2;
  const rw = reg.x1 - reg.x0, rh = reg.y1 - reg.y0;
  const cols = [th.accent, th.accent2, th.good];
  let centers: P2[], r: number;
  if (n === 2) {
    const vertical = !c.fr.landscape;
    r = vertical ? Math.min(c.W * 0.3, rh / 3.05) : Math.min(rh / 2, rw / 3.05);
    const d = 1.05 * r;
    centers = vertical ? [[cx, cy - d / 2], [cx, cy + d / 2]] : [[cx - d / 2, cy], [cx + d / 2, cy]];
  } else {
    r = Math.min(c.W * 0.28, rh / 2.9, rw / 3.2);
    const s = 0.83 * r, h = (s * Math.sqrt(3)) / 2;
    centers = [[cx, cy - (2 * h) / 3], [cx - s / 2, cy + h / 3], [cx + s / 2, cy + h / 3]];
  }
  const centroid: P2 = [centers.reduce((a, p) => a + p[0], 0) / n, centers.reduce((a, p) => a + p[1], 0) / n];
  const size = Math.min(...items.map((it) => fitText(th.bodyFont, it.label, 0.9 * r, 130, { max: 48, maxLines: 2 }).size));
  items.forEach((it, i) => {
    const p = centers[i]!;
    const sch = schedule(c, c.cues[i]!, c.cues[i + 1], { active: false, s0: 0.8 });
    add(c, { id: `card${i}`, kind: 'ellipse', ...px(c, { cx: p[0], cy: p[1], w: 2 * r, h: 2 * r }), fill: cols[i]!, opacity: 0.35 }, itemKeys(c, sch));
    // label in the part of the circle no other circle covers
    let dir: P2;
    if (n === 2) { const q = centers[1 - i]!; const dx = p[0] - q[0], dy = p[1] - q[1], m = Math.hypot(dx, dy); dir = [dx / m, dy / m]; }
    else { const dx = p[0] - centroid[0], dy = p[1] - centroid[1], m = Math.hypot(dx, dy); dir = [dx / m, dy / m]; }
    const lp: P2 = [p[0] + dir[0] * 0.5 * r, p[1] + dir[1] * 0.5 * r];
    const w = Math.min(0.95 * r, 380), fit = fitText(th.bodyFont, it.label, w, 150, { max: size, min: size, maxLines: 2 });
    if (fit.truncated) c.notes.push(`label "${it.label}" truncated`);
    const lh = Math.ceil(fit.lines.length * size * LH + 6);
    textLayer(c, `label${i}`, fit.truncated ? fit.lines.join('\n') : it.label, { cx: lp[0], cy: lp[1], w, h: lh }, { role: th.bodyFont, size, color: th.text, maxLines: fit.lines.length, ellipsis: fit.truncated, keys: itemKeys(c, sch, { delay: 0.1 }) });
  });
  if (c.spec.center) {
    const w = Math.min(r * 1.0, 340);
    const fit = fitText(th.bodyFont, c.spec.center.label, w, 130, { max: size, min: MIN_FONT, maxLines: 2 });
    if (fit.truncated) c.notes.push(`overlap label "${c.spec.center.label}" truncated`);
    const lh = Math.ceil(fit.lines.length * fit.size * LH + 6);
    const at = Math.min(c.Tmax - 0.8, c.cues[items.length] ?? (c.cues.at(-1) ?? 1) + 0.7 * c.u);
    const sch = schedule(c, at, undefined, { s0: 0.8, ov: 0.04 });
    const cp: P2 = n === 2 ? [cx, cy] : centroid;
    textLayer(c, 'overlap', fit.truncated ? fit.lines.join('\n') : c.spec.center.label, { cx: cp[0], cy: cp[1], w, h: lh }, { role: th.bodyFont, size: fit.size, color: th.text, maxLines: fit.lines.length, ellipsis: fit.truncated, keys: itemKeys(c, sch, { delay: 0.05 }) });
  }
  camera(c);
}

function buildBeforeAfter(c: C, reg: Region): void {
  const { th } = c;
  const [before, after] = c.spec.items as [DiagramItem, DiagramItem];
  const cx = c.W / 2;
  const vertical = !c.fr.landscape;
  const gap = 170;
  const cardW = vertical ? Math.min(907, reg.x1 - reg.x0) : (reg.x1 - reg.x0 - gap) / 2;
  const textW = cardW - 26 - 110 - 22 - 26;
  // the before label goes on one line if it can (shrinking to the floor first); the after label may take two
  let size = 52;
  while (size > MIN_FONT && textWidth(th.bodyFont, size, before.label) > textW) size -= 2;
  const bLines = wrapLines(th.bodyFont, size, before.label, textW);
  const aLines = wrapLines(th.bodyFont, size, after.label, textW);
  const lines = Math.max(bLines.length, aLines.length, 1);
  const cardH = Math.min(vertical ? 300 : 360, Math.max(190, Math.ceil(lines * size * LH) + 96), vertical ? (reg.y1 - reg.y0 - gap) / 2 : reg.y1 - reg.y0);
  const cy = (reg.y0 + reg.y1) / 2;
  const gb: Rect = vertical ? { cx, cy: cy - (cardH + gap) / 2, w: cardW, h: cardH } : { cx: cx - (cardW + gap) / 2, cy, w: cardW, h: cardH };
  const ga: Rect = vertical ? { cx, cy: cy + (cardH + gap) / 2, w: cardW, h: cardH } : { cx: cx + (cardW + gap) / 2, cy, w: cardW, h: cardH };
  const tB = c.cues[0]!, tA = c.cues[1]!;
  const strikeAt = tB + (tA - tB) * 0.4;
  const jb: Job = { id: 'card0', geo: gb, variant: 'row', item: before, sch: schedule(c, tB, undefined, { active: false }), num: 1, muted: true, mark: 'bad' };
  const ja: Job = { id: 'card1', geo: ga, variant: 'row', item: after, sch: schedule(c, tA, undefined, { active: false, s0: 0.85, ov: 0.05 }), num: 2, mark: 'good', edge: th.accent };
  emitCard(c, jb, size);
  // one strike through the middle of each wrapped line of the before label
  const area = textArea('row', gb);
  const strikes = bLines.map((l, i) => {
    const w = textWidth(th.bodyFont, size, l);
    const y = gb.cy - (bLines.length * size * LH) / 2 + (i + 0.5) * size * LH + size * 0.04;
    return `M${f1(area.x0 - 8)} ${f1(y)} L${f1(area.x0 + w + 8)} ${f1(y)}`;
  });
  add(c, { id: 'strike', kind: 'path', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, view: { w: c.W, h: c.H }, d: strikes.join(' '), color: th.bad, stroke: 9, glow: 6,
    draw: [{ t: 0, to: 0 }, { t: r3(strikeAt), to: 0 }, { t: r3(strikeAt + 0.45 * c.u), to: 1, e: 'out' }] }, exitKeys(c));
  const [t0, t1] = [Math.max(strikeAt + 0.4 * c.u, tA - 0.5 * c.u), tA - 0.04];
  connectors(c, [link(gb, ga, t0, Math.max(t1, t0 + 0.1), 18)], 'arrow');
  emitCard(c, ja, size);
  c.cues = [tB, tA];
  camera(c);
}

function buildHeadline(c: C, reg: Region): void {
  const { th, spec } = c;
  const main0 = spec.title ?? spec.items[0]!.label;
  const support = spec.title ? spec.items[0]?.label : spec.items[0]?.note;
  let main = main0;
  if (!main.includes('*')) {
    // one accent word: the longest, unless the text is one short word
    const words = main.split(/\s+/);
    const longest = words.reduce((a, w, i) => (w.replace(/\W/g, '').length > words[a]!.replace(/\W/g, '').length ? i : a), 0);
    if (words.length > 1 && words[longest]!.replace(/\W/g, '').length >= 4) { words[longest] = `*${words[longest]}*`; main = words.join(' '); }
  }
  const w = reg.x1 - reg.x0 - 20;
  const supH = support ? 220 : 0;
  const availH = Math.min(reg.y1 - reg.y0 - supH - 80, c.fr.portrait ? 700 : 520);
  const fit = fitText(th.headFont, main, w, availH, { max: c.fr.landscape ? 120 : 108, min: 64, maxLines: 5 });
  if (fit.truncated) c.notes.push('headline truncated to fit');
  const bh = Math.ceil(fit.lines.length * fit.size * LH + 10);
  const blockH = bh + (support ? 70 + 110 : 0) + 40;
  const cy0 = (reg.y0 + reg.y1) / 2 - blockH / 2;
  const mainBox: Rect = { cx: c.W / 2, cy: cy0 + bh / 2, w, h: bh };
  // two slow rings behind the words
  const ringCy = mainBox.cy;
  [0, 1].forEach((i) => {
    const d = (c.fr.portrait ? 760 : 620) + i * 200;
    add(c, { id: `orbit${i}`, kind: 'ellipse', ...px(c, { cx: c.W / 2, cy: ringCy, w: d, h: d }), strokeColor: i ? th.accent2 : th.accent, strokeWidth: 3, opacity: 0.2, bleed: true },
      [{ t: 0, s: 0.9, o: 0 }, { t: 0.6 * c.u, s: 0.95, o: 1, e: 'out' }, { t: c.Tmax - 0.25, s: 1.08 + i * 0.04, o: 1, e: 'linear' }, { t: c.Tmax, s: 1.1 + i * 0.04, o: 0, e: 'io' }]);
  });
  textLayer(c, 'headline', fit.truncated ? fit.lines.join('\n') : main, mainBox, {
    role: th.headFont, size: fit.size, color: th.text, maxLines: fit.lines.length, ellipsis: fit.truncated, keys: exitKeys(c),
    anim: { by: 'word', at: r3(0.15 * c.u), stagger: r3(0.11 * c.u), d: r3(0.55 * c.u), e: 'out', from: { o: 0, y: 0.7 } },
  });
  const lineY = bottom(mainBox) + 36;
  add(c, { id: 'rule', kind: 'path', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, view: { w: c.W, h: c.H }, d: `M${f1(c.W / 2 - 110)} ${f1(lineY)} L${f1(c.W / 2 + 110)} ${f1(lineY)}`, color: th.accent, stroke: 8, glow: 8,
    draw: [{ t: 0, to: 0 }, { t: r3(0.5 * c.u), to: 0 }, { t: r3(1.0 * c.u), to: 1, e: 'out' }] }, exitKeys(c));
  if (support) {
    const sf = fitText(th.bodyFont, support, w, 220, { max: 56, maxLines: 3 });
    if (sf.truncated) c.notes.push(`support line "${support}" truncated`);
    const sh = Math.ceil(sf.lines.length * sf.size * LH + 6);
    textLayer(c, 'support', sf.truncated ? sf.lines.join('\n') : support, { cx: c.W / 2, cy: lineY + 36 + sh / 2, w, h: sh }, { role: th.bodyFont, size: sf.size, color: th.muted, maxLines: sf.lines.length, ellipsis: sf.truncated, keys: fadeKeys(c, 0.9 * c.u) });
  }
  c.cues = [0.15 * c.u];
  camera(c);
}

// --- Scene: an animated character, an illustrated object, a speech bubble ------------------------------------

function buildScene(c: C, reg: Region): void {
  const { th, spec } = c;
  const ch = spec.character!;
  const prop = spec.prop;
  const holds = ch.action === 'hold' && !!prop;
  const bubble = spec.items[0]?.label;
  const side = ch.side ?? 'right';
  const sN = side === 'right' ? 1 : -1;
  const rw = reg.x1 - reg.x0, rh = reg.y1 - reg.y0;
  const besideProp = !!prop && !holds;
  // the figure: tall, standing on the bottom of the region; pushed to one side when something sits beside it
  const bottomY = reg.y1 - 10;
  const cx = besideProp || bubble ? reg.x0 + rw / 2 - sN * rw * (besideProp ? 0.14 : 0.16) : reg.x0 + rw / 2;
  // the rig's box is 3 wide to 4 tall (room for a reaching arm) and must stay inside the region
  const height = Math.min(rh * (bubble ? 0.7 : prop ? 0.82 : 0.98), c.fr.landscape ? rh * 0.92 : 1150, (2 * Math.min(cx - reg.x0, reg.x1 - cx) - 4) / 0.75);
  const tChar = r3(0.1 * c.u);
  // a soft disc behind the figure separates it from the wall (faint: decoration, not content)
  const discD = Math.min(height * 0.78, 2 * (cx - reg.x0) - 8, 2 * (reg.x1 - cx) - 8);
  add(c, { id: 'disc', kind: 'ellipse', ...px(c, { cx, cy: bottomY - height * 0.47, w: discD, h: discD }), fill: mix(th.card, th.accent, 0.35), opacity: 0.25, overlap: true },
    [{ t: 0, s: 0.7, o: 0 }, { t: r3(0.5 * c.u), s: 1, o: 1, e: 'out' }, ...exitKeys(c)]);
  const res = compileCharacter({ action: ch.action, ...(ch.expression && { expression: ch.expression }), ...(ch.look !== undefined && { look: ch.look }), side },
    { cx, bottom: bottomY, height, W: c.W, H: c.H, tIn: tChar, D: c.D, theme: th, seed: `${spec.title ?? ''}|${bubble ?? ''}|${ch.action}` });
  for (const l of res.layers) c.layers.push(l);
  c.notes.push(...res.notes);
  const cues = [tChar];
  let anchor: { x: number; y: number } | undefined;
  if (prop) {
    const size = holds ? height * 0.26 : Math.min(rw * 0.36, height * 0.42);
    const pcx = holds ? res.hand.x + sN * size * 0.18 : reg.x0 + rw / 2 + sN * rw * 0.28;
    const pcy = holds ? res.hand.y - size * 0.32 : bottomY - height * 0.5;
    const tProp = r3(Math.min(c.D * 0.5, (holds ? 0.75 : 0.55) * c.u + 0.25));
    const pr = compileProp(prop, { cx: pcx, cy: pcy, size, W: c.W, H: c.H, tIn: tProp, D: c.D, palette: propPalette(th), idPrefix: 'prop' });
    for (const l of pr.layers) c.layers.push(l);
    anchor = pr.top;
    cues.push(tProp);
    c.notes.push(`prop: ${prop}`);
  }
  if (bubble) {
    const bw = Math.min(rw * (besideProp ? 0.5 : 0.56), 600);
    const fit = fitText(th.bodyFont, bubble, bw - 64, 300, { max: 60, min: 44, maxLines: 4 });
    if (fit.truncated) c.notes.push(`bubble "${bubble}" truncated`);
    const bh = Math.ceil(fit.lines.length * fit.size * LH + 56);
    const headTop = res.head.y - res.head.r;
    let bcx: number, bcy: number;
    if (anchor && besideProp) { bcx = anchor.x; bcy = anchor.y - 40 - bh / 2; }
    else { bcx = res.head.x + sN * (res.head.r + bw / 2 - 10); bcy = headTop - bh / 2 - 30; }
    bcx = clamp(bcx, reg.x0 + bw / 2, reg.x1 - bw / 2);
    bcy = clamp(bcy, reg.y0 + bh / 2, reg.y1 - bh / 2);
    const tB = r3(Math.min(c.D * 0.6, 0.9 * c.u + 0.3));
    const pop: K[] = [{ t: 0, s: 0.6, o: 0 }, { t: tB, s: 0.6, o: 0 }, { t: r3(tB + 0.4), s: 1, o: 1, e: 'back' }, ...exitKeys(c)];
    const box: Rect = { cx: bcx, cy: bcy, w: bw, h: bh };
    const dark = luminance(th.bg[0]) < 0.2;
    const fill = dark ? '#FFFFFF' : th.card;
    // tail toward the speaker's head (or down to the object)
    const tx = anchor && besideProp ? bcx : res.head.x + sN * res.head.r * 0.6;
    const ty = anchor && besideProp ? anchor.y - 8 : headTop + res.head.r * 0.4;
    const bx = clamp(tx, bcx - bw / 2 + 50, bcx + bw / 2 - 50), by = bottom(box) - 4;
    const tipY = Math.min(ty, by + 70);
    if (tipY > by + 16) {
      const x0 = Math.min(bx - 26, tx) - 2, x1 = Math.max(bx + 26, tx) + 2, y0 = by - 2, y1 = tipY + 2;
      const tr: Rect = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
      const n = (x: number, y: number) => `${r3(x - left(tr))} ${r3(y - top(tr))}`;
      add(c, { id: 'tail', kind: 'path', ...px(c, tr), view: { w: r3(tr.w), h: r3(tr.h) }, d: `M${n(bx - 24, by)} L${n(bx + 24, by)} L${n(tx, tipY)} Z`, fill, stroke: 0, overlap: true }, pop);
    }
    add(c, { id: 'bubble', kind: 'rrect', ...px(c, box), radius: 34, fill, strokeColor: dark ? '#FFFFFF' : th.cardEdge, strokeWidth: 2, shadow: c.shadow, overlap: false }, pop);
    const ink = contrast('#1F2430', fill) >= 4.5 ? '#1F2430' : th.text;
    textLayer(c, 'say', fit.truncated ? fit.lines.join('\n') : bubble, { ...box, w: bw - 64, h: bh - 40 }, {
      role: th.bodyFont, size: fit.size, color: ink, maxLines: fit.lines.length, ellipsis: fit.truncated,
      keys: [{ t: 0, o: 0 }, { t: r3(tB + 0.15), o: 0 }, { t: r3(tB + 0.45), o: 1, e: 'out' }, ...exitKeys(c)],
    });
    cues.push(tB);
  }
  c.cues = cues;
  camera(c);
}

// ---------------------------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------------------------

function cueTimes(spec: DiagramSpec, n: number, D: number): number[] {
  const items: DiagramItem[] = spec.kind === 'compare' && spec.columns
    ? Array.from({ length: Math.max(spec.columns[0].length, spec.columns[1].length) * 2 }, (_, i) => spec.columns![i % 2]![Math.floor(i / 2)] ?? { label: '' })
    : spec.items;
  const raw = Array.from({ length: n }, (_, i) => items[i]?.cue ?? D * (0.15 + (n > 1 ? (0.6 * i) / (n - 1) : 0.05)));
  const gap = Math.min(0.25, D * 0.05);
  const out: number[] = [];
  raw.forEach((t, i) => out.push(i ? Math.max(t, out[i - 1]! + gap) : Math.max(0.05, t)));
  const last = out.at(-1) ?? 0, lim = D * 0.85;
  const scaled = last > lim ? out.map((t) => (t * lim) / last) : out;
  return scaled.map((t) => r3(t));
}

/** Compile one diagram into scene content. Throws FrameError E_INPUT for an invalid spec. */
function buildDiagram(spec: DiagramSpec, o: DiagramOptions, th: DiagramTheme, ratio: DiagramRatio, k: number): C {
  const D = o.duration;
  const real = frameOf(ratio);
  // k > 1 lays the diagram out in a frame 1/k the size; every px (fonts included) is multiplied by k on the way out
  const fr: Frame = { ...real, W: real.W / k, H: real.H / k, x0: real.x0 / k, x1: real.x1 / k, y0: real.y0 / k, y1: real.y1 / k };
  const kind = spec.kind;
  const n = kind === 'compare' ? (spec.columns ? spec.columns[0].length + spec.columns[1].length : spec.items.length) : Math.max(kind === 'headline' ? 1 : 0, spec.items.length) + (kind === 'venn' && spec.center ? 1 : 0);
  const dark = luminance(th.bg[0]) < 0.2;
  const c: C = {
    W: fr.W, H: fr.H, D, Tmax: r3(D - 0.04), u: clamp(D / 4, 0.3, 1), fr, th, spec,
    layers: [], notes: [], styles: [], rand: rngOf(o.seed ?? `${kind}|${spec.title ?? ''}|${spec.items[0]?.label ?? ''}`),
    cues: cueTimes(spec, n, D), focus: false, maxLayers: o.maxLayers ?? 32,
    shadow: { color: dark ? '#00000059' : '#0F172A38', blur: 30, x: 0, y: 12 },
    exitAt: r3(Math.max(D - Math.min(0.25, D * 0.35), 0.05)),
  };
  c.focus = (spec.focus ?? (n >= 3 ? 'sequential' : 'none')) === 'sequential' && ['flow', 'cycle', 'hub', 'timeline', 'list'].includes(kind);
  background(c);
  let reg: Region = { x0: fr.x0, x1: fr.x1, y0: fr.y0, y1: fr.y1 };
  const titleIsRoot = (kind === 'hub' || kind === 'tree') && !spec.center;
  if (spec.title && kind !== 'headline' && !titleIsRoot) {
    const t = addTitle(c);
    reg = { ...reg, y0: t.y0 };
  }
  switch (kind) {
    case 'flow': buildFlow(c, reg, false); break;
    case 'list': buildFlow(c, reg, true); break;
    case 'cycle': buildCycle(c, reg); break;
    case 'hub': buildHub(c, reg); break;
    case 'timeline': buildTimeline(c, reg); break;
    case 'compare': buildCompare(c, reg); break;
    case 'stat': buildStat(c, reg); break;
    case 'funnel': buildFunnel(c, reg); break;
    case 'tree': buildTree(c, reg); break;
    case 'venn': buildVenn(c, reg); break;
    case 'before-after': buildBeforeAfter(c, reg); break;
    case 'headline': buildHeadline(c, reg); break;
    case 'scene': buildScene(c, reg); break;
  }
  // Fit the scene's layer cap: drop what a viewer misses least, in order.
  const drops: [string, (l: Obj) => boolean][] = [
    ['the grid', (l) => l.id === 'grid'], ['a glow', (l) => l.id === 'glow1'], ['the focus ring', (l) => l.id === 'ring'],
  ];
  for (const [what, match] of drops) {
    if (c.layers.length <= c.maxLayers) break;
    const before = c.layers.length;
    c.layers = c.layers.filter((l) => !match(l));
    if (c.layers.length < before) c.notes.push(`dropped ${what} to stay inside ${c.maxLayers} layers`);
  }
  if (c.layers.length > c.maxLayers) throw new FrameError('E_INPUT', `diagram: needs ${c.layers.length} layers, at most ${c.maxLayers} fit; use fewer items`);
  return c;
}

const BACKDROP = /^(bg|glow\d|grid|ring)$/;
/** Extent of the content (title included) in real px; text boxes count for height only (they are often wider than their words). */
function contentBounds(c: C, real: Frame): { x0: number; x1: number; y0: number; y1: number } | undefined {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const l of c.layers) {
    if (BACKDROP.test(String(l.id)) || l.bleed) continue;
    const x = l.x as number, y = l.y as number, w = l.w as number, h = l.h as number;
    if (l.kind !== 'text') { x0 = Math.min(x0, (x - w / 2) * real.W); x1 = Math.max(x1, (x + w / 2) * real.W); }
    y0 = Math.min(y0, (y - h / 2) * real.H); y1 = Math.max(y1, (y + h / 2) * real.H);
  }
  return Number.isFinite(y0) ? { x0: Number.isFinite(x0) ? x0 : real.x0, x1: Number.isFinite(x1) ? x1 : real.x1, y0, y1 } : undefined;
}

/** Font size after the k-times scale-up: labels stay readable but are capped, titles a little higher. */
function scaleFont(size: number, k: number): number {
  if (k === 1) return size;
  if (size <= 56) return Math.min(Math.round(size * k), Math.max(size, 64));
  if (size <= 100) return Math.min(Math.round(size * k), Math.max(size, 96));
  return Math.round(size * k);
}

/** Compile one diagram into scene content. Throws FrameError E_INPUT for an invalid spec. */
export function compileDiagram(spec: DiagramSpec, o: DiagramOptions): DiagramResult {
  const v = validateDiagram(spec);
  if (!v.ok) throw new FrameError('E_INPUT', `diagram: ${v.errors.join('; ')}`);
  if (!(o.duration > 0.1)) throw new FrameError('E_INPUT', 'diagram: duration must exceed 0.1 s');
  const th = typeof o.theme === 'string' ? THEMES[o.theme] : o.theme ?? THEMES.midnight!;
  if (!th) throw new FrameError('E_INPUT', `diagram: unknown theme "${String(o.theme)}"; one of ${Object.keys(THEMES).join(', ')}`);
  const ratio = o.ratio ?? '9:16';
  const real = frameOf(ratio);
  const uw = real.x1 - real.x0, uh = real.y1 - real.y0;
  let k = 1;
  let c = buildDiagram(spec, o, th, ratio, k);
  let bb = contentBounds(c, real);
  // scale up until the content fills about 80% of the usable height or 88% of its width
  for (let it = 0; it < 2 && bb; it++) {
    const want = Math.min((0.8 * uh) / Math.max(1, bb.y1 - bb.y0), (0.88 * uw) / Math.max(1, bb.x1 - bb.x0));
    const k2 = Math.min(1.5, k * want);
    if (k2 < k * 1.04) break;
    let c2: C;
    try { c2 = buildDiagram(spec, o, th, ratio, k2); } catch { break; }
    const b2 = contentBounds(c2, real);
    if (!b2 || b2.y1 - b2.y0 > uh + 1 || b2.x1 - b2.x0 > uw + 1) break;
    c = c2; bb = b2; k = k2;
  }
  // centre the content (title included) between the top margin and the caption band
  if (bb) {
    const dy = ((real.y0 + real.y1) / 2 - (bb.y0 + bb.y1) / 2) / real.H;
    if (Math.abs(dy) > 0.0005) for (const l of c.layers) if (!/^(bg|glow\d|grid)$/.test(String(l.id))) l.y = r5((l.y as number) + dy);
  }
  const styles = c.styles.map((st) => ({ ...st, size: scaleFont(st.size, k) }));
  return { content: { styles, layers: c.layers, ...(c.camera && { camera: c.camera }) }, notes: c.notes, cues: c.cues };
}

/**
 * Phase 4A composition intelligence and motion presets.
 *
 * An agent states intent ("lower third for Dr. Rao, cardiologist") and FRAME decides, deterministically:
 *  - where it goes: a small constraint solver places each element inside the platform safe zone while
 *    avoiding the caption band, reserved presenter regions and caller-supplied regions;
 *  - how big the type is: a frame-relative type scale fitted to the box with measured text;
 *  - how it moves and when: a style profile fixes easing, durations, stagger and a timing beat so
 *    every element of an edit shares one rhythm.
 * Output is ordinary Visual Scene ops, validated by the same scene checker as hand-written specs.
 */
import {
  arr, bool, num, obj, oneOf, str, union, formatIssues, FrameError,
  visualSceneSchema, defaultCaptions, type Infer, type Ratio, type VisualScene, RATIOS, type Ease,
} from '../../core/src/index.ts';
import { canvasModule, parseAccentMarkup, wrapMeasuredText } from '../../motion/src/vector.ts';
import { resolveFont } from '../../motion/src/fonts.ts';
import { captionLayout } from '../../motion/src/captions.ts';

export const PRESET_KINDS = [
  'lower_third', 'callout', 'ui_demo', 'animated_diagram', 'dynamic_chart', 'kinetic_title',
  'media_card', 'media_split', 'media_pip', 'media_focus', 'kinetic_list',
  'keyword_pop', 'chapter_card', 'pull_quote', 'stat_counter', 'compare', 'end_card', 'compose',
] as const;
export type PresetKind = (typeof PRESET_KINDS)[number];
export type TextMotion = 'mask-rise' | 'typewriter' | 'pop-emph' | 'highlight-sweep';

// ---- style profiles ----
export interface StyleProfile {
  palette: { panel: string; panelEnd: string; text: string; muted: string; accent: string; accent2: string; accentText: string; line: string };
  head: string;
  body: string;
  /** Type scale as fractions of frame height (portrait); landscape multiplies by 1.45. */
  scale: { hero: number; head: number; sub: number; label: number };
  radius: number;
  ease: Ease;
  exit: Ease;
  enter: number;
  stagger: number;
  /** Timing beat (s): elements of one preset start on multiples of it. */
  beat: number;
  textBy: 'char' | 'word' | 'line';
  textMotion: TextMotion;
  shadow: boolean;
}
export const STYLE_PROFILES: Record<string, StyleProfile> = {
  editorial: { palette: { panel: '#0F172AE6', panelEnd: '#1E293BE6', text: '#F8FAFC', muted: '#CBD5E1', accent: '#38BDF8', accent2: '#818CF8', accentText: '#0B1220', line: '#38BDF8' },
    head: 'serif', body: 'regular', scale: { hero: 0.088, head: 0.05, sub: 0.024, label: 0.019 }, radius: 18, ease: 'expo', exit: 'in', enter: 0.6, stagger: 0.08, beat: 0.2, textBy: 'word', textMotion: 'mask-rise', shadow: true },
  bold: { palette: { panel: '#111111F0', panelEnd: '#1A1A1AF0', text: '#FFFFFF', muted: '#E5E5E5', accent: '#FACC15', accent2: '#FB7185', accentText: '#111111', line: '#FACC15' },
    head: 'display', body: 'bold', scale: { hero: 0.1, head: 0.058, sub: 0.026, label: 0.021 }, radius: 10, ease: 'snap', exit: 'in', enter: 0.45, stagger: 0.03, beat: 0.15, textBy: 'char', textMotion: 'pop-emph', shadow: true },
  minimal: { palette: { panel: '#FFFFFFEE', panelEnd: '#F1F5F9EE', text: '#0F172A', muted: '#475569', accent: '#2563EB', accent2: '#0D9488', accentText: '#FFFFFF', line: '#2563EB' },
    head: 'bold', body: 'regular', scale: { hero: 0.082, head: 0.044, sub: 0.022, label: 0.018 }, radius: 4, ease: 'smooth', exit: 'smooth', enter: 0.7, stagger: 0.12, beat: 0.25, textBy: 'line', textMotion: 'highlight-sweep', shadow: false },
  documentary: { palette: { panel: '#0A0A0ACC', panelEnd: '#141414CC', text: '#F5F5F4', muted: '#D6D3D1', accent: '#EAB308', accent2: '#A8A29E', accentText: '#0A0A0A', line: '#A8A29E' },
    head: 'serif', body: 'regular', scale: { hero: 0.08, head: 0.042, sub: 0.022, label: 0.018 }, radius: 2, ease: 'smooth', exit: 'smooth', enter: 0.9, stagger: 0.15, beat: 0.3, textBy: 'line', textMotion: 'mask-rise', shadow: false },
  sports: { palette: { panel: '#0B1F3AF0', panelEnd: '#12305AF0', text: '#FFFFFF', muted: '#BFDBFE', accent: '#F97316', accent2: '#FACC15', accentText: '#FFFFFF', line: '#F97316' },
    head: 'display', body: 'bold', scale: { hero: 0.105, head: 0.06, sub: 0.027, label: 0.022 }, radius: 8, ease: 'back', exit: 'in', enter: 0.4, stagger: 0.025, beat: 0.12, textBy: 'char', textMotion: 'pop-emph', shadow: true },
  tech: { palette: { panel: '#020617EB', panelEnd: '#0F172AEB', text: '#E2E8F0', muted: '#94A3B8', accent: '#22D3EE', accent2: '#A78BFA', accentText: '#020617', line: '#22D3EE' },
    head: 'bold', body: 'mono', scale: { hero: 0.088, head: 0.048, sub: 0.023, label: 0.019 }, radius: 14, ease: 'expoio', exit: 'in', enter: 0.55, stagger: 0.05, beat: 0.18, textBy: 'word', textMotion: 'typewriter', shadow: true },
};

const SAFE: Record<string, { left: number; top: number; right: number; bottom: number }> = {
  reels: { left: 0.05, top: 0.08, right: 0.11, bottom: 0.21 },
  shorts: { left: 0.05, top: 0.08, right: 0.12, bottom: 0.22 },
  tiktok: { left: 0.05, top: 0.09, right: 0.12, bottom: 0.22 },
  youtube: { left: 0.05, top: 0.06, right: 0.05, bottom: 0.10 },
  square: { left: 0.05, top: 0.06, right: 0.05, bottom: 0.10 },
  default: { left: 0.05, top: 0.06, right: 0.05, bottom: 0.12 },
};

const id = str({ min: 1, max: 48, pattern: /^[A-Za-z][\w-]*$/ });
const region = obj({ x: num({ min: 0, max: 1 }), y: num({ min: 0, max: 1 }), w: num({ min: 0.01, max: 1 }), h: num({ min: 0.01, max: 1 }) });
const point = obj({ x: num({ min: 0, max: 1 }), y: num({ min: 0, max: 1 }) });
const color = str({ pattern: /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/ });

export const presetSchema = obj({
  kind: oneOf(PRESET_KINDS),
  id: id.default('fx1'),
  at: num({ min: 0 }).default(0),
  duration: num({ min: 0.8, max: 60 }).default(4),
  ratio: oneOf(['9:16', '16:9', '1:1', '4:5'] as const).optional(),
  platform: oneOf(['reels', 'shorts', 'tiktok', 'youtube', 'square', 'default'] as const).default('default'),
  profile: oneOf(Object.keys(STYLE_PROFILES) as [string, ...string[]]).default('editorial'),
  accent: color.optional(),
  accent2: color.optional(),
  z: num({ int: true, min: -100, max: 100 }).default(9),
  /** Regions to keep clear (frame fractions, centre + size), e.g. a presenter's face or a product. */
  avoid: arr(region, { max: 8 }).default([]),
  /** Preferred quiet frame zones (e.g. from footage quietRegions) when place='free' or 'auto'. */
  quiet: arr(obj({ x: num({ min: 0, max: 1 }), y: num({ min: 0, max: 1 }), w: num({ min: 0.01, max: 1 }), h: num({ min: 0.01, max: 1 }), activity: num().optional() }), { max: 8 }).default([]),
  place: union([oneOf(['auto', 'top', 'upper', 'center', 'lower', 'free'] as const), point]).default('auto'),
  variant: oneOf(['auto', 'plate', 'bare', 'band', 'fullscreen', 'zoom'] as const).default('auto'),
  rule: oneOf(['auto', 'none', 'underline', 'bar'] as const).default('auto'),
  headFamily: str({ min: 1, max: 80 }).optional(),
  bodyFamily: str({ min: 1, max: 80 }).optional(),
  panel: color.optional(),
  panelEnd: color.optional(),
  textColor: color.optional(),
  mutedColor: color.optional(),
  energy: oneOf(['calm', 'balanced', 'energetic'] as const).default('balanced'),
  textMotion: oneOf(['auto', 'mask-rise', 'typewriter', 'pop-emph', 'highlight-sweep'] as const).default('auto'),
  sizeTier: oneOf(['auto', 'hero', 'title', 'label'] as const).default('auto'),
  icon: str({ min: 1, max: 40 }).optional(),
  /** Mean luma (0–255) of the footage behind the graphic: unbacked text gets a plate when its contrast is too low. */
  backdrop: num({ min: 0, max: 255 }).optional(),
  title: str({ min: 1, max: 140 }).optional(),
  subtitle: str({ min: 1, max: 200 }).optional(),
  side: oneOf(['auto', 'left', 'right'] as const).default('auto'),
  target: point.optional(),
  label: str({ min: 1, max: 80 }).optional(),
  asset: id.optional(),
  /** media_card: width / height of the asset, so the card keeps it uncropped and readable. */
  aspect: num({ min: 0.2, max: 5 }).optional(),
  /** media_split: the second medium (e.g. the presenter's own footage), its source time and aspect. */
  asset2: id.optional(),
  in2: num({ min: 0, max: 86400 }).default(0),
  aspect2: num({ min: 0.2, max: 5 }).optional(),
  /** Phase 13: the primary medium is a video (screen recording) rather than a still; its source time. */
  mediaVideo: bool().default(false),
  in1: num({ min: 0, max: 86400 }).default(0),
  /** media_focus/ui_demo: normalized crop region {x,y,w,h} or multi-region sequence. */
  region: obj({ x: num({ min: 0, max: 1 }), y: num({ min: 0, max: 1 }), w: num({ min: 0.05, max: 1 }), h: num({ min: 0.05, max: 1 }) }).optional(),
  regions: arr(obj({ x: num({ min: 0, max: 1 }), y: num({ min: 0, max: 1 }), w: num({ min: 0.05, max: 1 }), h: num({ min: 0.05, max: 1 }), t: num({ min: 0 }).optional(), label: str({ min: 1, max: 48 }).optional() }), { min: 1, max: 10 }).optional(),
  assets: arr(str(), { min: 1, max: 10 }).optional(),
  /** media_pip: the speaker card's corner. */
  corner: oneOf(['tl', 'tr', 'bl', 'br'] as const).optional(),
  clicks: arr(obj({ x: num({ min: 0, max: 1 }), y: num({ min: 0, max: 1 }), t: num({ min: 0 }), label: str({ min: 1, max: 40 }).optional() }), { min: 1, max: 12 }).optional(),
  nodes: arr(str({ min: 1, max: 48 }), { min: 2, max: 8 }).optional(),
  nodeTimes: arr(num({ min: 0, max: 60 }), { max: 8 }).optional(),
  /** kinetic_list: rows that enter at their own time (s from the start), e.g. when each is spoken; optional colour swatch. */
  items: arr(obj({ text: str({ min: 1, max: 60 }), t: num({ min: 0, max: 60 }).default(0), swatch: arr(color, { min: 1, max: 3 }).optional() }), { min: 1, max: 6 }).optional(),
  mark: oneOf(['x', 'check', 'num', 'dot'] as const).default('dot'),
  /** kinetic_list: strike each row through just after it appears (things to avoid, myths, rejected options). */
  strike: bool().default(false),
  edges: arr(arr(num({ int: true, min: 0, max: 7 }), { min: 2, max: 2 }), { max: 16 }).optional(),
  layout: oneOf(['auto', 'row', 'column', 'grid', 'timeline', 'cycle'] as const).default('auto'),
  stat: obj({ value: num(), unit: str({ max: 16 }).default(''), label: str({ max: 80 }).default(''), prefix: str({ max: 12 }).default('') }).optional(),
  compare: obj({ leftTitle: str({ min: 1, max: 60 }), leftPoints: arr(str({ min: 1, max: 80 }), { min: 1, max: 4 }), rightTitle: str({ min: 1, max: 60 }), rightPoints: arr(str({ min: 1, max: 80 }), { min: 1, max: 4 }) }).optional(),
  sectionNumber: num({ int: true, min: 1, max: 99 }).optional(),
  /** ui_demo / media_focus: dim surroundings outside highlighted control/region. */
  spotlight: bool().default(false),
  /** compose: declarative multi-block auto-layout preset (zero manual pixel coordinates). */
  composeLayout: oneOf(['stack', 'split', 'columns', 'band-top', 'band-lower', 'overlay'] as const).default('stack'),
  blocks: arr(obj({
    kind: oneOf(['kicker', 'headline', 'body', 'badge', 'stat', 'media', 'icon', 'rule', 'list'] as const),
    text: str({ min: 1, max: 240 }).optional(),
    value: union([str(), num()]).optional(),
    unit: str({ max: 16 }).optional(),
    label: str({ max: 80 }).optional(),
    asset: id.optional(),
    mediaVideo: bool().optional(),
    aspect: num({ min: 0.2, max: 5 }).optional(),
    in1: num({ min: 0 }).optional(),
    region: region.optional(),
    icon: str({ min: 1, max: 40 }).optional(),
    items: arr(str({ min: 1, max: 60 }), { min: 1, max: 5 }).optional(),
    color: color.optional(),
    align: oneOf(['left', 'center', 'right'] as const).optional(),
    sizeTier: oneOf(['auto', 'hero', 'title', 'label'] as const).optional(),
    textMotion: oneOf(['auto', 'mask-rise', 'typewriter', 'pop-emph', 'highlight-sweep'] as const).optional(),
  }), { min: 1, max: 8 }).optional(),
  chart: obj({
    chartType: oneOf(['bar', 'hbar', 'line', 'ring'] as const),
    data: arr(obj({ label: str({ min: 1, max: 40 }), value: num({ min: 0, max: 1e9 }) }), { min: 1, max: 12 }),
    unit: str({ max: 16 }).default(''),
    max: num({ min: 0.001, max: 1e9 }).optional(),
    /** Label of the datum that carries the accent (default: the largest value). */
    highlight: str({ min: 1, max: 40 }).optional(),
  }).optional(),
});
export type PresetIntent = Infer<typeof presetSchema>;

/** WCAG contrast ratio between a #RRGGBB colour and a background of mean luma 0–255 (treated as a grey). */
export function contrastOnLuma(hex: string, luma: number): number {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const lt = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!, lb = lin(luma / 255);
  return (Math.max(lt, lb) + 0.05) / (Math.min(lt, lb) + 0.05);
}

export interface Box { x: number; y: number; w: number; h: number }
export interface PresetCorrection { code: string; msg: string }

const overlap = (a: Box, b: Box) => {
  const v = Math.max(0, Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)) *
    Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2));
  return v < 1e-12 ? 0 : v; // touching edges are not an overlap
};

/**
 * Deterministic placement: the centre that keeps a w×h box inside `area`, minimizes overlap with
 * `avoid` (weighted heavily) and then the distance to `prefer`. Scans a 0.01 grid.
 */
export function placeBox(w: number, h: number, prefer: { x: number; y: number }, area: Box, avoid: Box[]): { box: Box; overlap: number } {
  let best: { box: Box; overlap: number; score: number } | undefined;
  const x0 = area.x - area.w / 2 + w / 2, x1 = area.x + area.w / 2 - w / 2;
  const y0 = area.y - area.h / 2 + h / 2, y1 = area.y + area.h / 2 - h / 2;
  if (x1 < x0 - 1e-9 || y1 < y0 - 1e-9) throw new FrameError('E_RANGE', `a ${w.toFixed(2)}×${h.toFixed(2)} element does not fit the safe area`);
  for (let y = y0; y <= y1 + 1e-9; y += 0.01) {
    for (let x = x0; x <= x1 + 1e-9; x += 0.01) {
      const box = { x, y, w, h };
      const ov = avoid.reduce((s, a) => s + overlap(box, a), 0);
      const score = ov * 1000 + Math.hypot(x - prefer.x, y - prefer.y);
      if (!best || score < best.score - 1e-12) best = { box, overlap: ov, score };
    }
  }
  return { box: best!.box, overlap: best!.overlap };
}

/**
 * Height a single unwrapped line needs on this platform: the font's ascent + descent (what the scene
 * validator checks) or the line height, whichever is larger, plus 2 px of rounding headroom.
 */
function singleLineHeight(c: { measureText: (t: string) => { fontBoundingBoxAscent: number; fontBoundingBoxDescent: number } }, text: string, size: number, lineHeight: number): number {
  const m = c.measureText(text);
  return Math.max(size * lineHeight, m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) + 2;
}

/** Largest font size ≤ max whose measured wrap fits boxW×boxH in ≤ maxLines lines. */
export function fitText(text: string, weight: string, boxW: number, boxH: number, max: number, min: number, maxLines: number, lineHeight = 1.22): { size: number; lines: number; shrunk: boolean; lineH: number } {
  const plain = parseAccentMarkup(text).plain;
  const font = resolveFont(weight);
  const { createCanvas, GlobalFonts } = canvasModule();
  if (font.file) GlobalFonts.registerFromPath(font.file, font.name);
  const c = createCanvas(1, 1).getContext('2d');
  const top = Math.max(min, Math.floor(max));
  const bold = weight !== 'regular' && weight !== 'mono';
  const words = plain.split(/\s+/).filter(Boolean);
  for (let s = top; s >= min; s -= 1) {
    c.font = `${bold ? '700 ' : ''}${s}px "${font.name}"`;
    if (words.some((wd) => c.measureText(wd).width > boxW)) continue;
    const lines = wrapMeasuredText(c, plain, boxW);
    if (lines.length <= maxLines && lines.length * s * lineHeight <= boxH) return { size: s, lines: lines.length, shrunk: s < top, lineH: singleLineHeight(c, plain, s, lineHeight) };
  }
  c.font = `${bold ? '700 ' : ''}${min}px "${font.name}"`;
  return { size: min, lines: maxLines, shrunk: true, lineH: singleLineHeight(c, plain, min, lineHeight) };
}

/**
 * Narrowest box width (px) that keeps `text` on the same number of lines as at `maxW`: balances
 * multi-line headings so the last line is not a stranded single word.
 */
export function balancedWidth(text: string, weight: string, size: number, maxW: number): number {
  const plain = parseAccentMarkup(text).plain;
  const font = resolveFont(weight);
  const c = canvasModule().createCanvas(1, 1).getContext('2d');
  const bold = weight !== 'regular' && weight !== 'mono';
  c.font = `${bold ? '700 ' : ''}${size}px "${font.name}"`;
  const n = wrapMeasuredText(c, plain, maxW).length;
  const maxWord = Math.max(0, ...plain.split(/\s+/).filter(Boolean).map((wd) => c.measureText(wd).width));
  if (n <= 1) return Math.min(maxW, Math.max(c.measureText(plain).width, maxWord) + 8);
  let lo = Math.min(maxW, Math.max(maxW / n, maxWord + 8)), hi = maxW;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (wrapMeasuredText(c, plain, mid).length <= n) hi = mid; else lo = mid;
  }
  return Math.min(maxW, Math.ceil(hi) + 8);
}

/** Compile a motion preset intent into a validated scene op. */
export function compilePreset(raw: unknown, defaults: { ratio?: Ratio; captionPos?: 'lower' | 'middle' | 'upper' } = {}): { ops: Record<string, unknown>[]; spec: VisualScene; corrections: PresetCorrection[] } {
  const parsed = presetSchema.parse(raw);
  if (!parsed.ok) throw new FrameError('E_INPUT', `invalid preset intent: ${formatIssues(parsed.issues)}`);
  const inp = parsed.value;
  const ratio: Ratio = inp.ratio ?? defaults.ratio ?? '9:16';
  const [W, H] = RATIOS[ratio];
  const portrait = H > W;
  const P = { ...STYLE_PROFILES[inp.profile]! };
  if (inp.headFamily) P.head = inp.headFamily;
  if (inp.bodyFamily) P.body = inp.bodyFamily;
  if (inp.energy === 'calm') {
    P.enter *= 1.35;
    P.stagger *= 1.3;
    P.ease = 'smooth';
    P.exit = 'smooth';
  } else if (inp.energy === 'energetic') {
    P.enter *= 0.72;
    P.stagger *= 0.75;
    P.beat *= 0.8;
    P.ease = 'back';
  }
  if (inp.textMotion !== 'auto') P.textMotion = inp.textMotion;
  const srgbLum = (hex: string) => {
    const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  };
  const panelHex = inp.panel ? (inp.panel.length >= 9 ? inp.panel : `${inp.panel.slice(0, 7)}EB`) : undefined;
  const panelEndHex = inp.panelEnd ? (inp.panelEnd.length >= 9 ? inp.panelEnd : `${inp.panelEnd.slice(0, 7)}F5`)
    : inp.panel ? (inp.panel.length >= 9 ? inp.panel : `${inp.panel.slice(0, 7)}F5`) : undefined;
  const adaptiveText = inp.panel && !inp.textColor
    ? (srgbLum(inp.panel) > 0.36 ? { text: '#0F172A', muted: '#475569' } : { text: '#F8FAFC', muted: '#CBD5E1' })
    : undefined;
  const pal = {
    ...P.palette,
    ...(panelHex && { panel: panelHex }),
    ...(panelEndHex && { panelEnd: panelEndHex }),
    ...(adaptiveText && { text: adaptiveText.text, muted: adaptiveText.muted }),
    ...(inp.textColor && { text: inp.textColor }),
    ...(inp.mutedColor && { muted: inp.mutedColor }),
    ...(inp.accent ? { accent: inp.accent, line: inp.accent } : {}),
    ...(inp.accent2 && { accent2: inp.accent2 }),
  };
  const safe = SAFE[inp.platform]!;
  const corrections: PresetCorrection[] = [];
  const area: Box = { x: (safe.left + 1 - safe.right) / 2, y: (safe.top + 1 - safe.bottom) / 2, w: 1 - safe.left - safe.right - 0.02, h: 1 - safe.top - safe.bottom - 0.02 };
  const cap = defaults.captionPos ?? 'lower';
  const capStyle = { ...defaultCaptions(), pos: cap };
  const capLayout = captionLayout(capStyle, W, H);
  const captionBand: Box | undefined = cap === 'middle' ? undefined : { x: capLayout.x / W, y: capLayout.y / H, w: 1, h: capLayout.size * (capStyle.style === 'kinetic' ? 3.2 : 2.8) / H };
  const avoid: Box[] = [...(captionBand ? [captionBand] : []), ...inp.avoid];
  const px = (f: number) => f * H * (portrait ? 1 : 1.45);
  const D = inp.duration;
  const out = Math.max(D - 0.45, D * 0.8); // exit start
  const beat = (n: number) => Math.min(D * 0.5, n * P.beat);
  const styles: Record<string, unknown>[] = [];
  const layers: Record<string, unknown>[] = [];
  const camera: Record<string, unknown>[] = [];
  const style = (sid: string, weight: string, size: number, col: string) => styles.push({ id: sid, font: weight, size: Math.round(size), color: col });
  const preferPoint = (fallback: { x: number; y: number }): { x: number; y: number } => {
    if (typeof inp.place === 'object') return inp.place;
    if (inp.place === 'top') return { x: area.x, y: Math.max(area.y - area.h / 2 + 0.1, safe.top + 0.12) };
    if (inp.place === 'upper') return { x: area.x, y: area.y - area.h * 0.24 };
    if (inp.place === 'lower') return { x: area.x, y: area.y + area.h * 0.22 };
    if (inp.place === 'center') return { x: area.x, y: area.y };
    if (inp.place === 'free' && inp.quiet.length) {
      const q = [...inp.quiet].sort((a, b) => (b.w * b.h - avoid.reduce((s, v) => s + overlap(b, v), 0) * 10) - (a.w * a.h - avoid.reduce((s, v) => s + overlap(a, v), 0) * 10))[0]!;
      return { x: q.x, y: q.y };
    }
    return fallback;
  };
  const place = (w: number, h: number, prefer: { x: number; y: number }, what: string, extraAvoid: Box[] = []) => {
    const targetPrefer = preferPoint(prefer);
    const r = placeBox(w, h, targetPrefer, area, [...avoid, ...extraAvoid]);
    if (r.overlap > 1e-6) corrections.push({ code: 'unavoidable-overlap', msg: `${what}: no position clears every reserved region (overlap ${(r.overlap * 100).toFixed(2)}% of frame)` });
    if (Math.hypot(r.box.x - targetPrefer.x, r.box.y - targetPrefer.y) > 0.02) corrections.push({ code: 'placement', msg: `${what} moved to (${r.box.x.toFixed(2)}, ${r.box.y.toFixed(2)}) to stay in the safe area and clear reserved regions` });
    return r.box;
  };
  const topEdge = area.y - area.h / 2;
  const capTopGlobal = captionBand && cap === 'lower' ? captionBand.y - captionBand.h / 2 - 0.015 : area.y + area.h / 2;
  const isCaptionProxy = (v: Box) => !!captionBand && Math.abs(v.y - captionBand.y) < 0.08 && Math.abs(v.h - captionBand.h) < 0.08 && Math.abs(v.w - captionBand.w) < 0.18;
  const subjectAvoid = inp.avoid.filter((v) => v.h < 0.92 && !isCaptionProxy(v));
  const subjTop = subjectAvoid.filter((v) => v.y > topEdge + 0.12).reduce((m, v) => Math.min(m, v.y - v.h / 2), Infinity);
  const clearAboveGlobal = Number.isFinite(subjTop) ? subjTop - topEdge - 0.015 : Infinity;
  const canPromoteFullscreen = inp.variant !== 'bare' && typeof inp.place !== 'object' && subjectAvoid.length > 0;
  const placeOrPromote = (w: number, h: number, prefer: { x: number; y: number }, what: string, extraAvoid: Box[] = []) => {
    if (inp.variant === 'fullscreen') {
      return { box: placeBox(w, h, { x: area.x, y: (topEdge + capTopGlobal) / 2 }, area, captionBand ? [captionBand, ...extraAvoid] : extraAvoid).box, fullscreen: true };
    }
    const targetPrefer = preferPoint(prefer);
    const r = placeBox(w, h, targetPrefer, area, [...avoid, ...extraAvoid]);
    const subjOv = subjectAvoid.reduce((s, a) => s + overlap(r.box, a), 0);
    if (subjOv > 1e-4 && canPromoteFullscreen && (h > 0.2 || portrait)) {
      corrections.push({ code: 'adaptive-layout', msg: `${what}: insufficient unobstructed headroom; promoted to full-canvas composition` });
      return { box: placeBox(w, h, { x: area.x, y: (topEdge + capTopGlobal) / 2 }, area, captionBand ? [captionBand, ...extraAvoid] : extraAvoid).box, fullscreen: true };
    }
    if (r.overlap > 1e-6) corrections.push({ code: 'unavoidable-overlap', msg: `${what}: no position clears every reserved region (overlap ${(r.overlap * 100).toFixed(2)}% of frame)` });
    if (Math.hypot(r.box.x - targetPrefer.x, r.box.y - targetPrefer.y) > 0.02) corrections.push({ code: 'placement', msg: `${what} moved to (${r.box.x.toFixed(2)}, ${r.box.y.toFixed(2)}) to stay in the safe area and clear reserved regions` });
    return { box: r.box, fullscreen: false };
  };
  const pushFullscreenBackdrop = () => {
    layers.push({
      id: 'fbg',
      kind: 'rect',
      x: 0.5,
      y: 0.5,
      w: 1,
      h: 1,
      bleed: true,
      overlap: true,
      fill: pal.panel.slice(0, 7),
      gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel.slice(0, 7) }, { offset: 1, color: pal.panelEnd.slice(0, 7) }] },
      keys: fade(),
    });
  };
  const textAnim = (at: number, by: 'char' | 'word' | 'line' = P.textBy, motionKind: TextMotion = P.textMotion) => {
    const exit = { at: out, stagger: 0.01, d: 0.35, e: P.exit, to: { o: 0 } };
    if (motionKind === 'typewriter') return { by: 'char' as const, at, stagger: 0.025, d: 0.02, e: 'linear' as Ease, from: { o: 0 }, out: exit };
    if (motionKind === 'pop-emph') return { by: 'word' as const, at, stagger: P.stagger, d: Math.max(0.25, P.enter * 0.75), e: 'back' as Ease, overshoot: inp.energy === 'energetic' ? 0.18 : 0.14, from: { o: 0, s: 0.72, y: 0.2 }, out: exit };
    if (motionKind === 'highlight-sweep') return { by, at, stagger: by === 'char' ? P.stagger * 0.5 : P.stagger, d: P.enter, e: P.ease, ...(inp.energy === 'energetic' && { overshoot: 0.08 }), from: { o: 0, x: -0.2 }, out: exit };
    return { by, at, stagger: by === 'char' ? P.stagger * 0.5 : by === 'word' ? P.stagger : P.stagger * 2, d: P.enter, e: P.ease, anticipate: inp.energy === 'calm' ? 0 : 0.06, ...(inp.energy === 'energetic' && { overshoot: 0.1 }), from: { o: 0, y: by === 'line' ? 0.35 : 0.5 }, out: exit };
  };
  const fade = (k = 1) => [{ t: 0, o: 0 }, { t: Math.min(D * 0.3, P.enter * k), o: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }];
  /** Secondary follow-through settlement keys (enter -> subtle overshoot -> clean rest -> exit). */
  const settle = (fromScale = 0.92, k = 1, lead = 0, startOffset = 0) => {
    const dur = Math.max(0.2, D - startOffset);
    const localOut = Math.max(P.enter + 0.01, out - startOffset);
    const tEnter = Math.min(dur * 0.38, lead + P.enter * k);
    const tOutEnd = Math.min(dur - 0.05, localOut + 0.4);
    if (inp.energy === 'calm') {
      return [{ t: lead, o: 0, s: 0.98 }, { t: tEnter, o: 1, s: 1, e: 'smooth' as Ease }, { t: localOut, o: 1, s: 1 }, { t: tOutEnd, o: 0, s: 0.99, e: P.exit }];
    }
    if (inp.energy === 'energetic' && tEnter + 0.18 < localOut) {
      return [
        { t: lead, o: 0, s: fromScale },
        { t: tEnter * 0.78, o: 1, s: 1.03, e: 'back' as Ease },
        { t: tEnter + 0.12, o: 1, s: 1, e: 'out' as Ease },
        { t: localOut, o: 1, s: 1 },
        { t: tOutEnd, o: 0, s: 0.96, e: P.exit },
      ];
    }
    return [{ t: lead, o: 0, s: fromScale }, { t: tEnter, o: 1, s: 1, e: P.ease }, { t: localOut, o: 1, s: 1 }, { t: tOutEnd, o: 0, s: 0.97, e: P.exit }];
  };

  switch (inp.kind) {
    case 'kinetic_title': {
      const title = inp.title ?? bad('kinetic_title needs title');
      const scaleFrac = inp.sizeTier === 'hero' ? P.scale.hero : inp.sizeTier === 'label' ? P.scale.label * 1.4 : P.scale.head;
      // Unbacked type relies on the footage for contrast; check both headline and muted subtitle so subtitles never drop below 4.5:1 on mid/dark footage.
      const cr = inp.backdrop === undefined ? undefined : contrastOnLuma(pal.text.slice(0, 7), inp.backdrop);
      const subCr = inp.backdrop === undefined || !inp.subtitle ? undefined : contrastOnLuma(pal.muted.slice(0, 7), inp.backdrop);
      const minCr = cr === undefined ? undefined : subCr === undefined ? cr : Math.min(cr, subCr);
      const plate = inp.variant === 'bare' ? false : inp.variant === 'plate' || inp.variant === 'band' || inp.variant === 'fullscreen' ? true : minCr !== undefined && minCr < 4.5;
      const bareAdaptiveInk = !plate && !inp.textColor && inp.backdrop !== undefined && cr !== undefined && cr < 4.5
        ? (inp.backdrop >= 128 ? '#0F172A' : '#F8FAFC')
        : pal.text;
      const padX = plate ? 0.04 : 0, padY = plate ? (0.032 * W) / H : 0;
      const w = Math.min(area.w - padX * 2, portrait ? 0.84 : 0.7);
      const head = fitText(title, P.head, w * W, px(scaleFrac) * 3.2, px(scaleFrac), px(scaleFrac) * 0.55, inp.sizeTier === 'hero' ? 3 : 2);
      const sub = inp.subtitle ? fitText(inp.subtitle, P.body, w * W, px(P.scale.sub) * 2.6, px(P.scale.sub), 18, 2) : undefined;
      if (head.shrunk) corrections.push({ code: 'font-fit', msg: `title set at ${head.size}px (scale ${Math.round(px(scaleFrac))}px) to fit` });
      const hH = (head.lines * head.size * 1.22 + 8) / H, sH = sub ? (sub.lines * sub.size * 1.22 + 8) / H : 0;
      const headW = balancedWidth(title, P.head, head.size, w * W) / W;
      const showRule = inp.rule === 'none' ? false : inp.rule === 'underline' || inp.rule === 'bar' ? true : true;
      const total = hH + (showRule ? 0.02 : 0.008) + (sub ? sH + 0.012 : 0);
      const b = place(w + padX * 2, total + padY * 2, { x: area.x, y: portrait ? 0.34 : 0.42 }, 'title block');
      const top = b.y - total / 2;
      if (inp.variant === 'fullscreen') {
        layers.push({ id: 'plate', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, overlap: true,
          gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] }, keys: fade() });
      } else if (plate) {
        const subW = sub ? balancedWidth(inp.subtitle!, P.body, sub.size, w * W) / W : 0;
        const pw = inp.variant === 'band' ? area.w : Math.max(headW, subW, w * 0.34) + padX * 2;
        layers.push({ id: 'plate', kind: 'rrect', x: b.x, y: b.y, w: pw, h: total + padY * 2, radius: inp.variant === 'band' ? P.radius : P.radius + 8, overlap: true,
          gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] },
          ...(P.shadow && { shadow: { color: '#00000059', blur: 32, x: 0, y: 12 } }),
          keys: settle(0.92, 1) });
        if (cr !== undefined && cr < 4.5) corrections.push({ code: 'contrast', msg: `title text has ${cr.toFixed(1)}:1 contrast on footage of luma ${Math.round(inp.backdrop!)}: set on a plate` });
      }
      style('head', P.head, head.size, bareAdaptiveInk);
      layers.push({ id: 'head', kind: 'text', text: title, style: 'head', accentColor: pal.accent, x: b.x, y: top + hH / 2, w: headW, h: hH, wrap: true, maxLines: inp.sizeTier === 'hero' ? 3 : 2, render: 'canvas', anim: textAnim(0) });
      if (showRule && inp.rule === 'bar') {
        layers.push({ id: 'rule', kind: 'rrect', x: b.x - Math.max(headW, w * 0.3) / 2 - 0.02, y: b.y, w: Math.max(0.006, 8 / W), h: total, radius: 3, fill: pal.accent, overlap: true, reveal: { from: 'top', at: beat(1), d: P.enter, e: P.ease }, keys: settle(0.95, 0.9, beat(0.5)) });
      } else if (showRule) {
        layers.push({ id: 'rule', kind: 'rrect', x: b.x, y: top + hH + 0.01, w: w * 0.28, h: Math.max(0.003, 6 / H), radius: 3, fill: pal.accent, overlap: true, reveal: { from: 'left', at: beat(2), d: P.enter, e: P.ease }, keys: settle(0.95, 0.9, beat(1)) });
      }
      if (inp.icon) {
        style('ico', P.head, 24, pal.accent);
        const ix = Math.max(area.x - area.w / 2 + 0.04, b.x - headW / 2 - 0.05);
        layers.push({ id: 'ico', kind: 'icon', name: inp.icon, style: 'ico', x: ix, y: top + hH / 2, w: 0.06, h: (0.06 * W) / H, overlap: true, keys: fade() });
      }
      if (sub) {
        const subCol = !plate && bareAdaptiveInk !== pal.text
          ? (inp.backdrop! >= 128 ? '#334155' : '#E2E8F0')
          : (!plate && subCr !== undefined && subCr < 4.5 ? pal.text : pal.muted);
        style('sub', P.body, sub.size, subCol);
        layers.push({ id: 'sub', kind: 'text', text: inp.subtitle!, style: 'sub', accentColor: pal.accent, x: b.x, y: top + hH + (showRule ? 0.02 : 0.008) + sH / 2 + 0.012, w, h: sH, wrap: true, maxLines: 2, render: 'canvas', anim: textAnim(beat(3), 'line') });
      }
      break;
    }
    case 'lower_third': {
      const name = inp.title ?? bad('lower_third needs title (the name)');
      const w = Math.min(area.w * 0.9, portrait ? 0.72 : 0.42);
      // Lower thirds sit low, on the side away from the presenter (or the requested side), above captions.
      const presenter = inp.avoid[0];
      const side = inp.side !== 'auto' ? inp.side : presenter && presenter.x < 0.5 ? 'right' : 'left';
      const capTop = captionBand && cap === 'lower' ? captionBand.y - captionBand.h / 2 : area.y + area.h / 2;
      // Search only the lower band (a lower third that floats to mid-frame is not a lower third). To clear
      // reserved regions, first narrow the panel, then step the type down (never below a legible floor).
      let b: Box | undefined, nameFit = fitText(name, P.head, (w - 0.06) * W, 1e6, px(P.scale.sub * 1.5), 20, 1), roleFit: ReturnType<typeof fitText> | undefined, h = 0, prefer = { x: 0, y: 0 };
      const fits = (scale: number) => {
        nameFit = fitText(name, P.head, (w - 0.06) * W, 1e6, px(P.scale.sub * 1.5) * scale, 20, 1);
        // Legibility floor for the role line: 1.3% of frame height (≈25 px at 1080×1920).
        roleFit = inp.subtitle ? fitText(inp.subtitle, P.body, (w - 0.06) * W, 1e6, Math.max(px(0.013), px(P.scale.label) * scale), Math.round(px(0.013)), 1) : undefined;
        h = (nameFit.lineH + (roleFit ? roleFit.lineH : 0)) / H + 0.03;
        prefer = { x: side === 'left' ? area.x - area.w / 2 + w / 2 : area.x + area.w / 2 - w / 2, y: capTop - h / 2 - 0.015 };
        const band: Box = { x: area.x, y: (0.5 + capTop - 0.015) / 2, w: area.w, h: capTop - 0.015 - 0.5 };
        const textW = Math.max(balancedWidth(name, P.head, nameFit.size, (w - 0.06) * W), roleFit ? balancedWidth(inp.subtitle!, P.body, roleFit.size, (w - 0.06) * W) : 0) / W + 0.07;
        for (const k of [1, 0.85, 0.7, 0.55, 0]) {
          const ww = Math.max(w * k, textW);
          if (band.h < h || ww > band.w) continue;
          const r = placeBox(ww, h, { ...prefer, x: side === 'left' ? area.x - area.w / 2 + ww / 2 : area.x + area.w / 2 - ww / 2 }, band, avoid);
          if (r.overlap === 0) return r.box;
        }
        return undefined;
      };
      for (const scale of [1, 0.85, 0.72, 0.62, 0.52]) {
        b = fits(scale);
        if (b) {
          if (scale < 1) corrections.push({ code: 'font-fit', msg: `lower third type stepped down to ${Math.round(scale * 100)}% to fit beside reserved regions` });
          if (b.w < w - 1e-6) corrections.push({ code: 'placement', msg: `lower third narrowed to ${(b.w * 100).toFixed(0)}% width to clear reserved regions` });
          break;
        }
      }
      if (!b) {
        // No clear spot even at the smallest legible size: stay in the lower band, minimize overlap, say so.
        fits(1);
        const band: Box = { x: area.x, y: (0.5 + capTop - 0.015) / 2, w: area.w, h: capTop - 0.015 - 0.5 };
        const r = placeBox(w, h, prefer, band.h >= h ? band : area, avoid);
        b = r.box;
        if (r.overlap > 0) corrections.push({ code: 'unavoidable-overlap', msg: `lower third overlaps a reserved region by ${(r.overlap * 100).toFixed(2)}% of the frame; consider a smaller avoid region (face only)` });
      }
      // Single-line boxes get font-ascent headroom (platform fonts differ in ascent + descent).
      const nH = nameFit.lineH / H, rH = roleFit ? roleFit.lineH / H : 0;
      if (Math.abs(b.y - prefer.y) > 0.02) corrections.push({ code: 'placement', msg: `lower third placed at y=${b.y.toFixed(2)}` });
      const left = b.x - b.w / 2;
      const pw = b.w;
      layers.push({ id: 'panel', kind: 'rrect', x: b.x, y: b.y, w: pw, h, radius: P.radius, overlap: true,
        gradient: { type: 'linear', angle: 0, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] },
        ...(P.shadow && { shadow: { color: '#00000055', blur: 18, x: 0, y: 6 } }),
        reveal: { from: side === 'left' ? 'left' : 'right', at: 0, d: P.enter, e: P.ease }, keys: fade() });
      layers.push({ id: 'bar', kind: 'rrect', x: left + 0.012, y: b.y, w: Math.max(0.006, 10 / W), h: h * 0.7, radius: 3, fill: pal.accent, overlap: true, reveal: { from: 'top', at: beat(1), d: P.enter, e: P.ease }, keys: fade() });
      style('name', P.head, nameFit.size, pal.text);
      layers.push({ id: 'name', kind: 'text', text: name, style: 'name', align: 'left', x: left + 0.035 + (pw - 0.05) / 2, y: b.y - h / 2 + 0.012 + nH / 2, w: pw - 0.05, h: nH, overlap: true, render: 'canvas', anim: textAnim(beat(2)) });
      if (roleFit) {
        style('role', P.body, roleFit.size, pal.muted);
        layers.push({ id: 'role', kind: 'text', text: inp.subtitle!, style: 'role', align: 'left', x: left + 0.035 + (pw - 0.05) / 2, y: b.y - h / 2 + 0.018 + nH + rH / 2, w: pw - 0.05, h: rH, overlap: true, render: 'canvas', anim: textAnim(beat(4), 'line') });
      }
      break;
    }
    case 'callout': {
      const target = inp.target ?? bad('callout needs target {x,y}');
      const label = inp.label ?? inp.title ?? bad('callout needs label');
      const fit = fitText(label, P.body === 'regular' ? 'bold' : P.body, (portrait ? 0.5 : 0.3) * W, px(P.scale.label) * 2.6, px(P.scale.label * 1.15), 16, 2);
      const lines = fit.lines;
      const w = Math.min(portrait ? 0.56 : 0.34, (fit.size * 0.62 * Math.min(label.length, 28)) / W + 0.06);
      const h = (lines * fit.size * 1.22) / H + 0.03;
      // Prefer a spot toward the frame centre, ~0.16 away from the target, never covering it.
      const dx = target.x < 0.5 ? 1 : -1, dy = target.y < 0.5 ? 1 : -1;
      const ring: Box = { x: target.x, y: target.y, w: 0.09 * (portrait ? 1 : 0.5625), h: 0.09 * (portrait ? 0.5625 : 1) };
      const b = place(w, h, { x: target.x + dx * (w / 2 + 0.06), y: target.y + dy * 0.12 }, 'callout label', [ring]);
      // Leader from the target ring to the nearest edge of the label.
      const ex = Math.min(Math.max(target.x, b.x - w / 2), b.x + w / 2), ey = Math.min(Math.max(target.y, b.y - h / 2), b.y + h / 2);
      const minX = Math.min(target.x, ex), minY = Math.min(target.y, ey);
      const lw = Math.max(0.004, Math.abs(ex - target.x)), lh = Math.max(0.004, Math.abs(ey - target.y));
      const sx = target.x <= ex ? 0 : 100, sy = target.y <= ey ? 0 : 100;
      layers.push({ id: 'ring', kind: 'ellipse', x: target.x, y: target.y, w: ring.w * 0.5, h: ring.h * 0.5, fill: '#00000000', strokeWidth: 5, strokeColor: pal.line, overlap: true, render: 'canvas',
        keys: [{ t: 0, s: 0.4, o: 0 }, { t: P.enter * 0.8, s: 1, o: 1, e: P.ease }, { t: out, s: 1, o: 1 }, { t: Math.min(D - 0.05, out + 0.35), s: 1.3, o: 0, e: P.exit }] });
      layers.push({ id: 'leader', kind: 'path', x: minX + lw / 2, y: minY + lh / 2, w: lw, h: lh, view: { w: 100, h: 100 }, d: `M${sx} ${sy} L${100 - sx} ${100 - sy}`, stroke: 4, overlap: true, bleed: true,
        draw: [{ t: beat(1), from: 0, to: 0 }, { t: beat(1) + P.enter, from: 0, to: 1, e: P.ease }], keys: fade() });
      style('label', P.body === 'regular' ? 'bold' : P.body, fit.size, pal.accentText);
      layers.push({ id: 'label', kind: 'text', text: label, style: 'label', x: b.x, y: b.y, w, h, wrap: true, maxLines: 2, bg: pal.accent, pad: 12, radius: P.radius, overlap: true, render: 'canvas',
        reveal: { from: 'center', at: beat(2), d: P.enter, e: P.ease }, keys: fade() });
      styles.push({ id: 'leader', color: pal.line, font: 'regular', size: 20 });
      (layers[1] as Record<string, unknown>).style = 'leader';
      break;
    }
    case 'ui_demo': {
      const asset = inp.asset ?? bad('ui_demo needs an image or video asset');
      const clicks = inp.clicks ?? (inp.regions?.length
        ? inp.regions.map((r, idx) => ({
            x: r.x,
            y: r.y,
            t: r.t ?? Math.round((0.5 + ((Math.max(1.2, inp.duration - 1.2)) * idx) / Math.max(1, inp.regions!.length - 1)) * 100) / 100,
            ...(r.label && { label: r.label }),
          }))
        : bad('ui_demo needs clicks [{x,y,t}] in screenshot fractions'));
      const w = Math.min(area.w, portrait ? 0.9 : 0.74), h = Math.min(area.h * 0.8, portrait ? 0.48 : 0.7);
      const uiRes = placeOrPromote(w, h, { x: area.x, y: portrait ? 0.4 : area.y }, 'screen');
      if (uiRes.fullscreen) pushFullscreenBackdrop();
      const b = uiRes.box;
      layers.push({ id: 'screen', kind: inp.mediaVideo ? 'video' : 'image', ...(inp.mediaVideo && { in: inp.in1 }), asset, x: b.x, y: b.y, w, h, fit: 'contain', radius: P.radius, ...(P.shadow && { shadow: { color: '#00000077', blur: 30, x: 0, y: 14 } }), keys: fade(0.8) });
      const toFrame = (c: { x: number; y: number }) => ({ x: b.x - w / 2 + c.x * w, y: b.y - h / 2 + c.y * h });
      const pts = clicks.map(toFrame);
      if (inp.spotlight && pts.length) {
        const fx = pts[0]!.x, fy = pts[0]!.y;
        const rw = Math.min(w * 0.45, Math.max(0.14, w * 0.28)), rh = Math.min(h * 0.45, Math.max(0.08, h * 0.24));
        const rx0 = Math.max(b.x - w / 2, fx - rw / 2), rx1 = Math.min(b.x + w / 2, fx + rw / 2);
        const ry0 = Math.max(b.y - h / 2, fy - rh / 2), ry1 = Math.min(b.y + h / 2, fy + rh / 2);
        const bx0 = b.x - w / 2, bx1 = b.x + w / 2, by0 = b.y - h / 2, by1 = b.y + h / 2;
        const dimFill = '#0206177A';
        const dimBoxes: [string, number, number, number, number][] = [
          ['sptop', b.x, (by0 + ry0) / 2, w, Math.max(0, ry0 - by0)],
          ['spbot', b.x, (ry1 + by1) / 2, w, Math.max(0, by1 - ry1)],
          ['spleft', (bx0 + rx0) / 2, (ry0 + ry1) / 2, Math.max(0, rx0 - bx0), Math.max(0, ry1 - ry0)],
          ['spright', (rx1 + bx1) / 2, (ry0 + ry1) / 2, Math.max(0, bx1 - rx1), Math.max(0, ry1 - ry0)],
        ];
        for (const [id, x, y, mw, mh] of dimBoxes) {
          if (mw > 0.002 && mh > 0.002) layers.push({ id, kind: 'rect', x, y, w: mw, h: mh, fill: dimFill, overlap: true, keys: fade(0.8) });
        }
        layers.push({ id: 'spfocus', kind: 'rrect', x: (rx0 + rx1) / 2, y: (ry0 + ry1) / 2, w: Math.max(0.02, rx1 - rx0), h: Math.max(0.02, ry1 - ry0), radius: 8, fill: '#00000000', strokeWidth: 4, strokeColor: pal.accent, overlap: true, keys: fade(0.9) });
      }
      if (inp.variant === 'zoom' && pts.length && D > 1.2) {
        const safeW = Math.max(0.1, 1 - safe.left - safe.right);
        const safeH = Math.max(0.1, 1 - safe.top - safe.bottom);
        const focusS = Math.min(1.35, Math.max(1.02, Math.min(safeW / Math.max(0.1, w), safeH / Math.max(0.1, h)) * 0.96));
        camera.push({ t: 0, x: 0, y: 0, s: 1 });
        for (const [ci, q] of pts.entries()) {
          const tClick = Math.min(D - 0.35, Math.max(0.25, clicks[ci]!.t));
          camera.push({ t: tClick, x: Math.max(-0.12, Math.min(0.12, (0.5 - q.x) * 0.4)), y: Math.max(-0.12, Math.min(0.12, (0.5 - q.y) * 0.4)), s: focusS, e: 'expoio' });
        }
        camera.push({ t: Math.min(D - 0.05, out), x: 0, y: 0, s: 1, e: 'smooth' });
      }
      const start = { x: Math.min(area.x + area.w / 2 - 0.04, pts[0]!.x + 0.12), y: Math.min(area.y + area.h / 2 - 0.04, pts[0]!.y + 0.1) };
      const all = [start, ...pts];
      const d = all.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(4)} ${q.y.toFixed(4)}`).join(' ');
      // Arc-length progress at each click so the cursor arrives exactly at its click time.
      const segLen = all.slice(1).map((q, i) => Math.hypot((q.x - all[i]!.x) * W, (q.y - all[i]!.y) * H));
      const total = segLen.reduce((a, c) => a + c, 0) || 1;
      let acc = 0;
      const keys: { t: number; p: number; e?: Ease }[] = [{ t: 0, p: 0 }];
      clicks.forEach((c, i) => {
        acc += segLen[i]!;
        const t = Math.min(D - 0.1, Math.max(keys[keys.length - 1]!.t + 0.2, c.t - 0.15));
        keys.push({ t, p: acc / total, e: 'expoio' });
      });
      const cs = 0.045;
      layers.push({ id: 'cursor', kind: 'path', x: .5, y: .5, w: cs * (portrait ? 1 : 0.5625), h: cs * (portrait ? 0.5625 : 1), view: { w: 100, h: 100 },
        d: 'M10 5 L10 85 L32 64 L46 96 L60 90 L46 59 L76 59 Z', fill: '#FFFFFF', stroke: 3, overlap: true, bleed: true,
        ...(P.shadow && { shadow: { color: '#00000088', blur: 8, x: 0, y: 3 } }),
        motionPath: { d, keys }, keys: fade(0.6) });
      styles.push({ id: 'cursor', color: '#0F172A', font: 'regular', size: 20 });
      (layers[layers.length - 1] as Record<string, unknown>).style = 'cursor';
      clicks.forEach((c, i) => {
        const q = pts[i]!;
        const t0 = Math.max(0.05, Math.min(D - 0.5, c.t));
        layers.push({ id: `tap${i}`, kind: 'ellipse', x: q.x, y: q.y, w: 0.05 * (portrait ? 1 : 0.5625), h: 0.05 * (portrait ? 0.5625 : 1), fill: `${pal.accent}55`, strokeWidth: 4, strokeColor: pal.accent, overlap: true, render: 'canvas',
          start: t0, end: Math.min(D, t0 + 0.6), keys: [{ t: 0, s: 0.3, o: 0.9 }, { t: 0.55, s: 1.6, o: 0, e: 'expo' }] });
        if (c.label) {
          const fit = fitText(c.label, 'bold', 0.4 * W, px(P.scale.label) * 1.4, px(P.scale.label), 16, 1);
          const lw = (fit.size * 0.6 * c.label.length) / W + 0.05, lh = (fit.size * 1.22) / H + 0.02;
          // Keep the clicked control itself visible: clear a generous zone around the click point.
          const lb = place(lw, lh, { x: q.x, y: q.y - 0.09 }, `tap ${i} label`, [{ x: q.x, y: q.y, w: Math.min(0.3, w * 0.28), h: portrait ? 0.07 : 0.12 }]);
          style(`tl${i}`, 'bold', fit.size, pal.accentText);
          const end = Math.min(D, (clicks[i + 1]?.t ?? D) - 0.05);
          if (end - t0 > 0.3) layers.push({ id: `tl${i}`, kind: 'text', text: c.label, style: `tl${i}`, x: lb.x, y: lb.y, w: lw, h: lh, bg: pal.accent, pad: 8, radius: P.radius, overlap: true, render: 'canvas',
            start: t0, end, reveal: { from: 'center', at: 0, d: 0.3, e: P.ease } });
        }
      });
      break;
    }
    case 'animated_diagram': {
      const nodes = inp.nodes ?? bad('animated_diagram needs nodes');
      const n = nodes.length;
      const layout = inp.layout === 'auto' ? (portrait ? (n <= 4 ? 'column' : 'grid') : n <= 5 ? 'row' : 'grid') : inp.layout;
      const diagRes = placeOrPromote(Math.min(area.w, portrait ? 0.88 : 0.84), Math.min(area.h * 0.85, portrait ? 0.54 : 0.66), { x: area.x, y: portrait ? 0.4 : area.y }, 'diagram');
      if (diagRes.fullscreen) pushFullscreenBackdrop();
      const reg = diagRes.box;
      let nw: number, nh: number, centers: { x: number; y: number }[];
      if (layout === 'cycle') {
        nw = Math.min(reg.w * 0.34, portrait ? 0.3 : 0.22);
        nh = Math.min(reg.h * 0.24, portrait ? 0.075 : 0.14);
        const rx = Math.max(0.05, (reg.w - nw) * 0.46), ry = Math.max(0.05, (reg.h - nh) * 0.46);
        centers = nodes.map((_, i) => {
          const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
          return { x: reg.x + rx * Math.cos(ang), y: reg.y + ry * Math.sin(ang) };
        });
      } else if (layout === 'timeline') {
        const gy = portrait ? 0.028 : 0.04;
        const spineX = reg.x - reg.w * 0.34;
        if (portrait) {
          nw = reg.w * 0.68;
          nh = Math.min((reg.h - gy * (n - 1)) / n, 0.078);
          const totalH = n * nh + (n - 1) * gy;
          const topY = reg.y - totalH / 2 + nh / 2;
          const spW = Math.max(0.012, 10 / W), spH = Math.max(0.08, totalH - nh);
          const vwS = Math.max(12, Math.round(spW * W)), vhS = Math.max(40, Math.round(spH * H));
          layers.push({
            id: 'spine', kind: 'path', style: 'spine', x: spineX, y: reg.y, w: spW, h: spH,
            view: { w: vwS, h: vhS }, d: `M${Math.round(vwS / 2)} 0 L${Math.round(vwS / 2)} ${vhS}`, stroke: 4, overlap: true, bleed: true,
            draw: [{ t: 0, from: 0, to: 0 }, { t: P.enter * 1.2, from: 0, to: 1, e: P.ease }], keys: fade(),
          });
          styles.push({ id: 'spine', color: pal.accent, font: 'regular', size: 18 });
          centers = nodes.map((_, i) => ({ x: reg.x + reg.w * 0.12, y: topY + i * (nh + gy) }));
        } else {
          const gx = 0.035;
          nw = Math.min(0.24, (reg.w - gx * (n - 1)) / Math.max(1, n));
          nh = Math.min(reg.h * 0.34, 0.14);
          const rowW = n * nw + (n - 1) * gx;
          const spW = Math.max(0.08, rowW - nw * 0.5), spH = Math.max(0.012, 10 / H);
          const vwS = Math.max(40, Math.round(spW * W)), vhS = Math.max(12, Math.round(spH * H));
          layers.push({
            id: 'spine', kind: 'path', style: 'spine', x: reg.x, y: reg.y, w: spW, h: spH,
            view: { w: vwS, h: vhS }, d: `M0 ${Math.round(vhS / 2)} L${vwS} ${Math.round(vhS / 2)}`, stroke: 4, overlap: true, bleed: true,
            draw: [{ t: 0, from: 0, to: 0 }, { t: P.enter * 1.2, from: 0, to: 1, e: P.ease }], keys: fade(),
          });
          styles.push({ id: 'spine', color: pal.accent, font: 'regular', size: 18 });
          centers = nodes.map((_, i) => ({
            x: reg.x - rowW / 2 + nw / 2 + i * (nw + gx),
            y: reg.y + (i % 2 === 0 ? -nh * 0.85 : nh * 0.85),
          }));
        }
      } else {
        const cols = layout === 'row' ? n : layout === 'column' ? 1 : Math.ceil(Math.sqrt(n * (portrait ? 0.6 : 1.6)));
        const rows = Math.ceil(n / cols);
        const gx = 0.04, gy = portrait ? 0.035 : 0.06;
        nw = (reg.w - gx * (cols - 1)) / cols;
        nh = Math.min((reg.h - gy * (rows - 1)) / rows, portrait ? 0.08 : 0.16);
        centers = nodes.map((_, i) => {
          const r = Math.floor(i / cols), c = i % cols, inRow = Math.min(cols, n - r * cols);
          const rowW = inRow * nw + (inRow - 1) * gx;
          return { x: reg.x - rowW / 2 + nw / 2 + c * (nw + gx), y: reg.y - (rows * nh + (rows - 1) * gy) / 2 + nh / 2 + r * (nh + gy) };
        });
      }
      const size = Math.min(...nodes.map((t) => fitText(t, 'bold', nw * W - 28, nh * H - 16, px(P.scale.label * 1.2), 14, 2).size));
      style('node', 'bold', size, pal.text);
      const defaultEdges = layout === 'cycle' && n > 2 ? [...nodes.slice(1).map((_, i) => [i, i + 1]), [n - 1, 0]] : nodes.slice(1).map((_, i) => [i, i + 1]);
      const edges = layout === 'timeline' && !inp.edges ? [] : (inp.edges ?? defaultEdges);
      edges.forEach(([a, b2], k) => {
        if (a! >= n || b2! >= n) bad(`edge ${a}-${b2} references a missing node`);
        const A = centers[a!]!, B = centers[b2!]!;
        const dx = B.x - A.x, dy = B.y - A.y;
        const padHalfW = nw / 2 + 0.008, padHalfH = nh / 2 + 0.008;
        const tEdge = (d0: number, half: number) => (Math.abs(d0) > 1e-4 ? half / Math.abs(d0) : Infinity);
        const clipStep = Math.min(0.45, Math.min(tEdge(dx, padHalfW), tEdge(dy, padHalfH)));
        const ax = A.x + dx * clipStep, ay = A.y + dy * clipStep;
        const bx = B.x - dx * clipStep, by = B.y - dy * clipStep;
        const marginX = 0.012, marginY = (0.012 * W) / H;
        const minX = Math.min(ax, bx) - marginX, maxX = Math.max(ax, bx) + marginX;
        const minY = Math.min(ay, by) - marginY, maxY = Math.max(ay, by) + marginY;
        const ew = Math.max(0.024, maxX - minX), eh = Math.max(0.024, maxY - minY);
        const vw = Math.max(24, Math.round(ew * W)), vh = Math.max(24, Math.round(eh * H));
        const sx = ((ax - minX) / ew) * vw, sy = ((ay - minY) / eh) * vh;
        const ex = ((bx - minX) / ew) * vw, ey = ((by - minY) / eh) * vh;
        const ang = Math.atan2(ey - sy, ex - sx);
        const ah = Math.min(14, Math.max(7, Math.hypot(ex - sx, ey - sy) * 0.25));
        const a1x = ex - ah * Math.cos(ang - 0.5), a1y = ey - ah * Math.sin(ang - 0.5);
        const a2x = ex - ah * Math.cos(ang + 0.5), a2y = ey - ah * Math.sin(ang + 0.5);
        const t0 = inp.nodeTimes?.[Math.max(a!, b2!)] ?? beat(2 + 2 * Math.max(a!, b2!) - 1);
        styles.push({ id: `e${k}`, color: pal.line, font: 'regular', size: 20 });
        layers.push({ id: `e${k}`, kind: 'path', style: `e${k}`, x: minX + ew / 2, y: minY + eh / 2, w: ew, h: eh, view: { w: vw, h: vh },
          d: `M${sx.toFixed(1)} ${sy.toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)} M${a1x.toFixed(1)} ${a1y.toFixed(1)} L${ex.toFixed(1)} ${ey.toFixed(1)} L${a2x.toFixed(1)} ${a2y.toFixed(1)}`,
          stroke: 4, overlap: true, bleed: true,
          draw: [{ t: t0, from: 0, to: 0 }, { t: t0 + P.enter, from: 0, to: 1, e: P.ease }], keys: fade() });
      });
      nodes.forEach((t, i) => {
        const q = centers[i]!;
        const t0 = inp.nodeTimes?.[i] ?? beat(2 * i);
        layers.push({ id: `n${i}`, kind: 'rrect', x: q.x, y: q.y, w: nw, h: nh, radius: P.radius, overlap: true,
          gradient: { type: 'linear', angle: 135, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] }, strokeWidth: 3, strokeColor: pal.accent,
          start: t0, keys: settle(0.85, 0.95, 0, t0) });
        layers.push({ id: `t${i}`, kind: 'text', text: t, style: 'node', x: q.x, y: q.y, w: nw - 0.02, h: nh - 0.01, wrap: true, maxLines: 2, overlap: true, render: 'canvas',
          start: t0, anim: { ...textAnim(0.1, 'word'), out: { at: Math.max(0.2, out - t0), stagger: 0.01, d: 0.35, e: P.exit, to: { o: 0 } } } });
      });
      break;
    }
    case 'dynamic_chart': {
      const chart = inp.chart ?? bad('dynamic_chart needs chart');
      // Phase 12: the chart sits on its own panel — type and bars never rely on whatever the footage shows behind them.
      const padX = 0.03, padY = (0.03 * W) / H;
      const w = Math.min(area.w - padX * 2 - 0.002, portrait ? 0.8 : 0.6);
      const title = inp.title ? fitText(inp.title, P.head, w * W, px(P.scale.sub * 1.4) * 2.5, px(P.scale.sub * 1.4), 18, 2) : undefined;
      const tH = title ? (title.lines * title.size * 1.22) / H + 0.01 : 0;
      const ch = portrait ? 0.26 : 0.44;
      const pb = place(w + padX * 2, tH + ch + 0.02 + padY * 2, { x: area.x, y: portrait ? 0.4 : area.y }, 'chart block');
      layers.push({ id: 'cpanel', kind: 'rrect', x: pb.x, y: pb.y, w: pb.w, h: pb.h, radius: P.radius + 6, overlap: true, fill: pal.panel.slice(0, 7),
        gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] }, strokeWidth: 2, strokeColor: `${pal.line.slice(0, 7)}55`, keys: fade() });
      const b = { x: pb.x, y: pb.y, w, h: pb.h - padY * 2 };
      const top = b.y - b.h / 2;
      if (title) {
        style('ctitle', P.head, title.size, pal.text);
        const tw = balancedWidth(inp.title!, P.head, title.size, w * W) / W;
        layers.push({ id: 'ctitle', kind: 'text', text: inp.title!, style: 'ctitle', x: b.x - (w - tw) / 2, y: top + tH / 2, w: tw, h: tH, wrap: true, maxLines: 2, align: 'left', render: 'canvas', anim: textAnim(0) });
      }
      const maxV = Math.max(...chart.data.map((d) => d.value));
      if (chart.highlight && !chart.data.some((d) => d.label === chart.highlight)) bad(`chart.highlight "${chart.highlight}" is not a data label`);
      // One datum carries the accent (the stated point, else the largest); the rest recede.
      const hot = (d: { label: string; value: number }) => (chart.highlight ? d.label === chart.highlight : d.value === maxV);
      const data = chart.data.map((d) => ({ label: d.label, value: d.value, color: hot(d) ? pal.accent : `${pal.muted}88` }));
      styles.push({ id: 'chart', color: pal.text, font: P.body, size: Math.round(px(P.scale.label)) });
      layers.push({ id: 'chart', kind: 'chart', style: 'chart', chartType: chart.chartType, data, unit: chart.unit, ...(chart.max && { max: chart.max }), accent: pal.accent,
        textColor: pal.text.slice(0, 7), mutedColor: pal.muted.slice(0, 7), trackColor: `${pal.muted.slice(0, 7)}33`,
        x: b.x, y: top + tH + 0.02 + ch / 2, w, h: ch, overlap: true,
        draw: [{ t: beat(2), from: 0, to: 0 }, { t: beat(2) + Math.max(0.8, P.enter * 2), from: 0, to: 1, e: P.ease }], keys: fade() });
      break;
    }
  }

  if (inp.kind === 'media_card') {
    // Phase 12: a genuine screenshot or recording floated in a rounded card on a soft panel, with an optional label
    // chip — built from primitives (panel, media, text), placed clear of the presenter and the captions, sized so the
    // media is shown uncropped and as large as the free area allows.
    const asset = inp.asset ?? bad('media_card needs an image or video asset');
    const aspect = inp.aspect ?? 16 / 9;
    const padX = 0.022, padY = (0.022 * W) / H, chipH = inp.title ? Math.max(0.03, (px(P.scale.label) * 1.3 + 26) / H) : 0;
    let w = Math.min(area.w - padX * 2 - 0.002, portrait ? 0.88 : 0.62), h = (w * W) / aspect / H;
    const maxH = Math.min(area.h * (portrait ? 0.46 : 0.7), area.h - padY * 3 - chipH - 0.002);
    if (h > maxH) { h = maxH; w = (h * H * aspect) / W; }
    const b = place(w + padX * 2, h + padY * 2 + (chipH ? chipH + padY : 0), { x: area.x, y: portrait ? 0.34 : area.y }, 'media card');
    const top = b.y - b.h / 2;
    const enterKeys = [{ t: 0, o: 0, s: 0.94 }, { t: P.enter * 1.2, o: 1, s: 1, e: P.ease }, { t: out, o: 1, s: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, s: 0.98, e: P.exit }];
    layers.push({ id: 'panel', kind: 'rrect', x: b.x, y: b.y, w: b.w, h: b.h, radius: P.radius + 10, fill: pal.panel, gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] }, strokeColor: `${pal.line.slice(0, 7)}55`, strokeWidth: 2, ...(P.shadow && { shadow: { color: '#00000066', blur: 40, x: 0, y: 18 } }), keys: enterKeys });
    if (inp.title) {
      const chip = fitText(inp.title, 'bold', (w * 0.7) * W, chipH * H, px(P.scale.label), 16, 1);
      const cw = Math.min(w, balancedWidth(inp.title, 'bold', chip.size, w * W) / W + 0.04);
      style('chip', 'bold', chip.size, pal.accentText);
      layers.push({ id: 'chip', kind: 'text', overlap: true, text: inp.title, style: 'chip', x: b.x - w / 2 + cw / 2, y: top + padY + chipH / 2, w: cw, h: chipH, bg: pal.accent, radius: chipH * H / 2, pad: 10, render: 'canvas', anim: textAnim(beat(1), 'line') });
    }
    layers.push({ id: 'media', kind: inp.mediaVideo ? 'video' : 'image', ...(inp.mediaVideo && { in: inp.in1 }), overlap: true, asset, x: b.x, y: top + padY + (chipH ? chipH + padY : 0) + h / 2, w, h, fit: 'contain', radius: P.radius, keys: [{ t: 0, o: 0, s: 0.96 }, { t: Math.min(out - 0.03, beat(1) + P.enter), o: 1, s: 1, e: P.ease }, { t: out, o: 1, s: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }] });
  }

  if (inp.kind === 'media_split') {
    // Phase 12: a composition transformation — the frame becomes a designed panel holding two media: the primary
    // (e.g. a genuine screenshot) large and readable, the secondary (e.g. the presenter's own footage, unaltered) in a
    // rounded card. Stacked in portrait, side by side in landscape; the caption band stays clear.
    const a1 = inp.asset ?? bad('media_split needs asset (primary medium)');
    const a2 = inp.asset2 ?? bad('media_split needs asset2 (secondary medium)');
    const asp1 = inp.aspect ?? 16 / 9, asp2 = inp.aspect2 ?? (portrait ? 4 / 3 : 3 / 4);
    const capTop = captionBand && cap === 'lower' ? captionBand.y - captionBand.h / 2 - 0.01 : area.y + area.h / 2;
    const top0 = area.y - area.h / 2, gap = portrait ? 0.022 : 0.03;
    // The backdrop fills the frame on purpose; captions are drawn above it.
    layers.push({ id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, overlap: true, fill: pal.panel.slice(0, 7), gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel.slice(0, 7) }, { offset: 1, color: pal.panelEnd.slice(0, 7) }] }, keys: [{ t: 0, o: 0 }, { t: P.enter, o: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }] });
    let b1: Box, b2: Box;
    if (portrait) {
      const avail = capTop - top0 - gap;
      let w1 = Math.min(area.w, 0.92), h1 = (w1 * W) / asp1 / H;
      const maxH1 = avail * 0.68;
      if (h1 > maxH1) { h1 = maxH1; w1 = (h1 * H * asp1) / W; }
      let h2 = Math.min(avail - h1 - gap, (area.w * 0.68 * W) / asp2 / H);
      let w2 = Math.min(area.w * 0.72, (h2 * H * asp2) / W);
      const stackH = h1 + gap + h2;
      const yStart = top0 + Math.max(0, (avail + gap - stackH) / 2);
      b1 = { x: area.x, y: yStart + h1 / 2, w: w1, h: h1 };
      b2 = { x: area.x, y: yStart + h1 + gap + h2 / 2, w: w2, h: h2 };
    } else {
      const availW = area.w - gap, availH = Math.min(area.h, capTop - top0);
      let w1 = availW * 0.62, h1 = (w1 * W) / asp1 / H, w2 = availW * 0.38, h2 = (w2 * W) / asp2 / H;
      const k = Math.min(1, availH / Math.max(h1, h2));
      w1 *= k; h1 *= k; w2 *= k; h2 *= k;
      const left = area.x - (w1 + gap + w2) / 2;
      b1 = { x: left + w1 / 2, y: top0 + availH / 2, w: w1, h: h1 }; b2 = { x: left + w1 + gap + w2 / 2, y: top0 + availH / 2, w: w2, h: h2 };
    }
    const sh = P.shadow ? { shadow: { color: '#00000077', blur: 36, x: 0, y: 16 } } : {};
    layers.push({ id: 'primary', kind: inp.mediaVideo ? 'video' : 'image', ...(inp.mediaVideo && { in: inp.in1 }), overlap: true, asset: a1, x: b1.x, y: b1.y, w: b1.w, h: b1.h, fit: 'contain', radius: P.radius, ...sh, keys: [{ t: 0, o: 0, s: 0.95 }, { t: Math.min(out - 0.03, beat(1) + P.enter), o: 1, s: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }] });
    layers.push({ id: 'secondary', kind: 'video', overlap: true, asset: a2, in: inp.in2, x: b2.x, y: b2.y, w: b2.w, h: b2.h, fit: 'cover', radius: P.radius + 6, ...sh, keys: [{ t: 0, o: 0, s: 0.96 }, { t: Math.min(out - 0.03, P.enter * 1.4), o: 1, s: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }] });
    if (inp.title) {
      const chip = fitText(inp.title, 'bold', b1.w * 0.6 * W, 60, px(P.scale.label), 16, 1);
      const cw = Math.min(b1.w * 0.7, balancedWidth(inp.title, 'bold', chip.size, b1.w * W) / W + 0.04), chH = Math.max(0.03, (chip.size * 1.3 + 26) / H);
      style('chip', 'bold', chip.size, pal.accentText);
      layers.push({ id: 'chip', kind: 'text', overlap: true, text: inp.title, style: 'chip', x: b1.x - b1.w / 2 + cw / 2 + 0.01, y: b1.y - b1.h / 2 + chH / 2 + 0.01, w: cw, h: chH, bg: pal.accent, radius: chH * H / 2, pad: 10, render: 'canvas', anim: textAnim(beat(2), 'line') });
    }
  }

  if (inp.kind === 'media_pip') {
    // Phase 13: picture-in-picture — the genuine screen (still or recording) fills the frame at maximum readable width;
    // the presenter's own footage sits in a compact inset corner card instead of shrinking the hero screen.
    const a1 = inp.asset ?? bad('media_pip needs asset (the screen)');
    const a2 = inp.asset2 ?? bad('media_pip needs asset2 (the speaker footage)');
    const asp1 = inp.aspect ?? 16 / 9, asp2 = inp.aspect2 ?? (portrait ? 3 / 4 : 1);
    const capTop = captionBand && cap === 'lower' ? captionBand.y - captionBand.h / 2 - 0.012 : area.y + area.h / 2;
    const top0 = area.y - area.h / 2, availH = capTop - top0;
    // The backdrop fills the frame on purpose; captions are drawn above it.
    layers.push({ id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, overlap: true, fill: pal.panel.slice(0, 7), gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel.slice(0, 7) }, { offset: 1, color: pal.panelEnd.slice(0, 7) }] }, keys: [{ t: 0, o: 0 }, { t: P.enter, o: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }] });
    // Speaker inset card: compact portrait 3:4 badge (~25% width) so the hero screen keeps >=84% width.
    const cw = portrait ? 0.25 : 0.22, ch = (cw * W) / asp2 / H;
    let w1 = Math.min(area.w, portrait ? 0.9 : 0.84), h1 = (w1 * W) / asp1 / H;
    const hasShelfRoom = portrait && (h1 <= availH - ch - 0.024);
    if (!hasShelfRoom && h1 > availH) { h1 = availH; w1 = (h1 * H * asp1) / W; }
    const b1 = { x: area.x, y: hasShelfRoom ? top0 + h1 / 2 : top0 + availH / 2, w: w1, h: h1 };
    const corner = inp.corner ?? 'br';
    const cx = corner.endsWith('l') ? area.x - area.w / 2 + cw / 2 + 0.01 : area.x + area.w / 2 - cw / 2 - 0.01;
    const cy = hasShelfRoom ? top0 + h1 + 0.02 + ch / 2 : corner.startsWith('t') ? top0 + ch / 2 + 0.01 : top0 + availH - ch / 2 - 0.01;
    const sh = P.shadow ? { shadow: { color: '#00000088', blur: 30, x: 0, y: 12 } } : {};
    layers.push({ id: 'screen', kind: inp.mediaVideo ? 'video' : 'image', ...(inp.mediaVideo && { in: inp.in1 }), overlap: true, asset: a1, x: b1.x, y: b1.y, w: b1.w, h: b1.h, fit: 'contain', radius: P.radius, ...sh, keys: [{ t: 0, o: 0, s: 0.96 }, { t: Math.min(out - 0.03, P.enter * 1.2), o: 1, s: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }] });
    layers.push({ id: 'speaker', kind: 'video', overlap: true, asset: a2, in: inp.in2, x: cx, y: cy, w: cw, h: ch, fit: 'cover', radius: Math.round(cw * W * 0.12), ...sh, keys: [{ t: 0, o: 0, s: 0.9 }, { t: Math.min(out - 0.03, beat(1) + P.enter), o: 1, s: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }] });
    if (inp.title) {
      const chip = fitText(inp.title, 'bold', b1.w * 0.6 * W, 60, px(P.scale.label), 16, 1);
      const tw = Math.min(b1.w * 0.7, balancedWidth(inp.title, 'bold', chip.size, b1.w * W) / W + 0.04), chH = Math.max(0.03, (chip.size * 1.3 + 26) / H);
      style('chip', 'bold', chip.size, pal.accentText);
      layers.push({ id: 'chip', kind: 'text', overlap: true, text: inp.title, style: 'chip', x: b1.x - b1.w / 2 + tw / 2 + 0.01, y: b1.y - b1.h / 2 + chH / 2 + 0.01, w: tw, h: chH, bg: pal.accent, radius: chH * H / 2, pad: 10, render: 'canvas', anim: textAnim(beat(2), 'line') });
    }
  }

  if (inp.kind === 'media_focus') {
    // Multi-region pan-zoom walkthrough or multi-still Ken-Burns sequence (#25, #48)
    if (inp.regions && inp.regions.length >= 2) {
      const subOps: Record<string, unknown>[] = [];
      let firstSpec: VisualScene | undefined;
      const regs = inp.regions;
      const startAt = inp.at;
      const totalD = Math.max(1.2, inp.duration);
      for (let i = 0; i < regs.length; i++) {
        const rg = regs[i]!;
        const tRel = rg.t ?? (totalD * i) / regs.length;
        const nextRel = regs[i + 1]?.t ?? (totalD * (i + 1)) / regs.length;
        const segDur = Math.max(0.85, nextRel - tRel);
        const sub = compilePreset({
          ...inp,
          regions: undefined,
          assets: undefined,
          at: Math.round((startAt + tRel) * 100) / 100,
          duration: Math.round(segDur * 100) / 100,
          region: { x: rg.x, y: rg.y, w: rg.w, h: rg.h },
          ...(rg.label && { title: rg.label }),
        } as never, defaults);
        if (!firstSpec) firstSpec = sub.spec;
        subOps.push(...sub.ops);
        corrections.push(...sub.corrections);
      }
      return { ops: subOps, spec: firstSpec!, corrections };
    }
    if (!inp.asset && inp.assets && inp.assets.length >= 2) {
      const subOps: Record<string, unknown>[] = [];
      let firstSpec: VisualScene | undefined;
      const nStills = inp.assets.length;
      const totalD = Math.max(1.2, inp.duration);
      const eachD = Math.max(0.85, totalD / nStills);
      for (let i = 0; i < nStills; i++) {
        const sub = compilePreset({
          ...inp,
          assets: undefined,
          asset: inp.assets[i]!,
          at: Math.round((inp.at + i * eachD) * 100) / 100,
          duration: Math.round(eachD * 100) / 100,
        } as never, defaults);
        if (!firstSpec) firstSpec = sub.spec;
        subOps.push(...sub.ops);
        corrections.push(...sub.corrections);
      }
      return { ops: subOps, spec: firstSpec!, corrections };
    }
    // A full-frame cutaway designed for reading: the genuine screen fills the width above the caption band on the
    // production's panel, presenter audio continues, and a slow push keeps the still alive. Use when a card beside the
    // presenter would shrink the screen below a readable size.
    const asset = inp.asset ?? bad('media_focus needs an image or video asset');
    const reg = inp.region;
    const baseAspect = inp.aspect ?? 16 / 9;
    let focusCrop: { x: number; y: number; w: number; h: number } | undefined;
    if (reg) {
      const cw = Math.min(1, Math.max(0.32, reg.w * 1.45));
      // On portrait phones, prevent wide dashboard regions from becoming ultra-thin 3:1 ribbons by expanding vertical context around the target.
      const minPortraitCropH = portrait ? (cw * baseAspect) / 1.38 : 0.28;
      const ch = Math.min(1, Math.max(0.28, reg.h * 1.45, minPortraitCropH));
      focusCrop = {
        w: cw,
        h: ch,
        x: Math.max(cw / 2, Math.min(1 - cw / 2, reg.x)),
        y: Math.max(ch / 2, Math.min(1 - ch / 2, reg.y)),
      };
    }
    const aspect = focusCrop ? baseAspect * (focusCrop.w / focusCrop.h) : baseAspect;
    const capTop = captionBand && cap === 'lower' ? captionBand.y - captionBand.h / 2 - 0.015 : area.y + area.h / 2 + area.h * 0.35;
    const top0 = area.y - area.h / 2;
    const chipH = inp.title ? Math.max(0.03, (px(P.scale.label) * 1.3 + 26) / H) : 0, gap = 0.016;
    const availH = capTop - top0 - (chipH ? chipH + gap : 0);
    // Widest the platform safe area allows, including the slow push (platform UI covers the frame edges).
    const push = 1.045;
    let w = Math.min(area.w, portrait ? 1 : 0.78) / push, h = (w * W) / aspect / H;
    if (h * push > availH) { h = availH / push; w = (h * H * aspect) / W; }
    const cy = top0 + (chipH ? chipH + gap : 0) + availH / 2;
    const fadeBg = [{ t: 0, o: 0 }, { t: P.enter * 0.8, o: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }];
    // The backdrop fills the frame on purpose; captions are drawn above it.
    layers.push({ id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, overlap: true, fill: pal.panel.slice(0, 7), gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel.slice(0, 7) }, { offset: 1, color: pal.panelEnd.slice(0, 7) }] }, keys: fadeBg });
    layers.push({ id: 'media', kind: inp.mediaVideo ? 'video' : 'image', ...(inp.mediaVideo && { in: inp.in1 }), overlap: true, asset, x: area.x, y: cy, w, h, fit: 'contain', ...(focusCrop && { crop: focusCrop }), radius: P.radius,
      ...(P.shadow && { shadow: { color: '#00000088', blur: 44, x: 0, y: 18 } }),
      keys: [{ t: 0, o: 0, s: 0.93 }, { t: P.enter * 1.2, o: 1, s: 1, e: P.ease }, { t: out, o: 1, s: push, e: 'linear' }, { t: Math.min(D - 0.05, out + 0.4), o: 0, s: push, e: P.exit }] });
    if (inp.spotlight) {
      layers.push({ id: 'focusring', kind: 'rrect', x: area.x, y: cy, w: w * 1.01, h: h * 1.01, radius: P.radius + 4, fill: '#00000000', strokeWidth: 4, strokeColor: pal.accent, overlap: true, keys: fadeBg });
    }
    if (inp.title) {
      const chip = fitText(inp.title, 'bold', w * 0.8 * W, chipH * H, px(P.scale.label), 16, 1);
      const cw = Math.min(w, balancedWidth(inp.title, 'bold', chip.size, w * W) / W + 0.04);
      style('chip', 'bold', chip.size, pal.accentText);
      layers.push({ id: 'chip', kind: 'text', overlap: true, text: inp.title, style: 'chip', x: area.x - w / 2 + cw / 2, y: cy - availH / 2 - gap - chipH / 2, w: cw, h: chipH, bg: pal.accent, radius: chipH * H / 2, pad: 10, render: 'canvas', anim: textAnim(beat(1), 'line') });
    }
  }

  if (inp.kind === 'kinetic_list') {
    // Rows that arrive when they are spoken: tips, steps, features, or (strike) things to avoid. Each row is a plate
    // with a marker (✕ / ✓ / number / dot, or a colour swatch that shows what the row names) and the row's words;
    // struck rows get a line drawn through them just after they land.
    const items = inp.items ?? bad('kinetic_list needs items');
    const w = Math.min(area.w, portrait ? 0.84 : 0.48);
    let size = Math.round(px(P.scale.sub) * 1.3);
    const computeListGeom = (sz: number) => {
      const rh0 = (sz * 2.0) / H, gap0 = Math.max(0.006, 0.012 * (sz / Math.max(1, Math.round(px(P.scale.sub) * 1.3))));
      const hd = inp.title ? fitText(inp.title, P.head, w * W - 28, px(P.scale.head) * 1.3 * (sz / Math.round(px(P.scale.sub) * 1.3)), Math.max(24, Math.round(px(P.scale.head) * 0.8 * (sz / Math.round(px(P.scale.sub) * 1.3)))), 22, 1) : undefined;
      const hH0 = hd ? (hd.lineH + 26) / H : 0;
      return { rh0, gap0, hd, hH0, total0: hH0 + (hd ? gap0 * 1.5 : 0) + items.length * rh0 + (items.length - 1) * gap0 };
    };
    let g0 = computeListGeom(size);
    if (clearAboveGlobal < Infinity && g0.total0 > clearAboveGlobal && clearAboveGlobal >= 0.19) {
      const kScale = Math.max(0.68, Math.min(0.95, clearAboveGlobal / g0.total0));
      const candidateSize = Math.max(portrait ? 26 : 16, Math.round(size * kScale));
      const g1 = computeListGeom(candidateSize);
      if (g1.total0 <= clearAboveGlobal + 0.015) {
        size = candidateSize;
        g0 = g1;
      }
    }
    const { rh0: rh, gap0: gap, hd: head, hH0: hH, total0: total } = g0;
    const listPreferY = clearAboveGlobal >= total && clearAboveGlobal < Infinity ? topEdge + total / 2 + 0.008 : portrait ? 0.3 : 0.4;
    const listRes = placeOrPromote(w, total, { x: area.x, y: listPreferY }, 'list');
    if (listRes.fullscreen) pushFullscreenBackdrop();
    const b = listRes.box;
    let y = b.y - total / 2;
    if (head) {
      style('lhead', P.head, head.size, pal.text);
      layers.push({ id: 'lhead', kind: 'text', text: inp.title!, style: 'lhead', align: 'left', x: b.x, y: y + hH / 2, w, h: hH, bg: pal.panel, pad: 14, radius: P.radius, render: 'canvas', anim: textAnim(0) });
      y += hH + gap * 1.5;
    }
    style('item', P.body === 'regular' ? 'bold' : P.body, size, pal.text);
    style('mark', 'heavy', Math.round(size * 0.8), '#FFFFFF');
    const ms = rh * 0.62, mw = (ms * H) / W, left = b.x - w / 2;
    const markFill = inp.mark === 'x' ? '#EF4444' : inp.mark === 'check' ? '#22C55E' : pal.accent;
    items.forEach((it, i) => {
      const ti = Math.min(it.t, Math.max(0, out - P.enter)), cy = y + rh / 2, k = `r${i}`;
      const show = (lead = 0) => [{ t: 0, o: 0 }, ...(ti + lead > 0.02 ? [{ t: ti + lead, o: 0 }] : []), { t: ti + lead + P.enter * 0.7, o: 1, e: P.ease }, { t: out, o: 1 }, { t: Math.min(D - 0.05, out + 0.4), o: 0, e: P.exit }];
      layers.push({ id: `${k}p`, kind: 'rrect', x: b.x, y: cy, w, h: rh, radius: P.radius, overlap: true,
        gradient: { type: 'linear', angle: 0, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] },
        ...(P.shadow && { shadow: { color: '#00000055', blur: 22, x: 0, y: 8 } }), reveal: { from: 'left', at: ti, d: P.enter, e: P.ease }, keys: show() });
      const mx = left + 0.025 + mw / 2;
      if (it.swatch) {
        const st = it.swatch.length === 1 ? [it.swatch[0]!, it.swatch[0]!] : it.swatch;
        layers.push({ id: `${k}s`, kind: 'rrect', x: mx, y: cy, w: mw, h: ms, radius: Math.round(ms * H * 0.22), overlap: true,
          gradient: { type: 'linear', angle: 135, stops: st.map((c, j) => ({ offset: j / (st.length - 1), color: c })) }, keys: show(0.08) });
      } else {
        layers.push({ id: `${k}m`, kind: 'ellipse', x: mx, y: cy, w: mw, h: ms, fill: markFill, overlap: true, keys: show(0.08) });
        const glyph = inp.mark === 'num' ? String(i + 1) : undefined;
        if (glyph) layers.push({ id: `${k}g`, kind: 'text', text: glyph, style: 'mark', x: mx, y: cy, w: mw, h: ms, overlap: true, render: 'canvas', keys: show(0.08) });
        else if (inp.mark === 'x' || inp.mark === 'check') {
          style(`${k}i`, 'bold', 10, '#FFFFFF');
          layers.push({ id: `${k}i`, kind: 'path', style: `${k}i`, x: mx, y: cy, w: mw * 0.5, h: ms * 0.5, view: { w: 100, h: 100 }, overlap: true, stroke: Math.max(3, Math.round(ms * H * 0.07)),
            d: inp.mark === 'x' ? 'M15 15 L85 85 M85 15 L15 85' : 'M12 55 L40 82 L90 20', draw: [{ t: ti + 0.1, from: 0, to: 0 }, { t: ti + 0.45, from: 0, to: 1, e: P.ease }], keys: show(0.08) });
        }
      }
      const rowWeight = P.body === 'regular' ? 'bold' : P.body;
      const tx = mx + mw / 2 + 0.03, tw = left + w - 0.025 - tx;
      const fit = fitText(it.text, rowWeight, tw * W, rh * H * 0.86, size, Math.max(18, Math.round(size * 0.48)), 2);
      if (fit.shrunk) corrections.push({ code: 'font-fit', msg: `list row ${i + 1} set at ${fit.size}px` });
      const sid = fit.size === size ? 'item' : `${k}t`;
      if (sid !== 'item') style(sid, rowWeight, fit.size, pal.text);
      layers.push({ id: `${k}t`, kind: 'text', text: it.text, style: sid, align: 'left', lineHeight: 1.12, maxLines: 2, x: tx + tw / 2, y: cy, w: tw, h: rh * 0.9, overlap: true, render: 'canvas', anim: { ...textAnim(ti + 0.06), out: undefined }, keys: show() });
      if (inp.strike) {
        const lw = Math.min(tw, balancedWidth(it.text, 'bold', fit.size, tw * W) / W);
        layers.push({ id: `${k}x`, kind: 'rrect', x: tx + lw / 2, y: cy, w: lw + 0.01, h: Math.max(0.003, (fit.size * 0.1) / H), radius: 3, fill: '#EF4444', overlap: true,
          reveal: { from: 'left', at: Math.min(ti + 0.55, out - 0.2), d: 0.3, e: 'out' }, keys: show(0.5) });
      }
      y += rh + gap;
    });
    if (layers.length > 32) bad(`kinetic_list: ${items.length} rows need ${layers.length} layers (max 32); use fewer rows or no title`);
  }

  if (inp.kind === 'keyword_pop') {
    const title = inp.title ?? bad('keyword_pop needs title');
    const cr = inp.backdrop === undefined ? undefined : contrastOnLuma(pal.text.slice(0, 7), inp.backdrop);
    const needPlate = inp.variant === 'plate' || (inp.variant === 'auto' && cr !== undefined && cr < 4.5);
    const padX = needPlate ? 0.04 : 0, padY = needPlate ? (0.03 * W) / H : 0;
    const w = Math.min(area.w - padX * 2, portrait ? 0.88 : 0.78);
    const fit = fitText(title, P.head, w * W, px(P.scale.hero) * 2.5, px(P.scale.hero), px(P.scale.head) * 0.85, 2);
    const hH = (fit.lines * fit.size * 1.26 + 16) / H;
    const hw = Math.min(w, balancedWidth(title, P.head, fit.size, w * W) / W + 0.03);
    const b = place(hw + padX * 2, hH + padY * 2, { x: area.x, y: portrait ? 0.3 : 0.42 }, 'keyword pop');
    if (needPlate) {
      layers.push({ id: 'plate', kind: 'rrect', x: b.x, y: b.y, w: hw + padX * 2, h: hH + padY * 2, radius: P.radius, overlap: true,
        gradient: { type: 'linear', angle: 145, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] },
        ...(P.shadow && { shadow: { color: '#00000066', blur: 28, x: 0, y: 12 } }), keys: fade(0.8) });
    }
    style('kw', P.head, fit.size, pal.text);
    layers.push({ id: 'kw', kind: 'text', text: title, style: 'kw', accentColor: pal.accent, x: b.x, y: b.y, w: hw, h: hH, wrap: true, maxLines: 2, render: 'canvas', anim: textAnim(0, 'word', 'pop-emph') });
  }

  if (inp.kind === 'chapter_card') {
    const title = inp.title ?? bad('chapter_card needs title');
    const numStr = inp.sectionNumber !== undefined ? String(inp.sectionNumber).padStart(2, '0') : undefined;
    const w = Math.min(area.w, portrait ? 0.86 : 0.68);
    const tw = w * 0.88;
    const fit = fitText(title, P.head, tw * W, px(P.scale.head) * 2.6, px(P.scale.head) * 1.15, 26, 2);
    const tH = (fit.lines * fit.size * 1.26 + 16) / H;
    const subFit = inp.subtitle ? fitText(inp.subtitle, P.body, tw * W, px(P.scale.sub) * 2.2, px(P.scale.sub), 18, 1) : undefined;
    const sH = subFit ? (subFit.lineH + 8) / H : 0;
    // Size the number row from the MEASURED line box of the font actually resolved (JetBrains Mono's is 1.32 em, wider
    // than the 1.28 em a fixed factor assumed), so the row never clips whichever mono face the machine provides.
    const numSize = Math.round(px(P.scale.label) * 1.25);
    const numH = numStr ? Math.max(px(P.scale.label) * 1.6, fitText(`PART ${numStr}`, 'mono', 0.28 * W, numSize * 3, numSize, numSize, 1).lineH) / H : 0;
    const padY = (0.036 * W) / H;
    const total = numH + tH + sH + padY * 2;
    const b = place(w, total, { x: area.x, y: portrait ? 0.28 : 0.36 }, 'chapter card');
    if (inp.variant === 'fullscreen') {
      layers.push({ id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, overlap: true,
        gradient: { type: 'linear', angle: 155, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] }, keys: fade() });
    } else {
      layers.push({ id: 'band', kind: 'rrect', x: b.x, y: b.y, w: b.w, h: b.h, radius: P.radius + 6, overlap: true,
        gradient: { type: 'linear', angle: 140, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] },
        strokeWidth: 2, strokeColor: pal.accent, ...(P.shadow && { shadow: { color: '#00000055', blur: 28, x: 0, y: 10 } }),
        reveal: { from: 'left', at: 0, d: P.enter, e: P.ease }, keys: fade() });
    }
    let y = b.y - total / 2 + padY;
    if (numStr) {
      style('cnum', 'mono', numSize, pal.accent);
      layers.push({ id: 'cnum', kind: 'text', text: `PART ${numStr}`, style: 'cnum', align: 'left', x: b.x - w * 0.42 + 0.14, y: y + numH / 2, w: 0.28, h: numH, overlap: true, render: 'canvas', anim: textAnim(beat(1), 'line') });
      y += numH;
    }
    style('ctitle', P.head, fit.size, pal.text);
    layers.push({ id: 'ctitle', kind: 'text', text: title, style: 'ctitle', accentColor: pal.accent, align: 'left', x: b.x, y: y + tH / 2, w: tw, h: tH, wrap: true, maxLines: 2, overlap: true, render: 'canvas', anim: textAnim(beat(1)) });
    y += tH;
    if (subFit) {
      style('csub', P.body, subFit.size, pal.muted);
      layers.push({ id: 'csub', kind: 'text', text: inp.subtitle!, style: 'csub', align: 'left', x: b.x, y: y + sH / 2, w: tw, h: sH, overlap: true, render: 'canvas', anim: textAnim(beat(2), 'line') });
    }
  }

  if (inp.kind === 'pull_quote') {
    const quote = inp.title ?? bad('pull_quote needs title (quote text)');
    const w = Math.min(area.w, portrait ? 0.84 : 0.62);
    const qFit = fitText(`“${quote}”`, P.head, (w - 0.08) * W, px(P.scale.sub * 1.55) * 3.8, px(P.scale.sub * 1.55), 22, 4);
    const qH = (qFit.lines * qFit.size * 1.25 + 12) / H;
    const attrFit = inp.subtitle ? fitText(`— ${inp.subtitle}`, P.body, (w - 0.08) * W, px(P.scale.label) * 1.6, px(P.scale.label), 16, 1) : undefined;
    const aH = attrFit ? (attrFit.lineH + 6) / H : 0;
    const padY = (0.03 * W) / H;
    const b = place(w, qH + aH + padY * 2, { x: area.x, y: portrait ? 0.34 : 0.42 }, 'pull quote');
    layers.push({ id: 'qpanel', kind: 'rrect', x: b.x, y: b.y, w: b.w, h: b.h, radius: P.radius, overlap: true,
      gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] }, keys: fade() });
    layers.push({ id: 'qbar', kind: 'rrect', x: b.x - b.w / 2 + 0.018, y: b.y, w: Math.max(0.006, 8 / W), h: b.h * 0.72, radius: 4, fill: pal.accent, overlap: true, reveal: { from: 'top', at: beat(1), d: P.enter, e: P.ease }, keys: fade() });
    style('quote', P.head, qFit.size, pal.text);
    layers.push({ id: 'quote', kind: 'text', text: `“${quote}”`, style: 'quote', accentColor: pal.accent, align: 'left', x: b.x + 0.016, y: b.y - aH / 2, w: w - 0.08, h: qH, wrap: true, maxLines: 4, overlap: true, render: 'canvas', anim: textAnim(beat(1), 'word') });
    if (attrFit) {
      style('qattr', P.body, attrFit.size, pal.muted);
      layers.push({ id: 'qattr', kind: 'text', text: `— ${inp.subtitle!}`, style: 'qattr', align: 'left', x: b.x + 0.016, y: b.y + qH / 2, w: w - 0.08, h: aH, overlap: true, render: 'canvas', anim: textAnim(beat(3), 'line') });
    }
  }

  if (inp.kind === 'stat_counter') {
    const st = inp.stat ?? (inp.title ? { value: 100, unit: '', label: inp.title, prefix: '' } : bad('stat_counter needs stat or title'));
    const valStr = `${st.prefix ?? ''}${st.value}${st.unit ?? ''}`;
    const w = Math.min(area.w, portrait ? 0.76 : 0.48);
    const vFit = fitText(valStr, 'display', (w - 0.06) * W, px(P.scale.hero) * 1.4, px(P.scale.hero), 36, 1);
    const lFit = st.label ? fitText(st.label, P.body, (w - 0.06) * W, px(P.scale.sub) * 2.4, px(P.scale.sub), 18, 2) : undefined;
    const vH = (vFit.lineH + 10) / H, lH = lFit ? (lFit.lines * lFit.size * 1.22 + 8) / H : 0;
    const padY = (0.03 * W) / H;
    const b = place(w, vH + lH + padY * 2, { x: area.x, y: portrait ? 0.34 : 0.42 }, 'stat counter');
    layers.push({ id: 'spanel', kind: 'rrect', x: b.x, y: b.y, w: b.w, h: b.h, radius: P.radius + 6, overlap: true,
      gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] }, strokeWidth: 2, strokeColor: pal.accent, keys: fade() });
    style('sval', 'display', vFit.size, pal.accent);
    layers.push({ id: 'sval', kind: 'text', text: valStr, style: 'sval', x: b.x, y: b.y - lH / 2, w: w - 0.06, h: vH, overlap: true, render: 'canvas', anim: textAnim(0, 'char', 'pop-emph') });
    if (lFit) {
      style('slab', P.body, lFit.size, pal.text);
      layers.push({ id: 'slab', kind: 'text', text: st.label, style: 'slab', x: b.x, y: b.y + vH / 2, w: w - 0.06, h: lH, wrap: true, maxLines: 2, overlap: true, render: 'canvas', anim: textAnim(Math.min(beat(2), Math.max(0.08, out - 0.5)), 'line') });
    }
  }

  if (inp.kind === 'compare') {
    const cmp = inp.compare ?? bad('compare needs compare {leftTitle, leftPoints, rightTitle, rightPoints}');
    const w = Math.min(area.w, portrait ? 0.9 : 0.82), gap = 0.025, cw = (w - gap) / 2;
    const h = portrait ? 0.34 : 0.5;
    const cmpRes = placeOrPromote(w, h, { x: area.x, y: portrait ? 0.36 : area.y }, 'comparison');
    if (cmpRes.fullscreen) pushFullscreenBackdrop();
    const b = cmpRes.box;
    const colSpecs = [
      { id: 'L', title: cmp.leftTitle, pts: cmp.leftPoints, x: b.x - cw / 2 - gap / 2, stroke: '#EF4444' },
      { id: 'R', title: cmp.rightTitle, pts: cmp.rightPoints, x: b.x + cw / 2 + gap / 2, stroke: pal.accent },
    ];
    for (const [ci, col] of colSpecs.entries()) {
      layers.push({ id: `${col.id}p`, kind: 'rrect', x: col.x, y: b.y, w: cw, h, radius: P.radius, overlap: true,
        gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] },
        strokeWidth: 3, strokeColor: col.stroke, keys: fade(1 + ci * 0.3) });
      const tf = fitText(col.title, P.head, (cw - 0.04) * W, px(P.scale.sub * 1.2) * 1.5, px(P.scale.sub * 1.2), 18, 1);
      style(`${col.id}h`, P.head, tf.size, col.stroke);
      layers.push({ id: `${col.id}h`, kind: 'text', text: col.title, style: `${col.id}h`, x: col.x, y: b.y - h * 0.33, w: cw - 0.04, h: (tf.lineH + 6) / H, overlap: true, render: 'canvas', anim: textAnim(beat(ci * 2)) });
      const bodyStr = col.pts.map((pt) => `• ${pt}`).join('\n');
      const bf = fitText(bodyStr, P.body, (cw - 0.04) * W, h * 0.6 * H, px(P.scale.label * 1.05), 14, 6);
      style(`${col.id}b`, P.body, bf.size, pal.text);
      layers.push({ id: `${col.id}b`, kind: 'text', text: bodyStr, style: `${col.id}b`, align: 'left', valign: 'top', x: col.x, y: b.y + h * 0.1, w: cw - 0.04, h: h * 0.62, wrap: true, maxLines: 6, overlap: true, render: 'canvas', anim: textAnim(beat(ci * 2 + 1), 'line') });
    }
  }

  if (inp.kind === 'end_card') {
    const title = inp.title ?? bad('end_card needs title (CTA)');
    const w = Math.min(area.w, portrait ? 0.86 : 0.64);
    const fit = fitText(title, P.head, (w - 0.08) * W, px(P.scale.head) * 2.4, px(P.scale.head) * 1.1, 24, 2);
    const subFit = inp.subtitle ? fitText(inp.subtitle, P.body, (w - 0.08) * W, px(P.scale.sub) * 2.2, px(P.scale.sub), 18, 2) : undefined;
    const h = (fit.lines * fit.size * 1.22 + (subFit ? subFit.lines * subFit.size * 1.22 + 24 : 0)) / H + (0.06 * W) / H;
    const b = place(w, h, { x: area.x, y: portrait ? 0.42 : 0.5 }, 'end card');
    layers.push({ id: 'ecard', kind: 'rrect', x: b.x, y: b.y, w: b.w, h: b.h, radius: P.radius + 10, overlap: true,
      gradient: { type: 'linear', angle: 145, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] },
      strokeWidth: 4, strokeColor: pal.accent,
      ...(P.shadow && { shadow: { color: '#00000077', blur: 36, x: 0, y: 14 } }), keys: fade(0.8) });
    style('ect', P.head, fit.size, pal.text);
    layers.push({ id: 'ect', kind: 'text', text: title, style: 'ect', accentColor: pal.accent, x: b.x, y: b.y - (subFit ? 0.025 : 0), w: w - 0.08, h: (fit.lines * fit.size * 1.22 + 10) / H, wrap: true, maxLines: 2, overlap: true, render: 'canvas', anim: textAnim(0, 'word', 'pop-emph') });
    if (subFit) {
      style('ecs', P.body, subFit.size, pal.muted);
      layers.push({ id: 'ecs', kind: 'text', text: inp.subtitle!, style: 'ecs', x: b.x, y: b.y + (fit.lines * fit.size * 1.22) / H * 0.5 + 0.015, w: w - 0.08, h: (subFit.lines * subFit.size * 1.22 + 8) / H, wrap: true, maxLines: 2, overlap: true, render: 'canvas', anim: textAnim(beat(2), 'line') });
    }
  }

  if (inp.kind === 'compose') {
    const blocks = inp.blocks ?? bad('compose needs blocks:[{kind,...}]');
    const cLayout = inp.composeLayout;
    const isBandTop = cLayout === 'band-top', isBandLower = cLayout === 'band-lower', isCols = (cLayout === 'split' || cLayout === 'columns') && !portrait;
    const cr = inp.backdrop === undefined ? undefined : contrastOnLuma(pal.text.slice(0, 7), inp.backdrop);
    const usePlate = inp.variant === 'bare' ? false : (inp.variant === 'plate' || inp.variant === 'band' || inp.variant === 'fullscreen' || inp.panel !== undefined) ? true : cr !== undefined ? cr < 4.5 : cLayout !== 'overlay';
    const wBox = isBandTop || isBandLower ? area.w : Math.min(area.w, portrait ? 0.88 : 0.72);
    const padX = usePlate ? 0.036 : 0.01, padY = usePlate ? (0.028 * W) / H : 0.008;
    const innerW = wBox - padX * 2;
    const bodyBasePx = Math.max(portrait ? 26 : 22, Math.round(px(P.scale.sub)));
    const headFloorPx = Math.max(bodyBasePx * 1.6, Math.round(px(P.scale.head)));
    const capTop = captionBand && cap === 'lower' ? captionBand.y - captionBand.h / 2 - 0.015 : area.y + area.h / 2;

    const measureBlocks = (sc: number) => {
      const bPx = Math.max(portrait ? 26 : 16, Math.round(bodyBasePx * sc));
      const hPx = Math.max(Math.round(bPx * 1.6), Math.round(headFloorPx * sc));
      return blocks.map((blk, idx) => {
        if (blk.kind === 'rule') return { blk, idx, h: Math.max(0.008, 0.014 * sc), w: innerW * 0.35 };
        if (blk.kind === 'icon') { const s = Math.max(0.036, 0.06 * sc); return { blk, idx, h: (s * W) / H, w: s }; }
        if (blk.kind === 'media') {
          const wide = (blk.aspect ?? 16 / 9) >= 1.2;
          const mh = (portrait ? (wide ? 0.24 : 0.18) : 0.34) * (portrait && wide && blocks.length <= 4 ? Math.max(0.75, sc) : sc);
          const mw = Math.min(innerW, (mh * H * (blk.aspect ?? 16 / 9)) / W);
          return { blk, idx, h: mh, w: mw };
        }
        if (blk.kind === 'stat') {
          const val = `${blk.value ?? '100'}${blk.unit ?? ''}`;
          const vFit = fitText(val, P.head, innerW * W, px(P.scale.hero) * 1.25 * sc, px(P.scale.hero) * sc, Math.max(28, hPx), 1);
          const lFit = blk.label ? fitText(blk.label, P.body, innerW * W, px(P.scale.sub) * 2.2 * sc, Math.max(portrait ? 26 : 14, Math.round(px(P.scale.sub) * sc)), portrait ? 26 : 14, 2) : undefined;
          const vh = (vFit.lineH + 6) / H, lh = lFit ? (lFit.lines * lFit.size * 1.22 + 6) / H : 0;
          return { blk, idx, h: vh + lh + 0.008, w: innerW, vFit, lFit, vh, lh, val };
        }
        if (blk.kind === 'list') {
          const rows = blk.items ?? [];
          const rf = fitText(rows[0] ?? 'Item', P.body, innerW * W, bPx * 1.6, bPx, portrait ? 26 : 14, 1);
          return { blk, idx, h: rows.length * ((rf.lineH + 8) / H) + 0.008, w: innerW, rf };
        }
        const txt = blk.text ?? '';
        const isKicker = blk.kind === 'kicker' || blk.kind === 'badge';
        const isHead = blk.kind === 'headline';
        const floorPx = portrait ? 26 : 16;
        const maxPx = isHead ? (blk.sizeTier === 'hero' ? Math.round(px(P.scale.hero) * sc) : hPx) : isKicker ? Math.max(portrait ? 26 : 18, Math.round(px(P.scale.label * 1.15) * sc)) : bPx;
        const minPx = isHead ? Math.max(26, Math.round(bPx * 1.6)) : floorPx;
        const fontRole = isHead ? P.head : P.body;
        const f = fitText(txt, fontRole, innerW * W, maxPx * (isHead ? 3.2 : 3.5), maxPx, minPx, isHead ? 3 : isKicker ? 1 : 3);
        const bw = Math.min(innerW, Math.max(innerW * 0.28, balancedWidth(txt, fontRole, f.size, innerW * W) / W + (blk.kind === 'badge' ? 0.06 : 0.015)));
        return { blk, idx, h: (f.lines * f.size * 1.24 + (blk.kind === 'badge' ? 24 : 8)) / H, w: bw, f, fontRole };
      });
    };

    let gap = 0.012;
    let measured = measureBlocks(1);
    const clearAbove = clearAboveGlobal;
    const rawCap = (cap === 'lower' ? Math.max(0.4, capTop - topEdge - 0.02) : area.h) * 0.88;
    const rawTotal = (ms: typeof measured, g: number) => ms.reduce((s, x) => s + x.h, 0) + Math.max(0, ms.length - 1) * g + padY * 2;
    const naturalH = rawTotal(measured, gap);
    let autoFullscreen = inp.variant === 'fullscreen';
    const ratioFitIfHead = clearAbove >= 0.16 && clearAbove < Infinity
      ? (clearAbove - padY * 2) / Math.max(1e-6, measured.reduce((s, x) => s + x.h, 0))
      : 1;
    if (!autoFullscreen && !isCols && canPromoteFullscreen && (clearAbove < 0.175 || (ratioFitIfHead < 0.65 && naturalH > clearAbove))) {
      autoFullscreen = true;
      corrections.push({ code: 'adaptive-layout', msg: 'compose: insufficient unobstructed headroom without crushing hierarchy; promoted to full-canvas composition' });
    }
    const maxAvailH = !autoFullscreen && !isCols && clearAbove >= 0.175 && (!inp.place || inp.place === 'auto' || inp.place === 'top' || isBandTop)
      ? Math.min(rawCap, clearAbove)
      : rawCap;
    if (!isCols && rawTotal(measured, gap) > maxAvailH) {
      gap = 0.006;
      const ratioFit = Math.max(0.42, Math.min(0.95, (maxAvailH - padY * 2) / Math.max(1e-6, measured.reduce((s, x) => s + x.h, 0))));
      measured = measureBlocks(ratioFit);
    }
    const totalH = isCols
      ? Math.min(maxAvailH, Math.max(0.28, measured.reduce((m, x) => Math.max(m, x.h), 0)) + padY * 2)
      : Math.max(rawTotal(measured, gap), Math.min(maxAvailH, rawTotal(measured, gap)));
    const defaultPrefer = autoFullscreen
      ? { x: area.x, y: (topEdge + capTop) / 2 }
      : isBandTop || (!isCols && clearAbove >= 0.175 && maxAvailH <= clearAbove)
        ? { x: area.x, y: topEdge + totalH / 2 + 0.006 }
        : isBandLower ? { x: area.x, y: capTop - totalH / 2 - 0.01 }
        : { x: area.x, y: portrait ? Math.min(0.30, topEdge + totalH / 2 + 0.01) : 0.42 };
    const b = autoFullscreen
      ? placeBox(wBox, totalH, defaultPrefer, area, captionBand ? [captionBand] : []).box
      : place(wBox, totalH, defaultPrefer, 'compose layout');

    if (autoFullscreen) {
      layers.push({ id: 'cbg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, overlap: true,
        gradient: { type: 'linear', angle: 160, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] }, keys: fade() });
    } else if (usePlate) {
      layers.push({ id: 'cpanel', kind: 'rrect', x: b.x, y: b.y, w: b.w, h: b.h, radius: isBandTop || isBandLower ? P.radius : P.radius + 6, overlap: true,
        gradient: { type: 'linear', angle: 155, stops: [{ offset: 0, color: pal.panel }, { offset: 1, color: pal.panelEnd }] },
        ...(P.shadow && { shadow: { color: '#00000059', blur: 32, x: 0, y: 12 } }),
        keys: fade() });
    }

    let curY = b.y - b.h / 2 + padY;
    const colW = (b.w - padX * 2 - 0.03) / 2;
    measured.forEach((m, mi) => {
      const blk = m.blk;
      const delay = beat(mi);
      const cx = isCols ? (mi % 2 === 0 ? b.x - colW / 2 - 0.015 : b.x + colW / 2 + 0.015) : b.x;
      const cy = isCols ? b.y : curY + m.h / 2;
      const bw = isCols ? colW : m.w;
      const al = blk.align ?? (cLayout === 'band-top' || isCols ? 'left' : 'center');
      const lx = isCols ? cx : al === 'left' ? b.x - b.w / 2 + padX + bw / 2 : al === 'right' ? b.x + b.w / 2 - padX - bw / 2 : b.x;

      if (blk.kind === 'rule') {
        layers.push({ id: `cr${mi}`, kind: 'rrect', x: lx, y: cy, w: bw, h: Math.max(0.004, 6 / H), radius: 3, fill: blk.color ?? pal.accent, overlap: true, reveal: { from: 'left', at: delay, d: P.enter * 0.8, e: P.ease }, keys: fade() });
      } else if (blk.kind === 'icon' && blk.icon) {
        layers.push({ id: `ci${mi}`, kind: 'icon', name: blk.icon, fill: blk.color ?? pal.accent, x: lx, y: cy, w: m.w, h: m.h, overlap: true, keys: fade() });
      } else if (blk.kind === 'media' && blk.asset) {
        layers.push({ id: `cm${mi}`, kind: blk.mediaVideo ? 'video' : 'image', ...(blk.mediaVideo && blk.in1 !== undefined && { in: blk.in1 }), ...(blk.region && { crop: blk.region }), asset: blk.asset, x: cx, y: cy, w: bw, h: m.h, fit: 'contain', radius: P.radius, overlap: true, keys: fade() });
      } else if (blk.kind === 'stat' && m.vFit) {
        style(`csv${mi}`, P.head, m.vFit.size, blk.color ?? pal.accent);
        layers.push({ id: `csv${mi}`, kind: 'text', text: m.val!, style: `csv${mi}`, align: al, x: lx, y: cy - (m.lh ?? 0) / 2, w: bw, h: m.vh!, overlap: true, render: 'canvas', anim: textAnim(delay, 'char', 'pop-emph') });
        if (m.lFit && blk.label) {
          style(`csl${mi}`, P.body, m.lFit.size, pal.muted);
          layers.push({ id: `csl${mi}`, kind: 'text', text: blk.label, style: `csl${mi}`, align: al, x: lx, y: cy + (m.vh ?? 0) / 2, w: bw, h: m.lh!, wrap: true, maxLines: 2, overlap: true, render: 'canvas', anim: textAnim(delay + 0.12, 'line') });
        }
      } else if (blk.kind === 'list' && blk.items && m.rf) {
        const listStr = blk.items.map((x) => `• ${x}`).join('\n');
        style(`cls${mi}`, P.body, m.rf.size, blk.color ?? pal.text);
        layers.push({ id: `cls${mi}`, kind: 'text', text: listStr, style: `cls${mi}`, align: 'left', valign: 'top', x: lx, y: cy, w: bw, h: m.h, wrap: true, maxLines: blk.items.length, overlap: true, render: 'canvas', anim: textAnim(delay, 'line') });
      } else if (m.f && blk.text) {
        const isKicker = blk.kind === 'kicker' || blk.kind === 'badge';
        const col = blk.kind === 'badge' ? pal.accentText : blk.color ?? (blk.kind === 'kicker' ? pal.accent : blk.kind === 'body' ? pal.muted : pal.text);
        styles.push({ id: `cs${mi}`, font: m.fontRole ?? P.body, size: Math.round(m.f.size), color: col, ...(isKicker && { tracking: 0.08, upper: true }), ...(!usePlate && !isKicker && { strokeColor: '#020617', strokeWidth: 4 }) });
        const mot = blk.textMotion && blk.textMotion !== 'auto' ? blk.textMotion : P.textMotion;
        layers.push({
          id: `ct${mi}`, kind: 'text', text: blk.text, style: `cs${mi}`, accentColor: pal.accent, align: al,
          x: lx, y: cy, w: bw, h: m.h, wrap: true, maxLines: blk.kind === 'headline' ? 3 : isKicker ? 1 : 3,
          ...(blk.kind === 'badge' && { bg: pal.accent, pad: 10, radius: P.radius }),
          overlap: true, render: 'canvas', anim: textAnim(delay, blk.kind === 'body' ? 'line' : P.textBy, mot),
        });
      }
      if (!isCols) curY += m.h + gap;
    });
  }

  const rawSpec = { v: 1 as const, at: inp.at, offset: 0, duration: D, ratio, z: inp.z, safe, styles, layers, ...(camera.length && { camera }) };
  const checked = visualSceneSchema.parse(rawSpec);
  if (!checked.ok) throw new FrameError('E_INTERNAL', `preset ${inp.kind} produced an invalid scene: ${formatIssues(checked.issues)}`);
  return { ops: [{ op: 'scene', spec: checked.value }], spec: checked.value, corrections };
}

function bad(msg: string): never {
  throw new FrameError('E_INPUT', msg);
}

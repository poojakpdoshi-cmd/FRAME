/**
 * Deterministic Skia Canvas frame rasterizer for Visual Scene layers.
 *
 * Every frame is a pure function of (run spec, frame index, output size): sample the same
 * keyframe math as the validator and FFmpeg transform filter, then paint with @napi-rs/canvas.
 */
import { createRequire } from 'node:module';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { sampleKeys, ease, FrameError, type Ease, type Key } from '../../core/src/index.ts';
import { pointAt, lerpShape, shapeToPath, type MorphShape, type Polyline } from './paths.ts';

type Skia = typeof import('@napi-rs/canvas');
type Path2D = InstanceType<Skia['Path2D']>;
type Ctx = ReturnType<InstanceType<Skia['Canvas']>['getContext']>;
type SkiaImage = Awaited<ReturnType<Skia['loadImage']>>;

export const VECTOR_VERSION = 'v6';

export interface DrawKey { t: number; from?: number; to?: number; e?: Ease }
export interface CanvasGradientSpec {
  type: 'linear' | 'radial';
  angle: number;
  stops: { offset: number; color: string }[];
}
export interface CanvasShadowSpec {
  color: string;
  blur: number;
  x: number;
  y: number;
}
export interface CanvasClipSpec {
  kind: 'rect' | 'rrect' | 'ellipse';
  radius: number;
}
export interface CanvasChartDatum {
  label: string;
  value: number;
  color?: string;
}
export interface CanvasChartSpec {
  chartType: 'bar' | 'hbar' | 'line' | 'ring';
  data: CanvasChartDatum[];
  max?: number;
  unit: string;
  accent: string;
  trackColor: string;
  /** Label/value colours (derived from production palette so light themes stay WCAG readable). */
  textColor?: string;
  mutedColor?: string;
  /** Label font (the scene style's resolved font); generic sans-serif when absent. */
  fontName?: string;
  fontFile?: string;
}
export interface CanvasTextSpan {
  text: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
}
export interface CanvasTextSpec {
  text: string;
  fontName: string;
  fontFile?: string;
  fontSize: number;
  bold?: boolean;
  italic?: boolean;
  tracking?: number;
  upper?: boolean;
  strokeColor?: string;
  strokeWidth?: number;
  accentColor?: string;
  /** *Accent* words sit on a rounded box of their accent colour, in white (dark on a light accent). */
  accentBox?: boolean;
  /** Font for *accent* ranges, and for the active word of a colour highlight. */
  accentFont?: { name: string; file?: string };
  spans?: CanvasTextSpan[];
  align: 'left' | 'center' | 'right';
  valign: 'top' | 'middle' | 'bottom';
  lineHeight: number;
  wrap: boolean;
  maxLines?: number;
  ellipsis: boolean;
  bg?: string;
  pad: number;
  radius: number;
}

export interface VectorLayer {
  id: string;
  kind?: 'path' | 'rect' | 'rrect' | 'ellipse' | 'polygon' | 'text' | 'image' | 'chart';
  from: number;
  to: number;
  keys: Key[];
  draw: DrawKey[];
  /** SVG path fields (when kind is 'path' or omitted). */
  d?: string;
  view?: [number, number];
  box: [number, number];
  stroke: number;
  glow: number;
  color: string;
  fill?: string;
  cap: 'round' | 'butt' | 'square';
  /** Generalized Canvas fields. */
  radius?: number;
  points?: [number, number][];
  gradient?: CanvasGradientSpec;
  shadow?: CanvasShadowSpec;
  clip?: CanvasClipSpec;
  textSpec?: CanvasTextSpec;
  imagePath?: string;
  imageFit?: 'contain' | 'cover';
  imageCrop?: { x: number; y: number; w: number; h: number };
  /** The crop centre moves to (x, y) from `at` over `d` seconds of layer time. */
  imagePan?: { x?: number; y?: number; at: number; d: number; e: Ease };
  chartSpec?: CanvasChartSpec;
  /** Phase 4A motion. */
  textAnim?: TextAnimSpec;
  /** Morph keys (first at t=0 is the base shape), prepared into point correspondence. */
  morph?: { t: number; e?: Ease; shape: MorphShape }[];
  /** Motion path in `view` units (default frame fractions); keys give arc-length progress. */
  motion?: { poly: Polyline; view: [number, number]; keys: { t: number; p: number; e?: Ease }[]; orient: boolean };
  reveal?: { from: 'left' | 'right' | 'top' | 'bottom' | 'center'; at: number; d: number; e?: Ease };
  depth?: number;
  blend?: string;
}

export interface UnitPoseSpec { o?: number; x?: number; y?: number; s?: number; r?: number }
export interface TextAnimSpec {
  by: 'char' | 'word' | 'line' | 'spoken';
  at: number;
  stagger: number;
  d: number;
  e?: Ease;
  anticipate?: number;
  overshoot?: number;
  wordTimes?: number[];
  /** End time of each spoken unit (layer-local s), for the active-word highlight. */
  wordEnds?: number[];
  /** The unit being spoken is emphasised: its own colour, a rounded pill behind it, and/or a scale lift. */
  highlight?: { color?: string; box?: string; scale?: number };
  from: UnitPoseSpec;
  out?: { at: number; stagger: number; d: number; e?: Ease; to: UnitPoseSpec };
}

export interface VectorRun {
  id: string;
  /** Composited behind the on-screen subject (person matte). */
  behind?: boolean;
  at: number;
  d: number;
  frames: number;
  z: number;
  w: number;
  h: number;
  fps: number;
  camera: Key[];
  sceneFrame: number;
  layers: VectorLayer[];
  mblur?: { samples: number; shutter: number };
  focus?: { depth: number; blur: number };
  /** Material: the renderer blurs the composite beneath this run, masked by the run's alpha × gain (#130). */
  backdrop?: { blur: number; saturate: number; brighten: number; gain: number };
}

const require = createRequire(import.meta.url);
let skia: Skia | undefined;
const registeredFonts = new Set<string>();

export function canvasModule(): Skia {
  if (skia) return skia;
  try {
    skia = require('@napi-rs/canvas') as Skia;
    return skia;
  } catch {
    throw new FrameError('E_INPUT', 'Visual Scene Canvas layers require @napi-rs/canvas');
  }
}

export function ensureCanvasFont(fontName: string, fontFile?: string): void {
  if (!fontFile || registeredFonts.has(fontFile)) return;
  canvasModule().GlobalFonts.registerFromPath(fontFile, fontName);
  registeredFonts.add(fontFile);
}

/** Measure and wrap text into lines within maxWidth using Canvas glyph widths. */
export function wrapMeasuredText(
  ctx: Pick<Ctx, 'measureText'>,
  text: string,
  maxWidth: number,
  maxLines?: number,
  ellipsis = false,
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (!current || ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
        if (ctx.measureText(word).width > maxWidth) {
          // Break overly long single words / URLs cleanly
          let chunk = '';
          for (const ch of word) {
            if (chunk && ctx.measureText(chunk + ch).width > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }
  if (maxLines !== undefined && lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    if (ellipsis && kept.length) {
      let last = kept[kept.length - 1]!;
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1);
      }
      kept[kept.length - 1] = `${last}…`;
    }
    return kept;
  }
  return lines;
}

export function pathBounds(d: string): [number, number, number, number] {
  const { Path2D } = canvasModule();
  try {
    return new Path2D(d).computeTightBounds();
  } catch {
    throw new FrameError('E_INPUT', 'invalid SVG path data');
  }
}

export function drawRange(draw: DrawKey[], t: number): [number, number] {
  if (!draw.length) return [0, 1];
  const keys: Key[] = draw.map(({ t: kt, from, to, e }) => ({
    t: kt,
    ...(e && { e }),
    ...(from !== undefined && { x: from }),
    ...(to !== undefined && { s: to }),
  }));
  return [sampleKeys(keys, 'x', t), sampleKeys(keys, 's', t)];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Eased progress from a list of {t, p, e} keys (constant before the first / after the last key). */
export function progressAt(keys: { t: number; p: number; e?: Ease }[], t: number): number {
  if (!keys.length) return 0;
  if (t <= keys[0]!.t) return keys[0]!.p;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1]!, b = keys[i]!;
    if (t < b.t) return a.p + (b.p - a.p) * ease(b.e ?? 'io', (t - a.t) / Math.max(1e-6, b.t - a.t));
  }
  return keys[keys.length - 1]!.p;
}

/** Strip lightweight *accent* delimiters into plain display text and character-level accent mask. */
export function parseAccentMarkup(text: string): { plain: string; accentRanges: [number, number][] } {
  if (!text.includes('*')) return { plain: text, accentRanges: [] };
  const ranges: [number, number][] = [];
  let plain = '', i = 0;
  while (i < text.length) {
    if (text[i] === '*') {
      const end = text.indexOf('*', i + 1);
      if (end > i + 1) {
        const start = plain.length;
        const inner = text.slice(i + 1, end);
        plain += inner;
        ranges.push([start, start + inner.length]);
        i = end + 1;
        continue;
      }
    }
    plain += text[i]!;
    i++;
  }
  return { plain, accentRanges: ranges };
}

/** Pose of text unit `i` at layer time t: enter from `from`, optional anticipate/overshoot and exit to `out.to`. */
export function unitPose(a: TextAnimSpec, i: number, t: number, fontSize: number): { o: number; x: number; y: number; s: number; r: number } {
  const startAt = a.by === 'spoken' && a.wordTimes?.[i] !== undefined ? a.wordTimes[i]! : a.at + i * a.stagger;
  const rawU = clamp01((t - startAt) / a.d);
  let p = ease(a.e ?? 'expo', rawU);
  if (a.anticipate && rawU > 0 && rawU < 0.22) {
    const anti = Math.sin((rawU / 0.22) * Math.PI) * a.anticipate;
    p = -anti;
  } else if (a.overshoot && rawU > 0.45 && rawU < 1) {
    p += Math.sin(((rawU - 0.45) / 0.55) * Math.PI) * a.overshoot * (1 - rawU);
  }
  const f = a.from;
  let o = clamp01((f.o ?? 1) + (1 - (f.o ?? 1)) * Math.max(0, p));
  let x = (f.x ?? 0) * fontSize * (1 - p);
  let y = (f.y ?? 0) * fontSize * (1 - p);
  let sc = Math.max(0.05, (f.s ?? 1) + (1 - (f.s ?? 1)) * p);
  let r = (f.r ?? 0) * (1 - p);
  if (a.out && t >= a.out.at) {
    const q = ease(a.out.e ?? 'in', clamp01((t - a.out.at - i * a.out.stagger) / a.out.d));
    const g = a.out.to;
    o *= 1 + ((g.o ?? 1) - 1) * q;
    x += (g.x ?? 0) * fontSize * q;
    y += (g.y ?? 0) * fontSize * q;
    sc *= 1 + ((g.s ?? 1) - 1) * q;
    r += (g.r ?? 0) * q;
  }
  return { o, x, y, s: sc, r };
}

/** Shape of a morphing path layer at layer time t. */
export function morphAt(morph: NonNullable<VectorLayer['morph']>, t: number): MorphShape {
  if (t <= morph[0]!.t || morph.length === 1) return morph[0]!.shape;
  for (let i = 1; i < morph.length; i++) {
    const a = morph[i - 1]!, b = morph[i]!;
    if (t < b.t) return lerpShape(a.shape, b.shape, ease(b.e ?? 'io', (t - a.t) / Math.max(1e-6, b.t - a.t)));
  }
  return morph[morph.length - 1]!.shape;
}

let segmenters: Record<string, Intl.Segmenter> | undefined;
function textUnits(line: string, by: TextAnimSpec['by']): { text: string; index: number }[] {
  if (by === 'line') return [{ text: line, index: 0 }];
  // Spoken units are the transcript's words: whitespace-delimited, punctuation attached ("today." is one word with
  // one spoken time), so the n-th unit always matches the n-th spoken word.
  if (by === 'spoken') return [...line.matchAll(/\S+/g)].map((m) => ({ text: m[0], index: m.index! }));
  const g = by === 'char' ? 'char' : 'word';
  segmenters ??= { char: new Intl.Segmenter(undefined, { granularity: 'grapheme' }), word: new Intl.Segmenter(undefined, { granularity: 'word' }) };
  return [...segmenters[g]!.segment(line)].map((x) => ({ text: x.segment, index: x.index }));
}

const sample = (keys: Key[], t: number) => ({
  x: sampleKeys(keys, 'x', t),
  y: sampleKeys(keys, 'y', t),
  s: sampleKeys(keys, 's', t),
  r: sampleKeys(keys, 'r', t),
  o: sampleKeys(keys, 'o', t),
});

function makeGradient(c: Ctx, grad: CanvasGradientSpec, bw: number, bh: number) {
  if (grad.type === 'radial') {
    const g = c.createRadialGradient(0, 0, 0, 0, 0, Math.max(bw, bh) / 2);
    for (const st of grad.stops) g.addColorStop(st.offset, st.color);
    return g;
  }
  const rad = (grad.angle * Math.PI) / 180;
  const dx = Math.cos(rad) * (bw / 2);
  const dy = Math.sin(rad) * (bh / 2);
  const g = c.createLinearGradient(-dx, -dy, dx, dy);
  for (const st of grad.stops) g.addColorStop(st.offset, st.color);
  return g;
}

function traceShape(c: Ctx, kind: 'rect' | 'rrect' | 'ellipse', bw: number, bh: number, radius = 0): void {
  c.beginPath();
  if (kind === 'ellipse') {
    c.ellipse(0, 0, bw / 2, bh / 2, 0, 0, Math.PI * 2);
  } else if (kind === 'rrect' && radius > 0) {
    c.roundRect(-bw / 2, -bh / 2, bw, bh, Math.min(radius, bw / 2, bh / 2));
  } else {
    c.rect(-bw / 2, -bh / 2, bw, bh);
  }
}

/** Grouped integers (18,187) for chart values; deterministic, locale-independent. */
const fmtNum = (v: number) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function paintChart(c: Ctx, spec: CanvasChartSpec, bw: number, bh: number, progress: number): void {
  if (spec.fontName) ensureCanvasFont(spec.fontName, spec.fontFile);
  const family = spec.fontName ? `"${spec.fontName}"` : 'sans-serif';
  const items = spec.data;
  const maxVal = spec.max ?? Math.max(1, ...items.map((d) => d.value));
  const p = Math.min(1, Math.max(0, progress));
  const padX = Math.min(24, bw * 0.06);
  const padY = Math.min(28, bh * 0.12);
  const iw = Math.max(10, bw - padX * 2);
  const ih = Math.max(10, bh - padY * 2);

  if (spec.chartType === 'ring') {
    const d = items[0]!;
    const frac = Math.min(1, (d.value / maxVal) * p);
    const radius = Math.max(8, Math.min(iw, ih) / 2 - 14);
    const lineW = Math.max(8, Math.min(26, radius * 0.22));
    c.lineCap = 'round';
    c.lineWidth = lineW;
    c.strokeStyle = spec.trackColor;
    c.beginPath();
    c.arc(0, 0, radius, 0, Math.PI * 2);
    c.stroke();

    c.strokeStyle = d.color ?? spec.accent;
    c.beginPath();
    c.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    c.stroke();

    const textCol = spec.textColor ?? '#FFFFFF';
    const mutedCol = spec.mutedColor ?? '#CBD5E1';
    c.fillStyle = textCol;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const valSize = Math.max(16, Math.round(radius * 0.44));
    c.font = `700 ${valSize}px ${family}`;
    c.fillText(`${fmtNum(Math.round(d.value * p))}${spec.unit}`, 0, -valSize * 0.14);
    c.font = `500 ${Math.max(12, Math.round(valSize * 0.42))}px ${family}`;
    c.fillStyle = mutedCol;
    c.fillText(d.label, 0, valSize * 0.55);
    return;
  }

  if (spec.chartType === 'hbar') {
    const textCol = spec.textColor ?? '#FFFFFF';
    const mutedCol = spec.mutedColor ?? '#E2E8F0';
    const rowH = ih / items.length;
    const barH = Math.max(8, Math.min(28, rowH * 0.48));
    // Labels scale with the chart box (the old 24 px cap was illegible at 1080×1920).
    const labelSize = Math.max(12, Math.min(Math.round(bh * 0.07), Math.round(rowH * 0.34)));
    c.font = `600 ${labelSize}px ${family}`;
    for (let i = 0; i < items.length; i++) {
      const d = items[i]!;
      const y = -ih / 2 + i * rowH + rowH * 0.52;
      const frac = Math.min(1, (d.value / maxVal) * p);
      c.fillStyle = mutedCol;
      c.textAlign = 'left';
      c.textBaseline = 'bottom';
      c.fillText(d.label, -bw / 2 + padX, y - barH * 0.2);

      c.fillStyle = textCol;
      c.textAlign = 'right';
      c.fillText(`${fmtNum(Math.round(d.value * p))}${spec.unit}`, bw / 2 - padX, y - barH * 0.2);

      c.fillStyle = spec.trackColor;
      c.beginPath();
      c.roundRect(-bw / 2 + padX, y, iw, barH, barH / 2);
      c.fill();

      if (frac > 0) {
        c.fillStyle = d.color ?? spec.accent;
        c.beginPath();
        c.roundRect(-bw / 2 + padX, y, Math.max(barH, iw * frac), barH, barH / 2);
        c.fill();
      }
    }
    return;
  }

  if (spec.chartType === 'line') {
    const pts: [number, number][] = items.map((d, i) => {
      const fx = items.length === 1 ? 0.5 : i / (items.length - 1);
      const fy = 1 - Math.min(1, d.value / maxVal);
      return [-iw / 2 + fx * iw, -ih / 2 + fy * ih];
    });
    c.strokeStyle = spec.trackColor;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-iw / 2, ih / 2);
    c.lineTo(iw / 2, ih / 2);
    c.stroke();

    const maxIdx = (pts.length - 1) * p;
    c.strokeStyle = spec.accent;
    c.lineWidth = Math.max(3, Math.min(8, bw * 0.012));
    c.lineJoin = 'round';
    c.lineCap = 'round';
    c.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) c.moveTo(pts[0]![0], pts[0]![1]);
      else if (i <= maxIdx) c.lineTo(pts[i]![0], pts[i]![1]);
      else if (i - 1 < maxIdx) {
        const t = maxIdx - (i - 1);
        const [x0, y0] = pts[i - 1]!;
        const [x1, y1] = pts[i]!;
        c.lineTo(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      }
    }
    c.stroke();
    return;
  }

  // Default: vertical 'bar' chart
  const textCol = spec.textColor ?? '#FFFFFF';
  const mutedCol = spec.mutedColor ?? '#E2E8F0';
  const slot = iw / items.length;
  const barW = Math.max(10, slot * 0.58);
  const labelSize = Math.max(11, Math.min(Math.round(bh * 0.06), Math.round(slot * 0.22)));
  c.font = `600 ${labelSize}px ${family}`;
  for (let i = 0; i < items.length; i++) {
    const d = items[i]!;
    const cx = -iw / 2 + slot * (i + 0.5);
    const barH = Math.max(4, (d.value / maxVal) * (ih * 0.78) * p);
    const bottom = ih / 2 - labelSize * 1.4;
    c.fillStyle = d.color ?? spec.accent;
    c.beginPath();
    c.roundRect(cx - barW / 2, bottom - barH, barW, barH, Math.min(10, barW / 3));
    c.fill();

    c.fillStyle = mutedCol;
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.fillText(d.label, cx, bottom + 8);
    c.fillStyle = textCol;
    c.textBaseline = 'bottom';
    c.fillText(`${fmtNum(Math.round(d.value * p))}${spec.unit}`, cx, bottom - barH - 6);
  }
}

/** Relative luminance of a #RRGGBB colour (0 dark … 1 light). */
function hexLum(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return 0;
  const [r, g, b] = [m[1]!, m[2]!, m[3]!].map((x) => parseInt(x, 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function traceRound(c: { beginPath(): void; moveTo(x: number, y: number): void; arcTo(x1: number, y1: number, x2: number, y2: number, r: number): void; closePath(): void }, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  c.beginPath(); c.moveTo(x + rr, y); c.arcTo(x + w, y, x + w, y + h, rr); c.arcTo(x + w, y + h, x, y + h, rr); c.arcTo(x, y + h, x, y, rr); c.arcTo(x, y, x + w, y, rr); c.closePath();
}

export function drawVectorFrame(
  ctx: Ctx,
  run: VectorRun,
  f: number,
  scale: number,
  shapes: (Path2D | undefined)[],
  images: Map<string, SkiaImage> = new Map(),
): string {
  const { Path2D } = canvasModule();
  const clear = (c: Ctx) => {
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
  };
  clear(ctx);
  const cam = sample(run.camera, (run.sceneFrame + f) / run.fps);
  const state: number[] = [cam.x, cam.y, cam.s, cam.r];
  run.layers.forEach((layer, i) => {
    if (f < layer.from || f >= layer.to) return;
    const t = (f - layer.from) / run.fps;
    const a = sample(layer.keys, t);
    const [from, to] = drawRange(layer.draw, t);
    state.push(i, a.x, a.y, a.s, a.r, a.o, from, to);
    if (a.o <= 0) return;

    const translucent = a.o < 1;
    const c = translucent ? scratchFor(ctx) : ctx;
    if (translucent) clear(c);

    c.save();
    c.setTransform(scale, 0, 0, scale, 0, 0);
    // 2.5D: a layer at depth d follows the camera's pan and zoom with factor 1/(1+d) (parallax).
    const k = 1 / (1 + (layer.depth ?? 0));
    c.translate(run.w / 2 + cam.x * run.w * k, run.h / 2 + cam.y * run.h * k);
    c.rotate((cam.r * Math.PI) / 180);
    const cs = 1 + (cam.s - 1) * k;
    c.scale(cs, cs);
    let orient = 0;
    if (layer.motion) {
      const mp = layer.motion;
      const pr = progressAt(mp.keys, t);
      const { pt, tan } = pointAt(mp.poly, pr);
      c.translate((pt[0] / mp.view[0] - 0.5) * run.w, (pt[1] / mp.view[1] - 0.5) * run.h);
      if (mp.orient) orient = (Math.atan2(tan[1] * run.h / mp.view[1], tan[0] * run.w / mp.view[0]) * 180) / Math.PI;
      state.push(pr);
    }
    c.translate(a.x * run.w, a.y * run.h);
    c.rotate(((a.r + orient) * Math.PI) / 180);
    c.scale(a.s, a.s);

    const [bw, bh] = layer.box;
    if (layer.reveal) {
      const rv = layer.reveal;
      const p = ease(rv.e ?? 'expo', clamp01((t - rv.at) / rv.d));
      state.push(p);
      if (p <= 0) { c.restore(); return; }
      if (p < 1) {
        c.beginPath();
        if (rv.from === 'center') c.ellipse(0, 0, (bw / 2) * Math.SQRT2 * p, (bh / 2) * Math.SQRT2 * p, 0, 0, Math.PI * 2);
        else if (rv.from === 'left') c.rect(-bw / 2 - 2, -bh / 2 - 2, bw * p + 2, bh + 4);
        else if (rv.from === 'right') c.rect(bw / 2 - bw * p, -bh / 2 - 2, bw * p + 2, bh + 4);
        else if (rv.from === 'top') c.rect(-bw / 2 - 2, -bh / 2 - 2, bw + 4, bh * p + 2);
        else c.rect(-bw / 2 - 2, bh / 2 - bh * p, bw + 4, bh * p + 2);
        c.clip();
      }
    }
    if (run.focus && layer.depth !== undefined) {
      const blur = Math.abs(layer.depth - run.focus.depth) * run.focus.blur * scale;
      if (blur > 0.25) c.filter = `blur(${blur.toFixed(2)}px)`;
    }
    if (layer.clip) {
      traceShape(c, layer.clip.kind, bw, bh, layer.clip.radius);
      c.clip();
    }
    if (layer.shadow) {
      c.shadowColor = layer.shadow.color;
      c.shadowBlur = layer.shadow.blur * scale;
      c.shadowOffsetX = layer.shadow.x * scale;
      c.shadowOffsetY = layer.shadow.y * scale;
    }
    if (layer.blend && layer.blend !== 'source-over') {
      c.globalCompositeOperation = layer.blend as typeof c.globalCompositeOperation;
    }

    const kind = layer.kind ?? 'path';
    if (kind === 'path') {
      const view = layer.view ?? [100, 100];
      const k = Math.min(bw / view[0], bh / view[1]);
      c.scale(k, k);
      c.translate(-view[0] / 2, -view[1] / 2);
      const shape = layer.morph ? new Path2D(shapeToPath(morphAt(layer.morph, t))) : shapes[i];
      if (layer.morph) state.push(t);
      if (shape) {
        if (layer.fill) {
          c.fillStyle = layer.fill;
          c.fill(shape);
        }
        if (layer.stroke > 0 && to > from) {
          c.lineWidth = layer.stroke / k;
          c.lineCap = layer.cap;
          c.lineJoin = 'round';
          c.strokeStyle = layer.color;
          c.shadowColor = layer.color;
          c.shadowBlur = layer.glow * scale;
          c.stroke(from <= 0 && to >= 1 ? shape : new Path2D(shape).trim(from, to));
          c.shadowBlur = 0;
        }
      }
    } else if (kind === 'rect' || kind === 'rrect' || kind === 'ellipse' || kind === 'polygon') {
      if (kind === 'polygon' && layer.points?.length) {
        c.beginPath();
        layer.points.forEach(([px, py], idx) => {
          const x = (px - 0.5) * bw;
          const y = (py - 0.5) * bh;
          if (idx === 0) c.moveTo(x, y);
          else c.lineTo(x, y);
        });
        c.closePath();
      } else {
        traceShape(c, kind === 'polygon' ? 'rect' : kind, bw, bh, layer.radius ?? 0);
      }
      if (layer.gradient) {
        c.fillStyle = makeGradient(c, layer.gradient, bw, bh);
        c.fill();
      } else if (layer.fill || !layer.stroke) {
        c.fillStyle = layer.fill ?? layer.color;
        c.fill();
      }
      // Subtle top-edge specular sheen on translucent glass surfaces for material depth (#130).
      if (kind === 'rrect' && !layer.stroke && layer.fill && /^#[0-9a-fA-F]{8}$/.test(layer.fill) && layer.fill.slice(7).toLowerCase() !== 'ff') {
        c.save();
        c.lineWidth = Math.max(1, 1.5 * scale);
        c.strokeStyle = 'rgba(255,255,255,0.16)';
        c.stroke();
        c.restore();
      }
      if (layer.stroke > 0) {
        c.shadowBlur = 0;
        c.lineWidth = layer.stroke;
        c.strokeStyle = layer.color;
        c.stroke();
      }
    } else if (kind === 'text' && layer.textSpec) {
      const ts = layer.textSpec;
      ensureCanvasFont(ts.fontName, ts.fontFile);
      if (ts.accentFont) ensureCanvasFont(ts.accentFont.name, ts.accentFont.file);
      if (ts.bg) {
        c.fillStyle = ts.bg;
        traceShape(c, 'rrect', bw, bh, ts.radius);
        c.fill();
        c.shadowBlur = 0;
      }
      const rawSource = ts.spans?.length ? ts.spans.map((sp) => sp.text).join('') : ts.text;
      const parsed = ts.spans?.length ? { plain: rawSource, accentRanges: [] as [number, number][] } : parseAccentMarkup(rawSource);
      const display = ts.upper ? parsed.plain.toLocaleUpperCase() : parsed.plain;
      const accentMask = new Array<string | undefined>(display.length).fill(undefined);
      if (ts.spans?.length) {
        let off = 0;
        for (const sp of ts.spans) {
          const len = sp.text.length;
          if (sp.color) for (let k = 0; k < len; k++) accentMask[off + k] = sp.color;
          off += len;
        }
      } else if (parsed.accentRanges.length) {
        const ac = ts.accentColor ?? layer.color;
        for (const [a0, a1] of parsed.accentRanges) for (let k = a0; k < a1; k++) accentMask[k] = ac;
      }
      c.font = `${ts.italic ? 'italic ' : ''}${ts.bold ? '700 ' : ''}${ts.fontSize}px "${ts.fontName}"`;
      if (ts.tracking && 'letterSpacing' in c) (c as unknown as { letterSpacing: string }).letterSpacing = `${ts.tracking}em`;
      // accentFont: *accent* words are set (and measured, so wrapping stays right) in a second face.
      const baseFont = c.font;
      const accentFontCss = ts.accentFont ? `${ts.fontSize}px "${ts.accentFont.name}"` : undefined;
      const emphMask = new Array<boolean>(display.length).fill(false);
      if (accentFontCss && !ts.spans?.length) for (const [a0, a1] of parsed.accentRanges) for (let k = a0; k < a1; k++) emphMask[k] = true;
      const mixed = emphMask.some(Boolean);
      // Width of line[a..b), each run in its own face when the line mixes faces.
      const lineWidth = (line: string, lineBase: number, a: number, b: number): number => {
        if (!mixed) return c.measureText(line.slice(a, b)).width;
        let sum = 0;
        for (let s = a; s < b;) {
          const e0 = emphMask[lineBase + s] ?? false;
          let e = s + 1;
          while (e < b && (emphMask[lineBase + e] ?? false) === e0) e++;
          c.font = e0 ? accentFontCss! : baseFont;
          sum += c.measureText(line.slice(s, e)).width;
          s = e;
        }
        c.font = baseFont;
        return sum;
      };
      const emphTokens = new Set(mixed ? parsed.accentRanges.flatMap(([a0, a1]) => display.slice(a0, a1).split(/\s+/).filter(Boolean)) : []);
      const wrapCtx: Pick<Ctx, 'measureText'> = mixed
        ? { measureText: (s: string) => {
            let sum = 0;
            for (const part of s.split(/(\s+)/)) {
              c.font = emphTokens.has(part) ? accentFontCss! : baseFont;
              sum += c.measureText(part).width;
            }
            c.font = baseFont;
            return { width: sum } as ReturnType<Ctx["measureText"]>;
          } }
        : c;
      const availW = Math.max(8, bw - (ts.bg ? ts.pad * 2 : 0));
      const lines = ts.wrap ? wrapMeasuredText(wrapCtx, display, availW, ts.maxLines, ts.ellipsis) : display.split('\n');
      const lineStep = ts.fontSize * ts.lineHeight;
      const totalH = lines.length * lineStep;
      c.textAlign = ts.align;
      c.textBaseline = 'middle';
      const baseFill = layer.gradient ? makeGradient(c, layer.gradient, bw, bh) : layer.color;
      c.fillStyle = baseFill;
      const tx = ts.align === 'left' ? -bw / 2 + (ts.bg ? ts.pad : 0) : ts.align === 'right' ? bw / 2 - (ts.bg ? ts.pad : 0) : 0;
      const startY = ts.valign === 'top'
        ? -bh / 2 + (ts.bg ? ts.pad : 0) + lineStep / 2
        : ts.valign === 'bottom'
          ? bh / 2 - (ts.bg ? ts.pad : 0) - totalH + lineStep / 2
          : -totalH / 2 + lineStep / 2;
      const lineOffsets: number[] = [];
      let cursor = 0;
      for (const ln of lines) {
        const idx = ln ? display.indexOf(ln, cursor) : cursor;
        const atIdx = idx >= 0 ? idx : cursor;
        lineOffsets.push(atIdx);
        cursor = atIdx + ln.length;
      }
      const paintText = (txt: string, px: number, py: number, fillCol?: string) => {
        if (ts.strokeWidth && ts.strokeWidth > 0 && ts.strokeColor) {
          c.lineWidth = ts.strokeWidth;
          c.lineJoin = 'round';
          c.strokeStyle = ts.strokeColor;
          c.strokeText(txt, px, py);
        }
        c.fillStyle = fillCol ?? baseFill;
        c.fillText(txt, px, py);
      };
      if (layer.textAnim) {
        // Each unit is placed at its offset inside the measured line, so kerning and alignment
        // match the static text exactly; only the per-unit pose animates.
        const A = layer.textAnim;
        c.textAlign = 'left';
        let ui = 0;
        // Phase 14: the frame state records each unit's pose (not the time), so frames after the text has settled
        // are recognised as identical and their PNG is reused instead of re-encoded (same pixels, less work).
        state.push(-1);
        lines.forEach((line, li) => {
          const lineBase = lineOffsets[li] ?? 0;
          const lw = lineWidth(line, lineBase, 0, line.length);
          const x0 = ts.align === 'left' ? tx : ts.align === 'right' ? tx - lw : tx - lw / 2;
          const y = startY + li * lineStep;
          for (const u of textUnits(line, A.by)) {
            if (!u.text.trim()) continue;
            const k = ui;
            const pose = unitPose(A, ui++, t, ts.fontSize);
            // Active-word highlight: the unit being spoken right now (between its start and end time).
            const H = A.highlight, ws = A.wordTimes?.[k], we = A.wordEnds?.[k];
            const active = !!H && ws !== undefined && we !== undefined && t >= ws && t < Math.max(we, ws + 0.08);
            state.push(pose.o, pose.x, pose.y, pose.s, pose.r, active ? 1 : 0);
            if (pose.o <= 0.001) continue;
            const uw = lineWidth(line, lineBase, u.index, u.index + u.text.length);
            const prev = line[u.index - 1];
            const ux = x0 + (mixed ? lineWidth(line, lineBase, 0, u.index) : u.index === 0 || prev === undefined || /\s/.test(prev)
              ? c.measureText(line.slice(0, u.index)).width
              : c.measureText(line.slice(0, u.index + u.text.length)).width - uw);
            const unitCol = active && H?.color ? H.color : accentMask[lineBase + u.index];
            // The active word of a plain colour highlight takes the accent face too; it is centred on its slot so neighbours do not move.
            const unitAccent = !!accentFontCss && (emphMask[lineBase + u.index] || (active && !!H?.color && !H.box && !H.scale));
            let dw = uw;
            if (unitAccent !== emphMask[lineBase + u.index] && accentFontCss) {
              c.font = unitAccent ? accentFontCss : baseFont;
              dw = c.measureText(u.text).width;
              c.font = baseFont;
            }
            c.save();
            if (unitAccent && accentFontCss) c.font = accentFontCss;
            c.globalAlpha *= Math.min(1, pose.o);
            c.translate(ux + uw / 2 + pose.x, y + pose.y);
            if (pose.r) c.rotate((pose.r * Math.PI) / 180);
            // A word set in the other face keeps its slot: if that face is wider, it is scaled down to fit, so it
            // never runs into the space before or after it.
            const fit = dw > uw + 0.5 ? uw / dw : 1;
            const sc = pose.s * (active && H?.scale ? H.scale : 1) * fit;
            if (sc !== 1) c.scale(sc, sc);
            if (active && H?.box) {
              const padX = ts.fontSize * 0.16, padY = ts.fontSize * 0.08, bh2 = ts.fontSize * 1.05 + padY * 2;
              c.fillStyle = H.box;
              traceRound(c, -uw / 2 - padX, -bh2 / 2, uw + padX * 2, bh2, bh2 * 0.28);
              c.fill();
            }
            // Key words on a box of their meaning's colour. Neighbouring boxes overlap across the space between them,
            // so "two major problems" reads as one box.
            const boxCol = ts.accentBox ? accentMask[lineBase + u.index] : undefined;
            if (boxCol) {
              // No shadow inside a box: a shadowed box shows a seam where it overlaps its neighbour.
              c.shadowColor = 'rgba(0,0,0,0)';
              const padX = ts.fontSize * 0.2, padY = ts.fontSize * 0.1, bh2 = ts.fontSize * 1.05 + padY * 2;
              c.fillStyle = boxCol;
              traceRound(c, -uw / 2 - padX, -bh2 / 2, uw + padX * 2, bh2, bh2 * 0.24);
              c.fill();
              c.fillStyle = hexLum(boxCol) > 0.55 ? '#0B0B0B' : '#FFFFFF';
              c.fillText(u.text, -dw / 2, 0);
              c.restore();
              continue;
            }
            if (A.by === 'line' && !(active && H?.color) && accentMask.some(Boolean)) {
              // A whole-line unit still honours *accent* markup: paint it as runs of one colour (the unit's first character alone must not decide the line's colour).
              let sx = -uw / 2, a = 0;
              while (a < u.text.length) {
                const col = accentMask[lineBase + u.index + a], em = emphMask[lineBase + u.index + a];
                let b = a + 1;
                while (b < u.text.length && accentMask[lineBase + u.index + b] === col && emphMask[lineBase + u.index + b] === em) b++;
                const run = u.text.slice(a, b);
                if (mixed) c.font = em ? accentFontCss! : baseFont;
                paintText(run, sx, 0, col);
                sx += c.measureText(run).width;
                a = b;
              }
            } else paintText(u.text, -dw / 2, 0, unitCol);
            c.restore();
          }
        });
      } else if (accentMask.some(Boolean)) {
        c.textAlign = 'left';
        lines.forEach((line, li) => {
          const lineBase = lineOffsets[li] ?? 0;
          const lw = lineWidth(line, lineBase, 0, line.length);
          const x0 = ts.align === 'left' ? tx : ts.align === 'right' ? tx - lw : tx - lw / 2;
          const y = startY + li * lineStep;
          let segStart = 0;
          while (segStart < line.length) {
            const col = accentMask[lineBase + segStart], em = emphMask[lineBase + segStart];
            let segEnd = segStart + 1;
            while (segEnd < line.length && accentMask[lineBase + segEnd] === col && emphMask[lineBase + segEnd] === em) segEnd++;
            const chunk = line.slice(segStart, segEnd);
            const sx = x0 + lineWidth(line, lineBase, 0, segStart);
            if (mixed) c.font = em ? accentFontCss! : baseFont;
            paintText(chunk, sx, y, col);
            segStart = segEnd;
          }
          if (mixed) c.font = baseFont;
        });
      } else if (ts.strokeWidth && ts.strokeWidth > 0 && ts.strokeColor) {
        lines.forEach((line, li) => paintText(line, tx, startY + li * lineStep));
      } else {
        lines.forEach((line, li) => c.fillText(line, tx, startY + li * lineStep));
      }
    } else if (kind === 'image' && layer.imagePath) {
      const img = images.get(layer.imagePath);
      if (img) {
        if ((layer.radius ?? 0) > 0 && !layer.clip) {
          traceShape(c, 'rrect', bw, bh, layer.radius);
          c.clip();
        }
        const fit = layer.imageFit ?? 'contain';
        if (layer.imageCrop) {
          let ic = layer.imageCrop;
          if (layer.imagePan) {
            const p = layer.imagePan, k = progressAt([{ t: p.at, p: 0 }, { t: p.at + p.d, p: 1, e: p.e }], t);
            state.push(k); // the frame changes while the page scrolls
            ic = { ...ic, x: ic.x + ((p.x ?? ic.x) - ic.x) * k, y: ic.y + ((p.y ?? ic.y) - ic.y) * k };
          }
          const sw = Math.max(1, Math.min(img.width, ic.w * img.width));
          const sh = Math.max(1, Math.min(img.height, ic.h * img.height));
          const sx = Math.max(0, Math.min(img.width - sw, (ic.x - ic.w / 2) * img.width));
          const sy = Math.max(0, Math.min(img.height - sh, (ic.y - ic.h / 2) * img.height));
          const k = fit === 'cover' ? Math.max(bw / sw, bh / sh) : Math.min(bw / sw, bh / sh);
          const dw = sw * k, dh = sh * k;
          c.drawImage(img, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
        } else {
          const k = fit === 'cover' ? Math.max(bw / img.width, bh / img.height) : Math.min(bw / img.width, bh / img.height);
          const dw = img.width * k;
          const dh = img.height * k;
          c.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        }
      }
    } else if (kind === 'chart' && layer.chartSpec) {
      paintChart(c, layer.chartSpec, bw, bh, to);
    }

    c.restore();

    if (translucent) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = a.o;
      ctx.drawImage(c.canvas, 0, 0);
      ctx.globalAlpha = 1;
    }
  });
  return state.join(',');
}

const scratches = new WeakMap<object, Ctx>();
function scratchFor(ctx: Ctx): Ctx {
  let scratch = scratches.get(ctx.canvas);
  if (!scratch) {
    scratch = canvasModule().createCanvas(ctx.canvas.width, ctx.canvas.height).getContext('2d');
    scratches.set(ctx.canvas, scratch);
  }
  return scratch;
}

export const frameFile = (f: number) => `${String(f).padStart(5, '0')}.png`;

export function rasterIdentity(run: VectorRun): unknown {
  const { id: _id, at: _at, z: _z, layers, ...pixels } = run;
  return { ...pixels, layers: layers.map(({ id: _layer, ...layer }) => layer) };
}

export async function rasterizeVectorRun(run: VectorRun, W: number, H: number, dir: string, signal?: AbortSignal): Promise<{ encoded: number }> {
  const { createCanvas, Path2D, loadImage } = canvasModule();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const shapes = run.layers.map((layer) => (layer.d ? new Path2D(layer.d) : undefined));
  const images = new Map<string, SkiaImage>();
  for (const layer of run.layers) {
    if (layer.imagePath && !images.has(layer.imagePath)) {
      images.set(layer.imagePath, await loadImage(layer.imagePath));
    }
  }
  await fsp.mkdir(dir, { recursive: true });
  let last = '', png: Buffer | undefined, encoded = 0;
  // Motion blur: average `samples` sub-frames spread over the shutter interval (additive, 1/N each).
  const mb = run.mblur;
  const sub = mb ? createCanvas(W, H).getContext('2d') : undefined;
  const drawFrame = (f: number): string => {
    if (!mb || !sub) return drawVectorFrame(ctx, run, f, W / run.w, shapes, images);
    const states: string[] = [];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < mb.samples; i++) {
      const df = mb.shutter * ((i + 0.5) / mb.samples - 0.5);
      states.push(drawVectorFrame(sub, run, Math.min(run.frames - 1e-3, Math.max(0, f + df)), W / run.w, shapes, images));
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 / mb.samples;
      ctx.drawImage(sub.canvas, 0, 0);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    // A static frame (all sub-frames identical) is drawn sharp, without accumulation error.
    if (states.every((x) => x === states[0])) return drawVectorFrame(ctx, run, f, W / run.w, shapes, images);
    return states.join('|');
  };
  for (let f = 0; f < run.frames; f++) {
    if (signal?.aborted) throw new FrameError('E_CANCELLED', 'render cancelled');
    const state = drawFrame(f);
    if (state !== last || !png) {
      png = canvas.encodeSync('png');
      encoded++;
      last = state;
    }
    await fsp.writeFile(path.join(dir, frameFile(f)), png);
  }
  return { encoded };
}

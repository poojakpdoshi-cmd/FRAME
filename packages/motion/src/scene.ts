import { applyChoreography } from './choreography.ts';
import { createRequire } from 'node:module';
import {
  duration, ease, formatIssues, KEY_PROPS, layout, resolveAnchor, sampleKeys, FrameError, validateKeys, visualSceneSchema,
  type BRoll, type Effect, type Key, type Timeline, type TlWord, type VisualScene,
} from '../../core/src/index.ts';
import { AssDoc, escapeText, tagColor } from './ass.ts';
import { captionLayout, makeWidthMeasurer, paginate, sceneCaptionAvoidZones, type CaptionLayoutOptions } from './captions.ts';
import { resolveFont, type ResolvedFont } from './fonts.ts';
import { iconSvgPath, poly, rect, signedArea } from './icons.ts';
import { parseAccentMarkup, pathBounds, wrapMeasuredText, progressAt, type DrawKey, type VectorLayer, type VectorRun } from './vector.ts';
import { motionPolyline, pointAt, prepareMorph } from './paths.ts';

export interface SceneGraphic { id: string; at: number; d: number; ass: string; fx: Effect[]; z: number; camera?: Effect[]; behind?: boolean }
export interface CompiledScenes { layers: SceneGraphic[]; media: BRoll[]; fonts: ResolvedFont[]; vectors: VectorRun[]; clipFx?: { clip: string; fx: Effect }[] }
export type SceneAssets = ReadonlyMap<string, { kind: string; dur: number; path?: string }>;
export interface SceneDiagnostic {
  code: 'invalid' | 'clipping' | 'safe-area' | 'collision' | 'caption' | 'discontinuity';
  severity: 'error';
  scene: string;
  layers: string[];
  t: number | null;
  msg: string;
}
type Report = (code: SceneDiagnostic['code'], layers: string[], t: number | null, msg: string) => void;
type Point = [number, number];
type Layer = VisualScene['layers'][number];
type Sample = { x: number; y: number; s: number; r: number; o: number };
type Parent = { x: number; y: number; s: number; r: number; opacity: number };
const origin: Parent = { x: 0, y: 0, s: 1, r: 0, opacity: 1 };
const require = createRequire(import.meta.url);
const bad = (message: string): never => { throw new FrameError('E_INPUT', message); };
const chartFont = (weight?: string) => { const f = resolveFont(weight ?? 'bold'); return { fontName: f.name, ...(f.file && { fontFile: f.file }) }; };
const resolveLocalT = (tl: Timeline, words: TlWord[], val: number | string, baseTime: number): number => {
  if (typeof val === 'number') return val;
  const r = resolveAnchor(tl, words, val);
  return Math.max(0, Math.round((r.t - baseTime) * 1000) / 1000);
};
const mergeGroupKeys = (child: Key[], gKeys: Key[]): Key[] => {
  if (!gKeys.length) return child;
  const ts = [...new Set([...child.map((k) => k.t), ...gKeys.map((k) => k.t)])].sort((a, b) => a - b);
  return ts.map((t) => {
    const cx = child.length ? sampleKeys(child, 'x', t) : 0, cy = child.length ? sampleKeys(child, 'y', t) : 0;
    const cs = child.length ? sampleKeys(child, 's', t) : 1, cr = child.length ? sampleKeys(child, 'r', t) : 0, co = child.length ? sampleKeys(child, 'o', t) : 1;
    const gx = sampleKeys(gKeys, 'x', t), gy = sampleKeys(gKeys, 'y', t), gs = sampleKeys(gKeys, 's', t), gr = sampleKeys(gKeys, 'r', t), go = sampleKeys(gKeys, 'o', t);
    const kSrc = child.find((k) => k.t === t) ?? gKeys.find((k) => k.t === t);
    return { t, x: cx + gx, y: cy + gy, s: cs * gs, r: cr + gr, o: co * go, ...(kSrc?.e && { e: kSrc.e }) };
  });
};

function byId<T extends { id: string }>(values: T[], name: string): Map<string, T> {
  const map = new Map(values.map((value) => [value.id, value]));
  if (map.size !== values.length) bad(`duplicate ${name} ID`);
  return map;
}

function keysFor(input: Key[] | undefined, span: number, name: string, onJump: (t: number, msg: string) => void): Key[] {
  if (!input) return [];
  const keys = validateKeys(input);
  const late = keys.find((k) => k.t >= span);
  if (late) bad(`${name}: key at t=${late.t} is outside the layer's active span (0–${+span.toFixed(3)} s, relative to the layer start). Put the last key before ${+span.toFixed(3)}, e.g. ${+Math.max(0, span - 0.034).toFixed(3)} (one frame earlier)`);
  if (keys.some((k, i) => k.t !== input[i]!.t)) bad(`${name}: keys must be in time order`);
  for (const prop of KEY_PROPS) {
    const track = keys.filter((key) => key[prop] !== undefined);
    for (let i = 1; i < track.length; i++) {
      const key = track[i]!;
      if (key.e === 'hold' && key[prop] !== track[i - 1]![prop]) onJump(key.t, `${name}: ${prop} jumps at a hold key`);
    }
  }
  return keys;
}

function drawKeysFor(draw: DrawKey[], span: number, name: string, onJump: (t: number, msg: string) => void): void {
  draw.forEach((key, i) => {
    if (key.from === undefined && key.to === undefined) bad(`${name}: draw key at t=${key.t} sets neither from nor to`);
    if (key.t >= span) bad(`${name}: draw key at t=${key.t} is outside the layer's active span (0–${+span.toFixed(3)} s, relative to the layer start); use at most ${+Math.max(0, span - 0.034).toFixed(3)}`);
    if (i > 0 && key.t - draw[i - 1]!.t < 1e-3) bad(`${name}: draw keys must be in time order, at least 1 ms apart`);
  });
  for (const prop of ['from', 'to'] as const) {
    const track = draw.filter((key) => key[prop] !== undefined);
    for (let i = 1; i < track.length; i++) {
      if (track[i]!.e === 'hold' && track[i]![prop] !== track[i - 1]![prop]) onJump(track[i]!.t, `${name}: draw ${prop} jumps at a hold key`);
    }
  }
}

export function sceneRange(tl: Timeline, words: TlWord[], spec: VisualScene, onStart?: (time: number) => void): [number, number] {
  const { fps } = tl.settings;
  const start = resolveAnchor(tl, words, spec.at).t + spec.offset;
  onStart?.(start);
  const first = Math.round(start * fps), frames = Math.round(spec.duration * fps);
  if (start < 0 || frames < 1 || first + frames > Math.round(duration(tl) * fps)) bad('scene is outside the timeline');
  return [first / fps, (first + frames) / fps];
}

/** Keep the first occurrence of each finding and cap the amount of returned data. */
export function diagnoseScenes(tl: Timeline, words: TlWord[], assets: SceneAssets) {
  const issues: SceneDiagnostic[] = [];
  const seen = new Set<string>();
  let truncated = false;
  compileScenes(tl, words, assets, (issue) => {
    const key = JSON.stringify([issue.scene, issue.code, issue.layers, issue.code === 'invalid' ? issue.msg : '']);
    if (seen.has(key)) return;
    if (issues.length === 64) { truncated = true; return; }
    seen.add(key);
    issues.push(issue);
  });
  issues.sort((a, b) => (a.t ?? -1) - (b.t ?? -1));
  return { ok: issues.length === 0, issues, truncated: Boolean(truncated) };
}

function transform(keys: Key[], t: number): Sample {
  return { x: sampleKeys(keys, 'x', t), y: sampleKeys(keys, 'y', t), s: sampleKeys(keys, 's', t),
    r: sampleKeys(keys, 'r', t), o: sampleKeys(keys, 'o', t) };
}

function transformPoint([x, y]: Point, a: Sample, w: number, h: number): Point {
  const angle = a.r * Math.PI / 180;
  return [(x * Math.cos(angle) - y * Math.sin(angle)) * a.s + a.x * w,
    (x * Math.sin(angle) + y * Math.cos(angle)) * a.s + a.y * h];
}

function corners(w: number, h: number): Point[] {
  return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
}

/** Separating axes for the rectangular footprints, including rotated layers. Touching edges are safe. */
function intersects(a: Point[], b: Point[]): boolean {
  // Most boxes in a layout are disjoint on a screen axis. Skip the rotated-axis pass.
  const extent = (p: Point[], axis: 0 | 1) => {
    const v = p.map((q) => q[axis]);
    return [Math.min(...v), Math.max(...v)] as const;
  };
  for (const axis of [0, 1] as const) {
    const [a0, a1] = extent(a, axis), [b0, b1] = extent(b, axis);
    if (a1 <= b0 + 1e-5 || b1 <= a0 + 1e-5) return false;
  }
  for (const p of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const x = p[i + 1]![1] - p[i]![1], y = p[i]![0] - p[i + 1]![0];
      const project = (q: Point[]) => q.map(([u, v]) => u * x + v * y);
      const l = project(a), r = project(b);
      if (Math.max(...l) <= Math.min(...r) + 1e-5 || Math.max(...r) <= Math.min(...l) + 1e-5) return false;
    }
  }
  return true;
}

function layerKeys(keys: Key[], x: number, y: number, o: number): Key[] {
  const base = Object.fromEntries(Object.entries({ x, y, o }).filter(([p, value]) => value !== (p === 'o' ? 1 : 0)));
  const seeded = Object.fromEntries(Object.entries(base).filter(([p]) => !keys.some((key) => key[p as keyof Key] !== undefined)));
  const result = keys.map((key) => ({ ...key,
    ...(key.x !== undefined && { x: key.x + x }), ...(key.y !== undefined && { y: key.y + y }),
    ...(key.o !== undefined && { o: key.o * o }),
  }));
  if (Object.keys(seeded).length) {
    if (result[0]?.t === 0) Object.assign(result[0], seeded);
    else result.unshift({ t: 0, ...seeded });
  }
  return result;
}

const metricFonts = new Set<string>();
function textFits(
  text: string,
  font: ResolvedFont,
  size: number,
  w: number,
  h: number,
  opts: { wrap?: boolean; lineHeight?: number; pad?: number; hasBg?: boolean; maxLines?: number; bold?: boolean; italic?: boolean; tracking?: number; upper?: boolean } = {},
): { fits: boolean; needW: number; needH: number } {
  let canvas: typeof import('@napi-rs/canvas');
  try {
    canvas = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  } catch {
    throw new FrameError('E_INPUT', 'Visual Scene text validation requires the existing @napi-rs/canvas dependency');
  }
  if (font.file && !metricFonts.has(font.file)) {
    canvas.GlobalFonts.registerFromPath(font.file, font.name);
    metricFonts.add(font.file);
  }
  const ctx = canvas.createCanvas(1, 1).getContext('2d');
  const plain0 = parseAccentMarkup(text).plain;
  const display = opts.upper ? plain0.toLocaleUpperCase() : plain0;
  // Measure with the weight/style the Canvas renderer draws with (bold styles are drawn at 700).
  ctx.font = `${opts.italic ? 'italic ' : ''}${opts.bold ? '700 ' : ''}${size}px "${font.name}"`;
  if (opts.tracking && 'letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${opts.tracking}em`;
  const inset = opts.hasBg ? (opts.pad ?? 16) * 2 : 0;
  const availW = Math.max(8, w - inset);
  const availH = Math.max(8, h - inset);
  if (opts.wrap) {
    const wrapped = wrapMeasuredText(ctx, display, availW, opts.maxLines, false);
    const totalH = wrapped.length * size * (opts.lineHeight ?? 1.22);
    return { fits: totalH <= availH + 1, needW: Math.ceil(w), needH: Math.ceil(totalH + inset) };
  }
  const lines = display.split('\n').map((line) => ctx.measureText(line));
  const textW = Math.max(...lines.map((m) => Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight)));
  const textH = lines.reduce((sum, m) => sum + Math.max(size, m.fontBoundingBoxAscent + m.fontBoundingBoxDescent), 0);
  return { fits: textW <= availW && textH <= availH, needW: Math.ceil(textW + inset), needH: Math.ceil(textH + inset) };
}

/** A clipping message that says what would fit, so the fix is one edit rather than a guess. */
function clipMessage(name: string, fit: { needW: number; needH: number }, layer: { w: number; h: number; bg?: string; pad?: number }, size: number, fw: number, fh: number): string {
  const up = (v: number) => Math.ceil(v * 1000) / 1000;
  const pad = layer.bg ? `, with pad ${layer.pad ?? 16} on every side` : '';
  return `${name}: text clips its box. At ${size} px it needs about w ${up(fit.needW / fw)} × h ${up(fit.needH / fh)} (${fit.needW}×${fit.needH} px${pad}); the box is w ${layer.w} × h ${layer.h}. Enlarge the box, shorten the text, or lower the size${layer.bg ? ' or the pad' : ''}`;
}

/** Compile agent scene specs to existing ASS layer and media overlay inputs. Throws before queueing edits on invalid scenes. */
export function compileScenes(tl: Timeline, words: TlWord[], assets: SceneAssets, onIssue?: (issue: SceneDiagnostic) => void): CompiledScenes {
  const out: CompiledScenes = { layers: [], media: [], fonts: [], vectors: [] };
  if (!tl.scenes?.length) return out;
  const { w, h, fps, ratio } = tl.settings;
  const reservePresenter = tl.meta?.presenter as CaptionLayoutOptions['reservePresenter'];
  const avoidZones = sceneCaptionAvoidZones(tl);
  const cap = captionLayout(tl.captions, w, h, { ...(reservePresenter && { reservePresenter }), ...(avoidZones.length && { avoidZones }) });
  const capFont = resolveFont(tl.captions.font ?? 'heavy').name;
  const pages = tl.captions.style === 'none' ? [] : paginate(words, tl.captions, cap.maxChars, makeWidthMeasurer(capFont, cap.size), cap.maxWidthPx);
  const captionHalf = cap.size * (tl.captions.style === 'kinetic' ? 1.6 : 1.4);
  const bandAtY = (cy: number) => corners(w, captionHalf * 2).map(([x, y]): Point => [x, y + cy - h / 2]);
  const defaultBand = bandAtY(cap.y);
  // Caption ranges may move the caption line for part of the timeline; check overlap against where it actually is.
  const rangeBands = (tl.captions.ranges ?? []).filter((r) => r.to > r.from && r.y !== undefined).map((r) => ({ from: r.from, to: r.to, band: bandAtY(h * r.y!) }));
  const captionBand = (t: number): Point[] => { const tc = t + 0.5 / fps; return rangeBands.find((r) => tc >= r.from && tc < r.to)?.band ?? defaultBand; };
  const zDiv = Math.max(1024, tl.scenes.length * 32 + 32);
  type FrameBox = { scene: string; id: string; x0: number; y0: number; x1: number; y1: number; area: number };
  const frameBoxes = onIssue ? new Map<number, FrameBox[]>() : undefined;
  for (const [sceneIndex, entry] of tl.scenes.entries()) {
    const report: Report = (code, layers, t, msg) => {
      if (!onIssue) bad(msg);
      onIssue!({ code, layers, t: t === null ? null : Math.round(t * 1000) / 1000, msg, severity: 'error', scene: entry.id });
    };
    let sceneStart: number | null = null;
    try {
      const parsed = visualSceneSchema.parse(entry.spec);
      if (!parsed.ok) {
        if (!onIssue) bad(`${entry.id}: ${formatIssues(parsed.issues)}`);
        for (const issue of parsed.issues) {
          const i = /^layers\[(\d+)\]/.exec(issue.path)?.[1];
          const id = i === undefined ? undefined : entry.spec?.layers?.[Number(i)]?.id;
          report('invalid', typeof id === 'string' ? [id] : [], null, `${issue.path}: ${issue.msg}`);
        }
        continue;
      }
      const spec0 = parsed.value;
      if (spec0.ratio && spec0.ratio !== ratio) bad(`${entry.id}: scene aspect ratio does not match timeline`);
      const [start, end] = sceneRange(tl, words, spec0, (time) => { sceneStart = time; });
      // Choreography (#98) compiles to keys before anything reads them; "@anchors" resolve against the scene start.
      const spec = applyChoreography(spec0, (v) => (typeof v === 'number' ? v : Math.round((resolveAnchor(tl, words, v).t - start) * 1000) / 1000), (msg) => bad(`${entry.id}: ${msg}`));
      const first = Math.round(start * fps), frames = Math.round((end - start) * fps);
      const styles = byId(spec.styles ?? [], 'style');
      const groups = byId(spec.groups ?? [], 'group');
      byId(spec.layers, 'layer');
      const parents = new Map<string, Parent>();
      const children = new Map<string, number>();
      function parent(id: string | undefined, stack: string[] = []): Parent {
        if (!id) return origin;
        const saved = parents.get(id);
        if (saved) return saved;
        const g = groups.get(id) ?? bad(`unknown group ${id}`);
        if (stack.includes(id)) bad(`cyclic group ${id}`);
        const p = parent(g.parent, [...stack, id]);
        const value = { x: p.x + g.x, y: p.y + g.y, s: p.s * (g.s ?? 1), r: p.r + (g.r ?? 0), opacity: p.opacity * g.opacity };
        parents.set(id, value);
        return value;
      }
      for (const id of groups.keys()) parent(id);
      const camera = keysFor(spec.camera, frames / fps, `${entry.id} camera`,
        (t, msg) => report('discontinuity', [], start + t, msg));
      const safe = spec.safe ?? { left: 0, right: 0, top: 0, bottom: 0 };
      const safeBox = { l: (safe.left - .5) * w, r: (.5 - safe.right) * w,
        t: (safe.top - .5) * h, b: (.5 - safe.bottom) * h };
      if (safeBox.l >= safeBox.r || safeBox.t >= safeBox.b) bad(`${entry.id}: empty safe area`);
      const firstCaption = pages.find((page) => page.s < end && page.e > start);
      if (firstCaption &&
          (cap.y - captionHalf < safe.top * h || cap.y + captionHalf > (1 - safe.bottom) * h)) {
        report('caption', [], Math.max(start, firstCaption.s), `${entry.id}: captions outside vertical safe area`);
      }
      const groupTotals = new Map<string, number>();
      for (const l of spec.layers) if (l.group) groupTotals.set(l.group, (groupTotals.get(l.group) ?? 0) + 1);
      const groupKeysOf = (id: string | undefined, span: number, stack: string[] = []): Key[] => {
        if (!id) return [];
        const g = groups.get(id)!;
        const pKeys = groupKeysOf(g.parent, span, [...stack, id]);
        const own = g.keys?.length ? keysFor(g.keys.map((k) => ({ ...k, t: resolveLocalT(tl, words, k.t, start) })), span, `${entry.id}/group:${id}`, () => {}) : [];
        return mergeGroupKeys(own, pKeys);
      };
      const staggerOf = (groupId: string | undefined, idx: number, total: number): number => {
        if (!groupId) return 0;
        const st = groups.get(groupId)!.stagger;
        if (typeof st === 'number') return st * idx;
        const each = st.each ?? 0.06;
        let ord = idx;
        if (st.from === 'end') ord = Math.max(0, total - 1 - idx);
        else if (st.from === 'center') ord = Math.abs(idx - (total - 1) / 2);
        else if (st.from === 'random') ord = ((idx * 37 + 13) % Math.max(1, total));
        const maxOrd = Math.max(1, total - 1);
        return st.ease ? ease(st.ease, ord / maxOrd) * (each * maxOrd) : each * ord;
      };
      // Path layers in scene frames, by layer index; consecutive ones share one raster overlay.
      const paths = new Map<number, { layer: VectorLayer; id: string; z: number }>();
      const layers = spec.layers.flatMap((layer, layerIndex) => {
        let layerStart = start + layer.start;
        try {
          const name = `${entry.id}/${layer.id}`;
          const p = parent(layer.group);
          const index = layer.group ? (children.get(layer.group) ?? 0) : 0;
          if (layer.group) children.set(layer.group, index + 1);
          const stagger = staggerOf(layer.group, index, layer.group ? (groupTotals.get(layer.group) ?? 1) : 1);
          const from = Math.round((layer.start + stagger) * fps);
          const to = layer.end === undefined ? frames : Math.round((layer.end + stagger) * fps);
          layerStart = (first + from) / fps;
          if (from >= to || to > frames) bad(`${name}: invalid layer interval after stagger`);
          const spanSec = (to - from) / fps;
          const resolvedLayerKeys = layer.keys?.map((k) => ({ ...k, t: resolveLocalT(tl, words, k.t, layerStart) }));
          const rawKeys = keysFor(resolvedLayerKeys, spanSec, name, (t, msg) => report('discontinuity', [layer.id], layerStart + t, msg));
          const gKeys = groupKeysOf(layer.group, frames / fps)
            .map((k) => ({ ...k, t: Math.round((k.t - (layer.start + stagger)) * 1000) / 1000 }))
            .filter((k) => k.t >= 0 && k.t < spanSec);
          const keys = mergeGroupKeys(rawKeys, gKeys);
          if (layer.kind === 'video' && (layer.motionPath || layer.reveal || layer.depth)) bad(`${name}: motionPath, reveal and depth are Canvas features; not available on video layers`);
          // A motion path positions the layer centre; keys and groups still add offsets to it.
          const fx = layer.motionPath
            ? layerKeys(keys, p.x, p.y, layer.opacity * p.opacity)
            : layerKeys(keys, layer.x - .5 + p.x, layer.y - .5 + p.y, layer.opacity * p.opacity);
          let motion: VectorLayer['motion'];
          if (layer.motionPath) {
            const mp = layer.motionPath;
            for (let i = 1; i < mp.keys.length; i++) if (mp.keys[i]!.t <= mp.keys[i - 1]!.t) bad(`${name}: motionPath keys must have increasing t`);
            try {
              motion = { poly: motionPolyline(mp.d), view: [mp.view?.w ?? 1, mp.view?.h ?? 1], keys: mp.keys, orient: mp.orient };
            } catch (err) { bad(`${name}: motionPath ${(err as Error).message}`); }
          }
          const resolvedReveal = layer.reveal ? { ...layer.reveal, at: resolveLocalT(tl, words, layer.reveal.at, layerStart) } : undefined;
          const motionFields = {
            ...(motion && { motion }),
            ...(resolvedReveal && { reveal: resolvedReveal }),
            ...(layer.depth ? { depth: layer.depth } : {}),
            ...(layer.blend && { blend: layer.blend }),
          };
          if (p.s !== 1) {
            if (!fx.some((k) => k.s !== undefined)) {
              if (fx[0]?.t === 0) fx[0].s = p.s;
              else fx.unshift({ t: 0, s: p.s });
            } else for (const key of fx) if (key.s !== undefined) key.s *= p.s;
          }
          const totalRot = (layer.rotation ?? 0) + p.r;
          if (totalRot) {
            if (!fx.some((k) => k.r !== undefined)) {
              if (fx[0]?.t === 0) fx[0].r = totalRot;
              else fx.unshift({ t: 0, r: totalRot });
            }
            else for (const key of fx) if (key.r !== undefined) key.r += totalRot;
          }
          const style = layer.style ? styles.get(layer.style) ?? bad(`${name}: unknown style ${layer.style}`) : undefined;
          const width = layer.w * w, height = layer.h * h;
          const at = (first + from) / fps, d = (to - from) / fps;
          const id = `${entry.id}-${layer.id}`;
          const z = spec.z + (sceneIndex * 32 + layerIndex + 1) / zDiv;
          const effects: Effect[] = fx.length ? [{ type: 'kf', keys: fx }] : [];
          // The camera clock is scene-local, including time before this layer starts.
          const cameraFx: Effect[] | undefined = camera.length ? [{ type: 'kf', keys: camera.map((key) => ({ ...key, t: key.t - from / fps })) }] : undefined;
          const usesCanvas = layer.render === 'canvas'
            || Boolean('backdrop' in layer && layer.backdrop)
            || Boolean(layer.motionPath || layer.reveal || layer.depth)
            // Motion blur is a Canvas feature: moving shapes and text use the Canvas path when it is on.
            || Boolean(spec.mblur && layer.keys?.length && layer.kind !== 'image' && layer.kind !== 'video')
            || (layer.kind === 'text' && Boolean(layer.anim))
            || layer.kind === 'path'
            || layer.kind === 'icon'
            || layer.kind === 'rrect'
            || layer.kind === 'chart'
            || Boolean(layer.shadow || layer.clip || layer.blend)
            || (layer.kind === 'text' && Boolean(layer.wrap || layer.bg || layer.gradient || layer.align !== 'center' || layer.accentColor || layer.accentFont || layer.spans?.length || style?.tracking || style?.upper || style?.italic || style?.strokeWidth))
            || ((layer.kind === 'rect' || layer.kind === 'ellipse' || layer.kind === 'polygon') && Boolean(layer.gradient || layer.strokeWidth > 0 || (layer.fill && layer.fill.length === 9)))
            || (layer.kind === 'image' && (layer.radius > 0 || !!layer.pan));

          if (layer.kind === 'image' && usesCanvas) {
            const asset = assets.get(layer.asset);
            if (!asset || asset.kind !== 'image' || !asset.path) bad(`${name}: expected a registered image asset ${layer.asset}`);
            paths.set(layerIndex, {
              id, z,
              layer: {
                id: layer.id, kind: 'image', from, to, keys: fx, draw: [], box: [width, height],
                stroke: 0, glow: 0, color: '#FFFFFF', cap: 'round',
                imagePath: asset!.path!, imageFit: layer.fit, ...(layer.crop && { imageCrop: layer.crop }), ...(layer.crop && layer.pan && { imagePan: { ...layer.pan, e: layer.pan.e ?? 'io' } }), radius: layer.radius,
                ...(layer.shadow && { shadow: layer.shadow }), ...(layer.clip && { clip: layer.clip }), ...motionFields,
              },
            });
          } else if (layer.kind === 'image' || layer.kind === 'video') {
            const asset = assets.get(layer.asset);
            if (asset?.kind !== layer.kind) bad(`${name}: expected a registered ${layer.kind} asset ${layer.asset}`);
            if (layer.kind === 'video' && layer.in + d > asset!.dur + .001) bad(`${name}: overlay exceeds source duration`);
            out.media.push({ id, src: layer.asset, in: layer.in, ref: { at }, d, fit: layer.fit, fx: effects, z,
              scene: { w: layer.w, h: layer.h, fit: layer.fit, ...(layer.radius > 0 && { radius: layer.radius }), ...(layer.crop && { crop: layer.crop }), ...(cameraFx && { camera: cameraFx }) } });
          } else if (layer.kind === 'icon') {
            const iconD = iconSvgPath(layer.name);
            if (!iconD) bad(`${name}: unknown icon "${layer.name}"`);
            const resolvedDraw = layer.draw?.map((dk) => ({ ...dk, t: resolveLocalT(tl, words, dk.t, layerStart) }));
            if (resolvedDraw) drawKeysFor(resolvedDraw, d, name, (kt, msg) => report('discontinuity', [layer.id], at + kt, msg));
            paths.set(layerIndex, {
              id, z,
              layer: {
                id: layer.id, kind: 'path', from, to, keys: fx, draw: resolvedDraw ?? [], d: iconD!, view: [100, 100],
                box: [width, height], stroke: layer.stroke, glow: layer.glow, color: layer.color ?? style?.color ?? '#FFFFFF',
                fill: layer.fill ?? layer.color ?? style?.color ?? '#FFFFFF', cap: 'round',
                ...(layer.shadow && { shadow: layer.shadow }), ...(layer.clip && { clip: layer.clip }), ...motionFields,
              },
            });
          } else if (layer.kind === 'path') {
            const view: [number, number] = [layer.view?.w ?? 100, layer.view?.h ?? 100];
            const [l, t, r, b] = pathBounds(layer.d);
            const tol = 1e-6 * Math.max(...view);
            if (l < -tol || t < -tol || r > view[0] + tol || b > view[1] + tol) {
              report('clipping', [layer.id], at, `${name}: path leaves its view box`);
            }
            const resolvedDraw = layer.draw?.map((dk) => ({ ...dk, t: resolveLocalT(tl, words, dk.t, layerStart) }));
            if (resolvedDraw) drawKeysFor(resolvedDraw, d, name, (kt, msg) => report('discontinuity', [layer.id], at + kt, msg));
            let morph: VectorLayer['morph'];
            if (layer.morph) {
              for (let i = 0; i < layer.morph.length; i++) {
                if (layer.morph[i]!.t <= (i ? layer.morph[i - 1]!.t : 0)) bad(`${name}: morph keys need increasing t > 0`);
                if (layer.morph[i]!.t > d + 1e-6) bad(`${name}: morph key at ${layer.morph[i]!.t}s is after the layer ends`);
              }
              try {
                const shapes = prepareMorph([layer.d, ...layer.morph.map((m) => m.d)]);
                morph = [{ t: 0, shape: shapes[0]! }, ...layer.morph.map((m, i) => ({ t: m.t, ...(m.e && { e: m.e }), shape: shapes[i + 1]! }))];
              } catch (err) { bad(`${name}: morph ${(err as Error).message}`); }
            }
            paths.set(layerIndex, { id, z, layer: { id: layer.id, kind: 'path', from, to, keys: fx, draw: resolvedDraw ?? [], d: layer.d, view,
              box: [width, height], stroke: layer.stroke, glow: layer.glow, color: layer.color ?? style?.color ?? '#FFFFFF',
              ...(layer.fill && { fill: layer.fill }), cap: layer.cap,
              ...(layer.shadow && { shadow: layer.shadow }), ...(layer.clip && { clip: layer.clip }), ...(morph && { morph }), ...motionFields } });
          } else if (layer.kind === 'chart') {
            const resolvedDraw = layer.draw?.map((dk) => ({ ...dk, t: resolveLocalT(tl, words, dk.t, layerStart) }));
            if (resolvedDraw) drawKeysFor(resolvedDraw, d, name, (kt, msg) => report('discontinuity', [layer.id], at + kt, msg));
            paths.set(layerIndex, {
              id, z,
              layer: {
                id: layer.id, kind: 'chart', from, to, keys: fx, draw: resolvedDraw ?? [],
                box: [width, height], stroke: 0, glow: 0, color: style?.color ?? '#FFFFFF', cap: 'round',
                chartSpec: { chartType: layer.chartType, data: layer.data, max: layer.max, unit: layer.unit, accent: layer.accent, trackColor: layer.trackColor,
                  ...(layer.textColor && { textColor: layer.textColor }), ...(layer.mutedColor && { mutedColor: layer.mutedColor }), ...chartFont(style?.font) },
                ...(layer.shadow && { shadow: layer.shadow }), ...(layer.clip && { clip: layer.clip }), ...motionFields,
              },
            });
          } else if (usesCanvas) {
            if (layer.kind === 'text') {
              const font = resolveFont(style?.font ?? 'regular');
              const fontSize = Math.round(style?.size ?? 48);
              const bold = style ? style.font !== 'regular' && style.font !== 'mono' : false;
              const checkText = layer.spans?.length ? layer.spans.map((sp) => sp.text).join('') : layer.text;
              const fit = textFits(checkText, font, fontSize, width, height, { wrap: layer.wrap, lineHeight: layer.lineHeight, pad: layer.pad, hasBg: Boolean(layer.bg), maxLines: layer.maxLines, bold, italic: style?.italic, tracking: style?.tracking, upper: style?.upper });
              if (!fit.fits) report('clipping', [layer.id], at, clipMessage(name, fit, layer, fontSize, w, h));
              const animAt = layer.anim ? resolveLocalT(tl, words, layer.anim.at, layerStart) : 0;
              const animOut = layer.anim?.out ? { ...layer.anim.out, at: resolveLocalT(tl, words, layer.anim.out.at, layerStart) } : undefined;
              const spokenWords = layer.anim?.by === 'spoken' ? words.filter((w) => w.e >= at && w.s <= at + d) : undefined;
              const spokenTimes = spokenWords?.map((w) => Math.max(0, Math.round((w.s - at - 0.04) * 1000) / 1000));
              const spokenEnds = spokenWords?.map((w) => Math.max(0, Math.round((w.e - at) * 1000) / 1000));
              paths.set(layerIndex, {
                id, z,
                layer: {
                  id: layer.id, kind: 'text', from, to, keys: fx, draw: [], box: [width, height],
                  stroke: 0, glow: 0, color: style?.color ?? '#FFFFFF', cap: 'round',
                  ...(layer.gradient && { gradient: layer.gradient }),
                  ...(layer.shadow && { shadow: layer.shadow }), ...(layer.clip && { clip: layer.clip }), ...motionFields,
                  ...(layer.anim && { textAnim: { ...layer.anim, from: layer.anim.from ?? { o: 0, y: 0.35 }, at: animAt, out: animOut, ...(spokenTimes?.length && { wordTimes: spokenTimes, wordEnds: spokenEnds }) } }),
                  textSpec: {
                    text: layer.text, fontName: font.name, fontFile: font.file, fontSize,
                    bold, italic: style?.italic, tracking: style?.tracking, upper: style?.upper,
                    ...(style?.strokeWidth && { strokeWidth: style.strokeWidth }), ...(style?.strokeColor && { strokeColor: style.strokeColor }),
                    ...(layer.accentColor && { accentColor: layer.accentColor }), ...(layer.accentBox && { accentBox: true }),
                    ...(layer.accentFont && { accentFont: resolveFont(layer.accentFont) }), ...(layer.spans && { spans: layer.spans }),
                    align: layer.align, valign: layer.valign,
                    lineHeight: layer.lineHeight, wrap: layer.wrap, maxLines: layer.maxLines, ellipsis: layer.ellipsis,
                    bg: layer.bg, pad: layer.pad, radius: layer.radius,
                  },
                },
              });
            } else if (layer.kind === 'rect' || layer.kind === 'rrect' || layer.kind === 'ellipse' || layer.kind === 'polygon') {
              if (layer.kind === 'polygon') {
                const points = layer.points.map(({ x, y }): Point => [x * width, y * height]);
                if (Math.abs(signedArea(points)) < .1) bad(`${name}: degenerate polygon`);
              }
              paths.set(layerIndex, {
                id, z,
                layer: {
                  id: layer.id, kind: layer.kind, from, to, keys: fx, draw: [], box: [width, height],
                  stroke: layer.strokeWidth, glow: 0, color: layer.strokeColor ?? style?.color ?? '#FFFFFF',
                  fill: layer.fill ?? style?.color, cap: 'round',
                  ...(layer.kind === 'rrect' && { radius: layer.radius }),
                  ...(layer.kind === 'polygon' && { points: layer.points.map(({ x, y }): [number, number] => [x, y]) }),
                  ...(layer.gradient && { gradient: layer.gradient }),
                  ...(layer.shadow && { shadow: layer.shadow }), ...(layer.clip && { clip: layer.clip }), ...motionFields,
                },
              });
            }
          } else {
            const doc = new AssDoc(w, h);
            const font = layer.kind === 'text' ? resolveFont(style?.font ?? 'regular') : { name: 'Arial' };
            if (layer.kind === 'text' && !out.fonts.some((f) => f.name === font.name)) out.fonts.push(font);
            const fontSize = Math.round(style?.size ?? 48);
            const styleName = doc.style({ name: 'Scene', font: font.name, size: fontSize, align: 5, outlineW: 0, shadow: 0 });
            // A shape's own fill wins over its style colour (it was ignored on this path, so a plain rect rendered white).
            const color = tagColor((layer.kind !== 'text' && 'fill' in layer && layer.fill ? layer.fill.slice(0, 7) : undefined) ?? style?.color ?? '#FFFFFF');
            let text: string;
            if (layer.kind === 'text') {
              const fit = textFits(layer.text, font, fontSize, width, height);
              if (!fit.fits) report('clipping', [layer.id], at, clipMessage(name, fit, layer, fontSize, w, h));
              text = `{\\an5\\pos(${w / 2},${h / 2})\\c${color}}${escapeText(layer.text)}`;
            } else {
              const points = layer.kind === 'polygon' ? layer.points.map(({ x, y }): Point => [x * width, y * height])
                : Array.from({ length: 40 }, (_, i): Point => [width / 2 * (1 + Math.cos(i * Math.PI / 20)), height / 2 * (1 + Math.sin(i * Math.PI / 20))]);
              if (layer.kind === 'polygon' && Math.abs(signedArea(points)) < .1) bad(`${name}: degenerate polygon`);
              const drawing = layer.kind === 'rect' ? rect(0, 0, width, height) : poly(points);
              text = `{\\an7\\pos(${(w - width) / 2},${(h - height) / 2})\\p1\\c${color}}${drawing}{\\p0}`;
            }
            doc.add({ start: 0, end: d, style: styleName, text });
            out.layers.push({ id, at, d, ass: doc.toString(), fx: effects, z, ...(cameraFx && { camera: cameraFx }), ...(spec.behind && { behind: true }) });
          }
          return [{ layer, from, to, fx, box: corners(width, height), ...(motion && { motion }) }];
        } catch (e) {
          if (!onIssue || !(e instanceof FrameError)) throw e;
          report('invalid', [layer.id], layerStart, e.message);
          return [];
        }
      });
      // One raster overlay per run of consecutive path layers keeps draw order and z between other layers.
      let run: { id: string; z: number; members: VectorLayer[]; backdrop?: VectorRun['backdrop'] } | undefined;
      const flush = () => {
        if (!run) return;
        const lo = Math.min(...run.members.map((m) => m.from)), hi = Math.max(...run.members.map((m) => m.to));
        out.vectors.push({ id: run.id, at: (first + lo) / fps, d: (hi - lo) / fps, frames: hi - lo, z: run.z, w, h, fps,
          camera, sceneFrame: lo, layers: run.members.map((m) => ({ ...m, from: m.from - lo, to: m.to - lo })),
          ...(spec.mblur && { mblur: spec.mblur }), ...(spec.focus && { focus: spec.focus }), ...(spec.behind && { behind: true }), ...(run.backdrop && { backdrop: run.backdrop }) });
        run = undefined;
      };
      // Peak alpha of a fill (hex #RRGGBBAA or gradient stops), so a translucent glass still masks its blur at full strength.
      const alphaOf = (c?: string) => (c && c.length === 9 ? parseInt(c.slice(7, 9), 16) / 255 : 1);
      for (let i = 0; i < spec.layers.length; i++) {
        const p = paths.get(i);
        if (!p) { flush(); continue; }
        const src = spec.layers[i]!;
        const bd = 'backdrop' in src ? src.backdrop : undefined;
        if (bd) {
          // A material layer is its own run: the renderer blurs what is beneath it, masked by its own alpha.
          flush();
          const g = 'gradient' in src && src.gradient ? Math.max(...src.gradient.stops.map((st) => alphaOf(st.color))) : alphaOf('fill' in src ? src.fill : undefined);
          run = { id: p.id, z: p.z, members: [p.layer], backdrop: { blur: bd.blur, saturate: bd.saturate, brighten: bd.brighten, gain: Math.round(Math.min(64, 1 / Math.max(1 / 255, g * src.opacity)) * 1000) / 1000 } };
          flush();
          continue;
        }
        run ??= { id: p.id, z: p.z, members: [] };
        run.members.push(p.layer);
      }
      flush();
      if (spec.cameraTarget === 'all' && camera.length) {
        const placedTl = layout(tl);
        const r3 = (x: number) => Math.round(x * 1000) / 1000;
        const neutral = (t: number, e?: Key['e']): Key => ({ t: r3(t), s: 1, x: 0, y: 0, r: 0, ...(e && { e }) });
        for (const q of placedTl) {
          if (q.start >= end || q.start + q.dur <= start) continue;
          const mappedKeys = camera.map((k) => ({ ...k, t: r3(start + k.t - q.start) }))
            .filter((k) => k.t >= 0 && k.t <= q.dur + 0.001);
          if (!mappedKeys.length) continue;
          const relStart = start - q.start;
          const relEnd = end - q.start;
          if (relStart > 0.02 && mappedKeys[0]!.t > 0.002) {
            if (mappedKeys[0]!.t > 0.01) mappedKeys.unshift(neutral(mappedKeys[0]!.t - 0.005, 'hold'));
            mappedKeys.unshift(neutral(0));
          } else if (relStart > 0.02 && mappedKeys[0]!.t <= 0.002) {
            mappedKeys.shift();
          }
          if (relEnd < q.dur - 0.02) {
            const lastT = mappedKeys[mappedKeys.length - 1]!.t;
            const settleAt = Math.min(q.dur, Math.max(lastT + 0.005, relEnd));
            mappedKeys.push(neutral(settleAt, 'out'));
          }
          out.clipFx ??= [];
          out.clipFx.push({ clip: q.clip.id, fx: { type: 'kf', keys: validateKeys(mappedKeys) } });
        }
      }
      const collect = frameBoxes && !entry.spec?.behind && !entry.id.startsWith('captions-')
        ? (tf: number, layerId: string, screen: Point[]) => {
            const xs = screen.map((p) => p[0]), ys = screen.map((p) => p[1]);
            const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
            const area = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
            if (area <= 0 || area >= 0.85 * w * h) return;
            let list = frameBoxes.get(tf);
            if (!list) frameBoxes.set(tf, (list = []));
            list.push({ scene: entry.id, id: layerId, x0, y0, x1, y1, area });
          }
        : undefined;
      validateFrames(layers, camera, frames, fps, w, h, safeBox, captionBand, pages, first, report, collect);
    } catch (e) {
      if (!onIssue || !(e instanceof FrameError)) throw e;
      report('invalid', [], sceneStart, e.message);
    }
  }
  if (frameBoxes && onIssue) {
    const reportedPairs = new Set<string>();
    for (const [tf, boxes] of [...frameBoxes.entries()].sort((a, b) => a[0] - b[0])) {
      if (boxes.length < 2) continue;
      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i]!;
        for (let j = i + 1; j < boxes.length; j++) {
          const b = boxes[j]!;
          if (a.scene === b.scene) continue;
          const pk = a.scene < b.scene ? `${a.scene}\0${b.scene}` : `${b.scene}\0${a.scene}`;
          if (reportedPairs.has(pk)) continue;
          const iw = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
          const ih = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
          if (iw <= 0 || ih <= 0) continue;
          if ((iw * ih) / Math.min(a.area, b.area) > 0.15) {
            reportedPairs.add(pk);
            const tSec = Math.round((tf / fps) * 1000) / 1000;
            onIssue({
              code: 'collision',
              layers: [`${a.scene}/${a.id}`, `${b.scene}/${b.id}`],
              t: tSec,
              msg: `${b.scene}/${b.id} collides with ${a.scene}/${a.id} at ${tSec.toFixed(3)}s`,
              severity: 'error',
              scene: b.scene,
            });
          }
        }
      }
    }
  }
  return out;
}

/** Derive smoothed relative scene keyframes pinning an overlay to a moving tracked subject (#104). */
export function pinKeysForTrack(
  trackBoxes: [number, number, number, number, number][],
  startT: number,
  dur: number,
  anchorX = 0.5,
  anchorY = 0.5,
  offset: { x?: number; y?: number } = {},
): Key[] {
  const ox = offset.x ?? 0, oy = offset.y ?? 0;
  const inside = trackBoxes.filter(([t]) => t >= startT - 0.5 && t <= startT + dur + 0.5);
  const src = inside.length ? inside : trackBoxes.slice(0, 1);
  if (!src.length) return [];
  const raw = src.map(([t, x, y, w, h], idx) => {
    const lt = idx === 0 ? 0 : Math.min(Math.max(0.02, Math.round((t - startT) * 1000) / 1000), dur - 0.01);
    const tx = Math.max(-0.45, Math.min(0.45, Math.round((x + w / 2 + ox - anchorX) * 1000) / 1000));
    const ty = Math.max(-0.45, Math.min(0.45, Math.round((y + h / 2 + oy - anchorY) * 1000) / 1000));
    return { t: lt, x: tx, y: ty, ...(idx > 0 && { e: 'io' as const }) };
  });
  const dedup: Key[] = [];
  for (const k of raw) if (!dedup.length || k.t > dedup[dedup.length - 1]!.t + 0.01) dedup.push(k);
  return dedup;
}

/** Deterministically auto-correct safe layout defects (safe-area, caption overlap, text overflow) without silently altering intent. */
export function autoCorrectScenes(
  tl: Timeline,
  words: TlWord[],
  assets: SceneAssets,
): {
  tl: Timeline;
  corrections: { scene: string; layer: string; code: string; msg: string }[];
  unresolved: SceneDiagnostic[];
} {
  const cloned = JSON.parse(JSON.stringify(tl)) as Timeline;
  const corrections: { scene: string; layer: string; code: string; msg: string }[] = [];
  if (!cloned.scenes?.length) return { tl: cloned, corrections, unresolved: [] };

  const { w, h } = cloned.settings;
  const cap = captionLayout(cloned.captions, w, h);
  const capHalf = cap.size * (cloned.captions.style === 'kinetic' ? 1.6 : 1.4);

  for (let pass = 0; pass < 5; pass++) {
    const diag = diagnoseScenes(cloned, words, assets);
    if (diag.ok) return { tl: cloned, corrections, unresolved: [] };
    let changed = false;
    for (const issue of diag.issues) {
      const entry = cloned.scenes.find((s) => s.id === issue.scene);
      if (!entry) continue;
      const spec = entry.spec;
      const safe = spec.safe ?? { left: 0, top: 0, right: 0, bottom: 0 };
      for (const lid of issue.layers) {
        const layer = spec.layers.find((l) => l.id === lid);
        if (!layer) continue;
        if (issue.code === 'safe-area') {
          const minX = safe.left + layer.w / 2 + 0.005;
          const maxX = 1 - safe.right - layer.w / 2 - 0.005;
          const minY = safe.top + layer.h / 2 + 0.005;
          const maxY = 1 - safe.bottom - layer.h / 2 - 0.005;
          const nx = minX <= maxX ? Math.min(maxX, Math.max(minX, layer.x)) : layer.x;
          const ny = minY <= maxY ? Math.min(maxY, Math.max(minY, layer.y)) : layer.y;
          if (nx !== layer.x || ny !== layer.y) {
            layer.x = nx;
            layer.y = ny;
            changed = true;
            corrections.push({ scene: entry.id, layer: lid, code: 'safe-area', msg: `clamped ${lid} inside safe area` });
          }
        } else if (issue.code === 'caption') {
          const capNormY = cap.y / h;
          const capNormH = capHalf / h;
          const aboveY = capNormY - capNormH - layer.h / 2 - 0.02;
          const belowY = capNormY + capNormH + layer.h / 2 + 0.02;
          const minY = safe.top + layer.h / 2 + 0.005;
          const maxY = 1 - safe.bottom - layer.h / 2 - 0.005;
          if (aboveY >= minY) {
            layer.y = aboveY;
            changed = true;
            corrections.push({ scene: entry.id, layer: lid, code: 'caption', msg: `shifted ${lid} above caption band` });
          } else if (belowY <= maxY) {
            layer.y = belowY;
            changed = true;
            corrections.push({ scene: entry.id, layer: lid, code: 'caption', msg: `shifted ${lid} below caption band` });
          }
        } else if (issue.code === 'clipping' && layer.kind === 'text') {
          if (!layer.wrap) {
            layer.wrap = true;
            changed = true;
            corrections.push({ scene: entry.id, layer: lid, code: 'clipping', msg: `enabled measured text wrap on ${lid}` });
          } else if (layer.style && spec.styles) {
            const st = spec.styles.find((s) => s.id === layer.style);
            if (st && st.size > 18) {
              st.size = Math.max(18, Math.round(st.size * 0.85));
              changed = true;
              corrections.push({ scene: entry.id, layer: lid, code: 'clipping', msg: `reduced style ${st.id} size to ${st.size}px` });
            }
          }
        }
      }
    }
    if (!changed) break;
  }
  const finalDiag = diagnoseScenes(cloned, words, assets);
  return { tl: cloned, corrections, unresolved: finalDiag.issues };
}

function validateFrames(
  layers: { layer: Layer; from: number; to: number; fx: Key[]; box: Point[]; motion?: VectorLayer['motion'] }[], camera: Key[],
  frames: number, fps: number, w: number, h: number, safe: { l: number; r: number; t: number; b: number },
  band: (t: number) => Point[], pages: { s: number; e: number }[], first: number, report: Report,
  onVisible?: (tf: number, id: string, screen: Point[]) => void,
): void {
  let page = 0;
  for (let f = 0; f < frames; f++) {
    const time = (first + f) / fps;
    while (pages[page] && pages[page]!.e <= time) page++;
    const hasCaption = !!pages[page] && pages[page]!.s <= time;
    const view = transform(camera, f / fps);
    const active: { layer: Layer; box: Point[] }[] = [];
    for (const { layer, from, to, fx, box, motion } of layers) {
      if (f < from || f >= to) continue;
      const sample = transform(fx, (f - from) / fps);
      if (sample.o <= .001) continue;
      if (motion) {
        // Check the layer where it actually travels along its motion path.
        const { pt } = pointAt(motion.poly, progressAt(motion.keys, (f - from) / fps));
        sample.x += pt[0] / motion.view[0] - .5;
        sample.y += pt[1] / motion.view[1] - .5;
      }
      const k = 1 / (1 + (layer.depth ?? 0));
      const cam = k === 1 ? view : { ...view, x: view.x * k, y: view.y * k, s: 1 + (view.s - 1) * k };
      const local = box.map((p) => transformPoint(p, sample, w, h));
      const screen = local.map((p) => transformPoint(p, cam, w, h));
      const within = (pts: Point[], l: number, r: number, t: number, b: number) =>
        pts.every(([x, y]) => x >= l - .01 && x <= r + .01 && y >= t - .01 && y <= b + .01);
      if (!layer.bleed) onVisible?.(first + f, layer.id, screen);
      if (!layer.bleed && (!within(local, -w / 2, w / 2, -h / 2, h / 2) || !within(screen, safe.l, safe.r, safe.t, safe.b))) {
        report('safe-area', [layer.id], time, `${layer.id}: outside the frame or safe area at ${time.toFixed(3)}s`);
      }
      if (hasCaption && !layer.overlap && intersects(screen, band(time))) {
        // Say where the captions are and that they are on: an agent that never added captions may not know they are the default.
        const ys = band(time).map(([, y]) => y / h);
        report('caption', [layer.id], time, `${layer.id}: overlaps the caption band (y ${Math.max(0, Math.min(...ys)).toFixed(2)}–${Math.min(1, Math.max(...ys)).toFixed(2)}) at ${time.toFixed(3)}s. Captions are on unless turned off: move the layer, move the captions (captions { y }), turn them off (captions { style: "none" }), or set overlap: true if the overlap is intended`);
      }
      // Phase 5: shapes, morphs and motion-path layers collide too (Phase 4 covered rect/text only).
      if (!layer.overlap && (['rect', 'text', 'rrect', 'ellipse', 'polygon', 'path'] as string[]).includes(layer.kind)) {
        for (const other of active) if (intersects(screen, other.box)) {
          report('collision', [other.layer.id, layer.id], time, `${layer.id} and ${other.layer.id}: collision at ${time.toFixed(3)}s`);
        }
        active.push({ layer, box: screen });
      }
    }
  }
}

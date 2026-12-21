/**
 * Graphics critic: judges a motion-graphics scene the way a design lead would.
 *
 * `diagnoseScenes` (motion/scene.ts) reports what is broken (clipping, safe area, collisions). This reports what
 * makes a faceless explainer look amateur: text that cannot be read, walls of words, dead stretches, everything
 * appearing at once, no hierarchy, no depth, lopsided or empty frames, and a deck that repeats one layout.
 * Every finding names the layers and says what to change and to what.
 *
 * Score: 100, minus 12 per `fix` and 4 per `advise`, never below 0.
 */
import { sampleKeys, type Key, type VisualScene } from '../../core/src/index.ts';

export interface CriticFinding { code: string; severity: 'fix' | 'advise'; scene?: number; layers?: string[]; t?: number; msg: string; fix: string }
export interface CriticOptions { W?: number; H?: number; captionsBottom?: number }
export interface CriticResult { score: number; findings: CriticFinding[] }

type Layer = VisualScene['layers'][number];
type Pose = { x: number; y: number; s: number; r: number; o: number };
type Rgba = [number, number, number, number];

const STEP = 0.1;
const r2 = (x: number) => Math.round(x * 100) / 100;
const scoreOf = (fs: CriticFinding[]) => Math.max(0, 100 - 12 * fs.filter((f) => f.severity === 'fix').length - 4 * fs.filter((f) => f.severity === 'advise').length);

// ---------- colour ----------

export function parseColor(c: string | undefined): Rgba | undefined {
  if (!c) return undefined;
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c.trim());
  if (m) {
    const n = parseInt(m[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
  }
  const s = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c.trim());
  if (s) return [parseInt(s[1]! + s[1], 16), parseInt(s[2]! + s[2], 16), parseInt(s[3]! + s[3], 16), 1];
  const f = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?\s*\)$/i.exec(c.trim());
  if (f) return [+f[1]!, +f[2]!, +f[3]!, f[4] === undefined ? 1 : +f[4]];
  return undefined;
}
/** `fg` (with alpha `a` on top of its own) over an opaque backdrop. */
const blend = (fg: Rgba, a: number, bg: [number, number, number]): [number, number, number] => {
  const al = Math.max(0, Math.min(1, fg[3] * a));
  return [fg[0] * al + bg[0] * (1 - al), fg[1] * al + bg[1] * (1 - al), fg[2] * al + bg[2] * (1 - al)];
};
const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (c: [number, number, number]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const la = lum(a), lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const hex = (c: [number, number, number]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

// ---------- scene model ----------

interface Gradient { stops: { color: string }[] }
const fillOf = (l: Layer): Rgba | undefined => {
  const g = (l as { gradient?: Gradient }).gradient;
  if (g?.stops?.length) {
    const cs = g.stops.map((s) => parseColor(s.color)).filter((c): c is Rgba => !!c);
    if (cs.length) return [0, 1, 2, 3].map((i) => cs.reduce((a, c) => a + c[i]!, 0) / cs.length) as Rgba;
  }
  return parseColor((l as { fill?: string }).fill);
};
const isShape = (l: Layer) => ['rect', 'rrect', 'ellipse', 'polygon'].includes(l.kind);
const isFullBleed = (l: Layer) => l.w >= 0.95 && l.h >= 0.95;
const keysOf = (l: { keys?: unknown }): Key[] => ((l.keys ?? []) as Key[]).filter((k) => typeof (k as { t: unknown }).t === 'number');

interface Group { id: string; parent?: string; x: number; y: number; s: number; r: number; opacity: number; keys?: Key[] }

class Model {
  readonly layers: Layer[];
  readonly dur: number;
  readonly spec: VisualScene;
  private groups = new Map<string, Group>();
  private containerIds = new Set<string>();
  constructor(spec: VisualScene) {
    this.spec = spec;
    this.layers = spec.layers ?? [];
    this.dur = spec.duration;
    for (const g of (spec.groups ?? []) as Group[]) this.groups.set(g.id, g);
    // A filled shape that holds the centre of a later content layer is a card behind it: it adds area, not an item.
    this.layers.forEach((l, i) => {
      if (!isShape(l) || isFullBleed(l) || !this.filled(l)) return;
      for (let j = i + 1; j < this.layers.length; j++) {
        const m = this.layers[j]!;
        if (m === l || isShape(m) || m.kind === 'path') continue;
        if (Math.abs(m.x - l.x) <= l.w / 2 && Math.abs(m.y - l.y) <= l.h / 2) { this.containerIds.add(l.id); break; }
      }
    });
  }
  filled(l: Layer) { return !!fillOf(l); }
  end(l: Layer) { return Math.min(this.dur, (l as { end?: number }).end ?? this.dur); }
  visibleAt(l: Layer, t: number) { return t >= (l.start ?? 0) - 1e-9 && t < this.end(l) - 1e-9; }
  background(l: Layer) { return isFullBleed(l) && isShape(l); }
  /** Content: not the background, not faint decoration, not a connector line (a filled path is an illustration: content). */
  isContent(l: Layer) { return !isFullBleed(l) && (l.opacity ?? 1) > 0.25 && (l.kind !== 'path' || !!(l as { fill?: string }).fill); }
  isContainer(l: Layer) { return this.containerIds.has(l.id); }
  /** A countable item: content that is not a card behind another item. */
  isItem(l: Layer) { return this.isContent(l) && !this.isContainer(l); }
  /** The unit a viewer reads: the outermost card containing this layer's centre, else the layer itself. */
  unitOf(l: Layer): string {
    // the parts of one illustration (a character, a prop) read as one thing
    const art = /^(char|prop)\d*-/.exec(l.id);
    if (art) return art[1]!;
    let best: Layer | undefined;
    for (const c of this.layers) {
      if (c.id === l.id || !this.containerIds.has(c.id) || !this.isContent(c)) continue;
      if (Math.abs(l.x - c.x) <= c.w / 2 && Math.abs(l.y - c.y) <= c.h / 2 && (!best || c.w * c.h > best.w * best.h)) best = c;
    }
    return best?.id ?? l.id;
  }
  private groupPose(id: string | undefined, t: number, depth = 0): Pose {
    const g = id ? this.groups.get(id) : undefined;
    if (!g || depth > 4) return { x: 0, y: 0, s: 1, r: 0, o: 1 };
    const ks = keysOf(g);
    const up = this.groupPose(g.parent, t, depth + 1);
    return {
      x: up.x + (g.x ?? 0) + (ks.length ? sampleKeys(ks, 'x', t) : 0),
      y: up.y + (g.y ?? 0) + (ks.length ? sampleKeys(ks, 'y', t) : 0),
      s: up.s * (g.s ?? 1) * (ks.length ? sampleKeys(ks, 's', t) : 1),
      r: up.r + (g.r ?? 0) + (ks.length ? sampleKeys(ks, 'r', t) : 0),
      o: up.o * (g.opacity ?? 1) * (ks.length ? sampleKeys(ks, 'o', t) : 1),
    };
  }
  /** Pose at scene time t (layer keys are in layer time; offsets add to the layer's own position). */
  pose(l: Layer, t: number): Pose {
    const ks = keysOf(l), lt = t - (l.start ?? 0);
    const g = this.groupPose(l.group, t);
    const k = (p: 'x' | 'y' | 's' | 'r' | 'o') => (ks.length ? sampleKeys(ks, p, lt) : p === 's' || p === 'o' ? 1 : 0);
    return { x: g.x + k('x'), y: g.y + k('y'), s: g.s * k('s'), r: g.r + k('r'), o: g.o * k('o') * (l.opacity ?? 1) };
  }
  box(l: Layer, t: number) {
    const p = this.pose(l, t);
    const w = l.w * p.s, h = l.h * p.s;
    const cx = l.x + p.x, cy = l.y + p.y;
    return { cx, cy, w, h, l: cx - w / 2, r: cx + w / 2, t: cy - h / 2, b: cy + h / 2, o: p.o };
  }
  /** Time at which the layer first shows (opacity above 0.05), scene time. */
  entrance(l: Layer): number {
    const s0 = l.start ?? 0, e = this.end(l);
    for (let t = s0; t < e; t += 0.05) if (this.pose(l, t).o > 0.05) return r2(t);
    return s0;
  }
  /** Windows (scene time) where something besides keys moves on this layer. */
  activity(l: Layer): [number, number][] {
    const s0 = l.start ?? 0, out: [number, number][] = [];
    const lay = l as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : d);
    if (l.kind === 'video') out.push([s0, this.end(l)]);
    if (lay.anim) out.push([s0 + num(lay.anim.at), s0 + num(lay.anim.at) + num(lay.anim.d, 0.5) + num(lay.anim.stagger, 0.05) * Math.max(0, String(lay.text ?? '').split(/\s+/).length - 1) + 0.35]);
    if (lay.reveal) out.push([s0 + num(lay.reveal.at), s0 + num(lay.reveal.at) + num(lay.reveal.d, 0.6)]);
    if (lay.motionPath?.keys?.length) { const ts = lay.motionPath.keys.map((k: { t: number }) => num(k.t)); out.push([s0 + Math.min(...ts), s0 + Math.max(...ts)]); }
    for (const list of [lay.draw, lay.morph]) if (Array.isArray(list) && list.length) { const ts = list.map((k: { t: unknown }) => num(k.t)); out.push([s0 + Math.min(...ts), s0 + Math.max(...ts) + 0.6]); }
    if (l.kind === 'chart') out.push([s0, s0 + 1]);
    return out;
  }
  styleOf(l: Layer) {
    const st = ((this.spec.styles ?? []) as { id: string; color: string; font: string; size: number }[]);
    const s = st.find((x) => x.id === (l as { style?: string }).style);
    return { id: s?.id, color: s?.color ?? '#FFFFFF', size: s?.size ?? 48, font: s?.font };
  }
}

const textOf = (l: Layer) => (l.kind === 'text' ? String((l as { text: string }).text) : '');
const wordsOf = (l: Layer) => textOf(l).split(/\s+/).filter(Boolean).length;
const fmt = (l: Layer) => `"${l.id}"`;

/** Runs of consecutive samples where `pred` holds: [startT, endT) in seconds. */
function runs(times: number[], pred: (t: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let a: number | undefined;
  for (const t of times) {
    if (pred(t)) a ??= t; else if (a !== undefined) { out.push([a, t]); a = undefined; }
  }
  if (a !== undefined) out.push([a, times[times.length - 1]! + STEP]);
  return out;
}

// ---------- per-scene critique ----------

export function critiqueScene(spec: VisualScene, o: CriticOptions = {}): CriticResult {
  const W = o.W ?? 1080;
  const ratio = (spec as { ratio?: string }).ratio ?? (o.H ? (W / o.H < 0.7 ? '9:16' : 'other') : '9:16');
  const captionsBottom = o.captionsBottom ?? 0.22;
  const m = new Model(spec);
  const out: CriticFinding[] = [];
  const add = (f: CriticFinding) => out.push({ ...f, msg: f.msg, fix: f.fix });
  const dur = m.dur;

  // 1. contrast
  m.layers.forEach((l, i) => {
    if (l.kind !== 'text') return;
    const cx = l.x, cy = l.y;
    let bg: [number, number, number] | undefined;
    for (let j = 0; j < i; j++) {
      const s = m.layers[j]!;
      if (!isShape(s)) continue;
      const f = fillOf(s);
      if (!f) continue;
      if (Math.abs(cx - s.x) > s.w / 2 || Math.abs(cy - s.y) > s.h / 2) continue;
      bg = blend(f, s.opacity ?? 1, bg ?? [0, 0, 0]);
    }
    const tb = parseColor((l as { bg?: string }).bg);
    if (tb) bg = blend(tb, 1, bg ?? [0, 0, 0]);
    if (!bg) return; // over footage: the backdrop is unknown here
    const st = m.styleOf(l);
    const fg = parseColor(st.color) ?? [255, 255, 255, 1] as Rgba;
    const fgc = blend(fg, l.opacity ?? 1, bg);
    const ratioC = contrastRatio(fgc, bg);
    if (ratioC >= 4.5) return;
    const white: [number, number, number] = [255, 255, 255], black: [number, number, number] = [10, 10, 12];
    const best = contrastRatio(white, bg) >= contrastRatio(black, bg) ? white : black;
    const bestR = contrastRatio(best, bg);
    const fix = bestR >= 4.5
      ? `set ${st.id ? `style "${st.id}"` : `${fmt(l)}'s style`} colour to ${hex(best)} (${r2(bestR)}:1 on ${hex(bg)})${(l.opacity ?? 1) < 1 ? ' and raise its opacity to 1' : ''}`
      : `the backdrop ${hex(bg)} is mid-tone: darken it to #1A1A22 or lighten it to #F5F5F7, then use ${hex(contrastRatio(white, [26, 26, 34]) >= 4.5 ? white : black)} text`;
    add({ code: 'contrast', severity: ratioC < 3 ? 'fix' : 'advise', layers: [l.id], msg: `text ${fmt(l)} is ${hex(fgc)} on ${hex(bg)}: contrast ${r2(ratioC)}:1 (needs 4.5:1)`, fix });
  });

  // 2. text-size, 3. wordy
  for (const l of m.layers) {
    if (l.kind !== 'text') continue;
    const st = m.styleOf(l);
    const px = st.size * W / 1080;
    const words = wordsOf(l);
    const body = words >= 4;
    if (px < 40) add({ code: 'text-size', severity: 'fix', layers: [l.id], msg: `text ${fmt(l)} is ${Math.round(px)} px at ${W} px wide: unreadable on a phone`, fix: `raise ${st.id ? `style "${st.id}"` : `${fmt(l)}'s size`} to ${Math.round(48 * W / 1080)} px or more (headlines 64+), or cut the words so a bigger size fits` });
    else if (body && px < 44) add({ code: 'text-size', severity: 'advise', layers: [l.id], msg: `body text ${fmt(l)} is ${Math.round(px)} px: under the 44 px comfortable size for a phone`, fix: `raise its size to ${Math.round(48 * W / 1080)} px` });
    const lay = l as { wrap?: boolean; w: number; maxLines?: number };
    const hard = textOf(l).split('\n').length;
    const cpl = Math.max(1, Math.floor((lay.w * W) / (px * 0.52)));
    const lines = lay.wrap ? Math.max(hard, Math.ceil(textOf(l).length / cpl)) : hard;
    if (lines > 3) add({ code: 'wordy', severity: 'fix', layers: [l.id], msg: `text ${fmt(l)} runs about ${lines} lines`, fix: `cut ${fmt(l)} to 3 lines or fewer (about ${cpl * 3} characters), or split it across two beats` });
    if (words > 12) add({ code: 'wordy', severity: 'fix', layers: [l.id], msg: `text ${fmt(l)} has ${words} words`, fix: `cut ${fmt(l)} to 7 words or fewer: keep the noun and the number, say the rest in the voice` });
    else if (words > 7) add({ code: 'wordy', severity: 'advise', layers: [l.id], msg: `text ${fmt(l)} has ${words} words: more than a glance reads`, fix: `trim ${fmt(l)} to 7 words or fewer` });
  }

  // Sampling grid for the time-based checks.
  const grid: number[] = [];
  for (let t = 0; t < dur - 1e-9; t += STEP) grid.push(r2(t));
  const shown = (t: number) => m.layers.filter((l) => m.visibleAt(l, t) && m.pose(l, t).o > 0.05);

  // 4. density
  let peak = 0, peakT = 0, peakIds: string[] = [];
  for (const t of grid) {
    const items = [...new Set(shown(t).filter((l) => m.isItem(l)).map((l) => m.unitOf(l)))];
    if (items.length > peak) { peak = items.length; peakT = t; peakIds = items; }
  }
  if (peak >= 6) add({ code: 'density', severity: peak > 7 ? 'fix' : 'advise', layers: peakIds, t: peakT, msg: `${peak} items are on screen together at ${peakT} s`, fix: `show at most 5 at once: split into ${Math.ceil(peak / 4)} beats of 3-4 items, or fade the earlier ones out before the next group enters` });

  // 5. idle (first and last 0.3 s ignored; the camera counts)
  {
    const cam = ((spec as { camera?: Key[] }).camera ?? []).filter((k) => typeof k.t === 'number');
    const acts = m.layers.flatMap((l) => m.activity(l));
    const sig = (t: number) => {
      const v: number[] = [];
      for (const l of m.layers) {
        if (!m.visibleAt(l, t)) { v.push(0, 0, 0, 0, -1); continue; }
        const p = m.pose(l, t);
        v.push(p.x, p.y, p.s, p.r, p.o);
      }
      for (const p of ['x', 'y', 's', 'r'] as const) v.push(cam.length ? sampleKeys(cam, p, t) : 0);
      return v;
    };
    const moved = (a: number, b: number) => {
      const va = sig(a), vb = sig(b);
      for (let i = 0; i < va.length; i++) if (Math.abs(va[i]! - vb[i]!) > 0.002) return true;
      return acts.some(([s, e]) => b > s && a < e);
    };
    const lo = 0.3, hi = dur - 0.3;
    const ts: number[] = [];
    for (let t = lo; t + STEP <= hi + 1e-9; t += STEP) ts.push(r2(t));
    let run = 0, runStart = lo;
    const flush = (endT: number) => {
      if (run > 2.0 + 1e-6) add({ code: 'idle', severity: 'fix', t: r2(runStart), msg: `nothing moves for ${r2(run)} s from ${r2(runStart)} s to ${r2(endT)} s`, fix: `add a slow drift to the background (scale 1.0 to 1.06 over the scene), a camera push of 3-5%, or bring the next item in at ${r2(runStart + 1.2)} s` });
      else if (run >= 1.5 - 1e-6) add({ code: 'idle', severity: 'advise', t: r2(runStart), msg: `nothing moves for ${r2(run)} s from ${r2(runStart)} s`, fix: `give it a gentle drift (background scale 1.0 to 1.04) or a highlight on the current item` });
    };
    for (let k = 0; k < ts.length; k++) {
      const a = ts[k]!, b = r2(a + STEP);
      if (!moved(a, b)) { if (run === 0) runStart = a; run += STEP; }
      else { flush(a); run = 0; }
    }
    flush(ts.length ? r2(ts[ts.length - 1]! + STEP) : lo);
  }

  // one entry per illustration: a character's limbs or a prop's parts are one item, judged by its first part
  const seenArt = new Set<string>();
  const items = m.layers.filter((l) => m.isItem(l)).filter((l) => {
    const art = /^(char|prop)\d*-/.exec(l.id)?.[1];
    if (!art) return true;
    if (seenArt.has(art)) return false;
    seenArt.add(art); return true;
  });
  const enters = items.map((l) => ({ l, t: m.entrance(l) }));

  // 6. all-at-once
  {
    const sorted = [...enters].sort((a, b) => a.t - b.t);
    for (let i = 0; i < sorted.length; i++) {
      const grp = sorted.filter((e) => e.t >= sorted[i]!.t - 1e-9 && e.t < sorted[i]!.t + STEP - 1e-9);
      if (grp.length >= 3) {
        add({ code: 'all-at-once', severity: 'advise', layers: grp.map((e) => e.l.id), t: sorted[i]!.t, msg: `${grp.length} items enter within 0.1 s at ${sorted[i]!.t} s`, fix: `stagger entrances by 0.08-0.15 s: delay ${grp.slice(1).map((e) => fmt(e.l)).join(', ')} by 0.1 s each, in reading order` });
        break;
      }
    }
  }

  // 7. same-motion
  if (items.length >= 3) {
    const sigs = items.map((l) => {
      const ks = keysOf(l).slice().sort((a, b) => a.t - b.t);
      if (!ks.length) return '';
      const f = ks[0]!;
      return JSON.stringify(ks.map((k) => [r2(k.t - f.t), r2((k.o ?? 1) - (f.o ?? 1)), r2((k.y ?? 0) - (f.y ?? 0)), r2((k.x ?? 0) - (f.x ?? 0)), r2((k.s ?? 1) - (f.s ?? 1))]));
    });
    if (sigs[0] && sigs.every((s) => s === sigs[0])) add({ code: 'same-motion', severity: 'advise', layers: items.map((l) => l.id), msg: `all ${items.length} items enter with the same motion`, fix: 'vary entrances: cards scale up from 0.92, icons pop with a small overshoot, text fades and rises 0.02' });
  }

  // 8. no-focus
  {
    const need = Math.round(2.0 / STEP);
    let best: { t: number; ids: string[] } | undefined;
    const rs = runs(grid, (t) => {
      const v = items.filter((l) => m.visibleAt(l, t)).map((l) => ({ l, p: m.pose(l, t) }));
      const full = v.filter((x) => x.p.o >= 0.99);
      if (full.length < 4 || full.length !== v.length) return false;
      const s0 = full[0]!.p.s, o0 = full[0]!.p.o;
      return full.every((x) => Math.abs(x.p.s - s0) < 0.02 && Math.abs(x.p.o - o0) < 0.02);
    });
    for (const [a, b] of rs) if ((b - a) / STEP > need && !best) best = { t: a, ids: items.filter((l) => m.visibleAt(l, a)).map((l) => l.id) };
    if (best) add({ code: 'no-focus', severity: 'advise', layers: best.ids, t: best.t, msg: `${best.ids.length} items sit fully opaque at the same size for over 2 s: nothing tells the eye where to look`, fix: 'dim earlier items to 0.55 opacity and highlight the current one (scale 1.05, full opacity, accent colour)' });
  }

  // 9. flat
  {
    const hasShadow = m.layers.some((l) => !!(l as { shadow?: unknown }).shadow);
    const hasGrad = m.layers.some((l) => !!(l as { gradient?: unknown }).gradient);
    const hasIcon = m.layers.some((l) => l.kind === 'icon');
    if (!hasShadow && !hasGrad && !hasIcon) add({ code: 'flat', severity: 'advise', msg: 'no shadow, no gradient and no icon anywhere: the scene is flat', fix: 'add depth: a card shadow ({blur:24,y:10}), a background gradient of two close tones, and icon badges next to the labels' });
  }

  // 10. empty / crowded
  {
    const N = 40, cover = (t: number) => {
      const cells = new Uint8Array(N * N);
      for (const l of m.layers) {
        if (!m.isContent(l) || !m.visibleAt(l, t)) continue;
        const b = m.box(l, t);
        if (b.o <= 0.05) continue;
        for (let yy = Math.max(0, Math.floor(b.t * N)); yy < Math.min(N, Math.ceil(b.b * N)); yy++) for (let xx = Math.max(0, Math.floor(b.l * N)); xx < Math.min(N, Math.ceil(b.r * N)); xx++) cells[yy * N + xx] = 1;
      }
      let c = 0; for (const v of cells) c += v;
      return c / (N * N);
    };
    const ts = grid.filter((_, i) => i % 5 === 0);
    const cov = new Map(ts.map((t) => [t, cover(t)]));
    const sparse = runs(ts, (t) => cov.get(t)! < 0.12).find(([a, b]) => b - a > 2.0);
    if (sparse) add({ code: 'empty', severity: 'advise', t: sparse[0], msg: `content fills under 12% of the frame from ${sparse[0]} s for ${r2(sparse[1] - sparse[0])} s`, fix: 'scale the main item to at least 60% of the frame width, or add a supporting icon or card so the frame has a subject' });
    const crowded = ts.find((t) => cov.get(t)! > 0.7);
    if (crowded !== undefined) add({ code: 'empty', severity: 'advise', t: crowded, msg: `content covers ${Math.round(cov.get(crowded)! * 100)}% of the frame at ${crowded} s: crowded`, fix: 'remove or merge items until content covers under 60%, and leave a margin of 6% of the width around the edge' });
  }

  // 11. balance
  {
    let sx = 0, n = 0;
    for (const t of grid.filter((_, i) => i % 5 === 0)) {
      let a = 0, mx = 0;
      for (const l of m.layers) {
        if (!m.isContent(l) || !m.visibleAt(l, t)) continue;
        const b = m.box(l, t);
        if (b.o <= 0.05) continue;
        const ar = Math.max(0, b.w * b.h);
        a += ar; mx += ar * b.cx;
      }
      if (a > 0) { sx += mx / a; n++; }
    }
    if (n) {
      const cx = sx / n;
      if (Math.abs(cx - 0.5) > 0.18) add({ code: 'balance', severity: 'advise', msg: `the content's centre of mass sits ${r2(cx)} across the frame (centre is 0.5): the frame leans ${cx < 0.5 ? 'left' : 'right'}`, fix: `move the heavy items ${cx < 0.5 ? 'right' : 'left'} by ${r2(Math.abs(cx - 0.5))} of the width, or add a counterweight on the ${cx < 0.5 ? 'right' : 'left'} (an icon or number)` });
    }
  }

  // 12. alignment (rest pose)
  {
    const rest = items.map((l) => ({ l, b: m.box(l, Math.max(l.start ?? 0, Math.min(m.end(l) - 0.01, (l.start ?? 0) + 5))) }));
    const near = (get: (b: (typeof rest)[number]['b']) => number, what: string) => {
      const v = rest.map((e) => ({ id: e.l.id, v: get(e.b) })).sort((a, b) => a.v - b.v);
      for (let i = 0; i + 2 < v.length; i++) {
        let j = i + 2;
        if (v[j]!.v - v[i]!.v > 0.015) continue;
        while (j + 1 < v.length && v[j + 1]!.v - v[i]!.v <= 0.015) j++;
        const spread = v[j]!.v - v[i]!.v;
        if (spread <= 0.001) continue;
        const ids = v.slice(i, j + 1).map((e) => e.id);
        add({ code: 'alignment', severity: 'advise', layers: ids, msg: `${ids.length} items have ${what} within ${r2(spread * 100)}% of the width but not equal`, fix: `snap ${ids.map((s) => `"${s}"`).join(', ')} to one shared ${what} at ${r2((v[i]!.v + v[j]!.v) / 2)}` });
        return true;
      }
      return false;
    };
    if (!near((b) => b.l, 'left edge')) near((b) => b.cx, 'centre');
  }

  // 13. caption-zone
  if (ratio === '9:16') {
    const zone = 1 - captionsBottom;
    const hit = new Set<string>();
    let at: number | undefined;
    for (const t of grid.filter((_, i) => i % 5 === 0)) {
      for (const l of m.layers) {
        if (!m.isContent(l) || !m.visibleAt(l, t)) continue;
        const b = m.box(l, t);
        if (b.o < 0.9 || b.h <= 0) continue;
        const over = Math.max(0, b.b - Math.max(zone, b.t)) / b.h;
        if (over > 0.25) { hit.add(l.id); at ??= t; }
      }
    }
    if (hit.size) add({ code: 'caption-zone', severity: 'fix', layers: [...hit], t: at, msg: `${[...hit].map((s) => `"${s}"`).join(', ')} sit in the bottom ${Math.round(captionsBottom * 100)}% of a 9:16 frame, where the captions go`, fix: `move ${[...hit].map((s) => `"${s}"`).join(', ')} up so its bottom edge is above y=${r2(zone)} (shift y by -${r2(0.1)} or shrink h)` });
  }

  return { score: scoreOf(out), findings: out };
}

// ---------- sequence critique ----------

const bgColorOf = (spec: VisualScene): string | undefined => {
  const l = (spec.layers ?? []).find((x) => isShape(x) && isFullBleed(x) && fillOf(x));
  if (!l) return undefined;
  const f = fillOf(l)!;
  return hex([f[0], f[1], f[2]]);
};
const fontsOf = (spec: VisualScene): string => [...new Set(((spec.styles ?? []) as { font: string }[]).map((s) => s.font))].sort().join('|');
const layoutSig = (spec: VisualScene): string => {
  const kinds = new Map<string, number>();
  for (const l of spec.layers ?? []) kinds.set(l.kind, (kinds.get(l.kind) ?? 0) + 1);
  const boxes = (spec.layers ?? []).map((l) => `${l.kind}@${Math.round(l.x * 10) / 10},${Math.round(l.y * 10) / 10},${Math.round(l.w * 10) / 10},${Math.round(l.h * 10) / 10}`).sort();
  return `${[...kinds].sort().map(([k, n]) => `${k}${n}`).join(',')}#${boxes.join(';')}`;
};

export function critiqueSequence(scenes: VisualScene[], o: CriticOptions = {}): CriticResult & { perScene: CriticResult[] } {
  const perScene = scenes.map((s) => critiqueScene(s, o));
  const seq: CriticFinding[] = [];
  for (let i = 1; i < scenes.length; i++) {
    if (layoutSig(scenes[i]!) === layoutSig(scenes[i - 1]!)) seq.push({ code: 'repeat-layout', severity: 'advise', scene: i, msg: `scenes ${i - 1} and ${i} use the same layout`, fix: `vary the diagram type for scene ${i}: if ${i - 1} is a row of cards, make ${i} a flow, a ring chart or one big number` });
  }
  const bgs = scenes.map(bgColorOf), fonts = scenes.map(fontsOf);
  const bg0 = bgs.find((b) => b), f0 = fonts.find((f) => f);
  const driftBg = scenes.map((_, i) => i).filter((i) => bg0 && bgs[i] && bgs[i] !== bg0);
  const driftFont = scenes.map((_, i) => i).filter((i) => f0 && fonts[i] && fonts[i] !== f0);
  if (driftBg.length || driftFont.length) seq.push({ code: 'theme-drift', severity: 'advise', scene: Math.min(...driftBg, ...driftFont), msg: `${driftBg.length ? `background colour differs in scene(s) ${driftBg.join(', ')} (${bg0} elsewhere)` : ''}${driftBg.length && driftFont.length ? '; ' : ''}${driftFont.length ? `fonts differ in scene(s) ${driftFont.join(', ')}` : ''}`, fix: `keep one design system: reuse ${bg0 ? `background ${bg0}` : 'one background'} and the first scene's fonts in every scene` });
  scenes.forEach((s, i) => {
    const m = new Model(s);
    if (s.duration <= 1.2 + 1e-9) seq.push({ code: 'pace', severity: 'advise', scene: i, t: 0, msg: `scene ${i} lasts ${r2(s.duration)} s: too short to read`, fix: `hold scene ${i} for at least 2 s, or merge it into the neighbouring scene` });
    else if (s.duration > 8) {
      const latest = Math.max(0, ...m.layers.filter((l) => m.isItem(l)).map((l) => m.entrance(l)));
      if (latest <= 2) seq.push({ code: 'pace', severity: 'advise', scene: i, t: 0, msg: `scene ${i} holds one idea for ${r2(s.duration)} s`, fix: `cut scene ${i} to 5 s or add a second beat (a new item or a number) every 3-4 s` });
    }
  });
  const tagged = perScene.flatMap((r, i) => r.findings.map((f) => ({ ...f, scene: i })));
  const findings = [...tagged, ...seq];
  const mean = perScene.length ? perScene.reduce((a, r) => a + r.score, 0) / perScene.length : 100;
  const score = Math.max(0, Math.round(mean - 4 * seq.length));
  return { score, findings, perScene: perScene.map((r, i) => ({ score: r.score, findings: r.findings.map((f) => ({ ...f, scene: i })) })) };
}

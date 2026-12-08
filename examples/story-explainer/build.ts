/**
 * Worked example: the owner's FRAME talking-head reel re-edited in the `story-explainer` style pack.
 *
 *   node examples/story-explainer/build.ts <project_dir> [--apply | --dry]
 *
 * Writes `<project_dir>/ops.json`: one op batch that
 *   1. removes the old look (every scene, gfx and sfx on the head revision; the cut, the `fix` ops and the punches stay),
 *   2. puts the pack's look on (captions, grade, loudness) plus this reel's caption decisions,
 *   3. sets the full / split layout windows,
 *   4. adds the panel scenes (a `panelBackdrop` plus the beat's panel, all above y 0.5) and, in the full-face windows,
 *      a plate behind each caption page,
 *   5. adds the sound design.
 * `--apply` also applies the batch as one revision (same op path as `frame edit --json`, which is too long for a
 * Windows command line here); `--dry` validates the batch without committing. Running it again is safe: it removes
 * what it added and adds it back.
 *
 * Every time below is in timeline seconds and comes from `frame inspect transcript --words` on this cut;
 * DIRECTING.md has the beat table and the reasons. Layout switches sit on caption page starts (a page keeps one
 * position for its whole life, so a page that straddles a switch lands on the face).
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { layout as placeClips, applyOps, timelineWords, duration, type Timeline } from '../../packages/core/src/index.ts';
import { openProject, edit, transcriptsFor } from '../../packages/engine/src/api.ts';
import { captionScenes, captionLayout } from '../../packages/motion/src/captions.ts';
import { resolveFont } from '../../packages/motion/src/fonts.ts';
import { canvasModule, ensureCanvasFont, parseAccentMarkup, wrapMeasuredText } from '../../packages/motion/src/vector.ts';
import { loadStylePack, stylePackOps } from '../../packages/story/src/style-pack.ts';
import { fadeIn, pop, rise, uiBadge, uiCursor, type KitBox, type KitKey, type KitLayer } from '../../packages/motion/src/kit.ts';
import { panelBackdrop, chapterStrip, meter, compareBars, beforeAfter, flow, countUp, checklist, socialCta, sceneStyles } from '../../packages/motion/src/panels.ts';

const dir = process.argv[2];
if (!dir) { console.error('usage: node examples/story-explainer/build.ts <project_dir> [--apply | --dry]'); process.exit(2); }
const apply = process.argv.includes('--apply'), dry = process.argv.includes('--dry');

const pack = loadStylePack('story-explainer');
const T = pack.look.theme;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const FPS = 30, FRAME_S = 1 / FPS;
/** Snap to the frame grid, so consecutive scenes never share a frame (a half-frame seam reads as a collision). */
const fr = (t: number) => r3(Math.round(t * FPS) / FPS);
/** The last frame strictly before a caption page start (5 ms margin): the switch lands before the page, never on it. */
const atPage = (t: number) => r3(Math.floor((t - 0.005) * FPS) / FPS);

// ---------------------------------------------------------------- reel decisions (timeline seconds)
const DUR = 62.5;
/** Split windows: `shift` keeps the hair top below the seam (hair is at y 0.21-0.31 full-frame, so 0.30-0.32). */
// Times are caption page starts: "but I see" 4.59, "agent. I also" 17.68, "interesting, Antigravity" 22.75,
// "just zoom" 28.05, "for your AI" 36.32, "or Antigravity" 45.537, "So it is" 49.667.
const SPLITS = [
  { at: atPage(4.59), until: atPage(17.68), shift: 0.32 },  // "but I see two major problems" -> the cost -> the lock-in
  { at: atPage(22.75), until: atPage(28.05), shift: 0.32 }, // "...very interesting," -> "both have made my video trash"
  { at: atPage(36.32), until: atPage(45.537), shift: 0.3 },  // how FRAME works -> -36% -> 39 skills
  { at: atPage(49.667), until: 63, shift: 0.3 },             // not only Claude any more -> CTA (runs past the end: no slide-out)
];
/** Full-face windows (the complement): captions move below the chin, onto the top of the sweater, on a plate. */
const FULL = SPLITS.map((w, i) => [i ? SPLITS[i - 1]!.until : 0, w.at] as const);
const CAPTION_Y = 0.475;      // split: on the seam, inside the dark panel's bottom strip (pack band 0.45-0.56)
const CAPTION_Y_FULL = 0.66;  // full: under the chin, above the lav mic
/**
 * Full face only. The sweater is striped, and an outline alone left words like "tried to edit" only marginally legible.
 * Each page gets a plate in the panel colour (85 % opacity, see `plateScenes`), so it reads like a seam caption. The
 * outline and the lighter blue stay as a second line of defence.
 */
const CAPTION_STROKE_FULL = 0.08;
const CAPTION_ACCENT_FULL = '#8CB6FF';
const PLATE_FILL = `${T.surface}D9`;

/** Phone-size type: the kit's small sizes (26-38 px of 1920) are too small on a phone, so panel scenes scale them. */
const TYPE: Record<string, number> = { 'pn-label': 32, 'kit-small': 36, 'kit-mono': 38, 'kit-body': 46, 'kit-accent': 38, 'kit-ok': 38, 'kit-danger': 38, 'kit-title': 60, 'kit-button': 40 };
const KIT_SIZE: Record<string, number> = { 'pn-label': 26, 'kit-small': 28, 'kit-mono': 30, 'kit-body': 38, 'kit-accent': 30, 'kit-ok': 30, 'kit-danger': 30, 'kit-title': 54, 'kit-button': 36 };
function typeScale(styles: Record<string, unknown>[]): Record<string, unknown>[] {
  return styles.map((st) => {
    const base = String(st.id).replace(/-(85|70)$/, '');
    const want = TYPE[base], was = KIT_SIZE[base];
    return want && was ? { ...st, size: Math.round((st.size as number) * want / was) } : st;
  });
}
const styleSet = (layers: KitLayer[]) => {
  const used = new Set(layers.map((l) => l.style));
  return typeScale(sceneStyles(T, layers, EXTRA.filter((s) => used.has(s.id))));
};

// ---------------------------------------------------------------- styles not in the kit
const EXTRA: Record<string, unknown>[] = [
  { id: 'x-serif', font: 'serif-italic', size: 124, color: T.ink },
  { id: 'x-serif-red', font: 'serif-italic', size: 124, color: T.danger },
  { id: 'x-big-danger', font: T.fonts.strong, size: 140, color: T.danger },
  { id: 'x-big-ok', font: T.fonts.strong, size: 150, color: T.ok },
  { id: 'x-accent-l', font: T.fonts.strong, size: 46, color: T.accent }, // the flow's focus step, as large as the others
];

const text = (id: string, box: KitBox, t: string, style: string, keys: KitKey[], align: 'left' | 'center' | 'right' = 'center'): KitLayer =>
  ({ id, kind: 'text', render: 'canvas', style, text: t, ...box, align, overlap: true, keys });
const label = (id: string, y: number, t: string, at: number): KitLayer => text(id, { x: 0.5, y, w: 0.88, h: 0.026 }, t, 'pn-label', fadeIn(at), 'left');
const note = (id: string, y: number, t: string, at: number): KitLayer => text(id, { x: 0.5, y, w: 0.88, h: 0.03 }, t, 'kit-small', fadeIn(at), 'left');
const STRIP: KitBox = { x: 0.5, y: 0.05, w: 0.88, h: 0.04 };

// ---------------------------------------------------------------- slicing a window's layers into scenes
type Prop = 'o' | 's' | 'x' | 'y' | 'r';
const PROPS: Prop[] = ['o', 's', 'x', 'y', 'r'];

/** Value of `p` at time `t` from keys (linear between keys, held outside them); undefined when no key sets it. */
function valueAt(keys: KitKey[], p: Prop, t: number): number | undefined {
  const ks = keys.filter((k) => k[p] !== undefined).sort((a, b) => a.t - b.t);
  if (!ks.length) return undefined;
  if (t <= ks[0]!.t) return ks[0]![p];
  for (let i = 1; i < ks.length; i++) {
    const a = ks[i - 1]!, b = ks[i]!;
    if (t <= b.t) return a[p]! + (b[p]! - a[p]!) * (t - a.t) / (b.t - a.t || 1);
  }
  return ks[ks.length - 1]![p];
}

/** Keys moved `dt` earlier; keys that fall before 0 collapse into one key at 0 holding the state at that instant. */
function shiftKeys(keys: KitKey[], dt: number): KitKey[] {
  const fut = keys.filter((k) => k.t - dt > 1e-6).map((k) => ({ ...k, t: r3(k.t - dt) }));
  if (fut.length === keys.length) return fut;
  const now: KitKey = { t: 0 };
  for (const p of PROPS) { const v = valueAt(keys, p, dt); if (v !== undefined) now[p] = r3(v); }
  return [now, ...fut];
}

/** First scene-local time the layer can be seen (start, the first rise in opacity, a reveal). */
function visibleFrom(l: KitLayer): number {
  let v = typeof l.start === 'number' ? l.start : 0;
  const keys = (l.keys as KitKey[] | undefined)?.slice().sort((a, b) => a.t - b.t);
  if (keys?.some((k) => k.o !== undefined)) {
    const i = keys.findIndex((k) => (k.o ?? 0) > 0 && k.o !== undefined);
    if (i < 0) return Infinity;
    v = Math.max(v, i === 0 ? 0 : keys[i - 1]!.t);
  }
  const rv = l.reveal as { at: number } | undefined;
  if (rv) v = Math.max(v, rv.at);
  return v;
}

/** Keys must sit inside the layer's active span: later keys collapse into one key a frame before its end. */
function trimKeys(keys: KitKey[], span: number): KitKey[] {
  const lim = r3(span - FRAME_S);
  if (keys.every((k) => k.t <= lim)) return keys;
  const last: KitKey = { t: lim };
  for (const p of PROPS) { const v = valueAt(keys, p, lim); if (v !== undefined) last[p] = r3(v); }
  return [...keys.filter((k) => k.t < lim - 1e-6), last];
}

/** The part of a window's layers (times relative to the window) that shows between t0 and t1, re-timed to start at 0. */
function slice(layers: KitLayer[], t0: number, t1: number): KitLayer[] {
  const d = t1 - t0, out: KitLayer[] = [];
  for (const l of layers) {
    const start = typeof l.start === 'number' ? l.start : 0, end = l.end as number | undefined;
    if (end !== undefined && end <= t0 + 1e-6) continue;
    if (start >= t1 - 1e-6 || visibleFrom(l) >= t1 - 1e-6) continue;
    const n: KitLayer = { ...l };
    if (start - t0 > 1e-6) n.start = r3(start - t0); else delete n.start;
    if (end !== undefined) { if (end - t0 >= d - 1e-6) delete n.end; else n.end = r3(end - t0); }
    if (l.keys) n.keys = trimKeys(shiftKeys(l.keys as KitKey[], t0), typeof n.end === 'number' ? n.end : d);
    const rv = l.reveal as { at: number; d: number } | undefined;
    if (rv) {
      if (rv.at + rv.d <= t0 + 1e-6) delete n.reveal;
      else n.reveal = rv.at >= t0 ? { ...rv, at: r3(rv.at - t0) } : { ...rv, at: 0, d: r3(rv.at + rv.d - t0) };
    }
    const mp = l.motionPath as { keys: { t: number; p: number; e?: string }[] } | undefined;
    if (mp) n.motionPath = { ...mp, keys: mp.keys.map((k) => ({ ...k, t: r3(Math.max(0, k.t - t0)) })) };
    out.push(n);
  }
  return out;
}

/** Layers of one beat stop at the beat's end (relative to the window). */
const until = (layers: KitLayer[], end: number): KitLayer[] =>
  layers.map((l) => (typeof l.end === 'number' && l.end <= end ? l : { ...l, end: r3(end) }));

interface Window { at: number; until: number; shift: number; layers: KitLayer[]; cuts: number[]; name: string }

/** Backdrop that slides down with the picture (no black band while the speaker moves), grid lines after it lands. */
function backdrop(shift: number): KitLayer[] {
  // `bleed`: the card starts above the frame on purpose (it slides in), so the safe-area check does not apply to it.
  return panelBackdrop('bd', undefined, T, [{ t: 0, o: 1, y: -shift }, { t: 0.3, y: 0, e: 'io' }])
    .map((l) => (l.id === 'bd' ? { ...l, bleed: true } : { ...l, bleed: true, keys: [{ t: 0.3, o: 0 }, { t: 0.7, o: 0.4, e: 'out' }] }));
}

/** On the window's last scene: content fades out and the backdrop slides up with the picture (the layout ramp is 0.3 s). */
function exit(layers: KitLayer[], d: number, shift: number): KitLayer[] {
  const a = r3(d - 0.3), b = r3(d - 0.15);
  return layers.map((l) => {
    const keys = (l.keys as KitKey[] | undefined) ?? [{ t: 0, o: 1 }];
    if (l.id === 'bd') return { ...l, keys: [...keys.filter((k) => k.t < a), { t: a, y: 0 }, { t: r3(d - FRAME_S), y: r3(-shift), e: 'io' }] };
    const o = valueAt(keys, 'o', a) ?? 1;
    if (o === 0) return l;
    return { ...l, keys: [...keys.filter((k) => k.t < a), { t: a, o: r3(o) }, { t: b, o: 0, e: 'in' }] };
  });
}

/**
 * Every layer on the Canvas path. The kit leaves plain rects, polygons and badge/button labels on the ASS path; each one
 * between Canvas layers splits the scene's raster into another overlay, and a clip's render unit takes at most 16
 * concurrent (48 total) overlays, which two or three panel scenes exceed. All-Canvas makes one overlay per scene.
 */
const canvas = (layers: KitLayer[]): KitLayer[] => layers.map((l) => ({ ...l, render: 'canvas' }));

function scenes(w: Window): Record<string, unknown>[] {
  const bounds = [0, ...w.cuts.map((c) => r3(fr(c) - w.at)), r3(Math.min(w.until, DUR) - w.at)];
  const last = w.until <= DUR;
  return bounds.slice(0, -1).map((t0, i) => {
    const t1 = bounds[i + 1]!, d = r3(t1 - t0);
    let layers = slice(w.layers, t0, t1);
    if (last && i === bounds.length - 2) layers = exit(layers, d, w.shift);
    layers = canvas(layers);
    if (layers.length > 32) throw new Error(`${w.name}-${i + 1}: ${layers.length} layers (max 32)`);
    return { op: 'scene', id: `se-${w.name}-${i + 1}`, spec: { v: 1, at: r3(w.at + t0), duration: d, ratio: '9:16', styles: styleSet(layers), layers } };
  });
}

// ---------------------------------------------------------------- window 1: 4.567-17.667 (two problems, the cost, the lock-in)
function window1(): Window {
  const W = SPLITS[0]!, rel = (t: number) => r3(t - W.at);
  const title = until([
    // On screen 0.25 s after the card starts to slide in (it lands at 0.3 s), just ahead of "two major" (4.99).
    text('t-a', { x: 0.5, y: 0.19, w: 0.9, h: 0.09 }, 'Two major', 'x-serif', rise(rel(4.82), 0.4, 0.02)),
    text('t-b', { x: 0.5, y: 0.3, w: 0.9, h: 0.09 }, 'problems.', 'x-serif-red', rise(rel(5.59), 0.4, 0.02)),
  ], rel(6.9));
  // The meter starts with the chapter strip (no empty card), and lands at 56 % on "usage" (9.69-10.04).
  const meterLayers = meter('m', { x: 0.5, y: 0.255, w: 0.88, h: 0.3 }, { label: 'Session limit used · one video', from: 11, to: 56, unit: '%', at: rel(6.98), dur: 3.06 }, T);
  const lastN = meterLayers.filter((l) => /^m-n\d+$/.test(String(l.id))).at(-1)!;
  lastN.style = 'x-big-danger'; // the number lands in red: "too much"
  const cost = until([
    ...chapterStrip('c1', STRIP, 1, 'THE COST', T, rel(6.95)),
    ...meterLayers,
    note('m-note', 0.425, 'Illustration', rel(7.4)),
  ], rel(11.85));
  const rows = [
    { label: 'Claude Code', value: 92, tone: 'accent' as const, at: 13.4 },
    { label: 'Antigravity', value: 18, tone: 'danger' as const, at: 14.75 },
    { label: 'Codex', value: 22, tone: 'danger' as const, at: 15.0 },
  ];
  const rowH = 0.09, top = 0.125;
  // The three names and their empty tracks are set up with the card (12.15-12.35); each bar fills when its claim is
  // spoken ("Claude" 13.40, then the other agents). The card is never empty.
  const early = (l: KitLayer, i: number) => (/-(label|track)0$/.test(String(l.id)) ? { ...l, keys: fadeIn(rel(12.15 + 0.1 * i)) } : l);
  const lock = until([
    ...chapterStrip('c2', STRIP, 2, 'THE LOCK-IN', T, rel(11.9)),
    label('lk-h', 0.1, 'Edits videos well', rel(12.0)),
    ...rows.flatMap((r, i) => compareBars(`lk${i}`, { x: 0.5, y: r3(top + rowH * (i + 0.5)), w: 0.88, h: rowH }, [r], { at: rel(r.at), max: 100 }, T).map((l) => early(l, i))),
    note('lk-note', 0.425, 'Illustration · my experience', rel(12.3)),
  ], rel(W.until));
  // Beat cuts 6.9 and 11.85. 8.5 and 14.6 are invisible seams inside the cost and lock-in beats (4.95 s and 5.8 s): the
  // style check's static rule counts scene starts, not animation inside a scene, so a beat over 4 s gets a seam where
  // something moves anyway (the meter filling, the Antigravity bar at 14.75).
  return { at: W.at, until: W.until, shift: W.shift, name: 'w1', layers: [...backdrop(W.shift), ...title, ...cost, ...lock], cuts: [6.9, 8.5, 11.85, 14.6] };
}

// ---------------------------------------------------------------- window 2: 22.733-28.033 ("both have made my video trash")
function window2(): Window {
  const W = SPLITS[1]!, rel = (t: number) => r3(t - W.at);
  // The list starts as the card lands (23.0) and is complete by "antigravity" (24.09) + 0.4 s.
  const items = [['Captions', 23.0], ['Motion graphics', 23.5], ['Sound design', 24.0], ['Colour', 24.5]] as const;
  return {
    // One invisible seam on the last ✗ (24.5): the beat is 5.3 s and the style check only counts scene starts.
    at: W.at, until: W.until, shift: W.shift, name: 'w2', cuts: [24.5],
    layers: [
      ...backdrop(W.shift),
      ...chapterStrip('c2', STRIP, 2, 'THE LOCK-IN', T, 0.3),
      label('ck-h', 0.105, 'Antigravity · Codex output', 0.27),
      ...checklist('ck', { x: 0.5, y: 0.275, w: 0.88, h: 0.28 }, items.map(([l, at]) => ({ label: l, ok: false, at: rel(at) })), T),
    ],
  };
}

// ---------------------------------------------------------------- the FRAME reveal: 33.3-36.3 (full face, a card above the head)
function revealScene(): Record<string, unknown> {
  const at = 33.3, rel = (t: number) => r3(t - at), end = SPLITS[2]!.at;
  const layers: KitLayer[] = canvas([
    { id: 'fr-card', kind: 'rrect', x: 0.5, y: 0.12, w: 0.84, h: 0.17, radius: T.radius ?? 22, fill: T.surface, strokeColor: T.line, strokeWidth: 2, overlap: true, keys: pop(rel(33.32)) },
    text('fr-name', { x: 0.5, y: 0.093, w: 0.8, h: 0.1 }, 'FRAME', 'pn-big', pop(rel(33.38))),
    ...uiBadge('fr-free', { x: 0.35, y: 0.168, w: 0.2, h: 0.042 }, 'Free', 'ok', T, pop(rel(34.29))),
    ...uiBadge('fr-open', { x: 0.62, y: 0.168, w: 0.3, h: 0.042 }, 'Open source', 'accent', T, pop(rel(34.6))),
  ]);
  return { op: 'scene', id: 'se-reveal', spec: { v: 1, at, duration: r3(end - at), ratio: '9:16', styles: styleSet(layers), layers } };
}

// ---------------------------------------------------------------- window 3: 36.3-45.533 (how it works, -36%, 39 skills)
function window3(): Window {
  const W = SPLITS[2]!, rel = (t: number) => r3(t - W.at);
  const how = until(flow('fl', { x: 0.5, y: 0.27, w: 0.88, h: 0.32 }, ['Your AI agent', 'FRAME', 'Pro edit'], { at: rel(36.55), stagger: 0.4, focus: 1 }, T)
    .map((l) => (l.id === 'fl-text1' ? { ...l, style: 'x-accent-l' } : l)), rel(38.95));
  const fix = until([
    label('fx-h', 0.105, 'Token usage · same edit', rel(39.0)),
    ...compareBars('fx0', { x: 0.5, y: 0.1675, w: 0.88, h: 0.075 }, [{ label: 'Without FRAME', value: 100, tone: 'danger' }], { at: rel(39.15), max: 100, suffix: '%' }, T),
    ...compareBars('fx1', { x: 0.5, y: 0.2425, w: 0.88, h: 0.075 }, [{ label: 'With FRAME', value: 64, tone: 'ok' }], { at: rel(39.85), max: 100, suffix: '%' }, T),
    text('fx-up', { x: 0.5, y: 0.3, w: 0.88, h: 0.026 }, 'Up to', 'pn-label', fadeIn(rel(41.0))),
    text('fx-pct', { x: 0.5, y: 0.38, w: 0.7, h: 0.115 }, '−36%', 'x-big-ok', pop(rel(41.25), 0.3)),
  ], rel(42.7));
  const skills = countUp('sk', { x: 0.5, y: 0.265, w: 0.88, h: 0.32 }, { value: 39, label: 'total skills', at: rel(42.75), dur: 0.35, chips: ['cuts', 'captions', 'audio', 'colour', 'motion', 'restore'] }, T);
  return {
    // Beat cuts 38.95 and 42.7. 43.15 is an invisible seam after the count-up: its number frames plus the chips are 34
    // layers in one scene (max 32), and the frames are gone once the count lands at 43.1.
    at: W.at, until: W.until, shift: W.shift, name: 'w3', cuts: [38.95, 42.7, 43.15],
    layers: [...backdrop(W.shift), ...chapterStrip('c3', STRIP, 3, 'THE FIX', T, 0.3), ...how, ...fix, ...skills],
  };
}

// ---------------------------------------------------------------- window 4: 49.633-62.5 (not only Claude any more, the CTA)
function window4(): Window {
  const W = SPLITS[3]!, rel = (t: number) => r3(t - W.at);
  const ba = until([
    ...chapterStrip('c3', STRIP, 3, 'THE FIX', T, 0.3),
    // The strike line is sized for kit-body at 38 px; the before line is drawn at TYPE['kit-body'].
    ...beforeAfter('ba', { x: 0.5, y: 0.27, w: 0.88, h: 0.32 }, 'Claude Code only', 'Antigravity or Codex + FRAME', { at: rel(49.95), strikeAt: rel(51.5), afterAt: rel(53.8) }, T)
      .map((l) => (l.id === 'ba-strike' ? { ...l, w: r3(Math.min(0.88, ((l.w as number) - 0.03) * TYPE['kit-body']! / KIT_SIZE['kit-body']! + 0.03)) } : l))
      // The kit ramps the old line's dimming from its fade-in to the strike and dims to 0.55 of an already muted grey:
      // hold it at full until the strike, then dim only to 0.8 so the struck words stay legible.
      .map((l) => (l.id === 'ba-before' ? { ...l, keys: [...(l.keys as KitKey[]).filter((k) => k.o !== 0.55), { t: rel(51.5), o: 1 }, { t: rel(51.85), o: 0.8 }] } : l)),
  ], rel(56.75));
  const ctaBox: KitBox = { x: 0.5, y: 0.26, w: 0.88, h: 0.34 };
  const cta = socialCta('cta', ctaBox, { brand: 'FRAME', tagline: 'Free · open source', comment: 'FRAME', at: rel(56.8), saveAt: rel(61.55) }, T);
  const bw = ctaBox.w * 0.44, saveX = r3(ctaBox.x + bw / 2 + 0.01), saveY = r3(ctaBox.y - ctaBox.h / 2 + ctaBox.h * 0.88);
  const cursor = uiCursor('cur', [0.86, 0.3], [saveX + 0.11, saveY + 0.018], rel(60.75), rel(61.5), T, { size: 0.045 });
  // Beat cut 56.75. 53.0 and 59.2 are invisible seams inside the before/after (7.1 s) and the CTA (5.75 s), for the
  // style check's static rule (it counts scene starts only).
  return { at: W.at, until: W.until, shift: W.shift, name: 'w4', cuts: [53.0, 56.75, 59.2], layers: [...backdrop(W.shift), ...ba, ...cta, ...cursor] };
}

// ---------------------------------------------------------------- caption plates (full-face windows)
/**
 * One plate behind each caption page that starts in a full-face window, sized to the page's text and timed to the
 * page. The pages come from FRAME's own pagination (`captionScenes`) on the timeline as the caption ops leave it, so
 * the plates match what the render draws. One scene per window, under the captions (scene z 10, captions z 90).
 */
async function plateScenes(capOps: Record<string, unknown>[]): Promise<Record<string, unknown>[]> {
  const assets: Record<string, { dur: number; kind: string }> = {};
  for (const a of await project.assets()) assets[a.id] = { dur: a.dur, kind: a.kind };
  const transcripts = await transcriptsFor(project, tl.clips.map((c) => c.src));
  const capTl: Timeline = applyOps(tl, capOps, { transcripts, assets }).tl;
  const { w: W, h: H } = capTl.settings;
  const L = captionLayout(capTl.captions, W, H), size = Math.round(L.size);
  // Lay each page out the way the Canvas renderer does (vector.ts): the caption face drawn bold, *emphasis* words in the
  // emphasis face, wrapped inside the caption box (max width plus 0.6 em, 2 lines max).
  const base = resolveFont(capTl.captions.font ?? 'heavy'), accent = resolveFont(capTl.captions.emphasisFont ?? capTl.captions.font ?? 'heavy');
  ensureCanvasFont(base.name, base.file);
  ensureCanvasFont(accent.name, accent.file);
  const ctx = canvasModule().createCanvas(1, 1).getContext('2d');
  const baseCss = `700 ${size}px "${base.name}"`, accentCss = `${size}px "${accent.name}"`;
  const lay = (text: string) => {
    const { plain, accentRanges } = parseAccentMarkup(text);
    const emph = new Set(accentRanges.flatMap(([a, b]) => plain.slice(a, b).split(/\s+/).filter(Boolean)));
    const measureText = (str: string) => {
      let width = 0;
      for (const part of str.split(/(\s+)/)) { ctx.font = emph.has(part) ? accentCss : baseCss; width += ctx.measureText(part).width; }
      return { width };
    };
    const lines = wrapMeasuredText({ measureText } as unknown as Parameters<typeof wrapMeasuredText>[0], plain, L.maxWidthPx + L.size * 0.6, 2);
    return { lines: lines.length, width: Math.max(...lines.map((l) => measureText(l).width)) };
  };
  const pages = captionScenes(capTl, timelineWords(capTl, transcripts, placeClips(capTl)), duration(capTl))
    .flatMap((sc) => (sc.spec.layers as unknown as { start?: number; end?: number; text: string }[])
      .map((l) => ({ s: r3(Number(sc.spec.at) + (l.start ?? 0)), e: r3(Number(sc.spec.at) + (l.end ?? sc.spec.duration)), text: l.text })))
    .sort((a, b) => a.s - b.s);
  // The plate keeps 0.38 em of air left and right, 0.2 em above and below.
  const padX = size * 0.38, padY = size * 0.2, lineH = size * 1.22;
  return FULL.flatMap(([from, to], wi) => {
    const at = fr(from), d = r3(Math.min(to, DUR) - at);
    const mine = pages.filter((p) => p.s >= from && p.s < to);
    if (!mine.length) return [];
    const layers: KitLayer[] = mine.map((p, k) => {
      const { lines, width: tw } = lay(p.text);
      const s0 = r3(Math.max(0, p.s - at)), s1 = r3(Math.min(d, p.e - at));
      // Back-to-back pages swap plates on the same frame (no dip); a plate after a pause fades in, one before a pause out.
      // Keys are relative to the layer's start; the span ends a frame before its `end`.
      const joinedBefore = k > 0 && Math.abs(mine[k - 1]!.e - p.s) < 0.02;
      const joinedAfter = k < mine.length - 1 && Math.abs(mine[k + 1]!.s - p.e) < 0.02;
      const span = r3(s1 - s0);
      const keys: KitKey[] = joinedBefore || span < 0.3 ? [{ t: 0, o: 1 }] : [{ t: 0, o: 0 }, { t: 0.12, o: 1, e: 'out' }];
      if (!joinedAfter && span >= 0.45) keys.push({ t: r3(span - 0.15), o: 1 }, { t: r3(span - FRAME_S), o: 0 });
      return {
        id: `pl${k}`, kind: 'rrect', render: 'canvas', x: 0.5, y: CAPTION_Y_FULL,
        w: r3(Math.min(0.94, (tw + padX * 2) / W)), h: r3((lines * lineH + padY * 2) / H),
        radius: Math.round(L.size * 0.28), fill: PLATE_FILL, overlap: true, ...(s0 > 0 && { start: s0 }), end: s1, keys,
      };
    });
    return [{ op: 'scene', id: `se-plate-${wi + 1}`, spec: { v: 1, at, duration: d, ratio: '9:16', styles: styleSet(layers), layers } }];
  });
}

// ---------------------------------------------------------------- the batch
const project = await openProject(path.resolve(dir), false);
const tl = await project.timeline();
const ops: Record<string, unknown>[] = [];

// 1. Old look out (keeps clips, the caption `fix` list and clip fx such as the 28.34 punch).
for (const s of tl.scenes ?? []) ops.push({ op: 'remove', id: s.id });
for (const g of tl.gfx) ops.push({ op: 'remove', id: g.id });
for (const s of tl.sfx) ops.push({ op: 'remove', id: s.id });

// 2. The pack's look, then this reel's caption decisions (kept apart: the caption plates are sized from them).
const capOps: Record<string, unknown>[] = [...stylePackOps(pack)];
// The same word corrections without punctuation in the replacement: a fix keeps the word's own trailing punctuation
// and later fixes match the result again, so "codecs." -> "Codex." showed as "Codex,.." and "frame." as "FRAME..".
const FIXES: [string, string][] = [['codecs.', 'Codex'], ['codex,', 'Codex'], ['frame.', 'FRAME']];
for (const [find, replace] of FIXES) if (tl.captions.fix.some(([f, r]) => f === find && r !== replace)) capOps.push({ op: 'fix', find, replace });
const RED = T.danger, GREEN = T.ok;
capOps.push({
  op: 'captions', y: CAPTION_Y,
  // Colour means something: blue (the pack accent) = names, red = the problem, green = the gain. No active-word
  // highlight: with `highlight: color` every spoken word turns blue and blue stops meaning "a name".
  highlight: 'none',
  emphasisWords: ['professional', 'professionally', 'problems', 'token', 'Claude', 'Antigravity', 'Codex', 'trash', 'FRAME', '36%', '39', 'decrease', 'save'],
  ranges: [
    ...FULL.map(([from, to]) => ({ from, to, y: CAPTION_Y_FULL, stroke: CAPTION_STROKE_FULL, accent: CAPTION_ACCENT_FULL })),
    { from: SPLITS[0]!.at, to: fr(11.85), accent: RED }, // two major problems, too much token usage
    { from: fr(25.95), to: SPLITS[1]!.until, accent: RED },  // made my video trash
    { from: fr(38.95), to: fr(44.5), accent: GREEN },     // decrease, 36%, 39
  ].sort((a, b) => a.from - b.from),
});
ops.push(...capOps);

// 3. Layout: clear, then the split windows; a small punch-in on "professional" so the hook is not static.
ops.push({ op: 'layout', kind: 'full', at: 0, until: 63 });
for (const s of SPLITS) ops.push({ op: 'layout', kind: 'split', at: s.at, until: s.until, shift: s.shift, ease: 0.3 });
const hasPunch = (at: number) => placeClips(tl).some((p) => at >= p.start && at < p.start + p.dur
  && (p.clip.fx ?? []).some((f) => f.type === 'kf' && f.tag !== 'layout' && Math.abs((f.keys?.[0]?.t ?? -9) + p.start - at) < 0.05));
if (!hasPunch(1.33)) ops.push({ op: 'punch', at: 1.33, to: 1.08, d: 2.1 });   // "professional"
if (!hasPunch(47.53)) ops.push({ op: 'punch', at: 47.53, to: 1.08, d: 1.3 }); // "professionally like Claude do" (full face, 4.1 s)

// 4. Scenes: 16 panel scenes for 10 beats (each window's `cuts` says which are beats and which are invisible seams),
// then the caption plates of the 4 full-face windows.
ops.push(...scenes(window1()), ...scenes(window2()), revealScene(), ...scenes(window3()), ...scenes(window4()), ...(await plateScenes(capOps)));

// 5. Sound: whoosh as the panel arrives, pop on a new panel, ding on the two numbers, click on Save. 13 sfx (pack max 14/min).
const sfx: [string, number][] = [
  ['whoosh', SPLITS[0]!.at], ['pop', 6.95], ['pop', 11.9], ['whoosh', SPLITS[1]!.at], ['swoosh', 28.34], ['pop', 33.36],
  ['whoosh', SPLITS[2]!.at], ['pop', 39.0], ['ding', 41.28], ['ding', 43.08], ['whoosh', SPLITS[3]!.at], ['pop', 56.82], ['click', 61.55],
];
for (const [kind, at] of sfx) ops.push({ op: 'sfx', kind, at });

const out = path.join(path.resolve(dir), 'ops.json');
writeFileSync(out, JSON.stringify(ops));
console.log(JSON.stringify({ ops: ops.length, scenes: ops.filter((o) => o.op === 'scene').length, bytes: JSON.stringify(ops).length, out }));
if (apply || dry) console.log(JSON.stringify(await edit({ project: path.resolve(dir), detail: 'minimal' }, { ops, dryRun: dry, note: 'story-explainer look (examples/story-explainer/build.ts)' })));

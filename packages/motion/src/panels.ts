/**
 * Data panels for the "story explainer" style: dark UI cards that ACT OUT a claim (a meter filling, bars growing, a line struck
 * through, a flow lighting up, a number counting, a checklist ticking, a Save button flipping to "Saved") instead of repeating
 * the spoken words as text. Like kit.ts they expand to ordinary Visual Scene layers; geometry is in frame fractions of a 9:16
 * frame (centre x/y, size w/h), key times are scene-local seconds, and every id is prefixed with the `id` you pass.
 *
 * Scenes using these take their `styles` from `sceneStyles(theme, layers, extra)`, which keeps only the styles the layers use (the kit and panel styles together fill the scene's style cap). Text is measured with the same canvas
 * metrics the scene validator uses and shrinks (85%, then 70%, never lower) to fit; text that still clips throws `E_INPUT`.
 */
import { FrameError, SCENE_STYLE_CAP } from '../../core/src/index.ts';
import { canvasModule } from './vector.ts';
import { resolveFont } from './fonts.ts';
import { kitStyles, pop, fadeIn, rise, seq, uiButton, uiBadge, type KitBox, type KitKey, type KitLayer, type KitTheme, type KitTone } from './kit.ts';

const FW = 1080, FH = 1920;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const L = (o: KitLayer): KitLayer => ({ overlap: true, ...o });
const SHRINKABLE = ['kit-small', 'kit-body', 'kit-mono', 'kit-title', 'kit-accent', 'pn-big', 'pn-label'] as const;
const SHRINK = [85, 70]; // two steps keep every panel style within the scene's 24-style cap

type StyleDef = { id: string; font: string; size: number; upper?: boolean; tracking?: number };

/** Extra text styles the panels use: a big number, a small mono label, and 85/70% variants of every style the panels fit. */
export function panelStyles(t: KitTheme): Record<string, unknown>[] {
  const own = [
    { id: 'pn-big', font: t.fonts.strong, size: 140, color: t.ink },
    { id: 'pn-label', font: t.fonts.mono, size: 26, color: t.accent, upper: true, tracking: 0.08 },
  ];
  const all = [...(kitStyles(t) as { id: string; size: number }[]), ...own];
  const shrunk = SHRINKABLE.flatMap((id) => {
    const b = all.find((x) => x.id === id)!;
    return SHRINK.map((pct) => ({ ...b, id: `${id}-${pct}`, size: Math.round(b.size * pct / 100) }));
  });
  return [...own, ...shrunk];
}

/** Measure one line of `text`; same metrics and tolerance as the scene validator's text-clipping check. */
function measure(t: KitTheme, text: string, st: StyleDef): { w: number; h: number } {
  const font = resolveFont(st.font);
  const { createCanvas, GlobalFonts } = canvasModule();
  if (font.file) GlobalFonts.registerFromPath(font.file, font.name);
  const ctx = createCanvas(1, 1).getContext('2d');
  const bold = st.font !== 'regular' && st.font !== 'mono';
  ctx.font = `${bold ? '700 ' : ''}${st.size}px "${font.name}"`;
  if (st.tracking && 'letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${st.tracking}em`;
  const m = ctx.measureText(st.upper ? text.toLocaleUpperCase() : text);
  return { w: Math.ceil(Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight)), h: Math.ceil(Math.max(st.size, m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) };
}

/** The largest variant of `base` (100%, then 85/70%) whose single line fits the box; throws E_INPUT with the needed size if none does. */
function fit(t: KitTheme, text: string, base: string, box: KitBox, what: string, extra: StyleDef[] = []): { style: string; width: number } {
  const all = [...kitStyles(t), ...panelStyles(t), ...extra] as StyleDef[];
  const variants = (SHRINKABLE as readonly string[]).includes(base) ? [base, ...SHRINK.map((p) => `${base}-${p}`)] : [base];
  const bw = box.w * FW, bh = box.h * FH;
  let need = { w: 0, h: 0 }, last = 0;
  for (const id of variants) {
    const st = all.find((s) => s.id === id)!;
    need = measure(t, text, st); last = st.size;
    if (need.w <= bw && need.h <= bh) return { style: id, width: need.w };
  }
  const shown = text.length > 28 ? `${text.slice(0, 28)}...` : text;
  throw new FrameError('E_INPUT', `${what}: "${shown}" clips its box even at ${last} px (${variants.length > 1 ? 'the 70% floor' : 'no smaller size is available'}). It needs about w ${Math.ceil(need.w / FW * 1000) / 1000} × h ${Math.ceil(need.h / FH * 1000) / 1000} (${need.w}×${need.h} px); the box is w ${r3(box.w)} × h ${r3(box.h)}. Shorten the text or enlarge the box`);
}

interface TextOpts { keys?: KitKey[]; align?: 'left' | 'center' | 'right'; start?: number; end?: number; style?: string; /** Style definitions beyond the kit's (a scene's own big or serif styles), so they can be measured too. */ extra?: Record<string, unknown>[] }
/** A fitted single-line text layer. `o.style` overrides the base style (still shrinks when that style allows it). */
export function panelText(t: KitTheme, id: string, box: KitBox, text: string, base: string, o: TextOpts = {}): KitLayer {
  return txt(t, id, box, text, base, o);
}
function txt(t: KitTheme, id: string, box: KitBox, text: string, base: string, o: TextOpts = {}): KitLayer {
  const f = fit(t, text, o.style ?? base, box, id, (o.extra ?? []) as StyleDef[]);
  return L({ id, kind: 'text', render: 'canvas', style: f.style, text, ...box, align: o.align ?? 'center',
    ...(o.start !== undefined && { start: r3(o.start) }), ...(o.end !== undefined && { end: r3(o.end) }), ...(o.keys && { keys: o.keys }) });
}

const tail = (n: number, max: number, what: string) => { if (n > max) throw new FrameError('E_INPUT', `${what}: at most ${max} items fit one panel, got ${n}`); };

/** Distinct displayed values on the way from `from` to `to` (eased out), at most `max` of them; both ends are exact. */
function stepValues(from: number, to: number, max = 12): number[] {
  const dec = Number.isInteger(from) && Number.isInteger(to) ? 0 : 1;
  const n = Math.min(max, Math.max(2, Math.round(Math.abs(to - from)) + 1));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = 1 - (1 - i / (n - 1)) ** 3;
    const v = i === 0 ? from : i === n - 1 ? to : Number((from + (to - from) * p).toFixed(dec));
    if (!out.length || out[out.length - 1] !== v) out.push(v);
  }
  return out;
}

/** One text layer per value; each is visible from its step time until the next one starts (the last stays). */
function countLayers(t: KitTheme, id: string, box: KitBox, values: number[], text: (v: number) => string, at: number, dur: number): KitLayer[] {
  const n = values.length;
  const startOf = (i: number) => at + (n > 1 ? dur * i / (n - 1) : 0);
  return values.map((v, i) => txt(t, `${id}-n${i}`, box, text(v), 'pn-big', { start: startOf(i), ...(i < n - 1 && { end: startOf(i + 1) }) }));
}

/** A full-width dark card for the split area, with faint grid lines. */
export function panelBackdrop(id: string, box: KitBox = { x: 0.5, y: 0.25, w: 1, h: 0.5 }, t: KitTheme, keys: KitKey[] = fadeIn(0)): KitLayer[] {
  const top = box.y - box.h / 2, left = box.x - box.w / 2;
  const faint: KitKey[] = [{ t: 0, o: 0 }, { t: 0.4, o: 0.4, e: 'out' }];
  const out: KitLayer[] = [L({ id, kind: 'rect', ...box, fill: t.surface, strokeColor: t.line, strokeWidth: 2, keys })];
  for (let i = 1; i <= 4; i++) out.push(L({ id: `${id}-h${i}`, kind: 'rect', x: box.x, y: r3(top + box.h * i / 5), w: box.w, h: 0.0012, fill: t.line, keys: faint }));
  for (let i = 1; i <= 3; i++) out.push(L({ id: `${id}-v${i}`, kind: 'rect', x: r3(left + box.w * i / 4), y: box.y, w: 0.002, h: box.h, fill: t.line, keys: faint }));
  return out;
}

/** "01 THE COST" in small mono caps with a progress line under it. */
export function chapterStrip(id: string, box: KitBox, n: number, label: string, t: KitTheme, at = 0): KitLayer[] {
  const line = box.h * 0.12;
  const text = `${String(n).padStart(2, '0')}  ${label}`;
  return [
    txt(t, `${id}-label`, { x: box.x, y: box.y - box.h * 0.1, w: box.w, h: box.h * 0.7 }, text, 'pn-label', { align: 'left', keys: fadeIn(at) }),
    L({ id: `${id}-track`, kind: 'rect', x: box.x, y: box.y + box.h * 0.4, w: box.w, h: line, fill: t.line, keys: fadeIn(at) }),
    L({ id: `${id}-bar`, kind: 'rect', x: r3(box.x - box.w / 2 + box.w * Math.min(1, Math.max(0.1, n / 6)) / 2), y: box.y + box.h * 0.4, w: r3(box.w * Math.min(1, Math.max(0.1, n / 6))), h: line, fill: t.accent,
      reveal: { from: 'left', at, d: 0.7, e: 'out' } }),
  ];
}

/** A big number counting from → to and a segmented bar filling in step; segments past 70% of max turn to the danger colour. */
export function meter(id: string, box: KitBox, o: { label: string; from: number; to: number; unit?: string; at: number; dur: number; max?: number; segments?: number }, t: KitTheme): KitLayer[] {
  const max = o.max ?? 100, n = o.segments ?? 10, top = box.y - box.h / 2;
  const barW = box.w * 0.9, gap = 0.006, segW = (barW - gap * (n - 1)) / n, barY = top + box.h * 0.82, barH = Math.min(0.04, box.h * 0.14);
  const out: KitLayer[] = [txt(t, `${id}-label`, { x: box.x, y: top + box.h * 0.1, w: barW, h: box.h * 0.14 }, o.label, 'pn-label', { align: 'left', keys: fadeIn(o.at) })];
  out.push(...countLayers(t, id, { x: box.x, y: top + box.h * 0.45, w: barW, h: box.h * 0.4 }, stepValues(o.from, o.to), (v) => `${v}${o.unit ?? ''}`, o.at, o.dur));
  out.push(L({ id: `${id}-track`, kind: 'rrect', x: box.x, y: barY, w: barW + 0.01, h: barH + 0.008, radius: 14, fill: t.line, keys: fadeIn(o.at) }));
  const span = o.to - o.from;
  for (let k = 0; k < n; k++) {
    if ((k + 0.5) / n * max > o.to) break;
    const reach = (k + 1) / n * max, when = o.at + o.dur * Math.min(1, Math.max(0, span ? (reach - o.from) / span : 0));
    out.push(L({ id: `${id}-seg${k}`, kind: 'rrect', x: r3(box.x - barW / 2 + segW / 2 + k * (segW + gap)), y: barY, w: r3(segW), h: barH, radius: 8,
      fill: (k + 1) / n > 0.7 ? t.danger : t.accent, keys: fadeIn(when, 0.15) }));
  }
  return out;
}

/** Horizontal bars growing in from the left, longest = `max` (default the largest value). Bar `i` is the layer `${id}-bar${i}`. */
export function compareBars(id: string, box: KitBox, rows: { label: string; value: number; tone?: KitTone; at?: number }[], o: { at: number; stagger?: number; max?: number; suffix?: string; values?: boolean }, t: KitTheme): KitLayer[] {
  tail(rows.length, 8, `${id}: compareBars`);
  const max = o.max ?? Math.max(...rows.map((r) => r.value), 1), rowH = box.h / rows.length, top = box.y - box.h / 2;
  const trackW = box.w, barH = Math.min(0.03, rowH * 0.3), left = box.x - box.w / 2;
  return rows.flatMap((r, i) => {
    const at = r.at ?? o.at + i * (o.stagger ?? 0.18), y0 = top + rowH * i, barY = y0 + rowH * 0.72, w = Math.max(0.004, trackW * Math.min(1, r.value / max));
    const valueText = `${r.value}${o.suffix ?? ''}`;
    return [
      txt(t, `${id}-label${i}`, { x: r3(left + box.w * 0.39), y: r3(y0 + rowH * 0.28), w: r3(box.w * 0.78), h: r3(Math.max(0.02, rowH * 0.4)) }, r.label, 'kit-small', { align: 'left', keys: fadeIn(at) }),
      // `values: false` draws the bars alone: a contrast with no figure the speaker did not give.
      ...(o.values === false ? [] : [txt(t, `${id}-value${i}`, { x: r3(left + box.w * 0.89), y: r3(y0 + rowH * 0.28), w: r3(box.w * 0.22), h: r3(Math.max(0.02, rowH * 0.4)) }, valueText, 'kit-mono', { align: 'right', keys: fadeIn(at + 0.3) })]),
      L({ id: `${id}-track${i}`, kind: 'rrect', x: box.x, y: r3(barY), w: trackW, h: r3(barH), radius: 14, fill: t.line, keys: fadeIn(at) }),
      L({ id: `${id}-bar${i}`, kind: 'rrect', x: r3(left + w / 2), y: r3(barY), w: r3(w), h: r3(barH), radius: 14, fill: t[r.tone ?? 'accent'], reveal: { from: 'left', at: r3(at), d: 0.6, e: 'out' } }),
    ];
  });
}

/** The old line struck through, then the new line pops in below it. */
export function beforeAfter(id: string, box: KitBox, before: string, after: string, o: { at: number; strikeAt: number; afterAt: number }, t: KitTheme): KitLayer[] {
  const top = box.y - box.h / 2, cell = (cy: number): KitBox => ({ x: box.x, y: r3(cy), w: box.w, h: r3(box.h * 0.22) });
  const b = fit(t, before, 'kit-body', cell(0), `${id}-before`);
  const lineBox = { x: box.x, y: top + box.h * 0.3, w: r3(Math.min(box.w, b.width / FW + 0.03)), h: 0.005 };
  return [
    txt(t, `${id}-tag0`, { x: box.x, y: top + box.h * 0.1, w: box.w, h: box.h * 0.12 }, 'BEFORE', 'pn-label', { keys: fadeIn(o.at) }),
    txt(t, `${id}-before`, cell(top + box.h * 0.3), before, 'kit-body', { keys: seq(fadeIn(o.at), [{ t: r3(o.strikeAt + 0.35), o: 0.55 }]) }),
    L({ id: `${id}-strike`, kind: 'rect', ...lineBox, fill: t.danger, reveal: { from: 'left', at: r3(o.strikeAt), d: 0.35, e: 'out' } }),
    txt(t, `${id}-tag1`, { x: box.x, y: top + box.h * 0.58, w: box.w, h: box.h * 0.12 }, 'AFTER', 'pn-label', { keys: seq([{ t: 0, o: 0 }], pop(o.afterAt)) }),
    txt(t, `${id}-after`, cell(top + box.h * 0.78), after, 'kit-title', { keys: seq([{ t: 0, o: 0 }], pop(o.afterAt)) }),
  ];
}

/** Steps stacked top to bottom and joined by arrows, appearing in turn; `focus` (an index) is drawn in the accent colour. */
export function flow(id: string, box: KitBox, steps: string[], o: { at: number; stagger?: number; focus?: number }, t: KitTheme): KitLayer[] {
  tail(steps.length, 6, `${id}: flow`);
  const n = steps.length, top = box.y - box.h / 2, cellH = box.h / n, nodeH = cellH * 0.66;
  return steps.flatMap((s, i) => {
    const at = o.at + i * (o.stagger ?? 0.25), cy = top + cellH * (i + 0.5), on = i === o.focus;
    const layers = [
      L({ id: `${id}-node${i}`, kind: 'rrect', x: box.x, y: r3(cy), w: r3(box.w * 0.8), h: r3(nodeH), radius: 26, fill: on ? `${t.accent}33` : t.surface, strokeColor: on ? t.accent : t.line, strokeWidth: on ? 4 : 3, keys: seq(rise(at, 0.35, 0.02)) }),
      txt(t, `${id}-text${i}`, { x: box.x, y: r3(cy), w: r3(box.w * 0.74), h: r3(nodeH * 0.7) }, s, on ? 'kit-accent' : 'kit-body', { keys: rise(at, 0.35, 0.02) }),
    ];
    if (i < n - 1) layers.push(L({ id: `${id}-arrow${i}`, kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 1 }], x: box.x, y: r3(cy + cellH / 2), w: 0.04, h: r3(Math.min(0.014, cellH * 0.2)), fill: t.muted, keys: fadeIn(at + 0.3) }));
    return layers;
  });
}

/** A big number counting up to `value`, its label, and up to 6 chips. */
export function countUp(id: string, box: KitBox, o: { value: number; label: string; at: number; dur?: number; prefix?: string; suffix?: string; chips?: string[] }, t: KitTheme): KitLayer[] {
  const chips = o.chips ?? [];
  tail(chips.length, 6, `${id}: countUp chips`);
  const top = box.y - box.h / 2, fmt = (v: number) => `${o.prefix ?? ''}${v.toLocaleString('en-US')}${o.suffix ?? ''}`;
  const out = countLayers(t, id, { x: box.x, y: top + box.h * (chips.length ? 0.28 : 0.4), w: box.w * 0.9, h: box.h * 0.4 }, stepValues(0, o.value), fmt, o.at, o.dur ?? 1.4);
  out.push(txt(t, `${id}-label`, { x: box.x, y: top + box.h * (chips.length ? 0.56 : 0.72), w: box.w * 0.9, h: box.h * 0.12 }, o.label, 'kit-body', { keys: fadeIn(o.at + (o.dur ?? 1.4) * 0.5) }));
  const cw = box.w * 0.29, ch = Math.min(0.04, box.h * 0.14);
  chips.forEach((c, i) => {
    const col = i % 3, row = Math.floor(i / 3), cb = { x: r3(box.x + (col - 1) * box.w * 0.31), y: r3(top + box.h * (0.76 + row * 0.2)), w: r3(cw), h: r3(ch) };
    fit(t, c, 'kit-accent', { ...cb, w: cb.w * 0.9, h: cb.h * 0.7 }, `${id}-chip${i}`);
    out.push(...uiBadge(`${id}-chip${i}`, cb, c, 'accent', t, pop(o.at + (o.dur ?? 1.4) + i * 0.12)));
  });
  return out;
}

/** A ✓ or ✗ (drawn as paths, no font glyph needed) and a label per row, each row appearing at its own time. */
export function checklist(id: string, box: KitBox, items: { label: string; ok: boolean; at: number }[], t: KitTheme): KitLayer[] {
  tail(items.length, 8, `${id}: checklist`);
  const rowH = box.h / items.length, top = box.y - box.h / 2, left = box.x - box.w / 2, icon = Math.min(0.05, rowH * 0.6);
  return items.flatMap((it, i) => {
    const cy = top + rowH * (i + 0.5), keys = seq([{ t: 0, o: 0 }], pop(it.at));
    return [
      L({ id: `${id}-mark${i}`, kind: 'path', d: it.ok ? 'M 0.1 0.55 L 0.4 0.85 L 0.9 0.2' : 'M 0.15 0.15 L 0.85 0.85 M 0.85 0.15 L 0.15 0.85', view: { w: 1, h: 1 },
        x: r3(left + icon / 2 * 0.6 + 0.02), y: r3(cy), w: r3(icon * FH / FW), h: r3(icon), color: it.ok ? t.ok : t.danger, stroke: 9, keys }),
      txt(t, `${id}-label${i}`, { x: r3(left + box.w * 0.57), y: r3(cy), w: r3(box.w * 0.8), h: r3(Math.max(0.03, rowH * 0.7)) }, it.label, 'kit-body', { align: 'left', keys: fadeIn(it.at + 0.1) }),
    ];
  });
}

/** A social card: brand, tagline, a comment field with a typed comment, a Following button and a Save button that flips to "Saved". */
export function socialCta(id: string, box: KitBox, o: { brand: string; tagline: string; comment: string; saveAt: number; at: number }, t: KitTheme): KitLayer[] {
  const top = box.y - box.h / 2, bh = Math.min(0.055, box.h * 0.16), by = top + box.h * 0.88, bw = box.w * 0.44;
  const field: KitBox = { x: box.x, y: top + box.h * 0.58, w: box.w * 0.9, h: Math.min(0.06, box.h * 0.18) };
  const saveKeys = seq([{ t: 0, o: 0 }], pop(o.at + 0.5)), savedKeys = seq([{ t: 0, o: 0 }], pop(o.saveAt, 0.28));
  const saveGone = seq(saveKeys, [{ t: r3(o.saveAt), o: 1 }, { t: r3(o.saveAt + 0.15), o: 0 }]);
  return [
    txt(t, `${id}-brand`, { x: box.x, y: top + box.h * 0.1, w: box.w * 0.9, h: box.h * 0.12 }, o.brand, 'pn-label', { keys: fadeIn(o.at) }),
    txt(t, `${id}-tagline`, { x: box.x, y: top + box.h * 0.3, w: box.w * 0.9, h: box.h * 0.2 }, o.tagline, 'kit-title', { keys: rise(o.at + 0.1) }),
    L({ id: `${id}-field`, kind: 'rrect', ...field, radius: 30, fill: t.surface, strokeColor: t.line, strokeWidth: 3, keys: fadeIn(o.at + 0.3) }),
    txt(t, `${id}-comment`, { ...field, x: r3(field.x + 0.02), w: r3(field.w * 0.86), h: r3(field.h * 0.7) }, o.comment, 'kit-body', { align: 'left', keys: fadeIn(o.at + 0.5) }),
    ...uiButton(`${id}-follow`, { x: r3(box.x - bw / 2 - 0.01), y: r3(by), w: r3(bw), h: r3(bh) }, 'Following', t, { keys: seq([{ t: 0, o: 0 }], pop(o.at + 0.4)) }),
    ...uiButton(`${id}-save`, { x: r3(box.x + bw / 2 + 0.01), y: r3(by), w: r3(bw), h: r3(bh) }, 'Save', t, { fill: t.line, keys: saveGone }),
    ...uiButton(`${id}-saved`, { x: r3(box.x + bw / 2 + 0.01), y: r3(by), w: r3(bw), h: r3(bh) }, 'Saved', t, { fill: t.ok, keys: savedKeys }),
  ];
}

/** The kit/panel styles `layers` actually reference (shrunk variants included) plus `extra`; throws E_INPUT past the scene's style cap. */
export function sceneStyles(t: KitTheme, layers: KitLayer[], extra: Record<string, unknown>[] = []): Record<string, unknown>[] {
  const used = new Set(layers.map((l) => l.style));
  const out = [...(kitStyles(t) as { id: string }[]), ...(panelStyles(t) as { id: string }[])].filter((s) => used.has(s.id));
  const all = [...out, ...extra];
  if (all.length > SCENE_STYLE_CAP) throw new FrameError('E_INPUT', `scene styles: ${all.length} styles (${out.length} from the kit and panels, ${extra.length} extra) exceed the cap of ${SCENE_STYLE_CAP}; drop extra styles or reuse the kit's`);
  return all;
}

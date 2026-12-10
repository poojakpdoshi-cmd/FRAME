/**
 * Scene kit: executable building blocks that expand to ordinary Visual Scene layers.
 *
 * Why it exists. The approved reels were built from specific, believable interface moments (a real-looking page with a 404, a
 * "Submit Order" button, a pointer, a dark "captured context" card). The engine could already draw all of that, but each card took
 * ~15 hand-placed layers, so edits drifted toward abstract grey wireframes. These helpers make a concrete card one call. They do not
 * choose colours, fonts or content: every look comes from a `KitTheme` the editor supplies, so a restrained editorial identity and a
 * loud expressive one are equally easy. Output is plain scene layers, so validation, previews and the layout checker apply unchanged.
 *
 * Geometry is in frame fractions (centre x/y, size w/h), key times are scene-local seconds.
 */

export interface KitKey { t: number; o?: number; s?: number; x?: number; y?: number; r?: number; e?: string }
export type KitLayer = Record<string, unknown>;
export interface KitBox { x: number; y: number; w: number; h: number }

export interface KitTheme {
  /** Card surface and its text. */
  surface: string; ink: string; muted: string; line: string;
  /** Interaction colour (pointer, focus ring, primary button) and the "something is wrong / is fine" colours. */
  accent: string; danger: string; ok: string;
  /** Font roles used by the kit's text styles (see FONT_STACKS), and the roles' sizes in reference px. */
  fonts: { ui: string; strong: string; mono: string };
  radius?: number;
  shadow?: { color: string; blur: number; y: number };
}

export const KIT_STYLE_IDS = ['kit-title', 'kit-body', 'kit-small', 'kit-mono', 'kit-button', 'kit-danger', 'kit-ok', 'kit-accent'] as const;
export type KitTone = 'danger' | 'ok' | 'accent';

/** The text styles the kit's layers refer to. Add them to the scene's `styles`. */
export function kitStyles(t: KitTheme): Record<string, unknown>[] {
  return [
    { id: 'kit-title', font: t.fonts.strong, size: 54, color: t.ink },
    { id: 'kit-body', font: t.fonts.ui, size: 38, color: t.muted },
    { id: 'kit-small', font: t.fonts.ui, size: 28, color: t.muted },
    { id: 'kit-mono', font: t.fonts.mono, size: 30, color: t.ink },
    { id: 'kit-button', font: t.fonts.strong, size: 36, color: '#FFFFFF' },
    { id: 'kit-danger', font: t.fonts.strong, size: 30, color: t.danger },
    { id: 'kit-ok', font: t.fonts.strong, size: 30, color: t.ok },
    { id: 'kit-accent', font: t.fonts.strong, size: 30, color: t.accent },
  ];
}

// ---- motion helpers (all return scene-local keys)
const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const pop = (at: number, d = 0.32): KitKey[] => [{ t: r3(at), o: 0, s: 0.9 }, { t: r3(at + d), o: 1, s: 1, e: 'out' }];
export const fadeIn = (at: number, d = 0.22): KitKey[] => [{ t: r3(at), o: 0 }, { t: r3(at + d), o: 1, e: 'out' }];
export const fadeOut = (at: number, d = 0.25): KitKey[] => [{ t: r3(at), o: 1 }, { t: r3(at + d), o: 0, e: 'in' }];
export const rise = (at: number, d = 0.4, dy = 0.03): KitKey[] => [{ t: r3(at), o: 0, y: dy }, { t: r3(at + d), o: 1, y: 0, e: 'out' }];
export const shake = (at: number, amp = 0.008): KitKey[] => [1, 2, 3, 4, 5, 6].map((i) => ({ t: r3(at + i * 0.05), x: i % 2 ? amp : -amp, r: i % 2 ? 2 : -2 }));
/** Join key lists in time order, dropping an earlier key that a later list overrides at the same instant. */
export function seq(...lists: KitKey[][]): KitKey[] {
  const all = lists.flat().sort((a, b) => a.t - b.t);
  const out: KitKey[] = [];
  for (const k of all) { if (out.length && Math.abs(out[out.length - 1]!.t - k.t) < 1e-6) out[out.length - 1] = k; else out.push(k); }
  return out;
}

const L = (o: KitLayer): KitLayer => ({ overlap: true, ...o });
const px = (n: number, per = 1920) => n / per; // reference px -> fraction

export interface WindowOpts { title?: string; address?: string; keys?: KitKey[]; dark?: boolean; chrome?: boolean }

/** A browser/app window: shadowed surface, traffic-light dots, an address label. Content boxes are inside `contentBox(box)`. */
export function uiWindow(id: string, box: KitBox, t: KitTheme, o: WindowOpts = {}): KitLayer[] {
  const keys = o.keys ?? pop(0);
  const bar = o.chrome === false ? 0 : Math.min(0.045, box.h * 0.2);
  const top = box.y - box.h / 2;
  const out: KitLayer[] = [
    L({ id, kind: 'rrect', ...box, radius: t.radius ?? 34, fill: o.dark ? t.ink : t.surface, strokeColor: t.line, strokeWidth: 3, keys,
      ...(t.shadow && { shadow: { color: t.shadow.color, blur: t.shadow.blur, x: 0, y: t.shadow.y } }) }),
  ];
  if (bar) {
    [0, 1, 2].forEach((i) => out.push(L({ id: `${id}-dot${i}`, kind: 'ellipse', x: box.x - box.w / 2 + 0.05 + i * 0.03, y: top + bar / 2 + 0.004, w: 0.02, h: 0.0105,
      fill: [t.danger, '#F5B73A', t.ok][i]!, keys })));
    if (o.address ?? o.title) out.push(L({ id: `${id}-addr`, kind: 'text', render: 'canvas', style: 'kit-mono', text: (o.address ?? o.title)!, x: box.x + 0.06, y: top + bar / 2 + 0.004, w: box.w * 0.6, h: bar * 0.8, align: 'left', keys }));
  }
  return out;
}

/** The usable area inside a window made by `uiWindow` (below its title bar, inside its padding). */
export function contentBox(box: KitBox): KitBox {
  const bar = Math.min(0.045, box.h * 0.2);
  return { x: box.x, y: box.y + bar / 2, w: box.w * 0.9, h: box.h - bar - box.h * 0.08 };
}

/** WCAG relative luminance of a #RRGGBB colour (0 black … 1 white). */
export function luminance(hex: string): number {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
}
/** `fill` darkened just enough for white text to read on it (3.2:1, the large-text minimum with a margin); a bright
 *  green or yellow button becomes a deeper shade of itself. Fills white already reads on are kept. */
export function underWhite(fill: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(fill)) return fill;
  const rgb = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16));
  for (let k = 1; k > 0.2; k -= 0.04) {
    const hex = `#${rgb.map((c) => Math.round(c * k).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
    if (1.05 / (luminance(hex) + 0.05) >= 3.2) return k === 1 ? fill : hex;
  }
  return fill;
}

export function uiButton(id: string, box: KitBox, label: string, t: KitTheme, o: { fill?: string; keys?: KitKey[]; labelKeys?: KitKey[] } = {}): KitLayer[] {
  const keys = o.keys ?? pop(0);
  return [
    L({ id, kind: 'rrect', ...box, radius: Math.min(80, box.h * 1000 * 0.5), fill: underWhite(o.fill ?? t.accent), keys }),
    L({ id: `${id}-label`, kind: 'text', render: 'canvas', style: 'kit-button', text: label, x: box.x, y: box.y, w: box.w * 0.9, h: box.h * 0.7, keys: o.labelKeys ?? keys }),
  ];
}

/** A line of body text, a title, or small print, left-aligned inside a card. */
export function uiText(id: string, box: KitBox, text: string, style: (typeof KIT_STYLE_IDS)[number], o: { keys?: KitKey[]; align?: 'left' | 'center' | 'right'; wrap?: boolean } = {}): KitLayer {
  return L({ id, kind: 'text', render: 'canvas', style, text, ...box, align: o.align ?? 'left', ...(o.wrap && { wrap: true }), keys: o.keys ?? fadeIn(0) });
}

/** A pointer that travels from one point to another and "clicks" (a ring expands). Returns pointer + ring layers. */
export function uiCursor(id: string, from: [number, number], to: [number, number], t0: number, t1: number, t: KitTheme, o: { size?: number; out?: number } = {}): KitLayer[] {
  const s = o.size ?? 0.05;
  const mid: [number, number] = [(from[0] + to[0]) / 2 + (to[1] - from[1]) * 0.15, (from[1] + to[1]) / 2 - Math.abs(to[0] - from[0]) * 0.1];
  return [
    L({ id, kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 0, y: 0.85 }, { x: 0.22, y: 0.65 }, { x: 0.38, y: 1 }, { x: 0.52, y: 0.93 }, { x: 0.36, y: 0.58 }, { x: 0.65, y: 0.58 }],
      x: to[0], y: to[1], w: s, h: s * 0.5 * 1.78, fill: t.ink, strokeColor: '#FFFFFF', strokeWidth: 3,
      motionPath: { d: `M ${from[0]} ${from[1]} Q ${r3(mid[0])} ${r3(mid[1])} ${to[0]} ${to[1]}`, keys: [{ t: r3(t0), p: 0 }, { t: r3(t1), p: 1, e: 'io' }] },
      keys: seq([{ t: r3(t0 - 0.01), o: 0 }, { t: r3(t0 + 0.1), o: 1 }], o.out !== undefined ? fadeOut(o.out, 0.2) : []) }),
    L({ id: `${id}-ring`, kind: 'ellipse', x: to[0], y: to[1], w: 0.1, h: 0.056, strokeColor: t.accent, strokeWidth: 5,
      keys: [{ t: r3(t1 - 0.01), o: 0, s: 0.4 }, { t: r3(t1 + 0.05), o: 0.95, s: 0.5 }, { t: r3(t1 + 0.5), o: 0, s: 1.8, e: 'out' }] }),
  ];
}

/** A coloured pill: "404", "No response", "Fixed". */
export function uiBadge(id: string, box: KitBox, text: string, tone: KitTone, t: KitTheme, keys: KitKey[] = pop(0)): KitLayer[] {
  const color = t[tone];
  return [
    L({ id, kind: 'rrect', ...box, radius: 40, fill: `${color}22`, strokeColor: color, strokeWidth: 3, keys }),
    L({ id: `${id}-t`, kind: 'text', render: 'canvas', style: `kit-${tone}`, text, x: box.x, y: box.y, w: box.w * 0.9, h: box.h * 0.7, keys }),
  ];
}

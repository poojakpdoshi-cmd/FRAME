/**
 * Props: a library of flat-style vector illustrations (laptop, rocket, coins, ...) for faceless explainer reels.
 * Each prop is 2 to 5 filled path layers sharing one square box, painted only from a small palette derived from the
 * diagram theme. Every layer pops in (back-eased scale + fade), then loops a small idle motion (float, flicker, pulse,
 * rotate, sweep) until just before the scene ends, and fades out. All art is drawn in a 100 x 100 view box with
 * filled closed paths (stroke 0), so it scales with the box and never depends on output-pixel stroke widths.
 */
import { luminance, mix, type DiagramTheme } from './diagrams.ts';

// ---------------------------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------------------------

export type PropName = 'laptop' | 'phone' | 'lightbulb' | 'rocket' | 'coins' | 'chart' | 'clock' | 'target' | 'trophy' | 'mail' | 'lock' | 'magnifier' | 'gear' | 'cloud' | 'calendar' | 'megaphone' | 'heart' | 'plant' | 'book' | 'camera' | 'money' | 'chat' | 'shield' | 'cart';

export const PROP_NAMES: readonly PropName[] = ['laptop', 'phone', 'lightbulb', 'rocket', 'coins', 'chart', 'clock', 'target', 'trophy', 'mail', 'lock', 'magnifier', 'gear', 'cloud', 'calendar', 'megaphone', 'heart', 'plant', 'book', 'camera', 'money', 'chat', 'shield', 'cart'];

export interface PropPalette { main: string; second: string; light: string; dark: string; glow: string }

export interface PropOptions {
  /** centre and edge length of the square prop box, in px of a W x H frame */
  cx: number; cy: number; size: number; W: number; H: number;
  /** entrance time and scene duration, seconds */
  tIn: number; D: number;
  palette: PropPalette; idPrefix?: string; animate?: boolean;
}
export interface PropResult { layers: Record<string, unknown>[]; /** px: top centre of the drawn object, for placing a bubble above it */ top: { x: number; y: number } }

/** Prop colours from a diagram theme: accents carry the object, light/dark carry details, glow is the warm highlight. */
export function propPalette(theme: DiagramTheme): PropPalette {
  const darkTheme = luminance(theme.bg[0]) < 0.35;
  return {
    main: theme.accent, second: theme.accent2,
    light: darkTheme ? mix(theme.card, '#FFFFFF', 0.85) : '#FFFFFF',
    dark: darkTheme ? mix(theme.bg[0], '#000000', 0.35) : mix(theme.text, '#FFFFFF', 0.15),
    glow: '#FFD54A',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Keywords
// ---------------------------------------------------------------------------------------------------------------

const GROUPS: Record<PropName, string> = {
  laptop: 'code coding computer work desk developer programming software website web build tech laptop developers engineer script dashboard remote startup',
  phone: 'app apps mobile phone scroll scrolling reels reel instagram tiktok smartphone social feed story stories notification swipe screen shorts',
  lightbulb: 'idea ideas tip tips secret secrets insight creative creativity trick hack hacks tricks inspiration brainstorm concept innovation genius thought',
  rocket: 'launch grow growth fast faster scale boost speed startup skyrocket accelerate viral rapid quick quickly supercharge momentum takeoff',
  coins: 'save saving savings cash earn earning cost costs price prices income budget profit revenue invest investing spend spending cheap expensive pay salary wealth',
  money: 'money dollar dollars rich paid bank finance financial payment fee fees fund funds wage',
  chart: 'data analytics stats statistics views result results metric metrics numbers report performance trend kpi insights graph increase improve',
  clock: 'time hours minutes late deadline schedule delay wait waiting speedy second seconds daily morning night routine',
  calendar: 'calendar date dates week month year monthly weekly plan planning event events appointment booking deadline',
  target: 'goal goals aim focus niche audience target targeting purpose mission objective precise accuracy',
  trophy: 'win winning best success award awards champion victory top winner prize achievement achieve reward',
  mail: 'email emails newsletter inbox message messages mail letter subscribe subscribers',
  chat: 'chat comment comments reply dm talk conversation discuss discussion ask question questions feedback respond speak',
  lock: 'safe secure security privacy password passwords private lock locked encrypt protect protected',
  shield: 'shield defend defense guard trust verified guarantee protection insurance',
  magnifier: 'search find finding research seo discover look explore inspect investigate keyword keywords',
  gear: 'settings setting system process automate automation workflow tool tools engine mechanism configure optimize integrate',
  cloud: 'upload cloud storage backup sync server hosting download online saas',
  megaphone: 'announce announcement marketing promote promotion ads advertising loud shout broadcast hype campaign brand',
  heart: 'love like likes health care favourite favorite passion kindness wellness happy friends',
  book: 'learn learning study read reading course lesson lessons book books education teach guide tutorial knowledge school',
  camera: 'photo photos video videos film record recording camera shoot filming picture footage',
  cart: 'buy shop shopping sale store order checkout cart purchase customer customers product products ecommerce retail',
  plant: 'plant habit habits slow nature patience garden sprout seed organic natural green sustainable organise',
};
/** Lowercase word to prop. The first group to list a word wins. */
export const PROP_KEYWORDS: Record<string, PropName> = (() => {
  const m: Record<string, PropName> = {};
  for (const name of PROP_NAMES) for (const w of GROUPS[name].split(/\s+/)) if (w && !(w in m)) m[w] = name;
  return m;
})();

function stems(w: string): string[] {
  const out = [w];
  const add = (s: string) => { if (s.length >= 3 && !out.includes(s)) out.push(s); };
  if (w.endsWith('ies')) add(w.slice(0, -3) + 'y');
  if (w.endsWith('es')) add(w.slice(0, -2));
  if (w.endsWith('s')) add(w.slice(0, -1));
  if (w.endsWith('ing')) { add(w.slice(0, -3)); add(w.slice(0, -3) + 'e'); if (/(.)\1$/.test(w.slice(0, -3))) add(w.slice(0, -4)); }
  if (w.endsWith('ed')) { add(w.slice(0, -2)); add(w.slice(0, -1)); if (/(.)\1$/.test(w.slice(0, -2))) add(w.slice(0, -3)); }
  if (w.endsWith('er')) { add(w.slice(0, -2)); add(w.slice(0, -1)); }
  if (w.endsWith('ly')) add(w.slice(0, -2));
  return out;
}

/** The prop a sentence is about: the first word (in reading order) that, or whose stem, is a known keyword. */
export function propForText(text: string): PropName | undefined {
  for (const raw of text.toLowerCase().replace(/['\u2019]s\b/g, '').split(/[^a-z]+/)) {
    if (!raw) continue;
    for (const s of stems(raw)) { const hit = PROP_KEYWORDS[s]; if (hit) return hit; }
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Path helpers (100 x 100 view, clockwise winding so overlapping subpaths union under the nonzero rule)
// ---------------------------------------------------------------------------------------------------------------

type Pt = [number, number];
const f = (v: number): string => { const r = Math.round(v * 10) / 10; return Object.is(r, -0) ? '0' : String(r); };
const pt = (p: Pt) => `${f(p[0])} ${f(p[1])}`;

/** Rounded rectangle with per-corner radii [tl, tr, br, bl]. */
function rrc(x: number, y: number, w: number, h: number, r: number | [number, number, number, number]): string {
  const m = Math.min(w, h) / 2;
  const [a, b, c, d] = (typeof r === 'number' ? [r, r, r, r] : r).map((v) => Math.min(v, m)) as [number, number, number, number];
  const arc = (rad: number, ex: number, ey: number) => (rad > 0 ? `A${f(rad)} ${f(rad)} 0 0 1 ${f(ex)} ${f(ey)}` : '');
  return `M${f(x + a)} ${f(y)}H${f(x + w - b)}${arc(b, x + w, y + b)}V${f(y + h - c)}${arc(c, x + w - c, y + h)}H${f(x + d)}${arc(d, x, y + h - d)}V${f(y + a)}${arc(a, x + a, y)}Z`;
}
const rr = (x: number, y: number, w: number, h: number, r = 0) => rrc(x, y, w, h, r);
const ell = (cx: number, cy: number, rx: number, ry: number, rev = false) =>
  `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 ${rev ? 0 : 1} ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 ${rev ? 0 : 1} ${f(cx - rx)} ${f(cy)}Z`;
const circ = (cx: number, cy: number, r: number, rev = false) => ell(cx, cy, r, r, rev);
const ring = (cx: number, cy: number, R: number, r: number) => circ(cx, cy, R) + circ(cx, cy, r, true);

const area = (p: Pt[]) => p.reduce((s, q, i) => { const n = p[(i + 1) % p.length]!; return s + q[0] * n[1] - n[0] * q[1]; }, 0) / 2;
const clockwise = (p: Pt[]) => (area(p) < 0 ? [...p].reverse() : p);
/** Polygon with rounded corners (quadratic corner blends, radius r). */
function rp(points: Pt[], r: number): string {
  const p = clockwise(points), n = p.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const c = p[i]!, a = p[(i + n - 1) % n]!, b = p[(i + 1) % n]!;
    const la = Math.hypot(a[0] - c[0], a[1] - c[1]) || 1, lb = Math.hypot(b[0] - c[0], b[1] - c[1]) || 1;
    const ka = Math.min(r, la / 2), kb = Math.min(r, lb / 2);
    const p1: Pt = [c[0] + ((a[0] - c[0]) / la) * ka, c[1] + ((a[1] - c[1]) / la) * ka];
    const p2: Pt = [c[0] + ((b[0] - c[0]) / lb) * kb, c[1] + ((b[1] - c[1]) / lb) * kb];
    d += `${i ? 'L' : 'M'}${pt(p1)}Q${pt(c)} ${pt(p2)}`;
  }
  return d + 'Z';
}
const rot = (p: Pt[], cx: number, cy: number, deg: number): Pt[] => {
  const a = (deg * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
  return p.map(([x, y]) => [cx + (x - cx) * co - (y - cy) * si, cy + (x - cx) * si + (y - cy) * co] as Pt);
};
/** Outline polygon of a polyline of width w. */
function thick(pts: Pt[], w: number): Pt[] {
  const h = w / 2, L: Pt[] = [], R: Pt[] = [];
  const unit = (a: Pt, b: Pt): Pt => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  pts.forEach((p, i) => {
    const t0 = i > 0 ? unit(pts[i - 1]!, p) : unit(p, pts[1]!), t1 = i < pts.length - 1 ? unit(p, pts[i + 1]!) : t0;
    let tx = t0[0] + t1[0], ty = t0[1] + t1[1];
    const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    const nx = -ty, ny = tx, k = h / Math.max(0.5, nx * -t1[1] + ny * t1[0]);
    L.push([p[0] + nx * k, p[1] + ny * k]); R.push([p[0] - nx * k, p[1] - ny * k]);
  });
  return [...L, ...R.reverse()];
}
/** Filled ring segment between radii r0 < r1 from angle a0 to a1 (degrees, clockwise on screen, 0 = right). */
function arcBand(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const p = (a: number, r: number): Pt => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${pt(p(a0, r1))}A${f(r1)} ${f(r1)} 0 ${large} 1 ${pt(p(a1, r1))}L${pt(p(a1, r0))}A${f(r0)} ${f(r0)} 0 ${large} 0 ${pt(p(a0, r0))}Z`;
}
const polar = (cx: number, cy: number, r: number, deg: number): Pt => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
const star = (cx: number, cy: number, R: number, r: number): Pt[] => Array.from({ length: 10 }, (_, i) => polar(cx, cy, i % 2 ? r : R, -90 + i * 36));

/** A "$" glyph centred on (cx, cy), about 2.6 k tall. */
function dollar(cx: number, cy: number, k: number): string {
  const r = 5.2 * k, t = 3 * k;
  return arcBand(cx, cy - r + 0.4 * k, r - t / 2, r + t / 2, -35, 90 + 180) + arcBand(cx, cy + r - 0.4 * k, r - t / 2, r + t / 2, -90, 145)
    + rr(cx - 0.9 * k, cy - 13 * k, 1.8 * k, 26 * k, 0.9 * k);
}
/** A check mark centred on (cx, cy). */
const check = (cx: number, cy: number, k: number, w = 5) => rp(thick([[cx - 11 * k, cy + 0.5 * k], [cx - 4 * k, cy + 7.5 * k], [cx + 11 * k, cy - 8 * k]], w * k), 1.2 * k);

/** Transform absolute-coordinate path commands (letters then number lists) about (50, 50): scale k, shift (dx, dy). */
function tp(cmds: (string | number)[], k = 1, dx = 0, dy = 0): string {
  let i = 0, out = '';
  for (const c of cmds) {
    if (typeof c === 'string') { out += c; i = 0; continue; }
    out += f(i % 2 === 0 ? 50 + (c - 50) * k + dx : 50 + (c - 50) * k + dy) + ' ';
    i++;
  }
  return out.trim().replace(/ ([A-Za-z])/g, '$1');
}

// ---------------------------------------------------------------------------------------------------------------
// Art
// ---------------------------------------------------------------------------------------------------------------

type Ease = 'linear' | 'in' | 'out' | 'io' | 'back' | 'spring' | 'hold' | 'expo' | 'expoio' | 'circ' | 'smooth' | 'elastic' | 'bounce' | 'snap';
type Fill = keyof PropPalette;
interface MorphCtx { tS: number; tB: number; t1: number; animate: boolean }
interface MorphKey { t: number; d: string; e?: Ease }
type MorphFn = (c: MorphCtx) => MorphKey[];
/** Idle motion: amplitudes are fractions of the prop size (x, y), degrees (r) or a scale delta (s). */
interface Idle { x?: number; y?: number; r?: number; s?: number; o?: [number, number]; per: number; mode?: 'sine' | 'pulse' | 'linear'; inv?: boolean }
interface Enter { s0?: number; x0?: number; y0?: number; delay?: number; dur?: number; e?: Ease }
interface Part { n: string; d: string; f: Fill; op?: number; idle?: Idle; still?: boolean; enter?: Enter; morph?: MorphFn }
interface Art { parts: Part[]; idle?: Idle; top: Pt }

const part = (n: string, d: string, fill: Fill, extra: Partial<Part> = {}): Part => ({ n, d, f: fill, ...extra });
const bob = (y = 0.02, per = 3.2): Idle => ({ y, per, mode: 'sine' });

/** Cycle through shapes every `step` seconds from the end of the entrance to the idle end. */
const loopMorph = (shapes: string[], step: number, e: Ease = 'io'): MorphFn => (c) => {
  if (!c.animate) return [];
  const out: MorphKey[] = [{ t: c.tB, d: shapes[0]! }];
  const n = Math.min(11, Math.floor((c.t1 - c.tB) / step));
  for (let i = 1; i <= n; i++) out.push({ t: c.tB + i * step, d: shapes[i % shapes.length]!, e });
  return out;
};

function gearPath(cx: number, cy: number, teeth: number, Ro: number, Rr: number): string {
  const pts: Pt[] = [], pitch = 360 / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * pitch;
    pts.push(polar(cx, cy, Rr, a - pitch * 0.33), polar(cx, cy, Ro, a - pitch * 0.19), polar(cx, cy, Ro, a + pitch * 0.19), polar(cx, cy, Rr, a + pitch * 0.33));
  }
  return rp(pts, 2.2);
}

const ART: Record<PropName, () => Art> = {
  laptop: () => {
    const lines = (w: number[]) => w.map((v, i) => rr(24, 27 + i * 9, v, 4.4, 2.2)).join('');
    const pad = rr(39, 76, 22, 3.6, 1.8);
    const shapes = [lines([22, 34, 26, 16]), lines([30, 20, 36, 24]), lines([16, 30, 20, 34]), lines([34, 26, 18, 28])];
    return {
      top: [50, 12],
      parts: [
        part('lid', rr(12, 12, 76, 58, 7), 'main'),
        part('screen', rr(18, 18, 64, 46, 3.5), 'light'),
        part('base', rrc(3, 69, 94, 16, [2, 2, 8, 8]), 'second'),
        part('code', shapes[0]! + pad, 'dark', { morph: (c) => loopMorph(shapes.map((s) => s + pad), 0.5, 'io')(c) }),
        part('glint', rp([[18, 18], [40, 18], [28, 64], [18, 64]], 2), 'light', { op: 0.35 }),
      ],
    };
  },
  phone: () => ({
    top: [50, 4],
    idle: { r: 2.5, per: 3.4, mode: 'sine' },
    parts: [
      part('body', rr(26, 4, 48, 92, 11), 'main'),
      part('screen', rr(31, 14, 38, 72, 5.5), 'light'),
      part('feed', circ(40, 25, 4.2) + rr(36, 36, 28, 26, 4) + rr(36, 67, 28, 9, 4.5), 'second'),
      part('ink', rr(46, 22, 17, 2.6, 1.3) + rr(46, 27, 11, 2.6, 1.3) + rr(42.5, 8, 15, 3, 1.5) + rr(43, 81, 14, 2, 1), 'dark'),
      part('badge', circ(70, 13, 6), 'glow', { morph: loopMorph([circ(70, 13, 6), circ(70, 13, 8.2)], 0.4) }),
    ],
  }),
  lightbulb: () => {
    const rays = [-90, -52, -128, -16, -164].map((a) => rp(thick([polar(50, 46, 36, a), polar(50, 46, 45, a)], 4.6), 2.2)).join('');
    return {
      top: [50, 3],
      parts: [
        part('rays', rays, 'glow', { idle: { o: [0.35, 1], per: 1.6, mode: 'pulse' } }),
        part('glass', 'M50 21C65 21 76 31 76 45C76 55 69 60 66 68H34C31 60 24 55 24 45C24 31 35 21 50 21Z', 'glow', { idle: { s: 0.03, per: 1.6, mode: 'pulse' } }),
        part('cap', rr(36, 68, 28, 9, 4) + rr(38, 79, 24, 9, 4) + rrc(44, 89, 12, 7, [0, 0, 4, 4]), 'second'),
        part('wire', rp(thick([[42, 68], [42, 56], [46, 48], [50, 56], [54, 48], [58, 56], [58, 68]], 2.6), 1) + rr(36, 77.3, 28, 2, 1) + rr(38, 88.3, 24, 1.6, 0.8), 'dark'),
        part('shine', rp([[30, 33], [38, 27], [42, 31], [34, 44], [30, 44]], 3), 'light', { op: 0.35 }),
      ],
    };
  },
  rocket: () => {
    const flame = (a: number, b: number, c: number) => `M41 80C41 ${f(a)} 46 ${f(b)} 50 ${f(c)}C54 ${f(b)} 59 ${f(a)} 59 80Z`;
    return {
      top: [50, 4],
      idle: bob(0.03, 2.4),
      parts: [
        part('flame', flame(90, 94, 99), 'glow', { morph: loopMorph([flame(90, 94, 99), flame(86, 90, 94), flame(92, 96, 100), flame(87, 91, 96)], 0.14, 'io') }),
        part('fins', rp([[34, 44], [14, 68], [14, 82], [34, 74]], 3) + rp([[66, 44], [86, 68], [86, 82], [66, 74]], 3) + rr(38, 72, 24, 9, 3.5), 'second'),
        part('body', 'M50 3C70 15 74 44 68 74H32C26 44 30 15 50 3Z', 'main'),
        part('rim', circ(50, 38, 11.5), 'dark'),
        part('glass', circ(50, 38, 7.6), 'light'),
      ],
    };
  },
  coins: () => {
    const coin = (cx: number, y: number) => ell(cx, y, 21, 7) + rr(cx - 21, y, 42, 9) + ell(cx, y + 9, 21, 7);
    const groove = (y: number) => `M13 ${f(y + 9)}A21 7 0 0 0 55 ${f(y + 9)}A21 5.6 0 0 1 13 ${f(y + 9)}Z`;
    return {
      top: [64, 30],
      parts: [
        part('stack', coin(34, 70) + coin(34, 60) + coin(34, 50), 'glow', { enter: { y0: -0.26, s0: 1, dur: 0.5 } }),
        part('front', circ(64, 60, 27), 'main', { enter: { y0: -0.32, s0: 1, delay: 0.14, dur: 0.55 }, idle: { y: 0.03, per: 1.3, mode: 'sine' } }),
        part('mark', groove(60) + groove(70) + dollar(64, 60, 1.15), 'dark', { enter: { y0: -0.32, s0: 1, delay: 0.14, dur: 0.55 }, idle: { y: 0.03, per: 1.3, mode: 'sine' } }),
        part('rim', ring(64, 60, 22, 19.5), 'light', { op: 0.35, enter: { y0: -0.32, s0: 1, delay: 0.14, dur: 0.55 }, idle: { y: 0.03, per: 1.3, mode: 'sine' } }),
      ],
    };
  },
  chart: () => {
    const base = 78;
    const bars = (h1: number, h2: number, h3: number) => [[22, h1], [43, h2], [64, h3]].map(([x, h]) => rrc(x!, base - h!, 15, h!, [4, 4, 0, 0])).join('');
    const full = bars(18, 30, 44);
    return {
      top: [50, 5],
      parts: [
        part('frame', rr(6, 6, 88, 88, 10), 'second'),
        part('panel', rr(12, 12, 76, 76, 6), 'light'),
        part('bars', bars(2, 2, 2), 'main', {
          morph: (c) => {
            const k: MorphKey[] = [{ t: c.tS, d: bars(2, 2, 2) }, { t: c.tS + 0.3, d: bars(18, 10, 4), e: 'out' }, { t: c.tS + 0.6, d: bars(18, 30, 12), e: 'out' }, { t: c.tS + 0.95, d: full, e: 'back' }];
            if (c.animate) {
              const alt = [bars(21, 27, 47), full];
              const step = 0.8, n = Math.min(7, Math.floor((c.t1 - c.tB) / step));
              for (let i = 1; i <= n; i++) k.push({ t: Math.max(c.tB, c.tS + 0.95) + i * step, d: alt[(i - 1) % 2]!, e: 'io' });
            }
            return k;
          },
        }),
        part('trend', rr(18, 77, 64, 2.6, 1.3) + rp(thick([[18, 46], [36, 34], [52, 41], [70, 24]], 4.2), 1.8) + rp([[84, 14], [80, 34], [70, 30], [64, 22]].map(([x, y]) => [x!, y!] as Pt), 1.5), 'dark', { idle: { y: 0.015, per: 2.6, mode: 'sine' } }),
      ],
    };
  },
  clock: () => {
    const ticks = Array.from({ length: 12 }, (_, i) => {
      const major = i % 3 === 0, a = i * 30, l = major ? 6 : 3.4, w = major ? 2.8 : 2;
      return rp(rot([[50 - w / 2, 18], [50 + w / 2, 18], [50 + w / 2, 18 + l], [50 - w / 2, 18 + l]], 50, 50, a), 0.6);
    }).join('');
    return {
      top: [50, 6],
      parts: [
        part('rim', circ(50, 50, 42) + circ(22, 19, 10) + circ(78, 19, 10), 'main'),
        part('face', circ(50, 50, 35), 'light'),
        part('ticks', ticks + circ(50, 50, 4.5), 'dark'),
        part('hour', rp(rot([[47.6, 50], [47.6, 32], [52.4, 32], [52.4, 50]], 50, 50, -60), 2), 'dark', { idle: { r: 30, per: 4, mode: 'linear' } }),
        part('minute', rp([[48.4, 56], [48.4, 21], [51.6, 21], [51.6, 56]], 1.5), 'second', { idle: { r: 360, per: 4, mode: 'linear' } }),
      ],
    };
  },
  target: () => {
    const tail = polar(50, 50, 58, -45);
    const fly: Enter = { x0: 0.55, y0: -0.1, s0: 1, delay: 0.35, dur: 0.4, e: 'out' };
    return {
      top: [50, 6],
      idle: { s: 0.025, per: 1.8, mode: 'pulse' },
      parts: [
        part('outer', ring(50, 50, 44, 36) + circ(50, 50, 11), 'main'),
        part('mid', ring(50, 50, 36, 28) + ring(50, 50, 20, 11), 'light'),
        part('inner', ring(50, 50, 28, 20), 'second'),
        part('shaft', rp(thick([[51, 50], tail], 4.2), 1.6), 'glow', { enter: fly }),
        part('fletch', rp(thick([polar(50, 50, 48, -45), polar(50, 50, 62, -45)], 11), 1.8), 'second', { enter: fly }),
      ],
    };
  },
  trophy: () => ({
    top: [50, 8],
    idle: { r: 4, per: 3, mode: 'sine' },
    parts: [
      part('base', 'M24 17H14C5 17 5 28 5 30C5 46 24 52 27 52V43C16 40 14 34 14 29C14 27 15 26 17 26H24ZM76 17H86C95 17 95 28 95 30C95 46 76 52 73 52V43C84 40 86 34 86 29C86 27 85 26 83 26H76Z' + rr(43, 62, 14, 16, 3) + rr(30, 76, 40, 9, 3.5) + rr(23, 84, 54, 10, 4), 'second'),
      part('cup', 'M22 9H78V32C78 53 66 64 50 64C34 64 22 53 22 32Z', 'main'),
      part('star', rp(star(50, 34, 13, 5.6), 1.5), 'glow'),
      part('plate', rr(37, 86.5, 26, 5, 2.5), 'dark'),
      part('shine', rp([[28, 14], [37, 14], [35, 44], [30, 38]], 2), 'light', { op: 0.35 }),
    ],
  }),
  mail: () => ({
    top: [50, 20],
    idle: bob(0.015, 3),
    parts: [
      part('body', rr(5, 22, 90, 62, 9), 'main'),
      part('folds', rp([[8, 82], [8, 46], [50, 72]], 3) + rp([[92, 82], [92, 46], [50, 72]], 3), 'light', { op: 0.35 }),
      part('flap', 'M5 31C5 26 9 22 14 22H86C91 22 95 26 95 31L50 63Z', 'second'),
      part('badge', circ(86, 22, 12), 'glow', { morph: loopMorph([circ(86, 22, 12), circ(86, 22, 14)], 0.45) }),
      part('one', rr(85, 15, 3.4, 15, 1.7) + rp([[85, 15.5], [79, 19], [80.5, 21.5], [85.4, 19]], 1), 'dark'),
    ],
  }),
  lock: () => ({
    top: [50, 6],
    parts: [
      part('shackle', 'M26 48V32C26 17 36 8 50 8C64 8 74 17 74 32V48H62V32C62 25 57 20 50 20C43 20 38 25 38 32V48Z', 'second', { idle: { y: -0.05, per: 2.4, mode: 'pulse' } }),
      part('body', rr(14, 44, 72, 50, 12), 'main'),
      part('keyhole', circ(50, 63, 7) + 'M46 66H54L57 80H43Z', 'dark'),
      part('shine', rr(21, 51, 7.5, 36, 3.75), 'light', { op: 0.35 }),
    ],
  }),
  magnifier: () => {
    return {
      top: [42, 8],
      idle: { x: 0.03, per: 3, mode: 'sine' },
      parts: [
        part('handle', rp(rot([[63, 60], [75, 60], [75, 91], [63, 91]], 69, 75, -45), 5), 'second'),
        part('grip', rp(rot([[63, 79], [75, 79], [75, 91], [63, 91]], 69, 75, -45), 5), 'dark'),
        part('ring', ring(40, 40, 34, 24), 'main'),
        part('glass', circ(40, 40, 24), 'second', { op: 0.3 }),
        part('glint', arcBand(40, 40, 15, 19, 200, 262) + circ(26, 46, 2.6), 'light', { op: 0.9 }),
      ],
    };
  },
  gear: () => ({
    top: [50, 4],
    idle: { r: 360, per: 6, mode: 'linear' },
    parts: [
      part('body', gearPath(50, 50, 8, 46, 36), 'main'),
      part('disc', circ(50, 50, 25), 'second'),
      part('hole', circ(50, 50, 12), 'dark'),
      part('shine', arcBand(50, 50, 28, 33, 195, 255), 'light', { op: 0.35 }),
    ],
  }),
  cloud: () => {
    const sh = ell(50, 92, 26, 4);
    return {
      top: [52, 20],
      idle: bob(0.03, 3.4),
      parts: [
        part('shadow', sh, 'dark', { op: 0.25, still: true, idle: { s: 0.08, per: 3.4, mode: 'sine', inv: true } }),
        part('back', circ(24, 52, 13) + circ(40, 38, 16) + rr(11, 50, 40, 18, 9), 'second'),
        part('cloud', circ(34, 60, 17) + circ(54, 44, 24) + circ(75, 58, 18) + rr(17, 58, 76, 25, 12.5), 'main'),
        part('arrow', rp([[54, 38], [74, 60], [62, 60], [62, 80], [46, 80], [46, 60], [34, 60]], 2.5), 'light', { idle: { y: -0.05, per: 1.7, mode: 'pulse' } }),
        part('shine', rp([[36, 50], [44, 38], [52, 36], [46, 48]], 2.5), 'light', { op: 0.35 }),
      ],
    };
  },
  calendar: () => {
    const cells: string[] = [];
    let mark = '';
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
      const x = 17 + c * 17, y = 46 + r * 15;
      if (r === 1 && c === 2) mark = rr(x, y, 13, 12, 3.5); else cells.push(rr(x, y, 13, 12, 3.5));
    }
    return {
      top: [50, 8],
      parts: [
        part('page', rr(8, 16, 84, 78, 9), 'light'),
        part('head', rrc(8, 16, 84, 24, [9, 9, 0, 0]), 'main'),
        part('grid', cells.join(''), 'second', { op: 0.45 }),
        part('today', mark, 'glow', { idle: { o: [0.55, 1], per: 1.4, mode: 'pulse' } }),
        part('ink', rr(27, 7, 9, 19, 4.5) + rr(64, 7, 9, 19, 4.5) + check(Math.round(17 + 2 * 17 + 6.5), 46 + 15 + 6, 0.42, 6), 'dark'),
      ],
    };
  },
  megaphone: () => {
    const arcs = arcBand(60, 50, 22, 27, -38, 38) + arcBand(60, 50, 33, 38, -38, 38);
    return {
      top: [38, 14],
      parts: [
        part('handle', rp([[22, 60], [35, 60], [32, 90], [20, 90]], 3.5), 'second', { idle: { r: 3, per: 1.8, mode: 'sine' } }),
        part('cone', rp([[17, 37], [56, 14], [56, 86], [17, 63]], 5) + rr(4, 36, 20, 28, 7), 'main', { idle: { r: 3, per: 1.8, mode: 'sine' } }),
        part('mouth', ell(56, 50, 8, 36), 'second', { idle: { r: 3, per: 1.8, mode: 'sine' } }),
        part('waves', arcs, 'glow', { idle: { o: [0.25, 1], per: 1, mode: 'pulse' } }),
        part('shine', rp([[24, 40], [50, 27], [50, 35], [24, 47]], 2.5), 'light', { op: 0.35, idle: { r: 3, per: 1.8, mode: 'sine' } }),
      ],
    };
  },
  heart: () => {
    const H = (k: number, dx: number, dy: number) => tp(['M', 50, 90, 'C', 20, 68, 6, 50, 6, 34, 'C', 6, 20, 17, 11, 30, 11, 'C', 40, 11, 47, 16, 50, 24, 'C', 53, 16, 60, 11, 70, 11, 'C', 83, 11, 94, 20, 94, 34, 'C', 94, 50, 80, 68, 50, 90, 'Z'], k, dx, dy);
    const beat: Idle = { s: 0.09, per: 0.9, mode: 'pulse' };
    return {
      top: [50, 11],
      parts: [
        part('back', H(0.82, 8, 7), 'second', { idle: { ...beat, s: 0.05 } }),
        part('heart', H(0.9, -3, -1), 'main', { idle: beat }),
        part('shine', rp([[22, 26], [28, 21], [34, 22], [36, 27], [30, 32]], 3) + circ(23, 40, 2.6), 'light', { op: 0.35, idle: beat }),
      ],
    };
  },
  plant: () => ({
    top: [50, 6],
    parts: [
      part('pot', rp([[20, 64], [80, 64], [73, 94], [27, 94]], 5) + rr(15, 56, 70, 13, 5.5), 'second'),
      part('soil', rr(21, 59, 58, 4.5, 2.2), 'dark'),
      part('leaves', rr(48, 34, 4, 26, 2) + 'M50 5C67 17 66 36 50 46C34 36 33 17 50 5ZM47 52C24 60 9 44 8 26C30 24 44 34 47 52ZM53 52C76 60 91 44 92 26C70 24 56 34 53 52Z', 'main', { idle: { r: 3.5, per: 3, mode: 'sine' } }),
      part('vein', 'M50 11C58 19 58 31 50 41Z', 'light', { op: 0.35, idle: { r: 3.5, per: 3, mode: 'sine' } }),
    ],
  }),
  book: () => ({
    top: [50, 14],
    idle: bob(0.015, 3.6),
    parts: [
      part('cover', 'M3 25C26 15 42 18 50 26C58 18 74 15 97 25V84C74 76 58 78 50 88C42 78 26 76 3 84Z', 'main'),
      part('pages', 'M9 29C28 22 42 24 48 31V82C41 77 27 75 9 80ZM91 29C72 22 58 24 52 31V82C59 77 73 75 91 80Z', 'light'),
      part('text', [38, 47, 56, 65].map((y, i) => rr(15, y, i % 2 ? 24 : 28, 4, 2)).join('') + [38, 47, 56].map((y, i) => rr(61 + (i % 2) * 2, y, 24 - (i % 2) * 2, 4, 2)).join(''), 'second'),
      part('ribbon', rp([[53, 64], [62, 64], [62, 96], [57.5, 91], [53, 96]], 1.2), 'glow'),
      part('shine', rp([[8, 32], [30, 28], [30, 31], [8, 36]], 1.5), 'light', { op: 0.35 }),
    ],
  }),
  camera: () => ({
    top: [45, 18],
    parts: [
      part('body', rr(5, 30, 90, 58, 11) + rrc(30, 19, 28, 15, [6, 6, 0, 0]), 'main'),
      part('ring', circ(50, 59, 25), 'dark'),
      part('lens', circ(50, 59, 18.5), 'second'),
      part('glass', circ(43, 52, 9), 'light', { op: 0.35 }),
      part('flash', rr(70, 20, 15, 9, 3.5) + circ(18, 41, 3.4), 'glow', { idle: { o: [0.3, 1], per: 1.2, mode: 'pulse' } }),
    ],
  }),
  money: () => ({
    top: [50, 16],
    idle: bob(0.02, 3),
    parts: [
      part('back', rr(14, 16, 80, 56, 8), 'second'),
      part('note', rr(5, 26, 90, 58, 8), 'main'),
      part('border', rr(11, 32, 78, 46, 5) + 'M13.5 34.5V75.5H86.5V34.5Z', 'light', { op: 0.35 }),
      part('seal', circ(50, 55, 16.5), 'light'),
      part('ink', dollar(50, 55, 1.15) + circ(20, 43, 3.2) + circ(80, 67, 3.2), 'dark'),
    ],
  }),
  chat: () => {
    const dots = (a: number, b: number, c: number) => circ(49, 59, a) + circ(62, 59, b) + circ(75, 59, c);
    const small = 3.2, big = 5;
    return {
      top: [36, 10],
      idle: bob(0.015, 3),
      parts: [
        part('back', rr(6, 8, 58, 42, 13) + rp([[14, 46], [10, 62], [30, 49]], 3), 'second'),
        part('front', rr(30, 36, 64, 42, 14) + rp([[76, 74], [86, 94], [62, 76]], 3), 'main'),
        part('lines', rr(15, 18, 34, 5.5, 2.75) + rr(15, 29, 22, 5.5, 2.75), 'light', { op: 0.35 }),
        part('dots', dots(big, small, small), 'light', { morph: loopMorph([dots(big, small, small), dots(small, big, small), dots(small, small, big)], 0.32, 'io') }),
      ],
    };
  },
  shield: () => {
    const S = (k: number, dx: number, dy: number) => tp(['M', 50, 4, 'Q', 68, 14, 86, 17, 'Q', 90, 18, 90, 22, 'L', 90, 46, 'C', 90, 72, 72, 88, 50, 97, 'C', 28, 88, 10, 72, 10, 46, 'L', 10, 22, 'Q', 10, 18, 14, 17, 'Q', 32, 14, 50, 4, 'Z'], k, dx, dy);
    return {
      top: [50, 4],
      idle: { r: 4, per: 3, mode: 'sine' },
      parts: [
        part('shield', S(1, 0, 0), 'main'),
        part('inner', S(0.8, 0, 1), 'second'),
        part('check', check(50, 50, 1.2, 6.5), 'light'),
        part('shine', rp([[22, 26], [30, 26], [30, 60], [22, 50]], 2.5), 'light', { op: 0.35 }),
      ],
    };
  },
  cart: () => ({
    top: [58, 14],
    idle: { x: 0.025, per: 2.6, mode: 'sine' },
    parts: [
      part('goods', circ(50, 24, 12) + rr(64, 12, 18, 20, 3), 'glow'),
      part('handle', rp([[3, 12], [18, 12], [33, 66], [27, 70], [14, 20], [3, 20]], 2.6), 'second'),
      part('basket', rp([[22, 30], [95, 30], [84, 70], [32, 70]], 5), 'main'),
      part('slats', [38, 52, 66].map((x) => rp([[x, 36], [x + 5, 36], [x + 3 + (x - 52) * 0.1, 64], [x - 2 + (x - 52) * 0.1, 64]], 1.2)).join(''), 'light', { op: 0.35 }),
      part('wheels', circ(40, 84, 8) + circ(78, 84, 8) + rr(30, 70, 56, 4, 2), 'second'),
    ],
  }),
};

// ---------------------------------------------------------------------------------------------------------------
// Compiler: parts -> layers with entrance, idle loop and exit keys
// ---------------------------------------------------------------------------------------------------------------

interface K { t: number; s?: number; o?: number; x?: number; y?: number; r?: number; e?: Ease }
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const r5 = (v: number) => Math.round(v * 100000) / 100000;

export function compileProp(name: PropName, o: PropOptions): PropResult {
  const art = ART[name]?.();
  if (!art) throw new Error(`unknown prop "${name}"`);
  const animate = o.animate ?? true, prefix = o.idPrefix ?? 'prop';
  const { cx, cy, size, W, H, tIn, D } = o;
  const box = { x: r5(cx / W), y: r5(cy / H), w: r5(size / W), h: r5(size / H) };
  const tFade = Math.max(0.2, D - 0.3), tEnd = Math.max(0.25, D - 0.04);
  const layers = art.parts.map((p, i): Record<string, unknown> => {
    const en = p.enter ?? {};
    const tS = tIn + i * 0.06 + (en.delay ?? 0), tB = tS + (en.dur ?? 0.45);
    const idle = animate && !p.still ? (p.idle ?? art.idle) : animate && p.idle ? p.idle : undefined;
    const keys = new Map<number, K>();
    const put = (t: number, k: Omit<K, 't'>) => {
      const ms = Math.round(Math.max(0, t) * 1000);
      const prev = keys.get(ms) ?? { t: ms / 1000 };
      keys.set(ms, { ...prev, ...k });
    };
    const x0 = r5((en.x0 ?? 0) * size / W), y0 = r5((en.y0 ?? 0) * size / H);
    const moves = x0 !== 0 || y0 !== 0;
    // Entrance: invisible until tS, then a back-eased pop (scale) with a quick fade.
    put(0, { o: 0, s: en.s0 ?? 0.6 });
    put(tS, { o: 0, s: en.s0 ?? 0.6, ...(moves && { x: x0, y: y0 }) });
    put(tS + 0.18, { o: 1, e: 'out' });
    put(tB, { s: 1, e: en.e ?? 'back', ...(moves && { x: 0, y: 0 }) });
    // Idle loop.
    const span = tFade - tB;
    let used = { x: moves, y: moves, r: false };
    if (idle && span >= 0.5) {
      const mode = idle.mode ?? 'sine', sg = idle.inv ? -1 : 1;
      const n = mode === 'linear' ? 1 : mode === 'sine' ? Math.max(4, Math.min(9, Math.round(span / (idle.per / 4)))) : Math.max(2, Math.min(9, Math.round(span / (idle.per / 2))));
      if (idle.x !== undefined) used.x = true;
      if (idle.y !== undefined) used.y = true;
      if (idle.r !== undefined) used.r = true;
      if (used.x || used.y || used.r) put(tB, { ...(used.x && { x: 0 }), ...(used.y && { y: 0 }), ...(used.r && { r: 0 }) });
      for (let j = 1; j <= n; j++) {
        const t = tB + (span * j) / n;
        const q = mode === 'sine' ? sg * [1, 0, -1, 0][(j - 1) % 4]! : mode === 'pulse' ? (j % 2 ? 1 : 0) : 1;
        const k: Omit<K, 't'> = { ...(mode === 'linear' && { e: 'linear' as Ease }) };
        if (idle.x !== undefined) k.x = r5((idle.x * size / W) * q);
        if (idle.y !== undefined) k.y = r5((idle.y * size / H) * q);
        if (idle.r !== undefined) k.r = r3(idle.r * q);
        if (idle.s !== undefined) k.s = r4(1 + idle.s * q);
        if (idle.o) k.o = r4(idle.o[0] + (idle.o[1] - idle.o[0]) * (mode === 'pulse' ? (j % 2 ? 0 : 1) : 1));
        put(t, k);
      }
      if (idle.o) put(tFade, { o: idle.o[1] });
    }
    // Exit: hold, then fade.
    put(tFade, { o: 1 });
    put(tEnd, { o: 0, e: 'in' });
    // x/y/r keys must exist together so a layer that moves in its entrance or idle returns to rest.
    const sorted = [...keys.values()].sort((a, b) => a.t - b.t);
    if (sorted.length > 16) throw new Error(`prop ${name}/${p.n}: ${sorted.length} keys (max 16)`);
    // Layers that fly in from off their box or spin a full square box through the corners are exempt from the safe-area check.
    const bleed = moves || (idle?.r !== undefined && Math.abs(idle.r) >= 10);
    const out: Record<string, unknown> = {
      id: `${prefix}-${p.n}`, kind: 'path', d: p.d, view: { w: 100, h: 100 }, ...box, fill: o.palette[p.f], stroke: 0,
      ...(p.op !== undefined && p.op !== 1 && { opacity: p.op }), render: 'canvas', overlap: true, ...(bleed && { bleed: true }), keys: sorted,
    };
    if (p.morph) {
      const mk = p.morph({ tS, tB, t1: tFade, animate }).filter((m) => m.t > 0 && m.t < tEnd).sort((a, b) => a.t - b.t);
      const clean: MorphKey[] = [];
      for (const m of mk) if (!clean.length || m.t - clean.at(-1)!.t >= 0.002) clean.push({ ...m, t: r3(m.t) });
      if (clean.length) out.morph = clean.slice(0, 12);
    }
    return out;
  });
  return {
    layers,
    top: { x: r3(cx - size / 2 + (art.top[0] * size) / 100), y: r3(cy - size / 2 + (art.top[1] * size) / 100) },
  };
}

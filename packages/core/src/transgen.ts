import { TRANSITION_PRESETS } from './effects.ts';

/** Generated transitions: an ffmpeg `xfade=custom` expression built from a per-pixel reveal-order mask. */
export type GenShape = 'linear' | 'radial' | 'diamond' | 'blinds' | 'checker' | 'clock' | 'pixel' | 'split' | 'band';
export interface GenSpec {
  shape: GenShape;
  /** Degrees (linear, blinds). 0 reveals left to right, 90 top to bottom. */
  angle?: number;
  /** Blinds slats 2-24, checker cells across 2-16, pixel block size 4-64 px. */
  count?: number;
  /** Soft edge fraction 0.01-0.3. */
  feather?: number;
  reverse?: boolean;
}

export const GEN_SHAPES: readonly GenShape[] = ['linear', 'radial', 'diamond', 'blinds', 'checker', 'clock', 'pixel', 'split', 'band'];

const num3 = (n: number) => String(Math.round(n * 1000) / 1000);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function linearMask(angle: number): string {
  const a = (angle * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const half = 0.5 * (Math.abs(c) + Math.abs(s)) || 0.5;
  // projection of (X/W-0.5, Y/H-0.5) on the unit vector, mapped from [-half,half] to [0,1]
  return `(((X/W-0.5)*${num3(c)}+(Y/H-0.5)*${num3(s)})/${num3(2 * half)}+0.5)`;
}

/** Normalized 0..1 reveal order per pixel, as an ffmpeg expression in X,Y,W,H. */
export function genMask(spec: GenSpec): string {
  const angle = spec.angle ?? 0;
  switch (spec.shape) {
    case 'linear': return linearMask(angle);
    case 'radial': return '(hypot(X-W/2,Y-H/2)/hypot(W/2,H/2))';
    case 'diamond': return '(abs(X-W/2)/W+abs(Y-H/2)/H)';
    case 'blinds': return `mod(${Math.round(clamp(spec.count ?? 8, 2, 24))}*${linearMask(angle)},1)`;
    case 'checker': {
      const n = Math.round(clamp(spec.count ?? 6, 2, 16));
      // square cells of width W/n; parity picks which half of the reveal a cell belongs to, local x orders within it
      return `(mod(floor(X*${n}/W)+floor(Y*${n}/W),2)*0.5+0.5*mod(X*${n}/W,1))`;
    }
    case 'clock': return '((atan2(Y-H/2,X-W/2)+PI)/(2*PI))';
    case 'pixel': {
      const b = Math.round(clamp(spec.count ?? 24, 4, 64));
      return `mod(abs(sin(floor(X/${b})*12.9898+floor(Y/${b})*78.233)*43758.5453),1)`;
    }
    case 'split': return '(abs(X-W/2)/(W/2))';
    case 'band': return '(abs(Y-H/2)/(H/2))';
  }
}

/** Full xfade custom expression: soft mix of A and B by Pe (eased progress expr) against the mask. */
export function genTransitionExpr(spec: GenSpec, Pe: string): string {
  const f = clamp(spec.feather ?? 0.1, 0.015, 0.3);
  const mask = spec.reverse ? `(1-${genMask(spec)})` : genMask(spec);
  const m = `clip((${Pe}*(1+${num3(f)})-(${mask}))/${num3(f)},0,1)`;
  return `A*(1-${m})+B*${m}`;
}

export function validateGen(spec: unknown): { ok: boolean; errors: string[]; spec?: GenSpec } {
  const errors: string[] = [];
  if (typeof spec !== 'object' || spec === null || Array.isArray(spec)) return { ok: false, errors: ['gen must be an object'] };
  const s = spec as Record<string, unknown>;
  if (typeof s.shape !== 'string' || !GEN_SHAPES.includes(s.shape as GenShape)) errors.push(`shape must be one of ${GEN_SHAPES.join('|')}`);
  const numField = (k: string, lo: number, hi: number): number | undefined => {
    if (s[k] === undefined) return undefined;
    if (typeof s[k] !== 'number' || !Number.isFinite(s[k])) { errors.push(`${k} must be a number`); return undefined; }
    return clamp(s[k] as number, lo, hi);
  };
  const angle = numField('angle', -360, 360);
  const countRaw = numField('count', 2, 64);
  const feather = numField('feather', 0.01, 0.3);
  if (s.reverse !== undefined && typeof s.reverse !== 'boolean') errors.push('reverse must be a boolean');
  if (errors.length) return { ok: false, errors };
  const shape = s.shape as GenShape;
  let count = countRaw;
  if (count !== undefined) {
    count = shape === 'blinds' ? clamp(count, 2, 24) : shape === 'checker' ? clamp(count, 2, 16) : shape === 'pixel' ? clamp(count, 4, 64) : count;
    count = Math.round(count);
  }
  const out: GenSpec = {
    shape,
    ...(angle !== undefined && { angle }),
    ...(count !== undefined && { count }),
    ...(feather !== undefined && { feather }),
    ...(s.reverse === true && { reverse: true }),
  };
  return { ok: true, errors: [], spec: out };
}

type Energy = 'calm' | 'medium' | 'high';
export interface Signature { spec: GenSpec; d: number; name: string }

function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
function stream(seed: string): () => number {
  let a = hash32(seed) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function signatureTransition(seed: string, energy: Energy): Signature {
  const r = stream(`${seed}|${energy}`);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length) % xs.length]!;
  const range = (lo: number, hi: number, step: number) => Math.round((lo + r() * (hi - lo)) / step) * step;
  const shapes: readonly GenShape[] = energy === 'calm' ? ['linear', 'radial', 'diamond'] : energy === 'medium' ? ['blinds', 'clock', 'split', 'band'] : ['checker', 'pixel', 'blinds'];
  const [fLo, fHi] = energy === 'calm' ? [0.15, 0.3] : energy === 'medium' ? [0.05, 0.15] : [0.01, 0.06];
  const [dLo, dHi] = energy === 'calm' ? [0.5, 0.7] : energy === 'medium' ? [0.35, 0.5] : [0.2, 0.32];
  const shape = pick(shapes);
  const feather = clamp(Math.round((fLo + r() * (fHi - fLo)) * 1000) / 1000, fLo, fHi);
  const d = clamp(Math.round((dLo + r() * (dHi - dLo)) * 100) / 100, dLo, dHi);
  const spec: GenSpec = { shape, feather };
  let tag = '';
  if (shape === 'linear' || shape === 'blinds') {
    spec.angle = pick([0, 15, 30, 45, 60, 90, 120, 135, 150, 180, 210, 270, 330]);
    tag = String(spec.angle);
  }
  if (shape === 'blinds') { spec.count = Math.round(range(4, 16, 1)); tag = String(spec.count); }
  if (shape === 'checker') { spec.count = Math.round(range(4, 10, 1)); tag = String(spec.count); }
  if (shape === 'pixel') { spec.count = pick([12, 16, 24, 32]); tag = String(spec.count); }
  if (r() < 0.5 && shape !== 'split' && shape !== 'band') spec.reverse = true;
  return { spec, d, name: `sig-${shape}${tag ? `-${tag}` : ''}` };
}

const XFADE_NAMES = ['fade', 'dissolve', 'fadeblack', 'fadewhite', 'wipeleft', 'wiperight', 'slideleft', 'slideright', 'slideup', 'smoothleft', 'smoothright', 'smoothup', 'smoothdown', 'circleopen', 'zoomin', 'radial', 'luma'];
const isKnown = (n: string) => n in TRANSITION_PRESETS || XFADE_NAMES.includes(n);

export function designTransitions(opts: { seed: string; energy: Energy; guideNames?: string[] }): { primary: string; secondary: string; signature: Signature; why: string[] } {
  const defaults: Record<Energy, [string, string]> = {
    calm: ['cinematic-dissolve', 'luma-fade'],
    medium: ['whip-blur-left', 'soft-wipe-right'],
    high: ['whip-blur-left', 'flash-cut'],
  };
  const why: string[] = [];
  const guide = [...new Set((opts.guideNames ?? []).filter((n) => n !== 'none' && n !== 'gen' && isKnown(n)))];
  const ignored = (opts.guideNames ?? []).filter((n) => !guide.includes(n));
  let [primary, secondary] = defaults[opts.energy];
  if (guide[0]) { primary = guide[0]; why.push(`primary '${primary}' from the research guide`); } else why.push(`primary '${primary}' is the ${opts.energy}-energy default`);
  if (guide[1]) { secondary = guide[1]; why.push(`secondary '${secondary}' from the research guide`); } else {
    if (secondary === primary) secondary = defaults[opts.energy][0] === primary ? defaults[opts.energy][1] : defaults[opts.energy][0];
    why.push(`secondary '${secondary}' is the ${opts.energy}-energy default for section changes`);
  }
  if (ignored.length) why.push(`ignored unknown guide transitions: ${ignored.join(', ')}`);
  const signature = signatureTransition(opts.seed, opts.energy);
  why.push(`signature '${signature.name}' (${signature.d}s) for the hook-to-body and final beats, derived from the reel's seed`);
  return { primary, secondary, signature, why };
}

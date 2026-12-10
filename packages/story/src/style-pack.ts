/**
 * Style packs: one JSON file per editing style under `styles/<id>/style.json` (plus a short GUIDE.md).
 * A pack bundles a style's look (theme, captions, grade), layout rules, pacing, sound and check
 * thresholds so an agent gets everything in one call. `stylePackOps` turns the look into ordinary ops.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arr, bool, num, obj, oneOf, record, str, formatIssues, FrameError, TRANSITIONS, type Infer } from '../../core/src/index.ts';
import type { KitTheme } from '../../motion/src/kit.ts';
import { MOMENT_KINDS } from './moments.ts';
import { DIRECT_EFFECTS, isDirectEntry, type EffectGrammar } from './direct.ts';

export const STYLE_PACK_SCHEMA = 'frame.style-pack/1';

const hex = str({ pattern: /^#[0-9a-fA-F]{6}$/ });
const pair = arr(num(), { min: 2, max: 2 });

const themeSchema = obj({
  surface: hex, ink: hex, muted: hex, line: hex, accent: hex, danger: hex, ok: hex,
  fonts: obj({ ui: str(), strong: str(), mono: str() }),
  radius: num({ min: 0, max: 100 }).optional(),
  shadow: obj({ color: str(), blur: num({ min: 0 }), y: num() }).optional(),
});

const captionsSchema = obj({
  style: oneOf(['kinetic', 'karaoke', 'clean', 'boxed', 'none'] as const).optional(),
  pos: oneOf(['lower', 'middle', 'upper'] as const).optional(),
  maxWords: num({ int: true, min: 1, max: 8 }).optional(),
  upper: bool().optional(),
  color: hex.optional(),
  accent: hex.optional(),
  size: num({ min: 0.4, max: 2.5 }).optional(),
  font: str().optional(),
  emphasis: bool().optional(),
  emphasisFont: str().optional(),
  engine: oneOf(['ass', 'canvas'] as const).optional(),
  motion: oneOf(['pop', 'rise', 'reveal', 'phrase', 'none'] as const).optional(),
  highlight: oneOf(['color', 'box', 'scale', 'none'] as const).optional(),
  stroke: num({ min: 0, max: 0.25 }).optional(),
  shadow: bool().optional(),
  tracking: num({ min: -0.1, max: 0.5 }).optional(),
  y: num({ min: 0.05, max: 0.95 }).optional(),
});

const gradeSchema = obj({
  exposure: num({ min: -3, max: 3 }).optional(),
  contrast: num({ min: 0.2, max: 3 }).optional(),
  temp: num({ min: 2000, max: 15000 }).optional(),
  tint: num({ min: -1, max: 1 }).optional(),
  saturation: num({ min: 0, max: 3 }).optional(),
  vibrance: num({ min: -1, max: 1 }).optional(),
  highlights: num({ min: -1, max: 1 }).optional(),
  shadows: num({ min: -1, max: 1 }).optional(),
  vignette: num({ min: 0, max: 1 }).optional(),
});

const packSchema = obj({
  schema: oneOf([STYLE_PACK_SCHEMA] as const),
  id: str({ min: 1, pattern: /^[a-z0-9][a-z0-9-]*$/ }),
  name: str({ min: 1 }),
  use: str({ min: 1 }),
  look: obj({ theme: themeSchema, captions: captionsSchema, grade: gradeSchema.optional() }),
  layout: obj({
    /** Min/max seconds of full-face at the start. */
    hookFull: pair,
    /** Allowed fraction of the duration spent in split. */
    splitShare: pair,
    maxSplitRun: num({ min: 1 }),
    /** Beat kinds kept full-face. */
    fullFor: arr(str()),
  }),
  /** maxPause/breath: how tight the speech is cut (`clean`); a reel is tighter than a vlog or a podcast. */
  pacing: obj({ maxStatic: num({ min: 0.5 }), shot: pair, maxPause: num({ min: 0.1, max: 3 }).optional(), breath: num({ min: 0, max: 0.3 }).optional(), land: num({ min: 0, max: 1.5 }).optional(), greetings: bool().optional() }),
  sound: obj({ lufs: num({ min: -40, max: 0 }), sfx: arr(str()), maxSfxPerMin: num({ min: 0 }), level: bool().optional() }),
  /** captionBand: where captions sit. intended: finding codes the style produces on purpose, each with why (the self-check counts them instead of reporting them). */
  checks: obj({ captionBand: pair, intended: record(str({ min: 1 })).optional() }),
  /** Effect grammar for `direct`: which effect each moment of the speech gets, how often, and how far apart. */
  effects: obj({
    jumpCuts: oneOf(['alternate', 'leave'] as const).optional(),
    tight: num({ min: 1, max: 1.3 }).optional(),
    perMin: num({ min: 0, max: 60 }),
    minGap: num({ min: 0.3, max: 10 }),
    /** Product names and the like: a lower bar for vocal stress. */
    keyTerms: arr(str({ min: 1 })).optional(),
    rules: arr(obj({ on: oneOf(MOMENT_KINDS), do: arr(str({ min: 1 }), { min: 1 }), sfx: str({ min: 1 }).optional(), min: num({ min: 0, max: 1 }).optional() }), { min: 1 }),
  }).optional(),
});

export type StylePack = Omit<Infer<typeof packSchema>, 'look' | 'layout' | 'pacing' | 'sound' | 'checks' | 'effects'> & {
  look: { theme: KitTheme; captions: Infer<typeof captionsSchema>; grade?: Infer<typeof gradeSchema> | undefined };
  layout: { hookFull: [number, number]; splitShare: [number, number]; maxSplitRun: number; fullFor: string[] };
  pacing: { maxStatic: number; shot: [number, number]; maxPause?: number | undefined; breath?: number | undefined; land?: number | undefined; greetings?: boolean | undefined };
  sound: { lufs: number; sfx: string[]; maxSfxPerMin: number; level?: boolean | undefined };
  checks: { captionBand: [number, number]; intended?: Record<string, string> | undefined };
  effects?: (EffectGrammar & { keyTerms?: string[] | undefined }) | undefined;
};

const defaultRoot = (): string => join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'styles');

function ids(root: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'style.json')))
    .map((d) => d.name)
    .sort();
}

function readPack(id: string, root: string): StylePack {
  const file = join(root, id, 'style.json');
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); }
  catch (e) { throw new FrameError('E_INPUT', `style pack '${id}' is not readable JSON: ${(e as Error).message}`); }
  const r = packSchema.parse(raw);
  if (!r.ok) throw new FrameError('E_INPUT', `style pack '${id}' is invalid: ${formatIssues(r.issues)}`);
  if (r.value.id !== id) throw new FrameError('E_INPUT', `style pack folder '${id}' declares id '${r.value.id}'`);
  const p = r.value;
  for (const [k, v] of [['layout.hookFull', p.layout.hookFull], ['layout.splitShare', p.layout.splitShare], ['pacing.shot', p.pacing.shot], ['checks.captionBand', p.checks.captionBand]] as const) {
    if (v[0]! > v[1]!) throw new FrameError('E_INPUT', `style pack '${id}' is invalid: ${k} min is above max`);
  }
  for (const r of p.effects?.rules ?? []) {
    for (const e of r.do) {
      if (!isDirectEntry(e, TRANSITIONS)) throw new FrameError('E_INPUT', `style pack '${id}' is invalid: effects rule '${r.on}' has unknown effect '${e}'`, `effects: ${DIRECT_EFFECTS.join(', ')}, transition:<type>; stack with '+'`);
    }
    if (r.sfx && !p.sound.sfx.includes(r.sfx)) throw new FrameError('E_INPUT', `style pack '${id}' is invalid: effects rule '${r.on}' uses sfx '${r.sfx}', not in sound.sfx`);
  }
  return p as unknown as StylePack;
}

export function listStylePacks(root: string = defaultRoot()): { id: string; name: string; use: string }[] {
  return ids(root).map((id) => {
    const p = readPack(id, root);
    return { id: p.id, name: p.name, use: p.use };
  });
}

export function loadStylePack(id: string, root: string = defaultRoot()): StylePack {
  if (!ids(root).includes(id)) {
    throw new FrameError('E_INPUT', `unknown style pack '${id}'. Available: ${ids(root).join(', ') || '(none)'}`);
  }
  return readPack(id, root);
}

/** The pack's pace: how `clean` tightens the speech for this style. */
export function stylePackPace(p: StylePack): { maxPause: number; breath: number; land?: number; greetings?: boolean } {
  return { maxPause: p.pacing.maxPause ?? 0.3, breath: p.pacing.breath ?? 0.06, ...(p.pacing.land !== undefined && { land: p.pacing.land }), ...(p.pacing.greetings !== undefined && { greetings: p.pacing.greetings }) };
}

/**
 * The ops that put a pack on a timeline: the style's pace (`clean`) first, because cutting shifts every
 * later time, then its effects on the moments of the speech (`direct`, when the pack has a grammar), captions,
 * optional grade and master loudness. Re-applying is safe: `clean` finds nothing left to cut on a timeline it
 * already tightened, and `direct` replaces its own previous effects.
 */
export function stylePackOps(p: StylePack): Record<string, unknown>[] {
  const ops: Record<string, unknown>[] = [{ op: 'clean', ...stylePackPace(p) }];
  // Then every take at one speech level, before anything is mixed on top.
  if (p.sound.level) ops.push({ op: 'level' });
  if (p.effects) ops.push({ op: 'direct', style: p.id });
  ops.push({ op: 'captions', ...p.look.captions });
  if (p.look.grade) ops.push({ op: 'color', ...p.look.grade });
  ops.push({ op: 'loudness', lufs: p.sound.lufs });
  // Last: the panels, split/full layout and meaning-coloured captions, read from the finished cut.
  if (p.layout.splitShare[1] > 0) ops.push({ op: 'visuals', style: p.id });
  return ops;
}

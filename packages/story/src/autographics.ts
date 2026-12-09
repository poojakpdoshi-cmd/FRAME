/**
 * Automatic graphics as scene compositions (audit #107/#132). The rule detectors (spoken figures, lists, keywords,
 * calls to action, a supplied title) used to emit flat legacy ASS presets (`stat`, `icons`, `keyword`, `cta`,
 * `title`). They now compile to the measured, safe-area-aware scene presets that carry the style profile, footage
 * backdrop contrast and subject avoidance: stat_counter, kinetic_list, keyword_pop, end_card and kinetic_title.
 *
 * Backward compatibility: an explicit `op gfx` with a legacy preset is untouched; `graphicsEngine:"legacy"` keeps the
 * old automatic route; and when a composition cannot be laid out (text that cannot fit, an unparseable figure) the
 * legacy preset is kept and the reason is returned, never dropped silently.
 */
import { compilePreset, type Box } from './presets.ts';
import type { Ratio } from '../../core/src/index.ts';

export const AUTO_GRAPHIC_PRESETS: Record<string, string> = { stat: 'stat_counter', icons: 'kinetic_list', keyword: 'keyword_pop', cta: 'end_card', title: 'kinetic_title' };

export interface AutoGraphicCtx {
  ratio: Ratio;
  captionPos?: 'lower' | 'middle' | 'upper';
  profile?: string;
  accent?: string;
  avoid?: Box[];
  backdrop?: number;
}

/** "$3.5M" → {prefix:"$", value:3.5, unit:"M"}; undefined when the figure is not a number with an optional unit. */
export function parseFigure(v: string): { prefix: string; value: number; unit: string } | undefined {
  const m = /^([$₹€£]?)(\d[\d,]*(?:\.\d+)?)\s*([%xkmbKMB]?)$/.exec(v.trim());
  if (!m) return undefined;
  const value = Number(m[2]!.replace(/,/g, ''));
  if (!Number.isFinite(value)) return undefined;
  return { prefix: m[1]!, value, unit: /^[kmb]$/.test(m[3]!) ? m[3]!.toUpperCase() : m[3]! };
}

/** The scene intent for a legacy automatic graphic, or why there is none. `at` is the scene start; `d` its length. */
export function sceneIntent(preset: string, props: Record<string, unknown>, at: number | string, d: number): { intent: Record<string, unknown> } | { why: string } {
  const duration = Math.round(Math.min(60, Math.max(0.8, d)) * 100) / 100;
  const base = { at: typeof at === 'number' ? at : 0, duration };
  if (preset === 'stat') {
    const f = parseFigure(String(props.value ?? ''));
    if (!f) return { why: `figure "${String(props.value)}" is not a plain number` };
    const label = typeof props.label === 'string' ? props.label : '';
    return { intent: { kind: 'stat_counter', ...base, stat: { ...f, label } } };
  }
  if (preset === 'icons') {
    const items = (props.items as { label?: string; at?: number }[] | undefined) ?? [];
    const rows = items.filter((x) => x.label).slice(0, 6).map((x) => ({ text: String(x.label).slice(0, 60), t: Math.max(0, Math.min(60, Math.round((x.at ?? 0) * 100) / 100)) }));
    if (rows.length < 2) return { why: 'a list needs at least two named items' };
    return { intent: { kind: 'kinetic_list', ...base, items: rows, mark: 'dot' } };
  }
  if (preset === 'keyword') {
    const text = String(props.text ?? '').trim();
    if (!text) return { why: 'empty keyword' };
    return { intent: { kind: 'keyword_pop', ...base, duration: Math.max(1.2, duration), title: text } };
  }
  if (preset === 'cta') {
    const text = String(props.text ?? '').trim();
    if (!text) return { why: 'empty call to action' };
    return { intent: { kind: 'end_card', ...base, title: text.slice(0, 80) } };
  }
  if (preset === 'title') {
    const text = String(props.text ?? '').trim();
    if (!text) return { why: 'empty title' };
    return { intent: { kind: 'kinetic_title', ...base, title: text, ...(typeof props.sub === 'string' && props.sub && { subtitle: props.sub }), sizeTier: 'hero' } };
  }
  return { why: `no scene composition for "${preset}"` };
}

/**
 * Compile one automatic graphic to scene op(s). `at` may be a timeline time or a `tl:<source s>` reference (plan items
 * map it later); the compiled spec's `at` is set back to it. Returns the legacy reason when it cannot be composed.
 */
export function autoGraphicOps(preset: string, props: Record<string, unknown>, at: number | string, d: number, ctx: AutoGraphicCtx): { ops: Record<string, unknown>[]; kind: string } | { why: string } {
  const it = sceneIntent(preset, props, at, d);
  if ('why' in it) return it;
  try {
    const r = compilePreset({
      profile: ctx.profile ?? 'editorial', ...(ctx.accent && { accent: ctx.accent }), platform: ctx.ratio === '9:16' ? 'reels' : 'default',
      ...(ctx.avoid?.length && { avoid: ctx.avoid }), ...(ctx.backdrop !== undefined && { backdrop: ctx.backdrop }), ...it.intent,
    }, { ratio: ctx.ratio, captionPos: ctx.captionPos === 'middle' ? 'lower' : ctx.captionPos });
    return { kind: String(it.intent.kind), ops: r.ops.map((op) => ({ ...op, spec: { ...(op.spec as object), at } })) };
  } catch (e) {
    return { why: `scene ${String(it.intent.kind)} could not be laid out: ${(e as Error).message.slice(0, 160)}` };
  }
}

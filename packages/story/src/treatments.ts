/**
 * FRAME Phase 12 — from creative opportunities to visual treatments.
 *
 * For each Phase 11 opportunity, a small set of candidate treatments is built from the existing composition engine
 * (presets → scene primitives: panels, media, text, charts, diagrams) or the existing b-roll path, scored, and one
 * is chosen. Scores are measured, not taste: readability of the media at its displayed size, overlap with the
 * presenter/subject and captions, and a density budget so compositions do not pile up. One design system (style
 * profile, accent, motion beat) is shared by every treatment of a production, so the graphics read as one family.
 *
 * Nothing is invented: a supporting visual needs a found genuine asset; figures and steps come from the transcript.
 */
import type { FootageAnalysis } from '../../media/src/footage.ts';
import type { LibraryEntry } from '../../media/src/library.ts';
import { compilePreset, STYLE_PROFILES, type Box } from './presets.ts';
import type { Opportunity } from './understanding.ts';
import { detectList, splitSentences } from './rules.ts';
import { mapToTimeline } from './plan.ts';

export interface Design {
  profile: keyof typeof STYLE_PROFILES & string;
  accent?: string;
  accent2?: string;
  panel?: string;
  panelEnd?: string;
  text?: string;
  muted?: string;
  headFamily?: string;
  bodyFamily?: string;
  textMotion?: string;
  captionStyle?: string;
  plate?: 'auto' | 'always' | 'never';
  rule?: 'auto' | 'none' | 'underline' | 'bar';
  brand?: { logo?: string; colors?: string[]; fonts?: { head?: string; body?: string } };
  surfacePreference?: 'paper-light' | 'editorial-ink' | 'bare-type' | 'studio-dark' | 'restrained';
  actRhythm?: string;
  reason: string;
  maxPerTenSeconds: number;
}
export interface Treatment {
  opportunity: string; at: [number, number]; kind: 'media-card' | 'media-split' | 'media-pip' | 'full-frame' | 'comparison-chart' | 'steps-diagram' | 'end-card' | 'none';
  score: number; reasons: string[]; ops: Record<string, unknown>[]; alternatives: { kind: string; score: number; why: string }[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

/**
 * One design system per production, from evidence: what is discussed (interfaces → a technical palette), how bright
 * the footage is (bright footage → light panels), and a user reference when present. Every profile's text/panel and
 * accent/accent-text pairs are checked for contrast (WCAG AA 4.5:1).
 */
export interface DesignOptions {
  genre?: string;
  tone?: string;
  referenceAccent?: string;
  designOverride?: {
    profile?: string; accent?: string; accent2?: string; panel?: string; panelEnd?: string;
    text?: string; muted?: string;
    rule?: 'auto' | 'none' | 'underline' | 'bar'; plate?: 'auto' | 'always' | 'never';
    fonts?: { head?: string; body?: string }; captionStyle?: string;
    surfacePreference?: Design['surfacePreference']; actRhythm?: string;
  };
  brand?: { logo?: string; colors?: string[]; fonts?: { head?: string; body?: string } };
}

/**
 * One design system per production, from evidence: user overrides / brand first, then tone, content,
 * footage brightness, and reference palette. Every profile's text/panel and accent pairs are checked for WCAG AA 4.5:1.
 */
export function designSystem(a: FootageAnalysis, opps: Opportunity[], opts: DesignOptions = {}): Design {
  const luma = a.observed.shots.length ? a.observed.shots.reduce((s, q) => s + q.luma * (q.t1 - q.t0), 0) / Math.max(1e-6, a.observed.shots.reduce((s, q) => s + q.t1 - q.t0, 0)) : 100;
  const product = opps.some((o) => o.kind === 'supporting-visual');
  const ov = opts.designOverride;
  let profile: Design['profile'] = 'editorial', why = 'neutral editorial palette';
  const warmCalmTone = !!opts.tone && /^(calm|minimal|restrained|warm|gentle|intimate|soft|reflective)$/i.test(opts.tone.trim());
  if (ov?.profile && STYLE_PROFILES[ov.profile]) { profile = ov.profile; why = `user-selected ${profile} profile`; }
  else if (opts.genre === 'sports') { profile = 'sports'; why = 'sports content'; }
  else if (opts.tone === 'energetic' || opts.tone === 'playful') { profile = 'bold'; why = `${opts.tone} tone: bold display contrast`; }
  else if (opts.genre === 'cinematic') { profile = 'documentary'; why = 'cinematic footage: muted, low-saturation graphics'; }
  else if (warmCalmTone && (!product || luma > 135)) { profile = 'minimal'; why = `${opts.tone} tone: light paper / minimal surface without heavy dark boxes`; }
  else if (product && luma <= 165) { profile = 'tech'; why = 'interfaces are discussed: cool technical palette that frames screenshots without competing'; }
  else if (luma > 138) { profile = 'minimal'; why = `bright footage (mean luma ${Math.round(luma)}): light panels and open negative space`; }
  else if (opts.genre === 'documentary') { profile = 'documentary'; why = 'documentary framing: restrained low-saturation surfaces'; }
  const P = STYLE_PROFILES[profile]!;
  const pal = P.palette;
  const resolvedPanel = ov?.panel ?? pal.panel;
  const resolvedPanelEnd = ov?.panelEnd ?? (ov?.panel ? ov.panel : pal.panelEnd);
  const autoTextForPanel = lum(resolvedPanel.slice(0, 7)) > 0.36 ? '#0F172A' : '#F8FAFC';
  const autoMutedForPanel = lum(resolvedPanel.slice(0, 7)) > 0.36 ? '#475569' : '#CBD5E1';
  const resolvedText = ov?.text ?? (ov?.panel ? autoTextForPanel : pal.text);
  const resolvedMuted = ov?.muted ?? (ov?.panel ? autoMutedForPanel : pal.muted);
  if (!ov?.panel && !ov?.text && contrast(resolvedText.slice(0, 7), resolvedPanel.slice(0, 7)) < 4.5) profile = 'editorial';
  const candAccent = ov?.accent ?? opts.brand?.colors?.[0] ?? opts.referenceAccent;
  const accent = candAccent && contrast(candAccent.slice(0, 7), STYLE_PROFILES[profile]!.palette.accentText.slice(0, 7)) >= 3.5
    ? candAccent
    : candAccent && ov?.accent
      ? candAccent
      : undefined;
  const accent2 = ov?.accent2 ?? opts.brand?.colors?.[1] ?? STYLE_PROFILES[profile]!.palette.accent2;
  const headFamily = ov?.fonts?.head ?? opts.brand?.fonts?.head ?? STYLE_PROFILES[profile]!.head;
  const bodyFamily = ov?.fonts?.body ?? opts.brand?.fonts?.body ?? STYLE_PROFILES[profile]!.body;
  const inferredSurface: Design['surfacePreference'] = ov?.plate === 'never' || warmCalmTone
    ? (profile === 'minimal' ? 'paper-light' : 'bare-type')
    : profile === 'minimal' || lum(resolvedPanel.slice(0, 7)) > 0.45 ? 'paper-light'
    : profile === 'documentary' ? 'bare-type'
    : profile === 'tech' ? 'studio-dark'
    : luma >= 120 ? 'bare-type' : 'editorial-ink';
  const surfacePreference: Design['surfacePreference'] = ov?.surfacePreference ?? inferredSurface;
  const inferredRhythm = warmCalmTone || profile === 'documentary'
    ? 'prefer bare kinetic typography or unobstructed footage; hold frames calmly across emotional pauses'
    : profile === 'minimal'
      ? 'pair light paper panels cleanly with full-frame media or open negative space; vary bare headlines and structured layouts across acts'
      : 'alternate full-canvas explanations/focus cutaways, bare kinetic emphasis, and structured compose panels rather than repeating identical dark cards';
  const actRhythm = ov?.actRhythm ?? inferredRhythm;
  return {
    profile,
    ...(accent && { accent }),
    accent2,
    panel: resolvedPanel,
    panelEnd: resolvedPanelEnd,
    text: resolvedText,
    muted: resolvedMuted,
    headFamily,
    bodyFamily,
    textMotion: STYLE_PROFILES[profile]!.textMotion,
    captionStyle: ov?.captionStyle ?? (profile === 'minimal' || profile === 'documentary' ? 'clean' : 'kinetic'),
    ...(ov?.plate && { plate: ov.plate }),
    ...(ov?.rule && { rule: ov.rule }),
    ...(opts.brand && { brand: opts.brand }),
    surfacePreference,
    actRhythm,
    reason: `${why}${ov?.panel ? `; custom panel ${resolvedPanel}` : ''}${accent ? `; accent ${accent}` : ''}`,
    maxPerTenSeconds: 2,
  };
}

const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)) * Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2));
const boxOf = (l: { x: number; y: number; w: number; h: number }) => ({ x: l.x, y: l.y, w: l.w, h: l.h });

/** Regions to keep clear: the presenter / primary subject (from analysis). */
export function subjectBoxes(a: FootageAnalysis, ratio: string): Box[] {
  const p = a.inferred.presenter;
  const out: Box[] = [];
  if (p && p.confidence >= 0.4) out.push({ x: p.x, y: p.y, w: p.w, h: p.h });
  else {
    const g = gridPresenter(a);
    if (g) out.push(g);
    if (p) out.push({ x: p.x, y: p.y, w: p.w, h: p.h });
  }
  // In a vertical crop of landscape footage the subject sits in the centre column.
  if (!out.length && ratio === '9:16' && a.asset.w > a.asset.h) out.push({ x: 0.5, y: 0.6, w: 0.5, h: 0.45 });
  return out;
}

/**
 * Regions graphics must keep clear of: the subject, plus text already burned into the source (a title, someone
 * else's captions). The text boxes are in source-frame fractions, so they are added only when the source frame is
 * shown whole (its aspect matches the output's); a crop moves them.
 */
export function keepClear(a: FootageAnalysis, ratio: string): Box[] {
  const out = subjectBoxes(a, ratio);
  const [rw, rh] = ratio.split(':').map(Number);
  const same = rw && rh && a.asset.w && a.asset.h ? Math.abs((a.asset.w / a.asset.h) / (rw / rh) - 1) < 0.08 : false;
  if (same) for (const t of a.inferred.layout?.text ?? []) out.push({ x: (t.x0 + t.x1) / 2, y: (t.y0 + t.y1) / 2, w: t.x1 - t.x0 + 0.02, h: t.y1 - t.y0 + 0.02 });
  return out;
}

/** Unified presenter region (high-confidence face/semantic presenter, else grid activity or union). */
export function presenterBox(a: FootageAnalysis, ratio = '9:16'): Box | undefined {
  const boxes = subjectBoxes(a, ratio);
  if (!boxes.length) return undefined;
  if (boxes.length === 1) return boxes[0];
  const x0 = Math.min(...boxes.map((b) => b.x - b.w / 2)), x1 = Math.max(...boxes.map((b) => b.x + b.w / 2));
  const y0 = Math.min(...boxes.map((b) => b.y - b.h / 2)), y1 = Math.max(...boxes.map((b) => b.y + b.h / 2));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

/**
 * Presenter estimate when no face model ran: a talking head is the one moving, detailed thing in a static frame, so
 * the 3×3 activity grid shows it as a dominant centre column with a quiet top row. The head is the busiest cell of
 * the centre column's upper two rows; the box covers it with a margin for hair and gestures. Without that pattern
 * (screen recordings, landscapes, busy scenes) nothing is assumed.
 */
export function gridPresenter(a: FootageAnalysis): Box | undefined {
  const g = a.observed.gridActivity;
  if (!g || g.length !== 9 || (a.inferred.presenter && a.inferred.presenter.confidence >= 0.4)) return undefined;
  const col = [g[1]!, g[4]!, g[7]!], side = [g[0]!, g[2]!, g[3]!, g[5]!];
  const peak = Math.max(...col), sideMean = side.reduce((x, y) => x + y, 0) / side.length;
  if (peak < 0.5 || col[0]! > 0.45 || sideMean > peak * 0.5) return undefined;
  const row = col[1]! >= col[0]! ? 1 : 0;
  return { x: 0.5, y: row === 1 ? 0.5 : 0.2, w: 0.46, h: 0.36 };
}

/** Named shot sizes as scale over the source framing (a talking-head source is usually a medium-wide). */
export const SHOT_SCALE = { wide: 1, medium: 1.12, close: 1.34, extreme: 1.62 } as const;
export type ShotSize = keyof typeof SHOT_SCALE;

/**
 * Framing for a shot size around a subject box: the scale, and the zoom's fixed point chosen so the top of the
 * subject keeps professional headroom (~12 % of the frame) and the subject stays horizontally centred on itself.
 * Upscaling a low-resolution source costs sharpness: callers should prefer medium/close on sources ≥ 720 px wide.
 */
export function shotFraming(subject: Box | undefined, size: ShotSize, srcW?: number, eyeline?: number): { base: number; focus: { x: number; y: number }; clamped?: boolean } {
  const rawZ = SHOT_SCALE[size];
  const clamped = Boolean(srcW && srcW < 720 && rawZ > 1.25);
  const z = clamped ? 1.25 : rawZ;
  if (!subject && eyeline === undefined || z === 1) return { base: z, focus: { x: 0.5, y: 0.45 }, ...(clamped && { clamped: true }) };
  const clamp = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
  const fx = subject ? clamp(subject.x) : 0.5;
  const subjTop = subject ? subject.y - subject.h / 2 : 0.3;
  const targetTop = Math.min(subjTop, 0.18);
  const rawFy = eyeline !== undefined
    ? clamp((eyeline * z - 0.33) / (z - 1))
    : Math.min(0.68, Math.max(0.15, clamp((subjTop * z - targetTop) / (z - 1))));
  const fy = eyeline !== undefined ? rawFy : clamp(rawFy);
  return { base: z, focus: { x: fx, y: fy }, ...(clamped && { clamped: true }) };
}

/** Choose shot scale for a narrative section from role, alternation index, reference distribution, and source width. */
export function sectionShotScale(roleOrPurpose: string | undefined, idx: number, refDist?: { wide: number; medium: number; close: number }, srcW?: number): 'wide' | 'medium' | 'close' {
  const canClose = !srcW || srcW >= 720;
  if (roleOrPurpose === 'hook' || roleOrPurpose === 'proof' || roleOrPurpose === 'cta') return canClose ? 'close' : 'medium';
  if (refDist && refDist.close > refDist.wide + 0.2 && canClose) return idx % 2 === 0 ? 'close' : 'medium';
  if (refDist && refDist.wide > refDist.close + 0.2) return idx % 2 === 0 ? 'wide' : 'medium';
  const ladder: ('wide' | 'medium' | 'close')[] = canClose ? ['medium', 'close', 'wide'] : ['wide', 'medium'];
  return ladder[idx % ladder.length]!;
}

/** Measured mean luma of the footage at source time t (its shot), or of the whole asset: the backdrop of overlaid type. */
export function backdropLuma(a: FootageAnalysis, t?: number): number | undefined {
  const shots = a.observed.shots ?? [];
  const s = t === undefined ? undefined : shots.find((x) => t >= x.t0 && t < x.t1);
  if (s && Number.isFinite(s.luma)) return s.luma;
  const q = a.observed.quality ?? [];
  return q.length ? q.reduce((m, x) => m + x.luma, 0) / q.length : undefined;
}

const MARK = /^(first(ly)?|then|next|after(wards)?|finally|lastly|second(ly)?|third(ly)?)$/i;
/** Ordered steps from sequence words ("first …, then …, and finally …"); labels are the spoken words, shortened. */
export function steps(ws: { w: string; s: number }[]): { label: string; t: number }[] | undefined {
  const out: { label: string; t: number }[] = [];
  for (let i = 0; i < ws.length; i++) {
    const c = ws[i]!.w.replace(/[^\w']/g, '');
    if (!MARK.test(c) || (c.toLowerCase() === 'after' && !/^(that|this)$/i.test(ws[i + 1]?.w.replace(/\W/g, '') ?? ''))) continue;
    let j = i + 1 + (c.toLowerCase() === 'after' ? 1 : 0);
    const lab: string[] = [];
    for (; j < ws.length && !MARK.test(ws[j]!.w.replace(/[^\w']/g, '')); j++) { lab.push(ws[j]!.w); if (/[,.;!?]$/.test(ws[j]!.w)) break; }
    const words = lab.map((x) => x.replace(/[,.;!?]$/, '')).filter((x) => !/^(and|you|we|i|just)$/i.test(x));
    if (words.length) out.push({ label: words.slice(0, 4).join(' ').replace(/^\w/, (m) => m.toUpperCase()), t: ws[i]!.s });
  }
  return out.length >= 3 ? out : undefined;
}

export function chooseTreatments(opps: Opportunity[], a: FootageAnalysis, design: Design, ctx: { ratio: string; captionPos: 'lower' | 'upper' | 'middle'; library: LibraryEntry[]; words: { w: string; s: number; e: number }[]; source?: string; ranges?: [number, number][]; segments?: { id: string; density?: { wps: number; figures: number } }[] }): Treatment[] {
  const out: Treatment[] = [];
  const avoid = keepClear(a, ctx.ratio);
  const backdrop = backdropLuma(a);
  const srcUsed: [number, number][] = [];
  const tlUsed: [number, number][] = [];
  const toTl = (t: number) => (ctx.ranges ? mapToTimeline(ctx.ranges, t) : undefined) ?? t;
  const recordUsed = (at: [number, number], spanDur: number) => {
    srcUsed.push(at);
    const tl0 = toTl(at[0]);
    tlUsed.push([tl0, tl0 + spanDur]);
  };
  // Density (#61): adapt minimum breathing cooldown from spoken words/s (fast dense speech gets wider gap).
  const gapFor = (segId: string) => {
    const wps = ctx.segments?.find((s) => s.id === segId)?.density?.wps ?? 2.6;
    return wps > 3.2 ? 2.4 : wps < 2.2 ? 1.1 : 1.5;
  };
  const budgetOk = (at: [number, number], segId = '', spanDur = at[1] - at[0]) => {
    const gap = gapFor(segId);
    const tl0 = toTl(at[0]), tl1 = tl0 + spanDur;
    const tlOverlap = ctx.ranges ? tlUsed.some(([x, y]) => tl0 < y + 0.05 && tl1 + 0.05 > x) : false;
    return !tlOverlap && !srcUsed.some(([x, y]) => at[0] < y + gap && at[1] + gap > x) && srcUsed.filter(([x]) => Math.abs(x - at[0]) < 10).length < design.maxPerTenSeconds;
  };
  // Presets validate asset ids; library references are compiled under a placeholder id and restored afterwards.
  const relib = (ops: Record<string, unknown>[], id: string) => JSON.parse(JSON.stringify(ops).replaceAll(`"LIBREF_${id}"`, JSON.stringify(`library:${id}`))) as Record<string, unknown>[];
  const preset = (intent: Record<string, unknown>) => compilePreset({ profile: design.profile, ...(design.accent && { accent: design.accent }), platform: ctx.ratio === '9:16' ? 'reels' : 'default', avoid, ...(backdrop !== undefined && { backdrop }), ...intent }, { ratio: ctx.ratio as never, captionPos: ctx.captionPos === 'middle' ? 'lower' : ctx.captionPos });
  const sentences = splitSentences(ctx.words.map((w, k) => ({ ...w, src: 'v1', i: k, k })) as never);
  for (const original of [...opps].sort((x, y) => (x.priority === 'essential' ? 0 : 1) - (y.priority === 'essential' ? 0 : 1))) {
    // A figure becomes useful when it is spoken, not at the start of its introductory sentence.
    // This also preserves the clean interval after an earlier supporting visual.
    const figure = original.kind === 'motion-graphic' && original.evidence.includes('figure')
      ? ctx.words.find((w) => w.s >= original.at[0] && w.s < original.at[1] && /\d/.test(w.w)) : undefined;
    const o: Opportunity = figure ? { ...original, at: [figure.s, original.at[1]] } : original;
    // Fit inside the edit: a composition may not run past the end of the retained footage.
    const tlAt = ctx.ranges ? mapToTimeline(ctx.ranges, o.at[0]) : undefined;
    const containing = ctx.ranges?.find(([a, b]) => o.at[0] >= a && o.at[0] < b);
    const room = ctx.ranges && tlAt !== undefined ? Math.min(ctx.ranges.reduce((sum, [x, y]) => sum + y - x, 0) - tlAt, containing ? containing[1] - o.at[0] : 0) - 0.1 : Infinity;
    const dur = r2(Math.min(5, room, Math.max(2, o.at[1] - o.at[0] + 0.4)));
    if (dur < 1.5 && o.kind !== 'preserve' && o.kind !== 'emphasis') { out.push({ opportunity: o.id, at: o.at, kind: 'none', score: 0, reasons: [`only ${r2(Math.max(0, room))} s of the edit remain after this point`], ops: [], alternatives: [] }); continue; }
    if (o.kind === 'preserve' || o.kind === 'emphasis') continue; // nothing is added (preserve) or it stays a creative revision
    if (!budgetOk(o.at, o.segment, dur) && o.priority !== 'essential') { out.push({ opportunity: o.id, at: o.at, kind: 'none', score: 0, reasons: ['density budget: another composition within 10 s or speech cadence gap'], ops: [], alternatives: [] }); continue; }
    if (o.kind === 'cta' && o.cta) {
      try {
        const endDur = Math.min(4, Math.max(2, o.at[1] - o.at[0] + 0.5));
        const r = preset({ kind: 'end_card', at: o.at[0], duration: endDur, title: o.cta.title, ...(o.cta.subtitle && { subtitle: o.cta.subtitle }) });
        out.push({ opportunity: o.id, at: o.at, kind: 'end-card', score: 0.62, reasons: [`closing CTA extracted from spoken words ("${o.cta.title}")`], ops: r.ops.map((op) => ({ ...op, spec: { ...(op.spec as object), at: `tl:${o.at[0]}` } })), alternatives: [{ kind: 'captions', score: 0.4, why: 'captions only without CTA card' }] });
        recordUsed(o.at, endDur);
      } catch { /* skips if unsafe */ }
      continue;
    }
    if (o.kind === 'supporting-visual' && o.need?.found) {
      const e = ctx.library.find((x) => x.id === o.need!.found!.asset);
      const aspect = e?.w && e?.h ? e.w / e.h : 16 / 9;
      const isVideo = e?.kind === 'video';
      const cands: Treatment[] = [];
      // Candidate A: floating card (keeps the presenter on screen).
      try {
        const r = preset({ kind: 'media_card', asset: `LIBREF_${o.need.found.asset}`, aspect, mediaVideo: isVideo, title: o.need.describe.match(/of ([^,]+?)( showing|$)/)?.[1]?.slice(0, 40), at: o.at[0], duration: dur });
        const media = r.spec.layers.find((l) => l.id === 'media')!;
        const W = ctx.ratio === '9:16' ? 1080 : ctx.ratio === '1:1' ? 1080 : 1920;
        const shownPx = media.w * W, sourcePx = e?.w ?? 1280;
        const readable = Math.min(1, shownPx / Math.min(sourcePx, 1000));
        const blocked = avoid.reduce((s, b) => s + overlap(boxOf(r.spec.layers.find((l) => l.id === 'panel')!), b) / Math.max(1e-6, b.w * b.h), 0);
        const score = r2(0.6 * readable + 0.4 * (1 - Math.min(1, blocked * 2)));
        cands.push({ opportunity: o.id, at: o.at, kind: 'media-card', score, reasons: [`screenshot shown ${Math.round(shownPx)} px wide (${Math.round(readable * 100)} % of its legible size)`, `covers ${Math.round(blocked * 100)} % of the subject region`, ...r.corrections.map((c) => c.msg).slice(0, 1)], ops: relib(r.ops.map((op) => ({ ...op, spec: { ...(op.spec as object), at: `tl:${o.at[0]}` } })), o.need.found.asset), alternatives: [] });
      } catch (err) { cands.push({ opportunity: o.id, at: o.at, kind: 'media-card', score: 0, reasons: [`card does not fit: ${(err as Error).message}`], ops: [], alternatives: [] }); }
      // Candidate C: split composition — the screenshot large, the presenter's own footage (unaltered, its background
      // untouched) in a card beside or below it. Only when the presenter is on screen and the span is one continuous
      // retained range, so the presenter's picture stays in sync with their voice.
      const cont = ctx.ranges?.some(([x, y]) => x <= o.at[0] + 1e-3 && y >= o.at[0] + dur - 1e-3);
      if (ctx.source && a.inferred.presenter && a.inferred.presenter.confidence >= 0.4) {
        if (!cont) cands.push({ opportunity: o.id, at: o.at, kind: 'media-split', score: 0, reasons: ['split skipped: the span crosses a cut, so the presenter card would drift out of sync'], ops: [], alternatives: [] });
        else try {
          const r = preset({ kind: 'media_split', asset: `LIBREF_${o.need.found.asset}`, aspect, mediaVideo: isVideo, asset2: ctx.source, in2: o.at[0], aspect2: ctx.ratio === '9:16' ? 1 : a.asset.w / a.asset.h > 1.2 ? 4 / 3 : 3 / 4, title: o.need.describe.match(/of ([^,]+?)( showing|$)/)?.[1]?.slice(0, 40), at: o.at[0], duration: dur });
          const m = r.spec.layers.find((l) => l.id === 'primary')!;
          const W = ctx.ratio === '16:9' ? 1920 : 1080, shownPx = m.w * W, readable = Math.min(1, shownPx / Math.min(e?.w ?? 1280, 1000));
          cands.push({ opportunity: o.id, at: o.at, kind: 'media-split', score: r2(0.6 * readable + 0.4 * 0.8), reasons: [`screenshot shown ${Math.round(shownPx)} px wide (${Math.round(readable * 100)} % of its legible size)`, 'presenter stays visible, unaltered, in their own card'], ops: relib(r.ops.map((op) => ({ ...op, spec: { ...(op.spec as object), at: `tl:${o.at[0]}` } })), o.need.found.asset), alternatives: [] });
        } catch (err) { cands.push({ opportunity: o.id, at: o.at, kind: 'media-split', score: 0, reasons: [`split does not fit: ${(err as Error).message}`], ops: [], alternatives: [] }); }
      }
      // Candidate D (Phase 13): picture-in-picture — the screen at the largest readable size, the presenter's own
      // footage in a rounded speaker card. Same conditions as the split (presenter on screen, continuous span).
      if (ctx.source && a.inferred.presenter && a.inferred.presenter.confidence >= 0.4 && cont) {
        try {
          const r = preset({ kind: 'media_pip', asset: `LIBREF_${o.need.found.asset}`, aspect, mediaVideo: isVideo, asset2: ctx.source, in2: o.at[0], aspect2: 1, title: o.need.describe.match(/of ([^,]+?)( showing|$)/)?.[1]?.slice(0, 40), at: o.at[0], duration: dur });
          const m = r.spec.layers.find((l) => l.id === 'screen')!;
          const W = ctx.ratio === '16:9' ? 1920 : 1080, shownPx = m.w * W, readable = Math.min(1, shownPx / Math.min(e?.w ?? 1280, 1000));
          cands.push({ opportunity: o.id, at: o.at, kind: 'media-pip', score: r2(0.6 * readable + 0.4 * 0.7), reasons: [`screen shown ${Math.round(shownPx)} px wide (${Math.round(readable * 100)} % of its legible size)`, 'presenter stays visible, unaltered, in a rounded speaker card'], ops: relib(r.ops.map((op) => ({ ...op, spec: { ...(op.spec as object), at: `tl:${o.at[0]}` } })), o.need.found.asset), alternatives: [] });
        } catch (err) { cands.push({ opportunity: o.id, at: o.at, kind: 'media-pip', score: 0, reasons: [`pip does not fit: ${(err as Error).message}`], ops: [], alternatives: [] }); }
      }
      // Candidate B: full-frame contained cutaway (always readable; hides the presenter).
      cands.push({ opportunity: o.id, at: o.at, kind: 'full-frame', score: r2(0.6 + 0.4 * (avoid.length ? 0.35 : 1)), reasons: ['full frame, contained over a blurred fill: maximal legibility', ...(avoid.length ? ['hides the presenter for the cutaway'] : [])], ops: [{ op: 'broll', src: `library:${o.need.found.asset}`, at: `tl:${o.at[0]}`, d: dur, fit: 'blur' }], alternatives: [] });
      cands.sort((x, y) => y.score - x.score);
      const best = { ...cands[0]!, alternatives: cands.slice(1).map((c) => ({ kind: c.kind, score: c.score, why: c.reasons[0]! })) };
      out.push(best); recordUsed(o.at, dur); continue;
    }
    if (o.kind === 'motion-graphic') {
      const sent = sentences.find((s) => s.s <= o.at[0] + 0.3 && s.e >= o.at[0]) ?? sentences.find((s) => s.s >= o.at[0] && s.s < o.at[1]);
      const text = sent?.words.map((w) => w.w).join(' ') ?? '';
      const nums = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(%|percent|minutes?|hours?|seconds?|days?|x|times)?\s*([a-z]+)?/gi)].map((m) => ({ v: Number(m[1]!.replace(',', '.')), unit: (m[2] ?? '').replace(/percent/i, '%'), label: (m[3] ?? '').toLowerCase() }));
      const list = (sent && steps(sent.words)) ?? (sent ? detectList(sent as never) : undefined);
      if (nums.length >= 2 && nums[0]!.unit === nums[1]!.unit) {
        // A comparison of two spoken figures with the same unit: a bar chart makes the difference visible.
        const labels = /\bfrom\b.*\bto\b/i.test(text) ? ['before', 'after'] : nums.slice(0, 2).map((n, i) => n.label || `value ${i + 1}`);
        const title = labels[1] === 'after' ? `Before and after${nums[0]!.unit ? ` (${nums[0]!.unit})` : ''}` : text.replace(/[.!?]$/, '').slice(0, 60);
        const r = preset({ kind: 'dynamic_chart', at: o.at[0], duration: dur, title, chart: { chartType: 'bar', data: nums.slice(0, 2).map((n, i) => ({ label: labels[i]!.slice(0, 20), value: n.v })), unit: nums[0]!.unit === '%' ? '%' : '', ...(labels[1] === 'after' && { highlight: 'after' }) } });
        out.push({ opportunity: o.id, at: o.at, kind: 'comparison-chart', score: 0.7, reasons: [...(labels[1] === 'after' ? ['a change over time: the result carries the accent'] : []), `two spoken figures with one unit (${nums.slice(0, 2).map((n) => `${n.v} ${n.unit}`.trim()).join(' vs ')})`], ops: r.ops.map((op) => ({ ...op, spec: { ...(op.spec as object), at: `tl:${o.at[0]}` } })), alternatives: [{ kind: 'stat', score: 0.5, why: 'single number card loses the comparison' }] });
        recordUsed(o.at, dur); continue;
      }
      if (list && list.length >= 3) {
        const diagDur = Math.min(room, Math.max(dur, Math.min(6, o.at[1] - o.at[0] + 0.8)));
        const r = preset({ kind: 'animated_diagram', at: o.at[0], duration: diagDur, nodes: list.slice(0, 6).map((l) => l.label.slice(0, 40)), edges: list.slice(0, 6).slice(1).map((_, i) => [i, i + 1]), layout: ctx.ratio === '9:16' ? 'column' : 'row' });
        out.push({ opportunity: o.id, at: o.at, kind: 'steps-diagram', score: 0.68, reasons: [`${list.length} enumerated steps: a connected sequence shows order and progress`], ops: r.ops.map((op) => ({ ...op, spec: { ...(op.spec as object), at: `tl:${o.at[0]}` } })), alternatives: [{ kind: 'icons', score: 0.5, why: 'icon row shows items but not their order' }] });
        recordUsed(o.at, diagDur); continue;
      }
      // A single figure keeps the existing stat graphic from the plan; nothing extra here.
    }
  }
  return out;
}

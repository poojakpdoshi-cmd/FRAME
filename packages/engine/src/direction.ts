/**
 * FRAME creative direction (frame.direction/1) — the interface between an AI Creative Director (any capable model or a
 * human editor) and FRAME's compiler.
 *
 * The director reads compact evidence (`section:"script"`: numbered sentences with source and timeline times;
 * `section:"opportunities"`, `video_inspect what:"brief"`) and writes a short list of beats: WHAT should happen, WHERE
 * in the speech, and WHY. FRAME resolves anchors to frames, lays graphics out with the production's design system
 * (clear of the presenter and captions), enforces the genuine-asset rule, compiles through the existing presets and
 * operations, and reports per beat what was compiled or refused and why. Directions persist in the production, so
 * revisions and re-runs never wipe them, and only the stages they affect recompute.
 */
import { TmepError, layout, resolveAnchor, type Timeline, type TlWord } from '../../core/src/index.ts';
import { visualSceneSchema } from '../../core/src/scene.ts';
import { autoCorrectScenes } from '../../motion/src/scene.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import type { LibraryEntry } from '../../media/src/library.ts';
import { compilePreset, STYLE_PROFILES } from '../../story/src/presets.ts';
import { understand as storyUnderstand } from '../../story/src/creative.ts';
import { backdropLuma, subjectBoxes, presenterBox, shotFraming, type Design } from '../../story/src/treatments.ts';
import { SFX_KINDS } from '../../render/src/sfx.ts';

export const DIRECTION_VERSIONS = ['frame.direction/1', 'frame.direction/2'] as const;
export const DIRECTION_SCHEMA = 'frame.direction/2';
export const BEAT_KINDS = [
  'title', 'keyword', 'hook', 'quote', 'lower_third', 'chapter', 'stat', 'compare', 'end_card', 'compose',
  'card', 'split', 'pip', 'chart', 'steps', 'ui', 'callout', 'broll',
  'punch', 'shot', 'scene', 'music', 'grade', 'freeze', 'speed', 'transition', 'sfx', 'preserve', 'focus', 'list',
] as const;
export type BeatKind = (typeof BEAT_KINDS)[number];
export interface BeatStyle {
  profile?: string; accent?: string; accent2?: string; panel?: string; headFamily?: string; bodyFamily?: string;
}
export interface Beat {
  id?: string;
  /** "@spoken phrase" | "w:N" | "c:clip" | "b:N" | "downbeat:N" | timeline seconds | {sentence:"<src>:<n>"}. */
  at: string | number | { sentence: string };
  kind: BeatKind; d?: number; why?: string;
  /** Snap graphic/SFX/transition timing to nearest music beat within +-80ms (outside words). */
  snap?: boolean;
  /** Text the director writes (titles, keywords, labels) — the director owns its wording. */
  title?: string; subtitle?: string; label?: string;
  /** Styling & placement controls (frame.direction/2). */
  style?: BeatStyle;
  place?: 'auto' | 'top' | 'upper' | 'center' | 'lower' | 'free' | { x: number; y: number };
  variant?: 'auto' | 'plate' | 'bare' | 'band' | 'fullscreen' | 'zoom';
  rule?: 'auto' | 'none' | 'underline' | 'bar';
  sizeTier?: 'auto' | 'hero' | 'headline' | 'sub';
  textMotion?: 'auto' | 'mask-rise' | 'typewriter' | 'pop-emph' | 'highlight-sweep';
  icon?: string;
  section?: string | number;
  /** Library entry ("library:L1" or "L1") or project asset id. */
  asset?: string; genuine?: boolean;
  /** In-point in media (for split, pip, broll, focus, ui) and source crop region. */
  in?: number;
  region?: { x: number; y: number; w: number; h: number };
  marker?: string;
  spotlight?: boolean;
  /** compose: declarative multi-block composition without manual pixel coordinates. */
  layout?: 'auto' | 'row' | 'column' | 'grid' | 'stack' | 'split' | 'columns' | 'band-top' | 'band-lower' | 'overlay';
  blocks?: Record<string, unknown>[];
  /** Visual asset need (if media is missing, surfaced cleanly as an open requirement). */
  need?: string;
  chart?: { chartType: string; data: { label: string; value: number }[]; unit?: string; highlight?: string };
  stat?: { prefix?: string; value: number; unit?: string; label?: string };
  compare?: { leftTitle: string; leftPoints: string[]; rightTitle: string; rightPoints: string[] };
  nodes?: string[]; edges?: [number, number][]; nodeTimes?: number[];
  clicks?: { x?: number; y?: number; marker?: string; t: number; label?: string }[];
  target?: { x?: number; y?: number; marker?: string };
  type?: string; to?: number; vol?: number; fit?: 'cover' | 'contain' | 'blur'; corner?: 'tl' | 'tr' | 'bl' | 'br';
  /** Shot scale / framing or custom raw scene / speed / colour params (frame.direction/2). */
  shot?: 'wide' | 'medium' | 'close'; focus?: { x: number; y: number }; base?: number;
  spec?: Record<string, unknown>;
  look?: string; exposure?: number; saturation?: number; contrast?: number; temperature?: number;
  rate?: number; ramp?: number; duck?: number; loop?: boolean;
  /** list: rows, each anchored to when it is spoken (default: staggered from the beat); optional colour swatch. */
  items?: { text: string; at?: string | number | { sentence: string }; swatch?: string[] }[]; mark?: 'x' | 'check' | 'num' | 'dot'; strike?: boolean;
}
export interface DirectionSection {
  id: string; title?: string; startSentence?: string; endSentence?: string; t0?: number; t1?: number;
  profile?: string; accent?: string; accent2?: string; panel?: string;
  variant?: Beat['variant']; rule?: Beat['rule']; textMotion?: Beat['textMotion']; shot?: Beat['shot'];
}
export interface Direction {
  schema?: (typeof DIRECTION_VERSIONS)[number];
  mode?: 'augment' | 'replace';
  transitions?: 'auto' | 'director';
  structure?: 'chronological' | 'hook-first' | 'highlights' | { chapters: string[] } | ({ sentence: string; hold?: number } | string)[];
  captions?: { style?: 'kinetic' | 'clean' | 'boxed' | 'none'; pos?: 'lower' | 'upper' | 'middle'; emphasisWords?: string[] };
  fixes?: [string, string][];
  sections?: DirectionSection[];
  beats: Beat[];
}
export interface BeatResult { id: string; kind: BeatKind; ok: boolean; at?: [number, number]; why?: string; ops?: number; /** What FRAME changed to make the beat work (e.g. a card promoted to a readable full-frame focus). */ note?: string }

const r2 = (x: number) => Math.round(x * 100) / 100;
const DEFAULT_D: Partial<Record<BeatKind, number>> = { title: 2.4, keyword: 1.5, hook: 2.4, quote: 3.8, chapter: 2.6, stat: 2.8, compare: 4.5, end_card: 3.5, compose: 4, lower_third: 3.5, card: 4, split: 4.5, pip: 4.5, chart: 4, steps: 5, ui: 5, callout: 3, broll: 3, punch: 0.6, shot: 2.5, scene: 4, music: 0, grade: 0, freeze: 2, speed: 3, sfx: 0, preserve: 3, focus: 4 };

/** Schema and limits (directors are external: their documents are untrusted input). */
export function validateDirection(raw: unknown): Direction {
  const d = raw as Direction;
  if (!d || typeof d !== 'object' || !Array.isArray(d.beats)) throw new TmepError('E_INPUT', 'direction needs beats:[...]', 'see section:"script" for anchors');
  if (d.schema && !(DIRECTION_VERSIONS as readonly string[]).includes(d.schema)) throw new TmepError('E_INPUT', `direction schema must be ${DIRECTION_VERSIONS.join(' or ')}`);
  if (d.beats.length > 200) throw new TmepError('E_INPUT', 'at most 200 beats per direction');
  if (d.mode && !['augment', 'replace'].includes(d.mode)) throw new TmepError('E_INPUT', 'direction.mode: augment | replace');
  if (Array.isArray(d.structure)) {
    if (!d.structure.length || d.structure.length > 200) throw new TmepError('E_INPUT', 'direction.structure sentence list must have 1–200 items');
    for (const st of d.structure) {
      const sid = typeof st === 'string' ? st : st?.sentence;
      if (typeof sid !== 'string' || !/^[\w-]+:\d+$/.test(sid)) throw new TmepError('E_INPUT', `direction.structure item needs sentence id "<src>:<n>"`);
      if (typeof st === 'object' && st.hold !== undefined && !(st.hold >= 0 && st.hold <= 5)) throw new TmepError('E_INPUT', `direction.structure hold must be 0–5 s`);
    }
  }
  const ids = new Set<string>();
  d.beats.forEach((b, i) => {
    if (!b || !(BEAT_KINDS as readonly string[]).includes(b.kind)) throw new TmepError('E_INPUT', `beat ${i}: kind must be one of ${BEAT_KINDS.join('|')}`);
    if (b.at === undefined && !['music', 'grade'].includes(b.kind)) throw new TmepError('E_INPUT', `beat ${i}: at is required ("@phrase", {sentence}, w:N or seconds)`);
    for (const k of ['title', 'subtitle', 'label', 'why'] as const) if (b[k] !== undefined && (typeof b[k] !== 'string' || (b[k] as string).length > 200)) throw new TmepError('E_INPUT', `beat ${i}: ${k} must be text ≤ 200 characters`);
    if (b.d !== undefined && !(b.d >= 0 && b.d <= 60)) throw new TmepError('E_INPUT', `beat ${i}: d must be 0–60 s`);
    if (b.items !== undefined && (!Array.isArray(b.items) || !b.items.length || b.items.length > 6 || b.items.some((x) => !x || typeof x.text !== 'string' || !x.text.length || x.text.length > 60))) throw new TmepError('E_INPUT', `beat ${i}: items must be 1–6 rows of text ≤ 60 characters`);
    if (b.kind === 'list' && !b.items) throw new TmepError('E_INPUT', `beat ${i}: list needs items`);
    if (b.kind === 'compose' && (!Array.isArray(b.blocks) || !b.blocks.length || b.blocks.length > 8)) throw new TmepError('E_INPUT', `beat ${i}: compose needs blocks:[1..8]`);
    if (b.kind === 'scene' && (!b.spec || typeof b.spec !== 'object')) throw new TmepError('E_INPUT', `beat ${i}: scene needs spec`);
    if (b.kind === 'compare' && !b.compare) throw new TmepError('E_INPUT', `beat ${i}: compare needs compare {leftTitle, leftPoints, rightTitle, rightPoints}`);
    const id = b.id ?? `b${i + 1}`; if (ids.has(id)) throw new TmepError('E_INPUT', `duplicate beat id ${id}`); ids.add(id);
  });
  return { ...d, schema: d.schema ?? DIRECTION_SCHEMA, mode: d.mode ?? 'augment', transitions: d.transitions ?? 'auto', beats: d.beats.map((b, i) => ({ ...b, id: b.id ?? `b${i + 1}` })) };
}

/** Raw transcript words grouped into stable sentence segments ("<src>:<n>") with source [s0, s1] bounds. */
export function sentenceSegments(wordsBy: Record<string, { w: string; s: number; e: number }[]>): { id: string; src: string; s0: number; s1: number; text: string }[] {
  const out: { id: string; src: string; s0: number; s1: number; text: string }[] = [];
  for (const [src, ws] of Object.entries(wordsBy)) {
    let cur: typeof ws = [], n = 0;
    const flush = () => {
      if (cur.length) {
        out.push({ id: `${src}:${++n}`, src, s0: cur[0]!.s, s1: cur[cur.length - 1]!.e, text: cur.map((w) => w.w).join(' ') });
        cur = [];
      }
    };
    ws.forEach((w, i) => { const p = ws[i - 1]; if (p && (w.s - p.e > 1 || /[.!?]$/.test(p.w))) flush(); cur.push(w); });
    flush();
  }
  return out;
}

/** Stable sentence ids per source ("<src>:<n>"), with editorial Role, source time and timeline time (or null). */
export function script(tl: Timeline, wordsBy: Record<string, { w: string; s: number; e: number }[]>): { id: string; src: string; src_t: number; t: number | null; role: string; text: string }[] {
  const placed = layout(tl);
  const onTl = (src: string, t: number) => { for (const q of placed) if (q.clip.src === src && t >= q.clip.in - 1e-3 && t < q.clip.out - 1e-3) return r2(q.start + (t - q.clip.in) / q.clip.speed); return null; };
  const roleMap = new Map<string, string>();
  for (const [src, ws] of Object.entries(wordsBy)) {
    const u = storyUnderstand(ws);
    u.beats.forEach((b, idx) => roleMap.set(`${src}:${idx + 1}`, b.role));
  }
  const out = sentenceSegments(wordsBy).map((seg) => ({
    id: seg.id, src: seg.src, src_t: r2(seg.s0), t: onTl(seg.src, seg.s0 + 0.01), role: roleMap.get(seg.id) ?? 'point', text: seg.text,
  }));
  return out.sort((a, b) => (a.t ?? 1e9) - (b.t ?? 1e9));
}

export interface CompileCtx {
  tl: Timeline; words: TlWord[]; wordsBy: Record<string, { w: string; s: number; e: number }[]>; ratio: string; captionPos: 'lower' | 'upper' | 'middle';
  design?: Design; analyses: Map<string, FootageAnalysis>; library: LibraryEntry[];
  /** Extracted music beat grid (for b:N / downbeat:N anchors and beat snapping). */
  musicBeats?: { beats: number[]; downbeats: number[] };
  /** The production's zoom policy: false when the user declined zooms (director punches are then refused). */
  zooms?: boolean; assets: Map<string, { kind: string; w?: number; h?: number; path?: string; dur?: number }>;
  importLibrary: (id: string) => Promise<string>;
}

/** Replace design tokens ($panel, $accent, $text, $head, $body, etc.) recursively in a scene spec. */
function resolveSceneTokens(spec: Record<string, unknown>, design?: Design, profileName?: string): Record<string, unknown> {
  const P = STYLE_PROFILES[profileName ?? design?.profile ?? 'editorial'] ?? STYLE_PROFILES.editorial!;
  const tokens: Record<string, string> = {
    $panel: (design?.panel ?? P.palette.panel).slice(0, 9),
    $panelEnd: P.palette.panelEnd,
    $accent: (design?.accent ?? P.palette.accent).slice(0, 7),
    $accent2: (design?.accent2 ?? P.palette.accent2).slice(0, 7),
    $text: (design?.text ?? P.palette.text).slice(0, 7),
    $muted: (design?.muted ?? P.palette.muted).slice(0, 7),
    $head: design?.headFamily ?? P.head,
    $body: design?.bodyFamily ?? P.body,
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return tokens[v] ?? v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, walk(val)]));
    return v;
  };
  return walk(spec) as Record<string, unknown>;
}

/** Resolve a beat's anchor to timeline [t0, t1]. */
function resolve(b: Beat, c: CompileCtx, sents: ReturnType<typeof script>): [number, number] {
  const dur = b.d ?? DEFAULT_D[b.kind] ?? 3;
  if (typeof b.at === 'object') {
    const sid = b.at.sentence;
    const s = sents.find((x) => x.id === sid);
    if (!s) throw new TmepError('E_ANCHOR', `sentence ${sid} not found`);
    if (s.t === null) throw new TmepError('E_ANCHOR', `sentence ${sid} is not in the edit (it was cut)`);
    return [s.t, s.t + dur];
  }
  if (typeof b.at === 'string') {
    const bm = /^(b|beat|downbeat):(\d+)$/i.exec(b.at.trim());
    if (bm) {
      const idx = Math.max(0, Number(bm[2]) - 1);
      const list = bm[1]!.toLowerCase() === 'downbeat' ? c.musicBeats?.downbeats : c.musicBeats?.beats;
      if (!list?.length || list[idx] === undefined) throw new TmepError('E_ANCHOR', `music beat anchor "${b.at}" unavailable (no beatGrid or index out of range)`);
      return [r2(list[idx]!), r2(list[idx]! + dur)];
    }
  }
  const r = resolveAnchor(c.tl, c.words, b.at);
  return [r2(r.t), r2(r.t + dur)];
}

export async function compileDirection(d: Direction, c: CompileCtx): Promise<{ ops: Record<string, unknown>[]; results: BeatResult[]; spans: [number, number][]; transitionClips: string[] }> {
  const sents = script(c.tl, c.wordsBy);
  const placed = layout(c.tl);
  const total = placed.reduce((m, q) => Math.max(m, q.start + q.dur), 0);
  // Compute section time bounds & style tokens so sections differentiate visually across the edit.
  const secList = (d.sections ?? []).map((sec, idx) => {
    const s0 = sec.startSentence ? sents.find((x) => x.id === sec.startSentence)?.t ?? undefined : sec.t0;
    const s1 = sec.endSentence ? sents.find((x) => x.id === sec.endSentence)?.t ?? undefined : sec.t1;
    return { ...sec, idx, resolvedT0: s0 ?? 0, resolvedT1: s1 };
  }).sort((a, b) => a.resolvedT0 - b.resolvedT0);
  const sectionSpans = secList.map((sec, i) => ({
    ...sec,
    t0: sec.resolvedT0,
    t1: sec.resolvedT1 ?? secList[i + 1]?.resolvedT0 ?? total,
  }));
  const findSection = (b: Beat, t0: number) => {
    if (b.section !== undefined) {
      const byId = sectionSpans.find((s) => s.id === String(b.section) || s.idx + 1 === Number(b.section));
      if (byId) return byId;
    }
    return sectionSpans.find((s) => t0 >= s.t0 - 0.05 && t0 < s.t1);
  };
  const ops: Record<string, unknown>[] = [], results: BeatResult[] = [], spans: [number, number][] = [], transitionClips: string[] = [];
  const clipAt = (t: number) => placed.find((q) => t >= q.start && t < q.start + q.dur);
  for (const b of d.beats) {
    const res: BeatResult = { id: b.id!, kind: b.kind, ok: false };
    try {
      let [t0, t1] = b.at === undefined ? [0, total - 0.05] : resolve(b, c, sents);
      if (b.snap && c.musicBeats?.beats.length) {
        const nearest = c.musicBeats.beats.reduce((best, bt) => (Math.abs(bt - t0) < Math.abs(best - t0) ? bt : best), c.musicBeats.beats[0]!);
        const midWord = c.words.some((w) => nearest > w.s + 0.03 && nearest < w.e - 0.03);
        if (Math.abs(nearest - t0) <= 0.08 && !midWord) {
          t1 = r2(t1 + (nearest - t0));
          t0 = r2(nearest);
        }
      }
      if (t0 >= total) throw new TmepError('E_RANGE', `starts at ${t0} s, after the end of the edit (${r2(total)} s)`);
      t1 = Math.min(t1, total - 0.05);
      const d0 = r2(Math.max(0.1, t1 - t0));
      const q = clipAt(t0);
      const an = q ? c.analyses.get(q.clip.src) : undefined;
      const avoid = an ? subjectBoxes(an, c.ratio) : [];
      const quiet = (an?.inferred.quietRegions ?? []).filter((q) => q.activity < 0.25).map(({ x, y, w, h }) => ({ x, y, w, h }));
      const backdrop = an && q ? backdropLuma(an, q.clip.in + (t0 - q.start) * q.clip.speed) : undefined;
      const secStyle = findSection(b, t0);
      const bStyle = b.style ?? {};
      const actProfile = bStyle.profile ?? secStyle?.profile ?? c.design?.profile ?? 'editorial';
      const actAccent = bStyle.accent ?? secStyle?.accent ?? c.design?.accent;
      const actPanel = bStyle.panel ?? secStyle?.panel;
      const compile = (intent: Record<string, unknown>) => {
        const resC = compilePreset({
          profile: actProfile,
          ...(actAccent && { accent: actAccent }),
          ...(actPanel && { panel: actPanel }),
          ...(bStyle.headFamily && { headFamily: bStyle.headFamily }),
          ...(bStyle.bodyFamily && { bodyFamily: bStyle.bodyFamily }),
          platform: c.ratio === '9:16' ? 'reels' : c.ratio === '16:9' ? 'youtube' : 'default',
          avoid, quiet,
          ...(b.place && { place: b.place }),
          ...((b.variant ?? secStyle?.variant) && { variant: b.variant ?? secStyle?.variant }),
          ...((b.rule ?? secStyle?.rule) && { rule: b.rule ?? secStyle?.rule }),
          ...(b.sizeTier && { sizeTier: b.sizeTier }),
          ...((b.textMotion ?? secStyle?.textMotion) && { textMotion: b.textMotion ?? secStyle?.textMotion }),
          ...(b.icon && { icon: b.icon }),
          ...(b.spotlight !== undefined && { spotlight: b.spotlight }),
          ...(backdrop !== undefined && { backdrop }),
          at: t0, duration: Math.max(0.8, d0),
          ...intent,
        } as never, { ratio: c.ratio as never, captionPos: c.captionPos === 'middle' ? 'lower' : c.captionPos });
        if (resC.corrections.length && !res.note) res.note = resC.corrections.map((x) => `${x.code}: ${x.msg}`).join('; ');
        return resC;
      };
      const preset = (intent: Record<string, unknown>) => compile(intent).ops;
      const findRegionBox = (e: LibraryEntry | undefined, query: string | undefined) => {
        if (!e || !query) return undefined;
        const ql = query.toLowerCase();
        return e.regions?.find((r) => r.text.toLowerCase().includes(ql) || ql.includes(r.text.toLowerCase()))?.box
          ?? e.markers?.find((m) => m.label.toLowerCase().includes(ql) || ql.includes(m.label.toLowerCase()))?.box;
      };
      const resolveAsset = async (assetRef?: string, marker?: string, reg?: Beat['region'], explicitIn?: number, genuineReq?: boolean) => {
        if (!assetRef) throw new TmepError('E_INPUT', `${b.kind} needs asset`);
        const libId = assetRef.replace(/^library:/, '');
        const e = c.library.find((x) => x.id === libId);
        if (e) {
          if (genuineReq !== false && e.provenance !== 'screen-capture' && !e.genuine && e.provenance !== 'user') throw new TmepError('E_INPUT', `asset ${e.id} is ${e.provenance}, not a genuine capture; set genuine:false only for illustrative material`);
          const id = await c.importLibrary(e.id);
          const resolvedReg = reg ?? findRegionBox(e, marker);
          const mkr = marker && e.markers?.find((m) => m.label.toLowerCase().includes(marker.toLowerCase()));
          return { id, entry: e, aspect: e.w && e.h ? e.w / e.h : 16 / 9, video: e.kind === 'video', ...(resolvedReg && { region: resolvedReg }), ...(explicitIn !== undefined ? { markerIn: explicitIn } : mkr ? { markerIn: mkr.t } : {}) };
        }
        const a = c.assets.get(assetRef);
        if (!a) throw new TmepError('E_NOT_FOUND', `asset ${assetRef} is neither a library entry nor a project asset`);
        return { id: assetRef, entry: undefined, aspect: a.w && a.h ? a.w / a.h : 16 / 9, video: a.kind === 'video', ...(reg && { region: reg }), ...(explicitIn !== undefined && { markerIn: explicitIn }) };
      };
      const media = () => resolveAsset(b.asset, b.marker, b.region, b.in, b.genuine);
      const presenter = () => (q ? { asset2: q.clip.src, in2: r2(q.clip.in + (t0 - q.start) * q.clip.speed) } : {});
      let out: Record<string, unknown>[] = [];
      switch (b.kind) {
        case 'title': out = preset({ kind: 'kinetic_title', title: b.title ?? b.label, ...(b.subtitle && { subtitle: b.subtitle }) }); break;
        case 'keyword': out = preset({ kind: 'keyword_pop', title: b.title ?? b.label }); break;
        case 'hook': out = preset({ kind: 'kinetic_title', sizeTier: b.sizeTier ?? 'hero', title: b.title ?? b.label, ...(b.subtitle && { subtitle: b.subtitle }) }); break;
        case 'quote': out = preset({ kind: 'pull_quote', title: b.title ?? b.label, ...(b.subtitle && { subtitle: b.subtitle }) }); break;
        case 'chapter': out = preset({ kind: 'chapter_card', title: b.title ?? b.label, ...(b.subtitle && { subtitle: b.subtitle }), ...(typeof b.section === 'number' && { sectionNumber: b.section }) }); break;
        case 'stat': out = preset({ kind: 'stat_counter', ...(b.stat ? { stat: b.stat } : { title: b.title ?? b.label }) }); break;
        case 'compare': out = preset({ kind: 'compare', compare: b.compare }); break;
        case 'end_card': out = preset({ kind: 'end_card', title: b.title ?? b.label, ...(b.subtitle && { subtitle: b.subtitle }) }); break;
        case 'compose': {
          const resolvedBlocks = await Promise.all((b.blocks ?? []).map(async (blk) => {
            if (blk.kind !== 'media' || typeof blk.asset !== 'string') return blk;
            const { marker: _m, genuine: _g, ...restBlk } = blk as Record<string, unknown>;
            const m = await resolveAsset(blk.asset, typeof blk.marker === 'string' ? blk.marker : undefined, blk.region as Beat['region'], typeof blk.in1 === 'number' ? blk.in1 : undefined, blk.genuine as boolean | undefined);
            return { ...restBlk, asset: m.id, mediaVideo: m.video, aspect: m.aspect, ...(m.region && { region: m.region }), ...(m.markerIn !== undefined && { in1: m.markerIn }) };
          }));
          const rawL = b.layout;
          const composeLayout = !rawL || rawL === 'auto' || rawL === 'column' || rawL === 'grid' ? 'stack' : rawL === 'row' ? 'columns' : rawL;
          out = preset({ kind: 'compose', composeLayout, blocks: resolvedBlocks });
          break;
        }
        case 'lower_third': out = preset({ kind: 'lower_third', title: b.title, ...(b.subtitle && { subtitle: b.subtitle }) }); break;
        case 'card': case 'split': case 'pip': case 'focus': {
          const m = await media();
          const base = { asset: m.id, aspect: m.aspect, mediaVideo: m.video, ...(m.markerIn !== undefined && { in1: m.markerIn }), ...(m.region && { region: m.region }), ...(b.title && { title: b.title }) };
          if (b.kind === 'card') {
            // A card shares the frame with the presenter; when that leaves the screen too small to read on a phone
            // (under 70 % of a portrait frame's width, 45 % of a landscape one), show it as a full-frame focus instead.
            const r = compile({ kind: 'media_card', ...base });
            const mw = (r.spec.layers.find((l) => l.id === 'media') as { w?: number } | undefined)?.w ?? 1;
            if (mw < (c.ratio === '9:16' || c.ratio === '4:5' ? 0.7 : 0.45)) { out = preset({ kind: 'media_focus', ...base }); res.note = `card would show the screen at ${Math.round(mw * 100)}% of the frame width (unreadable): full-frame focus instead`; }
            else out = r.ops;
            break;
          }
          const kind = b.kind === 'split' ? 'media_split' : b.kind === 'pip' ? 'media_pip' : 'media_focus';
          out = preset({ kind, ...base, ...(b.kind !== 'focus' && presenter()), ...(b.corner && { corner: b.corner }) });
          break;
        }
        case 'list': {
          // Each row arrives when it is spoken; rows without an anchor follow the previous one by a beat.
          let prev = t0 - 0.6;
          const rows = b.items!.map((it) => {
            const t = it.at !== undefined ? resolve({ ...b, at: it.at }, c, sents)[0] : prev + 0.6;
            prev = t;
            return { text: it.text, t, ...(it.swatch && { swatch: it.swatch }) };
          });
          const start = Math.max(0, Math.min(t0, ...rows.map((x) => x.t)) - 0.12);
          const end = Math.min(total - 0.05, b.d !== undefined ? t0 + b.d : Math.max(...rows.map((x) => x.t)) + 2.2);
          if (end - start < 0.8) throw new TmepError('E_RANGE', 'list rows end before the list can be read');
          [t0, t1] = [start, end];
          const r = compilePreset({
            profile: bStyle.profile ?? c.design?.profile ?? 'editorial', ...((bStyle.accent ?? c.design?.accent) && { accent: bStyle.accent ?? c.design?.accent }), platform: c.ratio === '9:16' ? 'reels' : 'default', avoid, quiet, ...(backdrop !== undefined && { backdrop }), at: r2(start), duration: r2(end - start), kind: 'kinetic_list',
            items: rows.map((x) => ({ ...x, t: r2(Math.max(0, x.t - start)) })), mark: b.mark ?? (b.strike ? 'x' : 'dot'), strike: !!b.strike, ...(b.title && { title: b.title })
          } as never, { ratio: c.ratio as never, captionPos: c.captionPos === 'middle' ? 'lower' : c.captionPos });
          if (r.corrections.length && !res.note) res.note = r.corrections.map((x) => `${x.code}: ${x.msg}`).join('; ');
          out = r.ops;
          break;
        }
        case 'chart': out = preset({ kind: 'dynamic_chart', title: b.title, chart: b.chart }); break;
        case 'steps': out = preset({ kind: 'animated_diagram', nodes: b.nodes, ...(b.edges && { edges: b.edges }), ...(b.nodeTimes && { nodeTimes: b.nodeTimes }), layout: (b.layout && ['auto', 'row', 'column', 'grid'].includes(b.layout) ? b.layout : c.ratio === '9:16' ? 'column' : 'row') }); break;
        case 'ui': {
          const m = await media();
          const resolvedClicks = (b.clicks ?? []).map((cl) => {
            if (typeof cl.x === 'number' && typeof cl.y === 'number') return { x: cl.x, y: cl.y, t: cl.t, ...(cl.label && { label: cl.label }) };
            const rb = findRegionBox(m.entry, cl.marker ?? cl.label);
            if (!rb) throw new TmepError('E_NOT_FOUND', `ui click region "${cl.marker ?? cl.label ?? ''}" not found on asset ${m.id}`);
            return { x: rb.x, y: rb.y, t: cl.t, ...(cl.label && { label: cl.label }) };
          });
          out = preset({ kind: 'ui_demo', asset: m.id, mediaVideo: m.video, ...(m.markerIn !== undefined && { in1: m.markerIn }), ...(b.variant && { variant: b.variant }), ...(b.spotlight !== undefined && { spotlight: b.spotlight }), clicks: resolvedClicks });
          break;
        }
        case 'callout': {
          let tgt = b.target;
          if (tgt && tgt.marker && (tgt.x === undefined || tgt.y === undefined) && b.asset) {
            const m = await resolveAsset(b.asset, tgt.marker, undefined, undefined, false);
            const rb = findRegionBox(m.entry, tgt.marker);
            if (rb) tgt = { x: rb.x, y: rb.y };
          }
          if (!tgt || tgt.x === undefined || tgt.y === undefined) throw new TmepError('E_INPUT', 'callout needs target {x,y} or asset + target.marker');
          out = preset({ kind: 'callout', target: { x: tgt.x, y: tgt.y }, label: b.label ?? b.title });
          break;
        }
        case 'broll': { const m = await media(); out = [{ op: 'broll', src: m.id, at: t0, d: Math.max(0.2, d0), ...(m.markerIn !== undefined && { in: m.markerIn }), fit: b.fit ?? 'blur' }]; break; }
        case 'punch': if (c.zooms === false) throw new TmepError('E_INPUT', "zooms were declined (constraints.zooms:false): the user's constraint wins");
          out = [{ op: 'punch', at: t0, to: b.to ?? 1.12, d: b.d ?? 0.6 }]; break;
        case 'shot': {
          if (c.zooms === false) throw new TmepError('E_INPUT', "zooms were declined (constraints.zooms:false): the user's constraint wins");
          if (!q) throw new TmepError('E_ANCHOR', `no video clip at ${t0} s`);
          const srcMeta = c.assets.get(q.clip.src);
          const pres = b.focus ? { x: b.focus.x, y: b.focus.y, w: 0.25, h: 0.25 } : (an ? presenterBox(an, c.ratio) : undefined);
          const sf = shotFraming(pres, b.shot ?? 'medium', srcMeta?.w);
          const baseScale = b.base ?? sf.base;
          const focusPt = b.focus ?? sf.focus;
          if (sf.clamped && b.base === undefined && !res.note) res.note = 'upscale-capped at 1.25x for low-res source sharpness';
          out = [{ op: 'frame', clip: q.clip.id, base: baseScale, ...(focusPt && { focus: { x: focusPt.x, y: focusPt.y } }) }];
          break;
        }
        case 'scene': {
          const baseSpec = { v: 1 as const, at: t0, offset: 0, duration: Math.max(0.2, d0), ratio: c.ratio, ...(b.spec ?? {}) };
          const tokenDesign = (c.design || actAccent || actPanel || bStyle.accent2 || secStyle?.accent2 || bStyle.headFamily || bStyle.bodyFamily)
            ? {
                ...(c.design ?? { profile: actProfile, reason: 'section', maxPerTenSeconds: 2 }),
                ...(actAccent && { accent: actAccent }),
                ...(actPanel && { panel: actPanel }),
                ...((bStyle.accent2 ?? secStyle?.accent2) && { accent2: bStyle.accent2 ?? secStyle?.accent2 }),
                ...(bStyle.headFamily && { headFamily: bStyle.headFamily }),
                ...(bStyle.bodyFamily && { bodyFamily: bStyle.bodyFamily }),
              }
            : undefined;
          const tokenResolved = resolveSceneTokens(baseSpec, tokenDesign, actProfile);
          const parsed = visualSceneSchema.parse(tokenResolved);
          if (!parsed.ok) throw new TmepError('E_INPUT', `scene spec invalid: ${parsed.issues[0]?.path} ${parsed.issues[0]?.msg}`);
          let finalSpec = parsed.value;
          const sceneAssets = new Map([...c.assets.entries()].map(([k, v]) => [k, { kind: v.kind, dur: v.dur ?? 60, ...(v.path && { path: v.path }) }]));
          const autoFixed = autoCorrectScenes({ ...c.tl, scenes: [{ id: b.id!, spec: finalSpec }] }, c.words, sceneAssets);
          if (autoFixed.corrections.length) {
            finalSpec = autoFixed.tl.scenes?.[0]?.spec ?? finalSpec;
            res.note = autoFixed.corrections.map((x) => `${x.code}: ${x.msg}`).join('; ');
          }
          out = [{ op: 'scene', spec: finalSpec }];
          break;
        }
        case 'music': {
          if (!b.asset) throw new TmepError('E_INPUT', 'music beat needs asset');
          const a = c.assets.get(b.asset);
          if (!a) throw new TmepError('E_NOT_FOUND', `music asset ${b.asset} not found in project`);
          out = [{ op: 'music', src: b.asset, ...(b.vol !== undefined && { vol: b.vol }), ...(b.in !== undefined && { in: b.in }), ...(b.duck !== undefined && { duck: b.duck }), ...(b.loop !== undefined && { loop: b.loop }) }];
          break;
        }
        case 'grade': {
          if (!q) throw new TmepError('E_ANCHOR', `no video clip at ${t0} s`);
          out = [{ op: 'color', clip: q.clip.id, ...(b.look && { look: b.look }), ...(b.exposure !== undefined && { exposure: b.exposure }), ...(b.contrast !== undefined && { contrast: b.contrast }), ...(b.saturation !== undefined && { saturation: b.saturation }), ...(b.temperature !== undefined && { temperature: b.temperature }) }];
          break;
        }
        case 'freeze': {
          out = [{ op: 'freeze', at: t0, d: Math.max(0.2, d0) }];
          break;
        }
        case 'speed': {
          if (!q) throw new TmepError('E_ANCHOR', `no video clip at ${t0} s`);
          out = [{ op: 'speed', clip: q.clip.id, rate: b.rate ?? 1.25 }];
          break;
        }
        case 'sfx': { const k = b.type ?? 'whoosh'; if (!SFX_KINDS.includes(k)) throw new TmepError('E_INPUT', `sfx type must be one of ${SFX_KINDS.join('|')}`); out = [{ op: 'sfx', kind: k, at: t0, vol: b.vol ?? -14 }]; break; }
        case 'transition': {
          const next = placed.slice(1).reduce<(typeof placed)[number] | undefined>((best, x) => (Math.abs(x.start - t0) < 0.8 && (!best || Math.abs(x.start - t0) < Math.abs(best.start - t0)) ? x : best), undefined);
          if (!next) throw new TmepError('E_ANCHOR', `no cut within 0.8 s of ${t0} s`);
          out = [{ op: 'transition', clip: next.clip.id, type: b.type ?? 'fade', ...(b.d && { d: b.d }) }];
          transitionClips.push(next.clip.id);
          break;
        }
        case 'preserve': out = []; break;
      }
      ops.push(...out);
      if (!['sfx', 'transition', 'punch', 'shot', 'music', 'grade'].includes(b.kind)) spans.push([t0, t1]);
      Object.assign(res, { ok: true, at: [r2(t0), r2(t1)], ops: out.length });
    } catch (e) { res.why = (e as Error).message.slice(0, 200); }
    results.push(res);
  }
  return { ops, results, spans, transitionClips };
}

/** Timeline span of an op that shows something (for replacing heuristic items under director beats). */
export function opSpan(o: Record<string, unknown>): [number, number] | undefined {
  if (o.op === 'scene') { const s = o.spec as { at?: unknown; duration?: number }; return typeof s?.at === 'number' ? [s.at, s.at + (s.duration ?? 0)] : undefined; }
  if ((o.op === 'gfx' || o.op === 'broll') && typeof o.at === 'number') return [o.at, o.at + Number(o.d ?? 3)];
  return undefined;
}

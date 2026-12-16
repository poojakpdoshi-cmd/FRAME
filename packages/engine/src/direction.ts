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
import { FrameError, layout, motionOnTimeline, resolveAnchor, speedRampSegments, spanSpeedKeys, storedMotion, type Timeline, type TlWord } from '../../core/src/index.ts';
import { visualSceneSchema } from '../../core/src/scene.ts';
import { autoCorrectScenes, pinKeysForTrack } from '../../motion/src/scene.ts';
import type { Track } from '../../media/src/semantic.ts';

function mergePinKeys(existing: Record<string, unknown>[] | undefined, pin: ReturnType<typeof pinKeysForTrack>, speed = 1): Record<string, unknown>[] {
  const scaledPin = speed !== 1 && speed > 0 ? pin.map((k) => ({ ...k, t: Math.round((k.t / speed) * 1000) / 1000 })) : pin;
  const out = (existing ?? []).map((k) => ({ ...k }));
  for (const pk of scaledPin) {
    const hit = out.find((k) => typeof k.t === 'number' && Math.abs(k.t - pk.t) <= 0.005);
    if (hit) Object.assign(hit, pk, { t: hit.t });
    else out.push({ ...pk });
  }
  return out.sort((a, b) => Number(a.t ?? 0) - Number(b.t ?? 0));
}

/**
 * The detector's tracks of a source plus the tracks an agent recorded with the motion op (named "motion:<what>"),
 * those FRAME did not contradict: a graphic can be pinned to either.
 */
function tracksWithMotion(tracks: Track[] | undefined, tl: Timeline, src: string | undefined): Track[] | undefined {
  const mine = !src ? [] : (storedMotion(tl)?.tracks ?? []).filter((t) => t.src === src && t.check?.verdict !== 'contradicted').map((t): Track => ({
    id: `motion:${t.what}`, label: `motion:${t.what}`, t0: t.keys[0]!.t, t1: t.keys.at(-1)!.t, n: t.keys.length, score: t.check?.verdict === 'confirmed' ? 0.9 : 0.6,
    coverage: 1, speed: 0, area: 0, boxes: t.keys.map((k) => [k.t, k.x, k.y, 0, 0] as [number, number, number, number, number]),
  }));
  return mine.length ? [...(tracks ?? []), ...mine] : tracks;
}

function findTrack(tracks: Track[] | undefined, query: string): Track | undefined {
  if (!tracks?.length) return undefined;
  const ql = query.toLowerCase();
  return tracks.find((t) => t.id === query) ?? tracks.find((t) => t.label.toLowerCase() === ql);
}

function applyPinToScene(
  spec: Record<string, unknown>,
  pin: { track: string; offset?: { x?: number; y?: number } } | undefined,
  tracks: Track[] | undefined,
  srcT0: number,
  dur: number,
  speed = 1,
  defaultAnchor?: { x: number; y: number },
): { spec: Record<string, unknown>; pinned?: string } {
  if (!pin?.track) return { spec };
  const tr = findTrack(tracks, pin.track);
  if (!tr?.boxes?.length) return { spec };
  const layers = (spec.layers as Record<string, unknown>[] | undefined) ?? [];
  const fg = layers.filter((l) => !l.bleed);
  if (!fg.length) return { spec };
  const ax = defaultAnchor?.x ?? (typeof fg[0]!.x === 'number' ? fg[0]!.x : 0.5);
  const ay = defaultAnchor?.y ?? (typeof fg[0]!.y === 'number' ? fg[0]!.y : 0.5);
  const pKeys = pinKeysForTrack(tr.boxes, srcT0, Math.max(0.2, dur) * speed, ax, ay, pin.offset ?? {});
  if (!pKeys.length) return { spec };
  return {
    spec: {
      ...spec,
      layers: layers.map((l) => (l.bleed ? l : { ...l, keys: mergePinKeys(l.keys as Record<string, unknown>[] | undefined, pKeys, speed) })),
    },
    pinned: `pinned to track ${tr.id} (${pKeys.length} keys)`,
  };
}
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { search as librarySearch, type LibraryEntry } from '../../media/src/library.ts';
import { compilePreset, STYLE_PROFILES } from '../../story/src/presets.ts';
import { understand as storyUnderstand, STRUCTURES, type StructureId } from '../../story/src/creative.ts';
import { backdropLuma, keepClear, subjectBoxes, presenterBox, shotFraming, type Design } from '../../story/src/treatments.ts';
import { SFX_KINDS } from '../../render/src/sfx.ts';

export const DIRECTION_VERSIONS = ['frame.direction/1', 'frame.direction/2'] as const;
export const DIRECTION_SCHEMA = 'frame.direction/2';
const shade = (hex: string, k: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')}`;
const lumOf = (hex: string) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!; };
export const BEAT_KINDS = [
  'title', 'keyword', 'hook', 'quote', 'lower_third', 'chapter', 'stat', 'compare', 'end_card', 'compose',
  'card', 'split', 'pip', 'chart', 'steps', 'ui', 'callout', 'broll',
  'punch', 'shot', 'scene', 'music', 'grade', 'freeze', 'speed', 'transition', 'matchcut', 'sfx', 'preserve', 'pause', 'focus', 'list', 'section',
] as const;
export type BeatKind = (typeof BEAT_KINDS)[number];
export interface BeatStyle {
  profile?: string; accent?: string; accent2?: string; panel?: string; panelEnd?: string; text?: string; muted?: string;
  headFamily?: string; bodyFamily?: string;
  energy?: 'calm' | 'balanced' | 'energetic';
  textMotion?: Beat['textMotion'];
}
export interface Beat {
  id?: string;
  /** "@spoken phrase" | "w:N" | "c:clip" | "b:N" | "downbeat:N" | "gesture:<kind|N>" | "motion:<kind|N>" | timeline seconds | {sentence:"<src>:<n>"} | {gesture:string|number} | {motion:string|number}. */
  at: string | number | { sentence?: string; gesture?: string | number; motion?: string | number };
  kind: BeatKind; d?: number; why?: string;
  /** Start this many seconds BEFORE the anchor (0–3), e.g. so a demo cursor travels in before the spoken step. */
  lead?: number;
  /** A speech-choreographed demonstration (frame.demo/1): its step anchors and the spacing the capture was timed to. */
  demo?: { anchors: (string | number)[]; spacing: number[] };
  /** Snap graphic/SFX/transition timing to nearest music beat within +-80ms (outside words). */
  snap?: boolean;
  /** Text the director writes (titles, keywords, labels) — the director owns its wording. */
  title?: string; subtitle?: string; label?: string;
  /** Styling & placement controls (frame.direction/2). */
  style?: BeatStyle;
  place?: 'auto' | 'top' | 'upper' | 'center' | 'lower' | 'free' | 'gesture-target' | 'motion-target' | { x: number; y: number };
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
  regions?: { x?: number; y?: number; w?: number; h?: number; marker?: string; label?: string; t?: number }[];
  assets?: string[];
  marker?: string;
  spotlight?: boolean;
  /** compose / steps: declarative multi-block or diagram layout without manual pixel coordinates. */
  layout?: 'auto' | 'row' | 'column' | 'grid' | 'stack' | 'split' | 'columns' | 'band-top' | 'band-lower' | 'overlay' | 'timeline' | 'cycle';
  blocks?: Record<string, unknown>[];
  /** Visual asset need (if media is missing, surfaced cleanly as an open requirement). */
  need?: string;
  chart?: { chartType: string; data: { label: string; value: number }[]; unit?: string; highlight?: string };
  stat?: { prefix?: string; value: number; unit?: string; label?: string };
  compare?: { leftTitle: string; leftPoints: string[]; rightTitle: string; rightPoints: string[] };
  nodes?: string[]; edges?: [number, number][]; nodeTimes?: number[];
  clicks?: { x?: number; y?: number; marker?: string; t: number; label?: string }[];
  target?: { x?: number; y?: number; marker?: string };
  /** Pin callout or custom scene foreground layers to an observed FootageAnalysis track (tracks[].id or label). */
  pin?: { track: string; offset?: { x?: number; y?: number } };
  type?: string; to?: number; vol?: number; fit?: 'cover' | 'contain' | 'blur'; corner?: 'tl' | 'tr' | 'bl' | 'br';
  /** Composite this beat's graphics BEHIND the on-screen subject (neural person matte; reported fallback). */
  behind?: boolean;
  /** section beat: how a new section starts inside continuous speech (no audio cut). */
  change?: 'cut-in' | 'wipe' | 'band';
  /** section beat: no transition sound. */
  quiet?: boolean;
  /** Transition styling (for kind:"transition") & B-roll motion (for kind:"broll"). */
  ease?: 'linear' | 'io' | 'out'; feather?: number; bumperColor?: string;
  enter?: 'fade' | 'slide-up' | 'slide-left' | 'scale' | 'wipe';
  exit?: 'fade' | 'slide-down' | 'slide-right' | 'scale' | 'wipe';
  /** Shot scale / framing or custom raw scene / speed / colour params (frame.direction/2). */
  shot?: 'wide' | 'medium' | 'close'; focus?: { x: number; y: number }; base?: number;
  spec?: Record<string, unknown>;
  look?: string; exposure?: number; saturation?: number; contrast?: number; temperature?: number;
  rate?: number; ramp?: number; duck?: number; loop?: boolean; bpm?: number; swellAt?: number[]; resolveEnd?: boolean; roomTone?: number;
  /** list: rows, each anchored to when it is spoken (default: staggered from the beat); optional colour swatch. */
  items?: { text: string; at?: string | number | { sentence: string }; swatch?: string[] }[]; mark?: 'x' | 'check' | 'num' | 'dot'; strike?: boolean;
  /** Expressive visual storytelling concept before compilation (what viewers see, motion over time, mechanism). */
  concept?: { whatViewerSees?: string; temporalEvolution?: string; communicates?: string; metaphorOrMechanism?: string; whyThisFits?: string; restraintAlternative?: string };
}
export interface DirectionSection {
  id: string; title?: string; startSentence?: string; endSentence?: string; t0?: number; t1?: number;
  profile?: string; accent?: string; accent2?: string; panel?: string; panelEnd?: string; text?: string; muted?: string;
  energy?: 'calm' | 'balanced' | 'energetic';
  variant?: Beat['variant']; rule?: Beat['rule']; textMotion?: Beat['textMotion']; shot?: Beat['shot'];
  captionStyle?: 'kinetic' | 'clean' | 'boxed' | 'none';
}
export interface DirectionArt {
  profile?: string; accent?: string; accent2?: string;
  panel?: string; panelEnd?: string; text?: string; muted?: string;
  fonts?: { head?: string; body?: string };
  plate?: 'auto' | 'always' | 'never';
  rule?: 'auto' | 'none' | 'underline' | 'bar';
  captionStyle?: 'kinetic' | 'clean' | 'boxed' | 'none';
  surfacePreference?: 'paper-light' | 'editorial-ink' | 'bare-type' | 'studio-dark' | 'restrained';
  actRhythm?: string;
  concept?: string;
}
export interface Direction {
  schema?: (typeof DIRECTION_VERSIONS)[number];
  mode?: 'augment' | 'replace';
  transitions?: 'auto' | 'director';
  /** Camera on the footage: "motivated" plans pushes/pull-outs/drift/holds from meaning (#102); "fixed" locks static camera; "punch" (default) keeps the punch-in schedule. */
  camera?: 'motivated' | 'punch' | 'fixed';
  artDirection?: DirectionArt;
  structure?: StructureId | { chapters: string[] } | ({ sentence: string; hold?: number } | string)[];
  captions?: { style?: 'kinetic' | 'clean' | 'boxed' | 'none'; pos?: 'lower' | 'upper' | 'middle'; emphasisWords?: string[];
    font?: string; accent?: string; color?: string; size?: number; upper?: boolean;
    /** canvas: speech-locked animated captions (scene text); ass: legacy subtitles. */
    engine?: 'ass' | 'canvas'; motion?: 'pop' | 'rise' | 'reveal' | 'phrase' | 'none'; highlight?: 'color' | 'box' | 'scale' | 'none' };
  fixes?: [string, string][];
  sections?: DirectionSection[];
  beats: Beat[];
}
export interface BeatResult { id: string; kind: BeatKind; ok: boolean; at?: [number, number]; why?: string; ops?: number; need?: { describe: string; query: string; genuine: boolean }; /** What FRAME changed to make the beat work (e.g. a card promoted to a readable full-frame focus). */ note?: string }

const r2 = (x: number) => Math.round(x * 100) / 100;
const DEFAULT_D: Partial<Record<BeatKind, number>> = { title: 2.4, keyword: 1.5, hook: 2.4, quote: 3.8, chapter: 2.6, stat: 2.8, compare: 4.5, end_card: 3.5, compose: 4, lower_third: 3.5, card: 4, split: 4.5, pip: 4.5, chart: 4, steps: 5, ui: 5, callout: 3, broll: 3, punch: 0.6, shot: 2.5, scene: 4, music: 0, grade: 0, freeze: 2, speed: 3, sfx: 0, preserve: 3, focus: 4 };

/** Schema and limits (directors are external: their documents are untrusted input). */
export function validateDirection(raw: unknown): Direction {
  const d = raw as Direction;
  if (!d || typeof d !== 'object' || !Array.isArray(d.beats)) throw new FrameError('E_INPUT', 'direction needs beats:[...]', 'see section:"script" for anchors');
  if (d.schema && !(DIRECTION_VERSIONS as readonly string[]).includes(d.schema)) throw new FrameError('E_INPUT', `direction schema must be ${DIRECTION_VERSIONS.join(' or ')}`);
  if (d.beats.length > 200) throw new FrameError('E_INPUT', 'at most 200 beats per direction');
  if (d.mode && !['augment', 'replace'].includes(d.mode)) throw new FrameError('E_INPUT', 'direction.mode: augment | replace');
  if (d.camera !== undefined && !['motivated', 'punch', 'fixed'].includes(d.camera)) throw new FrameError('E_INPUT', 'direction.camera: motivated | punch | fixed');
  if (d.artDirection !== undefined) {
    if (!d.artDirection || typeof d.artDirection !== 'object') throw new FrameError('E_INPUT', 'direction.artDirection must be an object');
    for (const ck of ['accent', 'accent2', 'panel', 'panelEnd', 'text', 'muted'] as const) {
      const cv = d.artDirection[ck];
      if (cv !== undefined && (typeof cv !== 'string' || !/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(cv))) {
        throw new FrameError('E_INPUT', `direction.artDirection.${ck} must be hex color #RRGGBB or #RRGGBBAA`);
      }
    }
    if (d.artDirection.plate !== undefined && !['auto', 'always', 'never'].includes(d.artDirection.plate)) throw new FrameError('E_INPUT', 'direction.artDirection.plate: auto | always | never');
    if (d.artDirection.rule !== undefined && !['auto', 'none', 'underline', 'bar'].includes(d.artDirection.rule)) throw new FrameError('E_INPUT', 'direction.artDirection.rule: auto | none | underline | bar');
    if (d.artDirection.surfacePreference !== undefined && !['paper-light', 'editorial-ink', 'bare-type', 'studio-dark', 'restrained'].includes(d.artDirection.surfacePreference)) {
      throw new FrameError('E_INPUT', 'direction.artDirection.surfacePreference: paper-light | editorial-ink | bare-type | studio-dark | restrained');
    }
    if (d.artDirection.concept !== undefined && (typeof d.artDirection.concept !== 'string' || d.artDirection.concept.length > 500)) {
      throw new FrameError('E_INPUT', 'direction.artDirection.concept must be text <= 500 characters');
    }
  }
  if (typeof d.structure === 'string' && !(STRUCTURES as readonly string[]).includes(d.structure)) throw new FrameError('E_INPUT', `direction.structure must be one of ${STRUCTURES.join('|')}, {chapters}, or a sentence list`);
  if (Array.isArray(d.structure)) {
    if (!d.structure.length || d.structure.length > 200) throw new FrameError('E_INPUT', 'direction.structure sentence list must have 1–200 items');
    for (const st of d.structure) {
      const sid = typeof st === 'string' ? st : st?.sentence;
      if (typeof sid !== 'string' || !/^[\w-]+:\d+$/.test(sid)) throw new FrameError('E_INPUT', `direction.structure item needs sentence id "<src>:<n>"`);
      if (typeof st === 'object' && st.hold !== undefined && !(st.hold >= 0 && st.hold <= 5)) throw new FrameError('E_INPUT', `direction.structure hold must be 0–5 s`);
    }
  }
  const ids = new Set<string>();
  d.beats.forEach((b, i) => {
    if (!b || !(BEAT_KINDS as readonly string[]).includes(b.kind)) throw new FrameError('E_INPUT', `beat ${i}: kind must be one of ${BEAT_KINDS.join('|')}`);
    if (b.at === undefined && !['music', 'grade', 'pause'].includes(b.kind)) throw new FrameError('E_INPUT', `beat ${i}: at is required ("@phrase", {sentence}, w:N or seconds)`);
    for (const k of ['title', 'subtitle', 'label', 'why'] as const) if (b[k] !== undefined && (typeof b[k] !== 'string' || (b[k] as string).length > 200)) throw new FrameError('E_INPUT', `beat ${i}: ${k} must be text ≤ 200 characters`);
    if (b.d !== undefined && !(b.d >= 0 && b.d <= 60)) throw new FrameError('E_INPUT', `beat ${i}: d must be 0–60 s`);
    if (b.lead !== undefined && !(b.lead >= 0 && b.lead <= 3)) throw new FrameError('E_INPUT', `beat ${i}: lead must be 0–3 s`);
    if (b.items !== undefined && (!Array.isArray(b.items) || !b.items.length || b.items.length > 6 || b.items.some((x) => !x || typeof x.text !== 'string' || !x.text.length || x.text.length > 60))) throw new FrameError('E_INPUT', `beat ${i}: items must be 1–6 rows of text ≤ 60 characters`);
    if (b.kind === 'list' && !b.items) throw new FrameError('E_INPUT', `beat ${i}: list needs items`);
    if (b.kind === 'compose' && (!Array.isArray(b.blocks) || !b.blocks.length || b.blocks.length > 8)) throw new FrameError('E_INPUT', `beat ${i}: compose needs blocks:[1..8]`);
    if (b.kind === 'scene' && (!b.spec || typeof b.spec !== 'object')) throw new FrameError('E_INPUT', `beat ${i}: scene needs spec`);
    if (b.kind === 'compare' && !b.compare) throw new FrameError('E_INPUT', `beat ${i}: compare needs compare {leftTitle, leftPoints, rightTitle, rightPoints}`);
    if (b.concept !== undefined) {
      if (!b.concept || typeof b.concept !== 'object') throw new FrameError('E_INPUT', `beat ${i}: concept must be an object`);
      for (const ck of ['whatViewerSees', 'temporalEvolution', 'communicates', 'metaphorOrMechanism', 'whyThisFits', 'restraintAlternative'] as const) {
        const cv = b.concept[ck];
        if (cv !== undefined && (typeof cv !== 'string' || cv.length > 400)) throw new FrameError('E_INPUT', `beat ${i}: concept.${ck} must be text ≤ 400 characters`);
      }
    }
    const id = b.id ?? `b${i + 1}`; if (ids.has(id)) throw new FrameError('E_INPUT', `duplicate beat id ${id}`); ids.add(id);
  });
  const cap = d.captions;
  if (cap) {
    const one = (k: keyof NonNullable<Direction['captions']>, ok: readonly string[]) => { if (cap[k] !== undefined && !ok.includes(String(cap[k]))) throw new FrameError('E_INPUT', `direction.captions.${k} must be ${ok.join('|')}`); };
    one('style', ['kinetic', 'clean', 'boxed', 'none']); one('pos', ['lower', 'upper', 'middle']); one('engine', ['ass', 'canvas']);
    one('motion', ['pop', 'rise', 'reveal', 'phrase', 'none']); one('highlight', ['color', 'box', 'scale', 'none']);
  }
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
    $panelEnd: (design?.panelEnd ?? P.palette.panelEnd).slice(0, 9),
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

function timelineGestures(c: CompileCtx) {
  const placed = layout(c.tl);
  const cues: { tlT: number; cue: NonNullable<FootageAnalysis['inferred']['gestureCues']>[number] }[] = [];
  for (const p of placed) {
    const an = c.analyses.get(p.clip.src);
    for (const cue of an?.inferred.gestureCues ?? []) {
      if (cue.apexT >= p.clip.in - 0.05 && cue.apexT <= p.clip.out + 0.05) {
        const clamped = Math.min(p.clip.out, Math.max(p.clip.in, cue.apexT));
        const tlT = p.start + (clamped - p.clip.in) / p.clip.speed;
        cues.push({ tlT: r2(tlT), cue });
      }
    }
  }
  return cues.sort((a, b) => a.tlT - b.tlT);
}

function matchGestureCue(key: string | number, cues: ReturnType<typeof timelineGestures>) {
  if (typeof key === 'number') return cues[key];
  const s = String(key).trim().toLowerCase();
  if (/^\d+$/.test(s)) return cues[Math.max(0, Number(s) - 1)];
  if (!s || s === 'any') return cues[0];
  return cues.find((x) => x.cue.kind.toLowerCase().includes(s) || x.cue.id.toLowerCase() === s);
}

/** Resolve a beat's anchor to timeline [t0, t1], plus optional matched physical gesture cue. */
function resolve(b: Beat, c: CompileCtx, sents: ReturnType<typeof script>): [number, number] {
  const dur = b.d ?? DEFAULT_D[b.kind] ?? 3;
  if (typeof b.at === 'object') {
    if (b.at.gesture !== undefined) {
      const hit = matchGestureCue(b.at.gesture, timelineGestures(c));
      if (!hit) throw new FrameError('E_ANCHOR', `gesture "${b.at.gesture}" not found or abstained in footage analysis`);
      return [hit.tlT, hit.tlT + dur];
    }
    if (b.at.motion !== undefined) {
      const r = resolveAnchor(c.tl, c.words, `motion:${b.at.motion}`);
      return [r2(r.t), r2(r.t + dur)];
    }
    const sid = b.at.sentence ?? '';
    const s = sents.find((x) => x.id === sid);
    if (!s) throw new FrameError('E_ANCHOR', `sentence ${sid} not found`);
    if (s.t === null) throw new FrameError('E_ANCHOR', `sentence ${sid} is not in the edit (it was cut)`);
    return [s.t, s.t + dur];
  }
  if (typeof b.at === 'string') {
    const bm = /^(b|beat|downbeat):(\d+)$/i.exec(b.at.trim());
    if (bm) {
      const idx = Math.max(0, Number(bm[2]) - 1);
      const list = bm[1]!.toLowerCase() === 'downbeat' ? c.musicBeats?.downbeats : c.musicBeats?.beats;
      if (!list?.length || list[idx] === undefined) throw new FrameError('E_ANCHOR', `music beat anchor "${b.at}" unavailable (no beatGrid or index out of range)`);
      return [r2(list[idx]!), r2(list[idx]! + dur)];
    }
    const gm = /^gesture(?::(.+))?$/i.exec(b.at.trim());
    if (gm) {
      const hit = matchGestureCue(gm[1] ?? 'any', timelineGestures(c));
      if (!hit) throw new FrameError('E_ANCHOR', `gesture "${b.at}" not found or abstained in footage analysis`);
      return [hit.tlT, hit.tlT + dur];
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
  const visualSpans: { id: string; t0: number; t1: number; place?: Beat['place'] }[] = [];
  const appendNote = (r: BeatResult, msg: string) => { r.note = r.note ? `${r.note}; ${msg}` : msg; };
  const clipAt = (t: number) => placed.find((q) => t >= q.start && t < q.start + q.dur);
  // Ops that add or remove time (freeze, speed spans) and the seconds they add; the beat each op came from.
  const timeShift = new Map<Record<string, unknown>, number>(), opBeat: number[] = [];
  const isGraphicKind = (b: Beat) => (!['sfx', 'transition', 'punch', 'shot', 'music', 'grade', 'speed', 'preserve', 'pause', 'broll'].includes(b.kind) && b.kind !== 'freeze') || (b.kind === 'freeze' && Boolean(b.title));
  const graphicStarts = d.beats.map((ob) => {
    if (!isGraphicKind(ob) || ob.at === undefined) return undefined;
    try { const [gt0] = resolve(ob, c, sents); return Math.max(0, ob.lead ? r2(gt0 - ob.lead) : gt0); } catch { return undefined; }
  });
  for (const [bi, b] of d.beats.entries()) {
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
      if (b.lead) { t0 = r2(Math.max(0, t0 - b.lead)); t1 = r2(Math.max(t0 + 0.1, t1 - b.lead)); }
      const tlGestures = timelineGestures(c);
      const isGestureBeat = (typeof b.at === 'object' && b.at.gesture !== undefined) || (typeof b.at === 'string' && /^gesture(?::|$)/i.test(b.at.trim()));
      const gStr = typeof b.at === 'string' ? /^gesture(?::(.+))?$/i.exec(b.at.trim())?.[1] ?? 'any' : undefined;
      const activeGesture = isGestureBeat
        ? matchGestureCue(typeof b.at === 'object' ? b.at.gesture! : gStr ?? 'any', tlGestures)
        : b.place === 'gesture-target'
          ? tlGestures.find((g) => Math.abs(g.tlT - t0) <= 0.6)
          : undefined;
      // place:"motion-target": where the recorded movement happened (where the hand pointed, where the ball landed).
      const motionTarget = b.place === 'motion-target' ? (() => {
        const near = motionOnTimeline(c.tl, layout(c.tl)).filter((m) => m.ev.at && Math.abs(m.tlT - t0) <= 0.6).sort((x, y) => Math.abs(x.tlT - t0) - Math.abs(y.tlT - t0))[0];
        return near ? { x: Math.min(0.9, Math.max(0.1, near.ev.at!.x)), y: Math.min(0.9, Math.max(0.1, near.ev.at!.y)) } : undefined;
      })() : undefined;
      if (b.place === 'motion-target') appendNote(res, motionTarget ? `placed where the movement happened (${motionTarget.x}, ${motionTarget.y})` : 'motion-target: no recorded movement with a position within 0.6 s; placed automatically');
      if (activeGesture && !b.lead) {
        // Start graphic entrance slightly before the physical hand apex so motion lands with the hand stroke
        const anticipateShift = Math.min(t0, 0.28);
        t0 = r2(Math.max(0, t0 - anticipateShift));
      }
      if (b.demo) {
        // The capture's holds were timed to the speech; a later re-cut that changes the spacing is reported.
        const now = b.demo.anchors.map((a) => resolve({ ...b, at: a as never, lead: 0, d: undefined } as Beat, c, sents)[0]);
        const drift = now.slice(1).reduce((m, t, k) => Math.max(m, Math.abs(t - now[k]! - b.demo!.spacing[k]!)), 0);
        if (drift > 0.15) appendNote(res, `the edit changed the speech timing of this demonstration by up to ${r2(drift)} s: re-run action "demo" to re-capture it in sync`);
      }
      if (t0 >= total) throw new FrameError('E_RANGE', `starts at ${t0} s, after the end of the edit (${r2(total)} s)`);
      if (b.d === undefined && isGraphicKind(b)) {
        let nextVisual = Infinity;
        for (let oi = 0; oi < d.beats.length; oi++) {
          if (oi === bi) continue;
          const ot0 = graphicStarts[oi];
          const ob = d.beats[oi]!;
          if (ot0 !== undefined && ot0 >= t0 + 1.35 && (!b.place || !ob.place || b.place === ob.place)) nextVisual = Math.min(nextVisual, ot0);
        }
        if (nextVisual < t1 + 0.05) t1 = r2(Math.min(t1, nextVisual - 0.15));
      }
      t1 = Math.min(t1, total - 0.05);
      const d0 = r2(Math.max(0.1, t1 - t0));
      const q = clipAt(t0);
      const an = q ? c.analyses.get(q.clip.src) : undefined;
      const avoid = an ? keepClear(an, c.ratio) : [];
      const quiet = (an?.inferred.quietRegions ?? []).filter((q) => q.activity < 0.25).map(({ x, y, w, h }) => ({ x, y, w, h }));
      const backdrop = an && q ? backdropLuma(an, q.clip.in + (t0 - q.start) * q.clip.speed) : undefined;
      const secStyle = findSection(b, t0);
      const bStyle = b.style ?? {};
      const actProfile = bStyle.profile ?? secStyle?.profile ?? c.design?.profile ?? 'editorial';
      const secAutoCycle = secStyle ? secStyle.idx : 0;
      const autoTextMotions: ('mask-rise' | 'highlight-sweep' | 'pop-emph')[] = ['mask-rise', 'highlight-sweep', 'pop-emph'];
      const actTextMotion = b.textMotion ?? bStyle.textMotion ?? secStyle?.textMotion
        ?? (secStyle && secAutoCycle % 2 === 1 && !secStyle.profile ? autoTextMotions[secAutoCycle % autoTextMotions.length] : undefined);
      const actVariant = b.variant ?? secStyle?.variant ?? (secStyle && secAutoCycle % 2 === 1 && !secStyle.profile ? 'band' : undefined);
      const panelOwner = bStyle.panel !== undefined ? 'beat' : secStyle?.panel !== undefined ? 'section' : 'design';
      const actAccent = bStyle.accent ?? secStyle?.accent
        ?? (secStyle && secAutoCycle % 2 === 1 ? c.design?.accent2 : undefined)
        ?? c.design?.accent;
      const actAccent2 = bStyle.accent2 ?? secStyle?.accent2 ?? c.design?.accent2;
      const actPanel = bStyle.panel ?? secStyle?.panel ?? c.design?.panel;
      // Never inherit an opposite-polarity panelEnd / text / muted from artDirection when a beat or section overrides `panel`.
      const actPanelEnd = bStyle.panelEnd ?? (panelOwner === 'beat' ? actPanel : secStyle?.panelEnd ?? (panelOwner === 'section' ? actPanel : c.design?.panelEnd));
      const actText = bStyle.text ?? (panelOwner === 'beat' ? undefined : secStyle?.text ?? (panelOwner === 'section' ? undefined : c.design?.text));
      const actMuted = bStyle.muted ?? (panelOwner === 'beat' ? undefined : secStyle?.muted ?? (panelOwner === 'section' ? undefined : c.design?.muted));
      const actHead = bStyle.headFamily ?? c.design?.headFamily;
      const actBody = bStyle.bodyFamily ?? c.design?.bodyFamily;
      const actEnergy = bStyle.energy ?? secStyle?.energy;
      const compile = (intent: Record<string, unknown>) => {
        const resC = compilePreset({
          profile: actProfile,
          ...(actAccent && { accent: actAccent }),
          ...(actAccent2 && { accent2: actAccent2 }),
          ...(actPanel && { panel: actPanel }),
          ...(actPanelEnd && { panelEnd: actPanelEnd }),
          ...(actText && { textColor: actText }),
          ...(actMuted && { mutedColor: actMuted }),
          ...(actHead && { headFamily: actHead }),
          ...(actBody && { bodyFamily: actBody }),
          ...(actEnergy && { energy: actEnergy }),
          platform: c.ratio === '9:16' ? 'reels' : c.ratio === '16:9' ? 'youtube' : 'default',
          avoid, quiet,
          ...(activeGesture && b.place === 'gesture-target'
            ? { place: activeGesture.cue.safeTarget }
            : motionTarget
              ? { place: motionTarget }
              : b.place && b.place !== 'gesture-target' && b.place !== 'motion-target'
                ? { place: b.place }
                : {}),
          ...(actVariant && { variant: actVariant }),
          ...((b.rule ?? secStyle?.rule) && { rule: b.rule ?? secStyle?.rule }),
          ...(b.sizeTier && { sizeTier: b.sizeTier }),
          ...(actTextMotion && { textMotion: actTextMotion }),
          ...(b.icon && { icon: b.icon }),
          ...(b.spotlight !== undefined && { spotlight: b.spotlight }),
          ...(backdrop !== undefined && { backdrop }),
          at: t0, duration: Math.max(0.8, d0),
          ...intent,
        } as never, { ratio: c.ratio as never, captionPos: c.captionPos === 'middle' ? 'lower' : c.captionPos });
        if (resC.corrections.length) appendNote(res, resC.corrections.map((x) => `${x.code}: ${x.msg}`).join('; '));
        return resC;
      };
      const preset = (intent: Record<string, unknown>) => compile(intent).ops;
      const findRegionBox = (e: LibraryEntry | undefined, query: string | undefined) => {
        if (!e || !query) return undefined;
        const ql = query.toLowerCase();
        return e.regions?.find((r) => r.text.toLowerCase().includes(ql) || ql.includes(r.text.toLowerCase()))?.box
          ?? e.markers?.find((m) => m.label.toLowerCase().includes(ql) || ql.includes(m.label.toLowerCase()))?.box;
      };
      const resolveAsset = async (assetRef?: string, marker?: string, reg?: Beat['region'], explicitIn?: number, genuineReq?: boolean, needText?: string) => {
        const libEntryToMedia = async (e: LibraryEntry) => {
          if (genuineReq !== false && e.provenance !== 'screen-capture' && !e.genuine && e.provenance !== 'user') throw new FrameError('E_INPUT', `asset ${e.id} is ${e.provenance}, not a genuine capture; set genuine:false only for illustrative material`);
          const id = await c.importLibrary(e.id);
          const resolvedReg = reg ?? findRegionBox(e, marker);
          const mkr = marker && e.markers?.find((m) => m.label.toLowerCase().includes(marker.toLowerCase()));
          return { id, entry: e, aspect: e.w && e.h ? e.w / e.h : 16 / 9, video: e.kind === 'video', ...(resolvedReg && { region: resolvedReg }), ...(explicitIn !== undefined ? { markerIn: explicitIn } : mkr ? { markerIn: mkr.t } : {}) };
        };
        if (!assetRef) {
          if (needText) {
            const reqGenuine = genuineReq !== false;
            const hits = librarySearch(c.library, needText, { max: 5 });
            const matchHit = hits.find((h) => {
              if (h.score < 0.35 || !h.usable) return false;
              const cand = c.library.find((x) => x.id === h.id);
              if (!cand) return false;
              if (reqGenuine && cand.provenance !== 'screen-capture' && !cand.genuine && cand.provenance !== 'user') return false;
              return true;
            });
            if (matchHit) {
              const e = c.library.find((x) => x.id === matchHit.id)!;
              appendNote(res, `need "${needText}" auto-resolved to library:${e.id}`);
              return libEntryToMedia(e);
            }
            res.need = { describe: needText, query: needText, genuine: reqGenuine };
            throw new FrameError('E_NOT_FOUND', `asset needed: ${needText}`);
          }
          throw new FrameError('E_INPUT', `${b.kind} needs asset`);
        }
        const libId = assetRef.replace(/^library:/, '');
        const e = c.library.find((x) => x.id === libId);
        if (e) return libEntryToMedia(e);
        const a = c.assets.get(assetRef);
        if (!a) throw new FrameError('E_NOT_FOUND', `asset ${assetRef} is neither a library entry nor a project asset`);
        return { id: assetRef, entry: undefined, aspect: a.w && a.h ? a.w / a.h : 16 / 9, video: a.kind === 'video', ...(reg && { region: reg }), ...(explicitIn !== undefined && { markerIn: explicitIn }) };
      };
      const media = () => resolveAsset(b.asset, b.marker, b.region, b.in, b.genuine, b.need);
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
            if (blk.kind !== 'media' || (typeof blk.asset !== 'string' && typeof blk.need !== 'string')) return blk;
            const { marker: _m, genuine: _g, need: _n, ...restBlk } = blk as Record<string, unknown>;
            const m = await resolveAsset(typeof blk.asset === 'string' ? blk.asset : undefined, typeof blk.marker === 'string' ? blk.marker : undefined, blk.region as Beat['region'], typeof blk.in1 === 'number' ? blk.in1 : undefined, blk.genuine as boolean | undefined, typeof blk.need === 'string' ? blk.need : undefined);
            return { ...restBlk, asset: m.id, mediaVideo: m.video, aspect: m.aspect, ...(m.region && { region: m.region }), ...(m.markerIn !== undefined && { in1: m.markerIn }) };
          }));
          const rawL = b.layout;
          const composeLayout = !rawL || rawL === 'auto' || rawL === 'column' || rawL === 'grid' ? 'stack' : rawL === 'row' ? 'columns' : rawL;
          out = preset({ kind: 'compose', composeLayout, blocks: resolvedBlocks });
          break;
        }
        case 'lower_third': out = preset({ kind: 'lower_third', title: b.title, ...(b.subtitle && { subtitle: b.subtitle }) }); break;
        case 'card': case 'split': case 'pip': case 'focus': {
          if (b.kind === 'focus' && b.assets && b.assets.length >= 2) {
            const resolvedIds: string[] = [];
            for (const aRef of b.assets) resolvedIds.push((await resolveAsset(aRef, undefined, undefined, undefined, b.genuine)).id);
            out = preset({ kind: 'media_focus', assets: resolvedIds, ...(b.title && { title: b.title }) });
            break;
          }
          const m = await media();
          if (b.kind === 'focus' && b.regions && b.regions.length >= 2) {
            const regs = b.regions.map((rg) => {
              const fb = (typeof rg.x === 'number' && typeof rg.y === 'number' && typeof rg.w === 'number' && typeof rg.h === 'number')
                ? { x: rg.x, y: rg.y, w: rg.w, h: rg.h }
                : (findRegionBox(m.entry, rg.marker ?? rg.label) ?? { x: 0.5, y: 0.5, w: 0.45, h: 0.35 });
              return { ...fb, ...(rg.t !== undefined && { t: rg.t }), ...(rg.label && { label: rg.label }) };
            });
            out = preset({ kind: 'media_focus', asset: m.id, aspect: m.aspect, mediaVideo: m.video, ...(m.markerIn !== undefined && { in1: m.markerIn }), regions: regs, ...(b.title && { title: b.title }) });
            break;
          }
          const base = { asset: m.id, aspect: m.aspect, mediaVideo: m.video, ...(m.markerIn !== undefined && { in1: m.markerIn }), ...(m.region && { region: m.region }), ...(b.title && { title: b.title }) };
          if (b.kind === 'card') {
            // A card shares the frame with the presenter; when that leaves the screen too small to read on a phone
            // (under 70 % of a portrait frame's width, 45 % of a landscape one), show it as a full-frame focus instead.
            const r = compile({ kind: 'media_card', ...base });
            const mw = (r.spec.layers.find((l) => l.id === 'media') as { w?: number } | undefined)?.w ?? 1;
            if (mw < (c.ratio === '9:16' || c.ratio === '4:5' ? 0.7 : 0.45)) { out = preset({ kind: 'media_focus', ...base }); appendNote(res, `card would show the screen at ${Math.round(mw * 100)}% of the frame width (unreadable): full-frame focus instead`); }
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
          if (end - start < 0.8) throw new FrameError('E_RANGE', 'list rows end before the list can be read');
          [t0, t1] = [start, end];
          const r = compilePreset({
            profile: bStyle.profile ?? c.design?.profile ?? 'editorial', ...((bStyle.accent ?? c.design?.accent) && { accent: bStyle.accent ?? c.design?.accent }), platform: c.ratio === '9:16' ? 'reels' : 'default', avoid, quiet, ...(backdrop !== undefined && { backdrop }), at: r2(start), duration: r2(end - start), kind: 'kinetic_list',
            items: rows.map((x) => ({ ...x, t: r2(Math.max(0, x.t - start)) })), mark: b.mark ?? (b.strike ? 'x' : 'dot'), strike: !!b.strike, ...(b.title && { title: b.title })
          } as never, { ratio: c.ratio as never, captionPos: c.captionPos === 'middle' ? 'lower' : c.captionPos });
          if (r.corrections.length) appendNote(res, r.corrections.map((x) => `${x.code}: ${x.msg}`).join('; '));
          out = r.ops;
          break;
        }
        case 'chart': out = preset({ kind: 'dynamic_chart', title: b.title, chart: b.chart }); break;
        case 'steps': out = preset({ kind: 'animated_diagram', nodes: b.nodes, ...(b.edges && { edges: b.edges }), ...(b.nodeTimes && { nodeTimes: b.nodeTimes }), layout: (b.layout && ['auto', 'row', 'column', 'grid', 'timeline', 'cycle'].includes(b.layout) ? b.layout : c.ratio === '9:16' ? 'column' : 'row') }); break;
        case 'ui': {
          const m = await media();
          const rawClicks: { x?: number; y?: number; marker?: string; label?: string; t: number }[] = b.clicks?.length
            ? b.clicks
            : b.regions?.length
              ? b.regions.map((rg, idx) => ({ ...(rg.x !== undefined && { x: rg.x }), ...(rg.y !== undefined && { y: rg.y }), ...(rg.marker && { marker: rg.marker }), ...(rg.label && { label: rg.label }), t: rg.t ?? r2(0.4 + idx * Math.max(0.5, (d0 - 0.8) / Math.max(1, b.regions!.length))) }))
              : m.entry?.regions?.length
                ? m.entry.regions.slice(0, 4).map((rg, idx, arr) => ({ x: rg.box.x, y: rg.box.y, label: rg.text.slice(0, 32), t: r2(0.4 + idx * Math.max(0.5, (d0 - 0.8) / Math.max(1, arr.length))) }))
                : [{ x: 0.5, y: 0.5, t: r2(Math.min(0.6, d0 * 0.4)) }];
          const resolvedClicks = rawClicks.map((cl) => {
            if (typeof cl.x === 'number' && typeof cl.y === 'number') return { x: cl.x, y: cl.y, t: cl.t, ...(cl.label && { label: cl.label }) };
            const rb = findRegionBox(m.entry, cl.marker ?? cl.label);
            if (!rb) throw new FrameError('E_NOT_FOUND', `ui click region "${cl.marker ?? cl.label ?? ''}" not found on asset ${m.id}`);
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
          const pinTracks = tracksWithMotion(an?.observed.tracks, c.tl, q?.clip.src);
          if ((!tgt || tgt.x === undefined || tgt.y === undefined) && b.pin?.track && pinTracks?.length) {
            const tr = findTrack(pinTracks, b.pin.track);
            const b0 = tr?.boxes?.[0];
            if (b0) tgt = { x: b0[1] + b0[3] / 2, y: b0[2] + b0[4] / 2 };
          }
          if (!tgt || tgt.x === undefined || tgt.y === undefined) throw new FrameError('E_INPUT', 'callout needs target {x,y} or asset + target.marker');
          out = preset({ kind: 'callout', target: { x: tgt.x, y: tgt.y }, label: b.label ?? b.title });
          if (b.pin?.track) {
            const spd = q?.clip.speed ?? 1;
            const srcT0 = q ? q.clip.in + (t0 - q.start) * spd : t0;
            out = out.map((o) => {
              if (o.op !== 'scene' || !o.spec) return o;
              const pRes = applyPinToScene(o.spec as Record<string, unknown>, b.pin, pinTracks, srcT0, d0, spd, { x: tgt!.x!, y: tgt!.y! });
              if (pRes.pinned) appendNote(res, pRes.pinned);
              return { ...o, spec: pRes.spec };
            });
          }
          break;
        }
        case 'broll': { const m = await media(); out = [{ op: 'broll', src: m.id, at: t0, d: Math.max(0.2, d0), ...(m.markerIn !== undefined && { in: m.markerIn }), fit: b.fit ?? 'blur', ...(b.enter && { enter: b.enter }), ...(b.exit && { exit: b.exit }) }]; break; }
        case 'punch': if (c.zooms === false) throw new FrameError('E_INPUT', "zooms were declined (constraints.zooms:false): the user's constraint wins");
          out = [{ op: 'punch', at: t0, to: b.to ?? 1.12, d: b.d ?? 0.6 }]; break;
        case 'shot': {
          if (c.zooms === false) throw new FrameError('E_INPUT', "zooms were declined (constraints.zooms:false): the user's constraint wins");
          if (!q) throw new FrameError('E_ANCHOR', `no video clip at ${t0} s`);
          const srcMeta = c.assets.get(q.clip.src);
          const pres = b.focus ? { x: b.focus.x, y: b.focus.y, w: 0.25, h: 0.25 } : (an ? presenterBox(an, c.ratio) : undefined);
          const faces = (an?.observed.faces ?? []).flatMap((f) => f.boxes).filter((bx) => (bx.conf ?? 0.5) >= 0.4);
          const eyeline = !b.focus && faces.length ? Math.round((faces.reduce((s, bx) => s + (bx.y + bx.h * 0.35), 0) / faces.length) * 1000) / 1000 : undefined;
          const sf = shotFraming(pres, b.shot ?? 'medium', srcMeta?.w, eyeline);
          const baseScale = b.base ?? sf.base;
          const focusPt = b.focus ?? sf.focus;
          if (sf.clamped && b.base === undefined) appendNote(res, 'upscale-capped at 1.25x for low-res source sharpness');
          out = [{ op: 'frame', clip: q.clip.id, base: baseScale, ...(focusPt && { focus: { x: focusPt.x, y: focusPt.y } }) }];
          break;
        }
        case 'scene': {
          const specObj = b.spec ? { ...b.spec } : {};
          // Beat `at` (and `d` when provided) anchor the scene on the timeline; placeholder `spec.at: 0` cannot clobber `b.at`.
          const baseSpec = {
            v: 1 as const,
            offset: 0,
            ...specObj,
            at: b.at !== undefined ? t0 : (specObj.at ?? t0),
            duration: b.d !== undefined ? Math.max(0.2, d0) : (specObj.duration ?? Math.max(0.2, d0)),
            ratio: c.ratio,
          };
          const tokenDesign = (c.design || actAccent || actAccent2 || actPanel || actPanelEnd || actText || actMuted || actHead || actBody)
            ? {
                ...(c.design ?? { profile: actProfile, reason: 'section', maxPerTenSeconds: 2 }),
                ...(actAccent && { accent: actAccent }),
                ...(actAccent2 && { accent2: actAccent2 }),
                ...(actPanel && { panel: actPanel }),
                ...(actPanelEnd && { panelEnd: actPanelEnd }),
                ...(actText && { text: actText }),
                ...(actMuted && { muted: actMuted }),
                ...(actHead && { headFamily: actHead }),
                ...(actBody && { bodyFamily: actBody }),
              }
            : undefined;
          const tokenResolved = resolveSceneTokens(baseSpec, tokenDesign, actProfile);
          const parsed = visualSceneSchema.parse(tokenResolved);
          if (!parsed.ok) throw new FrameError('E_INPUT', `scene spec invalid: ${parsed.issues[0]?.path} ${parsed.issues[0]?.msg}`);
          let finalSpec = parsed.value;
          if (b.pin?.track) {
            const spd = q?.clip.speed ?? 1;
            const srcT0 = q ? q.clip.in + (t0 - q.start) * spd : t0;
            const pRes = applyPinToScene(finalSpec as unknown as Record<string, unknown>, b.pin, tracksWithMotion(an?.observed.tracks, c.tl, q?.clip.src), srcT0, d0, spd);
            if (pRes.pinned) {
              const reparsed = visualSceneSchema.parse(pRes.spec);
              if (reparsed.ok) {
                finalSpec = reparsed.value;
                appendNote(res, pRes.pinned);
              }
            }
          }
          const sceneAssets = new Map([...c.assets.entries()].map(([k, v]) => [k, { kind: v.kind, dur: v.dur ?? 60, ...(v.path && { path: v.path }) }]));
          const autoFixed = autoCorrectScenes({ ...c.tl, scenes: [{ id: b.id!, spec: finalSpec }] }, c.words, sceneAssets);
          if (autoFixed.corrections.length) {
            finalSpec = autoFixed.tl.scenes?.[0]?.spec ?? finalSpec;
            appendNote(res, autoFixed.corrections.map((x) => `${x.code}: ${x.msg}`).join('; '));
          }
          out = [{ op: 'scene', spec: finalSpec }];
          break;
        }
        case 'music': {
          if (!b.asset) throw new FrameError('E_INPUT', 'music beat needs asset');
          const libId = b.asset.replace(/^library:/, '');
          const libMatch = c.library.find((x) => x.id === libId);
          let srcId = b.asset;
          let libBpm = libMatch?.audio?.bpm;
          if (libMatch) srcId = await c.importLibrary(libMatch.id);
          else if (!c.assets.get(b.asset)) throw new FrameError('E_NOT_FOUND', `music asset ${b.asset} not found in project or library`);
          const duckFlag = typeof b.duck === 'boolean' ? b.duck : typeof b.duck === 'number' ? b.duck !== 0 : undefined;
          out = [{ op: 'music', src: srcId, ...(b.vol !== undefined && { vol: b.vol }), ...(duckFlag !== undefined && { duck: duckFlag }), ...((b.bpm ?? libBpm) !== undefined && { bpm: b.bpm ?? libBpm }), ...(b.swellAt?.length && { swellAt: b.swellAt }), ...(b.resolveEnd !== undefined && { resolveEnd: b.resolveEnd }) }];
          break;
        }
        case 'grade': {
          if (!q) throw new FrameError('E_ANCHOR', `no video clip at ${t0} s`);
          out = [{ op: 'color', clip: q.clip.id, ...(b.look && { look: b.look }), ...(b.exposure !== undefined && { exposure: b.exposure }), ...(b.contrast !== undefined && { contrast: b.contrast }), ...(b.saturation !== undefined && { saturation: b.saturation }), ...(b.temperature !== undefined && { temperature: b.temperature }) }];
          break;
        }
        case 'freeze': {
          // A freeze frame holds the moment (silent); with a title it becomes a freeze-and-label beat (audit #172).
          out = [{ op: 'freeze', at: t0, d: Math.max(0.2, d0) }];
          timeShift.set(out[0]!, Math.max(0.2, d0));
          if (b.title) out.push(...preset({ kind: 'kinetic_title', title: b.title, ...(b.subtitle && { subtitle: b.subtitle }), at: t0, duration: Math.max(0.5, d0) }));
          break;
        }
        case 'speed': {
          // Speed ramp with dialogue protection (#172): only a speech-free stretch inside the beat's span (the clip's
          // own, ≥ 0.15 s from any word) changes speed, eased in and out; speech is never sped up or slowed.
          if (!q) throw new FrameError('E_ANCHOR', `no video clip at ${t0} s`);
          const rate = b.rate ?? 2;
          if (!(rate >= 0.25 && rate <= 4)) throw new FrameError('E_INPUT', 'speed rate must be 0.25–4');
          const span1 = Math.min(b.d ? t1 : q.start + q.dur, q.start + q.dur), guard = 0.15;
          const ws = c.words.filter((w) => w.e > t0 - guard && w.s < span1 + guard).map((w) => [w.s - guard, w.e + guard] as [number, number]).sort((x, y) => x[0] - y[0]);
          let best: [number, number] | undefined, cur = t0;
          for (const [ws0, ws1] of [...ws, [span1, span1] as [number, number]]) { const g: [number, number] = [cur, Math.min(ws0, span1)]; if (g[1] - g[0] > (best ? best[1] - best[0] : 0)) best = g; cur = Math.max(cur, ws1); }
          if (!best || best[1] - best[0] < 0.6) throw new FrameError('E_RANGE', `no speech-free stretch ≥ 0.6 s between ${r2(t0)} and ${r2(span1)} s: speed changes are applied only where nobody speaks`);
          const sp = { op: 'speed', from: r2(best[0]), to: r2(best[1]), x: rate, ease: b.ease !== 'linear' };
          const srcDur = (sp.to - sp.from) * q.clip.speed;
          timeShift.set(sp, (sp.ease ? speedRampSegments(spanSpeedKeys(srcDur, rate), srcDur).at(-1)!.outEnd : srcDur / rate) - (sp.to - sp.from));
          out = [sp];
          appendNote(res, `${rate}× over ${r2(best[0])}–${r2(best[1])} s (speech-free), eased`);
          break;
        }
        case 'sfx': { const k = b.type ?? 'whoosh'; if (!SFX_KINDS.includes(k)) throw new FrameError('E_INPUT', `sfx type must be one of ${SFX_KINDS.join('|')}`); out = [{ op: 'sfx', kind: k, at: t0, vol: b.vol ?? -14 }]; break; }
        case 'transition': {
          const next = placed.slice(1).reduce<(typeof placed)[number] | undefined>((best, x) => (Math.abs(x.start - t0) < 0.8 && (!best || Math.abs(x.start - t0) < Math.abs(best.start - t0)) ? x : best), undefined);
          if (!next) throw new FrameError('E_ANCHOR', `no cut within 0.8 s of ${t0} s`);
          const prevClip = placed[placed.indexOf(next) - 1]!;
          if (b.type === 'matchcut') {
            out = [{ op: 'matchcut', fromClip: prevClip.clip.id, toClip: next.clip.id, mode: 'feature', d: b.d ?? 0.12 }];
          } else if (b.type === 'jcut') {
            const jd = Math.min(5, Math.max(0.05, b.d ?? 0.35));
            out = [{ op: 'jcut', clip: next.clip.id, d: jd }];
            appendNote(res, `J-cut audio bridge ${jd}s into ${next.clip.id}`);
          } else if (b.type === 'lcut') {
            const ld = Math.min(5, Math.max(0.05, b.d ?? 0.35));
            out = [{ op: 'lcut', clip: prevClip.clip.id, d: ld }];
            appendNote(res, `L-cut audio tail ${ld}s from ${prevClip.clip.id}`);
          } else {
            out = [{ op: 'transition', clip: next.clip.id, type: b.type ?? 'fade', ...(b.d && { d: b.d }), ...(b.ease && { ease: b.ease }), ...(b.feather !== undefined && { feather: b.feather }), ...(b.bumperColor && { bumperColor: b.bumperColor }) }];
          }
          transitionClips.push(next.clip.id);
          break;
        }
        case 'matchcut': {
          const next = placed.slice(1).reduce<(typeof placed)[number] | undefined>((best, x) => (Math.abs(x.start - t0) < 0.8 && (!best || Math.abs(x.start - t0) < Math.abs(best.start - t0)) ? x : best), undefined);
          if (!next) throw new FrameError('E_ANCHOR', `no cut within 0.8 s of ${t0} s for matchcut`);
          const prevClip = placed[placed.indexOf(next) - 1]!;
          out = [{ op: 'matchcut', fromClip: prevClip.clip.id, toClip: next.clip.id, mode: 'feature', d: b.d ?? 0.12 }];
          transitionClips.push(next.clip.id);
          break;
        }
        case 'preserve': out = []; break;
        case 'section': {
          // A new section inside one continuous take (audit #100): the framing steps to a new scale and holds until the
          // next section (or the clip end) — the speech is never cut. A wipe or band covers the instant of the step.
          if (c.zooms === false) throw new FrameError('E_INPUT', "zooms were declined (constraints.zooms:false): the user's constraint wins");
          if (!q) throw new FrameError('E_ANCHOR', `no video clip at ${t0} s`);
          const kind = b.change ?? 'cut-in';
          const clipEnd = q.start + q.dur;
          const nextT = d.beats.filter((x) => x.kind === 'section' && x.id !== b.id).map((x) => { try { return resolve(x, c, sents)[0]; } catch { return Infinity; } }).filter((x) => x > t0 + 0.5).sort((x, y) => x - y)[0] ?? Infinity;
          const holdEnd = Math.min(clipEnd - 0.05, nextT - 0.02, b.d !== undefined ? t0 + b.d : Infinity);
          if (holdEnd - t0 < 1) throw new FrameError('E_RANGE', 'a section must last at least 1 s inside one clip');
          const prevIn = d.beats.some((x) => x.kind === 'section' && x.id !== b.id && (() => { try { const tt = resolve(x, c, sents)[0]; return tt < t0 && tt >= q.start; } catch { return false; } })());
          const to = b.to ?? (prevIn ? 1 : 1.2);
          const sw = kind === 'cut-in' ? t0 : t0 + 0.235, l = (x: number) => Math.max(0, Math.round((x - q.start) * 1000) / 1000);
          // The step lasts 0.02 s (under one frame at 30 fps): a cut-in, not a zoom; s=1 sections are a cut back to the wide.
          const r2k = (x: number) => Math.round(x * 100) / 100;
          const keys = to === 1 ? undefined : `${r2k(Math.max(0, l(sw) - 0.02))}:s=1;${r2k(l(sw))}:s=${to},e=linear;${r2k(l(holdEnd) - 0.02)}:s=${to},e=linear;${r2k(l(holdEnd))}:s=1,e=linear`;
          out = keys ? [{ op: 'fx', kind: 'kf', clip: q.clip.id, keys }] : [];
          if (kind !== 'cut-in') {
            const accent = actAccent ?? c.design?.accent ?? '#F5C542';
            const band = kind === 'band';
            // A slam wipe: in, a short full-cover hold (≥ 2 frames) that hides the reframe, then out the far side.
            const sweep = [{ t: 0, x: -1.05, e: 'in' }, { t: 0.2, x: 0, e: 'linear' }, { t: 0.27, x: 0, e: 'out' }, { t: 0.47, x: 1.05 }]; // key x = offset from the layer's position
            const layers: Record<string, unknown>[] = [{ id: 'sweep', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: band ? 0.2 : 1, bleed: true, overlap: true, fill: accent, gradient: { type: 'linear', angle: 90, stops: [{ offset: 0, color: accent }, { offset: 1, color: shade(accent, 0.82) }] }, keys: sweep }];
            if (band && b.title) layers.push({ id: 'label', kind: 'text', text: b.title.slice(0, 40), style: 'sec', x: 0.5, y: 0.5, w: 0.9, h: 0.12, bleed: true, overlap: true, keys: sweep });
            const spec = visualSceneSchema.parse({ v: 1, at: t0, duration: 0.5, ratio: c.ratio, z: 60, styles: [{ id: 'sec', color: lumOf(accent) > 0.55 ? '#0B0B0B' : '#FFFFFF', font: 'heavy', size: 64, upper: true }], layers });
            if (!spec.ok) throw new FrameError('E_INPUT', `section graphic invalid: ${spec.issues[0]?.path} ${spec.issues[0]?.msg}`);
            out.push({ op: 'scene', spec: spec.value });
            if (!b.quiet) out.push({ op: 'sfx', kind: 'swoosh', at: t0, vol: -18 });
          }
          appendNote(res, `${kind} to ${to}× at ${r2(sw)} s, held to ${r2(holdEnd)} s`);
          break;
        }
        case 'pause': out = [{ op: 'audio', roomTone: b.roomTone ?? b.vol ?? -56 }]; break;
      }
      if (activeGesture) {
        for (const o of out) {
          if (o.op === 'scene' && o.spec && typeof o.spec === 'object') {
            const specObj = o.spec as Record<string, unknown>;
            if (!Array.isArray(specObj.choreography) && Array.isArray(specObj.layers)) {
              const gId = 'gGesture';
              const layers = (specObj.layers as Record<string, unknown>[]).map((ly) => (ly.group ? ly : { ...ly, group: gId }));
              const groups = Array.isArray(specObj.groups) ? [...(specObj.groups as Record<string, unknown>[]), { id: gId, x: 0, y: 0 }] : [{ id: gId, x: 0, y: 0 }];
              const sceneAt = Number(specObj.at ?? t0);
              const localApex = r2(Math.max(0.28, activeGesture.tlT - sceneAt));
              specObj.layers = layers;
              specObj.groups = groups;
              specObj.choreography = [{
                lead: gId,
                action: 'enter',
                from: activeGesture.cue.fromDirection,
                at: localApex,
                land: true,
                d: 0.42,
                energy: 'snappy',
                gesture: {
                  kind: activeGesture.cue.kind,
                  direction: activeGesture.cue.sweep.direction,
                  dx: activeGesture.cue.sweep.dx,
                  dy: activeGesture.cue.sweep.dy,
                  apex: localApex,
                },
              }];
            }
          }
        }
        appendNote(res, `gesture choreography (${activeGesture.cue.kind} -> ${activeGesture.cue.sweep.direction} at ${activeGesture.tlT}s)`);
      }
      if (b.behind) for (const o of out) if (o.op === 'scene' && o.spec && typeof o.spec === 'object') (o.spec as Record<string, unknown>).behind = true;
      ops.push(...out); opBeat.push(...out.map(() => bi));
      const isGraphic = isGraphicKind(b);
      if (isGraphic) {
        const hit = visualSpans.find((v) => t0 < v.t1 - 0.05 && t1 > v.t0 + 0.05 && (!b.place || !v.place || b.place === v.place));
        if (hit) appendNote(res, `beat-overlap: overlaps ${hit.id} (${r2(hit.t0)}–${r2(hit.t1)}s)`);
        visualSpans.push({ id: b.id!, t0, t1, place: b.place });
        const wc = [b.title, b.subtitle, ...(b.items?.map((it) => it.text) ?? [])].filter(Boolean).join(' ').split(/\s+/).filter(Boolean).length;
        const wps = wc / Math.max(0.5, d0 - 0.4);
        if (wc >= 6 && wps > 3.5) appendNote(res, `reading-rate: ${r2(wps)} words/s (>3.5 wps)`);
      }
      if (!['sfx', 'transition', 'punch', 'shot', 'music', 'grade'].includes(b.kind)) spans.push([t0, t1]);
      Object.assign(res, { ok: true, at: [r2(t0), r2(t1)], ops: out.length });
    } catch (e) { res.why = (e as Error).message.slice(0, 200); }
    results.push(res);
  }
  // Every beat was resolved on the same pre-edit timeline. Time-shifting edits are applied last, latest first (so each
  // lands where it was resolved). Ops with a point `at` become source anchors when applied first, so they follow the
  // content; scene compositions are absolute, so one placed after a shift (from another beat) moves by its time.
  if (timeShift.size) {
    const shifts = ops.flatMap((o, k) => timeShift.has(o) ? [{ o, beat: opBeat[k]!, t: Number(o.op === 'freeze' ? o.at : o.from), end: Number(o.op === 'freeze' ? o.at : o.to), dt: timeShift.get(o)! }] : []);
    const move = (t: number, beat: number) => r2(t + shifts.filter((x) => x.beat !== beat && x.end <= t + 1e-6).reduce((a, x) => a + x.dt, 0));
    const rest = ops.flatMap((o, k) => {
      if (timeShift.has(o)) return [];
      const sp = o.op === 'scene' ? o.spec as { at?: unknown } : undefined;
      if (sp && typeof sp.at === 'number') sp.at = move(sp.at, opBeat[k]!);
      return [o];
    });
    ops.splice(0, ops.length, ...rest, ...shifts.sort((x, y) => y.t - x.t).map((x) => x.o));
  }
  return { ops, results, spans, transitionClips };
}

/** Timeline span of an op that shows something (for replacing heuristic items under director beats). */
export function opSpan(o: Record<string, unknown>): [number, number] | undefined {
  if (o.op === 'scene') { const s = o.spec as { at?: unknown; duration?: number }; return typeof s?.at === 'number' ? [s.at, s.at + (s.duration ?? 0)] : undefined; }
  if ((o.op === 'gfx' || o.op === 'broll') && typeof o.at === 'number') return [o.at, o.at + Number(o.d ?? 3)];
  return undefined;
}

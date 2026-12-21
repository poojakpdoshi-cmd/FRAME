/**
 * FRAME Director (Phase 6.2): turns user intent + verified footage analysis (+ an optional reference
 * style profile) into an editorial strategy (`frame.strategy/1`). Deterministic and explainable:
 * every choice cites the genre policy, a measured signal or an explicit user instruction.
 *
 * Restraint is the default: effects are budgeted per minute, graphics only carry what is said or
 * shown, captions are burned only from trustworthy timing, and nothing that changes the look or the
 * background happens unless the user asked for it. Explicit user constraints always win.
 */
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { textIn } from '../../media/src/layout.ts';
import { storyDecision } from './creative.ts';
import type { Understanding, Opportunity, Segment, StructuredGoal } from './understanding.ts';
import { designSystem, presenterBox, sectionShotScale, SHOT_SCALE, type Design, type DesignOptions } from './treatments.ts';
import type { StyleProfile } from '../../media/src/style.ts';
import { citeGuide, guideSettings, type ResearchGuide } from './research.ts';

export const STRATEGY_SCHEMA = 'frame.strategy/1';
export const GENRES = ['informative', 'cinematic', 'sports', 'podcast', 'product', 'educational', 'generic'] as const;
/** Genre is descriptive context, not an admission gate for original productions. */
export type Genre = (typeof GENRES)[number] | (string & {});

export type CaptionConstraint = boolean | {
  burn?: boolean;
  style?: 'kinetic' | 'karaoke' | 'clean' | 'boxed' | 'none';
  pos?: 'lower' | 'upper' | 'middle';
  emphasis?: boolean;
  emphasisWords?: string[];
  color?: string;
  accent?: string;
  font?: string;
  size?: number;
  upper?: boolean;
};

export interface Constraints {
  /** Timeline spans whose approved decisions automatic refinement must preserve. */
  approvedRegions?: [number, number][];
  /** Target output length in seconds (the rough cut is shortened to fit; never padded). */
  target?: number;
  /** Minimum output length (s): when speech alone is shorter, motivated non-speech beats (moments) are kept. */
  min?: number;
  ratio?: '9:16' | '16:9' | '1:1' | '4:5';
  captions?: CaptionConstraint;
  zooms?: boolean;
  /** Camera on the footage: "motivated" (#102) plans moves from meaning; "fixed" keeps locked framing; "punch" (default) keeps the punch-in schedule. */
  camera?: 'motivated' | 'punch' | 'fixed';
  graphics?: boolean;
  transitions?: boolean;
  /** Intentional stripped-back/minimal style (suppresses hyperactive graphic, framing, and music advisories). */
  minimal?: boolean;
  /** Sound effects on graphic entrances (Phase 7; default by genre). */
  sfx?: boolean;
  music?: string | boolean;
  /** 'source' keeps the spoken order; 'any' (default for talk genres) lets a stronger hook open the edit. */
  order?: 'source' | 'any';
  /** Phase 11: the product being discussed (helps match genuine screenshots and recordings). */
  product?: string;
  /** Transcript glossary terms (product names, jargon) for Whisper prompt and post-ASR correction. */
  glossary?: string[];
  /** Explicit find-replace transcript caption corrections. */
  fixes?: [string, string][];
  /** Structured creative goal & audience metadata. */
  goal?: string | StructuredGoal;
  /** Brand colours and typography overrides. */
  brand?: DesignOptions['brand'];
  /** Style profile / design overrides. */
  design?: DesignOptions['designOverride'];
  /** Phase 9: a structure the user approved (e.g. from a profile); used when it is a valid candidate. */
  structure?: import('./creative.ts').StructureId;
  /** Source ranges that must stay / must go (seconds). */
  keep?: [number, number][];
  avoid?: [number, number][];
  /** Colour "looks" and background replacement are off unless explicitly allowed. */
  allowLook?: boolean;
  allowBackgroundChange?: boolean;
  maxEffectsPerMinute?: number;
}
export interface Intent { genre: Genre; goal?: string | StructuredGoal; constraints?: Constraints }

export interface Strategy {
  schema: typeof STRATEGY_SCHEMA;
  genre: Genre;
  goal?: string | StructuredGoal;
  target?: number;
  ratio: string;
  glossary?: string[];
  pacing: { removePausesOver: number; padding: number; cutsPerMinuteGoal?: number; /** Pauses inside kept speech are cut down to this (from the research guide). */ tightPause?: number };
  zooms: { allowed: boolean; perMinute: number; on: 'strong-moments' | 'event-candidates' | 'none' };
  jumpCuts: 'punch-alternate' | 'leave';
  graphics: { allowed: boolean; kinds: string[]; /** Graphics the edit may spend per minute (guide, else half the genre effect budget). */ perMinute?: number };
  captions: { burn: boolean; position: 'upper' | 'lower'; reason: string; style?: string; maxWords?: number; motion?: string; highlight?: string; emphasisFont?: string; emphasis?: boolean; emphasisWords?: string[]; color?: string; accent?: string; font?: string; size?: number; upper?: boolean };
  transitions: { allowed: boolean; kinds: string[] };
  /** Phase 7: SFX only where a visual event motivates them (graphic entrances), at most one per graphic. */
  sfx: { allowed: boolean; kind?: string; kinds?: string[]; perMinute?: number; on: 'graphic-entrances' | 'none' };
  /** Phase 12: one design system (style profile, accent, density budget) for every graphic of the production. */
  design?: Design;
  /** Phase 11+: segment-level understanding, separate measured evidence, and production context. */
  understanding?: { summary: Understanding['summary']; captions: Understanding['captions']; products: string[]; segments?: Segment[]; opportunities: Opportunity[]; evidence?: Understanding['evidence']; production?: Understanding['production']; uncertain?: Understanding['uncertain']; provenance?: Understanding['provenance'] };
  /** Phase 8: chosen story structure (candidates compared; close calls left open). */
  story?: { structure: string; ranges: [number, number][]; seconds: number; dropped?: number; ranking: { id: string; total: number; seconds: number }[]; roles: Record<string, number>; hook?: { text: string; score: number; evidence: string[] }; cleaned: { retakes: number; fillers: number; stutters: number } };
  /** Phase 7+: how multi-person frames or talking-head sections are reframed with eyeline & shot-scale variety. */
  framing: {
    mode: 'active-speaker' | 'primary-subject' | 'centre';
    reason: string;
    eyeline?: number;
    sectionPlan?: { section: string; at: [number, number]; shot: 'wide' | 'medium' | 'close'; scale: number }[];
    referenceComposition?: { subjectX: number; subjectY: number; subjectArea: number };
  };
  colour: { corrective: boolean; look?: { saturation?: number; reason: string } };
  audio: { compress: boolean; music?: string };
  assets: { allowed: boolean };
  effectBudgetPerMinute: number;
  decisions: { what: string; why: string; source: 'policy' | 'footage' | 'user' | 'reference' | 'research' }[];
  /** Choices left to the user or an external agent (never guessed). */
  open: string[];
}

const POLICY: Record<Genre, { pause: number; zoomPerMin: number; zoomOn: Strategy['zooms']['on']; graphics: string[]; captions: boolean; transitions: string[]; budget: number; jump: Strategy['jumpCuts']; assets: boolean; sfx?: string; cpm?: [number, number] }> = {
  generic: { pause: 3600, zoomPerMin: 0, zoomOn: 'none', graphics: [], captions: false, transitions: [], budget: 0, jump: 'leave', assets: false },
  informative: { pause: 0.6, zoomPerMin: 3, zoomOn: 'strong-moments', graphics: ['stat', 'icons', 'keyword'], captions: true, transitions: [], budget: 6, jump: 'punch-alternate', assets: true, sfx: 'pop', cpm: [6, 30] },
  educational: { pause: 0.8, zoomPerMin: 2, zoomOn: 'strong-moments', graphics: ['stat', 'icons', 'keyword'], captions: true, transitions: [], budget: 4, jump: 'punch-alternate', assets: true, sfx: 'pop', cpm: [3, 15] },
  podcast: { pause: 1.0, zoomPerMin: 2, zoomOn: 'strong-moments', graphics: [], captions: true, transitions: [], budget: 3, jump: 'punch-alternate', assets: false, cpm: [2, 12] },
  product: { pause: 0.6, zoomPerMin: 2, zoomOn: 'strong-moments', graphics: ['callout'], captions: true, transitions: [], budget: 4, jump: 'punch-alternate', assets: true, sfx: 'click', cpm: [6, 24] },
  cinematic: { pause: 1.5, zoomPerMin: 0, zoomOn: 'none', graphics: [], captions: false, transitions: ['fade'], budget: 1, jump: 'leave', assets: false, cpm: [2, 20] },
  sports: { pause: 2.0, zoomPerMin: 4, zoomOn: 'event-candidates', graphics: [], captions: false, transitions: [], budget: 6, jump: 'leave', assets: false, cpm: [8, 40] },
};

/**
 * Band (upper ≈ 0.12–0.32, lower ≈ 0.68–0.88 of the frame height) with fewer collisions; lower on a tie. Heads
 * collide once each; text already burned into the source (a title, someone else's captions) outweighs them, because
 * type on type is unreadable while a caption under a chin is merely tight.
 */
export function captionBand(a: FootageAnalysis): 'upper' | 'lower' {
  const heads: number[] = [];
  for (const tr of a.observed.tracks ?? []) if (tr.label === 'person') for (const b of tr.boxes) heads.push(b[2] + b[4] * 0.12);
  for (const f of a.observed.faces ?? []) for (const b of f.boxes) heads.push(b.y);
  const pres = a.inferred.presenter ?? presenterBox(a);
  if (!heads.length && pres) heads.push(pres.y - pres.h * 0.3);
  const text = (y0: number, y1: number) => textIn(a.inferred.layout, y0, y1).length * 100;
  const upper = heads.filter((y) => y >= 0.08 && y <= 0.36).length + text(0.1, 0.34), lower = heads.filter((y) => y >= 0.64 && y <= 0.92).length + text(0.64, 0.9);
  return upper < lower ? 'upper' : 'lower';
}

export function direct(intent: Intent, a: FootageAnalysis, words: { w: string; s: number; e: number }[], opts: { transcriptApprox?: boolean; transcriptUnverified?: string; reference?: StyleProfile; assetTerms?: string[]; music?: { id: string; tags: string[]; audio?: { bpm?: number; mood?: string; energy?: string } }[]; understanding?: Understanding; /** The research guide written before this edit (video_research). */ guide?: ResearchGuide } = {}): Strategy {
  const g = intent.genre, P = POLICY[g] ?? POLICY.generic!, c = intent.constraints ?? {};
  const decisions: Strategy['decisions'] = [];
  const open: string[] = [];
  const say = (what: string, why: string, source: Strategy['decisions'][number]['source']) => decisions.push({ what, why, source });
  const user = <T>(v: T | undefined, d: T, what: string): T => { if (v !== undefined) { say(`${what}: ${String(v)}`, 'explicit user instruction', 'user'); return v; } return d; };

  // Captions: only from trustworthy timing, and in the band that covers the fewest heads (faces, pose
  // heads, tops of person boxes) — bodies may sit under captions, faces may not.
  const capObj = typeof c.captions === 'object' && c.captions !== null ? c.captions : undefined;
  const capBool = typeof c.captions === 'boolean' ? c.captions : capObj?.burn ?? (capObj?.style === 'none' ? false : undefined);
  let position: 'upper' | 'lower' = capObj?.pos && capObj.pos !== 'middle' ? capObj.pos : captionBand(a);
  const u = opts.understanding;
  // Phase 11: captions follow the content (speech present, not already captioned) — genre only when no evidence.
  let burn = capBool ?? (u ? u.captions.needed : P.captions);
  let capReason = capBool !== undefined || capObj ? 'explicit user instruction' : u ? u.captions.reason : `${g} policy`;
  if (!words.length) { burn = false; capReason = 'no transcript'; }
  else if (opts.transcriptUnverified && capBool === undefined) { burn = false; capReason = `transcript from ${opts.transcriptUnverified}, whose measured accuracy is too low to burn unreviewed captions`; open.push(`captions: review the ${opts.transcriptUnverified} transcript (or import subtitles), then set captions:true`); }
  else if (opts.transcriptApprox && capBool === undefined) { burn = false; capReason = 'transcript timing is approximate (segment-level): captions would drift — import subtitles or confirm captions explicitly'; open.push('captions: transcript timing is approximate; confirm or provide subtitles'); }

  const zoomsAllowed = c.camera === 'fixed'
    ? false
    : c.zooms !== undefined
      ? user(c.zooms, P.zoomPerMin > 0, 'zooms')
      : c.minimal === true
        ? false
        : user(c.zooms, P.zoomPerMin > 0, 'zooms');
  if (c.camera === 'fixed') say('camera fixed: locked static framing', 'explicit user/director restraint', 'user');
  else if (c.zooms === undefined && c.minimal === true) say('zooms off: minimal restraint keeps static camera framing', 'minimal constraint', 'user');
  const graphicsAllowed = user(c.graphics, P.graphics.length > 0, 'graphics');
  const transitionsAllowed = user(c.transitions, P.transitions.length > 0, 'transitions');
  const budget = user(c.maxEffectsPerMinute, P.budget, 'effect budget per minute');
  say(`effect budget ${budget}/min, zooms ≤ ${zoomsAllowed ? P.zoomPerMin : 0}/min`, `${g} policy: restraint over effect count`, 'policy');

  let pause = P.pause;
  let cpmGoal: number | undefined;
  let look: Strategy['colour']['look'];
  if (opts.reference) {
    const r = opts.reference;
    const [lo, hi] = P.cpm ?? [2, 30];
    cpmGoal = Math.max(lo, Math.min(hi, r.pacing.cutsPerMinute));
    say(`pacing goal ${cpmGoal} cuts/min`, `reference measures ${r.pacing.cutsPerMinute}; clamped to the ${g} range ${lo}–${hi} rather than copied`, 'reference');
    if (r.pacing.medianShotSec < 2.5) { pause = Math.max(0.4, pause - 0.2); say(`remove pauses over ${pause} s`, `reference median shot ${r.pacing.medianShotSec} s is brisk`, 'reference'); }
    if (r.typography && burn && !capObj && capBool === undefined && r.typography.position !== 'middle' && !(r.typography.position === 'lower' && position === 'upper')) {
      position = r.typography.position;
      say(`captions ${r.typography.position}`, `reference text sits ${r.typography.position}; subject placement allows it`, 'reference');
    }
    if (r.colour) {
      if (c.allowLook) look = { saturation: Math.max(-0.2, Math.min(0.2, Math.round((r.colour.saturation - 0.35) * 100) / 100)), reason: `reference saturation ${r.colour.saturation} (look allowed by user; bounded to ±0.2)` };
      else open.push(`colour look: reference saturation ${r.colour.saturation}, warmth ${r.colour.warmth} — not applied (looks need allowLook)`);
    }
    if (r.motion.cameraMovingShare >= 0.35) {
      say(`camera motion energy (${Math.round(r.motion.cameraMovingShare * 100)}% moving)`, `reference uses active camera movement (pan ${r.motion.cameraPanSpeed} w/s)`, 'reference');
    }
  }
  say(`captions ${burn ? `burned, ${position}` : 'off'}`, capReason, c.captions !== undefined ? 'user' : 'policy');
  pause = user(undefined, pause, 'pause threshold');
  // Framing (Phase 7 + Phase 17): active speaker / primary subject + eyeline anchor + section shot ladder.
  const sp = a.inferred.speakers;
  const turns = sp?.segments.length ?? 0, voices = new Set(sp?.segments.map((x) => x.track)).size;
  const faceList = (a.observed.faces ?? []).flatMap((f) => f.boxes).filter((b) => (b.conf ?? 0.5) >= 0.4);
  const eyeline = faceList.length ? Math.round((faceList.reduce((s, b) => s + (b.y + b.h * 0.35), 0) / faceList.length) * 1000) / 1000 : a.inferred.presenter?.eyeLine;
  const sectionPlan = zoomsAllowed && u?.segments?.length
    ? u.segments.filter((seg) => seg.t1 - seg.t0 >= 1.8).slice(0, 8).map((seg, idx) => {
        const shot = sectionShotScale(seg.purpose.label, idx, opts.reference?.shotDistribution, a.asset.w);
        return { section: seg.id, at: [seg.t0, seg.t1] as [number, number], shot, scale: SHOT_SCALE[shot] };
      })
    : undefined;
  const framing: Strategy['framing'] = sp && voices >= 2
    ? { mode: 'active-speaker', reason: `${turns} speaking turns by ${voices} faces (mouth movement during speech)`, ...(eyeline !== undefined && { eyeline }), ...(sectionPlan?.length && { sectionPlan }), ...(opts.reference?.composition && { referenceComposition: opts.reference.composition }) }
    : a.inferred.subjects?.primary
      ? { mode: 'primary-subject', reason: `primary subject ${a.inferred.subjects.primary}`, ...(eyeline !== undefined && { eyeline }), ...(sectionPlan?.length && { sectionPlan }), ...(opts.reference?.composition && { referenceComposition: opts.reference.composition }) }
      : { mode: 'centre', reason: 'no tracked subject', ...(eyeline !== undefined && { eyeline }), ...(sectionPlan?.length && { sectionPlan }), ...(opts.reference?.composition && { referenceComposition: opts.reference.composition }) };
  say(`framing: ${framing.mode}`, framing.reason, 'footage');
  for (const r of sp?.recommendations ?? []) open.push(`split screen ${r.at[0]}–${r.at[1]} s: ${r.reason} (not applied automatically)`);
  // SFX are opt-in. A stock pop on every graphic entrance is a template, not sound design: when asked for, a sound
  // goes only on graphic entrances, and only when there are graphics to motivate it.
  const sfxAllowed = c.sfx === true && graphicsAllowed;
  if (c.sfx !== undefined) say(`sound effects: ${c.sfx}`, 'explicit user instruction', 'user');
  if (sfxAllowed) say(`sound effect "${P.sfx ?? 'pop'}" on graphic entrances only`, 'a sound is motivated by a visual event; none on cuts or speech', 'user');
  else if (c.sfx === undefined) say('no sound effects', 'opt-in: a stock sound per graphic is decoration unless the edit calls for it', 'policy');
  // Story structure (Phase 8): bounded candidates compared on the request, information, continuity, hook,
  // assets and cost; a near tie is reported, not hidden.
  // Semantic decisions for the opening alternatives come from segment purposes (heuristic, or a director's
  // frame.understanding/1 document): a demonstration, a proof/result, a hook.
  const marks = (u?.segments ?? []).flatMap((sg) => { const k = sg.purpose.label === 'demonstrate' ? 'demo' as const : sg.purpose.label === 'proof' ? 'result' as const : sg.purpose.label === 'hook' ? 'hook' as const : undefined; return k && sg.purpose.confidence >= 0.5 ? [{ kind: k, at: [sg.t0, sg.t1] as [number, number], why: sg.purpose.evidence.join(', ') }] : []; });
  const segById = new Map((u?.segments ?? []).map((sg) => [sg.id, sg]));
  const dependencies = [
    ...(u?.segments ?? []).flatMap((sg) => (sg.meaning?.dependsOn ?? []).flatMap((id) => { const on = segById.get(id); return on && (!sg.source || !on.source || sg.source === on.source) ? [{ at: [sg.t0, sg.t1] as [number, number], on: [on.t0, on.t1] as [number, number] }] : []; })),
    ...(u?.production?.relations ?? []).filter((rel) => rel.kind === 'dependsOn' || rel.kind === 'evidences' || rel.kind === 'resolves').flatMap((rel) => {
      const fromSeg = segById.get(rel.from), toSeg = segById.get(rel.to);
      return fromSeg && toSeg && (!fromSeg.source || !toSeg.source || fromSeg.source === toSeg.source)
        ? [{ at: [fromSeg.t0, fromSeg.t1] as [number, number], on: [toSeg.t0, toSeg.t1] as [number, number] }]
        : [];
    }),
  ];
  const sd = storyDecision({ words, dur: a.asset.dur ?? 0, genre: g, constraints: c, moments: a.inferred.moments, assetTerms: opts.assetTerms, pause, pad: 0.15, ...(marks.length && { marks }), ...(dependencies.length && { dependencies }) });
  if (sd) {
    say(`structure: ${sd.chosen.id} (${sd.chosen.seconds} s)`, `${sd.ranking.map((r) => `${r.id} ${r.total}`).join(' > ')}; ${sd.chosen.notes.join('; ')}`, c.order === 'source' ? 'user' : 'footage');
    if (sd.understanding.retakes || sd.understanding.fillers || sd.understanding.stutters) say(`clean speech: ${sd.understanding.retakes} retake(s), ${sd.understanding.fillers} filler(s), ${sd.understanding.stutters} stutter(s) removed`, 'a restarted line keeps only its final take', 'footage');
    open.push(...sd.unresolved);
  }
  for (const x of (u?.uncertain ?? []).slice(0, 5)) open.push(`semantics: ${x.segment} ${x.field} "${x.proposed.slice(0, 60)}" at confidence ${x.confidence} was not acted on (below the abstention threshold); confirm or revise it with section:"semantics"`);
  // Music (Phase 8 + Phase 17): match mood & tempo metadata against genre/tone when auto-selecting.
  const rawTracks = opts.music ?? [];
  const targetMoods = g === 'cinematic' ? ['dramatic', 'calm'] : g === 'product' ? ['tech', 'upbeat'] : g === 'sports' ? ['upbeat', 'dramatic'] : ['calm', 'tech', 'neutral'];
  const tracks = [...rawTracks].sort((x, y) => {
    const sx = (x.audio?.mood && targetMoods.includes(x.audio.mood) ? 2 : 0) + (x.tags.some((t) => targetMoods.includes(t)) ? 1 : 0);
    const sy = (y.audio?.mood && targetMoods.includes(y.audio.mood) ? 2 : 0) + (y.tags.some((t) => targetMoods.includes(t)) ? 1 : 0);
    return sy - sx;
  });
  let autoMusic: string | undefined;
  if (c.music === false) say('no music', 'music explicitly declined by user', 'user');
  else if (c.music === 'auto') { autoMusic = tracks[0]?.id; if (autoMusic) say(`music: ${autoMusic}`, `music:auto matched track${tracks[0]?.audio?.mood ? ` (${tracks[0].audio.mood}${tracks[0].audio.bpm ? `, ${tracks[0].audio.bpm} BPM` : ''})` : ''}`, 'user'); else open.push('music: auto requested but the library has no track with a verified licence'); }
  else if (!c.music && tracks.length && g !== 'cinematic' && !c.minimal) open.push(`music: ${tracks.length} authorized track(s) available (${tracks.slice(0, 3).map((t) => t.id).join(', ')}); not applied without a choice`);
  // Phase 11: what each segment needs; missing genuine assets become questions, never substitutes.
  if (u) {
    say(`content: ${u.summary.segments} segments (${Object.entries(u.summary.purposes).map(([k, v]) => `${k} ${v}`).join(', ')})${u.products.length ? `; product ${u.products.join(', ')}` : ''}`, 'segment-level purposes from speech and what is visible (heuristic, evidence in section "opportunities")', 'footage');
    const found = u.opportunities.filter((o) => o.need?.found), missing = u.opportunities.filter((o) => o.need && !o.need.found && o.priority !== 'optional');
    if (found.length) say(`supporting visuals: ${found.length} genuine asset(s) placed where the interface is described`, found.map((o) => `${o.need!.found!.asset} at ${o.at[0]} s`).join('; '), 'footage');
    for (const o of missing.slice(0, 3)) open.push(`asset needed ${o.at[0]}–${o.at[1]} s (${o.priority}): ${o.need!.describe} — capture it, then fulfill (section "requirements" has the exact call; an authorized browser capture runs automatically)`);
    const keep = u.opportunities.filter((o) => o.kind === 'preserve').length;
    if (keep) say(`preserve ${keep} segment(s) uncovered`, 'the footage already shows the information, or a speech-free visual moment carries itself', 'footage');
  }
  const goalVal = c.goal ?? intent.goal;
  const tone = typeof goalVal === 'object' ? goalVal.tone : undefined;
  const refAccent = !c.brand?.colors?.length ? opts.reference?.palette?.accent : undefined;
  const brandMerged = c.brand || refAccent ? { ...c.brand, ...(!c.brand?.colors?.length && refAccent ? { colors: [refAccent] } : {}) } : undefined;
  const design = designSystem(a, u?.opportunities ?? [], {
    genre: g,
    ...(tone && { tone }),
    ...(brandMerged && { brand: brandMerged }),
    ...(c.design && { designOverride: c.design }),
  });
  say(`design: ${design.profile}${design.accent ? `, accent ${design.accent}` : ''}`, design.reason, 'footage');
  if (c.min) say(`minimum length ${c.min} s`, 'explicit user instruction: if speech is shorter, motivated beats (moments with motion or audio evidence) are kept, never silence', 'user');
  if (!c.allowBackgroundChange) say('no background change', 'never without an explicit instruction', 'policy');
  if (P.graphics.length && graphicsAllowed) open.push('graphic wording beyond spoken figures/lists (titles, names) needs the user');
  if (c.music !== false && !c.music && !tracks.length && g !== 'cinematic' && !c.minimal) open.push('music: none chosen (selection is a creative decision)');
  // The research guide: what viral videos of this type do, with sources. It sets what neither the user nor the footage
  // decided; every choice it makes is logged with its citation.
  const G = opts.guide ? guideSettings(opts.guide) : undefined;
  const gcite = (area: Parameters<typeof citeGuide>[1]) => (opts.guide ? citeGuide(opts.guide, area) : '') || `research guide (${opts.guide?.mode})`;
  let tightPause: number | undefined;
  const gc = G?.captions;
  const capFromGuide: Partial<Strategy['captions']> = {};
  let guideTransitions: string[] | undefined;
  let guideSfx: string[] | undefined;
  if (G) {
    if (G.pacing?.maxPause !== undefined) { tightPause = G.pacing.maxPause; say(`pauses inside speech cut to ${tightPause} s`, gcite('pacing'), 'research'); }
    if (!cpmGoal && G.pacing?.cutsPerMinute) { cpmGoal = Math.round((G.pacing.cutsPerMinute[0] + G.pacing.cutsPerMinute[1]) / 2); say(`pacing goal ${cpmGoal} cuts/min`, gcite('pacing'), 'research'); }
    if (gc && burn && !capObj) {
      if (gc.style && gc.style !== 'none') capFromGuide.style = gc.style;
      if (gc.maxWords) capFromGuide.maxWords = gc.maxWords;
      if (gc.motion) capFromGuide.motion = gc.motion;
      if (gc.highlight) capFromGuide.highlight = gc.highlight;
      if (gc.font) capFromGuide.font = gc.font;
      if (gc.emphasisFont) capFromGuide.emphasisFont = gc.emphasisFont;
      if (gc.upper !== undefined) capFromGuide.upper = gc.upper;
      say(`captions ${[gc.style, gc.maxWords && `${gc.maxWords} words`, gc.motion, gc.highlight && `${gc.highlight} highlight`, gc.font].filter(Boolean).join(', ')}`, gcite(gc.font || gc.emphasisFont ? 'typography' : 'captions') || gcite('captions'), 'research');
    }
    const tn = (G.transitions?.names ?? []).filter((n) => n !== 'cut');
    if (transitionsAllowed && tn.length) { guideTransitions = tn; say(`transitions: ${tn.join(', ')}`, gcite('transitions'), 'research'); }
    if (sfxAllowed && G.sfx?.kinds?.length) { guideSfx = G.sfx.kinds; say(`sound effects: ${guideSfx.join(', ')}`, gcite('sfx'), 'research'); }
  }
  let gfxPerMin: number | undefined;
  if (graphicsAllowed) {
    if (G?.motion?.perMinute !== undefined) { gfxPerMin = Math.max(1, Math.round(G.motion.perMinute)); say(`graphics ≤ ${gfxPerMin}/min`, gcite('motion'), 'research'); }
    else { gfxPerMin = Math.max(1, Math.round(budget / 2)); say(`graphics ≤ ${gfxPerMin}/min`, `half the ${g} effect budget (${budget}/min), at least one`, 'policy'); }
  }
  return {
    schema: STRATEGY_SCHEMA, genre: g, ...(goalVal && { goal: goalVal }), ...(c.target && { target: c.target }), ratio: c.ratio ?? '9:16',
    ...(c.glossary?.length && { glossary: c.glossary }),
    pacing: { removePausesOver: pause, padding: 0.15, ...(cpmGoal && { cutsPerMinuteGoal: cpmGoal }), ...(tightPause !== undefined && { tightPause }) },
    zooms: { allowed: zoomsAllowed, perMinute: zoomsAllowed ? P.zoomPerMin : 0, on: zoomsAllowed ? P.zoomOn : 'none' },
    jumpCuts: zoomsAllowed ? P.jump : 'leave',
    graphics: { allowed: graphicsAllowed, kinds: graphicsAllowed ? P.graphics : [], ...(gfxPerMin !== undefined && { perMinute: gfxPerMin }) },
    captions: {
      burn,
      position,
      reason: capReason,
      ...(capObj?.style && { style: capObj.style }),
      ...(capObj?.emphasis !== undefined && { emphasis: capObj.emphasis }),
      ...(capObj?.emphasisWords && { emphasisWords: capObj.emphasisWords }),
      ...(capObj?.color && { color: capObj.color }),
      ...(capObj?.accent && { accent: capObj.accent }),
      ...(capObj?.font && { font: capObj.font }),
      ...(capObj?.size !== undefined && { size: capObj.size }),
      ...(capObj?.upper !== undefined && { upper: capObj.upper }),
      ...capFromGuide,
    },
    transitions: { allowed: transitionsAllowed, kinds: transitionsAllowed ? (guideTransitions ?? (P.transitions.length ? P.transitions : ['fade'])) : [] },
    sfx: sfxAllowed ? { allowed: true, kind: guideSfx?.[0] ?? P.sfx ?? 'pop', ...(guideSfx && { kinds: guideSfx }), ...(G?.sfx?.perMinute !== undefined && { perMinute: G.sfx.perMinute }), on: 'graphic-entrances' } : { allowed: false, on: 'none' },
    framing,
    design,
    ...(u && { understanding: { summary: u.summary, captions: u.captions, products: u.products, segments: u.segments, opportunities: u.opportunities.slice(0, 60), ...(u.evidence && { evidence: u.evidence }), ...(u.production && { production: u.production }), ...(u.uncertain?.length && { uncertain: u.uncertain }), ...(u.provenance && { provenance: u.provenance }) } }),
    colour: { corrective: true, ...(look && { look }) },
    audio: { compress: !!words.length && a.asset.audio, ...((autoMusic ?? (typeof c.music === 'string' && c.music !== 'auto' ? c.music : undefined)) && { music: autoMusic ?? (c.music as string) }) },
    ...(sd && { story: { structure: sd.chosen.id, ranges: sd.chosen.ranges, seconds: sd.chosen.seconds, dropped: sd.chosen.dropped, ranking: sd.ranking, roles: sd.roles, ...(sd.understanding.hook && { hook: sd.understanding.hook }), cleaned: { retakes: sd.understanding.retakes, fillers: sd.understanding.fillers, stutters: sd.understanding.stutters } } }),
    assets: { allowed: P.assets && graphicsAllowed !== false },
    effectBudgetPerMinute: budget, decisions, open,
  };
}

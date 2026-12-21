/**
 * FRAME production orchestrator (Phase 6.1/6.3/6.5): a persistent, resumable pipeline
 *
 *   ingest → intelligence → brief → strategy → roughcut → assets → motion → fine → finish
 *          → preview → inspect → correct → final
 *
 * State lives in `.tmep/productions/<id>.json` (`frame.production/1`). Each stage records the hash of
 * its inputs; a resumed or revised production re-runs only stages whose inputs changed and everything
 * after them. Editing stages commit their own project revision (undo per stage); re-running one first
 * checks out the revision of the stage before it, so history is never rewritten. Explicit user
 * constraints are never overridden by corrections; what cannot be decided deterministically is
 * reported, not guessed.
 */
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { FrameError, exists, hashOf, readJsonOr, writeJson, layout, timelineWords, resolveAnchor, duration, r2 } from '../../core/src/index.ts';
import { boundaryRecords, decideTransitions, soundCues, type Boundary, type TransitionDecision } from '../../story/src/temporal.ts';
import { buildLongform, longformView, srcTimeOnTimeline } from './longform.ts';
import { compileDirection, opSpan, script, sentenceSegments, validateDirection, type BeatResult, type Direction } from './direction.ts';
import { understandSources, combinedUnderstanding, creativeSourcePlan } from './creative-sources.ts';
import type { LongformPlan } from '../../story/src/longform.ts';
import { REORDERED } from '../../story/src/creative.ts';
import { authFrom, assertRequirement, capability, captureFor, requirementsFrom, verifyAcquired, verifyDeclaredOcr, type Acquisition, type Requirement } from './acquire.ts';
import { describeAsset } from '../../media/src/library.ts';
import { ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { run as runCmd } from '../../media/src/exec.ts';
import { beatGrid, pcm, SYNC_RATE } from '../../media/src/sync.ts';
import { analyzeAudioEvidence, compareAudioSources, extractSourceRoomTone, type AudioEvidence, type MultiSourceAudioReport } from '../../media/src/audio-intel.ts';
import { diarizeAvailability } from '../../media/src/diarize.ts';
import { matteAvailability } from '../../media/src/matte.ts';
import { analyzeMatchCut, type MatchCutAnalysis } from '../../media/src/matchcut.ts';
import { parseAllowedRoots } from '../../core/src/security.ts';
import { parseOpString } from '../../core/src/ops.ts';
import * as api from './api.ts';
import { readGuide } from './research.ts';
import type { ReviewEvidence, ReviewerKind, InspectedFrameEvidence } from '../../render/src/creative-qa.ts';
import { SUBJECTIVE_REVIEW_CODES } from '../../render/src/creative-qa.ts';
import {
  loadPreferenceStore,
  recordPreferenceDecisions,
  extractPreferenceSignals,
  applyActivePreferencesToConstraints,
  type ActivePreferences,
  type PreferenceDomain,
  type PreferenceObservation,
} from './preferences.ts';
import { route, routeSummary, type Route } from './router.ts';
import { editingBrief, BRIEF_TASKS } from '../../story/src/brief.ts';
import { buildPlan, compilePlan, mapToTimeline, type EditPlan, type PlanItem } from '../../story/src/plan.ts';
import { direct, GENRES, captionBand, type Constraints, type Genre, type Strategy, type CaptionConstraint } from '../../story/src/director.ts';
import { presenterBox, type Design } from '../../story/src/treatments.ts';
import { STYLE_PROFILES } from '../../story/src/presets.ts';
import { understand, mergeUnderstanding, validateUnderstanding, discoverOpportunities, semanticRequest, type ExternalUnderstanding, type Opportunity, type Segment, type StructuredGoal } from '../../story/src/understanding.ts';
import { colourStats, extractReferencePalette, styleFromAnalysis, type StyleProfile } from '../../media/src/style.ts';
import { computeShotMatch } from '../../render/src/color.ts';
import { grayFrame } from '../../render/src/design-qa.ts';
import { reviewFrames } from '../../render/src/render.ts';
import { captureUrl } from '../../media/src/capture.ts';
import { planCamera, cameraOps, maxCameraScale, frameFocus } from '../../story/src/camera.ts';
import { visualStory, directionFromBriefs, type VisualBrief } from '../../story/src/visual-research.ts';
import { demoBeat, demoCaptureOptions, demoFailures, stepTimes, validateDemoBrief } from './demo.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { scoreSentence, sentences, keywords, extractEmphasisWords, computeWordProsody } from '../../speech/src/analyze.ts';

export const PRODUCTION_SCHEMA = 'frame.production/1';
export const STAGES = ['ingest', 'intelligence', 'brief', 'strategy', 'roughcut', 'assets', 'motion', 'fine', 'finish', 'preview', 'inspect', 'correct', 'final'] as const;
export type Stage = (typeof STAGES)[number];
const EDIT_STAGES: Stage[] = ['roughcut', 'assets', 'motion', 'fine', 'finish', 'correct'];
const MAX_CORRECTION_CYCLES = 2;
const MAX_CREATIVE = 3;
/**
 * Advisory fixes that only add camera motion or decoration (a punch-in on a long hold, alternating zoom on jump cuts,
 * a crop into empty headroom). Their finding disappears as soon as anything moves, so "the finding is gone" cannot
 * verify them: that loop rewarded decoration for its own sake. They are proposed for review with their ops, never applied.
 */
const DECORATIVE_FIX_CODES = new Set(['static-stretch', 'repetitive-framing', 'unused-frame-space']);
const proposalOnly = (f: { code: string; detail?: Record<string, unknown> }) => DECORATIVE_FIX_CODES.has(f.code) || SUBJECTIVE_REVIEW_CODES.has(f.code) || f.detail?.reviewRequired === true;

export interface StageOverride { skip?: boolean; ops?: Record<string, unknown>[]; append?: Record<string, unknown>[]; drop?: string[] }
export interface HouseStyle {
  profile?: string;
  accent?: string;
  accent2?: string;
  panel?: string;
  headFont?: string;
  bodyFont?: string;
  design?: Design;
  captions?: Exclude<CaptionConstraint, boolean>;
  music?: string;
  sfx?: boolean;
}
export interface ProductionInput {
  action?: 'start' | 'resume' | 'status' | 'revise' | 'report' | 'approve' | 'variants' | 'fulfill' | 'capture' | 'critique' | 'demo' | 'preferences';
  /** action:"demo": a frame.demo/1 brief (semantic steps on an authorized page, each tied to a spoken phrase). */
  demo?: unknown;
  /** Profile names to compare for action:"variants" (e.g. ["editorial","bold","minimal"]), with optional preview render. */
  profiles?: string[]; render?: boolean;
  /** Phase 13 fulfill / ad-hoc capture: requirement id, file path, or authorized URL (plus selector/title/tags/hosts). */
  requirement?: string; path?: string; url?: string; hosts?: string[]; selector?: string; title?: string; tags?: string[];
  /** Multimodal / agent critique findings submitted via action:"critique". */
  findings?: unknown[];
  id?: string;
  /** Source asset (imported video with speech or footage). */
  asset?: string;
  /** Phase 15: several sources (any order): recordings, angles, audio, images. The first is the policy reference. */
  assets?: string[];
  /** Creative direction (frame.direction/1 or frame.direction/2) from an AI Creative Director or editor; null removes it. */
  direction?: unknown;
  /** Semantic understanding (frame.understanding/1) from an agent or editor; null removes it. */
  understanding?: unknown;
  genre?: Genre;
  goal?: string | StructuredGoal;
  constraints?: Constraints;
  /** A reference video asset whose measurable style informs (not dictates) the strategy. */
  reference?: string;
  overrides?: Partial<Record<Stage, StageOverride>>;
  /** Run through this stage (default: inspect + correct; `final` renders the full-quality output). */
  until?: Stage;
  semantic?: boolean;
  /** Phase 9: resource budget — peak memory (MB) allowed for concurrent render units. */
  memoryMB?: number;
  /** Phase 9: return one section of a production (status/report): ask | decisions | quality | routes | timeline | stage:<name>. */
  section?: string;
  /** Phase 9: reuse an approved profile (style, constraints, structure when the transcript is unchanged). */
  profile?: string;
  /** Phase 9 action 'approve': profile name to save this production's decisions under. */
  name?: string;
  /** Phase 20 preferences profile name (default: "default"; pass "none" on start to disable auto-applying active defaults). */
  preferences?: string;
  /** action:"preferences" op: get | approve | confirm | reject | update | revert | reset | quarantine | restore-quarantine. */
  op?: 'get' | 'approve' | 'confirm' | 'reject' | 'update' | 'revert' | 'reset' | 'quarantine' | 'restore-quarantine';
  patch?: ActivePreferences;
  domain?: string; key?: string; value?: unknown; reason?: string;
  entries?: PreferenceObservation[];
  promote?: boolean; humanConfirmed?: boolean; allReady?: boolean; batchId?: string; rev?: number; steps?: number;
  reviewerKind?: ReviewerKind;
  inspectedFrames?: (string | { path: string; time?: number; observation?: string })[];
  reviewSummary?: string;
  verdict?: ReviewEvidence['verdict'];
}
interface StageState { status: 'pending' | 'running' | 'done' | 'skipped' | 'failed' | 'cancelled'; hash?: string; rev?: number; ms?: number; error?: string; out?: Record<string, unknown> }
export interface Production {
  schema: typeof PRODUCTION_SCHEMA; id: string; created: string; updated: string;
  asset: string; genre: Genre; goal?: string | StructuredGoal; constraints: Constraints; reference?: string; overrides: Partial<Record<Stage, StageOverride>>;
  stages: Record<Stage, StageState>;
  strategy?: Strategy; style?: StyleProfile; plan?: EditPlan;
  history: { at: string; event: string }[];
  report?: Record<string, unknown>;
  /** Phase 9: how each decision was made (cache → deterministic → local → external). */
  routes?: Route[];
  /** Phase 9: an approved profile this production reused. */
  profile?: { name: string; reused: string[]; stale: string[] };
  /** Phase 20: confirmed active preferences applied on start. */
  preferencesApplied?: { profile: string; applied: string[] };
  /** Approved reusable house style palette/typography/captions/audio preferences. */
  house?: HouseStyle;
  /** Phase 13: visual requirements and their acquisition state. */
  acquisition?: Acquisition;
  /** Phase 15: multi-source production — the sources and the long-form plan (index, takes, chapters, order). */
  /** Creative direction and external understanding persisted in the production. */
  direction?: Direction; directionResults?: BeatResult[];
  externalUnderstanding?: ExternalUnderstanding;
  /** Motivated camera plan (#102). */
  camera?: import('../../story/src/camera.ts').CameraPlan;
  /** Per-segment visual storytelling briefs (#58). */
  visualBriefs?: VisualBrief[];
  externalCritique?: Finding[];
  externalCritiqueRev?: number;
  reviewEvidence?: ReviewEvidence & { verifiedFramesCount?: number };
  headDrift?: { at: string; stage: Stage; manualRev: number; baseRev: number; note: string };
  assets?: string[]; longform?: LongformPlan; longformOps?: { keep: Record<string, unknown>[] };
  sourceUnderstanding?: Record<string, ReturnType<typeof understand>>;
  /** Phase 19 (#150): audio evidence per source, cross-source continuity report, and room-tone provenance. */
  audioEvidence?: {
    sources: Record<string, Omit<AudioEvidence, 'noiseFloor'> & { noiseFloor: Omit<AudioEvidence['noiseFloor'], 'psd'> }>;
    multiSource?: MultiSourceAudioReport;
    roomTone?: { mode: 'source' | 'synthetic' | 'off'; file?: string; floorDb?: number; periodicityScore?: number; confidence?: number; abstainReason?: string };
  };
  /** Phase 14: boundary evidence, transition decisions and sound-cue decisions of the current edit. */
  temporal?: { boundaries: Boundary[]; transitions: TransitionDecision[]; cues: { at: number; kind: string; vol: number; for: string; why: string }[]; cueSkips: { for: string; why: string }[] };
}

/** Productions running in this process (the file lock covers other processes). */
const RUNNING = new Set<string>();
const file = (root: string, id: string) => path.join(root, '.tmep', 'productions', `${id}.json`);
const now = () => new Date().toISOString();

/** The part of the strategy an editing stage depends on (so a caption change does not redo the rough cut). */
function strategySection(st: Stage, s?: Strategy): unknown {
  if (!s) return null;
  switch (st) {
    // The plan is built here from the understanding's opportunities and the story decision: a revised understanding
    // (e.g. a model's restraint or dependencies) must rebuild it, and everything downstream.
    case 'roughcut': return [s.pacing, s.ratio, s.target, s.story ? [s.story.structure, s.story.ranges] : null,
      s.understanding ? hashOf([s.understanding.opportunities.map((o) => [o.kind, o.at, o.priority, o.need?.query ?? null, o.need?.found?.asset ?? null]), (s.understanding.segments ?? []).map((g) => [g.id, g.purpose.label, g.meaning ?? null])]) : null];
    case 'assets': return s.assets;
    case 'motion': return [s.graphics, s.ratio, s.sfx, s.framing, 'cues-v1'];
    case 'fine': return [s.zooms, s.jumpCuts, s.captions, s.effectBudgetPerMinute, s.graphics.allowed, s.transitions, 'temporal-v1'];
    case 'finish': return [s.colour, s.audio];
    default: return null;
  }
}

function stageHash(pr: Production, st: Stage, upstream: string, lib = '', trSig = ''): string {
  const c = pr.constraints, o = pr.overrides[st];
  // A director's beats are inputs of the stages that place visuals, cues and transitions (and nothing earlier).
  const dir = pr.direction ? hashOf(pr.direction) : null;
  const extU = pr.externalUnderstanding ? hashOf(pr.externalUnderstanding) : null;
  const rel: Partial<Record<Stage, unknown>> = {
    ingest: [pr.asset, pr.assets, trSig], intelligence: [pr.asset, pr.assets, trSig], brief: [pr.genre], strategy: [pr.genre, pr.goal, c, pr.reference, lib, extU, typeof pr.direction?.structure === 'string' ? pr.direction.structure : null, pr.direction?.artDirection ? hashOf(pr.direction.artDirection) : null, 'creative-sources-v1'],
    // Phase 13: the library is an input of the understanding (strategy), the plan (roughcut) and the asset stage, so
    // an acquired asset recomputes exactly these and what depends on them — never ingest or analysis.
    // Phase 15: a multi-source rough cut depends on the long-form plan's operations (a chapter revision changes them).
    roughcut: [c.target, c.keep, c.avoid, lib, pr.longformOps ? hashOf(pr.longformOps) : null, pr.longform ? hashOf(pr.longform.cutaways) : null, dir && pr.direction?.structure ? hashOf(pr.direction.structure) : null, 'source-placement-v1'], assets: [lib, dir], motion: [c.graphics, dir], fine: [c.zooms, c.captions, c.transitions, c.fixes, dir], finish: [c.music, c.allowLook],
    preview: [], inspect: [], correct: [], final: [],
  };
  return hashOf({ st, upstream, rel: rel[st] ?? null, o: o ?? null });
}

/** Shorten retained ranges to a target length: drop the least informative sentences first; honour keep/avoid and trim non-speech spans down to target. */
export function fitRanges(ranges: [number, number][], words: { w: string; s: number; e: number }[], c: Constraints, momentsIn: (number | { t: number; t0?: number; t1?: number; confidence?: number })[]): { ranges: [number, number][]; dropped: number; beats?: [number, number][] } {
  const moments = momentsIn.map((m) => (typeof m === 'number' ? m : m.t));
  let rs = ranges.map((r) => [...r] as [number, number]);
  for (const [a, b] of c.avoid ?? []) rs = rs.flatMap(([s, e]) => (e <= a || s >= b ? [[s, e]] : [...(s < a ? [[s, a]] : []), ...(e > b ? [[b, e]] : [])]) as [number, number][]);
  // Without speech words, an explicit `constraints.keep` scopes what part of the source stays in the edit.
  if (!words.length && c.keep?.length) {
    const clipped: [number, number][] = [];
    for (const [ka, kb] of c.keep) {
      for (const [ra, rb] of rs) {
        const s = Math.max(ra, ka), e = Math.min(rb, kb);
        if (e - s > 0.2) clipped.push([s, e]);
      }
    }
    if (clipped.length) rs = clipped;
  }
  const len = () => rs.reduce((s, [a, b]) => s + b - a, 0);
  if (c.min && len() < c.min) return extendWithBeats(rs, c, momentsIn);
  if (!c.target || len() <= c.target) return { ranges: rs.filter(([a, b]) => b - a > 0.2), dropped: 0 };
  const ss = sentences(words as never);
  const kw = new Set(keywords(words as never, 8).map((k) => k.k));
  const kept = (s: number, e: number) => (c.keep ?? []).some(([a, b]) => s < b && e > a);
  const scored = ss.map((x) => ({ s: x.s, e: x.e, score: scoreSentence(x, words as never, kw) + (moments.some((t) => t >= x.s && t <= x.e) ? 2 : 0) })).filter((x) => !kept(x.s, x.e)).sort((a, b) => a.score - b.score);
  let dropped = 0;
  const lenOf = (r: [number, number][]) => r.reduce((s, [a, b]) => s + b - a, 0);
  for (const x of scored) {
    if (len() <= c.target) break;
    const next = rs.flatMap(([s, e]) => (e <= x.s - 0.05 || s >= x.e + 0.05 ? [[s, e]] : [...(s < x.s - 0.05 ? [[s, x.s - 0.05]] : []), ...(e > x.e + 0.05 ? [[x.e + 0.05, e]] : [])]) as [number, number][]);
    // Dropping a sentence must not gut the edit: when one long sentence (or a language whose sentence ends are not
    // recognised) is most of the speech, keep it and trim the tail below instead of cutting everything.
    if (lenOf(next) < c.target * 0.6) continue;
    rs = next;
    dropped++;
  }
  // When speech segments are absent or exhausted and duration still exceeds `constraints.target`, trim spans cleanly from tail.
  if (len() > c.target) {
    let over = len() - c.target;
    for (let i = rs.length - 1; i >= 0 && over > 0.05; i--) {
      const [s, e] = rs[i]!;
      if (kept(s, e)) continue;
      const trim = Math.min(over, Math.max(0, e - s - 0.3));
      rs[i] = [s, Math.round((e - trim) * 100) / 100];
      over -= trim;
    }
  }
  return { ranges: rs.filter(([a, b]) => b - a > 0.2).map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100]), dropped };
}

/**
 * Phase 7: speech shorter than the requested minimum is extended with motivated beats — candidate moments
 * (motion/audio evidence) of up to 3 s, strongest first, merged in source order — never with silence.
 */
export function extendWithBeats(ranges: [number, number][], c: Constraints, moments: (number | { t: number; t0?: number; t1?: number; confidence?: number })[]): { ranges: [number, number][]; dropped: number; beats: [number, number][] } {
  let rs = ranges.map((r) => [...r] as [number, number]);
  const len = () => rs.reduce((s, [a, b]) => s + b - a, 0);
  const beats: [number, number][] = [];
  const ms = moments.map((m) => (typeof m === 'number' ? { t: m, t0: m - 1, t1: m + 1, confidence: 0.5 } : { t: m.t, t0: m.t0 ?? m.t - 1, t1: m.t1 ?? m.t + 1, confidence: m.confidence ?? 0.5 }))
    .filter((m) => !(c.avoid ?? []).some(([a, b]) => m.t1 > a && m.t0 < b) && !rs.some(([a, b]) => m.t >= a && m.t <= b)).sort((x, y) => y.confidence - x.confidence);
  for (const m of ms) {
    if (len() >= (c.min ?? 0)) break;
    const half = Math.min(1.5, (m.t1 - m.t0) / 2), b: [number, number] = [Math.max(0, m.t - half), m.t + half];
    beats.push([Math.round(b[0] * 100) / 100, Math.round(b[1] * 100) / 100]);
    rs.push(b);
    rs.sort((x, y) => x[0] - y[0]);
    rs = rs.reduce<[number, number][]>((acc, r) => { const l = acc.at(-1); if (l && r[0] <= l[1] + 0.3) l[1] = Math.max(l[1], r[1]); else acc.push([...r]); return acc; }, []);
    if (c.target && len() > c.target) break;
  }
  return { ranges: rs.filter(([a, b]) => b - a > 0.2).map(([a, b]) => [Math.round(a * 100) / 100, Math.round(b * 100) / 100]), dropped: 0, beats };
}

/** Plan items allowed by the strategy, within the effect budget (lowest confidence dropped first). */
export function itemsFor(stage: Stage, plan: EditPlan, s: Strategy, minutes: number): PlanItem[] {
  const live = plan.items.filter((i) => i.status !== 'dropped');
  const pick = (k: PlanItem['kind'][]) => live.filter((i) => k.includes(i.kind));
  // Phase 11: an essential supporting visual (a genuine capture of what is being described) is content-driven and
  // survives a genre policy without assets; decorative ones follow the policy.
  if (stage === 'assets') return s.assets.allowed ? pick(['asset']) : pick(['asset']).filter((i) => i.priority === 'essential');
  if (stage === 'motion') return [...(s.graphics.allowed ? pick(['graphic']).filter((i) => (i.family ? s.graphics.kinds.includes(i.family) : i.ops[0]?.op === 'scene') || s.graphics.kinds.includes(String(i.ops[0]?.preset))) : []), ...pick(['reframe'])];
  if (stage === 'fine') {
    const zoomCap = Math.floor(s.zooms.perMinute * Math.max(0.5, minutes));
    const moments = s.zooms.allowed ? pick(['moment']).sort((a, b) => b.confidence - a.confidence).slice(0, zoomCap) : [];
    const jumps = s.jumpCuts === 'punch-alternate' ? pick(['jump-cut']) : [];
    const graphics = s.graphics.allowed ? pick(['graphic']).length : 0;
    const budget = Math.max(0, Math.floor(s.effectBudgetPerMinute * Math.max(0.5, minutes)) - moments.length - graphics);
    return [...moments, ...jumps.slice(0, Math.max(budget, 0) + jumps.filter((j) => j.ops[0]?.to === 1 || j.ops[0]?.base === 1).length)];
  }
  if (stage === 'finish') return pick(['audio', 'colour']);
  return [];
}

export async function produce(ctx: api.Ctx, inp: ProductionInput, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const mayStart = inp.action === 'start' || (!inp.action && (!inp.id || !!(inp.asset || inp.assets?.length)));
  const p = await api.openProject(ctx.project, mayStart, ctx.projectRoots);
  const action = inp.action ?? (
    inp.id
      ? ((inp.asset || inp.assets?.length) && !(await exists(file(p.root, inp.id))) ? 'start' : 'resume')
      : 'start'
  );
  if (action === 'preferences') {
    const op = inp.op ?? 'get';
    let entries = inp.entries;
    if ((op === 'approve' || op === 'reject') && !entries?.length && inp.domain === undefined && inp.id) {
      if (!/^[a-z0-9-]{1,40}$/i.test(inp.id)) throw new FrameError('E_INPUT', 'production id required');
      const targetPr = await readProduction(file(p.root, inp.id));
      if (!targetPr) throw new FrameError('E_NOT_FOUND', `production ${inp.id} not found`);
      entries = extractPreferenceSignals(targetPr);
    }
    return api.preferences(ctx, {
      op,
      profile: inp.preferences ?? inp.name,
      productionId: inp.id,
      entries,
      patch: inp.patch,
      domain: inp.domain,
      key: inp.key,
      value: inp.value,
      reason: inp.reason,
      promote: inp.promote,
      humanConfirmed: inp.humanConfirmed,
      allReady: inp.allReady,
      batchId: inp.batchId,
      rev: inp.rev,
      steps: inp.steps,
    });
  }
  let pr: Production;
  if (action === 'start') {
    if (inp.assets?.length) {
      if (inp.assets.length > 64) throw new FrameError('E_INPUT', 'at most 64 sources per production');
      const srcs = await Promise.all(inp.assets.map((id) => p.asset(id)));
      const ref = srcs.find((a) => a.kind === 'video' && a.tr) ?? srcs.find((a) => a.kind === 'video');
      if (!ref) throw new FrameError('E_INPUT', 'production needs at least one video source');
      inp = { ...inp, asset: ref.id };
    }
    if (!inp.asset) throw new FrameError('E_INPUT', 'produce needs asset', 'import the footage first; e.g. {asset:"v1", genre:"informative"}');
    if (inp.genre !== undefined && (typeof inp.genre !== 'string' || !inp.genre.trim() || inp.genre.length > 80)) throw new FrameError('E_INPUT', 'genre must be a nonempty description up to 80 characters, or omitted for neutral direction');
    inp.genre ??= 'generic';
    await p.asset(inp.asset);
    if (inp.reference) await p.asset(inp.reference);
    const id = inp.id ?? `p${Date.now().toString(36)}`;
    if (!/^[a-z0-9-]{1,40}$/i.test(id)) throw new FrameError('E_INPUT', 'production id: letters, digits, dashes (≤ 40)');
    pr = { schema: PRODUCTION_SCHEMA, id, created: now(), updated: now(), asset: inp.asset, genre: inp.genre, ...(inp.goal && { goal: inp.goal }), constraints: inp.constraints ?? {}, ...(inp.reference && { reference: inp.reference }), overrides: inp.overrides ?? {}, stages: Object.fromEntries(STAGES.map((s) => [s, { status: 'pending' }])) as Production['stages'], history: [{ at: now(), event: 'start' }] };
    if (inp.assets && inp.assets.length > 1) pr.assets = [...inp.assets];
    if (inp.direction) pr.direction = validateDirection(inp.direction);
    if (inp.understanding) pr.externalUnderstanding = validateUnderstanding(inp.understanding);
    if (inp.profile) await applyProfile(p.root, pr, inp.profile, await wordsHash(p, inp.asset));
    if (inp.preferences !== 'none') {
      const prefStore = await loadPreferenceStore(p.root, inp.preferences ?? 'default');
      const merged = applyActivePreferencesToConstraints(prefStore, pr.constraints);
      if (merged.applied.length) {
        pr.constraints = merged.constraints;
        pr.preferencesApplied = { profile: prefStore.name, applied: merged.applied };
        pr.history.push({ at: now(), event: `applied preferences (${prefStore.name}: ${merged.applied.join(', ')})` });
      }
    }
  } else {
    if (!inp.id || !/^[a-z0-9-]{1,40}$/i.test(inp.id)) throw new FrameError('E_INPUT', 'production id required');
    const prev = await readProduction(file(p.root, inp.id));
    if (!prev) throw new FrameError('E_NOT_FOUND', `production ${inp.id} not found`);
    pr = prev;
    if ((action === 'status' || action === 'report') && inp.section === 'script') {
      // The director's evidence: every sentence with a stable id, its source time, overlapping opportunities, and visual context.
      const tl = await p.timeline().catch(() => undefined);
      if (!tl) throw new FrameError('E_STATE', 'no edit yet: run the production at least to roughcut');
      const trs = await api.transcriptsFor(p, pr.assets ?? [pr.asset]);
      const lib = (await api.readLibrary(p)).entries;
      const opps = [
        ...(pr.strategy?.understanding?.opportunities ?? []),
        ...(pr.externalUnderstanding?.opportunities ?? []),
      ];
      const segMap = new Map(sentenceSegments(trs as never).map((s) => [s.id, s]));
      const ans = new Map<string, FootageAnalysis>();
      for (const sid of pr.assets ?? [pr.asset]) {
        const as = await p.asset(sid).catch(() => undefined);
        if (as?.kind === 'video') {
          const fa = await api.footageAnalysis(p, { asset: sid, faces: true }).catch(() => undefined);
          if (fa) ans.set(sid, fa.analysis);
        }
      }
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const ratio = pr.strategy?.ratio ?? '9:16';
      const rows = script(tl, trs as never).map((row) => {
        const seg = segMap.get(row.id);
        const s0 = seg?.s0 ?? row.src_t, s1 = seg?.s1 ?? row.src_t;
        const matching = opps.filter((o) => (!o.source || o.source === row.src || (row.src === pr.asset && !o.source)) && Array.isArray(o.at) && o.at[1] > s0 - 0.5 && o.at[0] < s1 + 0.5);
        const oppIds = matching.map((o) => o.id).filter((x): x is string => typeof x === 'string' && x.length > 0);
        const hasGenuineAsset = matching.length
          ? matching.some((o) => !!(o.need?.found?.asset || (o.need?.query && lib.some((e) => e.genuine && e.tags.some((t) => o.need!.query.toLowerCase().includes(t))))))
          : undefined;
        const an = ans.get(row.src);
        let visual: { luma?: number; presenterBox?: [number, number, number, number]; topQuiet?: boolean } | undefined;
        if (an) {
          const sh = an.observed.shots.find((q) => q.t1 > s0 && q.t0 < s1) ?? an.observed.shots[0];
          const mid = (s0 + s1) / 2;
          const fs = an.observed.faces ?? [];
          const fNear = fs.length ? fs.reduce((a, b) => Math.abs(b.t - mid) < Math.abs(a.t - mid) ? b : a) : undefined;
          const pb = fNear?.boxes?.[0] ?? presenterBox(an, ratio);
          visual = {
            ...(sh?.luma !== undefined && { luma: Math.round(sh.luma) }),
            ...(pb && {
              presenterBox: [r2(pb.x), r2(pb.y), r2(pb.w), r2(pb.h)] as [number, number, number, number],
              topQuiet: (pb.y - pb.h / 2) >= 0.22,
            }),
          };
        }
        return {
          ...row,
          ...(seg && { srcEnd: r2(seg.s1), dur: Math.max(0.1, r2(seg.s1 - seg.s0)) }),
          ...(oppIds.length && { opportunityIds: oppIds }),
          ...(hasGenuineAsset !== undefined && { hasGenuineAsset }),
          ...(visual && Object.keys(visual).length && { visual }),
        };
      });
      return { ok: 1, id: pr.id, script: rows };
    }
    if (action === 'status' || action === 'report') return await view(pr, ctx.detail, inp.section);
    if (action === 'approve') return approve(p.root, pr, inp.name, inp.preferences, inp.promote, inp.humanConfirmed, ctx.actor ?? 'agent');
    if (action === 'fulfill') {
      // Phase 13: an agent (or the user) supplies a capture for an open requirement, or names an authorized URL for
      // FRAME to capture. The file is verified, admitted with provenance, and the production resumes: only the
      // library-dependent stages (strategy, plan, assets and what follows) recompute.
      const r = assertRequirement(pr.acquisition, inp.requirement);
      let res: { ok: true; id: string } | { ok: false; why: string[] };
      if (inp.url) {
        const auth = authFrom((pr.constraints as { capture?: unknown }).capture);
        if (!auth) throw new FrameError('E_SECURITY', 'browser capture is not authorized for this production', 'revise with constraints.capture {hosts:[...]}');
        const c = await captureFor(r, { ...auth, urls: { [r.id]: inp.url } }, path.join(p.root, '.tmep', 'acquired'));
        res = c.file ? await admitTo(p, ctx, pr, r, c.file, 'browser', 'captured', c.meta) : { ok: false, why: [c.why ?? 'capture failed'] };
      } else {
        if (!inp.path) throw new FrameError('E_INPUT', 'fulfill needs path (a capture file) or url (an authorized page)');
        const env = parseAllowedRoots();
        const f = await api.resolveSafePath(inp.path, ctx.project, ctx.mediaRoots ?? (env.length ? [ctx.project, ...env] : undefined), 'fulfill path');
        res = await admitTo(p, ctx, pr, r, f, 'agent', 'declared', { source: path.basename(f) });
      }
      r.attempts.push({ at: now(), via: inp.url ? 'browser-capture' : 'agent', result: res.ok ? `acquired ${res.id}` : res.why.join('; ') });
      if (!res.ok) { await writeJson(file(p.root, pr.id), pr, false); return { ok: 0, id: pr.id, requirement: r.id, rejected: res.why }; }
      r.status = 'acquired'; r.asset = res.id;
      pr.history.push({ at: now(), event: `fulfilled ${r.id} with ${res.id}` });
      if (!inp.until) inp = { ...inp, until: ([...STAGES].reverse().find((st) => pr.stages[st].status === 'done') ?? 'correct') as Stage };
    }
    if (action === 'capture') {
      if (!inp.url) throw new FrameError('E_INPUT', 'capture needs url');
      const auth = authFrom((pr.constraints as { capture?: unknown }).capture) ?? (inp.hosts?.length ? authFrom({ hosts: inp.hosts }) : undefined);
      if (!auth) throw new FrameError('E_SECURITY', 'browser capture is not authorized', 'pass hosts:[...] or set constraints.capture.hosts');
      const dir = path.join(p.root, '.tmep', 'acquired');
      const out = path.join(dir, `adhoc-${Date.now().toString(36)}.png`);
      const c = await captureUrl(inp.url, out, {
        hosts: auth.hosts,
        ...(auth.viewport && { viewport: auth.viewport }),
        ...(auth.deviceScaleFactor && { deviceScaleFactor: auth.deviceScaleFactor }),
        ...(auth.mobile !== undefined && { mobile: auth.mobile }),
        ...(auth.colorScheme && { colorScheme: auth.colorScheme }),
        ...(auth.redact?.length && { redact: auth.redact }),
        ...(inp.selector && { selector: inp.selector }),
      });
      const probe = await describeAsset(c.file, {}, 'probe').catch(() => undefined);
      if (!probe) throw new FrameError('E_MEDIA', 'captured file unreadable');
      const lib = (await api.readLibrary(p)).entries;
      const why = await verifyAcquired((await ffmpegInfo()).ffmpeg, c.file, lib, probe);
      if (why.length) { await fsp.rm(c.file, { force: true }).catch(() => undefined); return { ok: 0, id: pr.id, rejected: why }; }
      const added = await api.library({ ...ctx, ...(ctx.mediaRoots && { mediaRoots: [...ctx.mediaRoots, p.root] }) }, { action: 'add', paths: [c.file], meta: {
        kind: c.kind ?? probe.kind, title: inp.title ?? (c.title || new URL(c.finalUrl).hostname),
        tags: [...new Set([...(inp.tags ?? []), ...(pr.constraints.product ? [pr.constraints.product.toLowerCase()] : []), ...(c.regions ?? []).slice(0, 6).map((rg) => rg.text.toLowerCase())])],
        provenance: 'screen-capture', genuine: true,
        ...(c.regions?.length && { regions: c.regions }), ...(c.markers?.length && { markers: c.markers }),
        licence: { id: 'screen-capture', source: c.finalUrl },
        acquisition: { method: 'browser', source: c.finalUrl, production: pr.id, authenticity: 'captured', title: c.title, at: now() },
      } as never }) as { added?: { id: string }[] };
      const assetId = added.added?.[0]?.id;
      pr.history.push({ at: now(), event: `captured ${c.finalUrl} as ${assetId ?? '?'}` });
      await writeJson(file(p.root, pr.id), pr, false);
      return { ok: 1, id: pr.id, asset: assetId, url: c.finalUrl, title: c.title, regions: c.regions?.length ?? 0 };
    }
    if (action === 'critique') {
      if (!Array.isArray(inp.findings)) throw new FrameError('E_INPUT', 'critique needs findings:[{code, class, msg, at?, evidence?, fixOps?}]');
      const actor = ctx.actor ?? 'agent';
      const rKind: ReviewerKind = inp.reviewerKind === 'human' || inp.reviewerKind === 'independent-critic'
        ? inp.reviewerKind
        : (actor === 'human' && !inp.reviewerKind ? 'human' : 'agent-self-review');
      if (actor === 'agent' && rKind === 'human') {
        throw new FrameError('E_SECURITY', 'agent sessions cannot claim reviewerKind:"human"; use agent-self-review or independent-critic with verified inspectedFrames');
      }
      if (rKind === 'independent-critic' && ctx.reviewAuthority !== 'independent-critic') {
        throw new FrameError('E_SECURITY', 'independent critic review requires trusted host attestation; use agent-self-review for the editing agent');
      }
      const rejectedPrefs: PreferenceObservation[] = [];
      const cleaned: Finding[] = inp.findings.map((raw, idx) => {
        const f = raw as Record<string, unknown>;
        if (!f || typeof f.code !== 'string' || typeof f.msg !== 'string') throw new FrameError('E_INPUT', `finding ${idx} needs code and msg`);
        const rp = f.rejectPreference as { domain?: unknown; key?: unknown; value?: unknown; reason?: unknown } | undefined;
        if (rp && typeof rp.domain === 'string' && typeof rp.key === 'string' && rp.value !== undefined) {
          rejectedPrefs.push({ domain: rp.domain as PreferenceDomain, key: rp.key, value: rp.value, ...(typeof rp.reason === 'string' ? { reason: rp.reason } : { reason: f.msg }) });
        }
        const cls = f.class === 'objective' ? 'objective' : 'advisory';
        return {
          code: f.code,
          class: cls,
          severity: cls === 'objective' ? 'defect' : 'advisory',
          msg: f.msg,
          evidence: Array.isArray(f.evidence) ? f.evidence.map(String) : ['external multimodal critique'],
          ...(Array.isArray(f.at) && f.at.length === 2 && { at: [Number(f.at[0]), Number(f.at[1])] as [number, number] }),
          ...(Array.isArray(f.fixOps) && { fixOps: f.fixOps as Record<string, unknown>[] }),
        };
      });
      if (rejectedPrefs.length) {
        await recordPreferenceDecisions(p.root, { name: inp.preferences ?? 'default', productionId: pr.id, decision: 'reject', entries: rejectedPrefs, actor });
      }
      const headRev = (await p.manifest()).head;
      const defaultObs = inp.reviewSummary ?? cleaned.map((f) => f.msg).filter(Boolean).join('; ').slice(0, 200);
      const rawFrames: InspectedFrameEvidence[] = Array.isArray(inp.inspectedFrames)
        ? inp.inspectedFrames.map((item) => typeof item === 'string'
          ? { path: item, observation: defaultObs }
          : { path: String(item?.path ?? ''), ...(typeof item?.time === 'number' && { time: item.time }), observation: String(item?.observation ?? defaultObs) })
        : [];
      const verifiedEv: ReviewEvidence & { verifiedFramesCount: number } = rawFrames.length
        ? (await api.verifyReviewEvidence(p, ctx, {
            reviewerKind: rKind,
            inspectedFrames: rawFrames,
            findingsCount: cleaned.length,
            ...(inp.verdict && { verdict: inp.verdict }),
            ...(inp.reviewSummary && { summary: inp.reviewSummary }),
            recordedAt: now(),
            rev: headRev,
            reviewSource: actor === 'human' ? 'cli-human' : 'mcp-critique',
          }))!
        : {
            reviewerKind: rKind,
            inspectedFrames: [],
            verifiedFramesCount: 0,
            findingsCount: cleaned.length,
            ...(inp.verdict && { verdict: inp.verdict }),
            ...(inp.reviewSummary && { summary: inp.reviewSummary }),
            recordedAt: now(),
            rev: headRev,
            reviewSource: actor === 'human' ? 'cli-human' : 'mcp-critique',
          };
      pr.externalCritique = cleaned;
      pr.externalCritiqueRev = headRev;
      pr.reviewEvidence = verifiedEv;
      if (pr.stages.inspect.out) {
        (pr.stages.inspect.out as Record<string, unknown>).external = cleaned;
        (pr.stages.inspect.out as Record<string, unknown>).reviewEvidence = verifiedEv;
      }
      pr.stages.correct.status = 'pending';
      pr.stages.final.status = 'pending';
      pr.history.push({ at: now(), event: `submitted ${cleaned.length} external critique finding(s) (${rKind}, ${verifiedEv.verifiedFramesCount} verified frame(s))` });
      await writeJson(file(p.root, pr.id), pr, false);
      const reviewVerification = {
        status: verifiedEv.verifiedFramesCount > 0
          ? (rKind === 'human' ? 'human-accepted' : rKind === 'independent-critic' ? 'independently-reviewed' : 'agent-self-reviewed')
          : 'unverified-claim',
        reviewerKind: rKind,
        verifiedFramesCount: verifiedEv.verifiedFramesCount,
      };
      if (inp.until !== 'correct' && inp.until !== 'final') {
        return {
          ok: 1,
          id: pr.id,
          accepted: cleaned.length,
          reviewVerification,
          ...(rejectedPrefs.length && { rejectedPreferences: rejectedPrefs.length }),
          next: 'resume to verify fixOps in correct/final',
        };
      }
    }
    // Recovery: a stage left "running" by a crashed or cancelled process is simply re-run.
    for (const st of STAGES) if (pr.stages[st].status === 'running') { pr.stages[st] = { status: 'pending' }; pr.history.push({ at: now(), event: `recovered ${st}` }); }
    if (action === 'demo') {
      // #3/#24: a semantic demonstration brief → a verified, speech-choreographed capture → a ui beat in the direction.
      const auth = authFrom((pr.constraints as { capture?: unknown }).capture) ?? (inp.hosts?.length ? authFrom({ hosts: inp.hosts }) : undefined);
      if (!auth) throw new FrameError('E_SECURITY', 'browser capture is not authorized', 'pass hosts:[...] or set constraints.capture.hosts');
      const brief = validateDemoBrief(inp.demo, auth.hosts);
      if (!(await p.manifest()).head) throw new FrameError('E_STATE', 'a demonstration is timed to the edit: run the production to "roughcut" first');
      const tl0 = await p.timeline();
      const tlw = timelineWords(tl0, await api.transcriptsFor(p, tl0.clips.map((cl) => cl.src)));
      const times = stepTimes(brief, (a) => resolveAnchor(tl0, tlw, a).t);
      const dir = path.join(p.root, '.tmep', 'acquired');
      const out = path.join(dir, `demo-${hashOf(brief).slice(0, 12)}-${Date.now().toString(36)}.mp4`);
      const c = await captureUrl(brief.url, out, demoCaptureOptions(brief, times, { hosts: auth.hosts, ...(auth.viewport && { viewport: auth.viewport }), ...(auth.deviceScaleFactor && { deviceScaleFactor: auth.deviceScaleFactor }), ...(auth.mobile !== undefined && { mobile: auth.mobile }), ...(auth.colorScheme && { colorScheme: auth.colorScheme }), ...(auth.redact?.length && { redact: auth.redact }) }));
      const failures = demoFailures(brief, c);
      const probe = failures.length ? undefined : await describeAsset(c.file, {}, 'probe').catch(() => undefined);
      const rejected = failures.length ? failures : !probe ? ['captured file unreadable'] : await verifyAcquired((await ffmpegInfo()).ffmpeg, c.file, (await api.readLibrary(p)).entries, probe);
      if (rejected.length) { await fsp.rm(c.file, { force: true }).catch(() => undefined); pr.history.push({ at: now(), event: `demo rejected: ${rejected.join('; ')}`.slice(0, 300) }); await writeJson(file(p.root, pr.id), pr, false); return { ok: 0, id: pr.id, rejected, steps: c.steps ?? [] }; }
      const added = await api.library({ ...ctx, ...(ctx.mediaRoots && { mediaRoots: [...ctx.mediaRoots, p.root] }) }, { action: 'add', paths: [c.file], meta: {
        kind: 'video', title: brief.title ?? (c.title || new URL(c.finalUrl).hostname), tags: [...new Set([...(pr.constraints.product ? [pr.constraints.product.toLowerCase()] : []), 'demo'])],
        provenance: 'screen-capture', genuine: true, ...(c.regions?.length && { regions: c.regions }), ...(c.markers?.length && { markers: c.markers }),
        licence: { id: 'screen-capture', source: c.finalUrl },
        acquisition: { method: 'browser', source: c.finalUrl, production: pr.id, authenticity: 'captured', title: c.title, at: now(), brief: hashOf(brief), steps: c.steps },
      } as never }) as { added?: { id: string }[] };
      const libId = added.added?.[0]?.id;
      if (!libId) throw new FrameError('E_MEDIA', 'the demonstration capture could not be added to the library');
      const beatId = `demo-${hashOf(brief.url + JSON.stringify(brief.steps.map((x) => x.target ?? x.do))).slice(0, 8)}`;
      const beat = demoBeat(brief, c, times, libId, beatId);
      const prevDir = pr.direction ?? { schema: 'frame.direction/2', beats: [] } as unknown as Direction;
      pr.direction = validateDirection({ ...prevDir, beats: [...prevDir.beats.filter((x) => x.id !== beatId), beat] });
      pr.history.push({ at: now(), event: `demo ${beatId}: ${brief.steps.length} verified step(s) from ${c.finalUrl} as ${libId}` });
    }
    if (action === 'revise') {
      if (inp.constraints) pr.constraints = { ...pr.constraints, ...inp.constraints };
      if (inp.overrides) pr.overrides = { ...pr.overrides, ...inp.overrides };
      if (inp.goal) pr.goal = inp.goal;
      if (inp.direction !== undefined) { if (inp.direction === null) delete pr.direction; else pr.direction = validateDirection(inp.direction); }
      if (inp.understanding !== undefined) { if (inp.understanding === null) delete pr.externalUnderstanding; else pr.externalUnderstanding = validateUnderstanding(inp.understanding); }
      pr.history.push({ at: now(), event: `revise ${JSON.stringify({ constraints: inp.constraints, overrides: inp.overrides })}`.slice(0, 300) });
    }
  }
  let analysis: Awaited<ReturnType<typeof api.footageAnalysis>>['analysis'] | undefined;
  let words: { w: string; s: number; e: number }[] = [];
  const analyses = new Map<string, Awaited<ReturnType<typeof api.footageAnalysis>>['analysis']>();
  const wordsBy: Record<string, { w: string; s: number; e: number }[]> = {};
  let approx = false, unverified: string | undefined, analysisCached = false;
  let cachedAutoEmphasis: string[] | undefined;
  const budget = inp.memoryMB ? { memoryBudgetMB: inp.memoryMB } : {};
  const libSig = async () => hashOf((await api.readLibrary(p)).entries.map((e) => [e.id, e.sha256, e.genuine ?? false, e.licence.status]));
  let libSigV = '';
  // One runner per production: a lock file with the owner pid; a dead owner's lock is reclaimed.
  const lock = file(p.root, pr.id).replace(/\.json$/, '.lock');
  if (RUNNING.has(lock)) throw new FrameError('E_CONFLICT', `production ${pr.id} is already running`, 'wait for it, or cancel it');
  RUNNING.add(lock); // claimed synchronously with the check: no in-process race
  try {
  await fsp.mkdir(path.dirname(lock), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try { await fsp.writeFile(lock, String(process.pid), { flag: 'wx' }); break; } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || attempt) throw new FrameError('E_CONFLICT', `production ${pr.id} is already running`, 'wait for it, or cancel it');
      const owner = Number(await fsp.readFile(lock, 'utf8').catch(() => '0'));
      let alive = false; try { if (owner) { process.kill(owner, 0); alive = true; } } catch { /* dead */ }
      if (alive && owner !== process.pid) throw new FrameError('E_CONFLICT', `production ${pr.id} is running in pid ${owner}`, 'wait for it, or cancel it');
      await fsp.rm(lock, { force: true });
    }
  }
  try { return await run(); } finally { await fsp.rm(lock, { force: true }); }
  } finally { RUNNING.delete(lock); }

  async function autoEmphasisTerms(): Promise<string[]> {
    if (cachedAutoEmphasis) return cachedAutoEmphasis;
    const allW = pr.assets ? Object.values(wordsBy).flat() : words;
    const lex = extractEmphasisWords(allW, pr.constraints.glossary, 8);
    let prosody: string[] = [];
    const srcMeta = await p.asset(pr.asset).catch(() => undefined);
    if (words.length && srcMeta && srcMeta.kind !== 'image') {
      try {
        const ff = (await ffmpegInfo()).ffmpeg;
        const samples = await pcm(ff, srcMeta.path, Math.min(180, Math.max(5, Math.ceil(srcMeta.dur))));
        prosody = computeWordProsody(samples, SYNC_RATE, words as never)
          .filter((x) => x.stress >= 0.72 && x.w.replace(/[^\p{L}\p{M}\p{N}]/gu, '').length >= 3)
          .sort((u, v) => v.stress - u.stress)
          .map((x) => x.w.replace(/^[^\p{L}\p{M}\p{N}%$]+|[^\p{L}\p{M}\p{N}%$+]+$/gu, ''));
      } catch {
        prosody = [];
      }
    }
    // Words a model judged to carry the meaning come first (semantic emphasis), then lexical and prosodic stress.
    const semantic = (pr.strategy?.understanding?.segments ?? []).flatMap((g) => g.meaning?.emphasis ?? []);
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const term of [...semantic, ...lex, ...prosody]) {
      const k = term.toLowerCase();
      if (term.length >= 2 && !seen.has(k)) { seen.add(k); merged.push(term); }
      if (merged.length >= 12) break;
    }
    cachedAutoEmphasis = merged;
    return merged;
  }

  async function run(): Promise<Record<string, unknown>> {

  async function buildVariants(): Promise<Record<string, unknown>> {
    if (!pr.strategy) throw new FrameError('E_INPUT', `production ${pr.id} needs strategy/roughcut before comparing variants`);
    const tlBase = await p.timeline().catch(() => undefined);
    if (!tlBase) throw new FrameError('E_INPUT', `production ${pr.id} has no timeline yet; run through roughcut or motion first`);
    const s = pr.strategy;
    const list = (inp.profiles?.length ? inp.profiles : ['editorial', 'bold', 'minimal'])
      .filter((n, i, arr) => n in STYLE_PROFILES && arr.indexOf(n) === i);
    if (!list.length) throw new FrameError('E_INPUT', `variants requires known STYLE_PROFILES names (${Object.keys(STYLE_PROFILES).join(', ')})`);
    const origHead = (await p.manifest()).head;
    const lib = (await api.readLibrary(p)).entries;
    const allAssets = await p.assets();
    const assetMap = new Map(allAssets.map((x) => [x.id, x]));
    const wb = await api.transcriptsFor(p, [...new Set([pr.asset, ...(pr.assets ?? []), ...tlBase.clips.map((c) => c.src)])]);
    const ans = new Map<string, FootageAnalysis>();
    for (const aid of new Set([pr.asset, ...tlBase.clips.map((c) => c.src)])) {
      ans.set(aid, (await api.footageAnalysis(p, { asset: aid })).analysis);
    }
    const a0 = ans.get(pr.asset)!;
    const importedByLib = new Map<string, string>();
    for (const e of lib) {
      const hit = allAssets.find((as) => path.resolve(as.path) === path.resolve(e.file));
      if (hit) importedByLib.set(e.id, hit.id);
    }
    const ranges = tlBase.clips.map((c) => [c.in, c.out] as [number, number]);
    const totalDur = Math.max(0.5, duration(tlBase));
    const variantsOut: Record<string, unknown>[] = [];
    for (const profName of list) {
      const prof = STYLE_PROFILES[profName]!;
      const varDesign: Design = {
        ...(s.design ?? { reason: 'variant comparison', maxPerTenSeconds: 2 }),
        profile: profName as Design['profile'],
        accent: prof.palette.accent,
        ...(prof.palette.accent2 && { accent2: prof.palette.accent2 }),
        panel: prof.palette.panel,
        ...(prof.palette.line && { line: prof.palette.line }),
      };
      try {
        const clearVisuals = [...tlBase.gfx, ...(tlBase.scenes ?? [])].map((x) => ({ op: 'remove', id: x.id }));
        let varOps: Record<string, unknown>[] = [];
        if (pr.direction) {
          const dirCompiled = await compileDirection(pr.direction, {
            tl: tlBase,
            words: timelineWords(tlBase, wb as never),
            wordsBy: wb as Record<string, { w: string; s: number; e: number }[]>,
            ratio: s.ratio,
            captionPos: s.captions.position as never,
            design: varDesign,
            zooms: s.zooms.allowed,
            analyses: ans,
            library: lib,
            assets: assetMap,
            importLibrary: async (id) => {
              if (!importedByLib.has(id)) {
                const e = lib.find((x) => x.id === id)!;
                importedByLib.set(id, ((await api.importMedia(ctx, { paths: [e.file] })) as { assets: { id: string }[] }).assets[0]!.id);
              }
              return importedByLib.get(id)!;
            },
          });
          varOps = dirCompiled.ops.filter((o) => o.op === 'gfx' || o.op === 'scene');
        } else {
          const vPlan = buildPlan({
            ...(s.understanding && { opportunities: s.understanding.opportunities, segments: s.understanding.segments }),
            framing: s.framing,
            zooms: s.zooms.allowed,
            design: varDesign,
            asset: pr.asset,
            dur: a0.asset.dur,
            analysis: a0,
            words: (wb[pr.asset] ?? []) as never,
            library: lib,
            ratio: s.ratio,
            task: pr.genre,
            baseRev: origHead,
            pause: s.pacing.removePausesOver,
            pad: s.pacing.padding,
            tight: s.pacing.tightPause, ...(s.graphics.perMinute !== undefined && { graphicsPerMinute: s.graphics.perMinute }),
            env: (await api.envelopesFor(p, [pr.asset]))[pr.asset],
          });
          const motionItems = itemsFor('motion', vPlan, s, totalDur / 60).filter((i) => i.kind === 'graphic');
          varOps = compilePlan({ ...vPlan, items: motionItems }, (id) => importedByLib.get(id) ?? id, { ranges, timeline: tlBase })
            .ops.filter((o) => o.op === 'gfx' || o.op === 'scene');
        }
        if (s.captions.burn) {
          varOps.push({
            op: 'captions',
            ...(prof.body === 'bold' ? { style: 'boxed' } : {}),
            accent: prof.palette.accent,
          });
        }
        await api.edit(ctx, { ops: [...clearVisuals, ...varOps], note: `variant:${profName}` });
        let outRel: string | undefined;
        let frameRel: string | undefined;
        if (inp.render) {
          const varOut = path.join(p.root, '.tmep', 'variants', `${pr.id}-${profName}.mp4`);
          const rr = await api.render(ctx, { out: varOut, preview: true, wait: 600, ...budget }) as { state: string };
          if (rr.state === 'done') {
            outRel = path.relative(p.root, varOut);
            const rf = await reviewFrames(varOut, path.join(p.root, '.tmep', 'variants', `${pr.id}-${profName}-frames`), [Math.min(Math.max(0.1, totalDur * 0.4), totalDur - 0.05)], 540).catch(() => undefined);
            frameRel = rf?.frames[0]?.file ? path.relative(p.root, rf.frames[0].file) : undefined;
          }
        }
        const q = await qaReport(outRel ?? null) as {
          defects?: number;
          advisories?: number;
          ok?: number;
          critique?: { criteria?: { weight?: number; findings?: unknown[] }[] };
        };
        const weightedFindings = r2((q.critique?.criteria ?? []).reduce((sum, c) => sum + (c.weight ?? 1) * (c.findings?.length ?? 0), 0));
        variantsOut.push({
          profile: profName,
          head: prof.head,
          body: prof.body,
          ease: prof.ease,
          palette: prof.palette,
          ops: varOps.length,
          qa: { defects: q.defects ?? 0, advisories: q.advisories ?? 0, ok: q.ok ?? 0, weightedFindings },
          ...(outRel && { file: outRel }),
          ...(frameRel && { frame: frameRel }),
        });
      } finally {
        await p.checkout(origHead);
      }
    }
    const ranked = [...variantsOut].sort((u, v) => {
      const qu = u.qa as { defects: number; weightedFindings: number };
      const qv = v.qa as { defects: number; weightedFindings: number };
      return qu.defects - qv.defects || qu.weightedFindings - qv.weightedFindings;
    });
    return {
      ok: 1,
      id: pr.id,
      recommended: (ranked[0] as { profile?: string } | undefined)?.profile ?? list[0],
      variants: variantsOut,
    };
  }

  if (action === 'variants') return buildVariants();

  const until = inp.until ?? 'correct';
  const stop = STAGES.indexOf(until);
  // Phase 10: the previous good state is kept as <id>.json.bak, so a damaged state file can be recovered.
  const save = async () => { pr.updated = now(); const f = file(p.root, pr.id); await fsp.copyFile(f, `${f}.bak`).catch(() => undefined); await writeJson(f, pr, false); };
  await save();

  let upstream = '', lastRev = 0, intelHash = '';
  libSigV = await libSig();
  const trSig = hashOf(await Promise.all([pr.asset, ...(pr.assets ?? [])].filter((v, i, a) => a.indexOf(v) === i).map(async (id) => [id, (await p.asset(id).catch(() => undefined))?.tr ?? null])));
  const recomputed: Stage[] = [];
  delete pr.headDrift;
  for (const [k, st] of STAGES.entries()) {
    if (k > stop) break;
    if (signal?.aborted) { pr.stages[st] = { status: 'cancelled' }; pr.history.push({ at: now(), event: `cancelled before ${st}` }); await save(); throw new FrameError('E_CANCELLED', `production ${pr.id} cancelled before ${st}; resume to continue`); }
    // Editing stages chain on each other plus their own strategy section; the strategy stage itself is
    // not in their chain, so only the stages whose section changed (and later ones) recompute.
    const up = st === 'roughcut' ? hashOf([intelHash, strategySection(st, pr.strategy)]) : EDIT_STAGES.includes(st) && st !== 'correct' ? hashOf([upstream, strategySection(st, pr.strategy)]) : upstream;
    const h = stageHash(pr, st, up, libSigV, trSig);
    const cur = pr.stages[st];
    const needData = ['intelligence', 'brief', 'strategy', 'roughcut', 'assets', 'motion', 'fine', 'finish', 'correct'].includes(st);
    if (needData && !analysis && k >= 1) {
      const fa = await api.footageAnalysis(p, { asset: pr.asset, faces: true, semantic: inp.semantic });
      analysis = fa.analysis; analysisCached = fa.cached;
      const tr = (await api.transcriptsFor(p, [pr.asset]))[pr.asset] ?? [];
      words = tr;
      const q = (await p.asset(pr.asset)).tr ? await transcriptQuality(p, pr.asset) : { approx: false };
      approx = q.approx; unverified = q.unverified;
      analyses.set(pr.asset, analysis); wordsBy[pr.asset] = words;
      // Phase 15: every other source's analysis and transcript (both cached per content; never recomputed on revision).
      for (const id of pr.assets ?? []) {
        if (id === pr.asset) continue;
        const as = await p.asset(id);
        if (as.kind === 'video') analyses.set(id, (await api.footageAnalysis(p, { asset: id, faces: true, semantic: inp.semantic })).analysis);
        wordsBy[id] = (await api.transcriptsFor(p, [id]))[id] ?? [];
        const quality = as.tr ? await transcriptQuality(p, id) : { approx: false };
        approx ||= quality.approx; unverified ??= quality.unverified;
      }
    }
    if (cur.hash === h && (cur.status === 'done' || cur.status === 'skipped')) { if (st === 'intelligence') intelHash = h; if (st !== 'brief' && st !== 'strategy') upstream = h; if (cur.rev !== undefined) lastRev = cur.rev; continue; }
    // Editing stage re-run: start from the revision the previous editing stage left (history kept).
    const curHead = (await p.manifest()).head;
    if (EDIT_STAGES.includes(st) && lastRev && curHead !== lastRev) {
      const lastManaged = Math.max(0, ...EDIT_STAGES.map((s) => pr.stages[s].rev ?? 0));
      if (lastManaged && curHead > lastManaged) {
        const driftNote = `manual edit rev ${curHead} outside production before ${st}; checking out stage base rev ${lastRev} (use overrides.${st}.append to persist extra ops)`;
        pr.history.push({ at: now(), event: `note: ${driftNote}` });
        pr.headDrift = { at: now(), stage: st, manualRev: curHead, baseRev: lastRev, note: driftNote };
      }
      await api.edit(ctx, { checkout: lastRev });
    }
    pr.stages[st] = { status: 'running' }; await save();
    const t0 = Date.now();
    try {
      const ov = pr.overrides[st];
      if (ov?.skip) { pr.stages[st] = { status: 'skipped', hash: h, ms: 0, out: { reason: 'skipped by override' } }; if (st !== 'brief' && st !== 'strategy') upstream = h; await save(); continue; }
      const out = await runStage(st);
      pr.stages[st] = { status: 'done', hash: h, ms: Date.now() - t0, out, ...(out.rev !== undefined && { rev: out.rev as number }) };
      if (out.rev !== undefined) lastRev = out.rev as number;
      recomputed.push(st);
    } catch (e) {
      pr.stages[st] = { status: (e as FrameError).code === 'E_CANCELLED' ? 'cancelled' : 'failed', hash: undefined, ms: Date.now() - t0, error: (e as Error).message };
      pr.history.push({ at: now(), event: `${st} failed: ${(e as Error).message}`.slice(0, 300) });
      await save();
      throw e;
    }
    if (st === 'intelligence') intelHash = h;
    if (st !== 'brief' && st !== 'strategy') upstream = h;
    await save();
  }
  if (analysis) pr.routes = routesFor(pr, analysis, words.length, { approx, unverified, analysisCached });
  pr.report = report(pr);
  await save();
  return { ...(await view(pr, ctx.detail, inp.section)), recomputed };
  }

  async function runStage(st: Stage): Promise<Record<string, unknown>> {
    const a = analysis!;
    const ov = pr.overrides[st];
    const applyOps = async (ops: Record<string, unknown>[], note: string) => {
      const base = ov?.ops ?? ops;
      const final = ov?.append?.length ? [...base, ...ov.append] : base;
      if (!final.length) return { ops: 0, rev: (await p.manifest()).head };
      const r = await api.edit(ctx, { ops: final, note: `production ${pr.id}: ${note}` }) as { rev: number; did?: string[] };
      return { ops: final.length, rev: r.rev, did: r.did };
    };
    switch (st) {
      case 'ingest': { const as = await p.asset(pr.asset); return { asset: as.id, dur: as.dur, audio: as.audio, transcript: !!as.tr }; }
      case 'intelligence': return { shots: a.observed.shots.length, transitions: a.observed.transitions?.length ?? 0, moments: a.inferred.moments.length, semantic: a.capabilities.semantic?.status ?? 'not requested', ...(a.inferred.gestureCues?.length && { gestureCues: a.inferred.gestureCues }), words: words.length, transcriptApprox: approx };
      case 'brief': { const task = BRIEF_TASKS.includes(pr.genre as never) ? pr.genre as never : 'generic'; const b = editingBrief(a, task, words as never, 6); return { keys: Object.keys(b), size: JSON.stringify(b).length }; }
      case 'strategy': {
        if (pr.reference) {
          const refAsset = await p.asset(pr.reference);
          const sFile = p.cachePath('ref', hashOf({ kind: 'reference-style-v1', media: refAsset.hash, maxSeconds: 120 }) + '.json');
          const cachedStyle = await readJsonOr<StyleProfile | undefined>(sFile, undefined);
          if (cachedStyle) pr.style = cachedStyle;
          else {
            const ra = (await api.footageAnalysis(p, { asset: pr.reference, faces: true, ocr: true, maxSeconds: 120, semantic: inp.semantic })).analysis;
            pr.style = styleFromAnalysis(ra, await colourStats(refAsset.path, 120), await extractReferencePalette(refAsset.path, 120));
            await writeJson(sFile, pr.style, false);
          }
        }
        const lib = (await api.readLibrary(p)).entries;
        // Recommendable visuals & library audio: declared or verified licences only (Phase 6 rule).
        const assetTerms = lib.filter((e) => e.licence?.status !== 'unknown').flatMap((e) => [...e.tags, ...(e.modelTags ?? []), ...(e.title ? e.title.split(/\s+/) : [])]);
        const music = [
          ...(await p.assets()).filter((x) => x.kind === 'audio' && x.id !== pr.asset).map((x) => ({ id: x.id, tags: [x.name] })),
          ...lib.filter((e) => e.kind === 'audio' && e.licence.status !== 'unknown').map((e) => ({ id: `library:${e.id}`, tags: e.tags, ...(e.audio && { audio: e.audio }) })),
        ];
        // Phase 11: segment-level understanding and opportunities, merged with optional external frame.understanding/1.
        const capFlag = typeof pr.constraints.captions === 'boolean'
          ? pr.constraints.captions
          : typeof pr.constraints.captions === 'object' && pr.constraints.captions !== null
            ? (pr.constraints.captions.burn ?? (pr.constraints.captions.style === 'none' ? false : undefined))
            : undefined;
        const understandingOpts = { product: pr.constraints.product, captions: capFlag, genre: pr.genre, ...(pr.constraints.glossary && { glossary: pr.constraints.glossary }), ...(pr.goal && { goal: pr.goal }) };
        pr.sourceUnderstanding = understandSources(analyses, wordsBy, lib, understandingOpts);
        // Model conclusions re-derive opportunities cleanly per source so multi-source edits stay source-scoped.
        const rederive = (lib0: typeof lib) => {
          const fallbackProducts = understand(words, a, lib0, understandingOpts).products;
          return (segs: Segment[]): Opportunity[] => {
            if (!pr.assets?.length) {
              return discoverOpportunities(segs, a, lib0, { products: fallbackProducts, ...(capFlag !== undefined && { captions: capFlag }), genre: pr.genre }).opportunities;
            }
            const bySrc = new Map<string, Segment[]>();
            for (const g of segs) {
              const sid = g.source ?? pr.asset;
              const arr = bySrc.get(sid) ?? [];
              arr.push(g);
              bySrc.set(sid, arr);
            }
            const out: Opportunity[] = [];
            for (const [sid, sSegs] of bySrc) {
              const sa = analyses.get(sid) ?? a;
              const sWords = wordsBy[sid] ?? [];
              const prods = understand(sWords, sa, lib0, understandingOpts).products;
              const ops = discoverOpportunities(sSegs, sa, lib0, { products: prods, ...(capFlag !== undefined && { captions: capFlag }), genre: pr.genre }).opportunities;
              for (const op of ops) out.push({ ...op, source: op.source ?? sid });
            }
            return out;
          };
        };
        let understanding = mergeUnderstanding(pr.assets ? combinedUnderstanding(pr.sourceUnderstanding) : understand(words, a, lib, understandingOpts), pr.externalUnderstanding, rederive(lib));
        // Phase 13: visual requirements; authorized browser capture fills open genuine needs automatically.
        const auth = authFrom((pr.constraints as { capture?: unknown }).capture);
        const browser = auth ? await capability() : { available: false, why: 'no capture authorization (constraints.capture.hosts)' };
        let reqs = requirementsFrom(understanding.opportunities, pr.acquisition, { production: pr.id, browser, ...(auth && { capture: auth }) });
        let captured = 0;
        for (const r of reqs.filter((x) => x.status === 'open' && x.providers.some((v) => v.name === 'browser-capture' && v.available))) {
          const c = await captureFor(r, auth!, path.join(p.root, '.tmep', 'acquired'));
          const res: { ok: true; id: string } | { ok: false; why: string[] } = c.file ? await admit(r, c.file, 'browser', 'captured', c.meta) : { ok: false, why: [c.why ?? 'capture failed'] };
          r.attempts.push({ at: now(), via: 'browser-capture', result: res.ok ? `acquired ${res.id}` : res.why.join('; ') });
          if (res.ok) captured++;
        }
        if (captured) {
          const lib2 = (await api.readLibrary(p)).entries;
          pr.sourceUnderstanding = understandSources(analyses, wordsBy, lib2, understandingOpts);
          understanding = mergeUnderstanding(pr.assets ? combinedUnderstanding(pr.sourceUnderstanding) : understand(words, a, lib2, understandingOpts), pr.externalUnderstanding, rederive(lib2));
          const prevAcq: Acquisition = { requirements: reqs, updated: now() };
          reqs = requirementsFrom(understanding.opportunities, prevAcq, { production: pr.id, browser, ...(auth && { capture: auth }) });
          for (const r of reqs) if (r.status === 'satisfied' && prevAcq.requirements.find((x) => x.id === r.id)?.attempts.some((t) => t.result.startsWith('acquired'))) r.status = 'acquired';
          libSigV = await libSig();
        }
        pr.acquisition = { requirements: reqs, updated: now() };
        // #58: visual storytelling research per segment, recomputed with the understanding (and the library).
        pr.visualBriefs = visualStory(understanding, (await api.readLibrary(p)).entries);
        if (pr.assets) {
          // Phase 15: the long-form plan over all sources (index, sync, takes, chapters, narrative order, strategies).
          const ch = (pr.constraints as { chapters?: { drop?: string[]; order?: string[] } }).chapters ?? {};
          const lf = await buildLongform(p, { assets: pr.assets, analyses, words: wordsBy, ...(ch.drop && { drop: ch.drop }), ...(ch.order && { order: ch.order }) });
          pr.longform = lf.plan; pr.longformOps = { keep: lf.keep };
        }
        // A director's named structure (e.g. "cold-open") selects among the story candidates; top-level artDirection merges cleanly over defaults.
        const dirNamed = typeof pr.direction?.structure === 'string' ? { structure: pr.direction.structure } : {};
        const dirArt = pr.direction?.artDirection;
        const mergedDesign = (pr.constraints.design || dirArt)
          ? {
              ...pr.constraints.design,
              ...(dirArt?.profile && { profile: dirArt.profile }),
              ...(dirArt?.accent && { accent: dirArt.accent }),
              ...(dirArt?.accent2 && { accent2: dirArt.accent2 }),
              ...(dirArt?.panel && { panel: dirArt.panel }),
              ...(dirArt?.panelEnd && { panelEnd: dirArt.panelEnd }),
              ...(dirArt?.text && { text: dirArt.text }),
              ...(dirArt?.muted && { muted: dirArt.muted }),
              ...(dirArt?.plate && { plate: dirArt.plate }),
              ...(dirArt?.rule && { rule: dirArt.rule }),
              ...(dirArt?.captionStyle && { captionStyle: dirArt.captionStyle }),
              ...(dirArt?.surfacePreference && { surfacePreference: dirArt.surfacePreference }),
              ...(dirArt?.actRhythm && { actRhythm: dirArt.actRhythm }),
              ...((pr.constraints.design?.fonts || dirArt?.fonts) && { fonts: { ...pr.constraints.design?.fonts, ...dirArt?.fonts } }),
            }
          : undefined;
        pr.strategy = direct({ genre: pr.genre, goal: pr.goal, constraints: { ...pr.constraints, ...dirNamed, ...(mergedDesign && { design: mergedDesign }) } }, a, words, { transcriptApprox: approx, transcriptUnverified: unverified, reference: pr.style, assetTerms, music, understanding, guide: await readGuide(p.root) });
        // Duration-weighted multi-source captionBand vote when multiple video sources exist.
        if (pr.assets && pr.assets.length > 1) {
          let upperSec = 0, lowerSec = 0;
          for (const sid of pr.assets) {
            const sa = analyses.get(sid);
            if (!sa) continue;
            const band = captionBand(sa);
            if (band === 'upper') upperSec += sa.asset.dur; else lowerSec += sa.asset.dur;
          }
          if (upperSec > lowerSec) pr.strategy.captions.position = 'upper';
        }
        return { decisions: pr.strategy.decisions.length, open: pr.strategy.open };
      }
      case 'roughcut': {
        const s = pr.strategy!;
        // Scene validation runs before fine-editing. Apply the selected caption policy now so a
        // declined/default caption track cannot invalidate a composition on its way to that stage.
        const dirCap = pr.direction?.captions;
        const fixesAll = [...(pr.constraints.fixes ?? []), ...(pr.direction?.fixes ?? [])];
        const fixOpsList = fixesAll.map(([find, replace]) => ({ op: 'fix', find, replace }));
        const captionSetup = buildCaptionOp(s, dirCap, await autoEmphasisTerms(), 'roughcut');
        if ((await p.manifest()).head === 0 || !(await p.timeline().catch(() => undefined))) await api.edit(ctx, { ratio: s.ratio as never, ops: [] }).catch(() => undefined);
        const dirStruct = Array.isArray(pr.direction?.structure) && pr.direction.structure.length ? pr.direction.structure : undefined;
        if (dirStruct) {
          // Compile explicit director sentence-order array into contiguous keep segments (with optional holds).
          const lib = (await api.readLibrary(p)).entries;
          const wb = (pr.assets ? wordsBy : { [pr.asset]: words }) as Record<string, { w: string; s: number; e: number }[]>;
          const segMap = new Map(sentenceSegments(wb).map((seg) => [seg.id, seg]));
          const assetDur = new Map((await p.assets()).map((x) => [x.id, x.dur]));
          const chunks: { src: string; range: [number, number]; hold: number }[] = [];
          for (const item of dirStruct) {
            const sid = typeof item === 'string' ? item : item.sentence;
            const hold = typeof item === 'object' && item.hold !== undefined ? item.hold : 0;
            const seg = segMap.get(sid);
            if (!seg) throw new FrameError('E_ANCHOR', `direction.structure sentence ${sid} not found`, 'see action:"status", section:"script" for valid "<src>:<n>" ids');
            const maxDur = assetDur.get(seg.src) ?? analyses.get(seg.src)?.asset.dur ?? 3600;
            const t0 = Math.max(0, Math.round((seg.s0 - 0.12) * 1000) / 1000);
            const t1 = Math.min(maxDur, Math.round((seg.s1 + 0.15 + hold) * 1000) / 1000);
            const prev = chunks[chunks.length - 1];
            if (prev && prev.src === seg.src && prev.hold === 0 && t0 >= prev.range[0] && t0 <= prev.range[1] + 0.08) {
              prev.range = [prev.range[0], Math.max(prev.range[1], t1)];
              prev.hold = hold;
            } else chunks.push({ src: seg.src, range: [t0, t1], hold });
          }
          const keepOps = chunks.map((ch, idx) => ({ op: 'keep', src: ch.src, ranges: [ch.range], ...(idx > 0 && { append: true }) }));
          const prevTl = await p.timeline().catch(() => undefined);
          const clear = prevTl ? [...prevTl.broll, ...prevTl.gfx, ...prevTl.sfx, ...(prevTl.scenes ?? [])].map((x) => ({ op: 'remove', id: x.id })) : [];
          const res = await applyOps([{ op: 'format', ratio: s.ratio }, ...keepOps, ...clear, captionSetup, ...fixOpsList], 'director structure rough cut');
          if (pr.assets) {
            pr.plan = creativeSourcePlan(await p.timeline(), analyses, wordsBy, pr.sourceUnderstanding ?? {}, s, lib, (await p.manifest()).head, pr.genre);
          } else {
            pr.plan = buildPlan({ ...(s.understanding && { opportunities: s.understanding.opportunities, segments: s.understanding.segments }), framing: s.framing, zooms: s.zooms.allowed, ...(s.design && { design: s.design }), asset: pr.asset, dur: a.asset.dur, analysis: a, words: words as never, library: lib, ratio: s.ratio, task: pr.genre, baseRev: (await p.manifest()).head, pause: s.pacing.removePausesOver, pad: s.pacing.padding, tight: s.pacing.tightPause, ...(s.graphics.perMinute !== undefined && { graphicsPerMinute: s.graphics.perMinute }), env: (await api.envelopesFor(p, [pr.asset]))[pr.asset] });
            pr.plan.items = pr.plan.items.map((i) => ['audio', 'colour', 'reframe'].includes(i.kind) ? { ...i, source: pr.asset } : i);
            const retain = pr.plan.items.find((i) => i.kind === 'retain')!;
            const keptRanges = chunks.filter((c) => c.src === pr.asset).map((c) => c.range);
            retain.ops[0]!.ranges = keptRanges.length ? keptRanges : [[0, 0]];
          }
          const total = chunks.reduce((x, ch) => x + ch.range[1] - ch.range[0], 0);
          return { ...res, sentences: dirStruct.length, ranges: keepOps.length, seconds: Math.round(total * 10) / 10, structure: 'director' };
        }
        if (pr.longform && pr.longformOps) {
          // Phase 15: the multi-source rough cut — chapters in narrative order, honouring constraints.keep (non-speech)
          // and scaling chapter durations down proportionally when constraints.target is smaller than combined source length.
          const prevTl0 = await p.timeline().catch(() => undefined);
          const clear0 = prevTl0 ? [...prevTl0.broll, ...prevTl0.gfx, ...prevTl0.sfx, ...(prevTl0.scenes ?? [])].map((x) => ({ op: 'remove', id: x.id })) : [];
          if (!pr.longformOps.keep.length) throw new FrameError('E_STATE', 'the long-form plan keeps nothing', 'check section:"chapters" and constraints.chapters');
          const hasAnyWords = Object.values(wordsBy).some((ws) => ws.length > 0);
          let opsKeep = pr.longformOps.keep.map((k) => ({
            ...k,
            ranges: ((k.ranges as [number, number][]) ?? []).map(([a, b]) => [a, b] as [number, number]),
          }));
          if (!hasAnyWords && pr.constraints.keep?.length) {
            opsKeep = opsKeep.map((op) => {
              const clipped: [number, number][] = [];
              for (const [ka, kb] of pr.constraints.keep!) {
                for (const [ra, rb] of op.ranges) {
                  const s0 = Math.max(ra, ka), e0 = Math.min(rb, kb);
                  if (e0 - s0 > 0.2) clipped.push([r2(s0), r2(e0)]);
                }
              }
              return { ...op, ranges: clipped.length ? clipped : op.ranges };
            });
          }
          const spanSum = (rs: [number, number][]) => rs.reduce((acc, [a, b]) => acc + Math.max(0, b - a), 0);
          const totalKeepDur = opsKeep.reduce((acc, op) => acc + spanSum(op.ranges), 0);
          if (pr.constraints.target && pr.constraints.target > 0 && totalKeepDur > pr.constraints.target + 0.05) {
            const targetTotal = pr.constraints.target;
            const scale = targetTotal / totalKeepDur;
            opsKeep = opsKeep.map((op) => {
              const want = Math.max(0.5, spanSum(op.ranges) * scale);
              let left = want;
              const nextRanges: [number, number][] = [];
              for (const [ra, rb] of op.ranges) {
                if (left <= 0.1) break;
                const take = Math.min(rb - ra, left);
                if (take > 0.2) {
                  nextRanges.push([r2(ra), r2(ra + take)]);
                  left -= take;
                }
              }
              return { ...op, ranges: nextRanges.length ? nextRanges : [[op.ranges[0]![0], r2(op.ranges[0]![0] + Math.min(want, 0.5))]] };
            });
          }
          opsKeep = opsKeep.map((op, idx) => ({ ...op, append: idx > 0 }));
          let res = await applyOps([{ op: 'format', ratio: s.ratio }, ...opsKeep, ...clear0, captionSetup, ...fixOpsList], 'multi-source rough cut');
          const tl1 = await p.timeline();
          const cut = pr.longform.cutaways.flatMap((c) => { const t = srcTimeOnTimeline(tl1, c.at.src, c.at.t); return t === undefined ? [] : [{ op: 'broll', src: c.from, at: Math.round(t * 1000) / 1000, d: c.d, in: c.in, fit: 'cover' }]; });
          if (cut.length) res = await applyOps(cut, 'synced cutaways');
          const total = layout(tl1).reduce((m, q) => Math.max(m, q.start + q.dur), 0);
          pr.plan = creativeSourcePlan(await p.timeline(), analyses, wordsBy, pr.sourceUnderstanding ?? {}, s, (await api.readLibrary(p)).entries, (await p.manifest()).head, pr.genre);
          return { ...res, sources: pr.assets!.length, chapters: pr.longform.chapters.length, cutaways: cut.length, seconds: Math.round(total * 10) / 10 };
        }
        const lib = (await api.readLibrary(p)).entries;
        pr.plan = buildPlan({ ...(s.understanding && { opportunities: s.understanding.opportunities, segments: s.understanding.segments }), framing: s.framing, zooms: s.zooms.allowed, ...(s.design && { design: s.design }), asset: pr.asset, dur: a.asset.dur, analysis: a, words: words as never, library: lib, ratio: s.ratio, task: pr.genre, baseRev: (await p.manifest()).head, pause: s.pacing.removePausesOver, pad: s.pacing.padding, tight: s.pacing.tightPause, ...(s.graphics.perMinute !== undefined && { graphicsPerMinute: s.graphics.perMinute }), env: (await api.envelopesFor(p, [pr.asset]))[pr.asset] });
        pr.plan.items = pr.plan.items.map((i) => ['audio', 'colour', 'reframe'].includes(i.kind) ? { ...i, source: pr.asset } : i);
        const retain = pr.plan.items.find((i) => i.kind === 'retain')!;
        // Phase 8: the Director's chosen structure (cleaned speech, possibly hook-first) replaces plain pause removal.
        const story = s.story?.ranges.length ? s.story : undefined;
        const fit = story ? ((REORDERED as readonly string[]).includes(story.structure) ? { ranges: story.ranges, dropped: 0 } : fitRanges(story.ranges, words, pr.constraints, a.inferred.moments)) : fitRanges(retain.ops[0]!.ranges as [number, number][], words, pr.constraints, a.inferred.moments);
        let finalRanges: [number, number][] = fit.ranges.map(([a0, b0]) => [a0, b0]);
        if (pr.constraints.keep?.length) {
          const clipped: [number, number][] = [];
          for (const [ka, kb] of pr.constraints.keep) {
            for (const [ra, rb] of finalRanges) {
              const s0 = Math.max(ra, ka), e0 = Math.min(rb, kb);
              if (e0 - s0 > 0.2) clipped.push([r2(s0), r2(e0)]);
            }
          }
          if (clipped.length) finalRanges = clipped;
        }
        const fitSum = (rs: [number, number][]) => rs.reduce((acc, [u, v]) => acc + Math.max(0, v - u), 0);
        if (pr.constraints.target && pr.constraints.target > 0 && fitSum(finalRanges) > pr.constraints.target + 0.05) {
          let left = pr.constraints.target;
          const capped: [number, number][] = [];
          for (const [ra, rb] of finalRanges) {
            if (left <= 0.1) break;
            let e0 = Math.min(rb, ra + left);
            const midWord = words.find((w) => w.s > ra + 0.2 && w.s < e0 - 0.02 && w.e > e0 + 0.02);
            if (midWord && midWord.s - ra >= 0.5) e0 = midWord.s - 0.01;
            const take = e0 - ra;
            if (take > 0.2) { capped.push([r2(ra), r2(e0)]); left -= take; }
          }
          if (capped.length) finalRanges = capped;
        }
        fit.ranges = finalRanges;
        retain.ops[0]!.ranges = fit.ranges;
        // A production starts from its own rough cut: overlays left by an earlier production in this project are removed.
        const prevTl = await p.timeline().catch(() => undefined);
        const clear = prevTl ? [...prevTl.broll, ...prevTl.gfx, ...prevTl.sfx, ...(prevTl.scenes ?? [])].map((x) => ({ op: 'remove', id: x.id })) : [];
        const res = await applyOps([{ op: 'format', ratio: s.ratio }, ...retain.ops, ...clear, captionSetup, ...fixOpsList], 'rough cut');
        return { ...res, ranges: fit.ranges.length, seconds: Math.round(fit.ranges.reduce((x, [u, v]) => x + v - u, 0) * 10) / 10, droppedSentences: fit.dropped + (story?.dropped ?? 0), ...((fit as { beats?: unknown[] }).beats?.length && { beats: (fit as { beats?: unknown[] }).beats }), ...(story && { structure: story.structure }) };
      }
      case 'assets': case 'motion': case 'fine': case 'finish': {
        const s = pr.strategy!, plan = pr.plan!;
        const minutes = ((plan.items.find((i) => i.kind === 'retain')!.ops[0]!.ranges as [number, number][]).reduce((x, [u, v]) => x + v - u, 0)) / 60;
        let items = itemsFor(st, plan, s, minutes).filter((i) => !(ov?.drop ?? []).includes(i.id));
        const lib = (await api.readLibrary(p)).entries;
        const imported = new Map<string, string>();
        const refs = (v: unknown): string[] => (typeof v === 'string' ? (v.startsWith('library:') ? [v.slice(8)] : []) : Array.isArray(v) ? v.flatMap(refs) : v && typeof v === 'object' ? Object.values(v).flatMap(refs) : []);
        for (const it of items) for (const ref of it.ops.flatMap(refs)) if (!imported.has(ref)) { const v = `library:${ref}`;
          const e = lib.find((x) => x.id === v.slice(8));
          if (e) imported.set(e.id, ((await api.importMedia(ctx, { paths: [e.file] })) as { assets: { id: string }[] }).assets[0]!.id);
        }
        const ranges = plan.items.find((i) => i.kind === 'retain')!.ops[0]!.ranges as [number, number][];
        const { ops: planned, skipped } = compilePlan({ ...plan, items }, (id) => imported.get(id) ?? id, { ranges, timeline: await p.timeline() });
        let ops = planned;
        // Creative direction: the director's beats replace (or, where they overlap, take precedence over) heuristic visuals.
        let directed: Awaited<ReturnType<typeof compileDirection>> | undefined;
        if (pr.direction && (st === 'assets' || st === 'motion' || st === 'fine')) {
          const tl0 = await p.timeline();
          const wb = (pr.assets ? wordsBy : { [pr.asset]: words }) as Record<string, { w: string; s: number; e: number }[]>;
          const assetMap = new Map((await p.assets()).map((x) => [x.id, x]));
          // Extract and cache tempo/beat grid if a music asset is attached by the direction or strategy.
          const musicBeatRef = pr.direction.beats.find((b) => b.kind === 'music' && b.asset)?.asset;
          const musicRefId = musicBeatRef ?? s.audio.music ?? tl0.music?.src;
          let musicBeats: { beats: number[]; downbeats: number[] } | undefined;
          if (musicRefId) {
            const cleanRef = musicRefId.replace(/^library:/, '');
            const libMusic = lib.find((e) => e.id === cleanRef);
            const projMusic = assetMap.get(cleanRef);
            const mPath = libMusic?.file ?? projMusic?.path;
            const mHash = libMusic?.sha256 ?? projMusic?.hash;
            if (mPath && mHash) {
              const bf = p.cachePath('an', `${mHash}-beats.json`);
              const cachedGrid = await readJsonOr<{ beats: number[]; downbeats: number[] } | undefined>(bf, undefined);
              if (cachedGrid?.beats?.length) musicBeats = cachedGrid;
              else {
                const bg = await beatGrid((await ffmpegInfo()).ffmpeg, mPath).catch(() => undefined);
                if (bg) {
                  await writeJson(bf, bg, false);
                  if (bg.beats.length) musicBeats = { beats: bg.beats, downbeats: bg.downbeats };
                }
              }
            }
          }
          directed = await compileDirection(pr.direction, {
            tl: tl0, words: timelineWords(tl0, wb as never), wordsBy: wb, ratio: s.ratio, captionPos: s.captions.position as never, ...(s.design && { design: s.design }), zooms: s.zooms.allowed,
            ...(musicBeats && { musicBeats }),
            analyses: pr.assets ? analyses : new Map([[pr.asset, a]]), library: lib, assets: assetMap,
            importLibrary: async (id) => { if (!imported.has(id)) { const e = lib.find((x) => x.id === id)!; imported.set(id, ((await api.importMedia(ctx, { paths: [e.file] })) as { assets: { id: string }[] }).assets[0]!.id); } return imported.get(id)!; },
          });
          if (st !== 'fine') {
            const covered = (o: Record<string, unknown>) => { const sp = opSpan(o); return !!sp && (pr.direction!.mode === 'replace' || directed!.spans.some(([x, y]) => sp[0] < y && sp[1] > x)); };
            ops = ops.filter((o) => !covered(o));
            if (st === 'motion') {
              ops.push(...directed.ops);
              pr.directionResults = directed.results;
              const needBeats = directed.results.filter((r) => r.need);
              const existing = pr.acquisition?.requirements ?? [];
              const prevOther = existing.filter((x) => !x.id.startsWith('r-dir-'));
              if (needBeats.length || existing.some((x) => x.id.startsWith('r-dir-'))) {
                const auth = authFrom((pr.constraints as { capture?: unknown }).capture);
                const browser = auth ? await capability() : { available: false, why: 'no capture authorization (constraints.capture.hosts)' };
                const dirReqs: Requirement[] = needBeats.map((r) => {
                  const n = r.need!;
                  const reqId = `r-dir-${r.id}`;
                  const old = existing.find((x) => x.id === reqId);
                  const parts = n.query.split(/\s+/).filter(Boolean).slice(0, 6);
                  const url = auth?.urls?.[reqId] ?? auth?.urls?.['*'];
                  const call = `video_plan {mode:"produce", action:"fulfill", id:"${pr.id}", requirement:"${reqId}", path:"<capture.png|.mp4>"}`;
                  return {
                    id: reqId, opportunity: r.id, source: 'director', at: r.at ?? [0, 3], priority: 'essential',
                    describe: n.describe, parts, genuine: n.genuine, treatment: r.kind,
                    status: old?.status ?? 'open', ...(old?.asset && { asset: old.asset }),
                    providers: [
                      { name: 'library', available: true, why: 'no matching asset in library yet' },
                      { name: 'browser-capture', available: browser.available && !!url && !!auth?.hosts.length, why: !browser.available ? browser.why : !url ? 'no authorized URL (constraints.capture.urls)' : `authorized: ${new URL(url).hostname}` },
                      { name: 'agent', available: true, why: 'an agent with screenshot or screen-recording tools can fulfill it' },
                      { name: 'user', available: true, why: 'the user can supply a capture' },
                      { name: 'stock', available: !n.genuine, why: n.genuine ? 'genuine interface required' : 'illustrative stock allowed' },
                      { name: 'generation', available: !n.genuine, why: n.genuine ? 'genuine interface required' : 'illustrative media allowed' },
                    ],
                    attempts: old?.attempts ?? [],
                    instructions: `Fulfill director beat ${r.id} (${r.kind}): ${n.describe}. Call ${call}`,
                  };
                });
                const resolvedOld = existing.filter((x) => x.id.startsWith('r-dir-') && !needBeats.some((r) => `r-dir-${r.id}` === x.id) && (x.status === 'acquired' || directed!.results.some((r) => `r-dir-${r.id}` === x.id && r.ok))).map((x) => ({ ...x, status: x.status === 'acquired' ? 'acquired' as const : 'satisfied' as const }));
                pr.acquisition = { requirements: [...prevOther, ...dirReqs, ...resolvedOld], updated: now() };
              }
            }
          }
        }
        if (st === 'motion' && s.design?.brand?.logo && s.graphics.allowed !== false && !pr.constraints.minimal && !ops.some((o) => o.op === 'scene' && ((o.spec as { layers?: { id?: string }[] })?.layers ?? []).some((l) => l.id === 'brand-logo'))) {
          const tl0 = await p.timeline();
          const allAssets = await p.assets();
          const cleanLogo = s.design.brand.logo.replace(/^library:/, '');
          let logoAsset = allAssets.find((x) => x.id === cleanLogo && x.kind === 'image');
          if (!logoAsset) {
            const libLogo = (await api.readLibrary(p)).entries.find((e) => e.id === cleanLogo && e.kind === 'image');
            if (libLogo) {
              const imp = (await api.importMedia(ctx, { paths: [libLogo.file] })) as { assets: { id: string }[] };
              const impId = imp.assets[0]?.id;
              if (impId) logoAsset = (await p.assets()).find((x) => x.id === impId && x.kind === 'image');
            }
          }
          if (logoAsset) {
            const totalDur = layout(tl0).reduce((m, q) => Math.max(m, q.start + q.dur), 0);
            if (totalDur > 0.6) {
              const [W, H] = [tl0.settings.w, tl0.settings.h];
              const portrait = H > W;
              const asp = logoAsset.w && logoAsset.h ? logoAsset.w / logoAsset.h : 1;
              const wLogo = portrait ? 0.11 : 0.07;
              const hLogo = Math.min(0.14, (wLogo * W) / asp / H);
              const presX = a.inferred.presenter?.x ?? 0.5;
              const lx = presX <= 0.52 ? 1 - (portrait ? 0.14 : 0.08) - wLogo / 2 : (portrait ? 0.08 : 0.06) + wLogo / 2;
              const ly = s.captions.position === 'upper' ? 0.72 : (portrait ? 0.12 : 0.09);
              ops.push({
                op: 'scene',
                spec: {
                  v: 1,
                  at: 0,
                  duration: Math.round(Math.max(0.5, totalDur - 0.1) * 100) / 100,
                  z: 5,
                  layers: [{
                    id: 'brand-logo',
                    kind: 'image',
                    asset: logoAsset.id,
                    x: Math.round(lx * 1000) / 1000,
                    y: ly,
                    w: wLogo,
                    h: Math.round(hLogo * 1000) / 1000,
                    fit: 'contain',
                    overlap: true,
                    keys: [{ t: 0, o: 0 }, { t: 0.35, o: 0.78, e: 'out' }],
                  }],
                },
              });
            }
          }
        }
        if (st === 'motion' && s.sfx?.allowed) {
          // Phase 14: a cue only where it serves the entrance without masking speech, exactly on the visual entrance.
          const tl0 = await p.timeline();
          const tlw = timelineWords(tl0, (pr.assets ? wordsBy : { [pr.asset]: words }) as never);
          const quiet = (s.understanding?.opportunities ?? []).filter((x) => x.kind === 'preserve').flatMap((x) => { const a0 = x.source && pr.assets ? srcTimeOnTimeline(tl0, x.source, x.at[0]) : mapToTimeline(ranges, x.at[0]), a1 = x.source && pr.assets ? srcTimeOnTimeline(tl0, x.source, x.at[1] - 0.001) : mapToTimeline(ranges, x.at[1]); return a0 !== undefined && a1 !== undefined ? [[a0, a1] as [number, number]] : []; });
          const entrances = ops.flatMap((o, k) => o.op === 'gfx' && typeof o.at === 'number' ? [{ t: o.at, id: `gfx#${k}` }] : o.op === 'scene' && typeof (o.spec as { at?: unknown })?.at === 'number' ? [{ t: (o.spec as { at: number }).at, id: `scene#${k}` }] : []);
          const sc = soundCues(entrances, tlw, { kind: s.sfx.kind ?? 'pop', quiet });
          for (const c of sc.cues) ops.push({ op: 'sfx', kind: c.kind, at: c.at, vol: c.vol });
          pr.temporal = { ...(pr.temporal ?? { boundaries: [], transitions: [] }), cues: sc.cues, cueSkips: sc.skipped };
        }
        if (st === 'fine') {
          // Phase 14 + Phase 19 (#115): every clip boundary of the edit is described from shared evidence and given
          // the treatment that evidence motivates (including verified feature-aligned match cuts; unsuitable pairs abstain).
          const tl0 = await p.timeline();
          const placed0 = layout(tl0);
          const bs = boundaryRecords(placed0, pr.assets ? analyses : new Map([[pr.asset, a]]), pr.assets ? wordsBy : { [pr.asset]: words });
          const matchCuts: Record<string, MatchCutAnalysis> = {};
          if (pr.constraints.transitions !== false && pr.constraints.zooms !== false && bs.length <= 16) {
            const ffBin = (await ffmpegInfo()).ffmpeg;
            const assetsMap = new Map((await p.assets()).map((x) => [x.id, x]));
            for (const b of bs) {
              if (b.role === 'jump-cut' || b.role === 'continuity' || b.speechAcross) continue;
              const qA = placed0.find((q) => q.clip.id === b.from)?.clip;
              const qB = placed0.find((q) => q.clip.id === b.to)?.clip;
              const aA = qA ? assetsMap.get(qA.src) : undefined;
              const aB = qB ? assetsMap.get(qB.src) : undefined;
              if (!qA || !qB || !aA || !aB || aA.kind !== 'video' || aB.kind !== 'video') continue;
              const mc = await analyzeMatchCut(ffBin, aA.path, qA.out, aB.path, qB.in, {
                ...(aA.w && aA.h && { srcSizeA: { w: aA.w, h: aA.h } }),
                ...(aB.w && aB.h && { srcSizeB: { w: aB.w, h: aB.h } }),
                outSize: { w: tl0.settings.w, h: tl0.settings.h },
              }).catch(() => undefined);
              if (mc) matchCuts[`${b.from}->${b.to}`] = mc;
            }
          }
          const ds = decideTransitions(bs, { visual: pr.constraints.transitions !== false, preferDissolve: pr.genre === 'cinematic', matchCuts });
          // The director's transitions stand: automatic decisions never overwrite a cut the director treated.
          const mine = new Set(directed?.transitionClips ?? []);
          for (const d of ds) if (pr.direction?.transitions !== 'director' && !d.ops.some((o) => mine.has(String(o.clip)))) ops.push(...d.ops);
          pr.temporal = { ...(pr.temporal ?? { cues: [], cueSkips: [] }), boundaries: bs, transitions: ds };
        }
        const cameraMode = pr.direction?.camera ?? pr.constraints.camera;
        if (st === 'fine' && cameraMode === 'fixed') {
          for (let k = ops.length - 1; k >= 0; k--) {
            const o = ops[k]!;
            if (o.op === 'punch' || o.op === 'zoom' || (o.op === 'frame' && Number(o.base ?? 1) > 1.001)) ops.splice(k, 1);
          }
        } else if (st === 'motion' && cameraMode === 'fixed') {
          for (let k = ops.length - 1; k >= 0; k--) {
            const o = ops[k]!;
            if (o.op === 'frame' && Number(o.base ?? 1) > 1.001) ops.splice(k, 1);
          }
        }
        if (st === 'fine' && s.zooms.allowed && cameraMode === 'motivated') {
          // #102: motivated camera moves replace the punch-in schedule.
          for (let k = ops.length - 1; k >= 0; k--) if (ops[k]!.op === 'punch') ops.splice(k, 1);
          const tl0 = await p.timeline();
          const placed0 = layout(tl0);
          const srcWords = pr.assets ? wordsBy : { [pr.asset]: words };
          const tlw = timelineWords(tl0, srcWords as never);
          const segs = (s.understanding?.segments ?? []).flatMap((g) => {
            const src = (g as { source?: string }).source ?? pr.asset;
            const ws = tlw.filter((w) => w.src === src && (srcWords as Record<string, { s: number }[]>)[src]?.[w.i] && (srcWords as Record<string, { s: number }[]>)[src]![w.i]!.s >= g.t0 - 0.01 && (srcWords as Record<string, { s: number }[]>)[src]![w.i]!.s <= g.t1 + 0.01);
            if (!ws.length) return [];
            const preserve = (s.understanding?.opportunities ?? []).some((o) => o.kind === 'preserve' && o.at[0] < g.t1 && o.at[1] > g.t0);
            const key = ['hook', 'proof', 'claim'].includes(g.purpose.label) || !!g.meaning?.emphasis?.length;
            return [{ t0: ws[0]!.s, t1: ws.at(-1)!.e, purpose: g.purpose.label, key, restraint: !!g.meaning?.restraint || preserve, screen: g.visible.showsScreen, ...(g.meaning?.takeaway && { why: `${g.purpose.label}: ${g.meaning.takeaway}` }) }];
          }).sort((x, y) => x.t0 - y.t0);
          const busy = (tl0.scenes ?? []).flatMap((sc) => typeof sc.spec.at === 'number' ? [[sc.spec.at, sc.spec.at + sc.spec.duration] as [number, number]] : []);
          const pres = a.inferred.presenter;
          const focus = pres ? { x: Math.round((pres.x + pres.w / 2) * 1000) / 1000, y: Math.round((s.framing.eyeline ?? pres.y + pres.h * 0.3) * 1000) / 1000 } : undefined;
          const srcAsset = await p.asset(pr.asset);
          const clipAssets = new Map<string, { w?: number; h?: number }>();
          for (const q of placed0) if (!clipAssets.has(q.clip.src)) clipAssets.set(q.clip.src, await p.asset(q.clip.src));
          const plan = planCamera(segs, { maxScale: maxCameraScale(srcAsset, tl0.settings), busy, perMinute: Math.max(2, s.zooms.perMinute), ...(focus && { focus }) });
          ops.push(...cameraOps(plan, placed0, (f, c) => frameFocus(f, c, clipAssets.get(c.src) ?? srcAsset, tl0.settings)));
          pr.camera = plan;
        }
        if (st === 'fine') {
          const dirCap = pr.direction?.captions;
          const fixesAll = [...(pr.constraints.fixes ?? []), ...(pr.direction?.fixes ?? [])];
          ops.push(buildCaptionOp(s, dirCap, await autoEmphasisTerms(), 'fine'));
          for (const [find, replace] of fixesAll) ops.push({ op: 'fix', find, replace });
        }
        if (st === 'finish') {
          const tl0 = await p.timeline();
          const placed = layout(tl0);
          if (s.colour.corrective) {
            const assetPaths = new Map((await p.assets()).map((x) => [x.id, x.path]));
            const refQ = placed[0];
            const refPath = refQ ? assetPaths.get(refQ.clip.src) : undefined;
            for (let pi = 0; pi < placed.length; pi++) {
              const q = placed[pi]!;
              if (q.clip.color) continue;
              const an = analyses.get(q.clip.src);
              const shotFlags = an?.observed.quality.filter((qf) => {
                const sh = an.observed.shots.find((ss) => ss.id === qf.shot);
                return sh && sh.t0 < q.clip.out && sh.t1 > q.clip.in;
              }).flatMap((qf) => qf.flags) ?? [];
              if (shotFlags.includes('overexposed')) {
                ops.push({ op: 'color', clip: q.clip.id, exposure: -0.35, highlights: -0.45 });
              } else if (shotFlags.includes('dark')) {
                ops.push({ op: 'color', clip: q.clip.id, exposure: 0.25, shadows: 0.2 });
              } else if (pi > 0 && refQ && refPath && q.clip.src !== refQ.clip.src) {
                const tgtPath = assetPaths.get(q.clip.src);
                if (tgtPath) {
                  const matched = await computeShotMatch(refPath, tgtPath, { refRange: [refQ.clip.in, refQ.clip.out], targetRange: [q.clip.in, q.clip.out] }).catch(() => undefined);
                  if (matched && Object.keys(matched.grade).length) ops.push({ op: 'color', clip: q.clip.id, ...matched.grade });
                }
              }
            }
          }
          if (s.colour.look?.saturation) ops.push({ op: 'color', saturation: s.colour.look.saturation });
          // Phase 19 (#150): evidence-driven adaptive noise reduction & source-derived room tone.
          const ffBin = (await ffmpegInfo()).ffmpeg;
          const allAssets = new Map((await p.assets()).map((x) => [x.id, x]));
          const srcWordsAll = pr.assets ? wordsBy : { [pr.asset]: words };
          const evBySrc = new Map<string, AudioEvidence>();
          const evRecord: Record<string, AudioEvidence> = {};
          for (const q of placed) {
            if (q.clip.mute || evBySrc.has(q.clip.src)) continue;
            const as = allAssets.get(q.clip.src);
            if (!as || as.kind === 'image' || !as.audio) continue;
            const sw = (srcWordsAll[q.clip.src] ?? []) as { w?: string; s: number; e: number }[];
            const ak = p.cachePath('audio-intel', `${hashOf({ v: 'ai1', h: as.hash, w: hashOf(sw) })}.json`);
            let ev = await readJsonOr<AudioEvidence | undefined>(ak, undefined);
            if (!ev) {
              ev = await analyzeAudioEvidence(ffBin, as.path, { sourceId: as.id, words: sw, includePsd: true }).catch(() => undefined);
              if (ev) await writeJson(ak, ev, false);
            }
            if (ev) {
              evBySrc.set(q.clip.src, ev);
              evRecord[q.clip.src] = ev;
            }
          }
          const multiAudio = evBySrc.size >= 2 ? compareAudioSources(evRecord) : undefined;
          if (s.audio.compress) {
            for (const q of placed) {
              if (q.clip.audio || q.clip.mute) continue;
              const ev = evBySrc.get(q.clip.src);
              const adj = multiAudio?.adjustments[q.clip.src];
              const eqChoice = adj?.tiltMatch && adj.tiltMatch !== 'none' ? adj.tiltMatch : 'dialogue';
              const denoise = ev && ev.recommendation.denoiseStrength > 0 ? ev.recommendation.denoiseStrength : undefined;
              const hp = ev?.recommendation.highpassHz ?? 80;
              ops.push({
                op: 'audio',
                clip: q.clip.id,
                hp,
                eq: eqChoice,
                comp: 'medium',
                ...(denoise !== undefined && {
                  denoise,
                  denoiseMode: 'adaptive',
                  ...(ev?.noiseFloor.psd && { noisePsd: ev.noiseFloor.psd }),
                  ...(ev?.speechSpans.length && { speechSpans: ev.speechSpans }),
                  ...(ev?.breathingSpans.length && { breathingSpans: ev.breathingSpans }),
                  ...(ev?.transientTimes.length && { transientTimes: ev.transientTimes }),
                }),
              });
            }
            if (tl0.master?.limiter === undefined) ops.push({ op: 'audio', limiter: -1 });
          }
          const stripPsd = (ev: AudioEvidence) => ({ ...ev, noiseFloor: { ...ev.noiseFloor, psd: undefined } });
          const cleanSources = Object.fromEntries(Object.entries(evRecord).map(([id, ev]) => [id, stripPsd(ev)]));
          if (placed.length >= 2 && words.length && !s.audio.music && !pr.direction?.beats.some((b) => b.kind === 'music')) {
            const rtCandidates = [...evBySrc.entries()]
              .filter(([, ev]) => ev.roomTone.available && ev.roomTone.best)
              .map(([srcId, ev]) => ({ srcId, ev, best: ev.roomTone.best! }))
              .sort((x, y) => y.best.confidence - x.best.confidence || y.best.dur - x.best.dur);
            const bestRt = rtCandidates[0];
            if (bestRt) {
              const as = allAssets.get(bestRt.srcId)!;
              const targetDb = Math.max(-80, Math.min(-25, Math.round(multiAudio?.targetFloorDb ?? bestRt.best.floorDb)));
              const rtWav = p.cachePath('audio-intel', `rt-${hashOf({ v: 1, h: as.hash, t0: bestRt.best.t0, t1: bestRt.best.t1, db: targetDb })}.wav`);
              const ext = await extractSourceRoomTone(ffBin, { ...bestRt.best, file: as.path, sourceId: as.id }, rtWav, { targetDuration: 10, targetDb });
              if (ext.ok && ext.file) {
                ops.push({ op: 'audio', roomToneMode: 'source', roomToneFile: ext.file, roomTone: targetDb });
                pr.audioEvidence = {
                  sources: cleanSources,
                  ...(multiAudio && { multiSource: multiAudio }),
                  roomTone: { mode: 'source', file: ext.file, floorDb: ext.floorDb, periodicityScore: ext.periodicityScore, confidence: ext.confidence },
                };
              } else {
                ops.push({ op: 'audio', roomToneMode: 'synthetic', roomTone: -56 });
                pr.audioEvidence = {
                  sources: cleanSources,
                  ...(multiAudio && { multiSource: multiAudio }),
                  roomTone: { mode: 'synthetic', floorDb: -56, confidence: bestRt.best.confidence, abstainReason: ext.reason ?? bestRt.ev.roomTone.abstainReason },
                };
              }
            } else {
              const firstAbstain = [...evBySrc.values()].find((ev) => ev.roomTone.abstainReason)?.roomTone.abstainReason ?? 'no stationary speech-free ambience sample available';
              ops.push({ op: 'audio', roomToneMode: 'synthetic', roomTone: -56 });
              pr.audioEvidence = {
                sources: cleanSources,
                ...(multiAudio && { multiSource: multiAudio }),
                roomTone: { mode: 'synthetic', floorDb: -56, confidence: 0, abstainReason: firstAbstain },
              };
            }
          } else if (Object.keys(cleanSources).length) {
            pr.audioEvidence = { sources: cleanSources, ...(multiAudio && { multiSource: multiAudio }) };
          }
          if (s.audio.music) {
            let musicSrc = s.audio.music;
            let bpm: number | undefined;
            if (musicSrc.startsWith('library:')) {
              const libId = musicSrc.slice(8);
              const e = lib.find((x) => x.id === libId);
              if (e) {
                bpm = e.audio?.bpm;
                if (!imported.has(e.id)) {
                  const imp = (await api.importMedia(ctx, { paths: [e.file] })) as { assets: { id: string }[] };
                  if (imp.assets[0]?.id) imported.set(e.id, imp.assets[0].id);
                }
                musicSrc = imported.get(e.id) ?? musicSrc;
              }
            }
            const secSwells = (pr.temporal?.transitions ?? []).filter((d) => d.kind !== 'cut').map((d) => d.t).slice(0, 6);
            ops.push({ op: 'music', src: musicSrc, resolveEnd: true, ...(bpm !== undefined && { bpm }), ...(secSwells.length && { swellAt: secSwells }) });
          }
        }
        items = items.filter((i) => !skipped.some((x) => x.id === i.id));
        const res = await applyOps(ops, st);
        return { ...res, items: items.map((i) => i.id), ...(skipped.length && { skipped }) };
      }
      case 'preview': {
        const out = path.join(p.root, 'renders', `${pr.id}-preview.mp4`);
        const r = await api.render(ctx, { out, preview: true, wait: 600, ...budget }) as { state: string; out?: string; s?: number; result?: { units?: number; unitsCached?: number } };
        if (r.state !== 'done') throw new FrameError('E_INTERNAL', `preview render ${r.state}`);
        return { file: path.relative(p.root, out), seconds: r.s, ...unitStats(r) };
      }
      case 'inspect': { const q = await qaReport(); const f = prioritize(q.findings as Finding[]); return { findings: f, critique: q.critique, objective: f.filter(objective).length, note: 'no objective findings is not proof of creative quality' }; }
      case 'correct': return correct();
      case 'final': {
        const out = path.join(p.root, 'renders', `${pr.id}.mp4`);
        const r = await api.render(ctx, { out, quality: 'high' as never, wait: 3600, ...budget }) as { state: string; s?: number; result?: { units?: number; unitsCached?: number } };
        if (r.state !== 'done') throw new FrameError('E_INTERNAL', `final render ${r.state}`);
        const checked = await qaReport(path.relative(p.root, out));
        const tlFinal = await p.timeline().catch(() => undefined);
        const totalDur = tlFinal ? duration(tlFinal) : (r.s ?? 3);
        const heroScene = (tlFinal?.scenes ?? []).find((sc) => typeof sc.spec.at === 'number' && sc.spec.duration >= 0.5);
        const thumbT = heroScene && typeof heroScene.spec.at === 'number'
          ? Math.min(Math.max(0.1, heroScene.spec.at + heroScene.spec.duration * 0.55), Math.max(0.1, totalDur - 0.1))
          : Math.min(Math.max(0.1, totalDur * 0.25), Math.min(2.5, Math.max(0.1, totalDur - 0.1)));
        const thumbRes = await exportThumbnail(
          (await ffmpegInfo()).ffmpeg, out, path.join(p.root, 'renders', `${pr.id}-thumb.png`),
          p.root, thumbT, !!presenterBox(a, pr.strategy!.ratio),
        ).catch(() => ({ thumbnail: undefined, thumbnailQa: undefined }));
        // Provenance report: sources, library assets + licences/rights, transcript engine and QA verification.
        const libEntries = (await api.readLibrary(p)).entries;
        const provFile = path.join(p.root, 'renders', `${pr.id}.provenance.json`);
        const prov = {
          schema: 'frame.provenance/1',
          production: pr.id,
          genre: pr.genre,
          rendered: path.relative(p.root, out),
          ...(thumbRes.thumbnail && { thumbnail: thumbRes.thumbnail }),
          ...(thumbRes.thumbnailQa && { thumbnailQa: thumbRes.thumbnailQa }),
          at: now(),
          sources: (await p.assets()).map((x) => ({ id: x.id, name: x.name, kind: x.kind, hash: x.hash, dur: x.dur })),
          libraryAssets: libEntries.map((e) => ({ id: e.id, provenance: e.provenance, genuine: e.genuine ?? false, licence: e.licence, ...(e.acquisition && { acquisition: e.acquisition }) })),
          chapters: pr.longform?.chapters?.map((c) => ({ id: c.id, role: c.attributes.role, seconds: c.seconds })) ?? (pr.direction?.sections ?? []),
          verification: { ok: checked.ok, objectiveRemaining: (checked.findings as Finding[]).filter(objective).length },
        };
        await writeJson(provFile, prov, false);
        return {
          file: path.relative(p.root, out),
          provenance: path.relative(p.root, provFile),
          ...(thumbRes.thumbnail && { thumbnail: thumbRes.thumbnail }),
          ...(thumbRes.thumbnailQa && { thumbnailQa: thumbRes.thumbnailQa }),
          seconds: r.s, ...unitStats(r),
          verification: { findings: checked.findings, metrics: checked.metrics, ok: checked.ok },
          critique: checked.critique,
          ...(tlFinal && { clips: tlFinal.clips.length }),
        };
      }
    }
  }

  /** Phase 13: verify an acquired file and admit it to the library with provenance; never a non-genuine stand-in. */
  async function admit(r: Requirement, f: string, method: 'browser' | 'agent' | 'user', authenticity: 'captured' | 'declared', extra?: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; why: string[] }> {
    return admitTo(p, ctx, pr, r, f, method, authenticity, extra);
  }

  async function qaReport(file?: string | null, renderedRange?: [number, number]): Promise<Record<string, unknown>> {
    const prev = file === null ? undefined : file ?? (pr.stages.preview.out?.file as string | undefined);
    const curHead = (await p.manifest()).head;
    const ext = pr.externalCritique ?? [];
    const reviewHeadOk = curHead <= (pr.externalCritiqueRev ?? -1);
    const extFresh = ext.length > 0 && reviewHeadOk;
    const revEv = pr.reviewEvidence && reviewHeadOk ? pr.reviewEvidence : undefined;
    const r = await api.inspect(ctx, {
      what: 'qa', ...(prev && { file: path.join(p.root, prev) }), ...(renderedRange && { renderedRange }),
      constraints: pr.constraints, genre: pr.genre, ...(pr.goal && { goal: pr.goal }), ...(pr.direction && { direction: pr.direction }),
      ...(pr.constraints.glossary && { glossary: pr.constraints.glossary }),
      transcript: { approx, ...(unverified && { unverified }) }, ...(pr.strategy?.understanding && { opportunities: pr.strategy.understanding.opportunities }),
      ...(revEv && { reviewEvidence: revEv }),
    }) as { findings: Finding[]; defects?: number };
    if (extFresh) {
      r.findings = [...r.findings, ...ext.filter((e) => !renderedRange || !e.at || (e.at[0] < renderedRange[1] && e.at[1] > renderedRange[0]))];
    }
    return r as unknown as Record<string, unknown>;
  }
  async function qa(file?: string | null, renderedRange?: [number, number]): Promise<Finding[]> { return (await qaReport(file, renderedRange)).findings as Finding[]; }

  /**
   * Phase 7.4 verified corrections. Each candidate (the fix ops of one objective finding, or a Phase 6
   * placement fix) becomes a new revision; the affected range is re-rendered as a preview and the edit is
   * re-inspected. The candidate is kept only when its finding is gone, no new objective finding appears,
   * the objective count drops and no explicit instruction is contradicted; otherwise the previous
   * revision is restored. A finding is tried once, cycles are bounded, and the best verified revision is
   * what remains. Zero objective findings afterwards is not proof of creative quality.
   */
  async function correct(): Promise<Record<string, unknown>> {
    const attempts: Record<string, unknown>[] = [], creative: Record<string, unknown>[] = [];
    let base = (await p.manifest()).head, findings = prioritize(await qa());
    const tried = new Set<string>();
    let cycles = 0, previewMs = 0;
    // Always inspect the encoded candidate. Segment offsets come from the renderer, which expands
    // requests to complete units; treating the requested range as the encoded range is incorrect.
    const preview = async (f: Finding, label: string) => {
      const out = path.join(p.root, 'renders', `${pr.id}-${label}.mp4`), t = Date.now();
      const rr = await api.render({ ...ctx, detail: 'debug' }, { out, preview: true, ...(f.at && { range: [Math.max(0, f.at[0] - 0.5), f.at[1] + 0.5] }), wait: 600, ...budget }) as { state: string; result?: { span?: [number, number] } };
      previewMs += Date.now() - t;
      if (rr.state !== 'done') throw new Error(`candidate preview ${rr.state}`);
      const file = path.relative(p.root, out), span = rr.result?.span;
      return { file, span, findings: prioritize(await qa(file, span)) };
    };
    const attempt = async (f: Finding, ops: Record<string, unknown>[], subjective: boolean) => {
      const log = subjective ? creative : attempts;
      const conflict = conflicts(ops, pr.constraints, pr.direction) ?? (subjective && pr.profile ? 'approved profile: preserve creative decisions' : undefined)
        ?? (subjective && ops.some((o) => o.op === 'punch' || o.op === 'zoom') && !pr.strategy?.zooms.allowed ? 'strategy declines zooms' : undefined)
        ?? (pr.constraints.approvedRegions?.some(([a, b]) => !f.at || f.at[0] < b && f.at[1] > a) ? 'affected region has approved creative decisions' : undefined);
      if (conflict) { log.push({ finding: legacySig(f), evidenceId: sig(f), verdict: 'refused', reason: conflict }); return false; }
      const t = Date.now();
      try {
        const before = await preview(f, `before-${subjective ? 'creative' : 'objective'}-${base}-${log.length}`);
        const r = await api.edit(ctx, { ops, note: `production ${pr.id}: ${subjective ? 'creative' : 'objective'} correction ${f.code}` }) as { rev: number };
        const after = await preview(f, `candidate-${r.rev}`);
        const introduced = after.findings.filter((x) => x.severity !== 'info' && (!subjective ? objective(x) : true) && !before.findings.some((b) => sig(b) === sig(x))).map(sig);
        const gone = !after.findings.some((x) => sig(x) === sig(f));
        const ok = gone && !introduced.length && before.findings.some((x) => sig(x) === sig(f));
        log.push({ finding: legacySig(f), evidenceId: sig(f), purpose: f.msg, evidence: f.evidence ?? f.detail ?? [], affected: after.span ?? f.at ?? 'whole production', expected: `resolve ${f.code} without new ${subjective ? 'findings' : 'objective defects'}`, ops,
          preview: after.file, alternatives: [{ name: 'retain current edit', file: before.file }, { name: 'apply proposed correction', file: after.file }],
          verdict: ok ? 'accepted' : 'rejected', reason: ok ? 'target resolved in encoded preview; no new defects in the inspected span or global layout' : !gone ? 'target persists in encoded preview' : introduced.length ? `introduces ${introduced.join(', ')}` : 'target not reproduced in the comparison baseline',
          verification: { before: before.file, after: after.file, span: after.span ?? null, beforeFindings: before.findings.map(sig), afterFindings: after.findings.map(sig) }, ms: Date.now() - t, ...(subjective && { subjective: true }) });
        if (ok) {
          base = r.rev;
          // Retain measured findings outside the inspected span. Global layout findings are recomputed.
          const local = after.span;
          const outside = local ? findings.filter((x) => (x.at ? x.at[1] <= local[0] || x.at[0] >= local[1] : sig(x) !== sig(f)) && !after.findings.some((y) => sig(y) === sig(x))) : [];
          findings = prioritize([...after.findings, ...outside]);
        } else await api.edit(ctx, { checkout: base });
        return ok;
      } catch (e) {
        await api.edit(ctx, { checkout: base });
        log.push({ finding: legacySig(f), evidenceId: sig(f), ops, verdict: 'rejected', reason: `render/verification failed: ${(e as Error).message}` });
        return false;
      }
    };
    while (cycles < MAX_CORRECTION_CYCLES) {
      const cands = findings.map((f) => ({ f, ops: fixFor(f) })).filter((x) => x.ops.length && !tried.has(sig(x.f))).slice(0, 6);
      if (!cands.length) break;
      cycles++; let progressed = false;
      for (const { f, ops } of cands) { tried.add(sig(f)); progressed = await attempt(f, ops, false) || progressed; }
      if (!progressed) break;
    }
    const creativeCands = findings.filter((x) => x.class === 'advisory' && x.fixOps?.length && !tried.has(sig(x)));
    for (const f of creativeCands.filter(proposalOnly)) creative.push({ finding: legacySig(f), evidenceId: sig(f), verdict: 'proposed', subjective: true, ops: f.fixOps, purpose: f.msg, reason: 'taste call: offered for review, not applied (its finding would clear for any added motion, so clearing it proves nothing)' });
    for (const f of creativeCands.filter((x) => !proposalOnly(x)).slice(0, MAX_CREATIVE)) await attempt(f, f.fixOps!, true);
    if ((await p.manifest()).head !== base) await api.edit(ctx, { checkout: base });
    const escalations = buildEscalations(findings, attempts, [...refusedStringsToEscalationRecords(attempts), ...creative]);
    return { cycles, attempts, applied: attempts.filter((x) => x.verdict === 'accepted').map((x) => x.finding), refused: attempts.filter((x) => x.verdict === 'refused').map((x) => `${x.finding}: ${x.reason}`), creative,
      ...(escalations.length && { escalations }),
      unresolved: findings.filter((f) => f.severity !== 'info').map((f) => `${f.code}${f.class ? ` [${f.class}]` : ''}: ${f.msg}`.slice(0, 200)), objectiveRemaining: findings.filter(objective).length, previewMs, rev: base,
      note: 'Encoded candidate verification is selective; no objective findings is not proof of creative quality. Subjective acceptance still needs human review.' };
  }

}

type EscalationLevel = 'parameter' | 'layout' | 'treatment' | 'art-direction';
function refusedStringsToEscalationRecords(attempts: Record<string, unknown>[]) { return attempts.filter((x) => x.verdict === 'refused'); }
/** Map unresolved or refused shallow fixes to the structural layer that can resolve them. */
function buildEscalations(
  findings: Finding[],
  attempts: Record<string, unknown>[],
  creative: Record<string, unknown>[],
): { level: EscalationLevel; code: string; why: string; suggestion: string }[] {
  const esc: { level: EscalationLevel; code: string; why: string; suggestion: string }[] = [];
  const seen = new Set<string>();
  const failedCodes = new Set(
    [...attempts, ...creative]
      .filter((a) => a.verdict === 'rejected' || a.verdict === 'refused')
      .map((a) => String(a.finding ?? '').split(':')[0]),
  );
  for (const f of findings) {
    if (f.severity === 'info' && !['literal-label-card', 'undifferentiated-sections', 'template-repetition', 'unreadable-screenshot'].includes(f.code)) continue;
    let level: EscalationLevel | undefined;
    let suggestion = '';
    if (f.code === 'unreadable-screenshot' || f.code === 'composition-covers-subject' || f.code === 'graphics-over-subject') {
      level = failedCodes.has(f.code) ? 'treatment' : 'layout';
      suggestion = 'promote overlapping media cards to full-canvas focus/ui_demo with explicit regions or pause/hold timing';
    } else if (['literal-label-card', 'template-repetition', 'undifferentiated-sections', 'collapsed-comparison-graphic', 'under-designed'].includes(f.code)) {
      level = failedCodes.has(f.code) || f.code === 'undifferentiated-sections' || f.code === 'under-designed' ? 'art-direction' : 'treatment';
      suggestion = f.code === 'under-designed'
        ? 'author intentional visual concepts/sections or declare minimal/fixed restraint when uncluttered footage is desired'
        : 'replace repetitive plates with causal diagrams (steps), structured compose blocks, bare kinetic typography, or varied section accents';
    } else if (failedCodes.has(f.code) || (f.class === 'objective' && !f.fixOps?.length)) {
      level = f.code === 'crop-cuts-subject' ? 'layout' : f.code === 'unverified-captions' ? 'art-direction' : 'parameter';
      suggestion = f.code === 'unverified-captions'
        ? 'provide glossary/fixes or verified subtitles and inspect transcript words before final render'
        : `escalate ${f.code} up to direction/roughcut/layout instead of repeating shallow parameter edits`;
    }
    if (!level) continue;
    const key = `${level}:${f.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    esc.push({ level, code: f.code, why: f.msg.slice(0, 180), suggestion });
  }
  return esc.slice(0, 8);
}

interface Finding { code: string; severity: string; msg: string; fix?: string; class?: string; at?: [number, number]; fixOps?: Record<string, unknown>[]; detail?: Record<string, unknown>; evidence?: string[] }
const objective = (f: Finding) => f.class === 'objective' || (f.class === undefined && f.severity === 'defect');
const legacySig = (f: Finding) => [f.code, f.detail?.clip, f.detail?.edge].filter((x) => x !== undefined).join(':');
const sig = (f: Finding) => [f.code, f.detail?.clip, f.detail?.edge, f.detail?.scene, f.detail?.layer, ...(!f.detail?.clip && !f.detail?.scene ? f.at ?? [] : [])].filter((x) => x !== undefined).join(':');
/** Fix ops for a finding: the Inspector's own (objective only), or the Phase 6 placement fixes. */
function fixFor(f: Finding): Record<string, unknown>[] {
  if (f.class === 'objective' && f.fixOps?.length) return f.fixOps;
  if (f.fix && /^reframe /.test(f.fix)) return [parseOpString(f.fix) as Record<string, unknown>];
  if (f.code === 'captions-over-presenter') return [{ op: 'captions', pos: /upper/.test(f.msg) ? 'lower' : 'upper' }];
  return [];
}
/** A correction may never contradict an explicit instruction (Phase 6 rule, now checked per op). */
export function conflicts(ops: Record<string, unknown>[], c: Constraints, dir?: Direction): string | undefined {
  const reqCapPos = dir?.captions?.pos ?? (typeof c.captions === 'object' && c.captions !== null ? c.captions.pos : undefined);
  for (const o of ops) {
    if (o.op === 'captions' && c.captions === false && o.style !== 'none') return 'captions were declined';
    if (o.op === 'captions' && c.captions === true && o.style === 'none') return 'captions were requested';
    if (o.op === 'captions' && typeof o.pos === 'string' && reqCapPos && o.pos !== reqCapPos) return `caption position ${reqCapPos} was requested`;
    if (o.op === 'color' && !o.clear && !c.allowLook) return 'colour looks need authorization';
    if ((o.op === 'zoom' || o.op === 'punch') && c.zooms === false) return 'zooms were declined';
    if ((o.op === 'gfx' || o.op === 'scene') && c.graphics === false) return 'graphics were declined';
    if (o.op === 'transition' && c.transitions === false) return 'transitions were declined';
    if (o.op === 'format' && c.ratio && o.ratio !== c.ratio) return `ratio ${c.ratio} was requested`;
    if (o.op === 'fx' && !c.allowBackgroundChange && /chroma|mask/.test(String(o.kind ?? o.type ?? ''))) return 'background changes need authorization';
  }
  return undefined;
}

const SEV: Record<string, number> = { defect: 0, error: 0, advisory: 1, warning: 1, info: 2 };
/** Defects first, then advisories by kind (subject/legibility before taste). */
export function prioritize(f: Finding[]): Finding[] {
  const kind = (c: string) => (/presenter|subject|crop|caption|safe|clip|loud|sync/.test(c) ? 0 : 1);
  return [...f].sort((a, b) => (SEV[a.severity] ?? 1) - (SEV[b.severity] ?? 1) || kind(a.code) - kind(b.code));
}

/** Small local ASR models whose measured accuracy is too low for unreviewed proper nouns / unedited captions. */
const UNVERIFIED_ENGINES = new Set(['sherpa-onnx']);
const SMALL_WHISPER_MODELS = /\b(tiny|base|small)(\.en)?\b/i;
/** Models measured caption-grade in Phase 7 (Parakeet-TDT 0.6B: FLEURS-en WER 9.6 %; large-v3/medium whisper). */
const CAPTION_GRADE_MODELS = /parakeet/i;
async function transcriptQuality(p: Awaited<ReturnType<typeof api.openProject>>, asset: string): Promise<{ approx: boolean; unverified?: string }> {
  const a = await p.asset(asset);
  const tr = await readJsonOr<{ approx?: boolean; engine?: string; model?: string; language?: string; words?: { p?: number }[] } | undefined>(p.cachePath('tr', `${a.tr}.json`), undefined);
  return { approx: !!tr?.approx, ...(tr && reviewGate(tr) && { unverified: reviewGate(tr) }) };
}

/**
 * Phase 8+16 transcript review gate. A model measured caption-grade on clean read English is not trusted
 * blindly: small whisper models (`tiny|base|small`), non-English (incl. Hindi/Hinglish), or many low-confidence words still need review.
 */
export function reviewGate(tr: { engine?: string; model?: string; language?: string; words?: { p?: number }[] }): string | undefined {
  if (!tr.engine || tr.engine === 'provided' || tr.engine === 'import') return undefined;
  const name = `${tr.engine}${tr.model ? ` ${tr.model}` : ''}`;
  if ((tr.engine === 'whisper.cpp' || tr.engine === 'faster-whisper') && (!tr.model || SMALL_WHISPER_MODELS.test(tr.model))) {
    return `${name} (small ASR model: review proper nouns or run with large-v3/glossary)`;
  }
  if (UNVERIFIED_ENGINES.has(tr.engine)) {
    if (!CAPTION_GRADE_MODELS.test(tr.model ?? '')) return name;
  }
  if (tr.language && !/^en/i.test(tr.language)) return `${name} (language ${tr.language}: caption-grade only measured for English)`;
  const ps = (tr.words ?? []).map((w) => w.p).filter((x): x is number => typeof x === 'number');
  if (ps.length >= 20 && ps.filter((x) => x < 0.5).length / ps.length > 0.15) return `${name} (${Math.round((ps.filter((x) => x < 0.5).length / ps.length) * 100)} % of words below 0.5 confidence)`;
  return undefined;
}

function report(pr: Production): Record<string, unknown> {
  const s = pr.strategy;
  const finalVerification = pr.stages.final.out?.verification as { ok: number; findings: Finding[] } | undefined;
  return {
    stages: Object.fromEntries(STAGES.map((st) => [st, pr.stages[st].status])),
    revisions: Object.fromEntries(EDIT_STAGES.filter((st) => pr.stages[st].rev !== undefined).map((st) => [st, pr.stages[st].rev])),
    ...(s && { decisions: s.decisions.map((d) => `${d.what} — ${d.why}`), openDecisions: s.open }),
    ...(pr.stages.correct.out && { unresolved: pr.stages.correct.out.unresolved, refused: pr.stages.correct.out.refused }),
    ...(pr.stages.final.out?.file ? { output: pr.stages.final.out.file, ...(typeof pr.stages.final.out.provenance === 'string' && { provenance: pr.stages.final.out.provenance }) } : pr.stages.preview.out?.file ? { preview: pr.stages.preview.out.file } : {}),
    ...(s?.story && { structure: `${s.story.structure} (${s.story.seconds} s)` }),
    ...(pr.stages.correct.out && { quality: { objectiveRemaining: finalVerification ? finalVerification.findings.filter(objective).length : pr.stages.correct.out.objectiveRemaining, ...(finalVerification && { finalVerified: finalVerification.ok === 1 }), corrections: (pr.stages.correct.out.applied as unknown[] | undefined)?.length ?? 0, creativeAccepted: ((pr.stages.correct.out.creative as { verdict: string }[] | undefined) ?? []).filter((c) => c.verdict === 'accepted').length, note: 'Inspector-verified only; not a judgement of creative quality' } }),
    ...(s && { ask: askFor(s.open) }),
  };
}

/**
 * Phase 8: what is left for someone else, by kind — `creative` (taste: an external AI or the user may decide),
 * `review` (a human must check, e.g. unreviewed captions) or `input` (missing material or instruction).
 * Everything deterministic was decided locally.
 */
export function askFor(open: string[]): { kind: 'creative' | 'review' | 'input'; q: string; see?: string }[] {
  return open.map((q) => {
    const kind = /review|transcript|subtitles|confirm/i.test(q) ? 'review' as const : /taste|hook|structure|split screen|wording|look|colour|\bshot scale\b/i.test(q) ? 'creative' as const : 'input' as const;
    const see = /caption|transcript|subtitles/i.test(q) ? 'typography-and-captions'
      : /colour|look|grade/i.test(q) ? 'colour-grading'
      : /music|bpm|track/i.test(q) ? 'music-intelligence'
      : /audio|loud|duck|sfx/i.test(q) ? 'sound-design'
      : /shot scale|headroom|eyeline|split screen|framing/i.test(q) ? 'subject-framing'
      : /hook|pacing|structure|cta/i.test(q) ? 'narrative-pacing'
      : /capture|asset|library|screen|product|ui/i.test(q) ? 'interface-animation'
      : kind === 'creative' ? 'creative-direction'
      : 'frame-production';
    return { kind, q: q.length > 160 ? `${q.slice(0, 157)}…` : q, see };
  });
}

/** Render-unit reuse (Phase 15: selective revision evidence). */
const unitStats = (r: Record<string, unknown>) => { const x = (r.result ?? r) as { units?: number; unitsCached?: number }; return x.units !== undefined ? { units: x.units, unitsCached: x.unitsCached ?? 0 } : {}; };

async function admitTo(p: Awaited<ReturnType<typeof api.openProject>>, ctx: api.Ctx, pr: Production, r: Requirement, f: string, method: 'browser' | 'agent' | 'user', authenticity: 'captured' | 'declared', extra?: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; why: string[] }> {
  const lib = (await api.readLibrary(p)).entries;
  const probe = await describeAsset(f, {}, 'probe').catch(() => undefined);
  if (!probe) return { ok: false, why: ['the file cannot be read as media'] };
  const ff = (await ffmpegInfo()).ffmpeg;
  const why = await verifyAcquired(ff, f, lib, probe);
  if (authenticity === 'declared') {
    const ocrWhy = await verifyDeclaredOcr(ff, f, r, probe.w, probe.h);
    if (ocrWhy) why.push(ocrWhy);
  }
  if (why.length) return { ok: false, why };
  const tags = [...new Set([r.product, ...r.parts].filter((t): t is string => !!t).map((t) => t.toLowerCase()))];
  const res = await api.library({ ...ctx, ...(ctx.mediaRoots && { mediaRoots: [...ctx.mediaRoots, p.root] }) }, { action: 'add', paths: [f], meta: {
    kind: probe.kind, title: `${r.product ?? ''} ${r.parts.join(' ')}`.trim().slice(0, 80), tags, provenance: 'screen-capture', genuine: true,
    ...(Array.isArray(extra?.regions) && { regions: extra.regions }),
    ...(Array.isArray(extra?.markers) && { markers: extra.markers }),
    // Rights: a capture of the user's own product, or one they authorized; recorded as declared, not verified.
    licence: { id: 'screen-capture', source: String(extra?.source ?? method) },
    acquisition: { method, ...(extra?.source !== undefined && { source: String(extra.source).slice(0, 300) }), requirement: r.id, production: pr.id, authenticity, ...(extra?.annotated === true && { annotated: true }), ...(extra?.title ? { title: String(extra.title).slice(0, 120) } : {}), at: now() },
  } as never }) as { added?: { id: string }[] };
  const id = res.added?.[0]?.id;
  return id ? { ok: true, id } : { ok: false, why: ['library refused the file'] };
}

function orchestrationFor(pr: Production): { nextActions: Record<string, unknown>[]; skills: { uri: string; why: string[] }[] } {
  const nextActions: Record<string, unknown>[] = [];
  const openReqs = (pr.acquisition?.requirements ?? []).filter((r) => r.status === 'open');
  if (pr.stages.strategy.status === 'done' && !pr.externalUnderstanding) {
    nextActions.push({ action: 'revise', need: 'optional semantic understanding (frame.understanding/1)', inspect: `video_plan {mode:"produce", action:"status", id:"${pr.id}", section:"semantics"}` });
  }
  if ((pr.visualBriefs?.length ?? 0) > 0 && !pr.direction) {
    nextActions.push({ action: 'revise', need: 'visual direction / original composition (compose or scene beats)', inspect: `video_plan {mode:"produce", action:"status", id:"${pr.id}", section:"visual-plan"}` });
  }
  if (openReqs.length) {
    nextActions.push({ action: 'fulfill', openRequirements: openReqs.length, inspect: `video_plan {mode:"produce", action:"status", id:"${pr.id}", section:"requirements"}` });
  }
  if (pr.stages.preview.status === 'done' && !pr.externalCritique) {
    nextActions.push({ action: 'critique', need: 'multimodal frame & audio inspection before final export (pass inspectedFrames[{path,observation}])', inspect: 'video_inspect {what:"review"}' });
  }
  if (pr.stages.correct.status === 'done' && pr.stages.final.status !== 'done') {
    nextActions.push({ action: 'resume', until: 'final' });
  }
  if (pr.stages.final.status === 'done') {
    nextActions.push({ action: 'approve', need: 'record pending agent recommendations; active promotion requires a trusted human session' });
  }
  const activeStage = STAGES.find((st) => pr.stages[st].status !== 'done' && pr.stages[st].status !== 'skipped') ?? 'final';
  const needParts: string[] = [pr.genre];
  if (openReqs.length || (pr.visualBriefs?.length ?? 0) > 0) needParts.push('original composition');
  if ((pr.stages.intelligence.out as { gestureCues?: unknown[] } | undefined)?.gestureCues?.length) needParts.push('gesture choreography');
  if (pr.audioEvidence?.multiSource || (pr.assets?.length ?? 0) > 1) needParts.push('diarization audio');
  if (pr.stages.preview.status === 'done' && !pr.externalCritique) needParts.push('critique review');
  const rec = api.recommendSkills({ genre: pr.genre, stage: activeStage, need: needParts.join(' '), max: 3 }) as {
    recommended?: { uri: string; why: string[] }[];
  };
  return {
    nextActions: nextActions.slice(0, 4),
    skills: (rec.recommended ?? []).map((r) => ({ uri: r.uri, why: r.why })),
  };
}

async function view(pr: Production, detail?: string, sec?: string): Promise<Record<string, unknown>> {
  if (sec) return { ok: 1, id: pr.id, ...(await section(pr, sec)) };
  const rep = pr.report ?? report(pr);
  if (detail === 'minimal') return { ok: 1, id: pr.id, ...(rep.output ? { output: rep.output } : rep.preview ? { preview: rep.preview } : {}), ...(rep.provenance ? { provenance: rep.provenance } : {}), ...(rep.quality ? { objective: (rep.quality as { objectiveRemaining: number }).objectiveRemaining } : {}), ...(rep.structure ? { structure: rep.structure } : {}), ...(pr.headDrift && { headDrift: pr.headDrift }), ...(pr.routes && { routes: routeSummary(pr.routes) }), ...(pr.profile && { profile: pr.profile }), ask: ((rep.ask as unknown[]) ?? []).slice(0, 5), ...(Object.values(pr.stages).some((x) => x.status === 'failed') && { failed: STAGES.filter((st) => pr.stages[st].status === 'failed') }) };
  return { ok: 1, id: pr.id, genre: pr.genre, report: pr.report ?? report(pr), ...(pr.preferencesApplied && { preferencesApplied: pr.preferencesApplied }), ...(pr.headDrift && { headDrift: pr.headDrift }), orchestration: orchestrationFor(pr), ...(detail !== 'minimal' && { stages: Object.fromEntries(STAGES.map((st) => [st, { status: pr.stages[st].status, ...(pr.stages[st].ms !== undefined && { ms: pr.stages[st].ms }), ...(pr.stages[st].error && { error: pr.stages[st].error }), ...(detail === 'debug' && pr.stages[st].out && { out: pr.stages[st].out }) }])) }), ...(detail === 'debug' && { strategy: pr.strategy, style: pr.style }) };
}


// ---------------------------------------------------------------- Phase 10: state recovery

/** Read a production; a damaged file falls back to its last good backup (or a clear E_CORRUPT error). */
async function readProduction(f: string): Promise<Production | undefined> {
  try { return await readJsonOr<Production | undefined>(f, undefined); } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const bak = await readJsonOr<Production | undefined>(`${f}.bak`, undefined).catch(() => undefined);
    if (bak?.schema === PRODUCTION_SCHEMA) { bak.history.push({ at: now(), event: `recovered from ${path.basename(f)}.bak (state file was unreadable)` }); return bak; }
    throw new FrameError('E_CORRUPT', `production state ${path.basename(f)} is unreadable and has no usable backup`, 'start a new production (project revisions, analyses and renders are kept), or restore the file from version control');
  }
}

// ---------------------------------------------------------------- Phase 9: routes, sections, profiles

const PROFILE_VERSION = 'p9.1';
const profileFile = (root: string, name: string) => path.join(root, '.tmep', 'profiles', `${name}.json`);
async function wordsHash(p: Awaited<ReturnType<typeof api.openProject>>, asset: string): Promise<string> {
  return hashOf(JSON.stringify((await api.transcriptsFor(p, [asset]))[asset] ?? []));
}

function buildCaptionOp(
  s: Strategy,
  dirCap: Direction['captions'] | undefined,
  autoEmphasis: string[],
  mode: 'roughcut' | 'fine',
): Record<string, unknown> {
  if (!s.captions.burn || dirCap?.style === 'none') return { op: 'captions', style: 'none' };
  const style = dirCap?.style ?? s.captions.style ?? (mode === 'roughcut' ? 'kinetic' : undefined);
  const pos = dirCap?.pos ?? s.captions.position;
  const emphasisWords = dirCap?.emphasisWords ?? s.captions.emphasisWords
    ?? (s.captions.emphasis !== false && autoEmphasis.length ? autoEmphasis : undefined);
  const color = dirCap?.color ?? s.captions.color;
  const accent = dirCap?.accent ?? s.captions.accent;
  const font = dirCap?.font ?? s.captions.font;
  const size = dirCap?.size ?? s.captions.size;
  const upper = dirCap?.upper ?? s.captions.upper;
  return {
    op: 'captions',
    ...(style && { style }),
    pos,
    ...(s.captions.emphasis !== undefined && { emphasis: s.captions.emphasis }),
    ...(emphasisWords?.length && { emphasisWords }),
    ...(color && { color }),
    ...(accent && { accent }),
    ...(font && { font }),
    ...(size !== undefined && { size }),
    ...(upper !== undefined && { upper }),
    ...(dirCap?.engine && { engine: dirCap.engine }),
    ...((dirCap?.motion ?? s.captions.motion) && { motion: dirCap?.motion ?? s.captions.motion }),
    ...((dirCap?.highlight ?? s.captions.highlight) && { highlight: dirCap?.highlight ?? s.captions.highlight }),
    ...(!dirCap?.style && s.captions.maxWords && { maxWords: s.captions.maxWords }),
    ...(!dirCap?.font && s.captions.emphasisFont && { emphasisFont: s.captions.emphasisFont }),
  };
}

/** Export a candidate poster/thumbnail PNG from the finished render and verify exposure & contrast. */
async function exportThumbnail(
  ffmpeg: string,
  videoPath: string,
  thumbPath: string,
  root: string,
  t: number,
  hasPresenter: boolean,
): Promise<{ thumbnail?: string; thumbnailQa?: Record<string, unknown> }> {
  await fsp.mkdir(path.dirname(thumbPath), { recursive: true });
  const r = await runCmd(ffmpeg, ['-y', '-v', 'error', '-ss', Math.max(0, t).toFixed(3), '-i', videoPath, '-frames:v', '1', '-q:v', '2', thumbPath], { timeoutMs: 30000 }).catch(() => undefined);
  const st = r?.code === 0 ? await fsp.stat(thumbPath).catch(() => undefined) : undefined;
  const rel = path.relative(root, thumbPath);
  if (!st || st.size <= 0) {
    return { thumbnailQa: { file: rel, t: r2(t), ok: 0, hasPresenter, issues: ['thumbnail extraction failed'] } };
  }
  const px = await grayFrame(ffmpeg, thumbPath, 0, 160, 90);
  if (!px?.length) {
    return { thumbnail: rel, thumbnailQa: { file: rel, t: r2(t), bytes: st.size, ok: 1, hasPresenter, issues: [] } };
  }
  let sum = 0;
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i++) { const v = px[i]!; sum += v; hist[v] = hist[v]! + 1; }
  const n = px.length;
  const pct = (q: number) => {
    let acc = 0; const target = n * q;
    for (let v = 0; v < 256; v++) { acc += hist[v]!; if (acc >= target) return v; }
    return 255;
  };
  const lumaMean = r2(sum / (n * 255));
  const contrastSpan = r2((pct(0.9) - pct(0.1)) / 255);
  const issues: string[] = [];
  if (lumaMean < 0.08) issues.push('thumbnail too dark');
  else if (lumaMean > 0.92) issues.push('thumbnail overexposed');
  if (contrastSpan < 0.12) issues.push('thumbnail flat/low contrast');
  return {
    thumbnail: rel,
    thumbnailQa: { file: rel, t: r2(t), bytes: st.size, lumaMean, contrastSpan, hasPresenter, ok: issues.length === 0 ? 1 : 0, issues },
  };
}

/** Save the user-approved decisions of a production as a reusable profile; records pending agent-recommendations unless confirmed by an authenticated human session. */
async function approve(root: string, pr: Production, name?: string, prefProfile?: string, promote?: boolean, humanConfirmed?: boolean, actor: 'agent' | 'human' = 'agent'): Promise<Record<string, unknown>> {
  if (!name || !/^[a-z0-9-]{1,40}$/i.test(name)) throw new FrameError('E_INPUT', 'approve needs name (letters, digits, dashes)');
  if (!pr.strategy) throw new FrameError('E_INPUT', `production ${pr.id} has no strategy yet; run it first`);
  const p = await api.openProject(root, false);
  const s = pr.strategy;
  const houseCap: Exclude<CaptionConstraint, boolean> = {
    pos: s.captions.position,
    ...(s.captions.style && { style: s.captions.style as never }),
    ...(s.captions.emphasis !== undefined && { emphasis: s.captions.emphasis }),
    ...(s.captions.color && { color: s.captions.color }),
    ...(s.captions.accent && { accent: s.captions.accent }),
    ...(s.captions.font && { font: s.captions.font }),
    ...(s.captions.size !== undefined && { size: s.captions.size }),
    ...(s.captions.upper !== undefined && { upper: s.captions.upper }),
  };
  const house: HouseStyle = {
    ...(s.design && {
      design: s.design,
      profile: s.design.profile,
      ...(s.design.accent && { accent: s.design.accent }),
      ...(s.design.accent2 && { accent2: s.design.accent2 }),
      ...(s.design.panel && { panel: s.design.panel }),
      ...(s.design.headFamily && { headFont: s.design.headFamily }),
      ...(s.design.bodyFamily && { bodyFont: s.design.bodyFamily }),
    }),
    ...(pr.constraints.design?.fonts?.head && { headFont: pr.constraints.design.fonts.head }),
    ...(pr.constraints.design?.fonts?.body && { bodyFont: pr.constraints.design.fonts.body }),
    captions: houseCap,
    ...(s.audio.music && { music: s.audio.music }),
    sfx: s.sfx.allowed,
  };
  const prof = {
    schema: 'frame.profile/1', version: PROFILE_VERSION, name, created: now(), from: pr.id, genre: pr.genre,
    constraints: pr.constraints, ...(pr.style && { style: pr.style }), house,
    ...(s.story && { story: { structure: s.story.structure, hook: s.story.hook?.text, asset: pr.asset, wordsHash: await wordsHash(p, pr.asset) } }),
  };
  await writeJson(profileFile(root, name), prof, false);
  const signals = extractPreferenceSignals(pr);
  const prefRes = prefProfile !== 'none'
    ? await recordPreferenceDecisions(root, {
        name: prefProfile ?? 'default',
        productionId: pr.id,
        decision: 'approve',
        entries: signals,
        promote,
        humanConfirmed,
        actor,
        method: actor === 'human' ? 'cli' : 'api-human',
      })
    : undefined;
  return {
    ok: 1,
    profile: name,
    saved: Object.keys(prof).filter((k) => ['constraints', 'style', 'story'].includes(k)),
    house,
    ...(prefRes && {
      preferences: {
        profile: prefRes.store.name,
        promoted: prefRes.promoted.length,
        pending: prefRes.pending.length,
        awaitingHumanConfirmation: prefRes.awaitingHumanConfirmation.length,
        activeCount: Object.keys(prefRes.store.active).length,
      },
    }),
  };
}

/** Reuse a profile: constraints, style and house defaults always; story structure only when transcript is unchanged. */
async function applyProfile(root: string, pr: Production, name: string, hash: string): Promise<void> {
  const prof = await readJsonOr<{ version: string; constraints?: Constraints; style?: StyleProfile; house?: HouseStyle; story?: { structure: string; asset: string; wordsHash: string } } | undefined>(profileFile(root, name), undefined);
  if (!prof) throw new FrameError('E_NOT_FOUND', `profile ${name} not found`);
  const reused: string[] = [], stale: string[] = [];
  if (prof.version !== PROFILE_VERSION) { stale.push(`profile version ${prof.version} ≠ ${PROFILE_VERSION}: nothing reused`); pr.profile = { name, reused, stale }; return; }
  if (prof.constraints) { pr.constraints = { ...prof.constraints, ...pr.constraints }; reused.push('constraints'); }
  if (prof.style) { pr.style = prof.style; reused.push('style'); }
  if (prof.house) {
    pr.house = prof.house;
    if (!pr.constraints.design && prof.house.profile) {
      pr.constraints.design = {
        profile: prof.house.profile,
        ...(prof.house.accent && { accent: prof.house.accent }),
        ...(prof.house.accent2 && { accent2: prof.house.accent2 }),
        ...(prof.house.panel && { panel: prof.house.panel }),
        ...((prof.house.headFont || prof.house.bodyFont) && { fonts: { ...(prof.house.headFont && { head: prof.house.headFont }), ...(prof.house.bodyFont && { body: prof.house.bodyFont }) } }),
      };
    }
    if (pr.constraints.captions === undefined && prof.house.captions) {
      const hc = prof.house.captions;
      if (hc.style || hc.color || hc.accent || hc.font || hc.emphasis !== undefined || hc.size !== undefined || hc.upper !== undefined) {
        pr.constraints.captions = hc;
      }
    }
    if (pr.constraints.music === undefined && prof.house.music) pr.constraints.music = prof.house.music;
    if (pr.constraints.sfx === undefined && prof.house.sfx !== undefined) pr.constraints.sfx = prof.house.sfx;
    reused.push('house');
  }
  if (prof.story) {
    if (prof.story.wordsHash === hash && prof.story.asset === pr.asset) { pr.constraints = { structure: prof.story.structure as never, ...pr.constraints }; reused.push(`structure ${prof.story.structure}`); }
    else stale.push('structure: different footage or transcript — recomputed');
  }
  pr.profile = { name, reused, stale };
}

/** The route log: what was decided where (see router.ts). */
function routesFor(pr: Production, a: FootageAnalysis, words: number, q: { approx: boolean; unverified?: string; analysisCached: boolean }): Route[] {
  const s = pr.strategy, rs: Route[] = [];
  rs.push(route({ task: 'footage analysis', cached: q.analysisCached, deterministic: true }));
  rs.push(route({ task: 'transcript', needsReview: !!(q.unverified || q.approx) && s?.captions.burn === true && pr.constraints.captions !== true, deterministic: words > 0 }));
  rs.push(route({ task: 'shots, silences, loudness, pacing', deterministic: true }));
  // Scene types are hints for the brief; abstentions need no outside answer, so they are summarized, not asked.
  const sc = (a.inferred.sceneTypes ?? []).filter((t) => t.evidence.some((e) => /classifier/.test(e)));
  if (sc.length) rs.push({ task: 'scene types', tier: 'local-light', reason: `${sc.filter((t) => t.label !== 'other').length} of ${sc.length} shots labelled ≥ 0.4 confidence; the rest abstained (hints only, no question needed)` });
  const sp = a.inferred.speakers;
  if (sp) rs.push(sp.abstained ? route({ task: 'active speaker', confidence: sp.coverage ?? 0, threshold: 0.25 }) : route({ task: 'active speaker', heavyAvailable: true, heavyJustified: true }));
  else rs.push(route({ task: 'framing', deterministic: true, heuristic: true }));
  if (s?.story) rs.push(route({ task: 'story structure', deterministic: true, heuristic: true }));
  for (const q2 of askFor(s?.open ?? [])) rs.push(route({ task: q2.q.slice(0, 60), subjective: q2.kind === 'creative', needsReview: q2.kind === 'review' }));
  const c = pr.stages.correct.out;
  if (c) rs.push(route({ task: `verified corrections (${(c.attempts as unknown[] | undefined)?.length ?? 0} attempts, ${(c.creative as unknown[] | undefined)?.length ?? 0} creative)`, deterministic: true }));
  return rs;
}

/** Per-segment visual planning view connecting transcript segments, opportunities, library matches, capture commands, and framing hints. */
async function buildVisualPlan(pr: Production): Promise<Record<string, unknown>> {
  const u = pr.strategy?.understanding;
  const opps = u?.opportunities ?? [];
  const segs = u?.segments ?? [];
  const reqs = pr.acquisition?.requirements ?? [];
  const shotHintFor = (purpose: string, idx: number): string => {
    if (purpose === 'demonstrate') return 'preserve readable evidence; inspect whether a closer view is needed before changing scale';
    return 'retain source framing unless narrative, emotion or spatial evidence justifies a change; stillness is a valid authored choice';
  };
  const rows = segs.length
    ? segs.map((seg, idx) => {
        const matchOpps = opps.filter((o) => o.at[0] < seg.t1 + 0.2 && o.at[1] > seg.t0 - 0.2);
        const primaryOpp = matchOpps.find((o) => o.priority === 'essential') ?? matchOpps[0];
        const matchReq = reqs.find((r) => (primaryOpp && r.opportunity === primaryOpp.id) || (r.at[0] < seg.t1 + 0.2 && r.at[1] > seg.t0 - 0.2));
        const visualNeed = primaryOpp?.need?.describe ?? matchReq?.describe ?? null;
        const libraryMatch = primaryOpp?.need?.found?.asset ?? matchReq?.asset ?? null;
        const recommendedTreatment = primaryOpp?.treatment ?? null;
        const captureCommand = matchReq && matchReq.status === 'open' ? `video_plan {mode:"produce", action:"fulfill", id:"${pr.id}", requirement:"${matchReq.id}", path:"<capture.png|.mp4>"}` : null;
        const gHints = (pr.stages.intelligence.out as { gestureCues?: { id: string; kind: string; apexT: number; confidence: number; sweep: { direction: string }; safeTarget: { x: number; y: number } }[] } | undefined)?.gestureCues?.filter((g) => g.apexT >= seg.t0 - 0.3 && g.apexT <= seg.t1 + 0.3 && g.confidence >= 0.7) ?? [];
        return {
          segment: seg.id,
          at: [seg.t0, seg.t1],
          sentence: seg.text,
          purpose: seg.purpose.label,
          confidence: seg.purpose.confidence,
          density: seg.density,
          visualNeed,
          libraryMatch,
          recommendedTreatment,
          treatmentAuthority: 'heuristic candidate only; invent a mechanism or preserve the footage when that better serves the intention',
          ...(gHints.length && { gestureChoreography: gHints.map((g) => ({ gesture: g.kind, apex: g.apexT, direction: g.sweep.direction, safeTarget: g.safeTarget, confidence: g.confidence })) }),
          captureCommand,
          shotHint: shotHintFor(seg.purpose.label, idx),
        };
      })
    : opps.map((o, idx) => {
        const matchReq = reqs.find((r) => r.opportunity === o.id || (r.at[0] < o.at[1] && r.at[1] > o.at[0]));
        return {
          segment: o.segment,
          at: o.at,
          sentence: o.purpose,
          purpose: o.kind,
          confidence: o.confidence,
          visualNeed: o.need?.describe ?? matchReq?.describe ?? null,
          libraryMatch: o.need?.found?.asset ?? matchReq?.asset ?? null,
          recommendedTreatment: o.treatment,
          captureCommand: matchReq && matchReq.status === 'open' ? `video_plan {mode:"produce", action:"fulfill", id:"${pr.id}", requirement:"${matchReq.id}", path:"<capture.png|.mp4>"}` : null,
          shotHint: shotHintFor(o.kind, idx),
        };
      });
  // Research per segment: takeaway, what is shown, what is missing, the decision and its ranked options (with beats).
  const briefs = pr.visualBriefs ?? [];
  const withBriefs = rows.map((row) => {
    const b = briefs.find((x) => x.segment === row.segment);
    return b ? { ...row, takeaway: b.takeaway, shown: b.shown, missing: b.missing, decision: b.decision, why: b.why, ...(b.concept && { concept: b.concept }), options: b.options.slice(0, 3), research: b.research } : row;
  });
  const apply = directionFromBriefs(briefs);
  const [matteAv, diarAv] = await Promise.all([
    matteAvailability().catch(() => ({ ok: false, reason: 'unavailable' })),
    diarizeAvailability().catch(() => ({ ok: false, reason: 'unavailable' })),
  ]);
  const gesturesCount = ((pr.stages.intelligence.out as { gestureCues?: unknown[] } | undefined)?.gestureCues ?? []).length;
  const capabilityHints = {
    originalComposition: 'Use beat kind:"compose" for automatic grid/split/stack layout or kind:"scene" (help:"scene") for bespoke layers; behind:true draws behind presenter.',
    gestures: { detected: gesturesCount, ...(gesturesCount ? { anchorHint: 'anchor beats with "gesture:<kind|N>" or {gesture:"pointing"} and place:"gesture-target"' } : {}) },
    behindMatte: { available: matteAv.ok, ...('reason' in matteAv && matteAv.reason && { reason: matteAv.reason }), usage: 'behind:true on compose/scene beats' },
    diarization: { available: diarAv.ok, ...('reason' in diarAv && diarAv.reason && { reason: diarAv.reason }), usage: 'video_inspect {what:"diarization"}' },
    audioIntelligence: { analyzedSources: Object.keys(pr.audioEvidence?.sources ?? {}).length, roomToneMode: pr.audioEvidence?.roomTone?.mode ?? null, inspectSection: 'audio' },
  };
  return {
    visualPlan: withBriefs,
    capabilityHints,
    summary: {
      total: rows.length,
      withVisualNeed: rows.filter((x) => x.visualNeed).length,
      matchedInLibrary: rows.filter((x) => x.libraryMatch).length,
      openCaptureNeeds: rows.filter((x) => x.captureCommand).length,
      decisions: briefs.reduce<Record<string, number>>((acc, b) => ({ ...acc, [b.decision]: (acc[b.decision] ?? 0) + 1 }), {}),
    },
    ...(apply.beats.length && { apply: { direction: apply, submit: `video_plan {mode:"produce", action:"revise", id:"${pr.id}", direction:<apply.direction, edited as you see fit>}` } }),
  };
}

/** One section of a production, for progressive retrieval without reloading everything. */
async function section(pr: Production, name: string): Promise<Record<string, unknown>> {
  const s = pr.strategy, rep = pr.report ?? report(pr);
  if (name === 'creative-brief') {
    const u = s?.understanding;
    const goal = typeof pr.goal === 'string' ? pr.goal : JSON.stringify(pr.goal ?? {});
    return {
      intention: pr.goal ?? null,
      constraints: pr.constraints,
      semanticAuthority: pr.externalUnderstanding ? 'controller-authored interpretation, still subject to evidence review' : 'heuristic hypotheses; controller interpretation required',
      sourceEvidence: (u?.segments ?? []).slice(0, 32).map((g) => ({ source: g.source, segment: g.id, at: [g.t0, g.t1], speech: g.text })),
      truncated: (u?.segments?.length ?? 0) > 32,
      visualPlan: await buildVisualPlan(pr),
      knowledge: api.recommendSkills({ need: goal + ' creative direction', max: 2, read: true }),
      direction: pr.direction ?? null,
      compiledDecisions: pr.directionResults ?? [],
      critique: pr.stages.final.out?.critique ?? pr.stages.inspect.out?.critique ?? null,
      controllerWork: [
        'State what the production communicates, what the footage already accomplishes, and what is missing. Distinguish facts from interpretation.',
        'Compare an original visual/temporal/sound mechanism with a preserve-footage alternative. Explain which professional principle changes the choice and why.',
        'Author only the chosen treatment through direction beats or public edit operations, including original vector scenes; no preset or genre aesthetic is required.',
        'Inspect the encoded result, including motion and sound. Record observations and unresolved coverage; reconsider the concept when it fails. Self-review is provisional.',
      ],
    };
  }
  if (name === 'visual-plan') return await buildVisualPlan(pr);
  if (name === 'audio') {
    return {
      audio: pr.audioEvidence ?? null,
      ...(pr.temporal?.cues && { soundCues: pr.temporal.cues }),
      ...(pr.temporal?.cueSkips && { cueSkips: pr.temporal.cueSkips }),
      music: pr.strategy?.audio ?? null,
    };
  }
  if (name === 'critique') return { critique: pr.stages.final.out?.critique ?? pr.stages.inspect.out?.critique ?? null };
  if (name === 'ask') return { ask: rep.ask ?? [] };
  if (name === 'decisions') return { decisions: s?.decisions ?? [], ...(s?.story && { story: { ...s.story, ranges: undefined } }) };
  if (name === 'quality') return { quality: rep.quality ?? null, unresolved: pr.stages.correct.out?.unresolved ?? [], creative: pr.stages.correct.out?.creative ?? [], attempts: pr.stages.correct.out?.attempts ?? [] };
  if (name === 'opportunities') { const u = s?.understanding; return { summary: u?.summary ?? null, captions: u?.captions ?? null, products: u?.products ?? [], opportunities: (u?.opportunities ?? []).map((o) => ({ id: o.id, at: o.at, kind: o.kind, priority: o.priority, purpose: o.purpose, treatment: o.treatment, confidence: o.confidence, ...(o.need && { need: o.need.describe, asset: o.need.found?.asset ?? null }) })) }; }
  if (name === 'chapters' || name === 'selection' || name === 'sources' || name === 'longform') return longformView(pr.longform, name);
  if (name === 'direction') return { direction: pr.direction ?? null, results: pr.directionResults ?? [] };
  if (name === 'camera') return { camera: pr.camera ?? null, mode: pr.direction?.camera ?? pr.constraints.camera ?? 'punch' };
  if (name === 'semantics') {
    const u = s?.understanding;
    if (!u?.segments?.length) throw new FrameError('E_STATE', 'no understanding yet', 'run the production to "strategy" first');
    return semanticRequest({ ...u, segments: u.segments } as never, { id: pr.id, ...(pr.goal && { goal: pr.goal as never }) });
  }
  if (name === 'temporal') { const t = pr.temporal; return { boundaries: t?.boundaries.length ?? 0, records: (t?.boundaries ?? []).map((b) => ({ t: b.t, role: b.role, sameShot: b.sameShot, lumaDelta: b.lumaDelta, motion: b.motion, camera: b.camera, sentenceEnd: b.sentenceEnd, speechAfter: b.speechAfter })), transitions: (t?.transitions ?? []).map((d) => ({ t: d.t, kind: d.kind, confidence: d.confidence, reason: d.reason, ...(d.alternatives.length && { alternatives: d.alternatives.map((x) => x.kind) }) })), cues: t?.cues ?? [], cueSkips: t?.cueSkips ?? [] }; }
  if (name === 'requirements') return { requirements: (pr.acquisition?.requirements ?? []).map((r) => ({ id: r.id, source: r.source, at: r.at, priority: r.priority, status: r.status, describe: r.describe, genuine: r.genuine, ...(r.asset && { asset: r.asset }), providers: r.providers.filter((v) => v.available).map((v) => v.name), ...(r.instructions && { instructions: r.instructions }), ...(r.attempts.length && { attempts: r.attempts.slice(-3) }) })) };
  if (name === 'routes') return { routes: pr.routes ?? [], summary: routeSummary(pr.routes ?? []) };
  if (name === 'timeline') return { ranges: s?.story?.ranges ?? null, structure: s?.story?.structure ?? null, revisions: rep.revisions };
  if (name.startsWith('stage:')) { const st = name.slice(6) as Stage; if (!STAGES.includes(st)) throw new FrameError('E_INPUT', `unknown stage ${st}`); return { stage: st, state: pr.stages[st] }; }
  throw new FrameError('E_INPUT', `unknown section "${name}"`, 'section: ask | decisions | quality | critique | routes | timeline | opportunities | semantics | camera | audio | visual-plan | requirements | temporal | chapters | selection | sources | longform | script | direction | stage:<name>');
}

export { mapToTimeline };

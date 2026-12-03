/** Evidence inventory, not an aesthetic score. Unmeasured judgements remain explicitly open. */
import { layout, resolveRef, type Timeline, type TlWord } from '../../core/src/index.ts';
import { sceneRange } from '../../motion/src/scene.ts';
import type { EditorialFinding, EditorialOptions } from './editorial-qa.ts';

/** Subjective craft advisories that require multimodal human/agent visual review rather than rigid hardcodes. */
export const SUBJECTIVE_REVIEW_CODES = new Set([
  'under-designed',
  'repetitive-framing',
  'unused-frame-space',
  'weak-hook',
  'empty-hook-frame',
  'no-music-bed',
  'template-repetition',
  'flat-hierarchy',
  'flat-static-source',
  'literal-label-card',
]);

/** True when user constraints, tone, design profile, or genre express intentional calm/minimal restraint. */
export function isRestrainedIntent(o: { constraints?: { minimal?: boolean; graphics?: boolean; design?: { profile?: string; plate?: string } }; genre?: string; goal?: string | { tone?: string } }): boolean {
  const c = o.constraints;
  if (c?.minimal === true || c?.graphics === false) return true;
  if (c?.design?.profile && ['minimal', 'documentary'].includes(c.design.profile)) return true;
  if (c?.design?.plate === 'never') return true;
  const tone = typeof o.goal === 'object' ? o.goal?.tone : undefined;
  if (tone && /^(calm|minimal|restrained|stripped|sparse|quiet)$/i.test(tone.trim())) return true;
  if (typeof o.goal === 'string' && /\b(minimal|restrained|calm explainer|stripped-back|no graphics)\b/i.test(o.goal)) return true;
  if (o.genre && ['documentary', 'cinematic', 'podcast'].includes(o.genre)) return true;
  return false;
}

/** True when opening spoken speech already contains strong hook tension, viewer address, figures, or questions. */
export function hasStrongSpokenHook(openingText: string): boolean {
  const s = openingText.trim();
  if (!s) return false;
  if (/[?]/.test(s) || /\d/.test(s)) return true;
  if (/\b(you|your|you're|stop|never|don't|imagine|if you|most |why |how to|mistake|secret|wrong|watch|here's why|before you|nobody tells)\b/i.test(s)) return true;
  return false;
}

const CRITERIA: [string, RegExp, string][] = [
  ['narrative coherence', /clipped-word|unfulfilled|narrative/, 'word boundaries and explicit requirements; causal meaning and emotional arc need review'],
  ['visual storytelling', /supporting-visual|unmotivated|preserve|literal-label-card/, 'source-scoped visual opportunities; no scene-level event recognition'],
  ['editorial relevance', /unmotivated|irrelevant|supporting/, 'transcript/asset alignment is a heuristic, not proof of relevance'],
  ['audience comprehension', /caption|read|supporting|competing/, 'reading time, captions and missing evidence; audience testing remains open'],
  ['creative composition', /composition|crop|subject|presenter|safe/, 'geometry and obstruction from sampled tracks'],
  ['motion design', /motion|zoom|freeze|transition/, 'movement density, keyframes and encoded freezes'],
  ['typography', /text|typography|caption/, 'measured bounds, reading time and sampled encoded contrast'],
  ['visual hierarchy', /competing|density|obstruction|contrast|literal-label-card/, 'competing text and composition density'],
  ['asset relevance', /asset|broll|supporting|screenshot/, 'genuine acquisition and transcript matching; semantic relevance needs review'],
  ['pacing and rhythm', /pacing|static|density|reading|cut/, 'pause structure, duration and reading time; musical/emotional rhythm needs review'],
  ['transition suitability', /transition|abrupt|cut/, 'boundary motion, brightness and repetition'],
  ['audio treatment', /audio|loud|music|speech|cue|silence/, 'decoded levels, masking and synchronization; listening review remains open'],
  ['colour consistency', /colour|color|exposure|abrupt/, 'luma discontinuity and clipping; perceptual shot matching remains open'],
  ['subject visibility', /subject|presenter|speaker|crop/, 'sampled face/subject geometry; unavailable detectors limit coverage'],
  ['image quality', /freeze|black|colour|sharp|resolution/, 'decoded freezes, black frames and clipping; restoration is not automatic'],
  ['instruction compliance', /unfulfilled|unauthorized|requirement/, 'explicit structured constraints; free-form intent needs review'],
  ['missed creative opportunities', /missing|opportunity/, 'supported figure/interface opportunities; subtle opportunities need review'],
];

const CRIT_MEASURED_ON_RENDER = new Set([
  'creative composition',
  'motion design',
  'typography',
  'visual hierarchy',
  'pacing and rhythm',
  'transition suitability',
  'audio treatment',
  'colour consistency',
  'subject visibility',
  'image quality',
]);
const CRIT_HEURISTIC_ONLY = new Set([
  'narrative coherence',
  'visual storytelling',
  'editorial relevance',
  'audience comprehension',
  'asset relevance',
  'instruction compliance',
  'missed creative opportunities',
]);

export function creativeOpportunities(tl: Timeline, words: TlWord[], opts: EditorialOptions): EditorialFinding[] {
  const placed = layout(tl), findings: EditorialFinding[] = [];
  const scenes = (tl.scenes ?? []).flatMap((e) => { try { return [{ id: e.id, at: sceneRange(tl, words, e.spec) }]; } catch { return []; } });
  const graphics = [...tl.gfx.flatMap((g) => { const t = resolveRef(placed, g.ref); return t === undefined ? [] : [{ id: g.id, at: [t, t + g.d] as [number, number] }]; }), ...scenes];
  for (const o of opts.opportunities ?? []) {
    const oppSrc = o.source ?? /^([a-z0-9_-]+):/i.exec(o.id)?.[1];
    const windows = placed.filter((p) => !oppSrc || p.clip.src === oppSrc).flatMap((p) => {
      const a = Math.max(o.at[0], p.clip.in), b = Math.min(o.at[1], p.clip.out);
      return b > a ? [[p.start + (a - p.clip.in) / p.clip.speed, p.start + (b - p.clip.in) / p.clip.speed] as [number, number]] : [];
    });
    for (const at of windows.filter(([a, b]) => b - a >= 1)) {
      const over = graphics.filter((g) => g.at[0] < at[1] && g.at[1] > at[0]);
      if (o.kind === 'motion-graphic' && !over.length) findings.push({ code: 'missing-graphic-opportunity', class: opts.constraints?.graphics === false ? 'preference' : 'advisory', severity: 'advisory', msg: `${o.purpose}; compare a readable graphic against the current restrained edit`, evidence: [`opportunity ${o.id}`, 'no graphic intersects this retained source span', 'adding a graphic is a subjective alternative, not mandatory'], at, detail: { ...(oppSrc && { source: oppSrc }), opportunity: o.id } });
      if (o.kind === 'preserve') for (const g of over) findings.push({ code: 'unnecessary-intervention', class: 'advisory', severity: 'advisory', msg: `${g.id} covers a region intended to preserve the source: ${o.purpose}`, evidence: [`opportunity ${o.id}`, `overlay ${g.at[0]}–${g.at[1]} s`], at, fixOps: [{ op: 'remove', id: g.id }], detail: { scene: g.id, ...(oppSrc && { source: oppSrc }), opportunity: o.id } });
    }
  }
  return findings;
}

const GENRE_WEIGHTS: Record<string, Record<string, number>> = {
  product: { 'visual storytelling': 1.5, 'asset relevance': 1.5, typography: 1.3, 'narrative coherence': 1.3, 'audience comprehension': 1.2 },
  informative: { 'narrative coherence': 1.4, 'audience comprehension': 1.4, typography: 1.2, 'pacing and rhythm': 1.2 },
  educational: { 'audience comprehension': 1.5, 'visual hierarchy': 1.3, typography: 1.3, 'narrative coherence': 1.2 },
  cinematic: { 'colour consistency': 1.5, 'pacing and rhythm': 1.4, 'creative composition': 1.4, 'audio treatment': 1.3 },
  podcast: { 'audio treatment': 1.5, 'subject visibility': 1.4, 'pacing and rhythm': 1.2 },
  sports: { 'pacing and rhythm': 1.5, 'motion design': 1.3, 'creative composition': 1.3 },
};

export type ReviewerKind = 'agent-self-review' | 'independent-critic' | 'human';
export interface InspectedFrameEvidence {
  path: string;
  time?: number;
  observation: string;
  bytes?: number;
  sha256?: string;
  verifiedOnDisk?: boolean;
}
export interface ReviewEvidence {
  reviewerKind: ReviewerKind;
  inspectedFrames: InspectedFrameEvidence[];
  findingsCount?: number;
  verdict?: 'needs-revision' | 'acceptable' | 'accepted';
  summary?: string;
  recordedAt?: string;
  rev?: number;
  reviewSource?: 'mcp-critique' | 'cli-human' | 'qa-input';
}

export function creativeCritique(
  findings: { code: string; msg: string; evidence?: string[]; at?: [number, number]; detail?: Record<string, unknown> }[],
  opts: {
    rendered: boolean;
    range?: [number, number];
    sources: number;
    analysed: number;
    genre?: string;
    hasPresenter?: boolean;
    externalReviewCompleted?: boolean;
    reviewEvidence?: ReviewEvidence & { verifiedFramesCount?: number };
  },
) {
  const gw = (opts.genre ? GENRE_WEIGHTS[opts.genre] : undefined) ?? {};
  const ev = opts.reviewEvidence;
  const verifiedFrames = ev
    ? (ev.verifiedFramesCount ?? ev.inspectedFrames.filter((f) => f.verifiedOnDisk && f.observation.trim().length >= 8).length)
    : 0;
  const hasVerifiedEvidence = verifiedFrames >= 1;
  const visualStatus = hasVerifiedEvidence
    ? (ev!.reviewerKind === 'human'
      ? (ev!.verdict === 'accepted' ? 'human-accepted' : 'human-reviewed')
      : ev!.reviewerKind === 'independent-critic'
        ? 'independently-reviewed'
        : 'agent-self-reviewed')
    : (opts.externalReviewCompleted || ev)
      ? 'unverified-claim'
      : opts.rendered
        ? 'required-inspect-frames'
        : 'blocked-no-render';
  const humanAccepted = visualStatus === 'human-accepted';
  const reviewerKind = hasVerifiedEvidence ? ev!.reviewerKind : undefined;

  const criteria = CRITERIA.map(([name, codes, limitation]) => {
    const matched = findings.filter((f) => codes.test(f.code));
    const notMeasured = (!opts.rendered && /audio|colour|image quality|contrast|repetitive-framing/.test(name)) || (opts.hasPresenter === false && /subject visibility/.test(name));
    const status = matched.length ? 'findings'
      : notMeasured ? 'not-measured'
      : CRIT_HEURISTIC_ONLY.has(name) && !hasVerifiedEvidence ? 'heuristic-clear'
      : CRIT_MEASURED_ON_RENDER.has(name) && !opts.rendered && !hasVerifiedEvidence ? 'heuristic-clear'
      : (CRIT_HEURISTIC_ONLY.has(name) || (!opts.rendered && CRIT_MEASURED_ON_RENDER.has(name))) && hasVerifiedEvidence
        ? (humanAccepted ? 'human-reviewed' : 'agent-reviewed')
        : 'measured';
    const weight = gw[name] ?? 1.0;
    const priority = weight >= 1.4 ? 'critical' : weight >= 1.1 ? 'high' : 'normal';
    return {
      name,
      weight,
      priority,
      status,
      findings: matched.map((f) => ({ code: f.code, ...(SUBJECTIVE_REVIEW_CODES.has(f.code) && { reviewRequired: true }), purpose: f.msg, ...(f.at && { affected: f.at }), evidence: f.evidence ?? f.detail ?? ['existing Inspector measurement'] })),
      limitation,
    };
  }).sort((a, b) => (b.findings.length > 0 ? 1 : 0) - (a.findings.length > 0 ? 1 : 0) || b.weight - a.weight);

  const visualNote =
    visualStatus === 'human-reviewed'
      ? `human frame review recorded without an acceptance verdict; full audiovisual acceptance remains open`
      : visualStatus === 'human-accepted'
      ? `human acceptance recorded with ${verifiedFrames} verified inspected frame(s)`
      : visualStatus === 'independently-reviewed'
        ? `independent critic review recorded with ${verifiedFrames} verified inspected frame(s); final human acceptance still authoritative`
        : visualStatus === 'agent-self-reviewed'
          ? `provisional agent self-review recorded with ${verifiedFrames} verified inspected frame(s); distinct from independent or human acceptance`
          : visualStatus === 'unverified-claim'
            ? 'externalReviewCompleted claimed without verified inspected PNG frames on disk; review remains unverified'
            : 'inspect rendered preview/final PNGs before accepting subjective quality';

  return {
    schema: 'frame.critique/1',
    method: 'deterministic evidence-backed checks + verified multimodal frame evidence; agent self-review never equals human acceptance',
    scope: {
      encodedOutput: opts.rendered,
      externalReviewCompleted: hasVerifiedEvidence && reviewerKind !== 'agent-self-review',
      fullPlaybackVerified: false,
      artifactVerification: 'on-disk frames and reported observations; does not prove playback or reviewer identity',
      ...(reviewerKind && { reviewerKind }),
      verifiedFramesCount: verifiedFrames,
      humanAccepted,
      range: opts.range ?? 'whole production',
      sources: opts.sources,
      analysed: opts.analysed,
      ...(opts.genre && { genre: opts.genre }),
    },
    evaluationLayers: {
      deterministic: { status: opts.rendered ? 'executed-with-render' : 'executed-timeline-only', scope: 'cuts, captions, contrast, geometry, loudness, sync' },
      heuristic: { status: 'executed', warning: 'pattern/text heuristics are hypotheses, never proof of visual quality' },
      visualReview: {
        status: visualStatus,
        ...(reviewerKind && { reviewerKind }),
        humanAccepted,
        verifiedFramesCount: verifiedFrames,
        ...(ev?.inspectedFrames?.length && { framePaths: ev.inspectedFrames.filter((f) => f.verifiedOnDisk).map((f) => f.path) }),
        ...(ev?.summary && { summary: ev.summary }),
        note: visualNote,
      },
    },
    criteria,
    reviewRequired: ['complete video and audio playback', 'narrative meaning and factual context', 'audience comprehension', 'subjective alternatives and approved choices'],
    note: 'measured requires decoded signal measurement; agent-reviewed reflects verified frame inspection by an AI agent (not human acceptance); unverified-claim occurs when externalReviewCompleted lacks on-disk frame evidence; heuristic-clear means structural checks found no violation.',
  };
}

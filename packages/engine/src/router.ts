/**
 * FRAME Phase 9 — workload router. Every production decision is routed to the cheapest method that can make
 * it reliably, in this order:
 *
 *   1. cache          — a verified result whose dependencies (media hash, versions, inputs) are unchanged
 *   2. deterministic  — measurable rules and algorithms (pause removal, loudness, cut-safe framing, …).
 *                       Heuristic rules are labelled as such: they are not semantic understanding.
 *   3. local-light    — small local models above their measured confidence threshold
 *   4. local-heavy    — larger local models, only when justified (e.g. several faces for speaker detection)
 *   5. external       — an outside reasoner (agent, LLM or person) for what stays ambiguous, low-confidence
 *                       or subjective. FRAME never calls one itself; it returns a compact question.
 *
 * The route log makes the division of labour auditable: what was decided locally, and what still needs
 * someone else.
 */
export type Tier = 'cache' | 'deterministic' | 'local-light' | 'local-heavy' | 'external';
export const TIERS: Tier[] = ['cache', 'deterministic', 'local-light', 'local-heavy', 'external'];

export interface RouteInput {
  task: string;
  /** A verified cached result exists and its dependencies match. */
  cached?: boolean;
  /** A rule or algorithm decides it (set `heuristic` when the rule approximates a judgement). */
  deterministic?: boolean; heuristic?: boolean;
  /** Local model confidence and the threshold measured for it. */
  confidence?: number; threshold?: number;
  /** A heavier local model exists, and the evidence justifies its cost. */
  heavyAvailable?: boolean; heavyJustified?: boolean;
  /** Subjective (taste) or requires a human check (e.g. unreviewed captions). */
  subjective?: boolean; needsReview?: boolean;
  /** Resource budget forbids the heavy route. */
  overBudget?: boolean;
}
export interface Route { task: string; tier: Tier; reason: string }

export function route(i: RouteInput): Route {
  const r = (tier: Tier, reason: string): Route => ({ task: i.task, tier, reason });
  if (i.needsReview) return r('external', 'needs human review before use');
  if (i.subjective) return r('external', 'subjective choice: returned as a question');
  if (i.cached) return r('cache', 'verified cached result, dependencies unchanged');
  if (i.deterministic) return r('deterministic', i.heuristic ? 'rule-based heuristic (not semantic understanding)' : 'measurable algorithm');
  if (i.confidence !== undefined && i.confidence >= (i.threshold ?? 0.5)) return r('local-light', `local model confident (${i.confidence} ≥ ${i.threshold ?? 0.5})`);
  if (i.heavyAvailable && i.heavyJustified && !i.overBudget) return r('local-heavy', 'larger local model justified by the evidence');
  if (i.heavyAvailable && i.overBudget) return r('external', 'heavier local model exceeds the resource budget');
  return r('external', i.confidence !== undefined ? `low confidence (${i.confidence}); abstained` : 'no reliable local method');
}

export function routeSummary(routes: Route[]): Record<Tier, number> {
  return Object.fromEntries(TIERS.map((t) => [t, routes.filter((x) => x.tier === t).length])) as Record<Tier, number>;
}

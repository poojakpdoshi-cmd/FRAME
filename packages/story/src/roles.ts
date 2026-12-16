/**
 * Story roles: one vocabulary for what a stretch of speech does in the story, shared by the structure library, the
 * story reader, the `story` op and the self-check. FRAME's older readers each keep their own smaller vocabulary
 * (creative.ts roles, understanding.ts purposes, visuals.ts beat kinds, moments.ts moment kinds); the maps here say how
 * a role reads in each, so a role the agent labels (in any language) reaches all of them.
 */
import type { BeatKind } from './visuals.ts';
import type { MomentKind } from './moments.ts';

export const ROLES = [
  'hook', 'context', 'problem', 'stakes', 'promise', 'reveal', 'solution', 'demo', 'step', 'example', 'proof', 'result',
  'comparison', 'objection', 'turn', 'lesson', 'recap', 'cta', 'chapter', 'aside',
] as const;
export type StoryRole = (typeof ROLES)[number];
export const isRole = (x: string): x is StoryRole => (ROLES as readonly string[]).includes(x);

/** What each role means, for the agent's help and the sentence table. */
export const ROLE_MEANING: Record<StoryRole, string> = {
  hook: 'the opening that earns the next seconds',
  context: 'who, what or the common belief the talk starts from',
  problem: 'the pain or mistake',
  stakes: 'what it costs if nothing changes',
  promise: 'what the viewer will get ("in this video…")',
  reveal: 'the answer or product named for the first time',
  solution: 'how the answer works',
  demo: 'the thing shown working on screen',
  step: 'one step of a how-to or one item of a list',
  example: 'a concrete case',
  proof: 'a figure, test or result that backs a claim',
  result: 'the payoff: what changes for the viewer',
  comparison: 'this against that',
  objection: 'the doubt the viewer has, answered',
  turn: 'the twist: "but actually…"',
  lesson: 'the takeaway',
  recap: 'the summary of the steps or points',
  cta: 'the one ask: follow, comment, try',
  chapter: 'a long video\'s section opening',
  aside: 'said, but not part of the spine (kept or cut by choice)',
};

/** The beat kind the visuals planner gives a role, when the role decides it alone (others keep the planner's reading). */
export function roleBeatKind(r: StoryRole): BeatKind | undefined {
  switch (r) {
    case 'hook': return 'hook';
    case 'cta': return 'cta';
    case 'reveal': return 'reveal';
    case 'demo': return 'product';
    case 'problem': case 'stakes': return 'problem';
    case 'context': case 'aside': case 'promise': case 'lesson': return 'plain';
    default: return undefined;
  }
}

/** The moment a role opens in the effects planner: a new point, a turn, the ask. */
export function roleMoment(r: StoryRole): MomentKind | undefined {
  if (r === 'hook') return 'hook';
  if (r === 'cta') return 'cta';
  if (r === 'turn' || r === 'objection') return 'contrast';
  if (['reveal', 'solution', 'step', 'chapter', 'result', 'recap', 'lesson', 'demo', 'proof', 'comparison'].includes(r)) return 'topic';
  return undefined;
}

/** The creative planner's role (creative.ts) for a story role. */
export function roleCreative(r: StoryRole): 'hook' | 'setup' | 'point' | 'example' | 'payoff' | 'cta' {
  if (r === 'hook') return 'hook';
  if (r === 'cta') return 'cta';
  if (r === 'example' || r === 'demo') return 'example';
  if (r === 'context' || r === 'problem' || r === 'stakes' || r === 'promise' || r === 'objection') return 'setup';
  if (r === 'result' || r === 'lesson' || r === 'recap') return 'payoff';
  return 'point';
}

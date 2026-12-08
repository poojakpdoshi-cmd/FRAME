/**
 * FRAME Phase 11 — open-ended content understanding and creative opportunity discovery.
 *
 * Genre is a signal, not the architecture. Footage is split into segments (sentences grouped up to ~10 s, and
 * speech-free stretches by shot), and each segment gets composable attributes with evidence: communication
 * purpose, referents (products, interface elements, actions, figures, lists), what is already visible (scene type,
 * on-screen text, presenter, motion) and information density. From those, opportunities are derived — what the
 * audience would benefit from in that segment — each with timestamps, purpose, evidence, confidence, priority
 * (essential / recommended / optional), the asset it needs and alternatives. Preserving the original footage is
 * an opportunity in its own right.
 *
 * Rules here are transparent heuristics over measured signals, not semantic understanding; low-confidence
 * interpretations are not acted on, and what cannot be resolved locally (a missing genuine asset, a taste call)
 * is returned as a compact question.
 */
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { search, type LibraryEntry } from '../../media/src/library.ts';
import { burnedCaptions } from '../../media/src/layout.ts';
import { sentences } from '../../speech/src/analyze.ts';
import { FrameError } from '../../core/src/index.ts';

type W = { w: string; s: number; e: number; speaker?: string };
export type Purpose = 'demonstrate' | 'explain' | 'claim' | 'list' | 'hook' | 'cta' | 'narrative' | 'statement' | 'ambient' | 'concept' | 'identity' | 'proof' | 'comparison';
export interface Referent { kind: 'product' | 'ui' | 'action' | 'figure' | 'step'; text: string; t: number }
export const PURPOSES: readonly Purpose[] = ['demonstrate', 'explain', 'claim', 'list', 'hook', 'cta', 'narrative', 'statement', 'ambient', 'concept', 'identity', 'proof', 'comparison'];
/**
 * Where a conclusion came from: `measured` (deterministic signal: shots, OCR, motion, timing), `heuristic` (FRAME's
 * transparent rules over measured signals), `model` (an agent's semantic conclusion via frame.understanding/1), `user`
 * (an explicit instruction). Measured observations are never overwritten by model conclusions.
 */
export type Origin = 'measured' | 'heuristic' | 'model' | 'user';
export type RelationKind = 'dependsOn' | 'contrasts' | 'evidences' | 'escalates' | 'resolves' | 'repeats';
export interface SegmentRelation { to: string; kind: RelationKind; evidence?: string }
export interface ContradictionNote { segment: string; vs?: string; description: string; evidence: string[]; resolvedBy?: string }
export interface ProductionContext {
  intention?: string;
  subjectMatter?: string;
  audience?: { level?: 'novice' | 'familiar' | 'expert'; priorKnowledge?: string; primaryQuestion?: string };
  emotionalArc?: { segment: string; tone: string; role?: string }[];
  relations?: { from: string; to: string; kind: RelationKind; evidence?: string }[];
  contradictions?: ContradictionNote[];
  uncertainties?: { scope: string; question: string; impact: string }[];
}

/** Model-authored meaning of a segment. Every field drives a decision (see mergeUnderstanding / the Director). */
export interface SegmentMeaning {
  /** What the viewer should understand or feel after this segment. */
  takeaway?: string;
  /** Ideas the segment depends on, with importance 0–1 (≥ 0.7: worth making visible if not already shown). */
  concepts?: { text: string; importance: number }[];
  /** Assumed audience knowledge: novices get explanations made visible, experts are spared basic ones. */
  audience?: 'novice' | 'familiar' | 'expert';
  /** Free text, e.g. neutral, excited, serious, humorous, reflective, urgent, emotional, wry. */
  tone?: string;
  /** Segments this one cannot be understood without (narrative dependency: never cut or moved apart). */
  dependsOn?: string[];
  /** Explicit editorial relationship to another segment (dependsOn, contrasts, evidences, escalates, resolves, repeats). */
  relations?: SegmentRelation[];
  /** Unstated subtext or significance that shapes how the segment should be visually supported. */
  implicitMeaning?: string;
  /** Cognitive load of this explanation for the target audience. */
  cognitiveLoad?: 'low' | 'medium' | 'high';
  /** Emotional register/shift (used for pacing, music and hold decisions). */
  emotionalValence?: 'neutral' | 'curious' | 'tense' | 'urgent' | 'reflective' | 'assured' | 'warm';
  /** Words or short phrases that carry the meaning (caption emphasis). */
  emphasis?: string[];
  /** Why this segment should be left untouched (no graphics, punch-ins or cutaways). */
  restraint?: string;
  /** Open ambiguity or uncertainty on this segment that should not be guessed. */
  uncertainty?: string;
  confidence?: number;
  origin?: Origin;
}
export interface Segment {
  id: string; t0: number; t1: number; text: string;
  /** Source asset id (`v1`, `v2`, …) in multi-source productions. */
  source?: string;
  /** Optional anonymous diarization speaker (`SPEAKER_00`, ...) when diarization aligned with words. */
  speaker?: string;
  purpose: { label: Purpose; confidence: number; evidence: string[]; origin?: Origin };
  referents: Referent[];
  visible: { scene?: string; screenText: number; presenter: boolean; motion: number; showsScreen: boolean };
  density: { wps: number; figures: number };
  meaning?: SegmentMeaning;
}

/** Extract source asset prefix (`v3` from `v3:g1`) when a multi-source segment id is source-scoped. */
export function segmentSourceId(id?: string): string | undefined {
  if (!id) return undefined;
  const m = /^([a-z0-9_-]+):/i.exec(id);
  return m?.[1];
}
export type OpportunityKind = 'supporting-visual' | 'motion-graphic' | 'preserve' | 'captions' | 'emphasis' | 'restructure' | 'layout' | 'cta';
export interface Opportunity {
  id: string; segment: string; at: [number, number]; kind: OpportunityKind; purpose: string;
  source?: string;
  priority: 'essential' | 'recommended' | 'optional'; confidence: number; evidence: string[];
  /** What the audience needs to see; genuine = must be a real capture of the product (never generated). */
  need?: { describe: string; query: string; genuine: boolean; found?: { asset: string; score: number; kind: string; matched: string[] } };
  cta?: { title: string; subtitle?: string };
  treatment: string; alternatives: string[];
  origin?: Origin;
}
export interface StructuredGoal { audience?: string; objective?: string; takeaway?: string; cta?: string; tone?: string }
export interface SegmentEvidence {
  scene?: string; screenText: number; presenter: boolean; motion: number; showsScreen: boolean;
  gestures?: number; wps?: number;
}
export interface Understanding {
  segments: Segment[]; opportunities: Opportunity[];
  captions: { needed: boolean; reason: string };
  products: string[];
  glossary?: string[];
  goal?: string | StructuredGoal;
  /** Separate measured-evidence ledger (kept distinct from heuristic/model conclusions). */
  evidence?: Record<string, SegmentEvidence>;
  /** Production-level holistic context: intention, narrative relations, emotional arc, contradictions, open uncertainties. */
  production?: ProductionContext;
  summary: { segments: number; purposes: Partial<Record<Purpose, number>>; essential: number; unresolvedAssets: number };
  /** Model conclusions below the abstention threshold: recorded, never acted on. */
  uncertain?: { segment: string; field: string; proposed: string; confidence: number }[];
  /** How many segment conclusions each origin contributed. */
  provenance?: Partial<Record<Origin, number>>;
}
export interface ExternalUnderstanding {
  schema: 'frame.understanding/1';
  products?: string[];
  glossary?: string[];
  goal?: string | StructuredGoal;
  production?: ProductionContext;
  captions?: { needed: boolean; reason: string };
  segments?: (Partial<Omit<Segment, 'purpose'>> & { purpose?: Partial<Segment['purpose']> })[];
  opportunities?: Partial<Opportunity>[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const UI = /\b(app|apps|interface|ui|screen|dashboard|button|menu|tab|panel|window|editor|canvas|prompt|website|webpage|page|feature|features|settings|template|layout|design|mockup|prototype|tool|toolbar|sidebar|component|components)\b/i;
const ACTION = /\b(click|clicking|tap|type|typing|drag|drop|select|open|upload|generate|generates|generating|export|paste|press|scroll|create|creates|build|builds|edit|enter|choose|pick|hit|switch|toggle)\b/i;
const DEICTIC = /\b(here|look|see|watch|this (button|screen|page|panel|tab|one|app|tool)|right here|as you can see|let me show|i'll show|showing|shows)\b/i;
const EXPLAIN = /\b(because|how|works|means|so that|which is|that's why|why|the reason|in other words)\b/i;
const CTA = /\b(follow (me|us|for|along)|subscribe|comment below|link in|share this|save this|try it|let me know|check out|dm me)\b/i;
const COMPARE = /\b(vs\.?|versus|compared to|instead of|rather than|on one hand|difference between|whereas|unlike|before and after)\b/i;
const IDENTITY = /\b(my name is|i'm |i am |welcome to|founder of|we build)\b/i;
const CONCEPT = /\b(think of|like a|pipeline|architecture|under the hood|works by|workflow|mechanism|means that|triggers?|blocks?|prevents?|transforms?|converts?|routes?|filters?|exploits?|verifies?)\b/i;
const PROOF = /\b(benchmark|latency|faster|slower|saved|reduced|doubled|tripled|tested|measured)\b/i;
const STOPCAPS = new Set(['I', 'The', 'A', 'An', 'And', 'But', 'So', 'This', 'That', 'It', 'You', 'We', 'They', 'He', 'She', 'If', 'Then', 'Now', 'Here', 'There', 'What', 'Why', 'How', 'When', 'Look', 'Okay', 'OK', 'Yes', 'No', 'Hey', 'Hi', 'Today', 'Tomorrow', 'Yesterday', 'Also', 'Just', 'Every', 'All', 'My', 'Our', 'Your', 'On', 'In', 'At', 'For', 'By', 'From', 'With', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);

/** Product / proper names: capitalized runs not at a sentence start (plus names the user gave). */
export function productNames(words: W[], hint?: string): string[] {
  const found = new Map<string, number>();
  for (let k = 0; k < words.length; k++) {
    const startOfSentence = k === 0 || /[.!?]$/.test(words[k - 1]!.w);
    const tok = words[k]!.w.replace(/[^\p{L}\p{M}\p{N}'-]/gu, '');
    const clean = (x: string) => x.replace(/[^\p{L}\p{M}\p{N}'-]/gu, '');
    // A capitalized compound with a lowercase head ("AI-generated", "AI-powered") is an adjective, not a name.
    if (!/^\p{Lu}/u.test(tok) || STOPCAPS.has(tok) || /^[\p{L}\p{M}\p{N}]+-\p{Ll}+$/u.test(tok) || (startOfSentence && !(words[k + 1] && /^\p{Lu}/u.test(words[k + 1]!.w) && !STOPCAPS.has(clean(words[k + 1]!.w))))) continue;
    let run = tok, j = k + 1;
    while (j < words.length && /^\p{Lu}/u.test(words[j]!.w) && !STOPCAPS.has(clean(words[j]!.w)) && !/[.!?,]$/.test(words[j - 1]!.w)) { run += ` ${words[j]!.w.replace(/[^\p{L}\p{M}\p{N}'-]/gu, '')}`; j++; }
    found.set(run, (found.get(run) ?? 0) + 1); k = j - 1;
  }
  const out = [...found].filter(([n, c]) => c >= 2 || n.includes(' ')).map(([n]) => n);
  return [...new Set([...(hint ? [hint] : []), ...out])].slice(0, 5);
}

export function segmentContent(words: W[], a: FootageAnalysis, opts: { products?: string[] } = {}): Segment[] {
  const products = opts.products ?? productNames(words);
  const ss = sentences(words as never, 0.75);
  // Group short sentences up to ~10 s so a segment is a unit of communication, not a fragment.
  const groups: { t0: number; t1: number; text: string; w: W[] }[] = [];
  for (const s of ss) {
    const ws = words.slice(s.w0, s.w1 + 1), l = groups.at(-1);
    if (l && s.s - l.t1 < 0.8 && s.e - l.t0 <= 10 && l.t1 - l.t0 < 3) { l.t1 = s.e; l.text += ` ${s.text}`; l.w.push(...ws); }
    else groups.push({ t0: s.s, t1: s.e, text: s.text, w: [...ws] });
  }
  // Speech-free stretches ≥ 2 s become ambient segments (by shot).
  const ambient: typeof groups = [];
  let cursor = 0;
  for (const g of [...groups, { t0: a.asset.analyzedSeconds, t1: a.asset.analyzedSeconds, text: '', w: [] }]) {
    if (g.t0 - cursor >= 2) for (const sh of a.observed.shots.filter((x) => x.t1 > cursor && x.t0 < g.t0)) {
      const t0 = Math.max(cursor, sh.t0), t1 = Math.min(g.t0, sh.t1);
      if (t1 - t0 >= 1.5) ambient.push({ t0, t1, text: '', w: [] });
    }
    cursor = Math.max(cursor, g.t1);
  }
  const all = [...groups, ...ambient].sort((x, y) => x.t0 - y.t0);
  const sceneAt = (t0: number, t1: number) => {
    const ov = (a.inferred.sceneTypes ?? []).map((st) => { const sh = a.observed.shots.find((x) => x.id === st.shot); return sh ? { st, d: Math.min(t1, sh.t1) - Math.max(t0, sh.t0) } : undefined; }).filter((x): x is { st: NonNullable<FootageAnalysis['inferred']['sceneTypes']>[number]; d: number } => !!x && x.d > 0);
    return ov.sort((p, q) => q.d - p.d)[0]?.st;
  };
  const motionAt = (t0: number, t1: number) => { const m = a.observed.motion.slice(Math.floor(t0 * 2), Math.max(Math.floor(t0 * 2) + 1, Math.ceil(t1 * 2))); return m.length ? m.reduce((s, v) => s + v, 0) / m.length : 0; };
  return all.map((g, k) => {
    const text = g.text, ev: string[] = [], refs: Referent[] = [];
    for (const w of g.w) {
      const c = w.w.replace(/[^\p{L}\p{M}\p{N}%'-]/gu, '');
      if (UI.test(c)) refs.push({ kind: 'ui', text: c.toLowerCase(), t: w.s });
      else if (ACTION.test(c)) refs.push({ kind: 'action', text: c.toLowerCase(), t: w.s });
      else if (/\d/.test(c)) refs.push({ kind: 'figure', text: c, t: w.s });
    }
    for (const p of products) { const i = text.toLowerCase().indexOf(p.toLowerCase()); if (i >= 0) refs.push({ kind: 'product', text: p, t: g.t0 }); }
    const st = sceneAt(g.t0, g.t1);
    const screenWords = (a.observed.text ?? []).filter((x) => x.t >= g.t0 - 0.5 && x.t <= g.t1 + 0.5).reduce((s, x) => Math.max(s, x.text.split(/\s+/).length), 0);
    const visible = { scene: st?.label, screenText: screenWords, presenter: !!(a.inferred.presenter && a.inferred.presenter.confidence >= 0.5) || st?.label === 'talking-head', motion: r2(motionAt(g.t0, g.t1)), showsScreen: st?.label === 'screen' || screenWords >= 6 };
    // Purpose: first matching rule with its evidence; confidence grows with independent cues.
    let label: Purpose = 'statement', conf = 0.4;
    const has = (kind: Referent['kind']) => refs.some((r) => r.kind === kind);
    if (!text) { label = 'ambient'; conf = 0.8; ev.push('no speech'); }
    else if (CTA.test(text)) { label = 'cta'; conf = 0.75; ev.push('call-to-action wording'); }
    else if ((has('ui') || has('product')) && (has('action') || DEICTIC.test(text))) { label = 'demonstrate'; conf = 0.55 + (DEICTIC.test(text) ? 0.15 : 0) + (has('action') ? 0.1 : 0) + (has('product') ? 0.1 : 0); ev.push(`interface/product terms (${refs.filter((r) => r.kind === 'ui' || r.kind === 'product').map((r) => r.text).slice(0, 3).join(', ')})`, ...(has('action') ? ['action verb'] : []), ...(DEICTIC.test(text) ? ['points at something ("here", "look", "see")'] : [])); }
    else if (COMPARE.test(text)) { label = 'comparison'; conf = 0.62; ev.push('comparison language'); }
    else if (has('figure') && PROOF.test(text)) { label = 'proof'; conf = 0.65; ev.push('measured proof/benchmark'); }
    else if (has('figure')) { label = 'claim'; conf = 0.6; ev.push('figure'); }
    else if (/\b(first|second|third|next|then|finally|step)\b/i.test(text) && text.split(',').length >= 2) { label = 'list'; conf = 0.55; ev.push('enumeration'); }
    else if (k === 0 && /\?/.test(text)) { label = 'hook'; conf = 0.6; ev.push('opening question'); }
    else if (k <= 1 && IDENTITY.test(text)) { label = 'identity'; conf = 0.6; ev.push('presenter/brand introduction'); }
    else if (CONCEPT.test(text)) { label = 'concept'; conf = 0.55; ev.push('conceptual/workflow explanation'); }
    else if (EXPLAIN.test(text)) { label = 'explain'; conf = 0.5; ev.push('explanatory connective'); }
    else if (has('product')) { label = 'statement'; conf = 0.5; ev.push('mentions a product'); }
    const dur = Math.max(0.1, g.t1 - g.t0);
    const spCount = new Map<string, number>();
    for (const wd of g.w) if (wd.speaker) spCount.set(wd.speaker, (spCount.get(wd.speaker) ?? 0) + 1);
    const domSpeaker = spCount.size ? [...spCount.entries()].sort((a, b) => b[1] - a[1])[0]![0] : undefined;
    return { id: `g${k + 1}`, t0: r2(g.t0), t1: r2(g.t1), text: text.slice(0, 200), ...(domSpeaker && { speaker: domSpeaker }), purpose: { label, confidence: r2(Math.min(0.95, conf)), evidence: ev }, referents: refs.slice(0, 8), visible, density: { wps: r2(g.w.length / dur), figures: refs.filter((r) => r.kind === 'figure').length } };
  });
}

/** Derive concise end-card headline + subtitle directly from spoken CTA text. */
export function ctaWording(text: string, product?: string): { title: string; subtitle?: string } {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const hasLinkBio = /\blink in\b/i.test(cleaned);
  const actMatch = /\b(try|follow|subscribe|check out|download|start|get|visit|save|share|comment)\b(?:\s+([A-Za-z0-9_-]+(?:\s+[A-Za-z0-9_-]+)?))?/i.exec(cleaned);
  const verb = actMatch?.[1] ? actMatch[1][0]!.toUpperCase() + actMatch[1]!.slice(1).toLowerCase() : 'Learn More';
  const obj = actMatch?.[2] && !/^(this|it|now|today|for|below|to)$/i.test(actMatch[2]) ? actMatch[2].replace(/[.!?,]+$/, '') : (product ?? '');
  const title = obj && !verb.toLowerCase().includes(obj.toLowerCase()) ? `${verb} ${obj}`.slice(0, 32) : (product ? `Try ${product}` : verb);
  const subtitle = hasLinkBio ? 'Link in bio' : /\bcomment\b/i.test(cleaned) ? 'Drop a comment below' : undefined;
  return { title, ...(subtitle && { subtitle }) };
}

/** Library entries that may stand for a real product interface: a genuine capture with a recorded licence. */
const genuineCapture = (e: LibraryEntry) => e.genuine === true && e.licence.status !== 'unknown';

export function discoverOpportunities(segs: Segment[], a: FootageAnalysis, library: LibraryEntry[], opts: { products?: string[]; captions?: boolean; genre?: string } = {}): Understanding {
  const products = opts.products ?? [];
  const ops: Opportunity[] = [];
  const add = (o: Omit<Opportunity, 'id'>) => ops.push({ ...o, id: `o${ops.length + 1}` });
  for (const s of segs) {
    const at: [number, number] = [s.t0, s.t1];
    const prod = s.referents.find((r) => r.kind === 'product')?.text ?? products[0];
    const ui = [...new Set(s.referents.filter((r) => r.kind === 'ui' || r.kind === 'action').map((r) => r.text))].slice(0, 4);
    // 1. The audience needs to SEE something that the footage does not show.
    if ((s.purpose.label === 'demonstrate' || (s.referents.some((r) => r.kind === 'product') && s.referents.some((r) => r.kind === 'ui'))) && !s.visible.showsScreen && s.purpose.confidence >= 0.5) {
      const essential = s.purpose.label === 'demonstrate' && /\b(here|look|see|watch|show)/i.test(s.text);
      const query = [prod, ...ui].filter(Boolean).join(' ');
      const hits = search(library, `${query} ${s.text}`, { max: 5 }).filter((h) => h.usable && h.score >= 0.3);
      // A capture must show what is described: when interface parts are named ("the install button", "the dashboard"),
      // matching the product name alone is not enough — a setup screen does not show a dashboard's button.
      const parts = s.referents.filter((r) => r.kind === 'ui').map((r) => r.text.toLowerCase());
      const shows = (m: string[]) => !parts.length || m.some((t) => parts.some((q) => t === q || t.startsWith(q.slice(0, 5))));
      const hit = hits.map((h) => ({ h, e: library.find((x) => x.id === h.id)! })).find(({ e, h }) => genuineCapture(e) && shows(h.matched));
      add({ segment: s.id, at, kind: 'supporting-visual', purpose: `show ${prod ?? 'the product'}${ui.length ? ` (${ui.join(', ')})` : ''} while it is being described`, priority: essential ? 'essential' : 'recommended', confidence: s.purpose.confidence,
        evidence: [...s.purpose.evidence, `footage shows ${s.visible.scene ?? 'no screen content'}${s.visible.presenter ? ' with the presenter' : ''}, not the interface`],
        need: { describe: `a genuine screenshot or screen recording of ${prod ?? 'the product'}${ui.length ? ` showing ${ui.join(', ')}` : ''}`, query, genuine: true, ...(hit && { found: { asset: hit.e.id, score: hit.h.score, kind: hit.e.kind, matched: hit.h.matched } }) },
        treatment: hit ? (hit.e.kind === 'image' || hit.e.kind === 'svg' ? 'cutaway: full-frame screenshot, contained (readable), presenter audio continues' : 'cutaway: screen recording over the presenter audio') : 'request the genuine asset; do not substitute stock or generated images',
        alternatives: ['picture-in-picture with the presenter', 'split screen presenter + interface', 'keep the presenter if the interface is not essential'] });
    }
    // 2. Figures, comparisons, proofs, concepts, lists and explicit personal introductions benefit from a graphic.
    const explicitPersonIntro = /\b(my name is|i'm |i am |founder of|dr\.|professor|ceo|director)\b/i.test(s.text);
    if ((s.purpose.label === 'claim' || s.purpose.label === 'list' || s.purpose.label === 'comparison' || s.purpose.label === 'proof' || s.purpose.label === 'concept' || (s.purpose.label === 'identity' && explicitPersonIntro)) && s.purpose.confidence >= 0.55 && !s.visible.showsScreen) {
      const trMap: Partial<Record<Purpose, { purpose: string; treatment: string }>> = {
        claim: { purpose: 'make the spoken figure readable', treatment: 'stat graphic' },
        proof: { purpose: 'highlight measured evidence/benchmark', treatment: 'stat_counter or chart graphic' },
        list: { purpose: 'show the enumerated items', treatment: 'icon/list graphic' },
        comparison: { purpose: 'contrast two alternatives clearly', treatment: 'compare side-by-side graphic' },
        concept: { purpose: 'visualize the conceptual flow', treatment: 'animated_diagram or workflow graphic' },
        identity: { purpose: 'introduce the presenter or brand', treatment: 'lower_third name card' },
      };
      const entry = trMap[s.purpose.label]!;
      let conceptNeed: Opportunity['need'] | undefined;
      if (s.purpose.label === 'concept' || s.purpose.label === 'comparison') {
        const kw = s.text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ').split(/\s+/).filter((w) => w.length > 3).slice(0, 5).join(' ');
        if (kw) {
          const hits = search(library, `${prod ?? ''} ${kw}`, { max: 3, usableOnly: true }).filter((h) => h.score >= 0.35);
          const hit = hits[0] ? { h: hits[0], e: library.find((x) => x.id === hits[0]!.id)! } : undefined;
          conceptNeed = {
            describe: `an illustrative visual or diagram supporting: ${kw}`,
            query: kw,
            genuine: false,
            ...(hit && { found: { asset: hit.e.id, score: hit.h.score, kind: hit.e.kind, matched: hit.h.matched } }),
          };
        }
      }
      add({ segment: s.id, at, kind: 'motion-graphic', purpose: entry.purpose, priority: 'recommended', confidence: s.purpose.confidence, evidence: s.purpose.evidence, ...(conceptNeed && { need: conceptNeed }), treatment: entry.treatment, alternatives: ['caption emphasis only', 'no graphic'] });
    }
    if (s.purpose.label === 'cta') {
      const idx = segs.indexOf(s);
      const cta = ctaWording(s.text, prod);
      if (idx < segs.length - 1 && segs.length >= 3 && idx < Math.floor(segs.length * 0.75)) {
        add({ segment: s.id, at, kind: 'restructure', priority: 'recommended', confidence: 0.72, evidence: ['CTA appears mid-video instead of near the ending'], cta, purpose: 'move call-to-action to the closing beat', treatment: 'reorder segment to finale or place end_card at the end', alternatives: ['keep order if intentional'] });
      } else {
        add({ segment: s.id, at, kind: 'cta', priority: 'recommended', confidence: s.purpose.confidence, evidence: s.purpose.evidence, cta, purpose: 'close with a clear action card', treatment: 'end_card closing CTA', alternatives: ['caption emphasis'] });
      }
    }
    // 3. What is already on screen, or speech-free visual moments, should stay uncovered and unmoved.
    if (s.visible.showsScreen) add({ segment: s.id, at, kind: 'preserve', purpose: 'the footage already shows the information: do not cover it with graphics or zooms', priority: 'essential', confidence: 0.75, evidence: [`scene ${s.visible.scene ?? '?'}, ${s.visible.screenText} OCR words`], treatment: 'no overlays; captions only outside the text area', alternatives: ['zoom into the relevant region'] });
    else if (s.purpose.label === 'ambient' && (s.visible.motion >= 6 || ['scenery', 'performance', 'sports'].includes(s.visible.scene ?? ''))) add({ segment: s.id, at, kind: 'preserve', purpose: 'a speech-free visual moment carries itself: keep it uninterrupted', priority: 'recommended', confidence: 0.6, evidence: [`no speech, motion ${s.visible.motion}, scene ${s.visible.scene ?? '?'}`], treatment: 'no graphics, captions or punch-ins', alternatives: ['music cue', 'trim if pacing demands'] });
    // 4. Negative-space composition opportunity when camera frames an off-centre subject or quiet upper zone (#55).
    const quietZone = (a.inferred.quietRegions ?? []).find((q) => q.w * q.h >= 0.12 && q.activity < 0.2);
    if (quietZone && s.visible.presenter && !s.visible.showsScreen && !ops.some((o) => o.segment === s.id)) {
      add({ segment: s.id, at, kind: 'layout', purpose: `place a concise visual note in the quiet negative space (${Math.round(quietZone.w * 100)}×${Math.round(quietZone.h * 100)}% clean area)`, priority: 'optional', confidence: 0.55, evidence: [`quiet region at (${quietZone.x}, ${quietZone.y}) activity ${quietZone.activity}`], treatment: 'place:"free" graphic or lower/upper clean band aligned away from presenter', alternatives: ['crop tighter with shot framing to remove dead space'] });
    }
    // 5. A long talking stretch with nothing else to show: an optional emphasis, never forced.
    if (s.text && s.t1 - s.t0 >= 8 && !ops.some((o) => o.segment === s.id && o.kind !== 'preserve')) add({ segment: s.id, at, kind: 'emphasis', purpose: 'vary a long static stretch', priority: 'optional', confidence: 0.45, evidence: [`${r2(s.t1 - s.t0)} s of speech without other visual support`], treatment: 'one restrained punch-in on a sentence start', alternatives: ['leave as is'] });
  }
  // Captions: sound-off viewing needs them when there is speech, unless the footage already carries them.
  const speech = segs.filter((s) => s.text);
  const words = speech.flatMap((s) => s.text.toLowerCase().split(/\W+/).filter((x) => x.length > 3));
  const ocr = (a.observed.text ?? []).filter((x) => (x.y ?? 0.8) > 0.55).flatMap((x) => x.text.toLowerCase().split(/\W+/).filter((y) => y.length > 3));
  const overlap = words.length ? words.filter((w) => ocr.includes(w)).length / words.length : 0;
  const burned = burnedCaptions(a.inferred.layout);
  const captions = opts.captions !== undefined ? { needed: opts.captions, reason: 'explicit user instruction' }
    : !speech.length ? { needed: false, reason: 'no speech in the footage' }
    : overlap >= 0.5 ? { needed: false, reason: `the footage already carries captions (${Math.round(overlap * 100)} % of spoken words appear as lower-frame text)` }
    : burned ? { needed: false, reason: `the footage appears to carry its own captions: changing text at y ${burned.y0.toFixed(2)}–${burned.y1.toFixed(2)} in most samples (measured without OCR). A second track would double them; confirm on a frame, then mask them and set captions:true if yours should replace them` }
    : { needed: true, reason: 'speech present; viewers often watch without sound' };
  const purposes: Partial<Record<Purpose, number>> = {};
  for (const s of segs) purposes[s.purpose.label] = (purposes[s.purpose.label] ?? 0) + 1;
  return { segments: segs, opportunities: ops, captions, products, summary: { segments: segs.length, purposes, essential: ops.filter((o) => o.priority === 'essential').length, unresolvedAssets: ops.filter((o) => o.need && !o.need.found).length } };
}

export function understand(words: W[], a: FootageAnalysis, library: LibraryEntry[], opts: { product?: string; captions?: boolean; genre?: string; glossary?: string[]; goal?: string | StructuredGoal } = {}): Understanding {
  const products = productNames(words, opts.product);
  const segs = segmentContent(words, a, { products });
  const u = discoverOpportunities(segs, a, library, { products, captions: opts.captions, genre: opts.genre });
  const prodCtx = deriveProductionContext(u.segments, u.opportunities, words, a, opts.goal, opts.genre);
  const evidence = Object.fromEntries(u.segments.map((s) => [s.id, {
    ...(s.visible.scene && { scene: s.visible.scene }),
    screenText: s.visible.screenText,
    presenter: s.visible.presenter,
    motion: s.visible.motion,
    showsScreen: s.visible.showsScreen,
    wps: s.density.wps,
    gestures: (a.observed.gestures ?? []).filter((g) => g.t >= s.t0 && g.t <= s.t1 && g.score >= 0.6).length,
  }]));
  return { ...u, evidence, production: prodCtx, ...(opts.glossary?.length && { glossary: opts.glossary }), ...(opts.goal && { goal: opts.goal }) };
}

/** Infer production-level narrative relations, cognitive load, contradictions, and open uncertainties strictly from evidence. */
export function deriveProductionContext(
  segs: Segment[],
  opps: Opportunity[],
  _words: W[] = [],
  _a?: FootageAnalysis,
  goal?: string | StructuredGoal,
  _genre?: string,
): ProductionContext {
  const relations: NonNullable<ProductionContext['relations']> = [];
  const contradictions: ContradictionNote[] = [];
  const emotionalArc: NonNullable<ProductionContext['emotionalArc']> = [];
  const uncertainties: NonNullable<ProductionContext['uncertainties']> = [];
  const normW = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ').split(/\s+/).filter((x) => x.length > 3);
  const segWords = segs.map((s) => new Set(normW(s.text)));
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const txt = s.text.trim();
    if (i > 0) {
      const prev = segs[i - 1]!;
      if (/^(so|therefore|which means|because|this means|that's why|that is why|just to|instead)\b/i.test(txt)) {
        relations.push({ from: s.id, to: prev.id, kind: /^(instead|but|however|whereas)\b/i.test(txt) ? 'contrasts' : 'dependsOn', evidence: `opening connective references prior beat "${prev.id}"` });
      }
      if ((s.purpose.label === 'proof' || s.purpose.label === 'demonstrate') && ['hook', 'claim', 'concept', 'identity', 'statement'].includes(prev.purpose.label)) {
        relations.push({ from: s.id, to: prev.id, kind: 'evidences', evidence: `${s.purpose.label} supports preceding ${prev.purpose.label}` });
      }
    }
    for (let j = 0; j < i; j++) {
      const aSet = segWords[j]!, bSet = segWords[i]!;
      if (aSet.size >= 4 && bSet.size >= 4) {
        let shared = 0;
        for (const w of bSet) if (aSet.has(w)) shared++;
        const jacc = shared / Math.max(1, Math.min(aSet.size, bSet.size));
        if (jacc >= 0.72) {
          relations.push({ from: s.id, to: segs[j]!.id, kind: 'repeats', evidence: `${Math.round(jacc * 100)}% lexical overlap (possible retake or redundant explanation)` });
        }
      }
    }
    // Contradiction: speech points at/describes interface action while visual shows only talking head with zero screen content.
    if (s.purpose.label === 'demonstrate' && !s.visible.showsScreen && !opps.some((o) => o.segment === s.id && o.need?.found)) {
      contradictions.push({ segment: s.id, description: 'Speech implies live product/UI demonstration while footage shows no screen content and no matching capture is placed yet', evidence: [`scene=${s.visible.scene ?? 'unknown'}`, `screenText=${s.visible.screenText}`] });
    }
    // Emotional trajectory hint
    const tone = s.meaning?.emotionalValence ?? s.meaning?.tone ?? (s.purpose.label === 'hook' ? 'curious/urgent' : s.purpose.label === 'proof' ? 'assured' : s.purpose.label === 'cta' ? 'inviting' : s.purpose.label === 'ambient' ? 'reflective' : 'neutral');
    emotionalArc.push({ segment: s.id, tone, role: s.purpose.label });
    if (s.purpose.confidence < ABSTAIN_BELOW) {
      uncertainties.push({ scope: s.id, question: `Intent of "${s.text.slice(0, 60)}" is low-confidence (${s.purpose.confidence})`, impact: 'Heuristic abstained from choosing an overlay or cut reorder' });
    }
  }
  const intention = typeof goal === 'string' ? goal : goal ? [goal.objective, (goal as { outcome?: string }).outcome, goal.takeaway].filter(Boolean).join(' — ') : undefined;
  const audienceStr = typeof goal === 'object' ? goal?.audience : undefined;
  return {
    ...(intention && { intention }),
    ...(audienceStr && { audience: { priorKnowledge: audienceStr } }),
    emotionalArc,
    relations,
    contradictions,
    ...(uncertainties.length && { uncertainties }),
  };
}

/** Model conclusions below this confidence are recorded as uncertain and never acted on. */
export const ABSTAIN_BELOW = 0.55;
const OPP_KINDS: readonly OpportunityKind[] = ['supporting-visual', 'motion-graphic', 'preserve', 'captions', 'emphasis', 'restructure', 'layout', 'cta'];

/**
 * Validate an untrusted `frame.understanding/1` document (agents are external; their documents are data). Throws
 * E_INPUT with the path of the first problem. `dur` bounds every time when known.
 */
export function validateUnderstanding(raw: unknown, dur = Infinity): ExternalUnderstanding {
  const bad = (msg: string): never => { throw new FrameError('E_INPUT', `understanding: ${msg}`, 'see video_plan {mode:"produce", action:"status", section:"semantics"} for the request packet and field spec'); };
  const d = raw as ExternalUnderstanding;
  if (!d || typeof d !== 'object' || d.schema !== 'frame.understanding/1') bad('schema must be "frame.understanding/1"');
  const txt = (v: unknown, max: number, at: string) => { if (v !== undefined && (typeof v !== 'string' || !v.length || v.length > max || /[\u0000-\u0008\u000e-\u001f]/.test(v))) bad(`${at} must be text ≤ ${max} characters`); };
  const conf = (v: unknown, at: string) => { if (v !== undefined && !(typeof v === 'number' && v >= 0 && v <= 1)) bad(`${at} must be 0–1`); };
  const time = (v: unknown, at: string) => { if (v !== undefined && !(typeof v === 'number' && v >= 0 && v <= dur + 0.5)) bad(`${at} must be seconds within the source (0–${Math.round(dur * 100) / 100})`); };
  const list = (v: unknown, max: number, at: string) => { if (v !== undefined && (!Array.isArray(v) || v.length > max)) bad(`${at} must be a list of ≤ ${max}`); return (v ?? []) as unknown[]; };
  for (const [k, sg] of list(d.segments, 400, 'segments').entries()) {
    const g = sg as NonNullable<ExternalUnderstanding['segments']>[number], at = `segments[${k}]`;
    if (!g || typeof g !== 'object') bad(`${at} must be an object`);
    txt(g.id, 40, `${at}.id`); txt(g.text, 400, `${at}.text`); time(g.t0, `${at}.t0`); time(g.t1, `${at}.t1`);
    if (g.t0 !== undefined && g.t1 !== undefined && !(g.t1 > g.t0)) bad(`${at}: t1 must be after t0`);
    if (!g.id && (g.t0 === undefined || g.t1 === undefined)) bad(`${at} needs an id (from section:"semantics") or t0/t1`);
    if (g.purpose) {
      if (g.purpose.label !== undefined && !PURPOSES.includes(g.purpose.label)) bad(`${at}.purpose.label must be one of ${PURPOSES.join('|')}`);
      conf(g.purpose.confidence, `${at}.purpose.confidence`);
      for (const [j, e] of list(g.purpose.evidence, 8, `${at}.purpose.evidence`).entries()) txt(e, 200, `${at}.purpose.evidence[${j}]`);
    }
    const m = g.meaning;
    if (m !== undefined) {
      if (typeof m !== 'object' || !m) bad(`${at}.meaning must be an object`);
      txt(m.takeaway, 200, `${at}.meaning.takeaway`); txt(m.restraint, 200, `${at}.meaning.restraint`); conf(m.confidence, `${at}.meaning.confidence`);
      for (const [j, c] of list(m.concepts, 8, `${at}.meaning.concepts`).entries()) { const cc = c as { text: unknown; importance: unknown }; txt(cc?.text, 80, `${at}.meaning.concepts[${j}].text`); if (cc?.text === undefined) bad(`${at}.meaning.concepts[${j}] needs text`); conf(cc.importance, `${at}.meaning.concepts[${j}].importance`); }
      for (const [j, e] of list(m.emphasis, 12, `${at}.meaning.emphasis`).entries()) txt(e, 40, `${at}.meaning.emphasis[${j}]`);
      for (const [j, e] of list(m.dependsOn, 6, `${at}.meaning.dependsOn`).entries()) txt(e, 40, `${at}.meaning.dependsOn[${j}]`);
      for (const [j, rel] of list(m.relations, 8, `${at}.meaning.relations`).entries()) {
        const rl = rel as { to?: unknown; kind?: unknown; evidence?: unknown };
        txt(rl?.to, 40, `${at}.meaning.relations[${j}].to`);
        if (rl?.kind !== undefined && !['dependsOn', 'contrasts', 'evidences', 'escalates', 'resolves', 'repeats'].includes(String(rl.kind))) bad(`${at}.meaning.relations[${j}].kind invalid`);
        txt(rl?.evidence, 200, `${at}.meaning.relations[${j}].evidence`);
      }
      txt(m.implicitMeaning, 220, `${at}.meaning.implicitMeaning`);
      txt(m.uncertainty, 200, `${at}.meaning.uncertainty`);
      if (m.cognitiveLoad !== undefined && !['low', 'medium', 'high'].includes(m.cognitiveLoad)) bad(`${at}.meaning.cognitiveLoad must be low|medium|high`);
      if (m.emotionalValence !== undefined && !['neutral', 'curious', 'tense', 'urgent', 'reflective', 'assured', 'warm'].includes(m.emotionalValence)) bad(`${at}.meaning.emotionalValence invalid`);
      if (m.audience !== undefined && !['novice', 'familiar', 'expert'].includes(m.audience)) bad(`${at}.meaning.audience must be novice|familiar|expert`);
      txt(m.tone, 48, `${at}.meaning.tone`);
    }
  }
  if (d.production !== undefined) {
    if (!d.production || typeof d.production !== 'object') bad('production must be an object');
    txt(d.production.intention, 260, 'production.intention');
    txt(d.production.subjectMatter, 200, 'production.subjectMatter');
    for (const [j, rel] of list(d.production.relations, 60, 'production.relations').entries()) {
      const r = rel as { from?: unknown; to?: unknown; evidence?: unknown } | undefined;
      txt(r?.from, 40, `production.relations[${j}].from`);
      txt(r?.to, 40, `production.relations[${j}].to`);
      txt(r?.evidence, 200, `production.relations[${j}].evidence`);
    }
    for (const [j, con] of list(d.production.contradictions, 24, 'production.contradictions').entries()) {
      const c = con as { segment?: unknown; description?: unknown } | undefined;
      txt(c?.segment, 40, `production.contradictions[${j}].segment`);
      txt(c?.description, 240, `production.contradictions[${j}].description`);
    }
  }
  for (const [k, op] of list(d.opportunities, 100, 'opportunities').entries()) {
    const o = op as Partial<Opportunity>, at = `opportunities[${k}]`;
    if (o.kind !== undefined && !OPP_KINDS.includes(o.kind)) bad(`${at}.kind must be one of ${OPP_KINDS.join('|')}`);
    if (o.at !== undefined && !(Array.isArray(o.at) && o.at.length === 2 && o.at[1] > o.at[0])) bad(`${at}.at must be [t0, t1]`);
    if (o.at) { time(o.at[0], `${at}.at[0]`); time(o.at[1], `${at}.at[1]`); }
    txt(o.purpose, 200, `${at}.purpose`); txt(o.treatment, 200, `${at}.treatment`); conf(o.confidence, `${at}.confidence`);
    if (o.priority !== undefined && !['essential', 'recommended', 'optional'].includes(o.priority)) bad(`${at}.priority must be essential|recommended|optional`);
    if (o.need !== undefined) { txt(o.need.describe, 200, `${at}.need.describe`); txt(o.need.query, 120, `${at}.need.query`); if (typeof o.need.genuine !== 'boolean') bad(`${at}.need.genuine must be true or false`); }
  }
  for (const [j, e] of list(d.products, 20, 'products').entries()) txt(e, 60, `products[${j}]`);
  for (const [j, e] of list(d.glossary, 60, 'glossary').entries()) txt(e, 60, `glossary[${j}]`);
  return d;
}

/**
 * Merge an agent-supplied `frame.understanding/1` document over local understanding.
 *
 * Segments match by id, else by the largest time overlap (≥ half of the shorter span); fields merge individually and
 * measured observations (visible, density) are never replaced. A model purpose or meaning below ABSTAIN_BELOW is kept
 * as `uncertain` and not acted on. When the document revises segments, opportunities are re-derived from the merged
 * meaning (`rederive`), so model conclusions reach the plan, acquisition and Director; meaning then refines them:
 * restraint preserves a segment, audience knowledge raises or removes explanations, important concepts that nothing
 * shows become explanation opportunities.
 */
export function mergeUnderstanding(base: Understanding, ext?: ExternalUnderstanding, rederive?: (segs: Segment[]) => Opportunity[]): Understanding {
  const segSource = (g?: { id?: string; source?: string }) => g?.source ?? segmentSourceId(g?.id);
  const tagSeg = (g: Segment): Segment => {
    const src = segSource(g);
    return { ...g, ...(src && { source: src }), purpose: { ...g.purpose, origin: g.purpose.origin ?? 'heuristic' } };
  };
  const tagOpp = (o: Opportunity, seg?: Segment): Opportunity => {
    const src = o.source ?? (seg ? segSource(seg) : segmentSourceId(o.segment ?? o.id));
    return { ...o, ...(src && { source: src }), origin: o.origin ?? 'heuristic' };
  };
  const tag = (u: Understanding): Understanding => {
    const segs = u.segments.map(tagSeg);
    const byId = new Map(segs.map((g) => [g.id, g]));
    return { ...u, segments: segs, opportunities: u.opportunities.map((o) => tagOpp(o, byId.get(o.segment))) };
  };
  if (!ext || ext.schema !== 'frame.understanding/1') return tag(base);
  const uncertain: NonNullable<Understanding['uncertain']> = [];
  const segments = base.segments.map(tagSeg) as Segment[];
  const overlap = (a: { t0: number; t1: number }, b: { t0: number; t1: number }) => Math.max(0, Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0)) / Math.max(1e-3, Math.min(a.t1 - a.t0, b.t1 - b.t0));
  for (const [k, es] of (ext.segments ?? []).entries()) {
    let target = es.id ? segments.find((g) => g.id === es.id) : undefined;
    if (!target && es.t0 !== undefined && es.t1 !== undefined) {
      const span = { t0: es.t0, t1: es.t1 };
      const esSrc = segmentSourceId(es.id);
      target = segments.filter((g) => !esSrc || !g.source || g.source === esSrc).map((g) => ({ g, o: overlap(g, span) })).filter((x) => x.o >= 0.5).sort((x, y) => y.o - x.o)[0]?.g;
    }
    if (!target) {
      if (es.t0 === undefined || es.t1 === undefined || !es.text) continue; // cannot place it
      const src = segmentSourceId(es.id);
      target = { id: es.id ?? `m${k + 1}`, ...(src && { source: src }), t0: es.t0, t1: es.t1, text: es.text, purpose: { label: 'statement', confidence: 0.4, evidence: ['added by frame.understanding/1'], origin: 'model' }, referents: [], visible: es.visible ?? { screenText: 0, presenter: false, motion: 0, showsScreen: false }, density: es.density ?? { wps: 0, figures: 0 } };
      segments.push(target);
    }
    if (es.purpose?.label) {
      const c = es.purpose.confidence ?? 0.8;
      if (c < ABSTAIN_BELOW) uncertain.push({ segment: target.id, field: 'purpose', proposed: es.purpose.label, confidence: c });
      else target.purpose = { label: es.purpose.label, confidence: c, evidence: es.purpose.evidence?.length ? es.purpose.evidence : ['frame.understanding/1'], origin: 'model' };
    }
    if (es.referents?.length) target.referents = [...target.referents, ...es.referents.filter((r) => !target!.referents.some((x) => x.kind === r.kind && x.text === r.text))].slice(0, 12);
    if (es.meaning) {
      const c = es.meaning.confidence ?? es.purpose?.confidence ?? 0.8;
      if (c < ABSTAIN_BELOW) uncertain.push({ segment: target.id, field: 'meaning', proposed: es.meaning.takeaway ?? es.meaning.restraint ?? 'meaning', confidence: c });
      else target.meaning = { ...target.meaning, ...es.meaning, confidence: c, origin: 'model' };
    }
  }
  segments.sort((x, y) => x.t0 - y.t0);
  const segById = new Map(segments.map((g) => [g.id, g]));
  const revised = (ext.segments?.length ?? 0) > 0;
  let opportunities: Opportunity[] = (revised && rederive ? rederive(segments) : base.opportunities).map((o) => tagOpp(o, segById.get(o.segment)));
  // Meaning refines the opportunities (decisions carry the model's reason as evidence).
  for (const g of segments) {
    const m = g.meaning;
    if (!m) continue;
    const gSrc = segSource(g);
    const sameSrc = (o: Opportunity) => {
      const oSrc = o.source ?? segmentSourceId(o.segment);
      return !gSrc || !oSrc || gSrc === oSrc;
    };
    const mine = (o: Opportunity) => sameSrc(o) && (o.segment === g.id || (o.at[0] < g.t1 && o.at[1] > g.t0));
    if (m.restraint) {
      opportunities = opportunities.filter((o) => !mine(o) || o.kind === 'captions' || o.kind === 'preserve');
      if (!opportunities.some((o) => mine(o) && o.kind === 'preserve')) opportunities.push({ id: `${g.id}-keep`, segment: g.id, ...(gSrc && { source: gSrc }), at: [g.t0, g.t1], kind: 'preserve', purpose: `leave this moment untouched: ${m.restraint}`, priority: 'essential', confidence: m.confidence ?? 0.8, evidence: [`model: ${m.restraint}`], treatment: 'no graphics, punch-ins or cutaways', alternatives: [], origin: 'model' });
      continue;
    }
    const explains = (o: Opportunity) => mine(o) && o.kind === 'motion-graphic' && ['concept', 'explain'].includes(g.purpose.label);
    if (m.audience === 'expert') opportunities = opportunities.filter((o) => !explains(o));
    if (m.audience === 'novice') opportunities = opportunities.map((o) => explains(o) ? { ...o, priority: 'essential' as const, evidence: [...o.evidence, 'model: a novice audience needs this made visible'] } : o);
    const key = (m.concepts ?? []).filter((c) => c.importance >= 0.7).sort((x, y) => y.importance - x.importance);
    // The model's concepts replace the keyword guess in an existing explanation's research query (never a genuine need).
    if (key.length) opportunities = opportunities.map((o) => mine(o) && o.kind === 'motion-graphic' && !o.need?.genuine && !o.need?.found
      ? { ...o, need: { describe: `an explanatory visual for ${key.slice(0, 3).map((c) => c.text).join(', ')}${m.takeaway ? ` (${m.takeaway})` : ''}`, query: key.slice(0, 3).map((c) => c.text).join(' '), genuine: false }, evidence: [...o.evidence, `model concept: ${key[0]!.text}`] }
      : o);
    if (key.length && m.audience !== 'expert' && !g.visible.showsScreen && !opportunities.some((o) => mine(o) && (o.kind === 'motion-graphic' || o.kind === 'supporting-visual' || o.kind === 'preserve'))) {
      const query = key.slice(0, 3).map((c) => c.text).join(' ');
      opportunities.push({ id: `${g.id}-concept`, segment: g.id, ...(gSrc && { source: gSrc }), at: [g.t0, g.t1], kind: 'motion-graphic', purpose: `make "${key[0]!.text}" visible${m.takeaway ? `: ${m.takeaway}` : ''}`, priority: m.audience === 'novice' ? 'essential' : 'recommended', confidence: m.confidence ?? 0.8, evidence: [`model: concept "${key[0]!.text}" importance ${key[0]!.importance}`, ...(m.takeaway ? [`takeaway: ${m.takeaway}`] : [])], need: { describe: `an explanatory visual for ${query}`, query, genuine: false }, treatment: 'animated_diagram, kinetic_list or keyword_pop that carries the takeaway', alternatives: ['caption emphasis only', 'no graphic'], origin: 'model' });
    }
  }
  const extOps: Opportunity[] = (ext.opportunities ?? []).map((o, idx): Opportunity => {
    const esSrc = o.source ?? segmentSourceId(o.segment);
    const matchedSeg = o.segment
      ? segById.get(o.segment)
      : segments.find((g) => (!esSrc || !g.source || g.source === esSrc) && o.at && overlap(g, { t0: o.at[0], t1: o.at[1] }) > 0) ?? segments[0];
    const src = esSrc ?? matchedSeg?.source ?? segmentSourceId(matchedSeg?.id);
    return {
      id: o.id ?? `eo${idx + 1}`, segment: matchedSeg?.id ?? o.segment ?? 'g1',
      at: o.at ?? [0, 3], kind: o.kind ?? 'motion-graphic', purpose: o.purpose ?? 'agent-identified opportunity', ...(src && { source: src }),
      priority: o.priority ?? 'recommended', confidence: o.confidence ?? 0.85, evidence: o.evidence?.length ? o.evidence : ['frame.understanding/1'],
      ...(o.need && { need: o.need }), ...(o.cta && { cta: o.cta }), treatment: o.treatment ?? 'directed visual treatment', alternatives: o.alternatives ?? [], origin: 'model',
    };
  }).filter((o) => { if (o.confidence < ABSTAIN_BELOW) { uncertain.push({ segment: o.segment, field: `opportunity ${o.kind}`, proposed: o.purpose, confidence: o.confidence }); return false; } return true; });
  if (extOps.length) opportunities = [...extOps, ...opportunities];
  const purposes: Partial<Record<Purpose, number>> = {};
  for (const g of segments) purposes[g.purpose.label] = (purposes[g.purpose.label] ?? 0) + 1;
  const provenance: Partial<Record<Origin, number>> = {};
  for (const g of segments) provenance[g.purpose.origin ?? 'heuristic'] = (provenance[g.purpose.origin ?? 'heuristic'] ?? 0) + 1;
  const derivedProd = deriveProductionContext(segments, opportunities, [], undefined, ext.goal ?? base.goal);
  const segRelations = segments.flatMap((g) => [
    ...(g.meaning?.dependsOn ?? []).map((to) => ({ from: g.id, to, kind: 'dependsOn' as RelationKind, evidence: 'model dependsOn' })),
    ...(g.meaning?.relations ?? []).map((r) => ({ from: g.id, to: r.to, kind: r.kind, ...(r.evidence && { evidence: r.evidence }) })),
  ]);
  const mergedProd: ProductionContext = {
    ...(base.production ?? {}),
    ...derivedProd,
    ...(ext.production ?? {}),
    relations: [...(ext.production?.relations ?? []), ...segRelations, ...(derivedProd.relations ?? []), ...(base.production?.relations ?? [])]
      .filter((r, i, arr) => arr.findIndex((x) => x.from === r.from && x.to === r.to && x.kind === r.kind) === i)
      .slice(0, 60),
    contradictions: [...(ext.production?.contradictions ?? []), ...(derivedProd.contradictions ?? [])].slice(0, 24),
    emotionalArc: ext.production?.emotionalArc ?? derivedProd.emotionalArc,
    uncertainties: [
      ...(ext.production?.uncertainties ?? []),
      ...uncertain.map((u) => ({ scope: u.segment, question: `Low-confidence conclusion for ${u.field}: "${u.proposed}" (${u.confidence})`, impact: 'Abstained from acting' })),
      ...segments.filter((g) => g.meaning?.uncertainty).map((g) => ({ scope: g.id, question: g.meaning!.uncertainty!, impact: 'Reported open in production context' })),
    ].slice(0, 24),
  };
  return {
    segments, opportunities,
    captions: ext.captions ?? base.captions,
    products: [...new Set([...(ext.products ?? []), ...base.products])],
    glossary: [...new Set([...(base.glossary ?? []), ...(ext.glossary ?? [])])],
    goal: ext.goal ?? base.goal,
    ...(base.evidence && { evidence: base.evidence }),
    production: mergedProd,
    summary: { segments: segments.length, purposes, essential: opportunities.filter((o) => o.priority === 'essential').length, unresolvedAssets: opportunities.filter((o) => o.need && !o.need.found).length },
    ...(uncertain.length && { uncertain }), provenance,
  };
}

/**
 * The provider-independent semantic request: everything an agent (Claude, Codex, Antigravity, …) needs to author or
 * revise a `frame.understanding/1` document, with measured evidence kept apart from FRAME's heuristic conclusions and
 * any model conclusions already accepted. The agent answers with `revise {understanding}`.
 */
export function semanticRequest(u: Understanding, opts: { id: string; goal?: string | StructuredGoal; max?: number } = { id: '?' }) {
  const max = opts.max ?? 80;
  return {
    schema: 'frame.understanding/1',
    task: 'Reason over the whole production as a creative director and editor: user intention, audience knowledge, cognitive load, emotional progression, inter-clip dependencies/contrasts/contradictions, implicit meaning, visual needs, open uncertainties, and deliberate restraint. Separate measured evidence from conclusions; give confidence 0–1 (abstain below 0.55 instead of guessing).',
    ...(opts.goal && { goal: opts.goal }),
    ...(u.production && { productionContext: u.production }),
    labels: PURPOSES,
    fields: {
      'segments[].id': 'the segment id below (or t0/t1 in source seconds for a new span)',
      'segments[].purpose': '{label, confidence 0–1, evidence:[short reasons]}',
      'segments[].meaning': '{takeaway (≤200 chars), implicitMeaning?, cognitiveLoad low|medium|high, emotionalValence?, concepts:[{text (≤80 chars), importance}], audience novice|familiar|expert, tone (≤48 chars), dependsOn:[segment ids], relations:[{to, kind dependsOn|contrasts|evidences|escalates|resolves|repeats, evidence?}], emphasis:[words ≤40 chars], restraint:"why to leave untouched (≤200 chars)", uncertainty?, confidence}',
      'production': '{intention, subjectMatter, audience:{level, priorKnowledge, primaryQuestion}, emotionalArc:[{segment,tone,role}], relations:[{from,to,kind,evidence}], contradictions:[{segment,description,evidence}], uncertainties:[{scope,question,impact}]}',
      opportunities: '[{at:[t0,t1], kind, purpose, priority, confidence, need:{describe, query, genuine}}] for treatments the segments do not imply',
    },
    effects: {
      purpose: 'drives the opportunities (demonstrate → genuine interface capture; claim/proof → stat; list; comparison; concept → diagram; cta → end card) and the opening alternatives (demonstrate → demo-first, proof → result-first, hook → cold-open)',
      restraint: 'the segment is preserved: no graphics, punch-ins or cutaways',
      audience: 'novice raises explanations to essential; expert removes basic explanatory graphics',
      concepts: 'an important concept (≥ 0.7) that nothing shows becomes an explanation opportunity with a research query',
      dependsOn: 'the segment never opens the video, is cut with what it depends on, and a structure that separates them is penalised',
      emphasis: 'caption emphasis words, ahead of lexical and prosodic stress',
    },
    abstainBelow: ABSTAIN_BELOW,
    segments: u.segments.slice(0, max).map((g) => ({
      id: g.id, t0: g.t0, t1: g.t1, text: g.text,
      measured: { scene: g.visible.scene ?? null, showsScreen: g.visible.showsScreen, screenText: g.visible.screenText, presenter: g.visible.presenter, motion: g.visible.motion, wordsPerSecond: g.density.wps },
      [g.purpose.origin === 'model' ? 'model' : 'heuristic']: { purpose: g.purpose.label, confidence: g.purpose.confidence, evidence: g.purpose.evidence.slice(0, 3) },
      ...(g.meaning && { meaning: g.meaning }),
    })),
    ...(u.segments.length > max && { truncated: u.segments.length - max }),
    ...(u.uncertain?.length && { uncertain: u.uncertain }),
    provenance: u.provenance ?? {},
    submit: `video_plan {mode:"produce", action:"revise", id:"${opts.id}", understanding:{schema:"frame.understanding/1", segments:[{id, purpose, meaning}, …]}}`,
  };
}

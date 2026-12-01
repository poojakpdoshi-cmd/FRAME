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
import { sentences } from '../../speech/src/analyze.ts';

type W = { w: string; s: number; e: number };
export type Purpose = 'demonstrate' | 'explain' | 'claim' | 'list' | 'hook' | 'cta' | 'narrative' | 'statement' | 'ambient' | 'concept' | 'identity' | 'proof' | 'comparison';
export interface Referent { kind: 'product' | 'ui' | 'action' | 'figure' | 'step'; text: string; t: number }
export interface Segment {
  id: string; t0: number; t1: number; text: string;
  purpose: { label: Purpose; confidence: number; evidence: string[] };
  referents: Referent[];
  visible: { scene?: string; screenText: number; presenter: boolean; motion: number; showsScreen: boolean };
  density: { wps: number; figures: number };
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
}
export interface StructuredGoal { audience?: string; objective?: string; takeaway?: string; cta?: string; tone?: string }
export interface Understanding {
  segments: Segment[]; opportunities: Opportunity[];
  captions: { needed: boolean; reason: string };
  products: string[];
  glossary?: string[];
  goal?: string | StructuredGoal;
  summary: { segments: number; purposes: Partial<Record<Purpose, number>>; essential: number; unresolvedAssets: number };
}
export interface ExternalUnderstanding {
  schema: 'frame.understanding/1';
  products?: string[];
  glossary?: string[];
  goal?: string | StructuredGoal;
  captions?: { needed: boolean; reason: string };
  segments?: Partial<Segment>[];
  opportunities?: Partial<Opportunity>[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const UI = /\b(app|apps|interface|ui|screen|dashboard|button|menu|tab|panel|window|editor|canvas|prompt|website|webpage|page|feature|features|settings|template|layout|design|mockup|prototype|tool|toolbar|sidebar|component|components)\b/i;
const ACTION = /\b(click|clicking|tap|type|typing|drag|drop|select|open|upload|generate|generates|generating|export|paste|press|scroll|create|creates|build|builds|edit|enter|choose|pick|hit|switch|toggle)\b/i;
const DEICTIC = /\b(here|look|see|watch|this (button|screen|page|panel|tab|one|app|tool)|right here|as you can see|let me show|i'll show|showing|shows)\b/i;
const EXPLAIN = /\b(because|how|works|means|so that|which is|that's why|why|the reason|in other words)\b/i;
const CTA = /\b(follow (me|us|for|along)|subscribe|comment below|link in|share this|save this|try it|let me know|check out|dm me)\b/i;
const COMPARE = /\b(vs\.?|versus|compared to|instead of|rather than|on one hand|difference between)\b/i;
const IDENTITY = /\b(my name is|i'm |i am |welcome to|founder of|we build)\b/i;
const CONCEPT = /\b(think of|like a|pipeline|architecture|under the hood|works by|workflow)\b/i;
const PROOF = /\b(benchmark|latency|faster|slower|saved|reduced|doubled|tripled|tested|measured)\b/i;
const STOPCAPS = new Set(['I', 'The', 'A', 'An', 'And', 'But', 'So', 'This', 'That', 'It', 'You', 'We', 'They', 'He', 'She', 'If', 'Then', 'Now', 'Here', 'There', 'What', 'Why', 'How', 'When', 'Look', 'Okay', 'OK', 'Yes', 'No', 'Hey', 'Hi', 'Today', 'Tomorrow', 'Yesterday', 'Also', 'Just', 'Every', 'All', 'My', 'Our', 'Your']);

/** Product / proper names: capitalized runs not at a sentence start (plus names the user gave). */
export function productNames(words: W[], hint?: string): string[] {
  const found = new Map<string, number>();
  for (let k = 0; k < words.length; k++) {
    const startOfSentence = k === 0 || /[.!?]$/.test(words[k - 1]!.w);
    const tok = words[k]!.w.replace(/[^\p{L}\p{N}'-]/gu, '');
    const clean = (x: string) => x.replace(/[^\p{L}\p{N}'-]/gu, '');
    // A capitalized compound with a lowercase head ("AI-generated", "AI-powered") is an adjective, not a name.
    if (!/^\p{Lu}/u.test(tok) || STOPCAPS.has(tok) || /^[\p{L}\p{N}]+-\p{Ll}+$/u.test(tok) || (startOfSentence && !(words[k + 1] && /^\p{Lu}/u.test(words[k + 1]!.w) && !STOPCAPS.has(clean(words[k + 1]!.w))))) continue;
    let run = tok, j = k + 1;
    while (j < words.length && /^\p{Lu}/u.test(words[j]!.w) && !STOPCAPS.has(clean(words[j]!.w)) && !/[.!?,]$/.test(words[j - 1]!.w)) { run += ` ${words[j]!.w.replace(/[^\p{L}\p{N}'-]/gu, '')}`; j++; }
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
      const c = w.w.replace(/[^\p{L}\p{N}%'-]/gu, '');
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
    return { id: `g${k + 1}`, t0: r2(g.t0), t1: r2(g.t1), text: text.slice(0, 200), purpose: { label, confidence: r2(Math.min(0.95, conf)), evidence: ev }, referents: refs.slice(0, 8), visible, density: { wps: r2(g.w.length / dur), figures: refs.filter((r) => r.kind === 'figure').length } };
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
    // 2. Figures, comparisons, proofs, concepts, identities and enumerations benefit from a graphic.
    if ((s.purpose.label === 'claim' || s.purpose.label === 'list' || s.purpose.label === 'comparison' || s.purpose.label === 'proof' || s.purpose.label === 'concept' || s.purpose.label === 'identity') && s.purpose.confidence >= 0.55 && !s.visible.showsScreen) {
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
        const kw = s.text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter((w) => w.length > 3).slice(0, 5).join(' ');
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
  const captions = opts.captions !== undefined ? { needed: opts.captions, reason: 'explicit user instruction' }
    : !speech.length ? { needed: false, reason: 'no speech in the footage' }
    : overlap >= 0.5 ? { needed: false, reason: `the footage already carries captions (${Math.round(overlap * 100)} % of spoken words appear as lower-frame text)` }
    : { needed: true, reason: 'speech present; viewers often watch without sound' };
  const purposes: Partial<Record<Purpose, number>> = {};
  for (const s of segs) purposes[s.purpose.label] = (purposes[s.purpose.label] ?? 0) + 1;
  return { segments: segs, opportunities: ops, captions, products, summary: { segments: segs.length, purposes, essential: ops.filter((o) => o.priority === 'essential').length, unresolvedAssets: ops.filter((o) => o.need && !o.need.found).length } };
}

export function understand(words: W[], a: FootageAnalysis, library: LibraryEntry[], opts: { product?: string; captions?: boolean; genre?: string; glossary?: string[]; goal?: string | StructuredGoal } = {}): Understanding {
  const products = productNames(words, opts.product);
  const u = discoverOpportunities(segmentContent(words, a, { products }), a, library, { products, captions: opts.captions, genre: opts.genre });
  return { ...u, ...(opts.glossary?.length && { glossary: opts.glossary }), ...(opts.goal && { goal: opts.goal }) };
}

/** Merge an agent-supplied `frame.understanding/1` document over local heuristic understanding. */
export function mergeUnderstanding(base: Understanding, ext?: ExternalUnderstanding): Understanding {
  if (!ext || ext.schema !== 'frame.understanding/1') return base;
  const segments = ext.segments?.length
    ? ext.segments.map((s, idx): Segment => {
        const ref = (s.id ? base.segments.find((b) => b.id === s.id) : undefined) ?? base.segments[idx];
        return {
          id: s.id ?? ref?.id ?? `g${idx + 1}`,
          t0: s.t0 ?? ref?.t0 ?? 0,
          t1: s.t1 ?? ref?.t1 ?? 0,
          text: s.text ?? ref?.text ?? '',
          purpose: s.purpose ?? ref?.purpose ?? { label: 'statement', confidence: 0.7, evidence: ['external understanding'] },
          referents: s.referents ?? ref?.referents ?? [],
          visible: s.visible ?? ref?.visible ?? { screenText: 0, presenter: false, motion: 0, showsScreen: false },
          density: s.density ?? ref?.density ?? { wps: 0, figures: 0 },
        };
      })
    : base.segments;
  const extOps: Opportunity[] = (ext.opportunities ?? []).map((o, idx): Opportunity => ({
    id: o.id ?? `eo${idx + 1}`,
    segment: o.segment ?? segments[0]?.id ?? 'g1',
    at: o.at ?? [0, 3],
    kind: o.kind ?? 'motion-graphic',
    purpose: o.purpose ?? 'agent-identified opportunity',
    ...(o.source && { source: o.source }),
    priority: o.priority ?? 'recommended',
    confidence: o.confidence ?? 0.85,
    evidence: o.evidence?.length ? o.evidence : ['frame.understanding/1'],
    ...(o.need && { need: o.need }),
    treatment: o.treatment ?? 'directed visual treatment',
    alternatives: o.alternatives ?? [],
  }));
  const opportunities = extOps.length ? [...extOps, ...base.opportunities] : base.opportunities;
  const products = [...new Set([...(ext.products ?? []), ...base.products])];
  const purposes: Partial<Record<Purpose, number>> = {};
  for (const s of segments) purposes[s.purpose.label] = (purposes[s.purpose.label] ?? 0) + 1;
  return {
    segments,
    opportunities,
    captions: ext.captions ?? base.captions,
    products,
    glossary: [...new Set([...(base.glossary ?? []), ...(ext.glossary ?? [])])],
    goal: ext.goal ?? base.goal,
    summary: { segments: segments.length, purposes, essential: opportunities.filter((o) => o.priority === 'essential').length, unresolvedAssets: opportunities.filter((o) => o.need && !o.need.found).length },
  };
}

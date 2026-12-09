/**
 * FRAME Phase 8 — creative direction from the transcript and footage evidence.
 *
 *  1. Content understanding: sentences with editorial roles (hook, setup, point, example, payoff, cta),
 *     information value, hook strength, retakes (a line restarted), fillers and stutters.
 *  2. A small, bounded set of candidate structures — chronological, hook-first, highlights — each a list of
 *     source ranges in playback order.
 *  3. A transparent comparison against the request (length, keep/avoid, order), information value, continuity
 *     (dangling references, reordering), hook strength, asset support and production cost.
 *
 * The comparison is a heuristic ranking with its evidence, not a judgement of taste: when two candidates score
 * within 0.05 the choice is reported as an open creative decision.
 */
import { isFiller } from '../../core/src/index.ts';
import { keywords, scoreSentence, sentences, STOPWORDS, type Sentence } from '../../speech/src/analyze.ts';

type W = { w: string; s: number; e: number; p?: number };
export type Role = 'hook' | 'setup' | 'point' | 'example' | 'payoff' | 'cta';
export interface Beat { i: number; s: number; e: number; text: string; role: Role; value: number; hook: number; evidence: string[]; retakeOf?: number; dangling?: boolean }
export interface Understanding { beats: Beat[]; topic: string[]; retakes: number[]; fillers: { s: number; e: number; w: string }[]; stutters: { s: number; e: number; w: string }[] }
/**
 * Structures. The first three are chosen automatically by score; the visual hook alternatives (result-first,
 * demo-first, cold-open) are ranked and reported but applied only when a director or the user selects them
 * (direction.structure / constraints.structure): there is no evidence here that one opening outperforms another.
 */
export const STRUCTURES = ['chronological', 'hook-first', 'highlights', 'result-first', 'demo-first', 'cold-open'] as const;
export type StructureId = (typeof STRUCTURES)[number];
export const SELECT_ONLY: readonly StructureId[] = ['result-first', 'demo-first', 'cold-open'];
/** Structures whose ranges are in playback (not source) order. */
export const REORDERED: readonly StructureId[] = ['hook-first', 'result-first', 'demo-first', 'cold-open'];
/** A semantic decision about a source span, submitted by a director or derived from segment understanding. */
export interface SemanticMark { kind: 'result' | 'demo' | 'hook'; at: [number, number]; why?: string }
export interface Candidate {
  id: StructureId; ranges: [number, number][]; beats: number[]; seconds: number; dropped: number;
  scores: { requirements: number; information: number; continuity: number; hook: number; assets: number; cost: number }; total: number; notes: string[];
}
export interface CreativeInput {
  words: W[]; dur: number; genre: string;
  constraints?: { target?: number; min?: number; keep?: [number, number][]; avoid?: [number, number][]; order?: 'source' | 'any'; structure?: StructureId };
  moments?: { t: number; confidence: number }[]; assetTerms?: string[]; pause?: number; pad?: number;
  /** Semantic decisions (what is the result, where the demonstration is, the strongest moment) — model-independent. */
  marks?: SemanticMark[];
  /** Narrative dependencies (model understanding): the lines in `at` cannot be understood without those in `on`. */
  dependencies?: { at: [number, number]; on: [number, number] }[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']+/gu, '');
const HOOK_WORDS = /\b(why|how|secret|mistake|mistakes|never|always|stop|best|worst|nobody|everyone|truth|wrong|actually|instead|don't|biggest|only|first|imagine|what if)\b/i;
const CTA = /\b(follow|subscribe|comment|link in|share|save this|try it|download|sign up|get started|let me know|check out|dm me)\b/i;
// Short-form openers: name the viewer's situation ("If your …", "When you …") and promise a payoff ("you must see this").
const CONDITIONAL = /^\s*(if|when|whenever) (you|your)\b/i;
const URGENCY = /\b(you (must|need to|have to|should|gotta) (\w+ )?(see|watch|know|try|hear)|must[- ]see|watch (this|till the end|until the end)|don't scroll|stop scrolling)\b/i;
const EXAMPLE = /\b(for example|for instance|like when|imagine|say you|let's say)\b/i;
const PAYOFF = /\b(so the|that's why|that is why|which means|the result|in short|bottom line|the point is|so if you|that is how)\b/i;
const DANGLING = /^(this|that|it|these|those|so|and|but|because|which|then|also|he|she|they)\b/i;

/** Content understanding: roles, value, hook strength, retakes and fillers. */
export function understand(words: W[], moments: { t: number; confidence: number }[] = [], pause = 0.75): Understanding {
  const ss = sentences(words as never, pause);
  const kw = new Set(keywords(words as never, 10).map((k) => k.k));
  const vals = ss.map((x) => scoreSentence(x, words as never, kw));
  const vmax = Math.max(1e-6, ...vals);
  const beats: Beat[] = ss.map((x, k) => {
    const n = x.w1 - x.w0 + 1, ev: string[] = [];
    let hook = 0;
    if (/\?/.test(x.text)) { hook += 0.35; ev.push('question'); }
    if (/\d/.test(x.text)) { hook += 0.25; ev.push('figure'); }
    if (/\byou(r)?\b/i.test(x.text)) { hook += 0.15; ev.push('addresses the viewer'); }
    if (HOOK_WORDS.test(x.text)) { hook += 0.25; ev.push('tension word'); }
    if (CONDITIONAL.test(x.text)) { hook += 0.2; ev.push("names the viewer's situation"); }
    if (URGENCY.test(x.text)) { hook += 0.2; ev.push('promises a payoff'); }
    if (n >= 4 && n <= 16) hook += 0.15; else if (n > 25) hook -= 0.2;
    if (moments.some((m) => m.confidence >= 0.6 && m.t >= x.s && m.t <= x.e)) { hook += 0.15; ev.push('audio/motion peak'); }
    const dangling = k > 0 && DANGLING.test(x.text.trim());
    if (dangling) hook -= 0.3;
    const role: Role = CTA.test(x.text) ? 'cta' : EXAMPLE.test(x.text) ? 'example' : PAYOFF.test(x.text) ? 'payoff' : 'point';
    return { i: k, s: x.s, e: x.e, text: x.text, role, value: r2(Math.max(0, vals[k]!) / vmax), hook: r2(Math.max(0, Math.min(1, hook))), evidence: ev, ...(dangling && { dangling: true }) };
  });
  // Retakes: a sentence whose opening (≥ 3 words, or ≥ 60 % of the shorter) is repeated by one of the next two.
  const retakes: number[] = [];
  const toks = (x: Sentence) => words.slice(x.w0, x.w1 + 1).map((w) => norm(w.w)).filter(Boolean);
  for (let k = 0; k < ss.length; k++) for (const j of [k + 1, k + 2]) {
    if (j >= ss.length) continue;
    const a = toks(ss[k]!), b = toks(ss[j]!);
    let m = 0; while (m < a.length && m < b.length && a[m] === b[m]) m++;
    if (m >= 3 || (m >= 2 && m >= 0.6 * Math.min(a.length, b.length))) { retakes.push(k); beats[k]!.retakeOf = j; break; }
  }
  const fillers = words.filter((w) => isFiller(w.w)).map((w) => ({ s: w.s, e: w.e, w: w.w }));
  // Stutters: an unpunctuated short function word said twice ("I I", "the the"); deliberate repetition
  // ("Go! Go!", "very very") is kept.
  const stutters = words.filter((w, k) => { const a = words[k - 1]; return !!a && norm(w.w) !== '' && norm(w.w) === norm(a.w) && w.s - a.e < 0.4 && !/[.!?,;:]$/.test(a.w) && norm(a.w).length <= 4 && STOPWORDS.has(norm(a.w)) && !/^(very|really|no|so|go)$/.test(norm(a.w)); }).map((w) => ({ s: words[words.indexOf(w) - 1]!.s, e: words[words.indexOf(w) - 1]!.e, w: w.w, k: 0 }));
  return { beats, topic: [...kw].slice(0, 6), retakes, fillers, stutters: stutters.map(({ s, e, w }) => ({ s, e, w })) };
}

/** Speech ranges for a set of sentences: pauses ≥ `pause` removed, fillers, stutters and retakes cut. */
function rangesFor(words: W[], u: Understanding, beatIdx: number[], pause: number, pad: number, dur: number): [number, number][] {
  const cut = (w: W) => u.fillers.some((f) => f.s === w.s) || u.stutters.some((f) => f.s === w.s);
  const out: [number, number][] = [];
  for (const k of beatIdx) {
    const b = u.beats[k]!;
    const ws = words.filter((w) => w.s >= b.s - 1e-6 && w.e <= b.e + 1e-6 && !cut(w));
    const seg: [number, number][] = [];
    for (const w of ws) { const l = seg.at(-1); if (l && w.s - l[1] < pause) l[1] = w.e; else seg.push([w.s, w.e]); }
    out.push(...seg.map(([s, e]) => [r2(Math.max(0, s - pad)), r2(Math.min(dur, e + pad))] as [number, number]));
  }
  // Merge ranges consecutive in playback and source order when the pause between them is shorter than `pause`
  // (a natural pause between sentences is kept; only long ones are removed).
  return out.reduce<[number, number][]>((acc, r) => { const l = acc.at(-1); if (l && r[0] >= l[0] && r[0] - l[1] + 2 * pad < pause) l[1] = Math.max(l[1], r[1]); else acc.push([...r]); return acc; }, []);
}

const len = (rs: [number, number][]) => rs.reduce((s, [a, b]) => s + b - a, 0);

/** Up to three candidate structures, scored and ranked. */
export function candidates(inp: CreativeInput, u = understand(inp.words, inp.moments, inp.pause)): Candidate[] {
  const c = inp.constraints ?? {}, pause = inp.pause ?? 0.6, pad = inp.pad ?? 0.15;
  const usable = u.beats.filter((b) => !u.retakes.includes(b.i) && !(c.avoid ?? []).some(([a, z]) => b.s < z && b.e > a)).map((b) => b.i);
  const mustKeep = (k: number) => (c.keep ?? []).some(([a, z]) => u.beats[k]!.s < z && u.beats[k]!.e > a);
  const target = c.target ?? Infinity;
  // Fit to the target by dropping the least valuable sentences (never must-keep ones), preserving order.
  // Beat k needs beats j (from the model's narrative dependencies).
  const needs = new Map<number, number[]>();
  const hits = (span: [number, number]) => u.beats.filter((b) => b.s < span[1] && b.e > span[0]).map((b) => b.i);
  for (const dpd of inp.dependencies ?? []) for (const k of hits(dpd.at)) needs.set(k, [...new Set([...(needs.get(k) ?? []), ...hits(dpd.on).filter((j) => j !== k)])]);
  const needsEarlier = (k: number) => (needs.get(k) ?? []).some((j) => j < k);
  const opener = (k: number) => !u.beats[k]!.dangling && !needsEarlier(k);
  const fit = (order: number[], budget = target) => {
    let keep = [...order];
    const sec = () => len(rangesFor(inp.words, u, keep, pause, pad, inp.dur));
    for (const k of [...order].sort((a, b) => u.beats[a]!.value - u.beats[b]!.value)) {
      if (sec() <= budget) break;
      if (mustKeep(k) || keep.length <= 1 || k === keep[0] || !keep.includes(k)) continue;
      // Cutting a line also cuts the lines that cannot be understood without it (unless one of them must stay).
      const dependents = keep.filter((x) => (needs.get(x) ?? []).includes(k));
      if (dependents.some(mustKeep)) continue;
      keep = keep.filter((x) => x !== k && !dependents.includes(x));
    }
    return keep;
  };
  const reorderOk = c.order !== 'source' && !['cinematic', 'sports'].includes(inp.genre);
  const hookK = [...usable].sort((a, b) => u.beats[b]!.hook - u.beats[a]!.hook)[0];
  const earlyCtas = reorderOk && usable.length >= 3 ? usable.slice(0, Math.floor(usable.length * 0.75)).filter((k) => u.beats[k]!.role === 'cta' && !mustKeep(k) && !needsEarlier(k)) : [];
  const moveCtaToEnd = (seq: number[]) => earlyCtas.length ? [...seq.filter((k) => !earlyCtas.includes(k)), ...earlyCtas] : seq;
  const baseOrder = fit(usable);
  const out: { id: Candidate['id']; order: number[]; notes: string[]; teaser?: [number, number][]; teaserBeat?: number }[] = [{
    id: 'chronological',
    order: moveCtaToEnd(baseOrder),
    notes: [earlyCtas.length ? 'source order with early CTA moved to closing beat; retakes, fillers and long pauses removed' : 'source order; retakes, fillers and long pauses removed'],
  }];
  if (reorderOk && hookK !== undefined && hookK !== usable[0] && u.beats[hookK]!.hook >= 0.4 && opener(hookK)) {
    // The hook moves with the lines that depend on it (an answer starting "Because…", "So…"), at most two.
    const unit = [hookK];
    for (let k = hookK + 1; k < u.beats.length && unit.length < 3 && u.beats[k]!.dangling; k++) if (usable.includes(k)) unit.push(k);
    out.push({ id: 'hook-first', order: fit(moveCtaToEnd([...unit, ...usable.filter((k) => !unit.includes(k))])), notes: [`opens on "${u.beats[hookK]!.text.slice(0, 60)}" (${u.beats[hookK]!.evidence.join(', ')})${unit.length > 1 ? ` with its ${unit.length - 1} dependent line(s)` : ''}${earlyCtas.length ? '; moved early CTA to closing beat' : ''}, then source order`] });
  }
  // Visual hook alternatives (#52). A mark (director decision or segment purpose) wins over the text heuristics.
  const marked = (kind: SemanticMark['kind']) => {
    const ms = (inp.marks ?? []).filter((m) => m.kind === kind);
    return usable.filter((k) => ms.some((m) => u.beats[k]!.s < m.at[1] && u.beats[k]!.e > m.at[0]));
  };
  const moveFirst = (k: number) => fit(moveCtaToEnd([k, ...usable.filter((x) => x !== k)]));
  if (reorderOk && usable.length >= 3) {
    const resMarked = marked('result').filter((k) => k !== usable[0] && !needsEarlier(k));
    const res = resMarked.at(-1) ?? [...usable].filter((k) => k !== usable[0] && u.beats[k]!.role === 'payoff' && opener(k)).sort((a, b) => u.beats[b]!.value - u.beats[a]!.value)[0];
    if (res !== undefined && res !== usable[0]) out.push({ id: 'result-first', order: moveFirst(res), notes: [`opens on the result "${u.beats[res]!.text.slice(0, 60)}" (${resMarked.length ? 'marked as the result' : 'payoff wording'}), then source order`] });
    const demo = marked('demo').find((k) => k !== usable[0] && !needsEarlier(k));
    if (demo !== undefined && demo !== usable[0]) out.push({ id: 'demo-first', order: moveFirst(demo), notes: [`opens on the demonstration "${u.beats[demo]!.text.slice(0, 60)}" (marked), then source order`] });
    // Cold open: a ≤ 3.5 s teaser of the strongest later moment, then the piece from the top (the moment plays again).
    const tk = marked('hook').find((k) => k !== usable[0] && !needsEarlier(k)) ?? resMarked.find((k) => k !== usable[0])
      ?? [...usable.slice(2)].filter((k) => u.beats[k]!.hook >= 0.4 && opener(k)).sort((a, b) => u.beats[b]!.hook - u.beats[a]!.hook)[0];
    if (tk !== undefined) {
      const b = u.beats[tk]!;
      const ws = inp.words.filter((w) => w.s >= b.s - 1e-6 && w.e <= b.e + 1e-6);
      const stopAt = ws.filter((w) => w.e <= ws[0]!.s + 3.5);
      // End the teaser on a phrase boundary when one exists inside the window (a comma or the sentence end).
      const phraseEnd = [...stopAt].reverse().find((w) => /[,;:.!?]$/.test(w.w)) ?? stopAt.at(-1);
      if (ws.length && phraseEnd && phraseEnd.e - ws[0]!.s >= 1.2) {
        const teaser: [number, number][] = [[r2(Math.max(0, ws[0]!.s - pad)), r2(Math.min(inp.dur, phraseEnd.e + pad))]];
        const body = fit(moveCtaToEnd(usable), target - len(teaser));
        if (body.includes(tk)) out.push({ id: 'cold-open', order: body, teaser, teaserBeat: tk, notes: [`cold open: ${r2(len(teaser))} s teaser of "${ws.slice(0, ws.indexOf(phraseEnd) + 1).map((w) => w.w).join(' ').slice(0, 60)}", then from the top (the moment plays again in place)`] });
      }
    }
  }
  if (Number.isFinite(target)) {
    const best = [...usable].sort((a, b) => u.beats[b]!.value - u.beats[a]!.value);
    const pick: number[] = [];
    for (const k of best) { const t = [...pick, k].sort((a, b) => a - b); if (len(rangesFor(inp.words, u, t, pause, pad, inp.dur)) <= target * 0.9 || mustKeep(k)) pick.push(k); }
    const order = pick.sort((a, b) => a - b).filter((k, _, all) => (needs.get(k) ?? []).every((j) => all.includes(j)));
    if (order.length && order.join() !== out[0]!.order.join()) out.push({ id: 'highlights', order, notes: ['the most informative sentences within 90 % of the target, source order'] });
  }
  const terms = new Set((inp.assetTerms ?? []).map(norm));
  const allValue = usable.reduce((s, k) => s + u.beats[k]!.value, 0) || 1;
  return out.map(({ id, order, notes, teaser, teaserBeat }) => {
    const ranges = [...(teaser ?? []), ...rangesFor(inp.words, u, order, pause, pad, inp.dur)], seconds = r2(len(ranges));
    const lenOk = (c.min === undefined || seconds >= c.min - 0.5) && seconds <= target + 0.5;
    const keepOk = (c.keep ?? []).every(([a, z]) => order.some((k) => u.beats[k]!.s < z && u.beats[k]!.e > a));
    const requirements = (lenOk ? 0.6 : c.min !== undefined && seconds < c.min ? 0.6 * Math.max(0, seconds / c.min) : 0.2) + (keepOk ? 0.4 : 0);
    const information = order.reduce((s, k) => s + u.beats[k]!.value, 0) / allValue;
    const dangling = order.filter((k, j) => u.beats[k]!.dangling && (j === 0 || order[j - 1] !== k - 1)).length;
    const broken = order.filter((k, j) => (needs.get(k) ?? []).some((n) => !order.includes(n) || order.indexOf(n) > j)).length;
    const jumps = order.filter((k, j) => j > 0 && k < order[j - 1]!).length;
    const continuity = Math.max(0, 1 - 0.25 * (dangling + broken) - 0.15 * jumps);
    const hook = u.beats[teaserBeat ?? order[0]!]?.hook ?? 0;
    const said = (k: number) => inp.words.filter((w) => w.s >= u.beats[k]!.s && w.e <= u.beats[k]!.e).map((w) => norm(w.w));
    const assets = terms.size ? order.filter((k) => said(k).some((x) => terms.has(x))).length / Math.max(1, order.length) : 0.5;
    const cost = Math.max(0, 1 - seconds / 180);
    const w = inp.genre === 'cinematic' ? { requirements: 0.35, information: 0.2, continuity: 0.35, hook: 0, assets: 0, cost: 0.1 } : { requirements: 0.3, information: 0.25, continuity: 0.2, hook: 0.15, assets: 0.05, cost: 0.05 };
    const scores = { requirements: r2(requirements), information: r2(information), continuity: r2(continuity), hook: r2(hook), assets: r2(assets), cost: r2(cost) };
    const total = r2(Object.entries(scores).reduce((s, [k, v]) => s + v * w[k as keyof typeof w], 0));
    if (broken) notes.push(`${broken} line(s) play without the context they depend on (cut or moved after them)`);
    if (dangling) notes.push(`${dangling} sentence(s) start with a reference to something cut ("this", "so", …)`);
    if (!lenOk) notes.push(`${seconds} s is outside the requested ${c.min ?? 0}–${Number.isFinite(target) ? target : '∞'} s`);
    return { id, ranges, beats: order, seconds, dropped: usable.length - order.length, scores, total, notes };
  }).sort((a, b) => b.total - a.total);
}

export interface StoryDecision { chosen: Candidate; ranking: { id: string; total: number; seconds: number }[]; roles: Record<Role, number>; unresolved: string[]; understanding: { topic: string[]; retakes: number; fillers: number; stutters: number; hook?: { text: string; score: number; evidence: string[] } } }

/** Choose the strongest supported structure; close calls stay open decisions. */
export function storyDecision(inp: CreativeInput): StoryDecision | undefined {
  if (!inp.words.length) return undefined;
  const u = understand(inp.words, inp.moments, inp.pause);
  if (!u.beats.length) return undefined;
  const cs = candidates(inp, u);
  // A structure the user approved wins when it is available for this footage.
  const approved = inp.constraints?.structure ? cs.find((c) => c.id === inp.constraints!.structure) : undefined;
  const auto = cs.filter((c) => !SELECT_ONLY.includes(c.id));
  const chosen = approved ?? auto[0] ?? cs[0]!;
  if (approved && approved !== cs[0]) approved.notes.push('approved by the user (profile)');
  const roles = { hook: 0, setup: 0, point: 0, example: 0, payoff: 0, cta: 0 } as Record<Role, number>;
  chosen.beats.forEach((k, j) => { const r = j === 0 && chosen.id === 'hook-first' ? 'hook' : j === 1 && chosen.id === 'hook-first' ? 'setup' : u.beats[k]!.role; roles[r]++; });
  const h0 = chosen.id === 'cold-open' ? (cs.find((c) => c === chosen) && u.beats.find((b) => chosen.ranges[0] && b.s <= chosen.ranges[0][0] + 0.2 && b.e >= chosen.ranges[0][1] - 0.2)) : undefined;
  const unresolved: string[] = [];
  if (!approved && auto[1] && auto[0]!.total - auto[1].total < 0.05) unresolved.push(`structure: "${auto[0]!.id}" (${auto[0]!.total}) and "${auto[1].id}" (${auto[1].total}) are within 0.05 — a matter of taste; chose ${auto[0]!.id}`);
  if (inp.constraints?.structure && !approved) unresolved.push(`structure "${inp.constraints.structure}" is not available for this footage (${inp.constraints.structure === 'demo-first' ? 'no span is marked as a demonstration' : 'no suitable opening'}); chose ${chosen.id}`);
  const alts = cs.filter((c) => SELECT_ONLY.includes(c.id) && c !== chosen);
  if (alts.length && !approved) unresolved.push(`opening alternatives available (select with direction.structure): ${alts.map((c) => `${c.id} — ${c.notes[0]}`).join('; ')}`);
  const h = h0 ?? u.beats[chosen.beats[0]!];
  if (h && h.hook < 0.4) unresolved.push(`hook: no strong opening line found (best ${h.hook}); consider a title card or a reordered opening`);
  return { chosen, ranking: cs.map((c) => ({ id: c.id, total: c.total, seconds: c.seconds })), roles, unresolved, understanding: { topic: u.topic, retakes: u.retakes.length, fillers: u.fillers.length, stutters: u.stutters.length, ...(h && { hook: { text: h.text.slice(0, 80), score: h.hook, evidence: h.evidence } }) } };
}

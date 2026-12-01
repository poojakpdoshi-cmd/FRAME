/**
 * Visual storytelling research (#58): for each meaningful segment, what the audience should come away with, what the
 * footage already shows (measured), what is missing, and the ways to show it — genuine evidence, relevant library
 * media, an original procedural explanation, a visual metaphor to compose, caption emphasis — or a reasoned decision to
 * leave the footage alone. Every executable option carries a frame.direction/2 beat, so an agent goes from meaning to
 * a rendered explanation by submitting beats, not by writing scene code. Library media must be relevant to the
 * concept (sharing an incidental word is not enough); a genuine need is never filled by a stand-in.
 */
import type { LibraryEntry } from '../../media/src/library.ts';
import { search } from '../../media/src/library.ts';
import type { Opportunity, Segment, Understanding } from './understanding.ts';
import { parseFigure } from './autographics.ts';

export type Approach = 'keep-footage' | 'genuine-capture' | 'request-genuine' | 'library-media' | 'procedural' | 'metaphor' | 'caption-emphasis';
export interface VisualOption { approach: Approach; fit: number; why: string; beat?: Record<string, unknown>; needs?: { describe: string; query: string; genuine: boolean } }
export interface LibraryCandidate { asset: string; score: number; matched: string[]; relevant: boolean; why: string }
export interface VisualBrief {
  segment: string; at: [number, number]; text: string;
  takeaway: { text: string; origin: 'model' | 'heuristic' };
  shown: string[]; missing: string | null;
  decision: Approach | 'none'; why: string;
  options: VisualOption[];
  research: { queries: string[]; genuine: boolean; candidates: LibraryCandidate[] };
}

const STOP = new Set(['the', 'and', 'that', 'this', 'with', 'from', 'your', 'have', 'what', 'when', 'they', 'them', 'then', 'just', 'like', 'into', 'about', 'there', 'their', 'will', 'would', 'which', 'were', 'been', 'does', 'only', 'more', 'most', 'some', 'than', 'very', 'really', 'here', 'thing', 'things', 'okay', 'actually', 'basically', 'honestly']);
const content = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s-]+/gu, ' ').split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w));

/** "@phrase" of up to three words starting at the first word matching `key` (else the segment's first words). */
function anchorFor(text: string, key?: string): string {
  const ws = text.split(/\s+/).filter(Boolean);
  const k = key ? ws.findIndex((w) => w.toLowerCase().replace(/[^\p{L}\p{N}%$]/gu, '').startsWith(key.toLowerCase().replace(/[^\p{L}\p{N}%$]/gu, '').slice(0, 6))) : -1;
  const i = k >= 0 ? k : 0;
  return `@${ws.slice(i, i + 3).join(' ').replace(/[.,!?;:]+$/, '')}`;
}
/** Relevant = strong score AND the match covers the concept's own words, not an incidental shared word. */
function relevance(h: { score: number; matched: string[] }, head: string[], genuineNeeded: boolean, e: LibraryEntry | undefined): { relevant: boolean; why: string } {
  if (!e) return { relevant: false, why: 'not in the library' };
  if (genuineNeeded && !(e.genuine || e.provenance === 'screen-capture')) return { relevant: false, why: 'a genuine capture is required; this is not one' };
  // Coverage is judged on what the asset itself is about (title, description, tags, visible text), not the query.
  const about = content([e.title, e.description, ...(e.tags ?? []), e.text, ...(e.modelTags ?? [])].filter(Boolean).join(' '));
  const covered = head.filter((w) => about.some((m) => m === w || m.startsWith(w.slice(0, 5)) || w.startsWith(m.slice(0, 5))));
  if (h.score < 0.35) return { relevant: false, why: `weak match (${h.score})` };
  if (head.length && covered.length < Math.ceil(head.length / 2)) return { relevant: false, why: `shares only "${h.matched.join(', ')}" with "${head.join(' ')}"` };
  return { relevant: true, why: `matches ${covered.join(', ') || h.matched.join(', ')} (${h.score})` };
}

function procedural(g: Segment, concepts: string[], takeaway: string): VisualOption | undefined {
  const text = g.text, at = anchorFor(text);
  if ((g.purpose.label === 'claim' || g.purpose.label === 'proof') && g.referents.some((r) => r.kind === 'figure')) {
    // The figure that carries the claim: a ratio or percentage beats a bare number; resolutions (4K, 1080p) are not claims.
    const ws = text.split(/\s+/);
    const nextOf = (f: string) => (ws[ws.findIndex((w) => w.includes(f)) + 1] ?? '').toLowerCase().replace(/[^\p{L}%]/gu, '');
    const rank = (f: string) => /^\d+(\.\d+)?(k|p)$/i.test(f) ? -1 : /[%x]$/i.test(f) || /^(percent|times|x)$/.test(nextOf(f)) ? 2 : /^[$₹€£]/.test(f) ? 1 : 0;
    const raw = g.referents.filter((r) => r.kind === 'figure').map((r) => r.text).sort((a, b) => rank(b) - rank(a))[0]!;
    const next = nextOf(raw);
    const fig = parseFigure(/^(percent|%)$/.test(next) ? `${raw.replace(/[^\d.,]/g, '')}%` : /^(x|times)$/.test(next) ? `${raw.replace(/[^\d.,]/g, '')}x` : raw.replace(/[^\d.,%xkmb$₹€£]/gi, ''));
    if (fig) return { approach: 'procedural', fit: 0.8, why: 'the figure carries the point: make it readable', beat: { at: anchorFor(text, raw), kind: 'stat', stat: { ...fig, label: (concepts[0] ?? takeaway).slice(0, 40) }, why: takeaway } };
  }
  if (g.purpose.label === 'list') {
    const items = text.replace(/^(first|so|and)\s*,?\s*/i, '').split(/,\s*(?:then\s+|and\s+(?:then\s+)?)?|\s+then\s+/i).map((x) => x.replace(/[.!?]+$/, '').trim()).filter((x) => x.length >= 3).slice(0, 6);
    if (items.length >= 2) return { approach: 'procedural', fit: 0.78, why: 'the steps read better as a sequence', beat: { at, kind: 'list', items: items.map((t) => ({ text: t.slice(0, 60), at: anchorFor(t) })), why: takeaway } };
  }
  if (g.purpose.label === 'comparison') {
    const cmpSplit = /\b(?:vs\.?|versus|compared to|instead of|rather than|over)\b/i.exec(text);
    const leftSide = cmpSplit ? text.slice(0, cmpSplit.index).trim().replace(/^[,.;:\s]+|[,.;:\s]+$/g, '') : concepts[0];
    const rightSide = cmpSplit ? text.slice(cmpSplit.index + cmpSplit[0]!.length).trim().replace(/^[,.;:\s]+|[,.;:\s]+$/g, '') : concepts[1];
    if (leftSide && rightSide) {
      return {
        approach: 'procedural',
        fit: 0.72,
        why: 'two alternatives contrasted: side-by-side comparison composed from the spoken sides',
        beat: {
          at,
          kind: 'compare',
          compare: {
            leftTitle: leftSide.split(/\s+/).slice(-3).join(' ').slice(0, 40) || 'Option A',
            leftPoints: [leftSide.slice(0, 72)],
            rightTitle: rightSide.split(/\s+/).slice(0, 3).join(' ').slice(0, 40) || 'Option B',
            rightPoints: [rightSide.slice(0, 72)],
          },
          why: takeaway,
        },
      };
    }
    if (concepts.length >= 2) {
      return {
        approach: 'procedural',
        fit: 0.68,
        why: 'contrast structured as multi-column composition without fixed coordinates',
        beat: {
          at,
          kind: 'compose',
          layout: g.visible.presenter ? 'band-top' : 'columns',
          blocks: [
            { kind: 'kicker', text: 'CONTRAST' },
            { kind: 'headline', text: takeaway.slice(0, 60) || concepts.slice(0, 2).join(' vs ') },
            { kind: 'list', items: concepts.slice(0, 4).map((c) => c.slice(0, 60)) },
          ],
          why: takeaway,
        },
      };
    }
    return undefined;
  }
  if (g.purpose.label === 'cta') return { approach: 'procedural', fit: 0.7, why: 'close with the action', beat: { at, kind: 'end_card', title: text.replace(/[.!?]+$/, '').slice(0, 60), why: takeaway } };
  if ((g.purpose.label === 'concept' || g.purpose.label === 'explain') && concepts.length >= 2) {
    const isCycle = /\b(cycle|loop|feedback|repeat|iterat)/i.test(text) && concepts.length >= 3;
    const isCompositional = /\b(layered|layers?|components?|modules?|pillars?|working together|architecture|ecosystem)\b/i.test(`${text} ${takeaway}`)
      && !/\b(chain|turn .* into|leads?\s+to|causes?|triggers?|flows?\s+into|then|next|finally|step|stage|phase|cycle|loop|feedback)\b/i.test(text);
    if (isCycle) {
      return { approach: 'procedural', fit: 0.78, why: 'cyclic feedback concept rendered as circular relationship diagram', beat: { at, kind: 'steps', layout: 'cycle', nodes: concepts.slice(0, 5).map((c) => c.slice(0, 40)), why: takeaway } };
    }
    if (isCompositional) {
      return {
        approach: 'procedural',
        fit: 0.74,
        why: 'conceptual structure rendered as declarative multi-block composition',
        beat: {
          at,
          kind: 'compose',
          layout: g.visible.presenter ? 'band-top' : 'stack',
          blocks: [
            { kind: 'kicker', text: 'HOW IT WORKS' },
            { kind: 'headline', text: takeaway.slice(0, 68) || concepts[0]!.slice(0, 68) },
            { kind: 'list', items: concepts.slice(0, 4).map((c) => c.slice(0, 60)) },
          ],
          why: takeaway,
        },
      };
    }
    const isCausal = /\b(then|next|finally|leads?\s+to|causes?|triggers?|flows?\s+into|pipeline|stage|phase|before|after)\b/i.test(text);
    return {
      approach: 'procedural',
      fit: 0.76,
      why: isCausal ? 'causal sequence arranged chronologically (cause before effect)' : 'a diagram shows how the ideas connect',
      beat: { at, kind: 'steps', layout: isCausal && concepts.length >= 3 ? 'timeline' : 'row', nodes: concepts.slice(0, 5).map((c) => c.slice(0, 40)), why: takeaway },
    };
  }
  if ((g.purpose.label === 'concept' || g.purpose.label === 'explain') && concepts.length === 1) return { approach: 'procedural', fit: 0.6, why: 'one idea to anchor: a keyword card', beat: { at: anchorFor(text, concepts[0]!.split(/\s+/)[0]), kind: 'keyword', title: concepts[0]!.slice(0, 40), why: takeaway } };
  return undefined;
}

/** Visual briefs for every segment of an understanding (decisions are advisory; beats are ready to submit). */
export function visualStory(u: Understanding, library: LibraryEntry[]): VisualBrief[] {
  return u.segments.map((g): VisualBrief => {
    const ops = u.opportunities.filter((o) => o.segment === g.id || (o.at[0] < g.t1 && o.at[1] > g.t0));
    const m = g.meaning;
    const model = m?.origin === 'model';
    const concepts = (m?.concepts?.filter((c) => c.importance >= 0.6).sort((x, y) => y.importance - x.importance).map((c) => c.text)) ?? [];
    const takeaway = m?.takeaway ? { text: m.takeaway, origin: 'model' as const } : { text: g.text ? `${g.purpose.label}: ${g.text.slice(0, 90)}` : 'a visual moment', origin: 'heuristic' as const };
    const shown = [
      ...(g.visible.scene ? [`scene: ${g.visible.scene}`] : []), ...(g.visible.presenter ? ['the presenter'] : []),
      ...(g.visible.showsScreen ? [`on-screen content (${g.visible.screenText} words of text)`] : []), ...(g.visible.motion >= 6 ? [`strong motion (${g.visible.motion})`] : []),
    ];
    const base = { segment: g.id, at: [g.t0, g.t1] as [number, number], text: g.text, takeaway, shown };
    const preserve = ops.find((o) => o.kind === 'preserve');
    if (m?.restraint || preserve) return { ...base, missing: null, decision: 'keep-footage', why: m?.restraint ? `model: ${m.restraint}` : preserve!.purpose, options: [{ approach: 'keep-footage', fit: 0.9, why: 'leave the moment uncovered' }], research: { queries: [], genuine: false, candidates: [] } };
    if (!g.text) return { ...base, missing: null, decision: 'none', why: 'no speech: the footage carries this moment', options: [], research: { queries: [], genuine: false, candidates: [] } };
    const need = ops.find((o) => o.need)?.need as Opportunity['need'] | undefined;
    const genuineNeeded = !!need?.genuine || g.purpose.label === 'demonstrate';
    const product = g.referents.find((r) => r.kind === 'product')?.text ?? u.products[0];
    const missing = genuineNeeded && !g.visible.showsScreen ? `${product ?? 'the product'} itself, in use (the footage shows ${shown.join(', ') || 'no interface'})`
      : g.purpose.label === 'claim' || g.purpose.label === 'proof' ? 'the figure as something readable'
      : g.purpose.label === 'list' ? 'the items as a structure'
      : g.purpose.label === 'comparison' ? 'the two sides next to each other'
      : concepts.length ? `a picture of ${concepts[0]}` : null;
    const queries = [...new Set([...(concepts.length ? [concepts.slice(0, 2).join(' ')] : []), need?.query, ...(genuineNeeded ? [[product, ...g.referents.filter((r) => r.kind === 'ui').map((r) => r.text)].filter(Boolean).join(' ')] : [])].filter((q): q is string => !!q && q.trim().length > 2))].slice(0, 3);
    const head = content(concepts[0] ?? need?.query ?? '').slice(0, 4);
    const candidates: LibraryCandidate[] = queries.length ? search(library, queries[0]!, { max: 4 }).map((h) => { const e = library.find((x) => x.id === h.id); const rel = relevance(h, head, genuineNeeded, e); return { asset: h.id, score: h.score, matched: h.matched, ...rel }; }) : [];
    const best = candidates.find((c) => c.relevant);
    const options: VisualOption[] = [];
    if (genuineNeeded && !g.visible.showsScreen) {
      if (best) options.push({ approach: 'genuine-capture', fit: 0.9, why: `a genuine capture matches (${best.why})`, beat: { at: anchorFor(g.text), kind: 'card', asset: `library:${best.asset}`, why: takeaway.text } });
      else options.push({ approach: 'request-genuine', fit: 0.85, why: 'the viewer needs to see the real thing and nothing genuine is available: capture it (never a stand-in)', needs: { describe: need?.describe ?? `a genuine capture of ${product ?? 'the product'} in use`, query: queries[0] ?? product ?? '', genuine: true } });
    }
    // A diagram reads in the order the ideas are spoken (cause before effect), not in order of importance.
    const lower = g.text.toLowerCase();
    const pos = (c: string) => { const ws = content(c); const i = ws.map((w) => lower.indexOf(w.slice(0, Math.max(4, w.length - 2)))).filter((x) => x >= 0); return i.length ? Math.min(...i) : Infinity; };
    const spoken = [...concepts].map((c, k) => ({ c, k, p: pos(c) })).sort((x, y) => x.p - y.p || x.k - y.k).map((x) => x.c);
    const proc = procedural(g, spoken, takeaway.text);
    if (proc) options.push(proc);
    if (!genuineNeeded && best) options.push({ approach: 'library-media', fit: 0.7, why: `relevant media in the library (${best.why})`, beat: { at: anchorFor(g.text, head[0]), kind: 'broll', asset: `library:${best.asset}`, why: takeaway.text } });
    if (/\b(like|as if|think of it as|imagine)\b/i.test(g.text) && concepts.length) options.push({ approach: 'metaphor', fit: 0.55, why: `the speaker uses an image ("${g.text.match(/\b(?:like|as if|think of it as|imagine)\b[^.,;]*/i)?.[0] ?? ''}"): compose it as an original scene (compose / scene beat) rather than searching for stock`, needs: { describe: `an original illustration of the metaphor for ${concepts[0]}`, query: concepts.join(' '), genuine: false } });
    if (m?.emphasis?.length) options.push({ approach: 'caption-emphasis', fit: 0.45, why: `emphasize ${m.emphasis.join(', ')} in the captions only` });
    options.sort((x, y) => y.fit - x.fit);
    // Act only where something is missing and the conclusion is confident; otherwise leave the footage.
    const confident = g.purpose.confidence >= 0.55 || model;
    const top = options[0];
    const decision: VisualBrief['decision'] = top && missing && confident && top.fit >= 0.5 ? top.approach : 'none';
    const why = decision !== 'none' ? top!.why
      : !missing ? 'nothing the audience needs is missing from the footage'
      : !confident ? `the reading of this segment is uncertain (${g.purpose.label} at ${g.purpose.confidence}); not acted on`
      : 'no suitable treatment';
    return { ...base, missing, decision, why, options, research: { queries, genuine: genuineNeeded, candidates } };
  });
}

/** A frame.direction/2 document of the decided, executable beats (ready to submit with revise {direction}). */
export function directionFromBriefs(briefs: VisualBrief[]): { schema: 'frame.direction/2'; beats: Record<string, unknown>[] } {
  return { schema: 'frame.direction/2', beats: briefs.flatMap((b) => { const o = b.options.find((x) => x.approach === b.decision && x.beat); return o ? [{ ...o.beat!, id: `vis-${b.segment}` }] : []; }) };
}

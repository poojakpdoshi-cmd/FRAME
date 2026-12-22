/**
 * Where a graphic is actually needed: not every spoken figure or list, but the sentences where the picture has been
 * static for a while while the words say something visual, within a per-minute budget. Deterministic and explained.
 */
import { STOPWORDS } from '../../speech/src/analyze.ts';
import { detectList, detectStat, detectStep, type Sent } from './rules.ts';

export type NeedKind = 'stat' | 'list' | 'steps' | 'compare' | 'keyword';
export interface Need {
  kind: NeedKind;
  /** Where the graphic starts (the figure, the first item, the first word) and where its sentence ends (timeline seconds). */
  t0: number;
  t1: number;
  score: number;
  why: string[];
  text: string;
  stat?: ReturnType<typeof detectStat>;
  list?: ReturnType<typeof detectList>;
  steps?: { label: string; t: number }[];
  compare?: { a: string; b: string };
  keyword?: string;
}

const KIND_RANK: Record<NeedKind, number> = { stat: 5, list: 4, steps: 3, compare: 2, keyword: 1 };
const COMPARE = /\bvs\.?(?=\s|$)|\bversus\b|\bcompared to\b|\bbetter than\b|\bworse than\b|\binstead of\b|\bunlike\b|\brather than\b/i;
const SEQ = /\b(first|then|next|finally|step)\b/i;
const EMOTIONAL = /\bI felt\b|\bmy (story|life|mom|dad|friend)\b|\bhonestly\b|\bI was\b/i;
const bare = (w: string) => w.replace(/[^\p{L}\p{M}\p{N}'-]+/gu, '');
const r1 = (x: number) => Math.round(x * 10) / 10;

function compareOf(text: string): { a: string; b: string; marker: string } | undefined {
  const m = COMPARE.exec(text);
  if (!m) return undefined;
  const side = (s: string) => s.split(/\s+/).map(bare).filter(Boolean);
  const afterRaw = text.slice(m.index + m[0].length).split(/[,.;:!?]/)[0] ?? '';
  const after = side(afterRaw).slice(0, 4);
  const beforeClause = (text.slice(0, m.index).split(/[,.;:!?]/).pop() ?? '').trim();
  const a = side(beforeClause).slice(-4);
  if (!a.length || !after.length) return undefined;
  return { a: a.join(' '), b: after.join(' '), marker: m[0].trim() };
}

function keywordOf(s: Sent): { text: string; t: number; brand: boolean } | undefined {
  let cap: { text: string; t: number; brand: boolean } | undefined;
  for (let i = 0; i < s.words.length; i++) {
    const w = s.words[i]!;
    const tok = bare(w.w);
    if (tok.length < 2) continue;
    const brand = /[a-z][A-Z]/.test(tok) || (/\d/.test(tok) && /[A-Za-z]/.test(tok));
    if (brand) return { text: tok, t: w.s, brand: true };
    if (!cap && i > 0 && /^\p{Lu}/u.test(tok) && !STOPWORDS.has(tok.toLowerCase()) && !/[.!?]$/.test(s.words[i - 1]!.w)) cap = { text: tok, t: w.s, brand: false };
  }
  return cap;
}

function stepsOf(s: Sent): { label: string; t: number }[] {
  const out: { label: string; t: number }[] = [];
  let cur: Sent['words'] = [];
  const flush = () => {
    const content = cur.filter((w) => !STOPWORDS.has(bare(w.w).toLowerCase()) && !/^(first|then|next|finally|step)$/i.test(bare(w.w)));
    if (content.length) out.push({ label: content.slice(0, 3).map((w) => bare(w.w)).join(' '), t: content[0]!.s });
    cur = [];
  };
  for (const w of s.words) {
    if (/^(first|then|next|finally|secondly|thirdly)$/i.test(bare(w.w)) || /[,;]$/.test(cur.at(-1)?.w ?? '')) flush();
    cur.push(w);
  }
  flush();
  return out.slice(0, 4);
}

export function graphicNeeds(
  sentences: Sent[],
  o: { dur: number; perMinute: number; minGap?: number; visualChanges?: number[]; hookEnd?: number },
): { chosen: Need[]; skipped: { need: Need; why: string }[] } {
  const minGap = o.minGap ?? 3;
  const hookEnd = o.hookEnd ?? 3;
  const changes = [...(o.visualChanges ?? [])].sort((a, b) => a - b);
  const budget = o.perMinute > 0 ? Math.max(1, Math.round((o.perMinute * o.dur) / 60)) : 0;
  const cands: Need[] = [];
  const sub: Need[] = [];
  for (const s of sentences) {
    if (!s.words.length) continue;
    const text = s.words.map((w) => w.w).join(' ');
    const why: string[] = [];
    let score = 0;
    let best: Need | undefined;
    const set = (n: Omit<Need, 'score' | 'why' | 'text' | 't1'>, pts: number, reason: string) => {
      if (best && KIND_RANK[best.kind] >= KIND_RANK[n.kind]) return;
      best = { ...n, t1: Math.max(n.t0, s.e), score: 0, why: [], text };
      score = pts;
      why.length = 0;
      why.push(reason);
    };
    const kw = keywordOf(s);
    if (kw) set({ kind: 'keyword', t0: kw.t, keyword: kw.text }, 1, `keyword "${kw.text}"${kw.brand ? ' (name or product)' : ''}`);
    const cmp = compareOf(text);
    if (cmp) set({ kind: 'compare', t0: s.words[0]!.s, compare: { a: cmp.a, b: cmp.b } }, 2, `comparison: ${cmp.a} ${cmp.marker} ${cmp.b}`);
    const stepsHit = detectStep(s) !== undefined || SEQ.test(text);
    if (stepsHit) {
      const steps = stepsOf(s);
      // one step is not a sequence ("the next morning"): only two or more steps can be drawn
      if (steps.length >= 2) set({ kind: 'steps', t0: steps[0]!.t, steps }, 2, 'a sequence of steps');
    }
    const list = detectList(s);
    if (list && list.length >= 2) set({ kind: 'list', t0: list[0]!.t, list }, 3, `spoken list of ${list.length} items`);
    const stat = detectStat(s);
    if (stat) set({ kind: 'stat', t0: stat.t, stat }, 3, `spoken figure "${stat.value}${stat.label ? ` ${stat.label}` : ''}"`);
    if (!best) continue;
    const prev = changes.filter((c) => c <= s.s).at(-1) ?? 0;
    const stale = s.s - prev;
    if (stale > 7) { score += 2; why.push(`picture static ${r1(stale)} s`); }
    else if (stale > 4) { score += 1; why.push(`picture static ${r1(stale)} s`); }
    if (s.s < hookEnd && best.kind !== 'stat') { score -= 1; why.push('hook: the face sells it'); }
    if (EMOTIONAL.test(text)) { score -= 2; why.push('personal sentence: stay on the face'); }
    const need: Need = { ...best, score, why };
    (score >= 2 ? cands : sub).push(need);
  }
  const chosen: Need[] = [];
  const skipped: { need: Need; why: string }[] = sub.map((need) => ({ need, why: `score ${need.score} is below 2` }));
  for (const n of [...cands].sort((a, b) => b.score - a.score || a.t0 - b.t0)) {
    if (chosen.length >= budget) { skipped.push({ need: n, why: budget ? `over the budget of ${budget} graphic(s)` : 'graphics budget is 0' }); continue; }
    const clash = chosen.find((x) => (n.t0 >= x.t1 ? n.t0 - x.t1 < minGap : x.t0 >= n.t1 ? x.t0 - n.t1 < minGap : true));
    if (clash) { skipped.push({ need: n, why: `too close to the graphic at ${r1(clash.t0)} s (gap under ${minGap} s)` }); continue; }
    chosen.push(n);
  }
  return { chosen: chosen.sort((a, b) => a.t0 - b.t0), skipped };
}

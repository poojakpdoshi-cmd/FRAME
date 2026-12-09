/**
 * FRAME Phase 15 — long-form, multi-source production intelligence.
 *
 *   sources (video / audio / images, any order) → index (characteristics, recorded time, speech, quality, sync groups)
 *   → units (sentences; shots for speech-free footage) → redundant takes grouped, best take chosen with reasons
 *   → chapters (source boundaries, topic shifts by lexical cohesion, long gaps) with composable attributes
 *   → narrative order (intro/outro and ordinal cues, recorded time; a source's own order is never shuffled, so context
 *     and chronology inside a recording are preserved) with stated uncertainty
 *   → per-chapter strategy (pacing, preserve uninterrupted footage, captions only where speech, cutaways from synced
 *     angles) → keep/broll operations for the existing pipeline.
 *
 * Every decision carries its evidence. Rules are transparent heuristics over measured signals; no language model is
 * called, and topic and narrative inference are keyword-level (see docs/phase-15 for the measured limits).
 */
import type { FootageAnalysis } from '../../media/src/footage.ts';

export interface SourceInfo {
  id: string; kind: 'video' | 'audio' | 'image'; dur: number; w?: number; h?: number; fps?: number; audio: boolean;
  /** Recording time from container metadata (ISO), when present. */
  recorded?: string; analysis?: FootageAnalysis; words: { w: string; s: number; e: number }[];
}
export interface SyncPair { a: string; b: string; offset?: number; confidence: number; abstain?: string }
export interface Unit { id: string; src: string; t0: number; t1: number; text: string; speech: boolean; words: number }
export interface TakeDecision { group: number; kept: string; rejected: { unit: string; src: string; at: [number, number]; why: string }[]; reason: string }
export interface Chapter {
  id: string; units: string[]; sources: string[]; t: [number, number][]; seconds: number;
  attributes: { speech: boolean; wordsPerSecond: number; keywords: string[]; role: 'intro' | 'outro' | 'body'; ordinal?: number; motion: number };
  strategy: { pause: number; preserve: boolean; captions: boolean; cutaways: boolean; why: string[] };
  order: { position: number; reason: string; certain: boolean };
}
export interface LongformPlan {
  schema: 'frame.longform/1';
  sources: { id: string; kind: string; dur: number; orientation: string; recorded?: string; speech: boolean; quality: string[]; duplicateOf?: string }[];
  sync: SyncPair[]; units: number; takes: TakeDecision[]; chapters: Chapter[];
  cutaways: { at: { src: string; t: number }; from: string; in: number; d: number; why: string }[];
  diarization?: { status: 'ok' | 'unavailable'; speakerCount: number; speakers: { id: string; totalSec: number; turns: number }[]; overlaps: number; conflicts: number; reason?: string };
  uncertainty: string[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const STOP = new Set('a an and are as at be but by for from has have i in is it its of on or so that the this to was we were will with you your my me our they them then there here what when just like really very okay ok um uh'.split(' '));
const tokens = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s']/gu, ' ').split(/\s+/).filter((w) => (w.length > 2 || /\d/.test(w)) && !STOP.has(w));
const numbers = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).join(',');
const jaccard = (a: string[], b: string[]) => { const A = new Set(a), B = new Set(b); const i = [...A].filter((x) => B.has(x)).length; return i / Math.max(1, A.size + B.size - i); };
const cosine = (a: Map<string, number>, b: Map<string, number>) => { let d = 0, na = 0, nb = 0; for (const [k, v] of a) { d += v * (b.get(k) ?? 0); na += v * v; } for (const v of b.values()) nb += v * v; return d / Math.max(1e-9, Math.sqrt(na * nb)); };
const bag = (us: Unit[]) => { const m = new Map<string, number>(); for (const u of us) for (const t of tokens(u.text)) m.set(t, (m.get(t) ?? 0) + 1); return m; };
const INTRO = /\b(hi|hello|hey|welcome|today (i|we)|in this (video|episode|tutorial)|let me show you|let's get started)\b/i;
// Short-form calls to action close a video as surely as a sign-off does ("follow me and comment GUIDE").
const OUTRO = /\b(thanks? (you )?for watching|that's (it|all)|see you|subscribe|follow for|in conclusion|to wrap up|bye|follow (me|us)|comment (below|down)|link in (the |my )?bio|like and (share|subscribe)|dm me|save this (video|post|reel))\b/i;
const ORD: [RegExp, number][] = [
  [/(?:^|[.!?;]\s+)(first(ly)?|step one|part one|to start|to begin)\b/i, 1],
  [/(?:^|[.!?;]\s+)(second(ly)?|step two|part two|next)\b/i, 2],
  [/(?:^|[.!?;]\s+)(third(ly)?|step three|part three|after that)\b/i, 3],
  [/(?:^|[.!?;]\s+)(finally|lastly|last step)\b/i, 9],
];
const FILLER = /^(um+|uh+|erm|like|you know)$/i;

/** Sentences (speech) or shots (speech-free footage) as units. */
export function unitsOf(srcs: SourceInfo[]): Unit[] {
  const out: Unit[] = [];
  for (const s of srcs) {
    if (s.kind === 'image') continue;
    if (s.words.length) {
      let cur: typeof s.words = [];
      const flush = () => { if (cur.length) out.push({ id: `${s.id}:${out.length}`, src: s.id, t0: cur[0]!.s, t1: cur.at(-1)!.e, text: cur.map((w) => w.w).join(' '), speech: true, words: cur.length }); cur = []; };
      // A unit ends at sentence punctuation, a long pause, or a restart (a capitalized word after a pause: the
      // speaker starting the line again), so a flubbed take and its retake are compared as separate units.
      s.words.forEach((w, i) => { const prev = s.words[i - 1]; if (prev && (w.s - prev.e > 1.2 || /[.!?]$/.test(prev.w) || (w.s - prev.e > 0.45 && /^[A-Z]/.test(w.w) && w.w !== 'I'))) flush(); cur.push(w); });
      flush();
    } else if (s.kind === 'video') {
      const shots = s.analysis?.observed.shots.length ? s.analysis.observed.shots : [{ t0: 0, t1: s.dur }];
      for (const sh of shots) out.push({ id: `${s.id}:${out.length}`, src: s.id, t0: sh.t0, t1: sh.t1, text: '', speech: false, words: 0 });
    }
  }
  return out;
}

/** Group repeated takes of the same line across or within sources and keep the best one, with reasons. */
export function chooseTakes(units: Unit[], srcs: Map<string, SourceInfo>): { keep: Set<string>; takes: TakeDecision[] } {
  const speech = units.filter((u) => u.speech && u.words >= 4);
  const group = new Map<string, number>(); let g = 0;
  for (let i = 0; i < speech.length; i++) for (let j = i + 1; j < speech.length; j++) {
    const a = speech[i]!, b = speech[j]!, ta = tokens(a.text), tb = tokens(b.text);
    // Different figures are different lines ("point 1" vs "point 2"), however similar the wording.
    if (ta.length < 3 || tb.length < 3 || jaccard(ta, tb) < 0.6 || Math.min(ta.length, tb.length) / Math.max(ta.length, tb.length) < 0.6 || numbers(a.text) !== numbers(b.text)) continue;
    const ga = group.get(a.id), gb = group.get(b.id), k = ga ?? gb ?? ++g;
    group.set(a.id, k); group.set(b.id, k);
  }
  const keep = new Set(units.map((u) => u.id));
  const takes: TakeDecision[] = [];
  const score = (u: Unit) => {
    const s = srcs.get(u.src)!, a = s.analysis, why: string[] = [];
    const ws = s.words.filter((w) => w.s >= u.t0 - 0.01 && w.e <= u.t1 + 0.01);
    const fillers = ws.filter((w) => FILLER.test(w.w.replace(/[^\w]/g, ''))).length;
    const repeats = ws.filter((w, i) => i && w.w.toLowerCase().replace(/\W/g, '') === ws[i - 1]!.w.toLowerCase().replace(/\W/g, '')).length;
    const complete = /[.!?]$/.test(ws.at(-1)?.w ?? '');
    const level = a?.observed.audio.slice(Math.floor(u.t0 * 2), Math.ceil(u.t1 * 2)).filter((x) => x > -80) ?? [];
    const db = level.length ? level.reduce((x, y) => x + y, 0) / level.length : -30;
    const shot = a?.observed.quality.find((q) => { const sh = a.observed.shots.find((x) => x.id === q.shot); return sh && sh.t0 <= u.t0 && sh.t1 >= u.t0; });
    let sc = 1 - fillers * 0.15 - repeats * 0.15 + (complete ? 0.1 : -0.2) - (db < -38 ? 0.3 : db > -3 ? 0.2 : 0) - (shot?.flags.some((f) => f === 'dark' || f === 'overexposed') ? 0.2 : 0);
    if (fillers) why.push(`${fillers} filler(s)`); if (repeats) why.push(`${repeats} repeated word(s)`); if (!complete) why.push('trails off'); if (db < -38) why.push(`quiet audio (${Math.round(db)} dBFS)`); if (shot?.flags.length) why.push(`picture ${shot.flags.join('/')}`);
    sc += (u.t0 / Math.max(1, s.dur)) * 0.02; // tie-break: a later take usually fixes an earlier one
    return { sc, why };
  };
  for (let k = 1; k <= g; k++) {
    const members = speech.filter((u) => group.get(u.id) === k);
    if (members.length < 2) continue;
    const ranked = members.map((u) => ({ u, ...score(u) })).sort((x, y) => y.sc - x.sc);
    const best = ranked[0]!;
    for (const r of ranked.slice(1)) keep.delete(r.u.id);
    takes.push({ group: k, kept: best.u.id, reason: `"${best.u.text.slice(0, 60)}" said ${members.length}×; kept the cleanest take${best.why.length ? ` (${best.why.join(', ')})` : ''}`, rejected: ranked.slice(1).map((r) => ({ unit: r.u.id, src: r.u.src, at: [r2(r.u.t0), r2(r.u.t1)] as [number, number], why: r.why.length ? r.why.join(', ') : 'a weaker or redundant take of the same line' })) });
  }
  return { keep, takes };
}

/** Chapters: break at source boundaries, at long gaps, and where the vocabulary of the next sentences departs from the previous ones. */
export function chaptersOf(units: Unit[], srcs: Map<string, SourceInfo>, o: { minChapter?: number } = {}): Chapter[] {
  const bySrc = new Map<string, Unit[]>();
  for (const u of units) (bySrc.get(u.src) ?? bySrc.set(u.src, []).get(u.src)!).push(u);
  const raw: Unit[][] = [];
  for (const us of bySrc.values()) {
    us.sort((a, b) => a.t0 - b.t0);
    let cur: Unit[] = [];
    us.forEach((u, i) => {
      const prev = us[i - 1];
      const gap = prev ? u.t0 - prev.t1 : 0;
      const before = bag(us.slice(Math.max(0, i - 3), i)), after = bag(us.slice(i, i + 3));
      const shift = u.speech && i >= 3 && i <= us.length - 2 && before.size >= 4 && after.size >= 4 && cosine(before, after) < 0.05;
      const curDur = cur.length ? cur.at(-1)!.t1 - cur[0]!.t0 : 0;
      if (cur.length && (gap > 4 || (prev && prev.speech !== u.speech) || (shift && curDur >= (o.minChapter ?? 15)))) { raw.push(cur); cur = []; }
      cur.push(u);
    });
    if (cur.length) raw.push(cur);
  }
  return raw.map((us, k) => {
    const text = us.map((u) => u.text).join(' ');
    const secs = us.reduce((s, u) => s + u.t1 - u.t0, 0);
    const words = us.reduce((s, u) => s + u.words, 0);
    const freq = [...bag(us)].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w]) => w);
    const firstText = us.slice(0, 2).map((u) => u.text).join(' '), lastText = us.slice(-2).map((u) => u.text).join(' ');
    const role: Chapter['attributes']['role'] = OUTRO.test(lastText) && (us.length <= 2 || !INTRO.test(us[0]?.text ?? '')) ? 'outro' : INTRO.test(firstText) ? 'intro' : OUTRO.test(lastText) ? 'outro' : 'body';
    const ordinal = ORD.find(([re]) => re.test(firstText))?.[1];
    const s = srcs.get(us[0]!.src)!;
    const motion = s.analysis ? (s.analysis.observed.motion.slice(Math.floor(us[0]!.t0 * 2), Math.ceil(us.at(-1)!.t1 * 2)).reduce((x, y) => x + y, 0) / Math.max(1, Math.ceil(us.at(-1)!.t1 * 2) - Math.floor(us[0]!.t0 * 2))) : 0;
    const wps = words / Math.max(1, secs);
    const speech = us.some((u) => u.speech);
    // Segment-adaptive strategy: dense explanation is tightened; slow, reflective speech keeps its breathing room;
    // speech-free footage is preserved as one uninterrupted stretch.
    const strategy: Chapter['strategy'] = !speech
      ? { pause: Infinity, preserve: true, captions: false, cutaways: false, why: ['no speech: keep the footage uninterrupted; nothing to caption'] }
      : wps > 2.3 ? { pause: 0.45, preserve: false, captions: true, cutaways: true, why: [`dense speech (${r2(wps)} words/s): tighten pauses to 0.45 s`] }
        : wps < 1.4 ? { pause: 1.2, preserve: false, captions: true, cutaways: false, why: [`slow, reflective speech (${r2(wps)} words/s): keep pauses up to 1.2 s`] }
          : { pause: 0.7, preserve: false, captions: true, cutaways: true, why: [`moderate speech (${r2(wps)} words/s): pauses over 0.7 s removed`] };
    return { id: `c${k + 1}`, units: us.map((u) => u.id), sources: [...new Set(us.map((u) => u.src))], t: us.map((u) => [r2(u.t0), r2(u.t1)] as [number, number]), seconds: r2(secs), attributes: { speech, wordsPerSecond: r2(wps), keywords: freq, role, ...(ordinal && { ordinal }), motion: r2(motion) }, strategy, order: { position: k, reason: '', certain: false } };
  });
}

/**
 * Narrative order. Chapters of one recording keep their recorded order (reordering inside a recording could remove
 * context or create a false chronology). Recordings are ordered by: an intro first and an outro last; ordinal cues
 * ("first", "next", "finally"); recorded time; otherwise the given order, flagged as uncertain.
 */
export function narrativeOrder(chs: Chapter[], srcs: Map<string, SourceInfo>, given: string[]): { chapters: Chapter[]; uncertainty: string[] } {
  const uncertainty: string[] = [];
  const recs = [...new Set(chs.map((c) => c.sources[0]!))];
  const key = (src: string) => {
    const cs = chs.filter((c) => c.sources[0] === src);
    const intro = cs[0]?.attributes.role === 'intro', outro = cs.at(-1)?.attributes.role === 'outro';
    const ord = cs.find((c) => c.attributes.ordinal)?.attributes.ordinal;
    const rec = srcs.get(src)?.recorded ? Date.parse(srcs.get(src)!.recorded!) : undefined;
    return { src, intro, outro, ord, rec, given: given.indexOf(src) };
  };
  const ks = recs.map(key);
  const haveRec = ks.filter((k) => k.rec !== undefined).length === ks.length;
  ks.sort((x, y) => (Number(y.intro) - Number(x.intro)) || (Number(x.outro) - Number(y.outro)) || ((x.ord ?? 5) - (y.ord ?? 5)) || (haveRec ? x.rec! - y.rec! : 0) || x.given - y.given);
  const why = (k: typeof ks[number]) => k.intro ? 'opens with an introduction' : k.outro ? 'closes with an outro' : k.ord ? `ordinal cue (${['', 'first', 'second', 'third'][k.ord] ?? 'finally'})` : haveRec ? 'recorded time' : 'no cue: given order kept';
  const out: Chapter[] = [];
  for (const k of ks) {
    if (!k.intro && !k.outro && !k.ord && !haveRec) uncertainty.push(`${k.src}: no intro/outro, ordinal cue or recording time — its position follows the given order`);
    for (const c of chs.filter((x) => x.sources[0] === k.src)) out.push({ ...c, order: { position: out.length, reason: `${why(k)}; recorded order kept within ${k.src}`, certain: !!(k.intro || k.outro || k.ord || haveRec) } });
  }
  return { chapters: out, uncertainty };
}

/** Ranges to keep for one chapter, following its pacing strategy. */
export function chapterRanges(c: Chapter, src: SourceInfo, units: Map<string, Unit>, pad = 0.12): [number, number][] {
  if (c.strategy.preserve) return [[r2(c.t[0]![0]), r2(c.t.at(-1)![1])]];
  const out: [number, number][] = [];
  for (const id of c.units) {
    const u = units.get(id)!;
    const ws = src.words.filter((w) => w.s >= u.t0 - 0.01 && w.e <= u.t1 + 0.01 && !FILLER.test(w.w.replace(/[^\w]/g, '')));
    for (const w of ws) {
      const l = out.at(-1), a = Math.max(0, w.s - pad), b = Math.min(src.dur, w.e + pad);
      if (l && a - l[1] <= c.strategy.pause) l[1] = b; else out.push([a, b]);
    }
  }
  return out.map(([a, b]) => [r2(a), r2(b)]);
}

/**
 * FRAME structured editing plan (Phase 5.4): intelligence → an inspectable, overridable plan → a
 * deterministic op list. The plan never decides taste on its own: every item cites its evidence and
 * dependencies, starts as `proposed`, and only the items the user leaves in compile.
 *
 * Times inside items are SOURCE seconds. Compilation keeps the retained source ranges (`keep`) and
 * maps every later placement onto the resulting timeline analytically, so the op list is identical
 * for identical inputs.
 */
import { createHash } from 'node:crypto';
import { layout, planPace, type Envelope, type Timeline, type Word } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { recommend, type AssetRequest, type LibraryEntry } from '../../media/src/library.ts';
import { backdropLuma, chooseTreatments, designSystem, keepClear, presenterBox, shotFraming, subjectBoxes } from './treatments.ts';
import { autoGraphicOps } from './autographics.ts';
import { centreToOffset } from '../../media/src/semantic.ts';
import { captionBand } from './director.ts';
import { splitSentences, type Sent } from './rules.ts';
import { graphicNeeds } from './graphic-needs.ts';

export const PLAN_SCHEMA = 'frame.plan/1';
export const PLAN_KINDS = ['retain', 'moment', 'captions', 'graphic', 'graphic-zone', 'asset', 'reframe', 'jump-cut', 'audio', 'colour'] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export type Dep = 'footage' | 'transcript' | 'library' | 'format';

export interface PlanItem {
  id: string; kind: PlanKind;
  /** Source identity for multi-source placements and clip-scoped treatments. */
  source?: string;
  /** Phase 11: communication priority from the opportunity analysis (essential items survive genre policy). */
  priority?: 'essential' | 'recommended' | 'optional';
  /** Source-time span the item concerns. */
  at?: [number, number];
  /** Op templates; `tl:<sourceSeconds>` strings and `library:<id>` sources are resolved at compile. */
  ops: Record<string, unknown>[];
  reason: string; evidence: string[]; confidence: number; deps: Dep[];
  status: 'proposed' | 'accepted' | 'dropped';
  recomputed?: boolean;
  /** Automatic graphic family (`stat`, `icons`) whatever it compiles to, so genre/constraint kind policies still apply. */
  family?: string;
}
export interface EditPlan {
  schema: typeof PLAN_SCHEMA; task: string; asset: string; ratio: string;
  inputs: Record<Dep, string>;
  /** Project head revision the plan was built against (compile refuses a moved head unless rebased). */
  baseRev: number;
  items: PlanItem[]; requests: AssetRequest[]; notes: string[];
}
export interface PlanInputs { /** Already selected source ranges, e.g. long-form chapters/takes. */ retained?: [number, number][]; /** Phase 11: creative opportunities (replace per-sentence asset matching). */ opportunities?: import('./understanding.ts').Opportunity[]; /** Segment density/cadence metrics (#61). */ segments?: import('./understanding.ts').Segment[]; /** Framing strategy with section shot ladder & eyeline (#138, #170). */ framing?: import('./director.ts').Strategy['framing']; /** Allowed zoom flag (honours constraints.zooms:false). */ zooms?: boolean; /** Phase 12: the production's design system. */ design?: import('./treatments.ts').Design; asset: string; dur: number; analysis: FootageAnalysis; words: Word[]; library: LibraryEntry[]; ratio: string; task: string; baseRev: number; /** Phase 6: pause threshold and padding from the Director. */ pause?: number; pad?: number; /** Pauses inside kept speech are cut down to this (research guide); default TIGHT_PAUSE. */ tight?: number; /** Graphics per minute the edit may spend (research guide or genre policy); default 4. */ graphicsPerMinute?: number; /** Timeline seconds where the picture already changes (b-roll, screen recording, another shot). */ visualChanges?: number[]; /** The source's speech-energy envelope: pauses are cut where the audio is quiet, not where the words say. */ env?: Envelope }

const r2 = (x: number) => Math.round(x * 100) / 100;
const h = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

export function planInputs(i: PlanInputs): Record<Dep, string> {
  const a = i.analysis;
  return {
    footage: h({ v: (a.provenance ?? []).map((p) => [p.analyzer, p.version]), shots: a.observed.shots.map((s) => [s.t0, s.t1]), m: a.inferred.moments.map((m) => m.t), sub: a.inferred.subjects, rf: a.inferred.reframe, q: a.observed.quality }),
    transcript: h(i.words.map((w) => [w.w, w.s, w.e])),
    library: h(i.library.map((e) => [e.id, e.sha256, e.tags, e.licence, e.genuine])),
    format: h([i.ratio, i.task]),
  };
}

/** A pause longer than this, inside kept speech, is cut down to a breath (pro short-form pace). */
export const TIGHT_PAUSE = 0.3;
/** A kept piece shorter than this is a sliver, not speech. */
const MIN_PIECE = 0.12;

/** Retained source ranges: speech (with padding) when there is a transcript, else non-silent audio, else all. */
export function retainedRanges(i: PlanInputs, pad = 0.15, gap = 0.8): { ranges: [number, number][]; basis: string } {
  if (i.words.length) {
    const out: [number, number][] = [];
    for (const w of i.words) {
      const last = out.at(-1);
      if (last && w.s - last[1] < gap) last[1] = w.e; else out.push([w.s, w.e]);
    }
    const padded = out.map(([s, e]): [number, number] => [r2(Math.max(0, s - pad)), r2(Math.min(i.dur, e + pad))]);
    // Inside what is kept, every pause longer than a beat is still dead air: tighten it as `clean` does (from the
    // audio when there is an envelope), with fillers, stutters and retakes, so a produced reel has no silences left.
    const beat = Math.min(i.tight ?? TIGHT_PAUSE, gap / 2);
    const ranges: [number, number][] = [];
    let cutCount = 0;
    for (const rg of padded) {
      const plan = planPace(i.words, rg, i.env, { maxPause: beat, breath: 0.06 });
      let t = rg[0];
      for (const c of [...plan.cuts].sort((x, y) => x.s - y.s)) { if (c.s - t >= MIN_PIECE) ranges.push([r2(t), r2(c.s)]); t = Math.max(t, c.e); cutCount++; }
      if (rg[1] - t >= MIN_PIECE) ranges.push([r2(t), r2(rg[1])]);
    }
    return { ranges: ranges.length ? ranges : padded, basis: `transcript speech, pauses ≥ ${gap} s removed, ${pad} s padding; then ${cutCount} pauses over ${beat} s, fillers and retakes cut from ${i.env ? 'the audio' : 'word gaps'}` };
  }
  const sil = i.analysis.observed.silences.filter((s) => s.t1 - s.t0 >= 1.0);
  if (i.analysis.asset.audio && sil.length) {
    const out: [number, number][] = [];
    let t = 0;
    for (const s of sil) { if (s.t0 - t > 0.3) out.push([r2(t), r2(s.t0 + pad)]); t = Math.max(t, s.t1 - pad); }
    if (i.dur - t > 0.3) out.push([r2(t), r2(i.dur)]);
    return { ranges: out, basis: 'audio silences ≥ 1 s removed (no transcript)' };
  }
  return { ranges: [[0, r2(i.dur)]], basis: 'whole source (no transcript, no silences)' };
}

/** Source time → output time after `keep ranges`; undefined when the moment was cut. */
export function mapToTimeline(ranges: [number, number][], t: number): number | undefined {
  // A source moment can play twice (a cold-open teaser, then in place): map to its last occurrence, so graphics and
  // decisions land where it plays in context and the teaser stays clean.
  let acc = 0, hit: number | undefined;
  for (const [s, e] of ranges) { if (t >= s && t <= e) hit = r2(acc + (t - s)); acc += e - s; }
  return hit;
}

export const FOLLOW_MAX_SPEED = 0.35;
/**
 * Follow keys from raw reframe keys: limit crop-centre speed (no whip pans), drop keys that a straight
 * line between neighbours already explains (≤ 0.01), keep shot changes (keys ≤ 0.05 s apart) as hard steps.
 */
export function smoothFollow(keys: { t: number; cx: number; cy: number }[], maxSpeed = FOLLOW_MAX_SPEED): { t: number; cx: number; cy: number }[] {
  if (!keys.length) return [];
  const out = [{ ...keys[0]! }];
  for (const [j, k] of keys.slice(1).entries()) {
    // Phase 7: a move too fast for the limit arrives later (before the next key) instead of being cut short;
    // truncating it left the crop drifting until the next key, possibly many seconds later.
    const p0 = out.at(-1)!, need = Math.max(Math.abs(k.cx - p0.cx), Math.abs(k.cy - p0.cy)) / maxSpeed, next = keys[j + 2]?.t ?? Infinity;
    if (k.t - p0.t > 0.05 && need > k.t - p0.t && p0.t + need < next - 0.02) { out.push({ t: Math.round((p0.t + need) * 100) / 100, cx: r2(k.cx), cy: r2(k.cy) }); continue; }
    // Keys ≤ 0.05 s apart mark a cut (hard step): no speed limit there (Phase 7; it used to pan across cuts).
    const prev = out.at(-1)!, dt = Math.max(1e-3, k.t - prev.t), lim = dt <= 0.05 ? Infinity : maxSpeed * dt;
    const step = (a: number, b: number) => a + Math.max(-lim, Math.min(lim, b - a));
    out.push({ t: k.t, cx: r2(step(prev.cx, k.cx)), cy: r2(step(prev.cy, k.cy)) });
  }
  const kept = [out[0]!];
  for (let j = 1; j < out.length - 1; j++) {
    const a = kept.at(-1)!, b = out[j]!, c = out[j + 1]!, u = (b.t - a.t) / Math.max(1e-3, c.t - a.t);
    if (Math.abs(a.cx + (c.cx - a.cx) * u - b.cx) > 0.01 || Math.abs(a.cy + (c.cy - a.cy) * u - b.cy) > 0.01) kept.push(b);
  }
  if (out.length > 1) kept.push(out.at(-1)!);
  return kept.slice(0, 400);
}

export function buildPlan(i: PlanInputs): EditPlan {
  const a = i.analysis, inf = a.inferred, items: PlanItem[] = [];
  const add = (it: Omit<PlanItem, 'id' | 'status'>) => items.push({ ...it, id: `${it.kind}-${it.at ? it.at[0].toFixed(2) : items.filter((x) => x.kind === it.kind).length}`, status: 'proposed' });
  const ret = i.retained ? { ranges: i.retained, basis: 'already selected source ranges' } : retainedRanges(i, i.pad ?? 0.15, i.pause ?? 0.8);
  add({ kind: 'retain', at: [0, r2(i.dur)], ops: [{ op: 'keep', src: i.asset, ranges: ret.ranges }], reason: `keep ${ret.ranges.length} ranges (${r2(ret.ranges.reduce((s, [x, y]) => s + y - x, 0))} of ${r2(i.dur)} s)`, evidence: [ret.basis], confidence: i.words.length ? 0.9 : 0.6, deps: i.words.length ? ['transcript'] : ['footage'] });

  const talky = ['informative', 'podcast', 'educational', 'generic', 'product'].includes(i.task);
  if (talky) {
    const ms = inf.moments.filter((m) => m.confidence >= 0.6 && mapToTimeline(ret.ranges, m.t) !== undefined).sort((x, y) => y.score - x.score).slice(0, Math.max(1, Math.floor(i.dur / 30)));
    for (const m of ms) add({ kind: 'moment', at: [m.t0, m.t1], ops: [{ op: 'punch', at: `tl:${m.t}`, to: 1.12, d: 0.6 }], reason: 'emphasize a strong moment with a restrained punch-in', evidence: m.evidence, confidence: m.confidence, deps: ['footage', 'transcript'] });
    // Jump cuts: a removed pause inside one continuous shot of one person.
    // Phase 7: only where the jump shows (≥ 0.4 s removed) and at most one every 4 s, so the punches
    // follow the speech instead of a fixed alternation on every removed pause.
    let lastJump = -Infinity;
    const srcW = a.asset.w || 1080;
    const pres = presenterBox(a, i.ratio);
    const shotAlt = shotFraming(pres, srcW < 720 ? 'medium' : 'close');
    for (let k = 1; k < ret.ranges.length; k++) {
      const t = ret.ranges[k]![0], prev = ret.ranges[k - 1]![1];
      if (t - prev < 0.4 || t - lastJump < 4) continue;
      const shot = a.observed.shots.find((s) => s.t0 <= prev && s.t1 >= t);
      const type = shot && inf.sceneTypes?.find((x) => x.shot === shot.id)?.label;
      if (shot && (type === 'talking-head' || pres) && (lastJump = t)) {
        const tight = k % 2 === 1;
        add({ kind: 'jump-cut', at: [r2(prev), r2(t)], ops: [{ op: 'frame', at: `tl:${t}`, base: tight ? shotAlt.base : 1, ...(tight && { focus: shotAlt.focus }) }], reason: 'a pause was removed inside one shot; alternate held framing hides the jump', evidence: [`shot ${shot.id}${type ? ` (${type})` : ''} spans the removed pause ${r2(prev)}–${r2(t)} s`], confidence: 0.5, deps: ['footage', 'transcript'] });
      }
    }
    // Consume Strategy.framing.sectionPlan so multi-section edits vary shot scale with eyeline headroom (#138, #170).
    if (i.zooms !== false && i.framing?.sectionPlan?.length && pres) {
      let lastPlanT = -Infinity;
      for (const sp of i.framing.sectionPlan) {
        if (sp.shot === 'wide' || sp.scale <= 1) continue;
        const tlT = mapToTimeline(ret.ranges, sp.at[0]);
        if (tlT === undefined || sp.at[0] - lastPlanT < 4) continue;
        if (items.some((x) => x.kind === 'jump-cut' && x.at && Math.abs(x.at[1] - sp.at[0]) < 1.5)) continue;
        const sf = shotFraming(pres, sp.shot, srcW, i.framing.eyeline);
        lastPlanT = sp.at[0];
        add({
          kind: 'reframe',
          at: [r2(sp.at[0]), r2(sp.at[1])],
          ops: [{ op: 'frame', at: `tl:${sp.at[0]}`, base: sf.base, focus: sf.focus }],
          reason: `section framing (${sp.shot} ${sf.base}×${sf.clamped ? ', resolution-capped' : ''}) with upper-third eyeline headroom`,
          evidence: [`section ${sp.section}`],
          confidence: 0.6,
          deps: ['footage', 'format'],
        });
      }
    }
  }

  // Captions: in the band that covers the fewest heads (Phase 6; Phase 5 avoided body boxes and could
  // put captions on faces in full-body shots).
  const subj = a.observed.tracks?.find((t) => t.id === inf.subjects?.primary);
  const pos = captionBand(a);
  if (i.words.length) add({ kind: 'captions', ops: [{ op: 'captions', pos }], reason: `${pos} captions keep clear of the subject`, evidence: [subj || a.observed.faces?.length || inf.presenter ? 'head positions from person tracks, faces and the presenter region' : 'no people detected'], confidence: subj || inf.presenter ? 0.7 : 0.5, deps: ['footage', 'transcript', 'format'] });

  // Graphics from what is said (stats and lists only), placed by footage-aware compile later.
  const tlEnd = r2(ret.ranges.reduce((s, [x, y]) => s + (y - x), 0));
  const tlSpanOf = (srcT: number, srcEndT: number, minD: number, extra: number) => {
    const t0 = mapToTimeline(ret.ranges, srcT);
    const t1 = mapToTimeline(ret.ranges, srcEndT);
    const span = t0 !== undefined && t1 !== undefined && t1 >= t0 ? t1 - t0 : Math.max(0, srcEndT - srcT);
    return t0 === undefined ? undefined : { t0, rawD: r2(Math.min(5, Math.max(minD, span + extra))) };
  };
  if (talky && i.words.length) {
    const tlw = i.words.map((w, k) => ({ ...w, src: i.asset, i: k, k }));
    // #107/#132: compiled to scene compositions in the production's design system, clear of the subject and the
    // captions; the legacy preset is kept (with the reason in the evidence) only when a composition cannot be laid out.
    const gctx = { ratio: i.ratio as never, captionPos: captionBand(a), ...(i.design && { profile: i.design.profile, ...(i.design.accent && { accent: i.design.accent }) }), avoid: keepClear(a, i.ratio), ...(backdropLuma(a) !== undefined && { backdrop: backdropLuma(a)! }) };
    const graphic = (preset: string, props: Record<string, unknown>, t: number, d: number) => {
      const r = autoGraphicOps(preset, props, `tl:${t}`, d, gctx);
      return 'why' in r ? { ops: [{ op: 'gfx', preset, at: `tl:${t}`, props }], note: [`legacy ${preset}: ${r.why}`] } : { ops: r.ops, note: [`composition ${r.kind}`] };
    };
    // What is said decides the kind; where the picture has been static and the budget decide whether it gets one.
    // Sentences are split in source time (as before), then mapped to the timeline for scoring and spacing.
    const srcOf = new Map<number, number>();
    const sents: Sent[] = [];
    for (const sent of splitSentences(tlw as never)) {
      const words = sent.words.flatMap((w) => {
        const s0 = mapToTimeline(ret.ranges, w.s);
        if (s0 === undefined) return [];
        srcOf.set(s0, w.s);
        return [{ ...w, s: s0, e: mapToTimeline(ret.ranges, w.e) ?? s0 + (w.e - w.s) }];
      });
      if (words.length) sents.push({ words, s: words[0]!.s, e: words.at(-1)!.e });
    }
    const src = (t: number) => srcOf.get(t) ?? t;
    const needs = graphicNeeds(sents, { dur: tlEnd, perMinute: i.graphicsPerMinute ?? 4, visualChanges: i.visualChanges ?? a.observed.shots.map((s) => mapToTimeline(ret.ranges, s.t0)).filter((t): t is number => t !== undefined && t > 0) });
    let summary: string[] | undefined;
    if (needs.skipped.length) {
      const reasons = [...new Set(needs.skipped.map((x) => x.why.replace(/[\d.]+/g, '#')))].slice(0, 3);
      summary = [`${needs.skipped.length} other candidate(s) skipped: ${reasons.join('; ')}`];
    }
    for (let ci = 0; ci < needs.chosen.length; ci++) {
      const cur = needs.chosen[ci]!;
      const nextTl = ci + 1 < needs.chosen.length ? needs.chosen[ci + 1]!.t0 : tlEnd + 0.1;
      const room = r2(Math.min(tlEnd - 0.1 - cur.t0, nextTl - cur.t0 - 0.25));
      if (room < 1.8) continue;
      const why = cur.why.join('; ');
      const extra = summary ? summary.splice(0) : [];
      const ev = (...e: string[]) => [...e, ...extra];
      if (cur.kind === 'stat' && cur.stat) {
        const st = cur.stat;
        const d = r2(Math.min(2.5, room));
        const g = graphic('stat', { value: st.value, ...(st.label && { label: st.label }) }, src(st.t), d);
        add({ kind: 'graphic', family: 'stat', at: [r2(src(st.t)), r2(src(st.t) + d)], ops: g.ops, reason: why, evidence: ev(`"${st.value}${st.label ? ` ${st.label}` : ''}" at ${r2(src(st.t))} s`, ...g.note), confidence: 0.6, deps: ['transcript', 'footage'] });
      } else if (cur.kind === 'list' && cur.list) {
        const ls = cur.list.map((l) => ({ label: l.label, t: src(l.t) }));
        const d = r2(Math.min(5, Math.max(2, cur.list.at(-1)!.t - cur.list[0]!.t + 1.5), room));
        const g = graphic('icons', { items: ls.map((l) => ({ label: l.label, at: r2(l.t - ls[0]!.t) })) }, ls[0]!.t, d);
        add({ kind: 'graphic', family: 'icons', at: [r2(ls[0]!.t), r2(ls.at(-1)!.t + 1)], ops: g.ops, reason: why, evidence: ev(ls.map((l) => l.label).join(', '), ...g.note), confidence: 0.55, deps: ['transcript', 'footage'] });
      } else if (cur.kind === 'steps' && cur.steps && cur.steps.length >= 2) {
        const ls = cur.steps.map((l) => ({ label: l.label, t: src(l.t) }));
        const d = r2(Math.min(5, Math.max(2.5, cur.steps.at(-1)!.t - cur.steps[0]!.t + 1.5), room));
        const g = graphic('icons', { items: ls.map((l) => ({ label: l.label, at: r2(l.t - ls[0]!.t) })) }, ls[0]!.t, d);
        add({ kind: 'graphic', family: 'icons', at: [r2(ls[0]!.t), r2(ls[0]!.t + d)], ops: g.ops, reason: why, evidence: ev(ls.map((l) => l.label).join(' > '), ...g.note), confidence: 0.5, deps: ['transcript', 'footage'] });
      } else if (cur.kind === 'compare' && cur.compare) {
        // No two-column scene exists yet: the two sides appear as a two-item kinetic list.
        const t = src(cur.t0), d = r2(Math.min(3, room));
        const g = graphic('icons', { items: [{ label: cur.compare.a, at: 0 }, { label: cur.compare.b, at: 0.6 }] }, t, d);
        add({ kind: 'graphic', family: 'icons', at: [r2(t), r2(t + d)], ops: g.ops, reason: why, evidence: ev(`${cur.compare.a} vs ${cur.compare.b}`, ...g.note), confidence: 0.5, deps: ['transcript', 'footage'] });
      } else if (cur.kind === 'keyword' && cur.keyword) {
        const t = src(cur.t0), d = r2(Math.min(1.6, room));
        const g = graphic('keyword', { text: cur.keyword }, t, d);
        add({ kind: 'graphic', family: 'keyword', at: [r2(t), r2(t + d)], ops: g.ops, reason: why, evidence: ev(`"${cur.keyword}" at ${r2(t)} s`, ...g.note), confidence: 0.45, deps: ['transcript', 'footage'] });
      }
    }
  }
  if (inf.quietRegions?.length) add({ kind: 'graphic-zone', ops: [], reason: 'regions with least motion/detail and no subject: candidate places for graphics (used by footage-aware compile)', evidence: inf.quietRegions.slice(0, 3).map((q) => `(${q.x}, ${q.y}) activity ${q.activity}`), confidence: 0.6, deps: ['footage'] });

  // Subject-aware reframe for a different output aspect: a static centre when the subject stays put,
  // smooth follow keyframes (source time) when it travels.
  const rf = inf.reframe?.find((r) => r.aspect === i.ratio && r.keys.length);
  if (rf) {
    // Keys are window centres; the renderer takes offsets (cx/cy/follow convention).
    const [aw, ah] = i.ratio.split(':').map(Number) as [number, number];
    const cw = rf.crop?.w ?? Math.min(1, (a.asset.h * aw) / ah / a.asset.w), ch = rf.crop?.h ?? Math.min(1, (a.asset.w * ah) / aw / a.asset.h);
    const off = rf.keys.map((k) => ({ t: k.t, cx: centreToOffset(k.cx, cw), cy: centreToOffset(k.cy, ch) }));
    const xs = off.map((k) => k.cx).sort((p, q) => p - q), ys = off.map((k) => k.cy).sort((p, q) => p - q);
    const cx = xs[Math.floor(xs.length / 2)]!, cy = ys[Math.floor(ys.length / 2)]!;
    const travels = xs.at(-1)! - xs[0]! > 0.15 || ys.at(-1)! - ys[0]! > 0.15;
    // Speaker changes already have dwell/lead/easing. A second speed limiter can leave a speaker
    // outside wider crops (including 1:1) for seconds after a turn. Preserve those measured keys.
    const follow = travels ? (rf.subject === 'active speaker' ? off : smoothFollow(off)) : undefined;
    add({ kind: 'reframe', ops: [follow ? { op: 'reframe', cx, cy, follow } : { op: 'reframe', cx, cy }], reason: rf.subject === 'active speaker' ? `frame the active speaker in ${i.ratio} (${follow ? `${follow.length} keys, eased moves at speaker changes, steps at cuts` : 'static: speakers share the crop'})` : follow ? `follow ${rf.subject} with a smoothed ${i.ratio} crop (${follow.length} keys)` : `centre the ${i.ratio} crop on ${rf.subject}`, evidence: [rf.basis, `subject inside the crop in ${Math.round(rf.subjectInside * 100)}% of samples`, ...(travels ? [`subject travels (crop centre ${xs[0]}–${xs.at(-1)}): keyframed follow, speed-limited to ${FOLLOW_MAX_SPEED} frame widths/s`] : [])], confidence: r2(0.4 + 0.5 * rf.subjectInside), deps: ['footage', 'format'] });
  }

  // Audio and colour: measured, conservative dialogue chain.
  if (a.asset.audio && i.words.length) add({ kind: 'audio', ops: [{ op: 'audio', hp: 80, eq: 'dialogue', deess: 0.2, comp: 'medium' }], reason: 'dialogue: clean 80 Hz HPF, dialogue EQ, gentle de-ess and compression', evidence: [`${i.words.length} transcribed words`], confidence: 0.7, deps: ['transcript'] });
  const darkSec = (a.observed.quality ?? []).filter((q) => q.flags.includes('dark')).reduce((s, q) => { const sh = a.observed.shots.find((x) => x.id === q.shot)!; return s + sh.t1 - sh.t0; }, 0);
  const overSec = (a.observed.quality ?? []).filter((q) => q.flags.includes('overexposed')).reduce((s, q) => { const sh = a.observed.shots.find((x) => x.id === q.shot)!; return s + sh.t1 - sh.t0; }, 0);
  if (darkSec > i.dur / 2) add({ kind: 'colour', ops: [{ op: 'color', exposure: 0.3 }], reason: 'most of the source is dark', evidence: [`${r2(darkSec)} s of ${r2(i.dur)} s flagged dark (mean luma < 40)`], confidence: 0.6, deps: ['footage'] });
  else if (overSec > i.dur / 2) add({ kind: 'colour', ops: [{ op: 'color', exposure: -0.35, highlights: -0.45 }], reason: 'most of the source clips highlights', evidence: [`${r2(overSec)} s of ${r2(i.dur)} s flagged overexposed`], confidence: 0.6, deps: ['footage'] });

  // Assets from the library for what is said; requests where nothing fits.
  let requests: AssetRequest[] = [];
  if (i.opportunities) {
    // Phase 11/12: only where the audience needs to see something (genuine assets for product interfaces), with a
    // treatment chosen among candidates (floating card vs full frame; comparison chart; steps diagram).
    const inEdit = i.opportunities.filter((x) => mapToTimeline(ret.ranges, x.at[0]) !== undefined);
    const design = i.design ?? designSystem(a, inEdit, { genre: i.task });
    const ts = chooseTreatments(inEdit, a, design, { ratio: i.ratio, captionPos: captionBand(a), library: i.library, words: i.words, source: i.asset, ranges: ret.ranges, ...(i.segments && { segments: i.segments }) });
    // If the meaningful treatment was declined for density/time, retain the restrained baseline.
    // A legacy stat must not bypass that decision (or flatten a comparison into a malformed label).
    for (const t of ts.filter((t) => t.kind === 'none')) {
      const o = inEdit.find((o) => o.id === t.opportunity);
      if (o?.kind !== 'motion-graphic') continue;
      for (let k = items.length - 1; k >= 0; k--) if (items[k]!.kind === 'graphic' && items[k]!.at && items[k]!.at![0] < o.at[1] && items[k]!.at![1] > o.at[0]) items.splice(k, 1);
    }
    for (const t of ts.filter((x) => x.ops.length)) {
      const o = inEdit.find((x) => x.id === t.opportunity)!;
      const isAsset = t.kind === 'media-card' || t.kind === 'media-split' || t.kind === 'media-pip' || t.kind === 'full-frame';
      const tlStartOf = (srcT: number) => mapToTimeline(ret.ranges, srcT) ?? srcT;
      const durOf = (opList: Record<string, unknown>[], fallback: number) => {
        const sp = opList.find((x) => x.op === 'scene')?.spec as { duration?: number } | undefined;
        return typeof sp?.duration === 'number' ? sp.duration : fallback;
      };
      const tTl0 = tlStartOf(t.at[0]);
      const tTl1 = tTl0 + durOf(t.ops, t.at[1] - t.at[0]);
      if (!isAsset) {
        for (let k = items.length - 1; k >= 0; k--) {
          const it = items[k]!;
          if (it.kind !== 'graphic' || !it.at) continue;
          const itTl0 = tlStartOf(it.at[0]);
          const itTl1 = itTl0 + durOf(it.ops, it.at[1] - it.at[0]);
          if (itTl0 < tTl1 + 0.2 && itTl1 > tTl0 - 0.2) items.splice(k, 1);
        }
      }
      add({ kind: isAsset ? 'asset' : 'graphic', at: o.at, priority: o.priority, ops: t.ops, reason: `${o.priority}: ${o.purpose} → ${t.kind} (score ${t.score})`, evidence: [...o.evidence.slice(0, 2), ...t.reasons, ...t.alternatives.map((x) => `alternative ${x.kind} ${x.score}: ${x.why}`)], confidence: r2(Math.min(0.9, o.confidence * (0.5 + t.score / 2))), deps: isAsset ? ['library', 'transcript', 'footage'] : ['transcript', 'footage', 'format'] });
    }
    requests = i.opportunities.filter((x) => x.need && !x.need.found && x.priority !== 'optional').map((x) => ({ at: x.at, text: x.purpose, kind: 'screen-recording' as const, seconds: r2(x.at[1] - x.at[0]), need: x.need!.describe, reason: x.evidence.join('; ').slice(0, 200), mustBeGenuine: x.need!.genuine, ...(i.ratio && { aspect: i.ratio }) }));
    // Preserve: no decorative punch-ins or graphics where the footage should stay uncovered.
    const keep = i.opportunities.filter((x) => x.kind === 'preserve');
    for (let k = items.length - 1; k >= 0; k--) { const it = items[k]!; if ((it.kind === 'moment' || it.kind === 'jump-cut' || it.kind === 'graphic') && it.at && keep.some((x) => it.at![0] < x.at[1] && it.at![1] > x.at[0])) items.splice(k, 1); }
  } else if (i.words.length && talky) {
    const segs: { t0: number; t1: number; text: string }[] = [];
    for (const w of i.words) { const l = segs.at(-1); if (l && w.s - l.t1 < 0.6 && l.t1 - l.t0 < 8 && !/[.!?]$/.test(l.text)) { l.t1 = w.e; l.text += ` ${w.w}`; } else segs.push({ t0: w.s, t1: w.e, text: w.w }); }
    const rec = recommend(i.library, segs.filter((s) => mapToTimeline(ret.ranges, s.t0) !== undefined), { aspect: i.ratio });
    for (const r of rec.recommendations) add({ kind: 'asset', at: r.at, ops: [{ op: 'broll', src: `library:${r.asset}`, at: `tl:${r.at[0]}`, d: r2(Math.min(4, Math.max(1.5, r.at[1] - r.at[0]))), ...(r.in !== undefined && { in: r.in }) }], reason: `library ${r.kind} ${r.asset} matches what is said`, evidence: [`matched: ${r.matched.join(', ')}`, `"${r.text}"`], confidence: r2(Math.min(0.9, r.score)), deps: ['library', 'transcript'] });
    requests = rec.requests;
  }
  const notes = [
    'every item is a proposal: override with accept/drop/ops; compile includes proposed and accepted items, never dropped ones',
    ...(a.capabilities?.semantic?.status !== 'ok' ? ['semantic layer not run: no subject-aware reframe or subject-based caption placement'] : []),
    ...(!i.words.length ? ['no transcript: no captions, graphics, assets or jump-cut items'] : []),
  ];
  return { schema: PLAN_SCHEMA, task: i.task, asset: i.asset, ratio: i.ratio, inputs: planInputs(i), baseRev: i.baseRev, items, requests, notes };
}

/**
 * Rebuild only what changed: items whose dependencies all kept their hashes are carried over with
 * their user status; the rest are replaced by freshly built items marked `recomputed`.
 */
export function refreshPlan(prev: EditPlan, i: PlanInputs): { plan: EditPlan; changed: Dep[]; kept: number; recomputed: number } {
  const next = buildPlan(i);
  const changed = (Object.keys(next.inputs) as Dep[]).filter((k) => next.inputs[k] !== prev.inputs[k]);
  const stale = (it: PlanItem) => it.deps.some((d) => changed.includes(d));
  const kept = prev.items.filter((it) => !stale(it)).map(({ recomputed: _r, ...it }) => it);
  const fresh = next.items.filter((it) => stale(it)).map((it) => {
    const old = prev.items.find((o) => o.id === it.id);
    return { ...it, recomputed: true, ...(old?.status === 'dropped' && { status: 'dropped' as const }) };
  });
  const items = [...kept, ...fresh].sort((x, y) => PLAN_KINDS.indexOf(x.kind) - PLAN_KINDS.indexOf(y.kind) || (x.at?.[0] ?? 0) - (y.at?.[0] ?? 0));
  return { plan: { ...next, items, baseRev: i.baseRev, requests: changed.length ? next.requests : prev.requests }, changed, kept: kept.length, recomputed: fresh.length };
}

export type Override = 'accept' | 'drop' | { ops: Record<string, unknown>[] };
export function applyOverrides(plan: EditPlan, overrides: Record<string, Override>): EditPlan {
  const unknown = Object.keys(overrides).filter((id) => !plan.items.some((it) => it.id === id));
  if (unknown.length) throw new Error(`unknown plan item(s): ${unknown.join(', ')}`);
  return { ...plan, items: plan.items.map((it) => { const o = overrides[it.id]; if (!o) return it; if (o === 'accept') return { ...it, status: 'accepted' }; if (o === 'drop') return { ...it, status: 'dropped' }; return { ...it, ops: o.ops, status: 'accepted' }; }) };
}

/** Deterministic op list: keep first, then everything else in kind order with mapped times. */
export function compilePlan(plan: EditPlan, resolveLibrary: (id: string) => string, opts: { ranges?: [number, number][]; timeline?: Timeline } = {}): { ops: Record<string, unknown>[]; skipped: { id: string; why: string }[] } {
  const live = plan.items.filter((it) => it.status !== 'dropped');
  const retain = live.find((it) => it.kind === 'retain');
  // Explicit ranges (an already-applied rough cut) map times without emitting the keep op again.
  const ranges = opts.ranges ?? (retain?.ops[0]?.ranges as [number, number][] | undefined) ?? [[0, Infinity]];
  const ops: Record<string, unknown>[] = [], skipped: { id: string; why: string }[] = [];
  const placed = opts.timeline ? layout(opts.timeline) : [];
  for (const it of [...live].sort((x, y) => PLAN_KINDS.indexOf(x.kind) - PLAN_KINDS.indexOf(y.kind) || (x.at?.[0] ?? 0) - (y.at?.[0] ?? 0))) {
    for (const op of it.ops) {
      let bad = '';
      // Phase 12: references are resolved at any depth (scene specs carry `at` and asset ids inside).
      const res = (v: unknown, k: string): unknown => {
        if (typeof v === 'string' && v.startsWith('tl:')) {
          const srcT = Number(v.slice(3));
          const q = it.source && opts.timeline ? placed.find((p) => p.clip.src === it.source && srcT >= p.clip.in && srcT < p.clip.out) : undefined;
          const t = it.source && opts.timeline ? q && q.start + (srcT - q.clip.in) / q.clip.speed : mapToTimeline(ranges, srcT);
          if (t === undefined) bad = `${k} ${v.slice(3)} s falls in removed footage`;
          return t;
        }
        if (typeof v === 'string' && v.startsWith('library:')) return resolveLibrary(v.slice(8));
        if (Array.isArray(v)) return v.map((x) => res(x, k));
        if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([kk, vv]) => [kk, res(vv, kk)]));
        return v;
      };
      const o = res(op, 'op') as Record<string, unknown>;
      // A composition must end inside the edit (treatments size it to fit; anything still overrunning is skipped).
      const end = opts.timeline ? placed.reduce((m, p) => Math.max(m, p.start + p.dur), 0) : ranges.reduce((sum, [x, y]) => sum + (Number.isFinite(y) ? y - x : Infinity), 0);
      const sp = o.op === 'scene' ? (o.spec as { at?: unknown; duration?: number }) : undefined;
      if (!bad && sp && typeof sp.at === 'number' && sp.duration && sp.at + sp.duration > end - 0.05) {
        const left = Math.floor((end - 0.05 - sp.at) * 100) / 100;
        void left; bad = `composition at ${sp.at} s would run past the end of the edit (${Math.round(end * 100) / 100} s)`;
      }
      // A speaker card must remain on its own continuous source span after take/chapter selection.
      const at = sp?.at ?? o.at, d = sp?.duration ?? o.d ?? (o.op === 'gfx' ? 2.5 : undefined);
      if (it.source && opts.timeline && typeof at === 'number' && typeof d === 'number') {
        const q = placed.find((p) => p.clip.src === it.source && at >= p.start - 1e-6 && at < p.start + p.dur);
        if (!q) bad = 'treatment starts outside its retained source';
        else if (at + d > q.start + q.dur + 1e-6) {
          const room = Math.floor((q.start + q.dur - at) * 1000) / 1000;
          if (o.op === 'gfx' && room >= 1.5) o.d = room;
          else bad = 'treatment crosses a retained source boundary; preserve synchronization';
        }
      }
      if (bad) skipped.push({ id: it.id, why: bad });
      else if (o.op === 'frame' && typeof o.at === 'number' && opts.timeline) {
        const targetT = o.at;
        const match = placed.find((p) => (!it.source || p.clip.src === it.source) && Math.abs(p.start - targetT) <= 0.25)
          ?? placed.find((p) => (!it.source || p.clip.src === it.source) && targetT >= p.start - 1e-3 && targetT < p.start + p.dur);
        if (!match) skipped.push({ id: it.id, why: `no placed clip at ${targetT} s for framing` });
        else {
          const { at: _drop, ...rest } = o;
          ops.push({ ...rest, clip: match.clip.id });
        }
      } else if (it.source && opts.timeline && ['reframe', 'audio', 'color'].includes(String(o.op)) && !o.clip) {
        for (const q of placed.filter((p) => p.clip.src === it.source)) ops.push({ ...o, clip: q.clip.id });
      } else ops.push(o);
    }
  }
  return { ops, skipped };
}

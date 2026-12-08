/**
 * Planner: transcript(s) + template -> complete timeline, deterministically.
 * One `video_plan` call replaces what would otherwise be thousands of LLM tokens of
 * timestamps, animation code and FFmpeg commands.
 */
import {
  type Timeline,
  type Word,
  type Captions,
  type Ratio,
  FrameError,
  RATIOS,
  emptyTimeline,
  newClip,
  nextId,
  layout,
  timelineWords,
  anchorAt,
  tlToSrc,
  resolveRef,
  type TimeRef,
  duration,
  r2,
  addTransition,
} from '../../core/src/index.ts';
import { roughCut, keywords } from '../../speech/src/analyze.ts';
import { getTemplate, TEMPLATES } from './templates.ts';
import { storyboard } from './rules.ts';
import { AUTO_GRAPHIC_PRESETS, autoGraphicOps } from './autographics.ts';
import { referenceRanges } from './reference.ts';
import { SFX_KINDS } from '../../render/src/sfx.ts';

export interface PlanInput {
  template: string;
  referenceShotSec?: number;
  sources: { id: string; dur: number; kind: string; w?: number; h?: number; words?: Word[] }[];
  target?: number;
  ratio?: Ratio;
  captions?: Partial<Captions>;
  title?: string;
  sub?: string;
  music?: string;
  sfx?: boolean;
  graphics?: boolean;
  zooms?: boolean;
  transitions?: boolean;
  /** Automatic graphics as scene compositions (default) or the flat legacy ASS presets. */
  graphicsEngine?: 'scene' | 'legacy';
}

export interface PlanSummary {
  dur: number;
  clips: number;
  kept: number;
  sentences: number;
  gfx: Record<string, number>;
  zooms: number;
  sfx: number;
  trans: number;
  rejected: number;
  /** Automatic graphics kept on the legacy preset, with the reason (a composition could not be laid out). */
  legacyGfx?: { preset: string; why: string }[];
}

export function planTimeline(inp: PlanInput): { tl: Timeline; summary: PlanSummary } {
  const tpl = getTemplate(inp.template);
  if (!tpl) throw new FrameError('E_INPUT', `unknown template "${inp.template}"`, `templates: ${Object.keys(TEMPLATES).join(',')}`);
  if (!inp.sources.length) throw new FrameError('E_INPUT', 'plan needs at least one source asset');
  const ratio = inp.ratio ?? tpl.ratio;
  const tl = emptyTimeline(ratio, tpl.fps);
  const [w, h] = RATIOS[ratio];
  tl.settings = { ...tl.settings, w, h };
  tl.meta = { template: tpl.name };
  const target = inp.target ?? tpl.target;
  let keptSentences = 0;
  let totalSentences = 0;

  // 1) rough cut every source (target split across all non-image sources)
  const imageCount = inp.sources.filter((s) => s.kind === 'image').length;
  const nonImageBudget = target ? Math.max(1, target - imageCount * 3) : 0;
  const weightOf = (s: PlanInput['sources'][number]): number => {
    if (s.kind === 'image') return 0;
    if (s.words?.length) return s.words.reduce((acc, w) => acc + Math.max(0.05, w.e - w.s), 0);
    return Math.min(s.dur, nonImageBudget || s.dur);
  };
  const totalWeight = inp.sources.reduce((a, s) => a + weightOf(s), 0) || 1;
  for (const src of inp.sources) {
    if (inp.referenceShotSec !== undefined && src.kind !== 'image') {
      totalSentences += countSentences(src.words ?? []);
      keptSentences += countSentences(src.words ?? []);
      for (const [s, e] of referenceRanges(src.words ?? [], src.dur, inp.referenceShotSec, tl.settings.fps)) {
        tl.clips.push(newClip(tl, src.id, s, e, { fit: tpl.fit }));
      }
      continue;
    }
    if (src.kind === 'image') {
      tl.clips.push(newClip(tl, src.id, 0, 3, { fit: tpl.fit }));
      continue;
    }
    const share = weightOf(src) / totalWeight;
    const srcTarget = nonImageBudget ? nonImageBudget * share : 0;
    if (!src.words?.length) {
      // no transcript: sample representative mid-clip window(s) rather than blindly truncating from 0s
      const want = srcTarget ? Math.min(src.dur, Math.max(1, srcTarget)) : src.dur;
      if (want >= src.dur - 0.1) {
        tl.clips.push(newClip(tl, src.id, 0, src.dur, { fit: tpl.fit }));
      } else if (src.dur >= want * 1.8 && want >= 3) {
        const seg = want / 2;
        const s1 = Math.max(0, src.dur * 0.15);
        const s2 = Math.min(src.dur - seg, Math.max(s1 + seg + 0.1, src.dur * 0.55));
        tl.clips.push(newClip(tl, src.id, s1, s1 + seg, { fit: tpl.fit }));
        tl.clips.push(newClip(tl, src.id, s2, s2 + seg, { fit: tpl.fit }));
      } else {
        const s0 = Math.max(0, Math.min(src.dur - want, (src.dur - want) * 0.35));
        tl.clips.push(newClip(tl, src.id, s0, s0 + want, { fit: tpl.fit }));
      }
      continue;
    }
    const lastText = src.words.slice(-14).map((w) => w.w.toLowerCase()).join(' ');
    const ctaLast = tpl.gfx.cta && /\b(follow|subscribe|link in (the )?bio|comment|save this)\b/.test(lastText.split(/[.!?]\s/).pop() ?? '');
    const rc = roughCut(src.words, { target: srcTarget, maxGap: tpl.maxGap, pad: tpl.pad, dropFillers: true, keepFirst: true, keepLast: ctaLast });
    keptSentences += rc.kept.length;
    totalSentences += countSentences(src.words);
    for (const [s, e] of rc.ranges) tl.clips.push(newClip(tl, src.id, s, Math.min(e, src.dur), { fit: tpl.fit }));
  }
  if (!tl.clips.length) throw new FrameError('E_STATE', 'rough cut produced no clips (is the transcript empty?)');

  // 2) framing: crop centre, jump-cut alternation, push-ins
  const allowZooms = inp.zooms !== false;
  let alt = false;
  tl.clips.forEach((c, i) => {
    c.push = allowZooms && inp.referenceShotSec === undefined ? tpl.push : 0;
    const prev = tl.clips[i - 1];
    const isJump = prev && prev.src === c.src && c.in - prev.out > 0.05;
    if (allowZooms && tpl.jumpZoom && isJump) alt = !alt;
    else if (!isJump || !allowZooms) alt = false;
    c.base = !allowZooms ? 1 : inp.referenceShotSec !== undefined ? (i % 2 ? 1.06 : 1) : alt ? 1.08 : 1;
  });

  // 3) captions
  tl.captions = { ...tl.captions, ...tpl.captions, ...(inp.captions ?? {}) };

  // 4) storytelling pass over the edited timeline
  const transcripts: Record<string, Word[] | undefined> = {};
  for (const s of inp.sources) transcripts[s.id] = s.words;
  let placed = layout(tl);
  const dur = duration(tl);
  const words = timelineWords(tl, transcripts, placed);
  const allWords = inp.sources.flatMap((s) => s.words ?? []);
  const kw = keywords(allWords, 3).map((k) => k.k);
  const useGfx = inp.graphics ?? true;
  const sfxOn = (inp.sfx ?? tpl.sfx) && SFX_KINDS.length > 0;
  const sb = storyboard(words, {
    ...(useGfx ? tpl.gfx : { lists: false, stats: false, steps: false, cta: false, keywords: false, progress: false }),
    zoomEvery: inp.zooms === false ? 0 : tpl.zoomEvery,
    sfx: sfxOn,
    gfxGap: tpl.gfxGap,
    dur,
    topKeywords: kw,
  });
  const gfxCount: Record<string, number> = {};
  const legacyGfx: { preset: string; why: string }[] = [];
  // #107/#132: automatic graphics compile to measured scene compositions; the legacy preset remains the fallback.
  // Compositions are timed in timeline seconds, so they are placed after transitions settle the timing, from the same
  // source anchors the legacy graphics use.
  const pendingScenes: { preset: string; props: Record<string, unknown>; ref: TimeRef; d: number }[] = [];
  const sceneGfx = (preset: string, props: Record<string, unknown>, t: number, d: number): boolean => {
    if (inp.graphicsEngine === 'legacy' || !AUTO_GRAPHIC_PRESETS[preset]) return false;
    const probe = autoGraphicOps(preset, props, 0, Math.max(0.8, d), { ratio, captionPos: tl.captions.pos });
    if ('why' in probe) { legacyGfx.push({ preset, why: probe.why }); return false; }
    pendingScenes.push({ preset, props, ref: anchorAt(layout(tl), t), d });
    return true;
  };
  const placeScenes = () => {
    const pl = layout(tl), end = duration(tl) - 0.05;
    for (const q of pendingScenes) {
      const at = r2(resolveRef(pl, q.ref) ?? -1, 3), len = r2(Math.min(q.d, end - at), 3);
      const r = at >= 0 && len >= 0.8 ? autoGraphicOps(q.preset, q.props, at, len, { ratio, captionPos: tl.captions.pos }) : { why: 'too close to the end of the edit for a composition' };
      if ('why' in r) {
        legacyGfx.push({ preset: q.preset, why: r.why });
        if (at >= 0 && len >= 0.5) { tl.gfx.push({ id: nextId(tl, 'g'), preset: q.preset, ref: q.ref, d: len, props: q.props }); gfxCount[q.preset] = (gfxCount[q.preset] ?? 0) + 1; }
        continue;
      }
      for (const op of r.ops) {
        const id = nextId(tl, 'scene');
        (tl.scenes ??= []).push({ id, spec: op.spec as never });
        // The legacy equivalent, for exports that cannot composite scenes yet (graphics-only alpha overlays).
        ((tl.meta.legacyGfx ??= {}) as Record<string, unknown>)[id] = { preset: q.preset, ref: q.ref, d: len, props: q.props };
      }
      gfxCount[r.kind] = (gfxCount[r.kind] ?? 0) + 1;
    }
  };
  let zooms = 0;
  let sfxCount = 0;
  for (const p of sb.accepted) {
    if (p.kind === 'gfx') {
      if (sceneGfx(p.preset!, p.props ?? {}, p.t, p.d)) continue;
      tl.gfx.push({ id: nextId(tl, 'g'), preset: p.preset!, ref: anchorAt(placed, p.t), d: r2(p.d, 3), props: p.props ?? {} });
      gfxCount[p.preset!] = (gfxCount[p.preset!] ?? 0) + 1;
    } else if (p.kind === 'sfx') {
      tl.sfx.push({ id: nextId(tl, 's'), kind: p.sfx!, ref: anchorAt(placed, p.t), vol: p.vol ?? -14 });
      sfxCount++;
    } else if (p.kind === 'zoom') {
      const hit = tlToSrc(placed, p.t);
      if (!hit) continue;
      hit.p.clip.zoom.push({ s: r2(hit.srcT, 3), d: r2(p.d, 3), to: p.to ?? 1.15, mode: 'punch' });
      zooms++;
    }
  }

  // 5) transitions at topic changes (skipped content or long source gaps), never on jump cuts
  let trans = 0;
  if (inp.referenceShotSec === undefined && tpl.transition && inp.transitions !== false) {
    tl.clips.forEach((c, i) => {
      const prev = tl.clips[i - 1];
      if (!prev) return;
      const gap = c.src === prev.src ? c.in - prev.out : Infinity;
      if (gap > 2.5) {
        const td = addTransition(tl, i, tpl.transition!.type, tpl.transition!.d, transcripts, (id) => inp.sources.find((x) => x.id === id)?.dur ?? Infinity);
        if (!td) return;
        trans++;
        if (sfxOn) {
          placed = layout(tl);
          const p = placed[i]!;
          tl.sfx.push({ id: nextId(tl, 's'), kind: 'whoosh', ref: anchorAt(placed, p.start), vol: -16 });
          sfxCount++;
        }
      }
    });
  }

  // 6) title, progress bar, music
  placed = layout(tl);
  const finalDur = duration(tl);
  if (inp.title) {
    const tprops = { text: inp.title, ...(inp.sub ? { sub: inp.sub } : {}) };
    if (!sceneGfx('title', tprops, 0, Math.min(2.8, finalDur))) {
      tl.gfx.unshift({ id: nextId(tl, 'g'), preset: 'title', ref: { at: 0 }, d: Math.min(2.8, finalDur), props: tprops });
      gfxCount.title = 1;
    }
    if (sfxOn) tl.sfx.push({ id: nextId(tl, 's'), kind: 'swoosh', ref: { at: 0.05 }, vol: -18 });
  }
  placeScenes();
  if (useGfx && tpl.gfx.progress) {
    tl.gfx.push({ id: nextId(tl, 'g'), preset: 'progress', ref: { at: 0 }, d: r2(finalDur, 3), props: {} });
    gfxCount.progress = 1;
  }
  if (inp.music) tl.music = { src: inp.music, vol: -18, duck: true, fade: 1.5 };

  return {
    tl,
    summary: { dur: r2(finalDur), clips: tl.clips.length, kept: keptSentences, sentences: totalSentences, gfx: gfxCount, zooms, sfx: sfxCount, trans, rejected: sb.rejected, ...(legacyGfx.length && { legacyGfx }) },
  };
}

function countSentences(words: Word[]): number {
  return words.filter((w, i) => /[.!?]$/.test(w.w) || (words[i + 1] && words[i + 1]!.s - w.e > 0.75) || i === words.length - 1).length;
}

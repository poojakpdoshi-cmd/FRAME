/**
 * Footage-aware Inspector checks (Phase 4B). They use cached footage analyses — never new analysis —
 * and are advisory: they point at likely editorial problems with evidence, they do not block.
 *
 *  - graphics-over-presenter: a scene layer covers the presenter region while it is on screen
 *  - captions-over-presenter: the caption band covers the presenter region
 *  - crop-cuts-presenter: the output crop cuts off part of the presenter region
 *  - repetitive-zoom: more punch/zoom moves per minute than a restrained edit uses
 *  - missing-moment: a high-confidence candidate moment of a used source is not in the edit
 * Phase 5 (semantic layer, sampled over time rather than one static region):
 *  - graphics-over-subject: a graphic covers a tracked person or moving subject while it is on screen
 *  - crop-cuts-subject: the output crop loses part of the primary subject at some point of the clip
 *  - overlay-over-subject: a b-roll/image overlay hides the primary subject for most of its duration
 */
import { layout, resolveRef, sampleKeys, RATIOS, type Timeline, type Effect, type Key } from '../../core/src/index.ts';
import type { FootageAnalysis, Box } from '../../media/src/footage.ts';
import { boxAt, centreToOffset, type Track } from '../../media/src/semantic.ts';
import { isRestrainedIntent } from './creative-qa.ts';

export interface FootageFinding { code: 'graphics-over-presenter' | 'captions-over-presenter' | 'crop-cuts-presenter' | 'repetitive-zoom' | 'missing-moment' | 'graphics-over-subject' | 'crop-cuts-subject' | 'overlay-over-subject' | 'unused-frame-space' | 'presenter-check-skipped' | 'overexposed-source' | 'flat-static-source'; severity: 'advisory'; msg: string; detail?: Record<string, unknown>; fix?: string; at?: [number, number]; fixOps?: Record<string, unknown>[] }

const overlapFrac = (a: Box, b: Box) => {
  const w = Math.max(0, Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2));
  const h = Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2));
  return (w * h) / Math.max(1e-9, b.w * b.h);
};

/** Conservative for symbolic/group animation; numeric layer fades use the renderer's key sampler. */
export function layerVisibleAt(l: { start?: number; end?: number; opacity?: number; keys?: { t: number | string }[] }, local: number): boolean {
  const start = l.start ?? 0;
  if (local < start || local >= (l.end ?? Infinity)) return false;
  if (l.keys?.some((k) => typeof k.t !== 'number')) return true;
  return (l.opacity ?? 1) * sampleKeys((l.keys ?? []) as Key[], 'o', local - start) > .05;
}

/** Map a box in source-frame fractions to output-frame fractions for a cover-fit clip with crop centre (cx, cy). */
export function sourceToOutput(box: Box, src: { w: number; h: number }, out: { w: number; h: number }, cx = 0.5, cy = 0.5): Box {
  const k = Math.max(out.w / src.w, out.h / src.h);
  const sw = src.w * k, sh = src.h * k;
  const ox = (sw - out.w) * cx, oy = (sh - out.h) * cy;
  return { x: (box.x * sw - ox) / out.w, y: (box.y * sh - oy) / out.h, w: (box.w * sw) / out.w, h: (box.h * sh) / out.h };
}

/** Crop centre of a clip at a source time: follow keys (linear, clamped) when present, else cx/cy. */
export function cropCentre(c: Timeline['clips'][number], t: number): [number, number] {
  const f = c.follow;
  if (!f?.length) return [c.cx, c.cy];
  if (t <= f[0]!.t) return [f[0]!.cx, f[0]!.cy];
  for (let i = 1; i < f.length; i++) if (t < f[i]!.t) { const a = f[i - 1]!, b = f[i]!, u = (t - a.t) / (b.t - a.t); return [a.cx + (b.cx - a.cx) * u, a.cy + (b.cy - a.cy) * u]; }
  return [f.at(-1)!.cx, f.at(-1)!.cy];
}

export function footageFindings(tl: Timeline, analyses: Map<string, FootageAnalysis>, o: { constraints?: { minimal?: boolean; graphics?: boolean; zooms?: boolean; design?: { profile?: string; plate?: string } }; genre?: string; goal?: string | { tone?: string } } = {}): FootageFinding[] {
  const out: FootageFinding[] = [];
  if (!analyses.size) return out;
  const restrained = isRestrainedIntent(o);
  const [W, H] = RATIOS[tl.settings.ratio];
  const placed = layout(tl);
  const portrait = H > W;
  const capBand: Box | undefined = tl.captions.style === 'none' ? undefined
    : tl.captions.pos === 'upper' ? { x: 0.5, y: portrait ? 0.27 : 0.18, w: 1, h: 0.12 }
    : tl.captions.pos === 'middle' ? { x: 0.5, y: 0.5, w: 1, h: 0.12 }
    : { x: 0.5, y: portrait ? 0.715 : 0.84, w: 1, h: portrait ? 0.17 : 0.14 };
  for (const p of placed) {
    const a = analyses.get(p.clip.src);
    const pres = a?.inferred.presenter;
    if (!a || !pres || pres.confidence < 0.5) continue;
    const box = sourceToOutput(pres, { w: a.asset.w, h: a.asset.h }, { w: W, h: H }, p.clip.cx, p.clip.cy);
    const visible = Math.max(0, Math.min(1, box.x + box.w / 2) - Math.max(0, box.x - box.w / 2)) * Math.max(0, Math.min(1, box.y + box.h / 2) - Math.max(0, box.y - box.h / 2)) / Math.max(1e-9, box.w * box.h);
    if (visible < 0.85) out.push({ code: 'crop-cuts-presenter', severity: 'advisory', msg: `clip ${p.clip.id}: the ${tl.settings.ratio} crop keeps ${(visible * 100).toFixed(0)}% of the presenter region; adjust reframe cx/cy`, detail: { clip: p.clip.id, presenter: box } });
    if (capBand && overlapFrac(capBand, box) > 0.2) out.push({ code: 'captions-over-presenter', severity: 'advisory', msg: `clip ${p.clip.id}: ${tl.captions.pos ?? 'lower'} captions cover ${(overlapFrac(capBand, box) * 100).toFixed(0)}% of the presenter region`, detail: { clip: p.clip.id } });
    const t0 = p.start, t1 = p.start + p.dur;
    for (const sc of tl.scenes ?? []) {
      const at = typeof sc.spec.at === 'number' ? sc.spec.at : NaN;
      if (!(at < t1 && at + sc.spec.duration > t0)) continue;
      if ((sc.spec as { behind?: boolean }).behind) continue;
      const hasFullCutaway = sc.spec.layers.some((l) => l.bleed && l.kind === 'rect' && l.w >= 0.95 && l.h >= 0.95);
      const hasSyncedReshow = sc.spec.layers.some((l) => l.kind === 'video' && (l as { asset?: string }).asset === p.clip.src);
      const hasShowcaseMedia = sc.spec.layers.some((l) => (l.kind === 'image' || l.kind === 'video') && l.w >= 0.65);
      const isDiagramCutaway = hasFullCutaway && (hasSyncedReshow || hasShowcaseMedia || sc.spec.layers.some((l) => l.kind === 'path' || l.kind === 'chart'));
      if (isDiagramCutaway) continue;
      for (const l of sc.spec.layers) {
        if (l.kind === 'video' || l.kind === 'image' && (l.w > 0.9 && l.h > 0.9)) continue;
        let visibleInClip = false;
        for (let t = Math.max(t0, at); t < Math.min(t1, at + sc.spec.duration); t += 1 / tl.settings.fps) {
          if (layerVisibleAt(l, t - at)) { visibleInClip = true; break; }
        }
        if (!visibleInClip) continue;
        // Overlap relative to the smaller box: a small graphic sitting on the presenter matters as much
        // as a large one covering part of them.
        const lb = { x: l.x, y: l.y, w: l.w, h: l.h };
        const f = Math.max(overlapFrac(lb, box), overlapFrac(box, lb));
        if (f > 0.25) out.push({ code: 'graphics-over-presenter', severity: 'advisory', msg: `scene ${sc.id}/${l.id} overlaps the presenter region in clip ${p.clip.id} (${(f * 100).toFixed(0)}% of the smaller box); pass the presenter box as avoid or compile with footage`, detail: { scene: sc.id, layer: l.id, clip: p.clip.id } });
      }
    }
  }
  // Phase 5: tracked subjects, checked every 0.5 s of output time.
  for (const p of placed) {
    const a = analyses.get(p.clip.src);
    if (!a?.observed.tracks?.length) continue;
    const speed = p.clip.speed ?? 1;
    const srcAt = (t: number) => p.clip.in + (t - p.start) * speed;
    const relevant = a.observed.tracks.filter((t) => t.n >= 3 && (t.label === 'person' || a.inferred.subjects?.moving.includes(t.id)));
    const primary = a.observed.tracks.find((t) => t.id === a.inferred.subjects?.primary);
    const outBox = (tr: Track, t: number): Box | undefined => {
      const b = boxAt(tr, srcAt(t)); if (!b) return undefined;
      const [cx, cy] = cropCentre(p.clip, srcAt(t));
      return sourceToOutput({ x: b[0] + b[2] / 2, y: b[1] + b[3] / 2, w: b[2], h: b[3] }, { w: a.asset.w, h: a.asset.h }, { w: W, h: H }, cx, cy);
    };
    const times: number[] = [];
    for (let t = p.start; t < p.start + p.dur; t += 0.5) times.push(t);
    if (primary) {
      let worst = 1, at = 0;
      for (const t of times) {
        const b = outBox(primary, t); if (!b) continue;
        // Relative to what the output frame can hold: a close-up wider than the frame is not "cut".
        const vis = (Math.max(0, Math.min(1, b.x + b.w / 2) - Math.max(0, b.x - b.w / 2)) / Math.min(1, b.w)) * (Math.max(0, Math.min(1, b.y + b.h / 2) - Math.max(0, b.y - b.h / 2)) / Math.min(1, b.h));
        if (vis < worst) { worst = vis; at = t; }
      }
      const rf = a.inferred.reframe?.find((r) => r.aspect === tl.settings.ratio && r.keys.length);
      const keys = rf?.keys.filter((k) => k.t >= p.clip.in - 0.5 && k.t <= p.clip.out + 0.5) ?? [];
      const med = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)]!;
      const fix = keys.length ? `reframe ${p.clip.id} cx=${centreToOffset(med(keys.map((k) => k.cx)), rf!.crop?.w ?? 1)} cy=${centreToOffset(med(keys.map((k) => k.cy)), rf!.crop?.h ?? 1)}` : undefined;
      if (worst < 0.7) out.push({ code: 'crop-cuts-subject', severity: 'advisory', msg: `clip ${p.clip.id}: the ${tl.settings.ratio} crop keeps ${(worst * 100).toFixed(0)}% of ${primary.id} at ${at.toFixed(1)}s${fix ? `; the subject's median crop centre is ${fix.split(' ').slice(2).join(' ')}` : ''}`, detail: { clip: p.clip.id, track: primary.id, t: +at.toFixed(2), visible: +worst.toFixed(2) }, ...(fix && { fix }) });
      for (const b of tl.broll) {
        const bt = resolveRef(placed, b.ref); if (bt === undefined) continue;
        const hits = times.filter((t) => t >= bt && t < bt + b.d && outBox(primary, t)).length;
        const span = times.filter((t) => t >= bt && t < bt + b.d).length;
        if (span >= 2 && hits / span >= 0.6) out.push({ code: 'overlay-over-subject', severity: 'advisory', msg: `b-roll ${b.id} hides ${primary.id} (the clip's primary subject) for ${(hits * 0.5).toFixed(1)} s; intended for a cutaway?`, detail: { overlay: b.id, track: primary.id } });
      }
    }
    for (const sc of tl.scenes ?? []) {
      const at = typeof sc.spec.at === 'number' ? sc.spec.at : NaN;
      for (const l of sc.spec.layers) {
        if (l.kind === 'video' || (l.kind === 'image' && l.w > 0.9 && l.h > 0.9) || (l as { overlap?: boolean }).overlap) continue;
        const lb = { x: l.x, y: l.y, w: l.w, h: l.h };
        for (const tr of relevant) {
          const hit = times.filter((t) => t >= at && t < at + sc.spec.duration && layerVisibleAt(l, t - at)).map((t) => ({ t, b: outBox(tr, t) })).filter((x) => x.b && Math.max(overlapFrac(lb, x.b), overlapFrac(x.b, lb)) > 0.25);
          if (hit.length) out.push({ code: 'graphics-over-subject', severity: 'advisory', msg: `scene ${sc.id}/${l.id} overlaps ${tr.id}${a.inferred.subjects?.moving.includes(tr.id) ? ' (moving)' : ''} at ${hit.map((x) => x.t.toFixed(1)).slice(0, 4).join(', ')}s in clip ${p.clip.id}`, detail: { scene: sc.id, layer: l.id, track: tr.id, times: hit.map((x) => +x.t.toFixed(2)) } });
        }
      }
    }
  }
  // Repetitive zooms: scale moves (kf keys that change s, punch/zoom presets) per minute.
  const dur = placed.reduce((m, p) => Math.max(m, p.start + p.dur), 0);
  const zoomMoves = tl.clips.reduce((n, c) => n + (c.fx ?? []).filter((e: Effect) => e.type === 'kf' && e.keys.some((k, i) => i > 0 && k.s !== undefined && Math.abs(k.s - (e.keys[i - 1]!.s ?? 1)) > 0.04)).length + (c.zoom?.length ?? 0), 0);
  const perMin = dur > 0 ? (zoomMoves / dur) * 60 : 0;
  if (dur >= 15 && perMin > 8) out.push({ code: 'repetitive-zoom', severity: 'advisory', msg: `${zoomMoves} zoom moves in ${dur.toFixed(0)} s (${perMin.toFixed(1)}/min); restrained edits rarely exceed 8/min`, detail: { zoomMoves, perMin } });
  // Missing moments: confident moments of sources used in the edit that no clip includes.
  for (const [src, a] of analyses) {
    const clips = tl.clips.filter((c) => c.src === src);
    if (!clips.length) continue;
    for (const m of a.inferred.moments) {
      if (m.confidence < 0.7) continue;
      if (!clips.some((c) => m.t >= c.in && m.t <= c.out)) out.push({ code: 'missing-moment', severity: 'advisory', msg: `${src} moment ${m.id} at ${m.t}s (${m.evidence.join('; ')}) is not in the edit`, detail: { src, moment: m.id, t: m.t, confidence: m.confidence } });
    }
  }
  // Empty negative space / excessive headroom (e.g. >35% empty wall above speaker) & quality/obstruction visibility checks.
  const seenSkippedSrc = new Set<string>();
  for (const p of placed) {
    const a = analyses.get(p.clip.src);
    if (!a) continue;
    const pres = a.inferred.presenter;
    const hasOverlays = (tl.scenes?.length ?? 0) > 0 || tl.broll.length > 0 || tl.captions.style !== 'none';
    if ((!pres || pres.confidence < 0.4) && hasOverlays && !(a.observed.tracks ?? []).some((t) => t.label === 'person') && !seenSkippedSrc.has(p.clip.src)) {
      seenSkippedSrc.add(p.clip.src);
      out.push({ code: 'presenter-check-skipped', severity: 'advisory', msg: `source ${p.clip.src} (${p.clip.id}): presenter obstruction checks skipped (no face/presenter box measured)`, detail: { clip: p.clip.id, src: p.clip.src, reason: a.capabilities.faces?.status ?? 'low confidence' }, at: [+p.start.toFixed(2), +(p.start + p.dur).toFixed(2)] });
    }
    if (pres && pres.confidence >= 0.4 && !restrained && o.genre !== 'cinematic' && o.genre !== 'documentary') {
      const outP = sourceToOutput(pres, { w: a.asset.w, h: a.asset.h }, { w: W, h: H }, p.clip.cx, p.clip.cy);
      const top = outP.y - outP.h / 2;
      const topQuiet = (a.inferred.quietRegions ?? []).filter((q) => q.y < 0.35 && q.activity < 0.15).reduce((s, q) => s + q.w * q.h, 0);
      const hasTopScene = (tl.scenes ?? []).some((sc) => { const at = typeof sc.spec.at === 'number' ? sc.spec.at : NaN; return at < p.start + p.dur && at + sc.spec.duration > p.start && sc.spec.layers.some((l) => l.y < 0.35); });
      if ((top > 0.38 || (top > 0.28 && topQuiet > 0.24)) && !hasTopScene && p.dur >= 4) {
        const nextCy = Math.max(0.05, Math.min(0.95, p.clip.cy + 0.12));
        out.push({
          code: 'unused-frame-space', severity: 'advisory',
          msg: `clip ${p.clip.id}: ${Math.round(Math.max(top, topQuiet) * 100)}% of upper frame is clean negative space with no graphic (valid if deliberate negative space; confirm visually or use headroom/reframe)`,
          detail: { clip: p.clip.id, headroom: +top.toFixed(2), topQuiet: +topQuiet.toFixed(2), reviewRequired: true },
          at: [+p.start.toFixed(2), +(p.start + p.dur).toFixed(2)],
          ...(o.constraints?.zooms !== false && { fixOps: [{ op: 'frame', clip: p.clip.id, base: 1.18, focus: { x: outP.x, y: nextCy } }] }),
        });
      }
    }
    // Exposed / flat static clip flags from observed quality.
    const over = (a.observed.quality ?? []).find((q) => { const sh = a.observed.shots.find((s) => s.id === q.shot); return sh && sh.t0 < p.clip.out && sh.t1 > p.clip.in && q.flags.includes('overexposed'); });
    if (over && !p.clip.color) {
      out.push({ code: 'overexposed-source', severity: 'advisory', msg: `clip ${p.clip.id}: source shot ${over.shot} has clipped highlights (overexposed); roll off highlights`, detail: { clip: p.clip.id, shot: over.shot }, at: [+p.start.toFixed(2), +(p.start + p.dur).toFixed(2)], fixOps: [{ op: 'color', clip: p.clip.id, exposure: -0.35, highlights: -0.45 }] });
    }
    if (p.dur >= 5 && p.clip.base <= 1.02 && !p.clip.zoom?.length && !restrained) {
      const mWin = a.observed.motion.slice(Math.floor(p.clip.in * 2), Math.ceil(p.clip.out * 2));
      const meanM = mWin.length ? mWin.reduce((s, v) => s + v, 0) / mWin.length : 1;
      if (meanM < 0.6 && (tl.scenes?.length ?? 0) === 0 && tl.broll.length === 0) {
        out.push({ code: 'flat-static-source', severity: 'advisory', msg: `clip ${p.clip.id}: low visual movement (motion ${meanM.toFixed(1)}) for ${p.dur.toFixed(1)}s without overlays or framing change`, detail: { clip: p.clip.id, motion: +meanM.toFixed(2), reviewRequired: true }, at: [+p.start.toFixed(2), +(p.start + p.dur).toFixed(2)] });
      }
    }
  }
  return out;
}

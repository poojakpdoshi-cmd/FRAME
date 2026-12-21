/**
 * Self-check findings about movement in the picture, from what agents recorded with the `motion` op and FRAME checked:
 * a join that cuts a movement off, a graphic on top of the action, a subject the crop loses, an effect that misses its
 * movement by a few frames, and how much of what was reported FRAME could not confirm. Only movements FRAME confirmed or
 * snapped count, apart from the last (an advisory listed after the others).
 */
import { AIMED_KINDS, cropOffsetAt, eventTime, layout, motionOnTimeline, pointInOutput, resolveRef, storedMotion, type MotionEvent, type Placed, type Timeline } from '../../core/src/index.ts';
import { layerVisibleAt } from './footage-qa.ts';
import type { CheckFinding } from './self-check.ts';

const r2 = (x: number) => Math.round(x * 100) / 100;
const measured = (e: MotionEvent) => e.check?.verdict === 'confirmed' || e.check?.verdict === 'snapped';
const label = (e: { kind: string; what?: string }) => `${e.what ? `${e.what} ` : ''}${e.kind}`;
/** Movements an effect should land on to the frame. */
const SHARP = new Set(['impact', 'peak', 'point', 'gesture']);

/** Movements with a duration: events with an end, and a start-move followed by a stop-move of the same subject. */
function spans(events: MotionEvent[]): { src: string; a: number; b: number; name: string }[] {
  const out: { src: string; a: number; b: number; name: string }[] = [];
  for (const e of events) if (e.t1 !== undefined && e.t1 > eventTime(e) + 0.2) out.push({ src: e.src, a: eventTime(e), b: e.t1, name: label(e) });
  for (const s of events.filter((e) => e.kind === 'start-move')) {
    const stop = events.filter((e) => e.kind === 'stop-move' && e.src === s.src && (e.what ?? '') === (s.what ?? '') && eventTime(e) > eventTime(s) + 0.2 && eventTime(e) - eventTime(s) <= 8)
      .sort((x, y) => eventTime(x) - eventTime(y))[0];
    if (stop) out.push({ src: s.src, a: eventTime(s), b: eventTime(stop), name: `${s.what ? `${s.what} ` : ''}movement` });
  }
  return out;
}

export function motionFindings(tl: Timeline, size: (src: string) => { w: number; h: number } | undefined): CheckFinding[] {
  const m = storedMotion(tl);
  if (!m || (!m.events.length && !m.tracks.length)) return [];
  const placed = layout(tl);
  const out: CheckFinding[] = [];
  const W = tl.settings.w, H = tl.settings.h;
  const used = new Set(tl.clips.map((c) => c.src));
  const good = m.events.filter((e) => used.has(e.src) && measured(e));
  const onTl = motionOnTimeline(tl, placed).filter((x) => measured(x.ev));
  const clipAt = (t: number): Placed | undefined => placed.filter((q) => t >= q.start - 1e-6 && t < q.start + q.dur).at(-1);

  // A join that cuts a movement off before it finishes (unless the next shot carries on with it).
  for (let i = 0; i + 1 < placed.length; i++) {
    const q = placed[i]!, next = placed[i + 1]!;
    const end = q.clip.out;
    for (const s of spans(good)) {
      if (s.src !== q.clip.src || !(end > s.a + 0.15 && end < s.b - 0.15)) continue;
      // The next shot of the same take carries the movement on (a jump within it is still the movement).
      if (next.clip.src === s.src && next.clip.in > s.a && next.clip.in < s.b - 0.15) continue;
      const at = r2(next.start);
      out.push({ code: 'cut-mid-action', severity: 'advisory', at: [at, at],
        msg: `the join at ${at}s cuts the ${s.name} off ${r2(s.b - end)} s before it finishes (${s.src} ${r2(s.a)}-${r2(s.b)} s): end the shot after it, or put the join on the action (cut … onAction=true)` });
      break;
    }
  }

  // A graphic on top of the action, and action the crop leaves out.
  for (const x of onTl) {
    const e = x.ev;
    if (!e.at) continue;
    const q = clipAt(x.tlT);
    const sz = q && size(q.clip.src);
    if (!q || !sz || q.clip.src !== e.src) continue;
    const pt = pointInOutput(e.at, sz, { w: W, h: H }, cropOffsetAt(q.clip, eventTime(e)));
    if (pt.x < 0 || pt.x > 1 || pt.y < 0 || pt.y > 1) {
      out.push({ code: 'subject-leaves-crop', severity: 'defect', at: [x.tlT, x.tlT], msg: `the ${label(e)} at ${x.tlT}s happens outside the ${tl.settings.ratio} crop of clip ${q.clip.id}: move the crop to it (reframe ${q.clip.id} cx=…) or follow a track of it` });
      continue;
    }
    if ((AIMED_KINDS as readonly string[]).includes(e.kind)) continue; // where a point or look is aimed is where a graphic may go
    for (const sc of tl.scenes ?? []) {
      const at = typeof sc.spec.at === 'number' ? sc.spec.at : NaN;
      if (!(x.tlT >= at && x.tlT < at + sc.spec.duration) || (sc.spec as { behind?: boolean }).behind) continue;
      const hit = sc.spec.layers.find((l) => !l.bleed && l.kind !== 'video' && layerVisibleAt(l, x.tlT - at)
        && Math.abs(pt.x - l.x) <= l.w / 2 + 0.02 && Math.abs(pt.y - l.y) <= l.h / 2 + 0.02);
      if (hit) {
        out.push({ code: 'graphic-covers-motion', severity: 'defect', at: [x.tlT, x.tlT], msg: `scene ${sc.id}/${hit.id} covers the ${label(e)} at ${x.tlT}s: move the graphic off it (place:"motion-target" puts it beside the action) or start it after` });
        break;
      }
    }
  }

  // A recorded track the crop loses: follow it instead.
  for (const tr of m.tracks) {
    if (tr.check?.verdict === 'contradicted' || !used.has(tr.src)) continue;
    for (const q of placed) {
      const sz = size(q.clip.src);
      if (q.clip.src !== tr.src || !sz) continue;
      const lost = tr.keys.filter((k) => k.t >= q.clip.in && k.t <= q.clip.out).find((k) => {
        const pt = pointInOutput(k, sz, { w: W, h: H }, cropOffsetAt(q.clip, k.t));
        return pt.x < 0.04 || pt.x > 0.96 || pt.y < 0.04 || pt.y > 0.96;
      });
      if (!lost) continue;
      const at = r2(q.start + (lost.t - q.clip.in) / q.clip.speed);
      out.push({ code: 'subject-leaves-crop', severity: 'defect', at: [at, at], msg: `the ${tr.what} leaves the ${tl.settings.ratio} crop of clip ${q.clip.id} at ${at}s: follow it (reframe ${q.clip.id} follow=motion:${tr.what})`,
        fixOps: [{ op: 'reframe', clip: q.clip.id, follow: `motion:${tr.what}` }] });
    }
  }

  // An effect a few frames off the movement it plays with.
  const sharp = onTl.filter((x) => SHARP.has(x.ev.kind));
  const nearest = (t: number) => sharp.map((x) => ({ x, d: x.tlT - t })).sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0];
  const offBy = (t: number) => { const n = nearest(t); return n && Math.abs(n.d) > 0.08 && Math.abs(n.d) <= 0.35 ? n : undefined; };
  for (const s of tl.sfx) {
    const t = resolveRef(placed, s.ref);
    const n = t === undefined ? undefined : offBy(t);
    if (n) out.push({ code: 'effect-off-motion', severity: 'advisory', at: [r2(t!), n.x.tlT], msg: `the ${s.kind} sound at ${r2(t!)}s is ${r2(Math.abs(n.d))} s ${n.d > 0 ? 'before' : 'after'} the ${label(n.x.ev)} at ${n.x.tlT}s: put it on the movement (at:"motion:${n.x.ev.kind}")`,
      fixOps: [{ op: 'set', id: s.id, at: n.x.tlT }] });
  }
  for (const q of placed) {
    for (const fx of q.clip.fx ?? []) {
      const keys = (fx as { type?: string; keys?: { t: number; s?: number }[] }).keys;
      if ((fx as { type?: string }).type !== 'kf' || !keys?.length) continue;
      const k = keys.findIndex((x, i) => x.s === 1 && (keys[i + 1]?.s ?? 1) > 1);
      if (k < 0) continue;
      const t = q.start + keys[k]!.t;
      const n = offBy(t);
      if (n) out.push({ code: 'effect-off-motion', severity: 'advisory', at: [r2(t), n.x.tlT], msg: `the punch-in at ${r2(t)}s is ${r2(Math.abs(n.d))} s ${n.d > 0 ? 'before' : 'after'} the ${label(n.x.ev)} at ${n.x.tlT}s: put it on the movement (at:"motion:${n.x.ev.kind}")` });
    }
  }

  // What FRAME could not confirm.
  const inCut = m.events.filter((e) => used.has(e.src));
  const only = inCut.filter((e) => e.check?.verdict === 'agent-only').length;
  const contra = inCut.filter((e) => e.check?.verdict === 'contradicted').length;
  const unchecked = inCut.filter((e) => !e.check).length;
  if (only || contra || unchecked) {
    out.push({ code: 'agent-motion-unchecked', severity: 'advisory', msg: [only && `${only} reported movement(s) FRAME could not confirm (used as reported)`, contra && `${contra} contradicted by the picture and sound (never used)`, unchecked && `${unchecked} unchecked`].filter(Boolean).join(', ') + ': video_inspect {what:"motion"}' });
  }
  return out;
}

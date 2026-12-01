/**
 * FRAME Phase 19 — Gesture-Driven Creative Choreography Intelligence (#174).
 *
 * Pure TypeScript temporal gesture stabilization, stroke/apex detection, occlusion &
 * flicker filtering, pointing target projection, and speech-choreography synchronization.
 */
export type GestureKind = 'pointing' | 'open-palm-emphasis' | 'horizontal-sweep' | 'vertical-sweep' | 'count';

export interface HandObs {
  t: number;
  label: string;
  score: number;
  hand: string;
  box: { x: number; y: number; w: number; h: number };
  wrist?: [number, number];
  tip?: [number, number];
  dir?: [number, number];
  spread?: number;
}

export interface GestureCue {
  id: string;
  kind: GestureKind;
  t0: number;
  t1: number;
  apexT: number;
  confidence: number;
  hand: string;
  anchor: { x: number; y: number };
  tip?: { x: number; y: number };
  sweep: { dx: number; dy: number; direction: 'left' | 'right' | 'up' | 'down' | 'center' };
  safeTarget: { x: number; y: number };
  fromDirection: 'below' | 'above' | 'left' | 'right' | 'scale';
  speechWord?: string;
  reason: string;
}

export interface GestureExtractionResult {
  status: 'ok' | 'abstained';
  gestures: GestureCue[];
  abstainedReasons: string[];
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

function boxOverlapRatio(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number {
  const ax0 = a.x - a.w / 2, ax1 = a.x + a.w / 2, ay0 = a.y - a.h / 2, ay1 = a.y + a.h / 2;
  const bx0 = b.x - b.w / 2, bx1 = b.x + b.w / 2, by0 = b.y - b.h / 2, by1 = b.y + b.h / 2;
  const iw = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
  const ih = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
  const inter = iw * ih;
  return inter / Math.max(1e-6, a.w * a.h);
}

/**
 * Stabilize frame-level hand/landmark observations into temporally clean gesture strokes,
 * filtering single-frame flickers, face-occlusion touches, and sub-threshold noise.
 */
export function extractGestureCues(
  obs: HandObs[],
  opts: {
    presenterBox?: { x: number; y: number; w: number; h: number };
    headBox?: { x: number; y: number; w: number; h: number };
    words?: { w: string; s: number; e: number }[];
    minConfidence?: number;
  } = {},
): GestureExtractionResult {
  const minConf = opts.minConfidence ?? 0.56;
  const abstainedReasons: string[] = [];
  if (!obs.length) return { status: 'abstained', gestures: [], abstainedReasons: ['no hand observations'] };

  const sorted = [...obs].filter((o) => o.score >= 0.4).sort((a, b) => a.t - b.t);
  // Link spatially coherent hand detections into contiguous stroke tracks
  const tracks: HandObs[][] = [];
  for (const o of sorted) {
    let bestTr: HandObs[] | undefined;
    let bestDist = 0.28;
    for (const tr of tracks) {
      const last = tr.at(-1)!;
      if (o.t - last.t > 0.45) continue;
      if (last.hand !== '?' && o.hand !== '?' && last.hand !== o.hand) continue;
      const d = Math.hypot(o.box.x - last.box.x, o.box.y - last.box.y);
      if (d <= bestDist) { bestDist = d; bestTr = tr; }
    }
    if (bestTr) bestTr.push(o);
    else tracks.push([o]);
  }

  const head = opts.headBox ?? opts.presenterBox;
  const gestures: GestureCue[] = [];
  for (const tr of tracks) {
    const t0 = tr[0]!.t, t1 = tr.at(-1)!.t;
    const dur = t1 - t0;
    if (tr.length < 2 || dur < 0.14) {
      abstainedReasons.push(`filtered single-frame/brief flicker (${tr.length} frames, ${r3(dur)}s at ${r3(t0)}s)`);
      continue;
    }

    const first = tr[0]!, last = tr.at(-1)!;
    const dx = last.box.x - first.box.x;
    const dy = last.box.y - first.box.y;
    const sweepMag = Math.hypot(dx, dy);

    // Filter face-touch / hair-adjust false positives inside head region with no outward motion or extension
    const meanScore = tr.reduce((s, o) => s + o.score, 0) / tr.length;
    const meanSpread = tr.some((o) => o.spread !== undefined) ? tr.reduce((s, o) => s + (o.spread ?? 0), 0) / tr.length : 0.18;
    if (head) {
      const faceHits = tr.filter((o) => boxOverlapRatio(o.box, head) > 0.45).length;
      if (faceHits / tr.length >= 0.6 && sweepMag < 0.085 && first.label !== 'Pointing_Up') {
        abstainedReasons.push(`filtered likely face touch / occlusion fidget at ${r3(t0)}s`);
        continue;
      }
    }

    // Determine peak stroke apex by combined step velocity + confidence
    let apexIdx = Math.floor(tr.length / 2);
    let apexScore = -1;
    for (let i = 0; i < tr.length; i++) {
      const prev = tr[Math.max(0, i - 1)]!;
      const cur = tr[i]!;
      const dt = Math.max(0.05, cur.t - prev.t);
      const vel = i > 0 ? Math.hypot(cur.box.x - prev.box.x, cur.box.y - prev.box.y) / dt : 0;
      const sc = cur.score + clamp(vel * 0.4, 0, 0.5);
      if (sc > apexScore) { apexScore = sc; apexIdx = i; }
    }
    const apex = tr[apexIdx]!;

    // Classify gesture type from kinematic trajectory + landmark posture + MediaPipe label
    const labels = new Map<string, number>();
    for (const o of tr) if (o.label && o.label !== 'None') labels.set(o.label, (labels.get(o.label) ?? 0) + 1);
    const domLabel = [...labels.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'None';
    const hasPointVector = tr.some((o) => o.dir && Math.hypot(o.dir[0], o.dir[1]) > 0.35);

    let kind: GestureKind | undefined;
    if (Math.abs(dx) >= 0.095 && Math.abs(dx) >= Math.abs(dy) * 1.2) {
      kind = 'horizontal-sweep';
    } else if (Math.abs(dy) >= 0.085 && Math.abs(dy) > Math.abs(dx) * 1.15) {
      kind = 'vertical-sweep';
    } else if (domLabel === 'Pointing_Up' || (hasPointVector && meanSpread < 0.16)) {
      kind = 'pointing';
    } else if (domLabel === 'Open_Palm' || meanSpread >= 0.22) {
      kind = 'open-palm-emphasis';
    } else if (domLabel === 'Victory' || domLabel === 'Thumb_Up' || domLabel === 'ILoveYou') {
      kind = 'count';
    }
    if (!kind) {
      abstainedReasons.push(`ignored incidental/untyped hand posture (${domLabel}) at ${r3(t0)}s`);
      continue;
    }

    const stabScore = clamp(dur / 0.5, 0.2, 1);
    const kinScore = kind.includes('sweep') ? clamp(sweepMag / 0.18, 0.35, 1) : 0.78;
    const confidence = r3(clamp(0.55 * meanScore + 0.25 * stabScore + 0.2 * kinScore, 0, 0.99));
    if (confidence < minConf) {
      abstainedReasons.push(`gesture ${kind} at ${r3(t0)}s below confidence threshold (${confidence} < ${minConf})`);
      continue;
    }

    const dirX = apex.dir?.[0] ?? (Math.abs(dx) > 0.03 ? dx : 0);
    const dirY = apex.dir?.[1] ?? (Math.abs(dy) > 0.03 ? dy : 0);
    const direction: GestureCue['sweep']['direction'] =
      Math.abs(dirX) >= Math.abs(dirY) && Math.abs(dirX) >= 0.04
        ? dirX > 0 ? 'right' : 'left'
        : Math.abs(dirY) >= 0.04
          ? dirY < 0 ? 'up' : 'down'
          : 'center';

    const fromDirection: GestureCue['fromDirection'] =
      direction === 'right' ? 'left'
      : direction === 'left' ? 'right'
      : direction === 'up' ? 'below'
      : direction === 'down' ? 'above'
      : 'scale';

    const tipPos = apex.tip ? { x: r3(apex.tip[0]), y: r3(apex.tip[1]) } : undefined;
    const basePt = tipPos ?? { x: r3(apex.box.x), y: r3(apex.box.y) };
    // Project safe graphic target cleanly off the fingertip/hand without colliding with presenter face
    let tx = clamp(basePt.x + (direction === 'right' ? 0.16 : direction === 'left' ? -0.16 : basePt.x < 0.5 ? 0.22 : -0.22), 0.16, 0.84);
    let ty = clamp(basePt.y + (direction === 'up' ? -0.14 : direction === 'down' ? 0.14 : -0.06), 0.16, 0.78);
    if (head && Math.hypot(tx - head.x, ty - head.y) < 0.22) {
      tx = head.x <= 0.5 ? 0.74 : 0.26;
      ty = clamp(basePt.y - 0.08, 0.18, 0.7);
    }

    const nearWord = opts.words?.find((w) => apex.t >= w.s - 0.15 && apex.t <= w.e + 0.15);
    gestures.push({
      id: `g${gestures.length + 1}`,
      kind,
      t0: r3(t0),
      t1: r3(t1),
      apexT: r3(apex.t),
      confidence,
      hand: apex.hand,
      anchor: { x: r3(apex.box.x), y: r3(apex.box.y) },
      ...(tipPos && { tip: tipPos }),
      sweep: { dx: r3(dx), dy: r3(dy), direction },
      safeTarget: { x: r3(tx), y: r3(ty) },
      fromDirection,
      ...(nearWord && { speechWord: nearWord.w }),
      reason: `${tr.length}-frame stabilized ${kind} (${apex.hand}, conf ${confidence}${nearWord ? `, at "${nearWord.w}"` : ''})`,
    });
  }

  return { status: gestures.length ? 'ok' : 'abstained', gestures, abstainedReasons };
}

/**
 * Evaluate gesture detector precision, recall, F1, false-positive rate and apex timing accuracy
 * against a held-out annotated sequence of physical gesture cues.
 */
export function evaluateGestureDetection(
  predicted: Pick<GestureCue, 'kind' | 't0' | 't1' | 'apexT'>[],
  groundTruth: { kind: GestureKind; t0: number; t1: number; apexT: number }[],
  opts: { toleranceSec?: number } = {},
): { precision: number; recall: number; f1: number; falsePositiveRate: number; meanApexErrorMs: number } {
  const tol = opts.toleranceSec ?? 0.35;
  const usedPred = new Set<number>();
  let tp = 0;
  let apexErrSum = 0;
  for (const gt of groundTruth) {
    let bestI = -1;
    let bestErr = Infinity;
    for (let i = 0; i < predicted.length; i++) {
      if (usedPred.has(i)) continue;
      const p = predicted[i]!;
      const ov = Math.min(gt.t1, p.t1) - Math.max(gt.t0, p.t0);
      const err = Math.abs(p.apexT - gt.apexT);
      if ((ov > 0 || err <= tol) && p.kind === gt.kind && err < bestErr) {
        bestErr = err;
        bestI = i;
      }
    }
    if (bestI >= 0) {
      usedPred.add(bestI);
      tp++;
      apexErrSum += bestErr * 1000;
    }
  }
  const fp = predicted.length - tp;
  const fn = groundTruth.length - tp;
  const precision = predicted.length ? r3(tp / predicted.length) : groundTruth.length === 0 ? 1 : 0;
  const recall = groundTruth.length ? r3(tp / groundTruth.length) : 1;
  const f1 = precision + recall > 0 ? r3((2 * precision * recall) / (precision + recall)) : 0;
  return {
    precision,
    recall,
    f1,
    falsePositiveRate: predicted.length ? r3(fp / predicted.length) : 0,
    meanApexErrorMs: tp > 0 ? Math.round(apexErrSum / tp) : 0,
  };
}

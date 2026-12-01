/**
 * FRAME Phase 19 — Feature-Aligned Match Cuts (#115).
 *
 * Evaluates visual suitability and computes 4-DOF geometric similarity alignment (s, r, dx, dy)
 * between boundary frames of outgoing Clip A and incoming Clip B:
 *  - Bucketed Shi-Tomasi gradient keypoints + 16-bin oriented patch descriptors
 *  - Cross-checked Lowe ratio feature matching + deterministic 2-point RANSAC similarity fit
 *  - Warped Sobel edge/silhouette IoU + saliency/subject centroid correspondence
 *  - Motion-vector continuity + quantized RGB colour harmony
 *  - Resolution-aware upscale guard + strict confidence abstention (never fakes unsuitable pairs)
 */
import { runBinary } from './exec.ts';

export const MATCH_W = 160;
export const MATCH_H = 90;

export interface FrameSample {
  w: number;
  h: number;
  rgb: Uint8Array;
  gray: Float32Array;
}

export interface Keypoint2D {
  x: number; // normalized [0..1]
  y: number;
  px: number;
  py: number;
  score: number;
  angle: number;
  desc: Float32Array; // 16-d normalized oriented gradient descriptor
}

export interface MatchAlignment {
  /** Outgoing tail transform on clip A (at cut end). */
  out: { s: number; x: number; y: number; r: number };
  /** Incoming head transform on clip B (at cut start, settles to identity 1/0/0/0). */
  in: { s: number; x: number; y: number; r: number };
  /** Raw recovered similarity mapping frame A -> frame B (dx/dy normalized). */
  dx: number;
  dy: number;
  scaleRatio: number;
  rotationDeg: number;
  confidence: number;
  inliers: number;
  edgeIou: number;
  subjectScore: number;
  motionScore: number;
  colorScore: number;
  method: 'ransac-similarity' | 'contour-centroid';
}

export interface MatchCutAnalysis {
  matched: boolean;
  abstained: boolean;
  confidence: number;
  reason: string;
  alignment?: MatchAlignment;
  metrics: {
    keypointsA: number;
    keypointsB: number;
    rawMatches: number;
    inliers: number;
    edgeIou: number;
    subjectScore: number;
    motionScore: number;
    colorScore: number;
    semanticScore?: number;
    upscaleMax: number;
  };
}

export interface MatchCutOptions {
  frameAPrev?: FrameSample;
  frameBNext?: FrameSample;
  subjectA?: { x: number; y: number; w: number; h: number };
  subjectB?: { x: number; y: number; w: number; h: number };
  srcSizeA?: { w: number; h: number };
  srcSizeB?: { w: number; h: number };
  outSize?: { w: number; h: number };
  semanticScore?: number;
  minConfidence?: number;
  maxUpscale?: number;
  maxShift?: number;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Decode a single RGB24 frame via FFmpeg at timestamp `t` seconds. */
export async function decodeBoundaryFrame(
  ffmpeg: string,
  file: string,
  t: number,
  opts: { w?: number; h?: number; signal?: AbortSignal } = {},
): Promise<FrameSample> {
  const w = opts.w ?? MATCH_W;
  const h = opts.h ?? MATCH_H;
  const raw = await runBinary(
    ffmpeg,
    ['-v', 'error', '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', '-'],
    { maxBytes: w * h * 3 + 64, signal: opts.signal },
  );
  if (raw.length < w * h * 3) throw new Error(`failed to decode boundary frame at ${t}s from ${file}`);
  return frameSampleFromRgb(raw.subarray(0, w * h * 3), w, h);
}

/** Construct a `FrameSample` (RGB + Rec.601 luminance) from a packed RGB buffer. */
export function frameSampleFromRgb(rgb: Uint8Array, w: number, h: number): FrameSample {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 3;
    gray[i] = 0.299 * rgb[o]! + 0.587 * rgb[o + 1]! + 0.114 * rgb[o + 2]!;
  }
  return { w, h, rgb, gray };
}

function sobelFields(fr: FrameSample) {
  const { w, h, gray } = fr;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  const ang = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const dx =
        -gray[(y - 1) * w + (x - 1)]! + gray[(y - 1) * w + (x + 1)]! -
        2 * gray[y * w + (x - 1)]! + 2 * gray[y * w + (x + 1)]! -
        gray[(y + 1) * w + (x - 1)]! + gray[(y + 1) * w + (x + 1)]!;
      const dy =
        -gray[(y - 1) * w + (x - 1)]! - 2 * gray[(y - 1) * w + x]! - gray[(y - 1) * w + (x + 1)]! +
        gray[(y + 1) * w + (x - 1)]! + 2 * gray[(y + 1) * w + x]! + gray[(y + 1) * w + (x + 1)]!;
      gx[idx] = dx;
      gy[idx] = dy;
      mag[idx] = Math.hypot(dx, dy);
      ang[idx] = Math.atan2(dy, dx);
    }
  }
  return { gx, gy, mag, ang };
}

/** Extract spatially bucketed corner keypoints & rotation-invariant oriented gradient descriptors. */
export function extractBoundaryFeatures(fr: FrameSample, fields = sobelFields(fr)): {
  keypoints: Keypoint2D[];
  edgeMask: Uint8Array;
  edgeCentroid: { x: number; y: number; weight: number };
} {
  const { w, h } = fr;
  const { gx, gy, mag, ang } = fields;

  // Threshold edge mask & compute weighted structural centroid
  let sumM = 0;
  for (let i = 0; i < mag.length; i++) sumM += mag[i]!;
  const edgeThr = Math.max(24, (sumM / mag.length) * 1.65);
  const edgeMask = new Uint8Array(w * h);
  let wx = 0, wy = 0, wSum = 0;
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const m = mag[y * w + x]!;
      if (m >= edgeThr) {
        edgeMask[y * w + x] = 1;
        wx += (x / w) * m;
        wy += (y / h) * m;
        wSum += m;
      }
    }
  }
  const edgeCentroid = {
    x: wSum > 0 ? wx / wSum : 0.5,
    y: wSum > 0 ? wy / wSum : 0.5,
    weight: wSum,
  };

  // Harris-like cornerness score in each 8x6 spatial bucket so points distribute across structure
  const cols = 8, rows = 6;
  const bestInCell: ({ px: number; py: number; score: number } | undefined)[] = new Array(cols * rows);
  for (let y = 7; y < h - 7; y++) {
    for (let x = 7; x < w - 7; x++) {
      const m = mag[y * w + x]!;
      if (m < edgeThr * 0.7) continue;
      let ixx = 0, iyy = 0, ixy = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const idx = (y + dy) * w + (x + dx);
          const vx = gx[idx]!, vy = gy[idx]!;
          ixx += vx * vx;
          iyy += vy * vy;
          ixy += vx * vy;
        }
      }
      const det = ixx * iyy - ixy * ixy;
      const tr = ixx + iyy;
      const harris = tr > 1e-3 ? det - 0.04 * tr * tr : 0;
      if (harris <= 1e4) continue;
      const cell = Math.min(rows - 1, Math.floor((y * rows) / h)) * cols + Math.min(cols - 1, Math.floor((x * cols) / w));
      const cur = bestInCell[cell];
      if (!cur || harris > cur.score) bestInCell[cell] = { px: x, py: y, score: harris };
    }
  }

  const keypoints: Keypoint2D[] = [];
  for (const pt of bestInCell) {
    if (!pt) continue;
    // Dominant orientation in 5x5 patch
    let sx = 0, sy = 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const idx = (pt.py + dy) * w + (pt.px + dx);
        sx += gx[idx]!;
        sy += gy[idx]!;
      }
    }
    const domAng = Math.atan2(sy, sx);
    const cosA = Math.cos(-domAng), sinA = Math.sin(-domAng);
    // 2x2 quadrants x 4 orientation bins = 16-d descriptor rotated to domAng
    const desc = new Float32Array(16);
    for (let dy = -6; dy <= 6; dy += 2) {
      for (let dx = -6; dx <= 6; dx += 2) {
        const rx = dx * cosA - dy * sinA;
        const ry = dx * sinA + dy * cosA;
        const qx = rx >= 0 ? 1 : 0;
        const qy = ry >= 0 ? 1 : 0;
        const idx = (pt.py + dy) * w + (pt.px + dx);
        let rel = ang[idx]! - domAng;
        while (rel < 0) rel += 2 * Math.PI;
        const ob = Math.min(3, Math.floor((rel / (2 * Math.PI)) * 4));
        const bin = (qy * 2 + qx) * 4 + ob;
        desc[bin] = desc[bin]! + mag[idx]!;
      }
    }
    let norm = 0;
    for (let i = 0; i < 16; i++) norm += desc[i]! * desc[i]!;
    norm = Math.sqrt(Math.max(1e-9, norm));
    for (let i = 0; i < 16; i++) desc[i] = desc[i]! / norm;
    keypoints.push({ x: pt.px / w, y: pt.py / h, px: pt.px, py: pt.py, score: pt.score, angle: domAng, desc });
  }
  return { keypoints, edgeMask, edgeCentroid };
}

function colorHarmony(a: Uint8Array, b: Uint8Array): number {
  // 4x4x4 = 64-bin Bhattacharyya coefficient
  const ha = new Float32Array(64), hb = new Float32Array(64);
  const na = a.length / 3, nb = b.length / 3;
  for (let i = 0; i < a.length; i += 3) {
    const bin = ((a[i]! >> 6) << 4) | ((a[i + 1]! >> 6) << 2) | (a[i + 2]! >> 6);
    ha[bin] = ha[bin]! + 1 / Math.max(1, na);
  }
  for (let i = 0; i < b.length; i += 3) {
    const bin = ((b[i]! >> 6) << 4) | ((b[i + 1]! >> 6) << 2) | (b[i + 2]! >> 6);
    hb[bin] = hb[bin]! + 1 / Math.max(1, nb);
  }
  let bc = 0;
  for (let i = 0; i < 64; i++) bc += Math.sqrt(ha[i]! * hb[i]!);
  return r3(clamp(bc, 0, 1));
}

function estimateMotionVec(f1: FrameSample | undefined, f2: FrameSample | undefined): { vx: number; vy: number } | undefined {
  if (!f1 || !f2) return undefined;
  let bestDx = 0, bestDy = 0, bestSad = Infinity;
  const { w, h, gray: g1 } = f1;
  const { gray: g2 } = f2;
  for (let dy = -6; dy <= 6; dy += 2) {
    for (let dx = -10; dx <= 10; dx += 2) {
      let sad = 0, cnt = 0;
      for (let y = 12; y < h - 12; y += 2) {
        for (let x = 16; x < w - 16; x += 2) {
          sad += Math.abs(g1[y * w + x]! - g2[(y + dy) * w + (x + dx)]!);
          cnt++;
        }
      }
      const m = sad / Math.max(1, cnt);
      if (m < bestSad) { bestSad = m; bestDx = dx; bestDy = dy; }
    }
  }
  return { vx: bestDx / w, vy: bestDy / h };
}

function edgeOverlapIou(
  maskA: Uint8Array,
  maskB: Uint8Array,
  w: number,
  h: number,
  dx: number,
  dy: number,
  scale: number,
  rotRad: number,
): number {
  const cosR = Math.cos(rotRad), sinR = Math.sin(rotRad);
  const cx = 0.5, cy = 0.5;
  let hits = 0, totalA = 0, totalB = 0;
  for (let i = 0; i < maskB.length; i++) if (maskB[i]) totalB++;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      if (!maskA[y * w + x]) continue;
      totalA++;
      const nx = x / w - cx, ny = y / h - cy;
      const tx = cx + scale * (nx * cosR - ny * sinR) + dx;
      const ty = cy + scale * (nx * sinR + ny * cosR) + dy;
      const bx = Math.round(tx * w), by = Math.round(ty * h);
      if (bx < 1 || bx >= w - 1 || by < 1 || by >= h - 1) continue;
      // Dilated 3x3 tolerance around transformed contour
      let hit = false;
      for (let oy = -1; oy <= 1 && !hit; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (maskB[(by + oy) * w + (bx + ox)]) { hit = true; break; }
        }
      }
      if (hit) hits++;
    }
  }
  if (!totalA || !totalB) return 0;
  return r3(clamp((2 * hits) / (totalA + totalB), 0, 1));
}

function fitSimilarity2Pt(p1a: Keypoint2D, p2a: Keypoint2D, p1b: Keypoint2D, p2b: Keypoint2D) {
  const vax = p2a.x - p1a.x, vay = p2a.y - p1a.y;
  const vbx = p2b.x - p1b.x, vby = p2b.y - p1b.y;
  const la = Math.hypot(vax, vay), lb = Math.hypot(vbx, vby);
  if (la < 0.04 || lb < 0.04) return undefined;
  const s = lb / la;
  if (s < 0.65 || s > 1.55) return undefined;
  const angA = Math.atan2(vay, vax), angB = Math.atan2(vby, vbx);
  let r = angB - angA;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r < -Math.PI) r += 2 * Math.PI;
  if (Math.abs(r) > (24 * Math.PI) / 180) return undefined;
  const c = Math.cos(r), sn = Math.sin(r);
  const cx = 0.5, cy = 0.5;
  const transformPt = (p: { x: number; y: number }) => {
    const nx = p.x - cx, ny = p.y - cy;
    return { x: cx + s * (nx * c - ny * sn), y: cy + s * (nx * sn + ny * c) };
  };
  const q1 = transformPt(p1a), q2 = transformPt(p2a);
  const dx = ((p1b.x - q1.x) + (p2b.x - q2.x)) / 2;
  const dy = ((p1b.y - q1.y) + (p2b.y - q2.y)) / 2;
  if (Math.abs(dx) > 0.35 || Math.abs(dy) > 0.35) return undefined;
  return { s, r, dx, dy };
}

/** Analyze visual feature/structural/motion correspondence between boundary frames A & B. */
export function analyzeBoundaryFrames(frameA: FrameSample, frameB: FrameSample, opts: MatchCutOptions = {}): MatchCutAnalysis {
  const minConf = opts.minConfidence ?? 0.52;
  const maxUpscale = opts.maxUpscale ?? 1.24;
  const maxShift = opts.maxShift ?? 0.25;

  const fA = extractBoundaryFeatures(frameA);
  const fB = extractBoundaryFeatures(frameB);

  // Brute-force cross-checked Lowe ratio feature matching
  const dist = (d1: Float32Array, d2: Float32Array) => {
    let s = 0;
    for (let i = 0; i < 16; i++) { const v = d1[i]! - d2[i]!; s += v * v; }
    return s;
  };
  const matches: { a: Keypoint2D; b: Keypoint2D; d: number }[] = [];
  for (const ka of fA.keypoints) {
    let bestD = Infinity, secondD = Infinity, bestB: Keypoint2D | undefined;
    for (const kb of fB.keypoints) {
      const d = dist(ka.desc, kb.desc);
      if (d < bestD) { secondD = bestD; bestD = d; bestB = kb; }
      else if (d < secondD) secondD = d;
    }
    if (bestB && bestD < 0.72 * secondD && bestD < 0.32) {
      // Cross-check best reverse match
      let revBestD = Infinity, revA: Keypoint2D | undefined;
      for (const ka2 of fA.keypoints) {
        const rd = dist(bestB.desc, ka2.desc);
        if (rd < revBestD) { revBestD = rd; revA = ka2; }
      }
      if (revA === ka) matches.push({ a: ka, b: bestB, d: bestD });
    }
  }

  // Deterministic 2-point RANSAC similarity fit
  let bestTf: { s: number; r: number; dx: number; dy: number } | undefined;
  let bestInliers = 0;
  if (matches.length >= 2) {
    let seed = 1337;
    const nextIdx = (n: number) => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed % n; };
    const iters = Math.min(240, matches.length * (matches.length - 1));
    for (let it = 0; it < iters; it++) {
      const i = nextIdx(matches.length);
      let j = nextIdx(matches.length);
      if (j === i) j = (i + 1) % matches.length;
      const cand = fitSimilarity2Pt(matches[i]!.a, matches[j]!.a, matches[i]!.b, matches[j]!.b);
      if (!cand) continue;
      const c = Math.cos(cand.r), sn = Math.sin(cand.r);
      let inl = 0;
      for (const m of matches) {
        const nx = m.a.x - 0.5, ny = m.a.y - 0.5;
        const px = 0.5 + cand.s * (nx * c - ny * sn) + cand.dx;
        const py = 0.5 + cand.s * (nx * sn + ny * c) + cand.dy;
        if (Math.hypot(px - m.b.x, py - m.b.y) <= 0.065) inl++;
      }
      if (inl > bestInliers) { bestInliers = inl; bestTf = cand; }
    }
  }

  // Subject / saliency centroids (explicit subjects override gradient edge centroids)
  const subA = opts.subjectA ? { x: opts.subjectA.x + opts.subjectA.w / 2, y: opts.subjectA.y + opts.subjectA.h / 2 } : fA.edgeCentroid;
  const subB = opts.subjectB ? { x: opts.subjectB.x + opts.subjectB.w / 2, y: opts.subjectB.y + opts.subjectB.h / 2 } : fB.edgeCentroid;

  // Fallback centroid-contour shift if textureless geometric silhouette had < 4 corner inliers
  let method: MatchAlignment['method'] = 'ransac-similarity';
  if (!bestTf || bestInliers < 3) {
    method = 'contour-centroid';
    const dxCent = subB.x - subA.x;
    const dyCent = subB.y - subA.y;
    const ratio = opts.subjectA && opts.subjectB && opts.subjectA.h > 0.05 && opts.subjectB.h > 0.05
      ? clamp(opts.subjectB.h / opts.subjectA.h, 0.78, 1.25)
      : 1;
    bestTf = { s: ratio, r: 0, dx: dxCent, dy: dyCent };
  }

  const edgeIou = edgeOverlapIou(fA.edgeMask, fB.edgeMask, frameA.w, frameA.h, bestTf.dx, bestTf.dy, bestTf.s, bestTf.r);
  // Transformed subject error after applying alignment
  const cosR = Math.cos(bestTf.r), sinR = Math.sin(bestTf.r);
  const subPredX = 0.5 + bestTf.s * ((subA.x - 0.5) * cosR - (subA.y - 0.5) * sinR) + bestTf.dx;
  const subPredY = 0.5 + bestTf.s * ((subA.x - 0.5) * sinR + (subA.y - 0.5) * cosR) + bestTf.dy;
  const subDist = Math.hypot(subPredX - subB.x, subPredY - subB.y);
  const subjectScore = r3(clamp(1 - subDist / 0.25, 0, 1));

  // Colour & motion continuity scores
  const colorScore = colorHarmony(frameA.rgb, frameB.rgb);
  const mvA = estimateMotionVec(opts.frameAPrev, frameA);
  const mvB = estimateMotionVec(frameB, opts.frameBNext);
  let motionScore = 0.65;
  if (mvA && mvB) {
    const la = Math.hypot(mvA.vx, mvA.vy), lb = Math.hypot(mvB.vx, mvB.vy);
    if (la < 0.008 && lb < 0.008) motionScore = 0.85; // both static calm composition
    else if (la >= 0.008 && lb >= 0.008) {
      const cosM = (mvA.vx * mvB.vx + mvA.vy * mvB.vy) / (la * lb);
      motionScore = r3(clamp(0.5 + 0.5 * cosM, 0, 1));
    } else motionScore = 0.45;
  }

  // Resolution-safe bidirectional split at the cut boundary so neither frame clips margins
  const halfDx = clamp(bestTf.dx * 0.5, -0.14, 0.14);
  const halfDy = clamp(bestTf.dy * 0.5, -0.14, 0.14);
  const halfDeg = clamp((bestTf.r * 180) / Math.PI * 0.5, -9, 9);
  const marginNeed = 1 + 2.05 * Math.max(Math.abs(halfDx), Math.abs(halfDy)) + Math.abs(halfDeg) * 0.015;
  const rawSOut = Math.max(marginNeed, Math.sqrt(bestTf.s));
  const rawSIn = Math.max(marginNeed, 1 / Math.max(0.75, Math.sqrt(bestTf.s)));

  // Check source-to-output resolution headroom
  const srcRatioA = opts.srcSizeA && opts.outSize ? Math.min(opts.srcSizeA.w / Math.max(1, opts.outSize.w), opts.srcSizeA.h / Math.max(1, opts.outSize.h)) : 1;
  const srcRatioB = opts.srcSizeB && opts.outSize ? Math.min(opts.srcSizeB.w / Math.max(1, opts.outSize.w), opts.srcSizeB.h / Math.max(1, opts.outSize.h)) : 1;
  const effectiveUpscaleA = rawSOut / Math.max(0.5, srcRatioA);
  const effectiveUpscaleB = rawSIn / Math.max(0.5, srcRatioB);
  const upscaleMax = r3(Math.max(effectiveUpscaleA, effectiveUpscaleB));

  const inlierScore = clamp(bestInliers / 10, 0, 1);
  const sem = opts.semanticScore !== undefined ? clamp(opts.semanticScore, 0, 1) : 0.6;
  const confidence = r3(clamp(
    0.34 * edgeIou + 0.28 * inlierScore + 0.18 * subjectScore + 0.10 * colorScore + 0.05 * motionScore + 0.05 * sem,
    0,
    0.99,
  ));

  const degFull = (bestTf.r * 180) / Math.PI;
  const tooFar = Math.abs(bestTf.dx) > maxShift || Math.abs(bestTf.dy) > maxShift || Math.abs(degFull) > 20 || bestTf.s < 0.72 || bestTf.s > 1.38;
  const lowGeom = method === 'ransac-similarity' ? (bestInliers < 3 && edgeIou < 0.36) : edgeIou < 0.38;
  const upscaleBad = upscaleMax > maxUpscale + 0.04;
  const abstained = tooFar || lowGeom || upscaleBad || confidence < minConf || subjectScore < 0.35;

  const reason = !abstained
    ? `verified feature alignment (${method}, ${bestInliers} inliers, edge IoU ${edgeIou}, subject ${subjectScore}, conf ${confidence})`
    : upscaleBad
      ? `abstained: transform upscale ${upscaleMax}x exceeds resolution cap ${maxUpscale}x`
      : tooFar
        ? `abstained: required transform (dx=${r3(bestTf.dx)}, dy=${r3(bestTf.dy)}, rot=${r2(degFull)}deg, s=${r2(bestTf.s)}) too extreme for safe match cut`
        : lowGeom
          ? `abstained: insufficient structural correspondence (inliers=${bestInliers}, edge IoU=${edgeIou})`
          : `abstained: correspondence confidence ${confidence} < ${minConf} (subject ${subjectScore})`;

  return {
    matched: !abstained,
    abstained,
    confidence,
    reason,
    ...(!abstained && {
      alignment: {
        out: { s: r4(rawSOut), x: r4(halfDx), y: r4(halfDy), r: r3(halfDeg) },
        in: { s: r4(rawSIn), x: r4(-halfDx), y: r4(-halfDy), r: r3(-halfDeg) },
        dx: r4(bestTf.dx),
        dy: r4(bestTf.dy),
        scaleRatio: r3(bestTf.s),
        rotationDeg: r2(degFull),
        confidence,
        inliers: bestInliers,
        edgeIou,
        subjectScore,
        motionScore,
        colorScore,
        method,
      },
    }),
    metrics: {
      keypointsA: fA.keypoints.length,
      keypointsB: fB.keypoints.length,
      rawMatches: matches.length,
      inliers: bestInliers,
      edgeIou,
      subjectScore,
      motionScore,
      colorScore,
      ...(opts.semanticScore !== undefined && { semanticScore: r3(opts.semanticScore) }),
      upscaleMax,
    },
  };
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** Decode outgoing & incoming boundary frames from two media files and evaluate feature-aligned match cut. */
export async function analyzeMatchCut(
  ffmpeg: string,
  fileA: string,
  tOutA: number,
  fileB: string,
  tInB: number,
  opts: Omit<MatchCutOptions, 'frameAPrev' | 'frameBNext'> & { signal?: AbortSignal } = {},
): Promise<MatchCutAnalysis> {
  const [fA, fB, fAPrev, fBNext] = await Promise.all([
    decodeBoundaryFrame(ffmpeg, fileA, Math.max(0, tOutA - 0.04), { signal: opts.signal }),
    decodeBoundaryFrame(ffmpeg, fileB, Math.max(0, tInB + 0.02), { signal: opts.signal }),
    tOutA > 0.2 ? decodeBoundaryFrame(ffmpeg, fileA, Math.max(0, tOutA - 0.18), { signal: opts.signal }).catch(() => undefined) : Promise.resolve(undefined),
    decodeBoundaryFrame(ffmpeg, fileB, Math.max(0, tInB + 0.18), { signal: opts.signal }).catch(() => undefined),
  ]);
  return analyzeBoundaryFrames(fA, fB, { ...opts, frameAPrev: fAPrev, frameBNext: fBNext });
}

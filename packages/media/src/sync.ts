/**
 * FRAME Phase 15 — audio-based synchronization of separately recorded media (multi-camera, external recorders).
 *
 * Coarse: cross-correlate onset-strength envelopes (10 ms hop; gain-independent, z-normalized) over a bounded lag range.
 * Fine: cross-correlate the raw 8 kHz waveforms within ±15 ms of the coarse lag on the most energetic 8 s window.
 * Confidence: the main peak must be strong and clearly above the best competing peak; otherwise the pair ABSTAINS —
 * a wrong sync is worse than none. Nothing is claimed beyond the measured peak statistics.
 */
import { runBinary } from './exec.ts';

export const SYNC_RATE = 8000;
export interface SyncResult {
  /** Seconds to ADD to a time in `b` to get the same moment in `a` (t_a = t_b + offset). */
  offset?: number; confidence: number; peak: number; second: number; method: 'audio-xcorr';
  abstain?: string;
}

export async function pcm(ffmpeg: string, file: string, maxSeconds = 1800, start = 0): Promise<Float32Array> {
  const b = await runBinary(ffmpeg, ['-v', 'error', '-ss', String(start), '-t', String(maxSeconds), '-i', file, '-vn', '-af', `aresample=${SYNC_RATE}:async=1:first_pts=0`, '-ac', '1', '-ar', String(SYNC_RATE), '-f', 'f32le', '-'], { maxBytes: SYNC_RATE * 4 * maxSeconds + 64 });
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length - (b.length % 4))));
}

/** Onset-strength envelope at 10 ms: rise of the short-term level (independent of recording gain), z-normalized. */
export function onsetEnvelope(x: Float32Array, rate = SYNC_RATE): Float32Array {
  const hop = Math.round(rate / 100), n = Math.floor(x.length / hop);
  const lv = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i * hop; j < (i + 1) * hop; j++) s += Math.abs(x[j]!); lv[i] = Math.log1p((s / hop) * 1000); }
  const on = new Float32Array(n);
  for (let i = 1; i < n; i++) on[i] = Math.max(0, lv[i]! - lv[i - 1]!);
  let m = 0; for (const v of on) m += v; m /= Math.max(1, n);
  let sd = 0; for (const v of on) sd += (v - m) ** 2; sd = Math.sqrt(sd / Math.max(1, n)) || 1;
  for (let i = 0; i < n; i++) on[i] = (on[i]! - m) / sd;
  return on;
}

function xcorr(a: Float32Array, b: Float32Array, lag0: number, lag1: number): { lag: number; c: number }[] {
  const out: { lag: number; c: number }[] = [];
  // A lag counts only with a substantial overlap (≥ 5 s and ≥ 30 % of the shorter recording): tiny overlaps at the
  // edges correlate by chance.
  const minN = Math.max(500, Math.round(0.3 * Math.min(a.length, b.length)));
  for (let L = lag0; L <= lag1; L++) {
    // a[i] vs b[i - L]  (b shifted later by L)
    let s = 0, n = 0;
    const i0 = Math.max(0, L), i1 = Math.min(a.length, b.length + L);
    for (let i = i0; i < i1; i++) { s += a[i]! * b[i - L]!; n++; }
    out.push({ lag: L, c: n >= minN ? s / n : 0 });
  }
  return out;
}

/** Synchronize b to a. `maxLag` bounds the search (seconds). */
export function syncOffset(a: Float32Array, b: Float32Array, o: { maxLag?: number; minConfidence?: number } = {}): SyncResult {
  const ea = onsetEnvelope(a), eb = onsetEnvelope(b);
  const maxLag = Math.round((o.maxLag ?? 60) * 100);
  const cs = xcorr(ea, eb, -Math.min(maxLag, eb.length), Math.min(maxLag, ea.length));
  if (!cs.length) return { confidence: 0, peak: 0, second: 0, method: 'audio-xcorr', abstain: 'no overlap to correlate' };
  const best = cs.reduce((x, y) => (y.c > x.c ? y : x));
  const second = cs.filter((x) => Math.abs(x.lag - best.lag) > 5).reduce((m, x) => Math.max(m, x.c), 0);
  const confidence = best.c <= 0 ? 0 : Math.max(0, Math.min(1, (best.c - Math.max(0, second)) / best.c));
  const r = (x: number) => Math.round(x * 1000) / 1000;
  if (best.c < 0.25 || confidence < (o.minConfidence ?? 0.35)) return { confidence: r(confidence), peak: r(best.c), second: r(second), method: 'audio-xcorr', abstain: best.c < 0.25 ? `no clear common sound (peak ${r(best.c)})` : `ambiguous: a competing alignment is almost as strong (${r(second)} vs ${r(best.c)})` };
  // Fine alignment on raw samples around the coarse lag, on the most energetic 8 s of a.
  const coarse = best.lag / 100, win = 8 * SYNC_RATE;
  let w0 = 0, bestE = -1;
  for (let s = 0; s + win <= a.length; s += SYNC_RATE) { let e = 0; for (let j = s; j < s + win; j += 8) e += a[j]! * a[j]!; if (e > bestE) { bestE = e; w0 = s; } }
  const lagS = Math.round(coarse * SYNC_RATE), span = Math.round(0.015 * SYNC_RATE);
  let fine = lagS, fc = -Infinity;
  for (let L = lagS - span; L <= lagS + span; L++) {
    let s = 0;
    for (let i = w0; i < Math.min(a.length, w0 + win); i++) { const j = i - L; if (j >= 0 && j < b.length) s += a[i]! * b[j]!; }
    if (s > fc) { fc = s; fine = L; }
  }
  // Same sound, not just the same rhythm: the waveforms themselves must correlate at the found alignment.
  let sab = 0, saa = 0, sbb = 0;
  for (let i = w0; i < Math.min(a.length, w0 + win); i++) { const j = i - fine; if (j >= 0 && j < b.length) { sab += a[i]! * b[j]!; saa += a[i]! * a[i]!; sbb += b[j]! * b[j]!; } }
  const wave = sab / Math.sqrt(Math.max(1e-12, saa * sbb));
  if (wave < 0.15) return { confidence: r(confidence), peak: r(best.c), second: r(second), method: 'audio-xcorr', abstain: `the rhythms align but the waveforms do not (r ${r(wave)}): different sounds` };
  return { offset: r(fine / SYNC_RATE), confidence: r(confidence), peak: r(best.c), second: r(second), method: 'audio-xcorr' };
}

/** Sample-level offset of `b` against `a` within ±maxLag s (normalized cross-correlation); for verifying placements. */
export function fineOffset(a: Float32Array, b: Float32Array, maxLag = 0.1): { offset: number; corr: number; unique: boolean } {
  const L = Math.round(maxLag * SYNC_RATE), n = Math.min(a.length, b.length) - 2 * L;
  if (n < SYNC_RATE) return { offset: 0, corr: 0, unique: false };
  let ea = 0, eb = 0; for (let i = L; i < L + n; i++) { ea += a[i]! * a[i]!; eb += b[i]! * b[i]!; }
  const norm = Math.sqrt(Math.max(1e-12, ea * eb));
  const cs: number[] = [];
  for (let lag = -L; lag <= L; lag++) { let s = 0; for (let i = L; i < L + n; i++) s += a[i]! * b[i - lag]!; cs.push(s / norm); }
  let best = cs.indexOf(Math.max(...cs));
  // Ties (within 0.01) prefer zero lag: a periodic or steady signal cannot show a displacement it cannot resolve.
  if (cs[L]! >= cs[best]! - 0.01) best = L;
  // A measurement needs a unique peak: periodic audio (a tone, a hum) correlates equally at many lags.
  const guard = Math.round(0.003 * SYNC_RATE);
  const second = cs.reduce((m, c, i) => (Math.abs(i - best) > guard ? Math.max(m, c) : m), -Infinity);
  return { offset: Math.round(((best - L) / SYNC_RATE) * 10000) / 10000, corr: Math.round(cs[best]! * 1000) / 1000, unique: cs[best]! - second >= 0.1 };
}

export interface BeatGrid {
  bpm: number;
  offset: number;
  beats: number[];
  downbeats: number[];
  confidence: number;
}

/**
 * Deterministic tempo and beat-grid tracker (10 ms onset flux -> autocorrelation over 60–180 BPM -> comb phase).
 */
export async function beatGrid(ffmpeg: string, file: string, maxSeconds = 600): Promise<BeatGrid> {
  const samples = await pcm(ffmpeg, file, maxSeconds, 0);
  const env = onsetEnvelope(samples);
  const dur = samples.length / SYNC_RATE;
  if (env.length < 300) return { bpm: 120, offset: 0, beats: [], downbeats: [], confidence: 0 };
  const minLag = 33, maxLag = 100; // 100 Hz onset frames: lag 33 (~182 BPM) .. 100 (60 BPM)
  let bestLag = 50, bestScore = -Infinity, secondScore = -Infinity;
  for (let L = minLag; L <= maxLag; L++) {
    let s = 0, n = 0;
    for (let i = 0; i + L < env.length; i++) { s += Math.max(0, env[i]!) * Math.max(0, env[i + L]!); n++; }
    const sc = n ? s / n : 0;
    if (sc > bestScore) { secondScore = bestScore; bestScore = sc; bestLag = L; }
    else if (sc > secondScore) secondScore = sc;
  }
  const period = bestLag / 100;
  const bpm = Math.round((60 / period) * 10) / 10;
  let bestPhase = 0, phaseScore = -Infinity;
  for (let ph = 0; ph < bestLag; ph++) {
    let s = 0, c = 0;
    for (let k = ph; k < env.length; k += bestLag) { s += env[k]!; c++; }
    if (c && s / c > phaseScore) { phaseScore = s / c; bestPhase = ph; }
  }
  const offset = Math.round((bestPhase / 100) * 1000) / 1000;
  const beats: number[] = [];
  for (let t = offset; t < dur; t += period) beats.push(Math.round(t * 1000) / 1000);
  const downbeats = beats.filter((_, i) => i % 4 === 0);
  const confidence = bestScore > 0 ? Math.round(Math.min(1, Math.max(0, (bestScore - Math.max(0, secondScore)) / bestScore + 0.35)) * 100) / 100 : 0;
  return { bpm, offset, beats, downbeats, confidence };
}

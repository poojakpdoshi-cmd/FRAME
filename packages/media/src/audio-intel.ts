/**
 * FRAME Phase 19 — Advanced Professional Audio Intelligence (#150).
 *
 * Pure TypeScript DSP + FFmpeg 48 kHz PCM decoding:
 *  1. Audio evidence intelligence: speech vs speech-free intervals, breathing & transient protection,
 *     multi-band noise-floor distribution, hum/hiss/rumble characterization, dialogue dynamics,
 *     microphone spectral signatures, clipping, and cross-source discontinuity checks.
 *  2. Source-derived room tone: identifies stationary speech-free ambience candidates (abstaining when
 *     none exists), extracts authentic room tone, extends it via non-periodic crossfaded variable
 *     slices (zero audible looping), and matches noise-floor continuity across joined clips.
 *  3. Adaptive spectral noise reduction: 1024-pt STFT (periodic sqrt-Hann WOLA) with decision-directed
 *     a priori SNR estimation, frequency-dependent attenuation, speech/breath/transient protection,
 *     conservative spectral floor (no metallic musical noise or pumping), and transparent fallback.
 */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { runBinary } from './exec.ts';

export const AUDIO_INTEL_SR = 48000;
const FFT_N = 1024;
const HOP = 512;
const BINS = FFT_N / 2 + 1;

// Precomputed radix-2 twiddle tables & periodic sqrt-Hann window for exact WOLA reconstruction.
const SQRT_HANN = new Float32Array(FFT_N);
const BIT_REV = new Uint16Array(FFT_N);
const COS_TAB = new Float32Array(FFT_N / 2);
const SIN_TAB = new Float32Array(FFT_N / 2);
for (let i = 0; i < FFT_N; i++) {
  SQRT_HANN[i] = Math.sqrt(0.5 * (1 - Math.cos((2 * Math.PI * i) / FFT_N)));
  let r = 0;
  for (let b = 0, v = i; b < 10; b++, v >>= 1) r = (r << 1) | (v & 1);
  BIT_REV[i] = r;
}
for (let i = 0; i < FFT_N / 2; i++) {
  const a = (-2 * Math.PI * i) / FFT_N;
  COS_TAB[i] = Math.cos(a);
  SIN_TAB[i] = Math.sin(a);
}

/** In-place radix-2 Cooley-Tukey complex FFT (length = 1024). */
export function fft1024(re: Float32Array, im: Float32Array): void {
  for (let i = 0; i < FFT_N; i++) {
    const j = BIT_REV[i]!;
    if (j > i) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti;
    }
  }
  for (let size = 2; size <= FFT_N; size <<= 1) {
    const half = size >> 1;
    const step = FFT_N / size;
    for (let i = 0; i < FFT_N; i += size) {
      for (let k = 0, tw = 0; k < half; k++, tw += step) {
        const c = COS_TAB[tw]!;
        const s = SIN_TAB[tw]!;
        const j = i + k;
        const m = j + half;
        const tre = re[m]! * c - im[m]! * s;
        const tim = re[m]! * s + im[m]! * c;
        re[m] = re[j]! - tre;
        im[m] = im[j]! - tim;
        re[j] = re[j]! + tre;
        im[j] = im[j]! + tim;
      }
    }
  }
}

/** In-place inverse 1024-pt FFT. */
export function ifft1024(re: Float32Array, im: Float32Array): void {
  for (let i = 0; i < FFT_N; i++) im[i] = -im[i]!;
  fft1024(re, im);
  const inv = 1 / FFT_N;
  for (let i = 0; i < FFT_N; i++) {
    re[i] = re[i]! * inv;
    im[i] = -im[i]! * inv;
  }
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const dbOf = (pwr: number) => 10 * Math.log10(Math.max(1e-12, pwr));
const quantile = (sorted: number[], q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * q)))]! : -90);

export interface SpectralBands {
  subDb: number;      // < 120 Hz (rumble / hum)
  lowDb: number;      // 120 - 350 Hz (chest / warmth)
  midDb: number;      // 350 - 1000 Hz (vowel body)
  presenceDb: number; // 1000 - 4000 Hz (intelligibility)
  airDb: number;      // 4000 - 16000 Hz (hiss / sibilance / air)
}

export interface RoomToneCandidate {
  t0: number;
  t1: number;
  dur: number;
  floorDb: number;
  spreadDb: number;
  flatness: number;
  confidence: number;
  reason: string;
}

export interface AudioEvidence {
  schema: 'frame.audio/1';
  sourceId?: string;
  file: string;
  sampleRate: number;
  duration: number;
  speechBasis: 'transcript' | 'acoustic-vad';
  speechSpans: { t0: number; t1: number }[];
  speechFreeSpans: { t0: number; t1: number }[];
  breathingSpans: { t0: number; t1: number }[];
  transientTimes: number[];
  noiseFloor: {
    p5Db: number;
    p15Db: number;
    p50Db: number;
    p90Db: number;
    spreadDb: number;
    stationary: number;
    ambienceType: 'clean-studio' | 'broadband-hiss' | 'low-rumble' | 'mains-hum' | 'ambient-environment' | 'digital-silence' | 'mixed-nonstationary';
    humDetected: boolean;
    hissDetected: boolean;
    bandsDb: SpectralBands;
    /** 513-bin median noise power spectral density (linear power per bin). */
    psd?: number[];
    profileConfidence: number;
  };
  dynamics: {
    speechRmsDb: number;
    speechPeakDb: number;
    dynamicRangeDb: number;
    crestDb: number;
    snrDb: number;
  };
  clipping: {
    clippedSamples: number;
    clippedEvents: number;
    peakDbfs: number;
  };
  micSignature: {
    centroidHz: number;
    tiltDbPerOct: number;
    bandsDb: SpectralBands;
  };
  discontinuities: { t: number; deltaDb: number; reason: string }[];
  roomTone: {
    available: boolean;
    confidence: number;
    best?: RoomToneCandidate;
    candidates: RoomToneCandidate[];
    abstainReason?: string;
  };
  /** Conservative recommendation for downstream mastering/denoise without forcing edits. */
  recommendation: {
    denoiseStrength: number;
    reason: string;
    highpassHz: number;
  };
}

export interface MultiSourceAudioReport {
  sources: Record<string, { floorDb: number; speechRmsDb: number; centroidHz: number; snrDb: number; roomToneConfidence: number }>;
  maxFloorDeltaDb: number;
  maxCentroidRatio: number;
  targetFloorDb: number;
  adjustments: Record<string, { gainMatchDb: number; tiltMatch: 'none' | 'warm' | 'crisp'; roomToneNeeded: boolean }>;
  notes: string[];
}

/** Decode mono or stereo float32 PCM at 48 kHz via FFmpeg. */
export async function decodePcm48(ffmpeg: string, file: string, opts: { channels?: 1 | 2; start?: number; duration?: number; signal?: AbortSignal } = {}): Promise<Float32Array[]> {
  const ch = opts.channels ?? 1;
  const args = ['-v', 'error'];
  if (opts.start !== undefined && opts.start > 0) args.push('-ss', String(opts.start));
  if (opts.duration !== undefined && opts.duration > 0) args.push('-t', String(opts.duration));
  args.push('-i', file, '-vn', '-ac', String(ch), '-ar', String(AUDIO_INTEL_SR), '-f', 'f32le', '-');
  const maxSecs = opts.duration ?? 1800;
  const raw = await runBinary(ffmpeg, args, { maxBytes: Math.ceil(AUDIO_INTEL_SR * ch * 4 * (maxSecs + 2)) + 1024, signal: opts.signal });
  const totalSamples = Math.floor(raw.length / (4 * ch));
  const out = Array.from({ length: ch }, () => new Float32Array(totalSamples));
  for (let i = 0; i < totalSamples; i++) {
    for (let c = 0; c < ch; c++) {
      out[c]![i] = raw.readFloatLE((i * ch + c) * 4);
    }
  }
  return out;
}

/** Write stereo or mono float32 WAV cleanly (RIFF/WAVE IEEE float, 48 kHz). */
export async function writeFloatWav(outPath: string, channels: Float32Array[], sampleRate = AUDIO_INTEL_SR): Promise<void> {
  const ch = channels.length;
  const frames = channels[0]?.length ?? 0;
  const dataBytes = frames * ch * 4;
  const buf = Buffer.allocUnsafe(44 + dataBytes);
  buf.write('RIFF', 0, 'latin1');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'latin1');
  buf.write('fmt ', 12, 'latin1');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(3, 20); // IEEE float
  buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * ch * 4, 28);
  buf.writeUInt16LE(ch * 4, 32);
  buf.writeUInt16LE(32, 34);
  buf.write('data', 36, 'latin1');
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      buf.writeFloatLE(channels[c]![i] ?? 0, off);
      off += 4;
    }
  }
  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  const tmp = `${outPath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, outPath);
}

const binFreq = (k: number, sr = AUDIO_INTEL_SR) => (k * sr) / FFT_N;

function summarizeBands(pwr: ArrayLike<number>, sr = AUDIO_INTEL_SR): SpectralBands {
  const acc = { sub: 0, nSub: 0, low: 0, nLow: 0, mid: 0, nMid: 0, pres: 0, nPres: 0, air: 0, nAir: 0 };
  for (let k = 1; k < BINS; k++) {
    const f = binFreq(k, sr);
    const v = pwr[k] ?? 0;
    if (f < 120) { acc.sub += v; acc.nSub++; }
    else if (f < 350) { acc.low += v; acc.nLow++; }
    else if (f < 1000) { acc.mid += v; acc.nMid++; }
    else if (f < 4000) { acc.pres += v; acc.nPres++; }
    else if (f <= 16000) { acc.air += v; acc.nAir++; }
  }
  return {
    subDb: r2(dbOf(acc.sub / Math.max(1, acc.nSub))),
    lowDb: r2(dbOf(acc.low / Math.max(1, acc.nLow))),
    midDb: r2(dbOf(acc.mid / Math.max(1, acc.nMid))),
    presenceDb: r2(dbOf(acc.pres / Math.max(1, acc.nPres))),
    airDb: r2(dbOf(acc.air / Math.max(1, acc.nAir))),
  };
}

function mergeSpans(spans: { t0: number; t1: number }[], maxGap = 0.12): { t0: number; t1: number }[] {
  const sorted = [...spans].filter((s) => s.t1 > s.t0).sort((a, b) => a.t0 - b.t0);
  const out: { t0: number; t1: number }[] = [];
  for (const s of sorted) {
    const last = out.at(-1);
    if (last && s.t0 - last.t1 <= maxGap) last.t1 = Math.max(last.t1, s.t1);
    else out.push({ t0: r3(s.t0), t1: r3(s.t1) });
  }
  return out;
}

/**
 * Analyze decoded 48 kHz mono audio into rich, evidence-grounded measurements (`frame.audio/1`).
 * Works both with transcript words and without (using spectral multi-cue VAD, flagged honestly).
 */
export function analyzePcmEvidence(
  mono: Float32Array,
  opts: { file: string; sourceId?: string; words?: { w?: string; s: number; e: number }[]; includePsd?: boolean; clipChannels?: Float32Array[] } = { file: 'buffer' },
): AudioEvidence {
  const dur = mono.length / AUDIO_INTEL_SR;
  const numFrames = Math.max(1, Math.floor((mono.length - FFT_N) / HOP) + 1);
  const re = new Float32Array(FFT_N);
  const im = new Float32Array(FFT_N);
  const prevMag = new Float32Array(BINS);

  const rmsDb = new Float32Array(numFrames);
  const crestDb = new Float32Array(numFrames);
  const flatness = new Float32Array(numFrames);
  const centroidHz = new Float32Array(numFrames);
  const flux = new Float32Array(numFrames);
  const speechBandRatio = new Float32Array(numFrames);
  const framePwr = new Array<Float32Array>(numFrames);

  // Sample-level clipping detection (>= 2 consecutive near-full-scale samples) on actual channels.
  const clipBufs = opts.clipChannels?.length ? opts.clipChannels : [mono];
  let clippedSamples = 0, clippedEvents = 0, peakAbs = 0;
  for (const ch of clipBufs) {
    let runClip = 0;
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]!);
      if (a > peakAbs) peakAbs = a;
      if (a >= 0.988) {
        clippedSamples++;
        runClip++;
        if (runClip === 2) clippedEvents++;
      } else runClip = 0;
    }
  }

  for (let f = 0; f < numFrames; f++) {
    const start = f * HOP;
    let sumSq = 0, fPeak = 0;
    for (let i = 0; i < FFT_N; i++) {
      const s = mono[start + i] ?? 0;
      sumSq += s * s;
      if (Math.abs(s) > fPeak) fPeak = Math.abs(s);
      re[i] = s * SQRT_HANN[i]!;
      im[i] = 0;
    }
    fft1024(re, im);
    const pwr = new Float32Array(BINS);
    let totP = 0, spP = 0, cNum = 0, logSum = 0, arSum = 0, flatBins = 0, flx = 0;
    for (let k = 1; k < BINS; k++) {
      const p = (re[k]! * re[k]! + im[k]! * im[k]!) / FFT_N;
      const mag = Math.sqrt(p);
      pwr[k] = p;
      totP += p;
      const freq = binFreq(k);
      cNum += freq * p;
      if (freq >= 150 && freq <= 3800) spP += p;
      if (freq >= 150 && freq <= 8000) {
        logSum += Math.log(p + 1e-18);
        arSum += p;
        flatBins++;
      }
      if (f > 0) flx += Math.max(0, mag - prevMag[k]!);
      prevMag[k] = mag;
    }
    framePwr[f] = pwr;
    const r = dbOf(sumSq / FFT_N);
    rmsDb[f] = r;
    crestDb[f] = 20 * Math.log10(Math.max(1e-6, fPeak)) - r;
    centroidHz[f] = totP > 1e-12 ? cNum / totP : 0;
    const gm = Math.exp(logSum / Math.max(1, flatBins));
    const am = arSum / Math.max(1, flatBins);
    flatness[f] = am > 1e-15 ? clamp(gm / am, 0, 1) : 1;
    speechBandRatio[f] = totP > 1e-12 ? spP / totP : 0;
    flux[f] = flx / Math.max(1e-6, Math.sqrt(totP) * 8);
  }

  const dt = HOP / AUDIO_INTEL_SR;
  const words = opts.words ?? [];
  const hasWords = words.length > 0;
  const isSpeech = new Uint8Array(numFrames);
  const isBreath = new Uint8Array(numFrames);
  const isTransient = new Uint8Array(numFrames);

  // Rough acoustic baseline before speech refinement.
  const allRmsSorted = [...rmsDb].sort((a, b) => a - b);
  const rawP15 = quantile(allRmsSorted, 0.15);

  // Identify impulsive transients via spectral flux + crest factor + rise above noise floor.
  const fluxSorted = [...flux].sort((a, b) => a - b);
  const medFlux = quantile(fluxSorted, 0.5);
  const transientTimes: number[] = [];
  for (let f = 1; f < numFrames; f++) {
    const preFloor = f >= 3 ? Math.min(rmsDb[f - 2]!, rmsDb[f - 3]!) : rawP15;
    if (
      flux[f]! > Math.max(0.16, medFlux * 3.8) &&
      crestDb[f]! > 10 &&
      rmsDb[f]! > -50 &&
      rmsDb[f]! - rawP15 >= 7 &&
      rmsDb[f]! - preFloor >= 5
    ) {
      isTransient[f] = 1;
      if (f + 1 < numFrames) isTransient[f + 1] = 1;
      const t = r3(f * dt);
      if (!transientTimes.length || t - transientTimes.at(-1)! >= 0.08) transientTimes.push(t);
    }
  }

  if (hasWords) {
    for (const w of words) {
      const f0 = Math.max(0, Math.floor((w.s - 0.06) / dt));
      const f1 = Math.min(numFrames - 1, Math.ceil((w.e + 0.06) / dt));
      for (let f = f0; f <= f1; f++) isSpeech[f] = 1;
      // Protect breath windows right before and after words if moderate energy & broadband.
      const bPre0 = Math.max(0, Math.floor((w.s - 0.36) / dt));
      const bPre1 = Math.max(0, Math.floor((w.s - 0.06) / dt));
      for (let f = bPre0; f < bPre1; f++) {
        if (!isSpeech[f] && rmsDb[f]! > rawP15 + 2.5 && flatness[f]! >= 0.15) isBreath[f] = 1;
      }
      const bPost0 = Math.min(numFrames - 1, Math.ceil((w.e + 0.04) / dt));
      const bPost1 = Math.min(numFrames - 1, Math.ceil((w.e + 0.32) / dt));
      for (let f = bPost0; f <= bPost1; f++) {
        if (!isSpeech[f] && rmsDb[f]! > rawP15 + 2.5 && flatness[f]! >= 0.15) isBreath[f] = 1;
      }
    }
  } else {
    // Multi-cue acoustic VAD (never claimed as transcript): requires clear rise above floor + vocal band focus.
    const rawP85 = quantile(allRmsSorted, 0.85);
    const thr = Math.max(rawP15 + 8, Math.min(-24, rawP85 - 12));
    for (let f = 0; f < numFrames; f++) {
      if (rmsDb[f]! >= thr && speechBandRatio[f]! >= 0.4 && !isTransient[f]) isSpeech[f] = 1;
    }
    // Bridge short intra-syllable dips < 180 ms.
    const maxDip = Math.round(0.18 / dt);
    for (let f = 0; f < numFrames; f++) {
      if (!isSpeech[f] && f > 0 && isSpeech[f - 1]) {
        let j = f;
        while (j < numFrames && !isSpeech[j] && j - f <= maxDip) j++;
        if (j < numFrames && isSpeech[j]) for (let k = f; k < j; k++) isSpeech[k] = 1;
      }
    }
  }

  // Collect speech, breath, and speech-free spans.
  const extractSpans = (mask: Uint8Array, want: number, minDur: number) => {
    const spans: { t0: number; t1: number }[] = [];
    let s = -1;
    for (let f = 0; f <= numFrames; f++) {
      const on = f < numFrames && mask[f] === want;
      if (on && s < 0) s = f;
      else if (!on && s >= 0) {
        const t0 = s * dt, t1 = Math.min(dur, f * dt + FFT_N / AUDIO_INTEL_SR);
        if (t1 - t0 >= minDur) spans.push({ t0: r3(t0), t1: r3(t1) });
        s = -1;
      }
    }
    return spans;
  };

  const speechSpans = mergeSpans(extractSpans(isSpeech, 1, 0.08), 0.25);
  const breathingSpans = mergeSpans(extractSpans(isBreath, 1, 0.06), 0.1);
  const freeMask = new Uint8Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    if (!isSpeech[f] && !isBreath[f] && !isTransient[f]) freeMask[f] = 1;
  }
  const speechFreeSpans = extractSpans(freeMask, 1, 0.15);

  // Noise-floor statistics over clean speech-free frames (fallback to quietest 20% if fully dense speech).
  let noiseFrames: number[] = [];
  for (let f = 0; f < numFrames; f++) if (freeMask[f]) noiseFrames.push(f);
  const usedFallbackNoise = noiseFrames.length < 8;
  if (usedFallbackNoise) {
    noiseFrames = Array.from({ length: numFrames }, (_, i) => i)
      .sort((a, b) => rmsDb[a]! - rmsDb[b]!)
      .slice(0, Math.max(4, Math.floor(numFrames * 0.2)));
  }

  const noiseRms = noiseFrames.map((f) => rmsDb[f]!).sort((a, b) => a - b);
  const p5Db = r2(quantile(noiseRms, 0.05));
  const p15Db = r2(quantile(noiseRms, 0.15));
  const p50Db = r2(quantile(noiseRms, 0.5));
  const p90Db = r2(quantile(noiseRms, 0.9));
  const spreadDb = r2(Math.max(0, p90Db - p15Db));
  const stationary = r3(clamp(1 - spreadDb / 16, 0, 1));

  // Estimate noise PSD from the lower 60% of noise frames (protects against stray background leakage).
  const psdSel = [...noiseFrames].sort((a, b) => rmsDb[a]! - rmsDb[b]!).slice(0, Math.max(4, Math.ceil(noiseFrames.length * 0.6)));
  const noisePsd = new Float32Array(BINS);
  const binScratch = new Float32Array(psdSel.length);
  for (let k = 1; k < BINS; k++) {
    for (let i = 0; i < psdSel.length; i++) binScratch[i] = framePwr[psdSel[i]!]![k]!;
    binScratch.sort();
    noisePsd[k] = binScratch[Math.floor(binScratch.length * 0.5)]!;
  }
  const noiseBands = summarizeBands(noisePsd);

  // Mains hum check (50 / 60 Hz & harmonics k=1..4 -> bins ~1..5 @ 46.875 Hz/bin).
  const peak50_60 = Math.max(noisePsd[1] ?? 0, noisePsd[2] ?? 0, noisePsd[3] ?? 0);
  const neighLow = ((noisePsd[4] ?? 0) + (noisePsd[5] ?? 0) + (noisePsd[6] ?? 0)) / 3;
  const humDetected = p50Db > -78 && dbOf(peak50_60) - dbOf(neighLow) > 8;
  const hissDetected = p50Db > -75 && noiseBands.airDb > noiseBands.midDb - 6 && noiseBands.airDb > -72;

  // Speech dynamics & mic spectral signature.
  const speechFrames: number[] = [];
  for (let f = 0; f < numFrames; f++) if (isSpeech[f]) speechFrames.push(f);
  const spRms = (speechFrames.length ? speechFrames : noiseFrames).map((f) => rmsDb[f]!).sort((a, b) => a - b);
  const speechRmsDb = r2(quantile(spRms, 0.5));
  const speechPeakDb = r2(quantile(spRms, 0.98));
  const dynamicRangeDb = r2(Math.max(0, quantile(spRms, 0.9) - quantile(spRms, 0.1)));
  const spCrest = (speechFrames.length ? speechFrames : [0]).map((f) => crestDb[f]!);
  const crestDbMean = r2(spCrest.reduce((a, b) => a + b, 0) / spCrest.length);
  const snrDb = r2(speechRmsDb - p50Db);

  const micPsd = new Float32Array(BINS);
  const spRef = speechFrames.length ? speechFrames : Array.from({ length: numFrames }, (_, i) => i);
  for (const f of spRef) {
    const pw = framePwr[f]!;
    for (let k = 1; k < BINS; k++) micPsd[k] = micPsd[k]! + pw[k]! / spRef.length;
  }
  const micBands = summarizeBands(micPsd);
  const spCentroids = spRef.map((f) => centroidHz[f]!).sort((a, b) => a - b);
  const micCentroid = Math.round(quantile(spCentroids, 0.5));
  const tiltDbPerOct = r2((micBands.airDb - micBands.lowDb) / 4);

  const ambienceType: AudioEvidence['noiseFloor']['ambienceType'] =
    p50Db <= -88 ? 'digital-silence'
    : humDetected ? 'mains-hum'
    : noiseBands.subDb - noiseBands.midDb > 9 && noiseBands.subDb > -60 ? 'low-rumble'
    : hissDetected ? 'broadband-hiss'
    : stationary < 0.45 ? 'mixed-nonstationary'
    : snrDb >= 32 || p50Db <= -62 ? 'clean-studio'
    : 'ambient-environment';

  const profileConfidence = r3(clamp(
    (usedFallbackNoise ? 0.35 : 0.65) + stationary * 0.25 + (noiseFrames.length >= 25 ? 0.1 : -0.15) - (ambienceType === 'digital-silence' ? 0.4 : 0),
    0.05,
    0.98,
  ));

  // Source discontinuities: jumps >= 5 dB between speech-free regions.
  const discontinuities: AudioEvidence['discontinuities'] = [];
  const spanLevel = (s: { t0: number; t1: number }) => {
    const f0 = Math.max(0, Math.floor(s.t0 / dt)), f1 = Math.min(numFrames - 1, Math.floor(s.t1 / dt));
    const vals: number[] = [];
    for (let f = f0; f <= f1; f++) vals.push(rmsDb[f]!);
    vals.sort((x, y) => x - y);
    return quantile(vals, 0.5);
  };
  // A "speech-free" span within 10 dB of the speech itself is not a noise floor: it is speech the transcript
  // missed, a sound cue or music. Nor is a gap shorter than 0.3 s between words in a tight cut: it holds the
  // decay of the last word, and a room is only heard in a pause. Such spans are left out, and the room on
  // either side of them is compared directly.
  const floorSpans = speechFreeSpans.map((s) => ({ ...s, db: spanLevel(s) })).filter((s) => !speechFrames.length || (s.db <= speechRmsDb - 10 && s.t1 - s.t0 >= 0.3));
  for (let i = 1; i < floorSpans.length; i++) {
    const a = floorSpans[i - 1]!, b = floorSpans[i]!;
    const da = a.db, db = b.db, delta = Math.abs(db - da);
    if (delta >= 5) discontinuities.push({ t: r2(b.t0), deltaDb: r2(db - da), reason: `noise floor shifted ${r2(da)} -> ${r2(db)} dBFS across cut/gap` });
  }

  // Room-tone candidate selection & confidence-based abstention.
  const candidates: RoomToneCandidate[] = [];
  for (const s of speechFreeSpans) {
    const d = s.t1 - s.t0;
    if (d < 0.4) continue;
    const f0 = Math.max(0, Math.floor(s.t0 / dt));
    const f1 = Math.min(numFrames - 1, Math.floor((s.t1 - FFT_N / AUDIO_INTEL_SR) / dt));
    const vals: number[] = [], flats: number[] = [], spR: number[] = [];
    for (let f = f0; f <= f1; f++) {
      vals.push(rmsDb[f]!);
      flats.push(flatness[f]!);
      spR.push(speechBandRatio[f]!);
    }
    if (vals.length < 10) continue;
    vals.sort((x, y) => x - y);
    const fl = quantile(vals, 0.5);
    const sp = quantile(vals, 0.9) - quantile(vals, 0.1);
    const medFlat = quantile([...flats].sort((x, y) => x - y), 0.5);
    const medSp = quantile([...spR].sort((x, y) => x - y), 0.5);
    // Reject digital silence, pure loud tones/music (flatness very low + high level near speech), or unsteady noise.
    if (fl <= -86 || sp > 9 || (speechFrames.length && speechRmsDb - fl < 8) || (!speechFrames.length && fl > -18 && medFlat < 0.08)) continue;
    const durScore = clamp((d - 0.35) / 1.5, 0, 1);
    const statScore = clamp(1 - sp / 9, 0, 1);
    const floorDist = Math.abs(fl - p50Db);
    const matchScore = clamp(1 - floorDist / 8, 0, 1);
    const speechLeakPenalty = medSp > 0.72 && medFlat < 0.1 ? 0.25 : 0;
    const conf = r3(clamp(0.4 * statScore + 0.35 * durScore + 0.25 * matchScore - speechLeakPenalty, 0, 0.98));
    candidates.push({
      t0: s.t0, t1: s.t1, dur: r3(d), floorDb: r2(fl), spreadDb: r2(sp), flatness: r3(medFlat), confidence: conf,
      reason: `${r2(d)}s stationary speech-free span (${r2(fl)} dBFS, spread ${r2(sp)} dB)`,
    });
  }
  candidates.sort((a, b) => b.confidence - a.confidence || b.dur - a.dur);
  const best = candidates[0];
  const roomOk = !!best && best.confidence >= 0.55;
  const abstainReason = roomOk ? undefined
    : !speechFreeSpans.some((s) => s.t1 - s.t0 >= 0.4) ? 'no speech-free interval >= 0.4 s available'
    : p50Db <= -86 ? 'speech-free spans are pure digital silence (<= -86 dBFS); no authentic room tone present'
    : best ? `best speech-free candidate confidence ${best.confidence} < 0.55`
    : 'no stationary low-level ambience candidate (continuous tone, music, or unsteady background)';

  // Conservative denoise recommendation: clean audio (>= 32 dB SNR or <= -56 dBFS floor) or
  // un-separable continuous signals (< 2.5 dB SNR) get 0 to avoid pumping & distortion.
  let recStrength = 0;
  let recWhy = snrDb < 2.5 && ambienceType !== 'digital-silence'
    ? `insufficient speech-to-noise separation (SNR ${snrDb} dB): abstaining from auto-denoise`
    : `clean noise floor (${p50Db} dBFS, SNR ${snrDb} dB): no denoise needed`;
  if (ambienceType !== 'digital-silence' && p50Db > -56 && snrDb >= 2.5 && snrDb < 32 && profileConfidence >= 0.45) {
    recStrength = r2(clamp((32 - snrDb) / 28, 0.18, 0.55));
    recWhy = `${ambienceType} at ${p50Db} dBFS (SNR ${snrDb} dB): conservative adaptive spectral denoise ${recStrength}`;
  }
  const hpHz = humDetected || ambienceType === 'low-rumble' ? 95 : 80;

  return {
    schema: 'frame.audio/1',
    ...(opts.sourceId && { sourceId: opts.sourceId }),
    file: opts.file,
    sampleRate: AUDIO_INTEL_SR,
    duration: r3(dur),
    speechBasis: hasWords ? 'transcript' : 'acoustic-vad',
    speechSpans,
    speechFreeSpans,
    breathingSpans,
    transientTimes,
    noiseFloor: {
      p5Db, p15Db, p50Db, p90Db, spreadDb, stationary, ambienceType, humDetected, hissDetected, bandsDb: noiseBands,
      ...(opts.includePsd && { psd: Array.from(noisePsd, (v) => Number(v.toExponential(4))) }),
      profileConfidence,
    },
    dynamics: { speechRmsDb, speechPeakDb, dynamicRangeDb, crestDb: crestDbMean, snrDb },
    clipping: { clippedSamples, clippedEvents, peakDbfs: r2(20 * Math.log10(Math.max(1e-6, peakAbs))) },
    micSignature: { centroidHz: micCentroid, tiltDbPerOct, bandsDb: micBands },
    discontinuities,
    roomTone: {
      available: roomOk,
      confidence: best?.confidence ?? 0,
      ...(roomOk && best && { best }),
      candidates: candidates.slice(0, 5),
      ...(abstainReason && { abstainReason }),
    },
    recommendation: { denoiseStrength: recStrength, reason: recWhy, highpassHz: hpHz },
  };
}

/** Convenience wrapper decoding `file` and returning `AudioEvidence`. */
export async function analyzeAudioEvidence(
  ffmpeg: string,
  file: string,
  opts: { sourceId?: string; words?: { w?: string; s: number; e: number }[]; maxSeconds?: number; includePsd?: boolean; signal?: AbortSignal } = {},
): Promise<AudioEvidence> {
  // Decode stereo cleanly (`-ac 2` never adds FFmpeg `-ac 1`'s +3.01 dB dual-mono sum boost),
  // use unity-gain mid average `0.5 * (L + R)` for spectral analysis, and check per-channel clipping.
  const chs = await decodePcm48(ffmpeg, file, { channels: 2, duration: opts.maxSeconds, signal: opts.signal });
  const left = chs[0] ?? new Float32Array(0);
  const right = chs[1] ?? left;
  const mono = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) mono[i] = 0.5 * (left[i]! + (right[i] ?? left[i]!));
  return analyzePcmEvidence(mono, { file, sourceId: opts.sourceId, words: opts.words, includePsd: opts.includePsd, clipChannels: chs });
}

/** Compare multiple recordings for noise-floor continuity & microphone timbre differences. */
export function compareAudioSources(evidences: Record<string, AudioEvidence>): MultiSourceAudioReport {
  const entries = Object.entries(evidences);
  const sources: MultiSourceAudioReport['sources'] = {};
  const floors: number[] = [];
  const centroids: number[] = [];
  for (const [id, ev] of entries) {
    sources[id] = { floorDb: ev.noiseFloor.p50Db, speechRmsDb: ev.dynamics.speechRmsDb, centroidHz: ev.micSignature.centroidHz, snrDb: ev.dynamics.snrDb, roomToneConfidence: ev.roomTone.confidence };
    if (ev.noiseFloor.p50Db > -86) floors.push(ev.noiseFloor.p50Db);
    if (ev.micSignature.centroidHz > 0) centroids.push(ev.micSignature.centroidHz);
  }
  const maxFloorDeltaDb = floors.length >= 2 ? r2(Math.max(...floors) - Math.min(...floors)) : 0;
  const maxCentroidRatio = centroids.length >= 2 ? r2(Math.max(...centroids) / Math.max(100, Math.min(...centroids))) : 1;
  // Target bed sits conservatively at median noise floor (or -56 dBFS if all sources are digital silence), clamped [-64, -42].
  const sortedFloors = [...floors].sort((a, b) => a - b);
  const targetFloorDb = sortedFloors.length ? r2(clamp(quantile(sortedFloors, 0.5), -64, -42)) : -56;
  const medSpeech = entries.length ? quantile(entries.map(([, e]) => e.dynamics.speechRmsDb).sort((a, b) => a - b), 0.5) : -20;
  const medCent = centroids.length ? quantile([...centroids].sort((a, b) => a - b), 0.5) : 1400;

  const adjustments: MultiSourceAudioReport['adjustments'] = {};
  const notes: string[] = [];
  for (const [id, ev] of entries) {
    const gainDiff = clamp(medSpeech - ev.dynamics.speechRmsDb, -6, 6);
    const gainMatchDb = Math.abs(gainDiff) >= 1.5 ? r2(gainDiff) : 0;
    const cent = ev.micSignature.centroidHz;
    const tiltMatch = cent > 0 && cent < medCent * 0.72 ? 'crisp' : cent > medCent * 1.38 ? 'warm' : 'none';
    const roomToneNeeded = ev.noiseFloor.p50Db < targetFloorDb - 3 || maxFloorDeltaDb >= 4;
    adjustments[id] = { gainMatchDb, tiltMatch, roomToneNeeded };
    if (gainMatchDb !== 0) notes.push(`${id}: speech level differs by ${r2(-gainMatchDb)} dB (match ${gainMatchDb > 0 ? '+' : ''}${gainMatchDb} dB)`);
    if (tiltMatch !== 'none') notes.push(`${id}: mic centroid ${cent} Hz vs median ${Math.round(medCent)} Hz -> "${tiltMatch}" tilt match`);
  }
  if (maxFloorDeltaDb >= 4) notes.push(`noise-floor delta ${maxFloorDeltaDb} dB across sources -> bridge with ${targetFloorDb} dBFS source room tone`);
  return { sources, maxFloorDeltaDb, maxCentroidRatio, targetFloorDb, adjustments, notes };
}

/**
 * Extend an authentic speech-free sample into a seamless, non-periodic room-tone bed.
 * Uses varied prime-ratio slice lengths & offsets with 75 ms raised-cosine crossfades so no
 * repetitive loop seam or rhythmic modulation appears even on long timelines.
 */
export function buildNonPeriodicRoomTone(
  sampleChannels: Float32Array[],
  targetSamples: number,
  opts: { targetDb?: number; crossfadeSamples?: number } = {},
): { channels: Float32Array[]; periodicityScore: number; gainDb: number } {
  const chCount = sampleChannels.length;
  const srcLen = sampleChannels[0]?.length ?? 0;
  if (!srcLen || targetSamples <= 0) return { channels: Array.from({ length: chCount }, () => new Float32Array(Math.max(0, targetSamples))), periodicityScore: 0, gainDb: 0 };

  // Remove DC offset and measure authentic sample RMS.
  const clean = sampleChannels.map((ch) => {
    const out = new Float32Array(ch.length);
    let m = 0;
    for (let i = 0; i < ch.length; i++) m += ch[i]!;
    m /= ch.length;
    for (let i = 0; i < ch.length; i++) out[i] = ch[i]! - m;
    return out;
  });
  let sumSq = 0;
  for (let i = 0; i < srcLen; i++) sumSq += clean[0]![i]! * clean[0]![i]!;
  const curDb = dbOf(sumSq / srcLen);
  const gainDb = opts.targetDb !== undefined && curDb > -86 ? clamp(opts.targetDb - curDb, -24, 18) : 0;
  const gain = Math.pow(10, gainDb / 20);

  const out = Array.from({ length: chCount }, () => new Float32Array(targetSamples));
  if (srcLen >= targetSamples) {
    for (let c = 0; c < chCount; c++) for (let i = 0; i < targetSamples; i++) out[c]![i] = clean[c]![i]! * gain;
    return { channels: out, periodicityScore: 0, gainDb: r2(gainDb) };
  }

  const cf = Math.min(opts.crossfadeSamples ?? Math.round(AUDIO_INTEL_SR * 0.075), Math.floor(srcLen / 4));
  const minSlice = Math.max(cf * 2 + 128, Math.floor(srcLen * 0.42));
  const maxSlice = Math.max(minSlice + 64, Math.floor(srcLen * 0.88));
  let pos = 0;
  let step = 0;
  // Deterministic non-periodic sequence via Weyl golden-ratio quasirandom offsets.
  const phi = 0.6180339887498949;
  while (pos < targetSamples) {
    const u1 = ((step * phi) % 1);
    const u2 = (((step + 3) * 0.7548776662466927) % 1);
    const sliceLen = Math.min(srcLen, Math.round(minSlice + u1 * (maxSlice - minSlice)));
    const maxOff = Math.max(0, srcLen - sliceLen);
    const off = Math.floor(u2 * (maxOff + 1));
    const reverseRead = step % 3 === 2; // gentle mirror read on every 3rd slice further breaks periodicity
    const writeStart = step === 0 ? 0 : Math.max(0, pos - cf);
    const avail = Math.min(sliceLen, targetSamples - writeStart);
    for (let i = 0; i < avail; i++) {
      const idx = reverseRead ? off + sliceLen - 1 - i : off + i;
      const wIn = step > 0 && i < cf ? 0.5 * (1 - Math.cos((Math.PI * i) / cf)) : 1;
      const wOut = step > 0 && i < cf ? 1 - wIn : 1;
      for (let c = 0; c < chCount; c++) {
        const s = clean[c]![idx]! * gain;
        out[c]![writeStart + i] = step > 0 && i < cf ? out[c]![writeStart + i]! * wOut + s * wIn : s;
      }
    }
    pos = writeStart + avail;
    step++;
    if (avail <= cf) break;
  }

  // Edge fade-in/out (25 ms) so bed joins cleanly.
  const edge = Math.min(Math.round(AUDIO_INTEL_SR * 0.025), Math.floor(targetSamples / 8));
  for (let i = 0; i < edge; i++) {
    const w = i / Math.max(1, edge);
    for (let c = 0; c < chCount; c++) {
      out[c]![i] = out[c]![i]! * w;
      out[c]![targetSamples - 1 - i] = out[c]![targetSamples - 1 - i]! * w;
    }
  }

  // Estimate maximum normalized autocorrelation at source-slice lags (> 0.2 s) to verify non-periodicity.
  let maxCorr = 0;
  const checkN = Math.min(out[0]!.length, AUDIO_INTEL_SR * 4);
  if (checkN > srcLen + 512) {
    let e0 = 0;
    for (let i = 0; i < checkN - srcLen; i += 4) e0 += out[0]![i]! * out[0]![i]!;
    if (e0 > 1e-12) {
      for (let lag = Math.round(0.2 * AUDIO_INTEL_SR); lag <= Math.min(srcLen, checkN - Math.round(0.3 * AUDIO_INTEL_SR)); lag += Math.round(0.05 * AUDIO_INTEL_SR)) {
        let ab = 0, ea = 0, eb = 0;
        const n = checkN - lag;
        for (let i = 0; i < n; i += 4) {
          const a = out[0]![i]!, b = out[0]![i + lag]!;
          ab += a * b; ea += a * a; eb += b * b;
        }
        const c = Math.abs(ab) / Math.sqrt(Math.max(1e-12, ea * eb));
        if (c > maxCorr) maxCorr = c;
      }
    }
  }
  return { channels: out, periodicityScore: r3(maxCorr), gainDb: r2(gainDb) };
}

/** Extract authentic room tone from the best candidate and write a seamless WAV bed. */
export async function extractSourceRoomTone(
  ffmpeg: string,
  candidate: { file: string; t0: number; t1: number; sourceId?: string; confidence: number; floorDb: number },
  outWav: string,
  opts: { targetDuration?: number; targetDb?: number; signal?: AbortSignal } = {},
): Promise<{ ok: boolean; file?: string; duration?: number; floorDb?: number; periodicityScore?: number; confidence: number; reason?: string }> {
  if (candidate.confidence < 0.5 || candidate.t1 - candidate.t0 < 0.35) {
    return { ok: false, confidence: candidate.confidence, reason: 'room-tone candidate below confidence or duration threshold; abstained' };
  }
  const chs = await decodePcm48(ffmpeg, candidate.file, { channels: 2, start: candidate.t0, duration: candidate.t1 - candidate.t0, signal: opts.signal });
  const targetDur = Math.max(candidate.t1 - candidate.t0, opts.targetDuration ?? 8);
  const built = buildNonPeriodicRoomTone(chs, Math.round(targetDur * AUDIO_INTEL_SR), { targetDb: opts.targetDb });
  await writeFloatWav(outWav, built.channels, AUDIO_INTEL_SR);
  return {
    ok: true,
    file: outWav,
    duration: r3(targetDur),
    floorDb: r2(candidate.floorDb + built.gainDb),
    periodicityScore: built.periodicityScore,
    confidence: candidate.confidence,
  };
}

export interface DenoiseOptions {
  /** Denoising strength 0..1 (0 = off; 0.25-0.55 conservative recommended). */
  strength: number;
  /** Optional pre-profiled 513-bin noise PSD from speech-free intervals. */
  noisePsd?: ArrayLike<number>;
  /** Protected speech spans (seconds, buffer-relative). */
  speechSpans?: { t0: number; t1: number }[];
  /** Protected breathing spans (seconds, buffer-relative). */
  breathingSpans?: { t0: number; t1: number }[];
  /** Protected transient instants (seconds, buffer-relative). */
  transientTimes?: number[];
  /** Skip if SNR is already cleanly high unless forced. */
  force?: boolean;
}

export interface DenoiseResult {
  channels: Float32Array[];
  applied: boolean;
  reason: string;
  metrics: {
    noiseReductionDb: number;
    speechLevelDeltaDb: number;
    speechSpectralDistortionDb: number;
    transientCrestRetention: number;
    peakDbfs: number;
    clippedSamples: number;
  };
}

/**
 * Adaptive spectral noise reduction (Ephraim-Malah decision-directed Wiener with speech, breath &
 * transient protection). Prevents metallic musical noise, pumping, and breath chopping.
 */
export function denoisePcmBuffers(channels: Float32Array[], opts: DenoiseOptions): DenoiseResult {
  const strength = clamp(opts.strength, 0, 1);
  const len = channels[0]?.length ?? 0;
  const passthrough = (reason: string): DenoiseResult => ({
    channels: channels.map((c) => Float32Array.from(c)),
    applied: false,
    reason,
    metrics: { noiseReductionDb: 0, speechLevelDeltaDb: 0, speechSpectralDistortionDb: 0, transientCrestRetention: 1, peakDbfs: -90, clippedSamples: 0 },
  });
  if (!len || strength <= 0.01) return passthrough('denoise strength is 0');
  if (len < FFT_N) return passthrough('clip shorter than 1 STFT window');

  const dt = HOP / AUDIO_INTEL_SR;
  const numFrames = Math.floor((len - FFT_N) / HOP) + 1;

  // Build speech, breath, and transient frame protection flags.
  const spMask = new Uint8Array(numFrames);
  const brMask = new Uint8Array(numFrames);
  const trMask = new Uint8Array(numFrames);
  for (const s of opts.speechSpans ?? []) {
    const f0 = Math.max(0, Math.floor((s.t0 - 0.04) / dt));
    const f1 = Math.min(numFrames - 1, Math.ceil((s.t1 + 0.04) / dt));
    for (let f = f0; f <= f1; f++) spMask[f] = 1;
  }
  for (const s of opts.breathingSpans ?? []) {
    const f0 = Math.max(0, Math.floor(s.t0 / dt));
    const f1 = Math.min(numFrames - 1, Math.ceil(s.t1 / dt));
    for (let f = f0; f <= f1; f++) brMask[f] = 1;
  }
  for (const t of opts.transientTimes ?? []) {
    const f = Math.round(t / dt);
    for (let k = Math.max(0, f - 1); k <= Math.min(numFrames - 1, f + 2); k++) trMask[k] = 1;
  }

  // If no explicit noisePsd supplied, estimate from quietest 15% frames of ch0.
  const baseNoise = new Float32Array(BINS);
  if (opts.noisePsd && opts.noisePsd.length >= BINS) {
    for (let k = 0; k < BINS; k++) baseNoise[k] = Math.max(1e-15, opts.noisePsd[k]!);
  } else {
    const re0 = new Float32Array(FFT_N), im0 = new Float32Array(FFT_N);
    const framesE: { f: number; e: number }[] = [];
    for (let f = 0; f < numFrames; f++) {
      let e = 0;
      const off = f * HOP;
      for (let i = 0; i < FFT_N; i++) { const v = channels[0]![off + i]!; e += v * v; }
      framesE.push({ f, e });
    }
    framesE.sort((a, b) => a.e - b.e);
    const take = framesE.slice(0, Math.max(4, Math.floor(framesE.length * 0.15)));
    for (const item of take) {
      const off = item.f * HOP;
      for (let i = 0; i < FFT_N; i++) { re0[i] = channels[0]![off + i]! * SQRT_HANN[i]!; im0[i] = 0; }
      fft1024(re0, im0);
      for (let k = 1; k < BINS; k++) baseNoise[k] = baseNoise[k]! + (re0[k]! * re0[k]! + im0[k]! * im0[k]!) / FFT_N / take.length;
    }
  }

  // Check if audio is already essentially digital silence / clean studio; avoid pointless processing unless forced.
  let noiseTot = 0;
  for (let k = 1; k < BINS; k++) noiseTot += baseNoise[k]!;
  if (!opts.force && dbOf(noiseTot / BINS) <= -86) return passthrough('noise floor is digital silence; skipped');

  // Conservative spectral floor & frequency-dependent oversubtraction.
  const globalFloor = clamp(0.42 - strength * 0.27, 0.14, 0.48); // min gain >= -17 dB at max strength
  const outChannels = channels.map(() => new Float32Array(len));

  // Track metrics on channel 0.
  let noisePwrBefore = 0, noisePwrAfter = 0, noiseCount = 0;
  let speechPwrBefore = 0, speechPwrAfter = 0, speechCount = 0;
  let lsdSum = 0, lsdCount = 0;

  for (let chIdx = 0; chIdx < channels.length; chIdx++) {
    const src = channels[chIdx]!;
    const dst = outChannels[chIdx]!;
    const normAcc = new Float32Array(len);
    const re = new Float32Array(FFT_N);
    const im = new Float32Array(FFT_N);
    const noiseEst = Float32Array.from(baseNoise);
    const prevHatPwr = new Float32Array(BINS);
    const prevGain = new Float32Array(BINS).fill(1);
    const prevMag = new Float32Array(BINS);

    for (let f = 0; f < numFrames; f++) {
      const off = f * HOP;
      for (let i = 0; i < FFT_N; i++) {
        re[i] = src[off + i]! * SQRT_HANN[i]!;
        im[i] = 0;
      }
      fft1024(re, im);

      // Frame-level speech / transient detection (works even without external word timestamps).
      let totP = 0, spP = 0, flx = 0, nP = 0;
      for (let k = 1; k < BINS; k++) {
        const p = (re[k]! * re[k]! + im[k]! * im[k]!) / FFT_N;
        const mag = Math.sqrt(p);
        totP += p;
        nP += noiseEst[k]!;
        const freq = binFreq(k);
        if (freq >= 150 && freq <= 3800) spP += p;
        if (f > 0) flx += Math.max(0, mag - prevMag[k]!);
        prevMag[k] = mag;
      }
      const frameSnr = totP / Math.max(1e-15, nP);
      const isSp = spMask[f] === 1 || (frameSnr > 4.5 && spP / Math.max(1e-15, totP) > 0.42);
      const isBr = brMask[f] === 1;
      const isTr = trMask[f] === 1 || (f > 0 && flx / Math.max(1e-6, Math.sqrt(totP) * 8) > 0.22 && frameSnr > 3);

      // Slow upward/downward adaptation ONLY on non-speech, non-transient frames.
      if (!isSp && !isTr && !isBr && frameSnr < 3.2) {
        for (let k = 1; k < BINS; k++) {
          const p = (re[k]! * re[k]! + im[k]! * im[k]!) / FFT_N;
          noiseEst[k] = 0.97 * noiseEst[k]! + 0.03 * p;
        }
      }

      const alpha = 0.96; // Decision-directed smoothing (suppresses musical tones)
      let frameLogDiff = 0;
      let frameSpeechBins = 0;

      for (let k = 1; k < BINS; k++) {
        const p = (re[k]! * re[k]! + im[k]! * im[k]!) / FFT_N;
        const nk = Math.max(1e-15, noiseEst[k]!);
        const gamma = p / nk;
        const xi = alpha * (prevHatPwr[k]! / nk) + (1 - alpha) * Math.max(gamma - 1, 0);
        const freq = binFreq(k);
        // Frequency-dependent oversubtraction: protect vocal fundamental/formants (140-3600 Hz).
        const bandScale = freq < 120 || freq > 4500 ? 1.25 : 0.72;
        const beta = 0.65 + strength * 1.15 * bandScale;
        const wiener = xi / (xi + beta);
        let floor = globalFloor;
        if (isSp) floor = Math.max(floor, 0.28);
        if (isBr) floor = Math.max(floor, 0.5);
        if (isTr) floor = Math.max(floor, 0.72);
        // In speech bands with positive local SNR, protect clean harmonic peaks from distortion.
        if (isSp && freq >= 140 && freq <= 3800 && gamma > 3.5) floor = Math.max(floor, clamp(0.7 + (gamma - 3.5) * 0.05, 0.7, 0.97));
        const rawG = clamp(wiener, floor, 1);
        // Asymmetric gain smoothing: fast attack protects speech onsets/consonants; slow release avoids musical pumping.
        const gSmooth = rawG > prevGain[k]! ? (isTr ? 0.08 : 0.18) : (isTr ? 0.35 : 0.72);
        const g = gSmooth * prevGain[k]! + (1 - gSmooth) * rawG;
        prevGain[k] = g;

        re[k] = re[k]! * g;
        im[k] = im[k]! * g;
        if (k < FFT_N / 2) {
          re[FFT_N - k] = re[k]!;
          im[FFT_N - k] = -im[k]!;
        }
        const outP = p * g * g;
        prevHatPwr[k] = outP;

        if (chIdx === 0 && isSp && freq >= 140 && freq <= 3800 && gamma > 3.5) {
          const ld = Math.abs(dbOf(outP) - dbOf(p));
          frameLogDiff += ld * ld;
          frameSpeechBins++;
        }
      }
      re[0] = 0; im[0] = 0; // Remove DC

      if (chIdx === 0) {
        let outTot = 0;
        for (let k = 1; k < BINS; k++) outTot += prevHatPwr[k]!;
        if (isSp && frameSpeechBins > 0) {
          speechPwrBefore += totP;
          speechPwrAfter += outTot;
          speechCount++;
          lsdSum += Math.sqrt(frameLogDiff / frameSpeechBins);
          lsdCount++;
        } else if (!isBr && !isTr) {
          noisePwrBefore += totP;
          noisePwrAfter += outTot;
          noiseCount++;
        }
      }

      ifft1024(re, im);
      for (let i = 0; i < FFT_N; i++) {
        const w = SQRT_HANN[i]!;
        dst[off + i] = dst[off + i]! + clamp(re[i]! * w, -1.5, 1.5);
        normAcc[off + i] = normAcc[off + i]! + w * w;
      }
    }

    // Normalize WOLA edges and copy untouched tail samples cleanly.
    const tailStart = (numFrames - 1) * HOP + FFT_N;
    for (let i = 0; i < tailStart; i++) {
      const n = normAcc[i]!;
      dst[i] = n > 1e-6 ? clamp(dst[i]! / n, -0.99, 0.99) : src[i]!;
    }
    for (let i = tailStart; i < len; i++) dst[i] = src[i]!;
  }

  let peakAbs = 0, clipped = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(outChannels[0]![i]!);
    if (a > peakAbs) peakAbs = a;
    if (a >= 0.988) clipped++;
  }
  // Transient crest check on first transient (if any).
  let crestRet = 1;
  if (opts.transientTimes?.length) {
    const t = opts.transientTimes[0]!;
    const i0 = Math.max(0, Math.floor((t - 0.02) * AUDIO_INTEL_SR));
    const i1 = Math.min(len, Math.ceil((t + 0.04) * AUDIO_INTEL_SR));
    const crestOf = (buf: Float32Array) => {
      let pk = 0, sq = 0;
      for (let i = i0; i < i1; i++) { const a = Math.abs(buf[i]!); if (a > pk) pk = a; sq += a * a; }
      return pk / Math.sqrt(Math.max(1e-12, sq / Math.max(1, i1 - i0)));
    };
    const c0 = crestOf(channels[0]!), c1 = crestOf(outChannels[0]!);
    if (c0 > 1) crestRet = r3(clamp(c1 / c0, 0, 1.5));
  }

  const noiseReductionDb = noiseCount ? r2(Math.max(0, dbOf(noisePwrBefore / noiseCount) - dbOf(noisePwrAfter / noiseCount))) : 0;
  const speechLevelDeltaDb = speechCount ? r2(dbOf(speechPwrAfter / speechCount) - dbOf(speechPwrBefore / speechCount)) : 0;
  const speechSpectralDistortionDb = lsdCount ? r2(lsdSum / lsdCount) : 0;

  return {
    channels: outChannels,
    applied: true,
    reason: `adaptive STFT spectral denoise (strength ${strength}): -${noiseReductionDb} dB noise, ${speechLevelDeltaDb} dB speech delta, ${speechSpectralDistortionDb} dB speech LSD`,
    metrics: {
      noiseReductionDb,
      speechLevelDeltaDb,
      speechSpectralDistortionDb,
      transientCrestRetention: crestRet,
      peakDbfs: r2(20 * Math.log10(Math.max(1e-6, peakAbs))),
      clippedSamples: clipped,
    },
  };
}

/** Decode a source range, apply adaptive spectral denoising, and write a 32-bit float stereo WAV stem. */
export async function denoiseAudioFile(
  ffmpeg: string,
  file: string,
  outWav: string,
  opts: DenoiseOptions & { start?: number; duration?: number; signal?: AbortSignal },
): Promise<DenoiseResult> {
  const chs = await decodePcm48(ffmpeg, file, { channels: 2, start: opts.start, duration: opts.duration, signal: opts.signal });
  const res = denoisePcmBuffers(chs, opts);
  await writeFloatWav(outWav, res.channels, AUDIO_INTEL_SR);
  return res;
}

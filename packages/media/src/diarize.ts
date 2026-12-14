/**
 * FRAME Phase 19 — Local Speaker Diarization Intelligence (#173).
 *
 * Strictly optional, pinned local neural diarization (`pyannote-segmentation-3-0` MIT +
 * `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced` Apache-2.0 via `sherpa_onnx`).
 *
 * Design principles:
 *  - Anonymous speaker labels only (`SPEAKER_00`, `SPEAKER_01`, ...): never confuses diarization
 *    with real-person biometric identification.
 *  - Never fakes pause splitting as diarization when neural models/runtime are unavailable.
 *  - Reconciles acoustic diarization with visual `activeSpeakers` tracks and surfaces
 *    conflicts explicitly with lowered confidence instead of silently guessing.
 */
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, runBinary } from './exec.ts';
import { PICTURE_CLOCK } from './ffmpeg.ts';

export interface VisualSpeakersSummary {
  abstained?: boolean | string;
  coverage?: number;
  reason?: string;
  segments: { t0: number; t1: number; track?: string | number; speaker?: string | number; confidence: number }[];
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PY_DIARIZE = path.resolve(HERE, '..', 'py', 'diarize.py');

export const DIARIZE_MODELS = {
  seg: {
    id: 'diarize-seg',
    dir: 'sherpa-onnx-pyannote-segmentation-3-0',
    file: 'model.onnx',
    int8File: 'model.int8.onnx',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-segmentation-models/sherpa-onnx-pyannote-segmentation-3-0.tar.bz2',
    archiveBytes: 6958444,
    archiveSha256: '24615ee884c897d9d2ba09bb4d30da6bb1b15e685065962db5b02e76e4996488',
    bytes: 5992913,
    sha256: '220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079',
    int8Bytes: 1540506,
    int8Sha256: 'd582f4b4c6b48205de7e0643c57df0df5615a3c176189be3fc461e9d18827b5d',
    licence: 'MIT (pyannote/segmentation-3.0, CNRS)',
  },
  embed: {
    id: 'diarize-embed',
    dir: 'speaker-embeddings',
    file: '3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx',
    bytes: 28281165,
    sha256: '53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b',
    licence: 'Apache-2.0 (3D-Speaker CAM++ zh/en)',
  },
} as const;

export interface DiarizeSegment {
  t0: number;
  t1: number;
  speaker: string;
  confidence: number;
  overlap?: boolean;
}

export interface DiarizeTurn {
  t: number;
  from: string;
  to: string;
  gapSec: number;
}

export interface DiarizeOverlap {
  t0: number;
  t1: number;
  speakers: string[];
}

export interface DiarizeSpeakerSummary {
  id: string;
  totalSec: number;
  turns: number;
  meanConfidence: number;
}

export interface DiarizationResult {
  schema: 'frame.diarization/1';
  ok: boolean;
  status: 'ok' | 'unavailable';
  engine?: string;
  duration: number;
  speakerCount: number;
  speakers: DiarizeSpeakerSummary[];
  segments: DiarizeSegment[];
  turns: DiarizeTurn[];
  overlaps: DiarizeOverlap[];
  confidence: number;
  abstained: boolean;
  reason?: string;
}

export interface EmbeddingWindow {
  t0: number;
  t1: number;
  embedding: number[];
  snrDb?: number;
  overlap?: boolean;
}

export interface AvSpeakerSegment {
  t0: number;
  t1: number;
  audioSpeaker: string;
  visualTrack?: string;
  offscreen: boolean;
  conflict?: boolean;
  confidence: number;
  reason: string;
}

export interface AvReconciliationResult {
  mapping: Record<string, string | undefined>;
  segments: AvSpeakerSegment[];
  conflicts: { t0: number; t1: number; audioSpeaker: string; visualTrack: string; reason: string }[];
  abstained: boolean;
  uncertainty: string[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const labelOf = (idx: number) => `SPEAKER_${String(idx).padStart(2, '0')}`;

function speechHomeDir(): string {
  const home = process.env.FRAME_HOME ?? path.join(os.homedir(), '.cache', 'frame');
  return path.join(home, 'speech');
}

async function fileSha256(p: string): Promise<string> {
  return createHash('sha256').update(await fsp.readFile(p)).digest('hex');
}

/** Check local diarization availability cleanly without making network calls. */
export async function diarizeAvailability(): Promise<{
  ok: boolean;
  python?: string;
  segModel?: string;
  embedModel?: string;
  reason?: string;
}> {
  const sDir = speechHomeDir();
  const segFloat = path.join(sDir, DIARIZE_MODELS.seg.dir, DIARIZE_MODELS.seg.file);
  const segInt8 = path.join(sDir, DIARIZE_MODELS.seg.dir, DIARIZE_MODELS.seg.int8File);
  const embedPath = path.join(sDir, DIARIZE_MODELS.embed.file);

  let segModel: string | undefined;
  for (const [cand, hash] of [[segFloat, DIARIZE_MODELS.seg.sha256], [segInt8, DIARIZE_MODELS.seg.int8Sha256]] as const) {
    try {
      await fsp.access(cand);
      if ((await fileSha256(cand)) === hash) { segModel = cand; break; }
    } catch { /* missing or corrupt */ }
  }
  if (!segModel) {
    return {
      ok: false,
      reason: `missing pinned ${DIARIZE_MODELS.seg.dir} model (run frame setup --only diarize-seg --confirm)`,
    };
  }
  let embedOk = false;
  try {
    await fsp.access(embedPath);
    embedOk = (await fileSha256(embedPath)) === DIARIZE_MODELS.embed.sha256;
  } catch { /* absent */ }
  if (!embedOk) {
    return {
      ok: false,
      reason: `missing or unverified ${DIARIZE_MODELS.embed.file} (run frame setup --only diarize-embed --confirm)`,
    };
  }

  const pyCandidates = [
    process.env.FRAME_PYTHON,
    path.join(path.dirname(sDir), 'py', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python3'),
    'python3',
    'python',
  ].filter(Boolean) as string[];
  for (const py of pyCandidates) {
    try {
      const r = await run(py, ['-c', 'import sherpa_onnx, numpy'], { timeoutMs: 20000 });
      if (r.code === 0) return { ok: true, python: py, segModel, embedModel: embedPath };
    } catch { /* next */ }
  }
  return { ok: false, reason: 'sherpa_onnx Python runtime not found (run frame setup --only sherpa-onnx)' };
}

function l2norm(v: number[]): number[] {
  let n = 0;
  for (const x of v) n += x * x;
  const inv = n > 1e-12 ? 1 / Math.sqrt(n) : 0;
  return v.map((x) => x * inv);
}

function cosSim(a: number[], b: number[]): number {
  let d = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) d += a[i]! * b[i]!;
  return clamp(d, -1, 1);
}

function meanVec(vecs: number[][]): number[] {
  const dim = vecs[0]?.length ?? 0;
  const out = new Array<number>(dim).fill(0);
  for (const v of vecs) for (let i = 0; i < dim; i++) out[i] = out[i]! + v[i]!;
  return l2norm(out);
}

/**
 * Pure TypeScript agglomerative cosine speaker clustering over segment/window embeddings.
 * Estimates speaker count automatically (or accepts `numSpeakers`), smooths micro-splits,
 * preserves short utterances >= 0.25 s, and yields calibrated confidence + anonymous labels.
 */
export function clusterSpeakerEmbeddings(
  windows: EmbeddingWindow[],
  duration: number,
  opts: { numSpeakers?: number; cosineThreshold?: number; minDurationOn?: number; engine?: string } = {},
): DiarizationResult {
  const minDur = opts.minDurationOn ?? 0.2;
  const valid = [...windows]
    .filter((w) => w.t1 - w.t0 >= minDur && w.embedding.length >= 4)
    .sort((a, b) => a.t0 - b.t0);
  if (!valid.length) {
    return {
      schema: 'frame.diarization/1',
      ok: true,
      status: 'ok',
      engine: opts.engine ?? 'embedding-agglomerative',
      duration: r3(duration),
      speakerCount: 0,
      speakers: [],
      segments: [],
      turns: [],
      overlaps: [],
      confidence: 0,
      abstained: true,
      reason: 'no speech windows >= minDurationOn with valid speaker embeddings',
    };
  }

  const norms = valid.map((w) => l2norm(w.embedding));
  let clusters: number[][] = valid.map((_, i) => [i]);
  const thr = opts.cosineThreshold ?? 0.62;
  const wantK = opts.numSpeakers && opts.numSpeakers > 0 ? opts.numSpeakers : undefined;

  const avgSim = (ca: number[], cb: number[]) => {
    let s = 0;
    for (const i of ca) for (const j of cb) s += cosSim(norms[i]!, norms[j]!);
    return s / (ca.length * cb.length);
  };

  while (clusters.length > 1) {
    if (wantK !== undefined && clusters.length <= wantK) break;
    let bi = -1, bj = -1, bestSim = -2;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const s = avgSim(clusters[i]!, clusters[j]!);
        if (s > bestSim) { bestSim = s; bi = i; bj = j; }
      }
    }
    if (bi < 0 || (wantK === undefined && bestSim < thr)) break;
    const merged = [...clusters[bi]!, ...clusters[bj]!];
    clusters = clusters.filter((_, k) => k !== bi && k !== bj);
    clusters.push(merged);
  }

  // Order clusters by earliest onset time for deterministic SPEAKER_00, SPEAKER_01...
  clusters.sort((a, b) => Math.min(...a.map((i) => valid[i]!.t0)) - Math.min(...b.map((i) => valid[i]!.t0)));
  const centroids = clusters.map((c) => meanVec(c.map((i) => norms[i]!)));
  const assign = new Array<number>(valid.length);
  clusters.forEach((c, ci) => c.forEach((wi) => { assign[wi] = ci; }));

  const rawSegs = valid.map((w, i) => {
    const ci = assign[i]!;
    const selfSim = cosSim(norms[i]!, centroids[ci]!);
    let secondSim = -1;
    for (let j = 0; j < centroids.length; j++) if (j !== ci) secondSim = Math.max(secondSim, cosSim(norms[i]!, centroids[j]!));
    const margin = centroids.length > 1 ? Math.max(0, selfSim - secondSim) : 0.45;
    const snrPenalty = w.snrDb !== undefined && w.snrDb < 8 ? 0.18 : 0;
    const conf = r3(clamp(0.45 * clamp(selfSim, 0, 1) + 0.55 * clamp(margin * 2.1, 0, 1) - snrPenalty, 0.1, 0.99));
    return { t0: w.t0, t1: w.t1, spIdx: ci, confidence: conf, ...(w.overlap && { overlap: true }) };
  });

  return finalizeDiarization(rawSegs, duration, { engine: opts.engine ?? 'embedding-agglomerative' });
}

/** Normalize raw indexed speaker segments into anonymous `frame.diarization/1` with turns, overlaps & summaries. */
export function finalizeDiarization(
  rawSegments: { t0: number; t1: number; spIdx: number; confidence?: number; overlap?: boolean }[],
  duration: number,
  opts: { engine?: string; rawOverlaps?: { t0: number; t1: number; speakers: number[] }[] } = {},
): DiarizationResult {
  const sorted = [...rawSegments].filter((s) => s.t1 > s.t0).sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);
  // First-appearance canonical anonymous relabelling
  const remap = new Map<number, string>();
  for (const s of sorted) {
    if (!remap.has(s.spIdx)) remap.set(s.spIdx, labelOf(remap.size));
  }

  // Merge immediately adjacent segments from the same speaker separated by <= 0.28s
  const merged: DiarizeSegment[] = [];
  for (const s of sorted) {
    const sp = remap.get(s.spIdx)!;
    const conf = r3(clamp(s.confidence ?? 0.85, 0.05, 0.99));
    const prev = merged.at(-1);
    if (prev && prev.speaker === sp && !prev.overlap && !s.overlap && s.t0 - prev.t1 <= 0.28) {
      const d1 = prev.t1 - prev.t0, d2 = s.t1 - s.t0;
      prev.confidence = r3((prev.confidence * d1 + conf * d2) / Math.max(1e-6, d1 + d2));
      prev.t1 = r3(Math.max(prev.t1, s.t1));
    } else {
      merged.push({ t0: r3(s.t0), t1: r3(s.t1), speaker: sp, confidence: conf, ...(s.overlap && { overlap: true }) });
    }
  }

  // Compute overlaps from intersecting segments of distinct speakers plus worker overlaps
  const overlaps: DiarizeOverlap[] = [];
  for (let i = 0; i < merged.length; i++) {
    const a = merged[i]!;
    for (let j = i + 1; j < merged.length; j++) {
      const b = merged[j]!;
      if (b.t0 >= a.t1) break;
      if (b.speaker !== a.speaker) {
        const t0 = r3(Math.max(a.t0, b.t0)), t1 = r3(Math.min(a.t1, b.t1));
        if (t1 - t0 >= 0.05) {
          a.overlap = true;
          b.overlap = true;
          overlaps.push({ t0, t1, speakers: [a.speaker, b.speaker].sort() });
        }
      }
    }
  }
  for (const ov of opts.rawOverlaps ?? []) {
    const mapped = [...new Set(ov.speakers.map((x) => remap.get(x)).filter((x): x is string => !!x))].sort();
    if (mapped.length >= 2 && !overlaps.some((x) => Math.abs(x.t0 - ov.t0) < 0.08)) {
      overlaps.push({ t0: r3(ov.t0), t1: r3(ov.t1), speakers: mapped });
    }
  }
  overlaps.sort((a, b) => a.t0 - b.t0);

  const turns: DiarizeTurn[] = [];
  for (let i = 1; i < merged.length; i++) {
    const prev = merged[i - 1]!, cur = merged[i]!;
    if (prev.speaker !== cur.speaker) {
      turns.push({ t: cur.t0, from: prev.speaker, to: cur.speaker, gapSec: r3(cur.t0 - prev.t1) });
    }
  }

  const spStats = new Map<string, { dur: number; turns: number; confSum: number }>();
  for (const s of merged) {
    const cur = spStats.get(s.speaker) ?? { dur: 0, turns: 0, confSum: 0 };
    const d = s.t1 - s.t0;
    cur.dur += d;
    cur.turns += 1;
    cur.confSum += s.confidence * d;
    spStats.set(s.speaker, cur);
  }
  const speakers: DiarizeSpeakerSummary[] = [...spStats.entries()]
    .map(([id, v]) => ({ id, totalSec: r3(v.dur), turns: v.turns, meanConfidence: r3(v.confSum / Math.max(1e-6, v.dur)) }))
    .sort((a, b) => b.totalSec - a.totalSec);

  const totDur = merged.reduce((s, x) => s + (x.t1 - x.t0), 0);
  const overallConf = totDur > 0 ? r3(merged.reduce((s, x) => s + x.confidence * (x.t1 - x.t0), 0) / totDur) : 0;
  const abstained = merged.length === 0 || overallConf < 0.42;

  return {
    schema: 'frame.diarization/1',
    ok: true,
    status: 'ok',
    ...(opts.engine && { engine: opts.engine }),
    duration: r3(duration),
    speakerCount: speakers.length,
    speakers,
    segments: merged,
    turns,
    overlaps,
    confidence: overallConf,
    abstained,
    ...(abstained && { reason: merged.length === 0 ? 'no speech segments recovered by diarization model' : `low diarization confidence (${overallConf} < 0.42)` }),
  };
}

/**
 * Run local neural speaker diarization on an audio/video file (or cluster supplied neural
 * embedding windows for deterministic validation). Abandons honestly rather than faking
 * pause-based splitting when local diarization models are unavailable.
 */
export async function diarizeAudio(
  ffmpeg: string,
  file: string,
  opts: {
    duration?: number;
    numSpeakers?: number;
    threshold?: number;
    minDurationOn?: number;
    minDurationOff?: number;
    precomputedEmbeddings?: EmbeddingWindow[];
    signal?: AbortSignal;
  } = {},
): Promise<DiarizationResult> {
  if (opts.precomputedEmbeddings) {
    return clusterSpeakerEmbeddings(opts.precomputedEmbeddings, opts.duration ?? 0, {
      numSpeakers: opts.numSpeakers,
      cosineThreshold: opts.threshold,
      minDurationOn: opts.minDurationOn,
      engine: 'precomputed-neural-embeddings',
    });
  }
  const av = await diarizeAvailability();
  if (!av.ok || !av.python || !av.segModel || !av.embedModel) {
    return {
      schema: 'frame.diarization/1',
      ok: false,
      status: 'unavailable',
      duration: r3(opts.duration ?? 0),
      speakerCount: 0,
      speakers: [],
      segments: [],
      turns: [],
      overlaps: [],
      confidence: 0,
      abstained: true,
      reason: av.reason ?? 'local diarization models unavailable',
    };
  }
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-diar-'));
  const wav = path.join(tmpDir, 'audio16k.wav');
  try {
    await runBinary(
      ffmpeg,
      ['-y', '-v', 'error', '-i', file, '-vn', '-af', PICTURE_CLOCK, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav],
      { maxBytes: 1 << 20, signal: opts.signal },
    );
    const pyArgs = [
      PY_DIARIZE,
      '--audio', wav,
      '--seg-model', av.segModel,
      '--embed-model', av.embedModel,
      '--num-speakers', String(opts.numSpeakers ?? -1),
      '--threshold', String(opts.threshold ?? 0.5),
      '--min-duration-on', String(opts.minDurationOn ?? 0.25),
      '--min-duration-off', String(opts.minDurationOff ?? 0.35),
    ];
    const r = await run(av.python, pyArgs, { timeoutMs: 300000, signal: opts.signal });
    const parsed = JSON.parse(r.stdout.trim() || '{}') as {
      ok?: boolean; error?: string; engine?: string;
      segments?: { start: number; end: number; speaker: number }[];
      overlaps?: { t0: number; t1: number; speakers: number[] }[];
    };
    if (!parsed.ok || !parsed.segments) {
      return {
        schema: 'frame.diarization/1',
        ok: false,
        status: 'unavailable',
        duration: r3(opts.duration ?? 0),
        speakerCount: 0,
        speakers: [],
        segments: [],
        turns: [],
        overlaps: [],
        confidence: 0,
        abstained: true,
        reason: parsed.error ?? 'diarization worker returned no segments',
      };
    }
    const maxT = parsed.segments.reduce((m, s) => Math.max(m, s.end), opts.duration ?? 0);
    return finalizeDiarization(
      parsed.segments.map((s) => ({ t0: s.start, t1: s.end, spIdx: s.speaker, confidence: 0.88 })),
      maxT,
      { engine: parsed.engine ?? 'sherpa-onnx-pyannote', rawOverlaps: parsed.overlaps },
    );
  } catch (e) {
    return {
      schema: 'frame.diarization/1',
      ok: false,
      status: 'unavailable',
      duration: r3(opts.duration ?? 0),
      speakerCount: 0,
      speakers: [],
      segments: [],
      turns: [],
      overlaps: [],
      confidence: 0,
      abstained: true,
      reason: `diarization failed: ${(e as Error).message.slice(0, 160)}`,
    };
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Align ASR words with diarization speaker labels (`SPEAKER_00`, ...).
 * Smooths isolated single-word micro-flips surrounded by identical speaker labels unless
 * overlapping speech explicitly backs them.
 */
export function assignSpeakersToWords<T extends { w: string; s: number; e: number }>(
  words: T[],
  diarization: DiarizationResult,
  opts: { minConfidence?: number } = {},
): (T & { speaker?: string; overlap?: boolean })[] {
  if (!diarization.ok || diarization.abstained || !diarization.segments.length) return words.map((w) => ({ ...w }));
  const minC = opts.minConfidence ?? 0.42;
  const matchedSegDur = new Array<number>(words.length).fill(0);
  const out: (T & { speaker?: string; overlap?: boolean })[] = words.map((w, wi) => {
    const scores = new Map<string, number>();
    let overlapping = false;
    let bestSegDur = 0;
    for (const seg of diarization.segments) {
      if (seg.confidence < minC) continue;
      const ov = Math.min(w.e, seg.t1) - Math.max(w.s, seg.t0);
      if (ov > 0.02) {
        scores.set(seg.speaker, (scores.get(seg.speaker) ?? 0) + ov * seg.confidence);
        if (seg.t1 - seg.t0 > bestSegDur) bestSegDur = seg.t1 - seg.t0;
        if (seg.overlap) overlapping = true;
      }
    }
    matchedSegDur[wi] = bestSegDur;
    if (!scores.size) {
      // Nearest neighbor within 0.25s for rapid short interjections at boundary edges
      const mid = (w.s + w.e) / 2;
      let bestSp: string | undefined;
      let bestDist = 0.25;
      for (const seg of diarization.segments) {
        if (seg.confidence < minC) continue;
        const d = mid < seg.t0 ? seg.t0 - mid : mid > seg.t1 ? mid - seg.t1 : 0;
        if (d < bestDist) { bestDist = d; bestSp = seg.speaker; matchedSegDur[wi] = seg.t1 - seg.t0; }
      }
      return bestSp ? { ...w, speaker: bestSp } : { ...w };
    }
    const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
    return { ...w, speaker: ranked[0]![0], ...(overlapping && ranked.length >= 2 && { overlap: true }) };
  });

  // Smooth ONLY sub-180ms ambiguous edge fragments surrounded by the same speaker when no >=0.25s turn supports them.
  for (let i = 1; i < out.length - 1; i++) {
    const prev = out[i - 1]!, cur = out[i]!, next = out[i + 1]!;
    if (
      prev.speaker && prev.speaker === next.speaker &&
      cur.speaker && cur.speaker !== prev.speaker &&
      cur.e - cur.s < 0.18 && (matchedSegDur[i] ?? 0) < 0.25 && !cur.overlap
    ) {
      cur.speaker = prev.speaker;
    }
  }
  return out;
}

/**
 * Reconcile acoustic speaker diarization turns with visual active-speaker face tracks.
 * Associates visual tracks (`track:0`, `track:face-0`) with anonymous speakers (`SPEAKER_00`),
 * identifies off-screen narration, and explicitly flags audio-visual conflicts instead of guessing.
 */
export function reconcileAudioVisualSpeakers(
  diarization: DiarizationResult,
  visual?: VisualSpeakersSummary,
): AvReconciliationResult {
  const uncertainty: string[] = [];
  if (!diarization.ok || diarization.abstained || !diarization.segments.length) {
    return {
      mapping: {},
      segments: [],
      conflicts: [],
      abstained: true,
      uncertainty: [diarization.reason ?? 'acoustic diarization abstained; AV reconciliation skipped'],
    };
  }
  const trackIdOf = (raw?: string | number) => {
    if (raw === undefined) return undefined;
    const s = String(raw);
    return s.startsWith('track:') ? s : `track:${s}`;
  };
  const abstainedVis = Boolean(visual?.abstained);
  const abstainedReason = typeof visual?.abstained === 'string' ? visual.abstained : visual?.reason;
  const visSegs = visual && !abstainedVis ? visual.segments : [];
  if (!visSegs.length) {
    return {
      mapping: {},
      segments: diarization.segments.map((s) => ({
        t0: s.t0, t1: s.t1, audioSpeaker: s.speaker, offscreen: true, confidence: s.confidence,
        reason: abstainedVis ? `visual active-speaker abstained (${abstainedReason ?? 'low confidence'}); acoustic speaker only` : 'no visual face-mouth tracks available',
      })),
      conflicts: [],
      abstained: false,
      uncertainty: abstainedReason ? [abstainedReason] : ['no visual speaker tracks; segments marked off-screen/acoustic-only'],
    };
  }

  // Build affinity matrix: co-occurrence duration between acoustic speaker & visual track id
  const affinity = new Map<string, Map<string, number>>();
  for (const a of diarization.segments) {
    for (const v of visSegs) {
      const ov = Math.min(a.t1, v.t1) - Math.max(a.t0, v.t0);
      const key = trackIdOf(v.track ?? v.speaker);
      if (ov <= 0.1 || !key) continue;
      const m = affinity.get(a.speaker) ?? affinity.set(a.speaker, new Map()).get(a.speaker)!;
      m.set(key, (m.get(key) ?? 0) + ov * a.confidence * v.confidence);
    }
  }

  // Greedy 1-to-1 anchor mapping when affinity strongly supports a track
  const pairs: { sp: string; vt: string; score: number }[] = [];
  for (const [sp, m] of affinity) for (const [vt, score] of m) pairs.push({ sp, vt, score });
  pairs.sort((a, b) => b.score - a.score);
  const mapping: Record<string, string | undefined> = {};
  const usedTracks = new Set<string>();
  for (const p of pairs) {
    if (!mapping[p.sp] && !usedTracks.has(p.vt) && p.score >= 0.35) {
      mapping[p.sp] = p.vt;
      usedTracks.add(p.vt);
    }
  }

  const conflicts: AvReconciliationResult['conflicts'] = [];
  const segments: AvSpeakerSegment[] = diarization.segments.map((a) => {
    const overlappingVis = visSegs
      .map((v) => ({ v, vt: trackIdOf(v.track ?? v.speaker), ov: Math.min(a.t1, v.t1) - Math.max(a.t0, v.t0) }))
      .filter((x) => x.ov > 0.1 && x.vt)
      .sort((x, y) => y.ov - x.ov);
    const topVis = overlappingVis[0];
    const visTrack = topVis?.vt;
    const expectedTrack = mapping[a.speaker];
    const conflict = !!(visTrack && expectedTrack && visTrack !== expectedTrack && !a.overlap);
    if (conflict && topVis && visTrack) {
      conflicts.push({
        t0: a.t0,
        t1: a.t1,
        audioSpeaker: a.speaker,
        visualTrack: visTrack,
        reason: `acoustic model assigns ${a.speaker} (expected ${expectedTrack}) while lip motion favours ${visTrack}`,
      });
    }
    const offscreen = !visTrack;
    const conf = conflict ? r3(a.confidence * 0.5) : offscreen ? r3(a.confidence * 0.82) : r3((a.confidence + (topVis?.v.confidence ?? a.confidence)) / 2);
    return {
      t0: a.t0,
      t1: a.t1,
      audioSpeaker: a.speaker,
      ...(visTrack && { visualTrack: visTrack }),
      offscreen,
      ...(conflict && { conflict: true }),
      confidence: conf,
      reason: conflict
        ? `conflict: acoustic ${a.speaker} vs visual ${visTrack}`
        : offscreen
          ? `off-screen / B-roll narration by ${a.speaker}`
          : `${a.speaker} matched visually to ${visTrack}`,
    };
  });

  if (conflicts.length) uncertainty.push(`${conflicts.length} audio-visual speaker conflict(s) detected; reframing/cuts should avoid confident single-face claims there`);
  return { mapping, segments, conflicts, abstained: false, uncertainty };
}

/**
 * Evaluate Diarization Error Rate (DER) with optimal 1-to-1 anonymous speaker label mapping:
 * DER = (missedSpeech + falseAlarm + speakerConfusion) / totalReferenceSpeech.
 */
export function computeDiarizationErrorRate(
  hypothesis: { t0: number; t1: number; speaker: string }[],
  reference: { t0: number; t1: number; speaker: string }[],
): { der: number; missRate: number; falseAlarmRate: number; speakerConfusionRate: number; speakerCountError: number } {
  const ptsSet = new Set<number>();
  for (const s of [...hypothesis, ...reference]) { ptsSet.add(s.t0); ptsSet.add(s.t1); }
  const pts = [...ptsSet].sort((a, b) => a - b);

  let refDur = 0, miss = 0, fa = 0;
  const coMat = new Map<string, Map<string, number>>();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!, b = pts[i + 1]!, d = b - a;
    if (d <= 1e-6) continue;
    const mid = (a + b) / 2;
    const refs = reference.filter((r) => r.t0 <= mid && r.t1 >= mid).map((r) => r.speaker);
    const hyps = hypothesis.filter((h) => h.t0 <= mid && h.t1 >= mid).map((h) => h.speaker);
    refDur += refs.length * d;
    if (refs.length > hyps.length) miss += (refs.length - hyps.length) * d;
    if (hyps.length > refs.length) fa += (hyps.length - refs.length) * d;
    if (refs.length && hyps.length) {
      for (const r of refs) {
        const m = coMat.get(r) ?? coMat.set(r, new Map()).get(r)!;
        for (const h of hyps) m.set(h, (m.get(h) ?? 0) + d / Math.max(refs.length, hyps.length));
      }
    }
  }

  // Optimal permutation over speaker IDs (up to ~8 speakers: backtracking exact solver)
  const refSp = [...new Set(reference.map((r) => r.speaker))];
  const hypSp = [...new Set(hypothesis.map((h) => h.speaker))];
  let bestMatched = 0;
  const usedHyp = new Set<string>();
  const search = (ri: number, acc: number) => {
    if (ri >= refSp.length) { if (acc > bestMatched) bestMatched = acc; return; }
    const r = refSp[ri]!;
    const row = coMat.get(r);
    search(ri + 1, acc); // allow unmapped
    if (row) {
      for (const h of hypSp) {
        if (usedHyp.has(h)) continue;
        usedHyp.add(h);
        search(ri + 1, acc + (row.get(h) ?? 0));
        usedHyp.delete(h);
      }
    }
  };
  search(0, 0);

  // Evaluate speaker confusion = min(ref, hyp) co-occurring duration minus matched duration
  let bothDur = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!, b = pts[i + 1]!, d = b - a;
    if (d <= 1e-6) continue;
    const mid = (a + b) / 2;
    const rn = reference.filter((r) => r.t0 <= mid && r.t1 >= mid).length;
    const hn = hypothesis.filter((h) => h.t0 <= mid && h.t1 >= mid).length;
    bothDur += Math.min(rn, hn) * d;
  }
  const confusion = Math.max(0, bothDur - bestMatched);
  const denom = Math.max(1e-6, refDur);
  return {
    der: r3((miss + fa + confusion) / denom),
    missRate: r3(miss / denom),
    falseAlarmRate: r3(fa / denom),
    speakerConfusionRate: r3(confusion / denom),
    speakerCountError: Math.abs(hypSp.length - refSp.length),
  };
}

/**
 * Where speech actually is, measured from the audio (energy above the clip's own noise floor), on the same corrected clock the renderer
 * uses (`aresample=async=1:first_pts=0`, which fills the ~0.3 s gap chat-app clips can carry at the start).
 *
 * Why: transcripts are not ground truth. Imported or interpolated word times (and some ASR timestamps, especially a clip's first
 * words) can sit seconds away from the voice. An edit built on them opens on dead air, shows captions before the words are said, and
 * lands graphics early. `alignAudit` reports the damage before anything is rendered, and `leadTrim` says where the first word starts.
 */
import { pcm } from './sync.ts';

export interface SpeechSpan { s: number; e: number }
export interface SpeechMap { dur: number; spans: SpeechSpan[]; floorDb: number; thresholdDb: number; leadTrim: number; tailTrim: number }

const HOP = 0.05;

/** Pure: spans from a mono signal. Threshold = the higher of (noise floor + `above` dB) and (voice level - 28 dB). */
export function speechFromSamples(x: Float32Array, rate: number, o: { above?: number; minGap?: number; minSpan?: number } = {}): SpeechMap {
  const n = Math.floor(x.length / (rate * HOP)), step = Math.round(rate * HOP);
  const db: number[] = [];
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * step; j < (i + 1) * step; j++) sum += x[j]! * x[j]!;
    db.push(10 * Math.log10(sum / step + 1e-12));
  }
  const sorted = [...db].sort((a, b) => a - b);
  const floorDb = sorted[Math.floor(sorted.length * 0.1)] ?? -80;
  const peak = sorted[Math.floor(sorted.length * 0.95)] ?? floorDb;
  const thresholdDb = Math.min(Math.max(floorDb + (o.above ?? 12), peak - 28), peak - 8); // a very clean room has a floor near -80 dB: relate to the voice level too
  const raw: SpeechSpan[] = [];
  let s = -1;
  db.forEach((v, i) => { if (v > thresholdDb) { if (s < 0) s = i; } else if (s >= 0) { raw.push({ s: s * HOP, e: i * HOP }); s = -1; } });
  if (s >= 0) raw.push({ s: s * HOP, e: n * HOP });
  const gap = o.minGap ?? 0.25, minSpan = o.minSpan ?? 0.3; // a 0.2 s blip (breath, mic tap, door) is not speech
  const spans: SpeechSpan[] = [];
  for (const g of raw) {
    const last = spans[spans.length - 1];
    if (last && g.s - last.e < gap) last.e = g.e; else spans.push({ ...g });
  }
  const kept = spans.filter((g) => g.e - g.s >= minSpan).map((g) => ({ s: +g.s.toFixed(2), e: +g.e.toFixed(2) }));
  const dur = x.length / rate;
  return { dur: +dur.toFixed(2), spans: kept, floorDb: +floorDb.toFixed(1), thresholdDb: +thresholdDb.toFixed(1), leadTrim: kept[0]?.s ?? 0, tailTrim: kept.length ? +(dur - kept[kept.length - 1]!.e).toFixed(2) : 0 };
}

export async function speechMap(ffmpegBin: string, file: string, o: Parameters<typeof speechFromSamples>[2] = {}): Promise<SpeechMap> {
  const rate = 8000;
  return speechFromSamples(await pcm(ffmpegBin, file, 1800, 0), rate, o);
}

export interface AlignAudit {
  words: number;
  /** Words whose start falls in silence (more than `slack` before the nearest speech). */
  early: { w: string; at: number; speechAt: number }[];
  /** Median signed offset (s) from each early word to the speech it should belong to: negative = words are earlier than the voice. */
  medianOffset: number;
  /** What to do. */
  verdict: 'ok' | 'words-before-voice' | 'unmeasured';
  note: string;
}

/** Are word times plausible against measured speech? Flags a transcript that places words on dead air. */
export function alignAudit(words: { w: string; s: number; e: number }[], map: SpeechMap, slack = 0.3): AlignAudit {
  if (!words.length || !map.spans.length) return { words: words.length, early: [], medianOffset: 0, verdict: 'unmeasured', note: 'no words or no speech found' };
  const early: AlignAudit['early'] = [];
  const offs: number[] = [];
  for (const w of words) {
    const inside = map.spans.some((g) => w.s >= g.s - slack && w.s <= g.e + slack);
    if (inside) continue;
    const next = map.spans.find((g) => g.s > w.s);
    if (next) { early.push({ w: w.w, at: +w.s.toFixed(2), speechAt: next.s }); offs.push(w.s - next.s); }
  }
  offs.sort((a, b) => a - b);
  const medianOffset = offs.length ? +offs[Math.floor(offs.length / 2)]!.toFixed(2) : 0;
  const bad = early.length / words.length;
  return bad > 0.08
    ? { words: words.length, early: early.slice(0, 8), medianOffset, verdict: 'words-before-voice',
        note: `${early.length} of ${words.length} word times sit on silence (first speech at ${map.leadTrim}s). Re-time the transcript against the voice (word-level ASR, then check with this report) or trim the clip to start at ${Math.max(0, map.leadTrim - 0.15).toFixed(2)}s before placing captions or graphics.` }
    : { words: words.length, early: [], medianOffset: 0, verdict: 'ok', note: 'word times agree with the measured speech' };
}

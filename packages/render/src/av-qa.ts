/**
 * FRAME Inspector, audiovisual checks (Phase 14). Measured on the RENDERED output (decoded frames and audio):
 *
 *  - unintended-freeze (objective): the output holds an identical picture ≥ 1.2 s where the source moves and the edit
 *    asked for no freeze, image or held frame
 *  - abrupt-cut (advisory): a plain cut between very different brightness at a section change
 *  - transition-repetition / transition-density (advisory): the same transition three times running, or more than
 *    one visual transition per 10 s on average
 *  - cue-over-speech (advisory): a sound effect that lands on a spoken word in dense speech
 *  - loudness-inconsistent (advisory): sentence-level speech loudness in the output spreads by more than 8 dB
 *
 * Measurable defects are objective; craft judgements stay advisory. None of this is proof of creative quality.
 */
import { layout, resolveRef, type Timeline, type TlWord } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { runBinary } from '../../media/src/exec.ts';
import { audioEnvelope } from '../../media/src/speaker.ts';
import type { EditorialFinding } from './editorial-qa.ts';

const r2 = (x: number) => Math.round(x * 100) / 100;
const FW = 32, FH = 18, FPS = 10;

/** Decode the rendered video as tiny grey frames at 10 fps (cheap: 576 bytes per frame). */
export async function grayStream(ffmpeg: string, file: string, maxSeconds = 1800): Promise<Uint8Array[]> {
  const b = await runBinary(ffmpeg, ['-v', 'error', '-t', String(maxSeconds), '-i', file, '-an', '-vf', `fps=${FPS},scale=${FW}:${FH}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { maxBytes: FW * FH * FPS * maxSeconds + 64 }).catch(() => undefined);
  if (!b) return [];
  const out: Uint8Array[] = [];
  for (let o = 0; o + FW * FH <= b.length; o += FW * FH) out.push(new Uint8Array(b.buffer, b.byteOffset + o, FW * FH));
  return out;
}
const mad = (a: Uint8Array, b: Uint8Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i]! - b[i]!); return s / a.length; };
const mean = (a: Uint8Array) => a.reduce((s, v) => s + v, 0) / a.length;

/** Runs of (near-)identical frames, in seconds. */
export function frozenRuns(frames: Uint8Array[], minSec = 1.2, eps = 0.25): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 1; i <= frames.length; i++) {
    const still = i < frames.length && mad(frames[i]!, frames[i - 1]!) < eps;
    if (still && start < 0) start = i - 1;
    if (!still && start >= 0) { if ((i - start) / FPS >= minSec) out.push([r2(start / FPS), r2(i / FPS)]); start = -1; }
  }
  return out;
}

export async function avFindings(tl: Timeline, words: TlWord[], analyses: Map<string, FootageAnalysis>, o: { renderedPath?: string; ffmpeg?: string } = {}): Promise<EditorialFinding[]> {
  const out: EditorialFinding[] = [];
  const add = (f: Omit<EditorialFinding, 'severity'>) => out.push({ ...f, severity: f.class === 'objective' ? 'defect' : 'advisory' });
  const placed = layout(tl);
  const dur = placed.reduce((m, p) => Math.max(m, p.start + p.dur), 0);

  // ---- transitions: repetition and density (from the edit itself)
  const kinds = placed.slice(1).map((p) => p.clip.trans?.type ?? (p.clip.jcut ? 'j-cut' : 'cut'));
  for (let i = 2; i < kinds.length; i++) if (kinds[i] !== 'cut' && kinds[i] === kinds[i - 1] && kinds[i] === kinds[i - 2]) { add({ code: 'transition-repetition', class: 'advisory', msg: `the same transition (${kinds[i]}) three times running`, evidence: kinds.slice(i - 2, i + 1), at: [r2(placed[i - 1]!.start), r2(placed[i + 1]!.start)] }); break; }
  const visual = kinds.filter((k) => k !== 'cut' && k !== 'j-cut').length;
  if (visual >= 3 && visual / Math.max(1, dur / 10) > 1) add({ code: 'transition-density', class: 'advisory', msg: `${visual} visual transitions in ${r2(dur)} s`, evidence: ['about one visual transition per 10–20 s reads as motivated'] });

  // ---- sound effects over dense speech (from the edit)
  for (const s of tl.sfx) {
    const t = resolveRef(placed, s.ref as never);
    if (t === undefined) continue;
    const near = words.filter((w) => w.e > t - 1.5 && w.s < t + 1.5).length / 3;
    if (near > 2.2 && words.some((w) => t > w.s + 0.02 && t < w.e - 0.02)) add({ code: 'cue-over-speech', class: 'advisory', msg: `sound effect "${s.kind}" at ${r2(t)} s lands on a spoken word (${r2(near)} words/s)`, evidence: ['dense speech around the cue'], at: [r2(Math.max(0, t - 0.5)), r2(t + 0.5)] });
  }

  if (!o.renderedPath) return out;
  const ff = o.ffmpeg ?? 'ffmpeg';
  // ---- decoded picture: unintended freezes and abrupt cuts
  const frames = await grayStream(ff, o.renderedPath, dur + 1);
  if (frames.length) {
    for (const [a, b] of frozenRuns(frames)) {
      const mid = (a + b) / 2, p = placed.find((q) => mid >= q.start && mid < q.start + q.dur);
      if (!p) continue;
      const intended = (p.clip as { freeze?: unknown }).freeze !== undefined || p.clip.speed < 0.3;
      const an = analyses.get(p.clip.src);
      const src = p.clip.in + (mid - p.start) * p.clip.speed;
      const srcMotion = an?.observed.motion[Math.floor(src / 0.5)];
      if (!intended && srcMotion !== undefined && srcMotion > 1.5) add({ code: 'unintended-freeze', class: 'objective', msg: `the output holds one picture ${a}–${b} s while the source moves (motion ${r2(srcMotion)})`, evidence: [`decoded output at ${FPS} fps; identical frames for ${r2(b - a)} s`], at: [a, b] });
    }
    for (const p of placed.slice(1)) {
      if (p.clip.trans) continue;
      const i = Math.round(p.start * FPS);
      const before = frames[Math.max(0, i - 2)], after = frames[Math.min(frames.length - 1, i + 2)];
      if (!before || !after) continue;
      const d = Math.abs(mean(before) - mean(after));
      if (d > 80) add({ code: 'abrupt-cut', class: 'advisory', msg: `a plain cut at ${r2(p.start)} s jumps ${Math.round(d)} levels in brightness`, evidence: ['decoded frames either side of the cut'], at: [r2(Math.max(0, p.start - 0.5)), r2(p.start + 0.5)] });
    }
  }
  // ---- decoded audio: sentence-level loudness consistency
  if (words.length >= 12) {
    const env = await audioEnvelope(ff, o.renderedPath, 0.1, dur + 1).catch(() => [] as number[]);
    const sentences: { s: number; e: number }[] = [];
    for (const w of words) { const l = sentences.at(-1); if (l && w.s - l.e < 0.6) l.e = w.e; else sentences.push({ s: w.s, e: w.e }); }
    const lv = sentences.filter((s) => s.e - s.s > 1).map((s) => { const v = env.slice(Math.floor(s.s * 10), Math.ceil(s.e * 10)).filter((x) => x > -60).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)]! : undefined; }).filter((x): x is number => x !== undefined);
    if (lv.length >= 3) { const spread = Math.max(...lv) - Math.min(...lv); if (spread > 8) add({ code: 'loudness-inconsistent', class: 'advisory', msg: `speech loudness varies ${r2(spread)} dB between sentences in the output`, evidence: [`sentence medians ${lv.map(r2).join(', ')} dBFS`] }); }
  }
  return out;
}

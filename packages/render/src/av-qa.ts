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
import { layout, resolveRef, RATIOS, type Timeline, type TlWord } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { runBinary } from '../../media/src/exec.ts';
import { audioEnvelope } from '../../media/src/speaker.ts';
import { analyzeAudioEvidence } from '../../media/src/audio-intel.ts';
import { pcm, fineOffset, SYNC_RATE } from '../../media/src/sync.ts';
import { sourceToOutput, cropCentre } from './footage-qa.ts';
import { isRestrainedIntent } from './creative-qa.ts';
import type { EditorialFinding } from './editorial-qa.ts';

const r2 = (x: number) => Math.round(x * 100) / 100;
const FW = 32, FH = 18, FPS = 10;

export function grayPearson(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]!; mb += b[i]!; }
  ma /= n; mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { const xa = a[i]! - ma, xb = b[i]! - mb; num += xa * xb; da += xa * xa; db += xb * xb; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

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

export async function avFindings(tl: Timeline, words: TlWord[], analyses: Map<string, FootageAnalysis>, o: { renderedPath?: string; renderedRange?: [number, number]; ffmpeg?: string; constraints?: { minimal?: boolean; zooms?: boolean; graphics?: boolean; design?: { profile?: string; plate?: string } }; genre?: string; goal?: string | { tone?: string } } = {}): Promise<EditorialFinding[]> {
  const out: EditorialFinding[] = [];
  const restrained = isRestrainedIntent(o);
  const zoomsDisabled = o.constraints?.zooms === false;
  const add = (f: Omit<EditorialFinding, 'severity'>) => out.push({ ...f, severity: f.class === 'objective' ? 'defect' : 'advisory' });
  const placed = layout(tl);
  const dur = placed.reduce((m, p) => Math.max(m, p.start + p.dur), 0);
  const origin = o.renderedRange?.[0] ?? 0, end = o.renderedRange?.[1] ?? dur;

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
  const frames = await grayStream(ff, o.renderedPath, end - origin + 1);
  if (!frames.length) throw new Error('encoded video inspection could not decode frames; verification is incomplete');
  if (frames.length) {
    for (const [a0, b0] of frozenRuns(frames)) {
      const a = a0 + origin, b = b0 + origin;
      const mid = (a + b) / 2, p = placed.find((q) => mid >= q.start && mid < q.start + q.dur);
      if (!p) continue;
      const intended = (p.clip as { freeze?: unknown }).freeze !== undefined || (p.clip as { hold?: unknown }).hold !== undefined || p.clip.speed < 0.3 || tl.broll.some((x) => { const at = resolveRef(placed, x.ref); return at !== undefined && a >= at && b <= at + x.d; }) || (tl.scenes ?? []).some((x) => typeof x.spec.at === 'number' && a >= x.spec.at && b <= x.spec.at + x.spec.duration);
      const an = analyses.get(p.clip.src);
      const src = p.clip.in + (mid - p.start) * p.clip.speed;
      const srcMotion = an?.observed.motion[Math.floor(src / 0.5)];
      if (!intended && srcMotion !== undefined && srcMotion > 1.5) add({ code: 'unintended-freeze', class: 'objective', msg: `the output holds one picture ${a}–${b} s while the source moves (motion ${r2(srcMotion)})`, evidence: [`decoded output at ${FPS} fps; identical frames for ${r2(b - a)} s`], at: [a, b] });
    }
    const repCuts: { start: number; clipId: string; src: string }[] = [];
    for (let pi = 1; pi < placed.length; pi++) {
      const p = placed[pi]!, prev = placed[pi - 1]!;
      if (p.clip.trans) continue;
      if (p.start < origin + 0.2 || p.start > end - 0.2) continue;
      const i = Math.round((p.start - origin) * FPS);
      const before = frames[Math.max(0, i - 3)], after = frames[Math.min(frames.length - 1, i + 3)];
      if (!before || !after) continue;
      const d = Math.abs(mean(before) - mean(after));
      if (d > 80) add({ code: 'abrupt-cut', class: 'advisory', msg: `a plain cut at ${r2(p.start)} s jumps ${Math.round(d)} levels in brightness`, evidence: ['decoded frames either side of the cut'], at: [r2(Math.max(0, p.start - 0.5)), r2(p.start + 0.5)] });
      else if (d > 35) {
        const exp = mean(after) > mean(before) ? -0.25 : 0.25;
        add({ code: 'colour-mismatch', class: 'advisory', msg: `cut at ${r2(p.start)} s shifts brightness ${Math.round(d)} levels`, evidence: [`frame mean ${Math.round(mean(before))} -> ${Math.round(mean(after))}`], at: [r2(Math.max(0, p.start - 0.5)), r2(p.start + 0.5)], fixOps: [{ op: 'color', clip: p.clip.id, exposure: exp }] });
      }
      const rCorr = grayPearson(before, after);
      if (rCorr > 0.88 && Math.abs((p.clip.base ?? 1) - (prev.clip.base ?? 1)) < 0.08) {
        repCuts.push({ start: p.start, clipId: p.clip.id, src: p.clip.src });
      }
    }
    // Check repetitive shot scale & jump cuts with identical framing.
    const [OW, OH] = RATIOS[tl.settings.ratio];
    const scaleSec: Record<'wide' | 'medium' | 'close', number> = { wide: 0, medium: 0, close: 0 };
    for (const p of placed) {
      const a = analyses.get(p.clip.src), pres = a?.inferred.presenter;
      if (!a || !pres) continue;
      const [cx, cy] = cropCentre(p.clip, p.clip.in);
      const box = sourceToOutput(pres, { w: a.asset.w, h: a.asset.h }, { w: OW, h: OH }, cx, cy);
      const area = box.w * box.h * (p.clip.base ?? 1) ** 2;
      const band = area >= 0.28 ? 'close' : area >= 0.1 ? 'medium' : 'wide';
      scaleSec[band] += p.dur;
    }
    const totScale = scaleSec.wide + scaleSec.medium + scaleSec.close;
    const domBand = totScale > 0 ? (Object.entries(scaleSec).sort((x, y) => y[1] - x[1])[0] as ['wide' | 'medium' | 'close', number]) : undefined;
    if (!restrained && !zoomsDisabled && (repCuts.length >= 2 || (domBand && totScale >= 12 && domBand[1] / totScale >= 0.7 && placed.length >= 3))) {
      const fixOps = repCuts.filter((_, idx) => idx % 2 === 0).map((c) => {
        const a = analyses.get(c.src);
        const pres = a?.inferred.presenter;
        return { op: 'frame', clip: c.clipId, base: 1.16, ...(pres && { focus: { x: pres.x, y: Math.max(0.25, pres.y - pres.h * 0.06) } }) };
      });
      add({
        code: 'repetitive-framing',
        class: 'advisory',
        msg: `${repCuts.length} cut(s) share nearly identical framing${domBand ? ` (${Math.round((domBand[1] / Math.max(1e-6, totScale)) * 100)}% ${domBand[0]} shot)` : ''}; review visually whether intentional single-camera continuity is preferred over alternating shot scale`,
        evidence: [repCuts.map((c) => `${r2(c.start)}s`).join(', ') || 'homogeneous shot scale across clips'],
        at: [r2(origin), r2(end)],
        detail: { reviewRequired: true },
        ...(fixOps.length && { fixOps }),
      });
    }
  }
  // ---- audio-video synchronization on the output: the rendered audio of up to 3 speech clips is cross-correlated with
  // the source audio of the same span (middles only; J/L-cuts shift edges on purpose). Over 2 frames is a defect.
  const out0 = await pcm(ff, o.renderedPath, end - origin + 1).catch(() => undefined);
  const speechClips = placed.filter((q) => q.start >= origin && q.start + q.dur <= end + 1e-3 && q.dur >= 2.5 && analyses.get(q.clip.src)?.asset.file && words.some((w) => w.s >= q.start && w.e <= q.start + q.dur) && !(q.clip as { mute?: boolean }).mute).slice(0, 3);
  const meas: string[] = [];
  for (const q of out0 ? speechClips : []) {
    const srcFile = analyses.get(q.clip.src)!.asset.file, mid0 = 0.5, len = Math.min(6, q.dur - 1);
    const src = await pcm(ff, srcFile, len, q.clip.in + mid0).catch(() => undefined);
    if (!src || q.clip.speed !== 1) continue;
    const a = out0!.subarray(Math.round((q.start - origin + mid0) * SYNC_RATE), Math.round((q.start - origin + mid0 + len) * SYNC_RATE));
    const b = src;
    const m = fineOffset(a, b, 0.12);
    if (m.corr < 0.3) continue; // not comparable (music, ducking or silence dominate)
    if (!m.unique) { meas.push(`${q.clip.id}: not measurable (periodic or steady audio has no unique alignment)`); continue; }
    meas.push(`${q.clip.id}: ${Math.round(m.offset * 1000)} ms (r ${m.corr})`);
    if (Math.abs(m.offset) > 2 / tl.settings.fps) add({ code: 'audio-out-of-sync', class: 'objective', msg: `clip ${q.clip.id}: the rendered audio is ${Math.round(m.offset * 1000)} ms off its source`, evidence: [`sample cross-correlation r ${m.corr}`], at: [r2(q.start), r2(q.start + q.dur)] });
  }
  if (meas.length) out.push({ code: 'av-sync-measured', class: 'preference', severity: 'info', msg: `audio sync measured on the output: ${meas.join('; ')}`, evidence: ['informational: within tolerance unless audio-out-of-sync is reported'], detail: { measurements: meas } });

  // ---- decoded audio: sentence-level loudness consistency
  if (words.length >= 12) {
    const env = await audioEnvelope(ff, o.renderedPath, 0.1, end - origin + 1).catch(() => [] as number[]);
    const sentences: { s: number; e: number }[] = [];
    for (const w of words.filter((w) => w.s >= origin && w.e <= end)) { const s = w.s - origin, e = w.e - origin; const l = sentences.at(-1); if (l && s - l.e < 0.6) l.e = e; else sentences.push({ s, e }); }
    const lv = sentences.filter((s) => s.e - s.s > 1).map((s) => { const v = env.slice(Math.floor(s.s * 10), Math.ceil(s.e * 10)).filter((x) => x > -60).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)]! : undefined; }).filter((x): x is number => x !== undefined);
    if (lv.length >= 3) { const spread = Math.max(...lv) - Math.min(...lv); if (spread > 8) add({ code: 'loudness-inconsistent', class: 'advisory', msg: `speech loudness varies ${r2(spread)} dB between sentences in the output`, evidence: [`sentence medians ${lv.map(r2).join(', ')} dBFS`] }); }
  }

  // ---- decoded audio: clipping, noise-floor discontinuities & unaddressed background noise (#150)
  const audioEv = await analyzeAudioEvidence(ff, o.renderedPath, {
    words: words.filter((w) => w.e > origin && w.s < end).map((w) => ({ w: w.w, s: Math.max(0, w.s - origin), e: Math.max(0, w.e - origin) })),
    maxSeconds: end - origin + 1,
  }).catch(() => undefined);
  if (audioEv) {
    if (audioEv.clipping.clippedEvents >= 3) {
      add({
        code: 'audio-clipping',
        class: 'objective',
        msg: `${audioEv.clipping.clippedEvents} digital audio clipping event(s) detected in rendered output (peak ${audioEv.clipping.peakDbfs} dBFS)`,
        evidence: [`${audioEv.clipping.clippedSamples} clipped samples at 48 kHz`],
        fixOps: [{ op: 'audio', limiter: -1 }],
      });
    }
    for (const d of audioEv.discontinuities) {
      if (Math.abs(d.deltaDb) >= 8) {
        add({
          code: 'noise-floor-discontinuity',
          class: 'advisory',
          msg: `noise-floor discontinuity at ${r2(origin + d.t)} s (${d.reason})`,
          evidence: [d.reason, `stationary index ${audioEv.noiseFloor.stationary}`],
          at: [r2(Math.max(origin, origin + d.t - 0.5)), r2(origin + d.t + 0.5)],
        });
      }
    }
    if (audioEv.noiseFloor.ambienceType !== 'digital-silence' && audioEv.noiseFloor.p50Db > -48 && audioEv.dynamics.snrDb < 20 && audioEv.recommendation.denoiseStrength > 0) {
      add({
        code: words.length ? 'elevated-noise-floor' : 'ambient-audio-review',
        class: 'advisory',
        msg: words.length
          ? `elevated ${audioEv.noiseFloor.ambienceType} floor (${audioEv.noiseFloor.p50Db} dBFS, SNR ${audioEv.dynamics.snrDb} dB)`
          : `source ambience measures ${audioEv.noiseFloor.p50Db} dBFS; without verified speech, this may be the intended subject sound — review before processing`,
        evidence: [audioEv.recommendation.reason],
        ...(words.length ? { fixOps: [{ op: 'audio', denoise: audioEv.recommendation.denoiseStrength, denoiseMode: 'adaptive', hp: audioEv.recommendation.highpassHz }] } : {}),
      });
    }
  }
  return out;
}

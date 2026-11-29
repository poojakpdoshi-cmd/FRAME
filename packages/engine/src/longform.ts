/**
 * FRAME Phase 15 — engine side of multi-source production: the persistent media index (characteristics, recording
 * time, duplicates, quality, audio sync with confidence) and the long-form plan → edit operations.
 * Analyses, transcripts and sync results are cached per content hash, so a revision never re-analyses media.
 */
import path from 'node:path';
import { hashOf, layout, readJsonOr, writeJson, type Timeline } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { runBinary } from '../../media/src/exec.ts';
import { ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { pcm, syncOffset } from '../../media/src/sync.ts';
import { chapterRanges, chaptersOf, chooseTakes, narrativeOrder, unitsOf, type LongformPlan, type SourceInfo, type SyncPair } from '../../story/src/longform.ts';
import type * as api from './api.ts';

type Project = Awaited<ReturnType<typeof api.openProject>>;
const r2 = (x: number) => Math.round(x * 100) / 100;

async function recordedTime(ffprobe: string, file: string): Promise<string | undefined> {
  const b = await runBinary(ffprobe, ['-v', 'error', '-show_entries', 'format_tags=creation_time:stream_tags=creation_time', '-of', 'json', file], { maxBytes: 1 << 16 }).catch(() => undefined);
  if (!b) return undefined;
  try { const j = JSON.parse(b.toString('utf8')); const t = j.format?.tags?.creation_time ?? j.streams?.find((s: { tags?: { creation_time?: string } }) => s.tags?.creation_time)?.tags?.creation_time; return t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : undefined; } catch { return undefined; }
}

/** Pairwise audio sync between sources that have audio (cached per content pair). */
async function syncPairs(p: Project, srcs: { id: string; path: string; hash: string; dur: number }[]): Promise<SyncPair[]> {
  const info = await ffmpegInfo();
  const out: SyncPair[] = [];
  const pcmCache = new Map<string, Float32Array>();
  const get = async (s: { path: string; hash: string }) => pcmCache.get(s.hash) ?? pcmCache.set(s.hash, await pcm(info.ffmpeg, s.path, 900)).get(s.hash)!;
  for (let i = 0; i < srcs.length; i++) for (let j = i + 1; j < srcs.length; j++) {
    const a = srcs[i]!, b = srcs[j]!;
    const file = p.cachePath('sync', `${hashOf([a.hash, b.hash, 'v2'])}.json`);
    let r = await readJsonOr<SyncPair | undefined>(file, undefined);
    if (!r) {
      const s = syncOffset(await get(a), await get(b), { maxLag: Math.min(120, Math.max(a.dur, b.dur)) });
      r = { a: a.id, b: b.id, ...(s.offset !== undefined && { offset: s.offset }), confidence: s.confidence, ...(s.abstain && { abstain: s.abstain }) };
      await writeJson(file, r, false);
    }
    out.push({ ...r, a: a.id, b: b.id });
  }
  return out;
}

export interface LongformInput { assets: string[]; analyses: Map<string, FootageAnalysis>; words: Record<string, { w: string; s: number; e: number }[]>; drop?: string[]; order?: string[] }

export async function buildLongform(p: Project, i: LongformInput): Promise<{ plan: LongformPlan; keep: Record<string, unknown>[]; srcs: Map<string, SourceInfo> }> {
  const info = await ffmpegInfo();
  // Identical files are merged at import (same asset id): each source is considered once.
  const ids = [...new Set(i.assets)];
  const assets = await Promise.all(ids.map((id) => p.asset(id)));
  const srcs = new Map<string, SourceInfo>();
  for (const a of assets) srcs.set(a.id, { id: a.id, kind: a.kind as SourceInfo['kind'], dur: a.dur, ...(a.w && { w: a.w }), ...(a.h && { h: a.h }), audio: !!a.audio, ...(await recordedTime(info.ffprobe, a.path).then((t) => (t ? { recorded: t } : {}))), ...(i.analyses.get(a.id) && { analysis: i.analyses.get(a.id) }), words: i.words[a.id] ?? [] });
  const withAudio = assets.filter((a) => a.audio && a.kind !== 'image');
  const sync = withAudio.length >= 2 ? await syncPairs(p, withAudio.map((a) => ({ id: a.id, path: a.path, hash: a.hash, dur: a.dur }))) : [];
  // A synced source without its own speech transcript but with picture is an alternate angle of the transcribed one.
  const angleOf = new Map<string, { primary: string; offset: number }>();
  for (const s of sync.filter((x) => x.offset !== undefined)) {
    const [pa, pb] = [srcs.get(s.a)!, srcs.get(s.b)!];
    if (pa.words.length && !pb.words.length && pb.kind === 'video') angleOf.set(pb.id, { primary: pa.id, offset: -s.offset! });
    else if (pb.words.length && !pa.words.length && pa.kind === 'video') angleOf.set(pa.id, { primary: pb.id, offset: s.offset! });
  }
  // Index entries: characteristics, duplicates (same content hash), quality flags.
  const seen = new Map<string, string>();
  const index = assets.map((a) => {
    const an = i.analyses.get(a.id);
    const flags = new Set((an?.observed.quality ?? []).flatMap((q) => q.flags));
    const dup = seen.get(a.hash); if (!dup) seen.set(a.hash, a.id);
    const sh = an?.observed.shots ?? [], luma = sh.length ? Math.round(sh.reduce((x, q) => x + q.luma * (q.t1 - q.t0), 0) / Math.max(1e-6, sh.reduce((x, q) => x + q.t1 - q.t0, 0))) : undefined;
    return { id: a.id, kind: a.kind, dur: r2(a.dur), ...(luma !== undefined && { luma }), orientation: !a.w || !a.h ? 'n/a' : a.w > a.h ? 'landscape' : a.w < a.h ? 'portrait' : 'square', ...(srcs.get(a.id)!.recorded && { recorded: srcs.get(a.id)!.recorded }), speech: (i.words[a.id] ?? []).length > 0, quality: [...flags], ...(dup && { duplicateOf: dup }), ...(angleOf.get(a.id) && { angleOf: angleOf.get(a.id)!.primary }) };
  });
  // Units come from non-duplicate sources that are not alternate angles (angles are used as cutaways instead).
  const usable = [...srcs.values()].filter((s) => !index.find((x) => x.id === s.id)?.duplicateOf && !angleOf.has(s.id));
  const units = unitsOf(usable);
  const { keep, takes } = chooseTakes(units, srcs);
  const kept = units.filter((u) => keep.has(u.id));
  let { chapters, uncertainty } = narrativeOrder(chaptersOf(kept, srcs), srcs, i.assets);
  if (i.order?.length) { const pos = (c: { id: string }) => { const k = i.order!.indexOf(c.id); return k < 0 ? 1e6 + chapters.indexOf(c as never) : k; }; chapters = [...chapters].sort((a, b) => pos(a) - pos(b)).map((c, k) => ({ ...c, order: { position: k, reason: i.order!.includes(c.id) ? 'user order' : c.order.reason, certain: true } })); }
  if (i.drop?.length) chapters = chapters.filter((c) => !i.drop!.includes(c.id));
  const unitMap = new Map(units.map((u) => [u.id, u]));
  const keepOps: Record<string, unknown>[] = [];
  for (const c of chapters) {
    const src = srcs.get(c.sources[0]!)!;
    const ranges = chapterRanges(c, src, unitMap);
    if (ranges.length) keepOps.push({ op: 'keep', src: src.id, ranges, append: keepOps.length > 0 });
  }
  // Cutaways: in chapters that allow them, alternate angles of the speaking source cover every other sentence ≥ 2.5 s.
  const cutaways: LongformPlan['cutaways'] = [];
  for (const c of chapters.filter((x) => x.strategy.cutaways)) {
    const angles = [...angleOf.entries()].filter(([, v]) => v.primary === c.sources[0]);
    if (!angles.length) continue;
    let k = 0;
    for (const id of c.units) {
      const u = unitMap.get(id)!;
      if (u.t1 - u.t0 < 2.5 || k++ % 2 === 0) continue;
      const [angle, { offset }] = angles[k % angles.length]!;
      const tIn = u.t0 + offset, A = srcs.get(angle)!;
      if (tIn < 0 || tIn + (u.t1 - u.t0) > A.dur) continue;
      cutaways.push({ at: { src: u.src, t: r2(u.t0 + 0.15) }, from: angle, in: r2(tIn + 0.15), d: r2(Math.min(4, u.t1 - u.t0 - 0.3)), why: `synced angle (${angle}, offset ${r2(offset)} s) covers a ${r2(u.t1 - u.t0)} s sentence for variety; the speaker's audio continues` });
    }
  }
  // Continuity (measured, not corrected): sources whose mean brightness departs strongly from the production median.
  const lv = index.map((x) => (x as { luma?: number }).luma).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
  const med = lv.length ? lv[Math.floor(lv.length / 2)]! : 0;
  for (const x of index as { id: string; luma?: number }[]) if (x.luma !== undefined && lv.length >= 2 && Math.abs(x.luma - med) > 40) uncertainty.push(`continuity: ${x.id} mean brightness ${x.luma} vs production median ${med} — exposure matching is measured only, not applied automatically`);
  if (ids.length < i.assets.length) uncertainty.push(`${i.assets.length - ids.length} source(s) given twice or byte-identical to another (merged at import): considered once`);
  return { plan: { schema: 'frame.longform/1', sources: index, sync, units: units.length, takes, chapters, cutaways, uncertainty }, keep: keepOps, srcs };
}

/** Map a source time to the timeline (after the keep operations were applied). */
export function srcTimeOnTimeline(tl: Timeline, src: string, t: number): number | undefined {
  for (const q of layout(tl)) if (q.clip.src === src && t >= q.clip.in - 1e-3 && t < q.clip.out - 1e-3) return q.start + (t - q.clip.in) / q.clip.speed;
  return undefined;
}

/** Compact retrieval of the plan for agents (no transcripts, no frames). */
export function longformView(l: LongformPlan | undefined, part: string): Record<string, unknown> {
  if (!l) return { longform: null };
  if (part === 'chapters') return { chapters: l.chapters.map((c) => ({ id: c.id, order: c.order.position, why: c.order.reason, certain: c.order.certain, source: c.sources[0], seconds: c.seconds, keywords: c.attributes.keywords, role: c.attributes.role, speech: c.attributes.speech, wps: c.attributes.wordsPerSecond, strategy: { pause: Number.isFinite(c.strategy.pause) ? c.strategy.pause : 'keep', preserve: c.strategy.preserve, captions: c.strategy.captions, why: c.strategy.why[0] } })), uncertainty: l.uncertainty };
  if (part === 'selection') return { units: l.units, takes: l.takes, cutaways: l.cutaways.length };
  if (part === 'sources') return { sources: l.sources, sync: l.sync };
  return { sources: l.sources.length, chapters: l.chapters.length, takes: l.takes.length, sync: l.sync.filter((s) => s.offset !== undefined).length, uncertainty: l.uncertainty.length };
}
export const LONGFORM_FILE = (root: string, id: string) => path.join(root, '.tmep', 'productions', `${id}.longform.json`);

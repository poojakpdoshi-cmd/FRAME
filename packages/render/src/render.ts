/**
 * Render orchestration: compile graphics, render content-hashed video units (in
 * parallel, cached, resumable), mix audio in bounded stages (see audio.ts), concat + mux with
 * stream copy, then
 * verify the output with ffprobe. Progress and cancellation go through RenderHooks.
 */
import path from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import {
  type Timeline,
  type Project,
  type Word,
  type FxMask,
  type Effect,
  type Placed,
  readJsonOr,
  writeJson,
  FrameError,
  layout,
  timelineWords,
  totalFrames,
  resolveRef,
  hashOf,
  mediaHash,
  exists,
  r2,
  sha256,
  toPosix,
} from '../../core/src/index.ts';
import { rasterizeComplexMaskPng, rasterizeComplexMaskSequence, maskAnimated } from './effects.ts';
import { BT709_OUTPUT_TAGS, detectColorSpace } from './color.ts';
import { ffmpeg, ffmpegInfo, probe } from '../../media/src/ffmpeg.ts';
import { run } from '../../media/src/exec.ts';
import { compileAss } from '../../motion/src/compile.ts';
import { compileScenes, type SceneGraphic } from '../../motion/src/scene.ts';
import { captionScenes, sceneCaptionAvoidZones } from '../../motion/src/captions.ts';
import { rasterIdentity, rasterizeVectorRun, VECTOR_VERSION } from '../../motion/src/vector.ts';
import { stageFonts } from '../../motion/src/fonts.ts';
import { planUnits, unitArgs, alphaOverlayArgs, outSize, type MediaRef, type EncParams, type Unit, type GfxOverlay } from './graph.ts';
import { matteAvailability, subjectMatte } from '../../media/src/matte.ts';
import { renderAudio, clipAudio, AUDIO_VERSION, type AudioStats } from './audio.ts';
import { pool, tmpFor, publish, maybeScript } from './stage.ts';
import { sfxFile } from './sfx.ts';
import { ownerTag } from './recovery.ts';
import { admitRender, type AdmissionGrant } from './admission.ts';

export { publish };

// r2 (Phase 4 Stage 4.0): speed-ramp video map, directional blur, zscale colour conversion,
// animated mask sequences. Bumped so cached units rendered with the old filters are not reused.
// r3: gated motion blur through overlay (gated tmix dropped frames) and in-stream freeze/hold seeks: units cached
// by r2 can be short, so they are not reused.
export const RENDERER_VERSION = 'r3';

export type Quality = 'draft' | 'standard' | 'high';

export interface RenderOptions {
  preview?: boolean;
  /** Timeline range to render (segment preview). Unit-granular: may extend to cut points. */
  range?: [number, number];
  quality?: Quality;
  out?: string;
  /** Export only the graphics/captions layer with alpha (ProRes 4444 .mov or VP9 .webm). */
  alpha?: boolean;
  parallel?: number;
  /** Phase 9: memory budget (MB) for concurrently encoding units; default FRAME_RENDER_MEMORY_MB or 1024. */
  memoryBudgetMB?: number;
  encoder?: 'auto' | 'libx264' | 'h264_nvenc' | 'h264_qsv' | 'h264_videotoolbox';
  /** Presenter region to keep captions clear of when caption band overlaps. */
  reservePresenter?: { x: number; y: number; w: number; h: number };
}

export interface RenderHooks {
  signal?: AbortSignal;
  onProgress?: (p: number, phase: string) => void;
}

export interface RenderResult {
  out: string;
  /** Phase 18: subject mattes used for behind-subject layers, and why they were not (fallback). */
  mattes?: number; notes?: string[];
  /** Phase 9: units encoded concurrently and the memory estimate behind that choice. */
  parallel?: { units: number; estUnitMB: number; budgetMB: number };
  /** Phase 20: cross-process admission & host memory snapshot when render started. */
  admission?: { budgetMB: number; allocatedMB: number; waitedMs: number; activeAtStart: number; hostFreeMB: number };
  dur: number;
  w: number;
  h: number;
  fps: number;
  units: number;
  unitsCached: number;
  audioCached: boolean;
  /** Stems the audio mix was built from, and how many were reused from the cache (absent when the mix itself was cached). */
  audioStems?: number;
  audioStemsCached?: number;
  cacheHit: boolean;
  ms: number;
  span?: [number, number];
  verified: { dur: number; w: number; h: number; audio: boolean };
}

/**
 * Estimated peak memory of one unit encode (MB), calibrated on libx264 at 540×960 and 1080×1920
 * (docs/phase-9/RESOURCES.md): ≈ 99 MB plus a per-megapixel cost that grows with the preset's lookahead and
 * reference frames; +20 % margin for graphics/caption overlays. Hardware encoders: base cost only.
 */
const MB_PER_MP: Record<string, number> = { ultrafast: 33, superfast: 60, veryfast: 124, faster: 160, fast: 190, medium: 210, slow: 257, slower: 300, veryslow: 340 };
export function unitParallelism(o: { w: number; h: number; preset: string; vcodec: string; cpus: number; budgetMB?: number }): { parallel: number; estUnitMB: number; budgetMB: number } {
  const budgetMB = o.budgetMB ?? (Number(process.env.FRAME_RENDER_MEMORY_MB) || 1024);
  const mp = (o.w * o.h) / 1e6;
  const estUnitMB = Math.round((99 + (o.vcodec === 'libx264' ? (MB_PER_MP[o.preset] ?? 257) : 40) * mp) * 1.2);
  const cpuPar = o.cpus >= 8 ? 3 : o.cpus >= 4 ? 2 : 1;
  return { parallel: Math.max(1, Math.min(cpuPar, Math.floor(budgetMB / estUnitMB))), estUnitMB, budgetMB };
}

/** Rough upper bound of the bytes a render writes (unit cache + audio + output), from resolution, length and quality. */
export function estimateRenderBytes(w: number, h: number, seconds: number, quality: Quality): number {
  const bitsPerPixel = quality === 'high' ? 0.16 : quality === 'standard' ? 0.1 : 0.05; // per frame at 30 fps, generous
  return Math.round(((w * h * 30 * bitsPerPixel) / 8) * seconds * 2.2 + seconds * 48000 * 2 * 2 * 3);
}
export async function ensureDiskSpace(dir: string, needed: number): Promise<void> {
  const st = await fsp.mkdir(dir, { recursive: true }).then(() => fsp.statfs(dir)).catch(() => undefined);
  if (!st) return; // statfs unsupported: do not block
  const free = Number(st.bavail) * Number(st.bsize);
  if (free < needed) throw new FrameError('E_NO_SPACE', `not enough disk space for this render: ${(free / 1e6).toFixed(0)} MB free, about ${(needed / 1e6).toFixed(0)} MB needed in ${dir}`, 'free disk space (e.g. delete old renders or the .tmep/cache/units folder of finished projects) or render a preview / shorter range');
}

const ENC: Record<Quality, { preset: string; crf: number }> = {
  draft: { preset: 'ultrafast', crf: 28 },
  standard: { preset: 'veryfast', crf: 19 },
  high: { preset: 'slow', crf: 17 },
};

async function pickEncoder(want: RenderOptions['encoder']): Promise<string> {
  const info = await ffmpegInfo();
  if (want && want !== 'auto') {
    if (!info.encoders.has(want)) throw new FrameError('E_FFMPEG_MISSING', `encoder ${want} not available in this ffmpeg build`);
    return want;
  }
  if (!info.encoders.has('libx264')) throw new FrameError('E_FFMPEG_MISSING', 'libx264 encoder not available', 'install a GPL FFmpeg build');
  return 'libx264'; // hardware encoders are opt-in: quality/availability vary per machine
}

async function mediaMap(project: Project, tl: Timeline): Promise<Record<string, MediaRef>> {
  const ids = new Set([...tl.clips.map((c) => c.src), ...tl.broll.map((b) => b.src), ...(tl.music ? [tl.music.src] : [])]);
  const out: Record<string, MediaRef> = {};
  for (const id of ids) {
    const a = await project.asset(id);
    if (!(await exists(a.path))) throw new FrameError('E_NOT_FOUND', `media for ${id} is missing: ${a.path}`, 're-import the file (same content keeps the same ID)');
    const st = await fsp.stat(a.path);
    let hash = a.hash;
    const addedMs = Date.parse(a.added);
    // Re-hash only when file size changed or mtime advanced past import time
    if (st.size !== a.size || (Number.isFinite(addedMs) && st.mtimeMs > addedMs + 1000)) {
      const fresh = mediaHash(a.path);
      if (fresh !== a.hash) {
        hash = fresh;
        await project.updateAsset(id, { hash: fresh, size: st.size }).catch(() => {});
      }
    }
    let colorSpace: string | undefined;
    if (a.kind === 'video') {
      const cs = await detectColorSpace(a.path).catch(() => undefined);
      const trc = cs?.colorTransfer?.toLowerCase();
      colorSpace = trc === 'smpte2084' ? 'pq' : trc === 'arib-std-b67' ? 'hlg' : cs?.colorSpace?.toLowerCase();
    }
    out[id] = { path: a.path, kind: a.kind, hash, audio: a.audio, dur: a.dur, ...(colorSpace ? { colorSpace } : {}) };
  }
  return out;
}

/** Filter ASS dialogue lines overlapping a time window (for unit hashing). */
function assWindow(ass: string, s: number, e: number): string {
  const evIdx = ass.indexOf('[Events]');
  const head = evIdx >= 0 ? ass.slice(0, evIdx) : ass;
  const toSec = (t: string) => {
    const [h, m, x] = t.split(':');
    return Number(h) * 3600 + Number(m) * 60 + Number(x);
  };
  const lines = ass.split('\n').filter((l) => {
    if (!l.startsWith('Dialogue:')) return false;
    const parts = l.split(',', 3);
    return toSec(parts[1]!) < e && toSec(parts[2]!) > s;
  });
  return head + lines.join('\n');
}

const validVideo = async (f: string) => {
  const v = await probe(f);
  return v.dur > 0 && (v.w ?? 0) > 0;
};
const validAudio = async (f: string) => {
  const v = await probe(f);
  return v.dur > 0 && v.audio;
};

/**
 * Per-project render queue (in-process). Renders of the same project run one at a time:
 * they share content-addressed unit/audio cache entries, so a second render simply reuses
 * what the first produced instead of racing it. Different projects are not serialized.
 * Across processes, safety comes from per-attempt temp names + atomic publish (see publish()).
 */
const projectQueues = new Map<string, Promise<void>>();

async function exclusive<T>(key: string, signal: AbortSignal | undefined, onQueued: () => void, fn: () => Promise<T>): Promise<T> {
  const prev = projectQueues.get(key);
  let release!: () => void;
  const mine = new Promise<void>((r) => (release = r));
  const tail = (prev ?? Promise.resolve()).then(() => mine);
  projectQueues.set(key, tail);
  try {
    if (prev) {
      onQueued();
      await prev;
    }
    if (signal?.aborted) throw new FrameError('E_CANCELLED', 'render cancelled while queued');
    return await fn();
  } finally {
    release();
    if (projectQueues.get(key) === tail) projectQueues.delete(key);
  }
}

export async function renderTimeline(project: Project, tl: Timeline, transcripts: Record<string, Word[] | undefined>, opts: RenderOptions = {}, hooks: RenderHooks = {}): Promise<RenderResult> {
  return exclusive(path.resolve(project.dir), hooks.signal, () => hooks.onProgress?.(0, 'queued'), () =>
    withWorkDir(project, (work) => renderUnlocked(project, tl, transcripts, opts, hooks, work)),
  );
}

/**
 * Private working directory for ONE render attempt. ASS files, staged fonts, filter-graph
 * scripts and concat lists are written here and nowhere else, so renders in other processes
 * never read, overwrite or lock each other's work files (previously all renders of the same
 * graphics shared `.tmep/work/ass-<hash>/`). Output does not depend on the directory name:
 * ffmpeg runs with `cwd` set to it and every file is referenced by a fixed relative name.
 * The directory is removed when the render finishes, fails or is cancelled.
 */
async function withWorkDir<T>(project: Project, fn: (work: string) => Promise<T>): Promise<T> {
  const work = project.workPath(`render-${ownerTag()}-${randomBytes(6).toString('hex')}`);
  await fsp.mkdir(work, { recursive: true });
  try {
    return await fn(work);
  } finally {
    // maxRetries: Windows can briefly keep a handle on files a just-exited ffmpeg used
    await fsp.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

/** Integrated (gated) loudness of a source range, LUFS; -70 for silence. */
async function measureLoudness(file: string, t0: number, t1: number): Promise<number> {
  const { ffmpeg: bin } = await ffmpegInfo();
  const r = await run(bin, ['-hide_banner', '-nostats', '-ss', String(t0), '-t', String(Math.max(0.1, t1 - t0)), '-i', file, '-vn', '-af', 'ebur128', '-f', 'null', '-'], { timeoutMs: 300000 });
  const m = /I:\s+(-?[\d.]+) LUFS\s*\n\s*Threshold/.exec(r.stderr) ?? [...r.stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop();
  return m ? Number(m[1]) : -70;
}

/**
 * Gain staging for compressed dialogue: compressor thresholds are absolute, so a quiet recording
 * (e.g. -34 LUFS) was never compressed. Each compressed clip is measured once (cached by media hash
 * and range) and raised so speech reaches about -20 LUFS before the chain (0..+18 dB). Hot sources are
 * never attenuated: that would take them out of the compressor's range and turn the requested
 * compression into a no-op (caught by the effect matrix). Silent ranges are left alone.
 */
async function stageDialogueGain(project: Project, placed: Placed[], media: Record<string, MediaRef>): Promise<void> {
  for (const p of placed) {
    const c = p.clip;
    const m = media[c.src];
    if (!c.audio?.comp || !m?.audio || m.kind === 'image' || c.mute) continue;
    const file = project.cachePath('gain', `${hashOf({ v: 1, h: m.hash, in: c.in, out: c.out })}.json`);
    let lufs = (await readJsonOr<{ lufs: number } | undefined>(file, undefined))?.lufs;
    if (lufs === undefined) {
      lufs = await measureLoudness(m.path, c.in, c.out);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await writeJson(file, { lufs }, false);
    }
    if (lufs <= -60) continue;
    const gain = Math.max(0, Math.min(18, -20 - lufs));
    if (gain >= 1) c.audio = { ...c.audio, preGainDb: Math.round(gain * 10) / 10 };
  }
}

async function renderUnlocked(project: Project, tl: Timeline, transcripts: Record<string, Word[] | undefined>, opts: RenderOptions, hooks: RenderHooks, work: string): Promise<RenderResult> {
  const t0 = Date.now();
  if (!tl.clips.length) throw new FrameError('E_STATE', 'timeline has no clips');
  const info = await ffmpegInfo();
  for (const f of ['subtitles', 'xfade', 'perspective', 'loudnorm', 'sidechaincompress', 'amix', 'acrossfade', 'asetnsamples', 'adelay', 'apad', 'atrim']) {
    if (!info.filters.has(f)) throw new FrameError('E_FFMPEG_MISSING', `ffmpeg lacks filter "${f}"`, 'use a full FFmpeg build with libass (gyan.dev full / BtbN GPL)');
  }
  const quality: Quality = opts.quality ?? (opts.preview ? 'draft' : 'standard');
  const hasVidstab = info.filters.has('vidstabdetect') && info.filters.has('vidstabtransform');
  const enc: EncParams = { vcodec: await pickEncoder(opts.encoder), ...ENC[quality], scale: opts.preview ? 0.5 : 1, zscale: info.filters.has('zscale') };
  const origBrollCount = tl.broll.length;
  const fps = tl.settings.fps;
  const placed = layout(tl);
  const frames = totalFrames(tl);
  const words = timelineWords(tl, transcripts, placed);
  // Canvas caption engine: captions become speech-locked scene text, rendered with the scenes (and cached like them).
  if (tl.captions.engine === 'canvas' && tl.captions.style !== 'none') {
    const pres = tl.meta?.presenter as { x: number; y: number; w: number; h: number } | undefined, avoid = sceneCaptionAvoidZones(tl);
    const caps = captionScenes(tl, words, frames / tl.settings.fps, { ...(pres && { reservePresenter: pres }), ...(avoid.length && { avoidZones: avoid }) });
    if (caps.length) tl = { ...tl, scenes: [...(tl.scenes ?? []), ...caps] };
  }
  const scenes = tl.scenes?.length ? compileScenes(tl, words, new Map((await project.assets()).map((a) => [a.id, a]))) : undefined;
  const sceneMedia = scenes?.media ?? [];
  if (scenes?.media.length || scenes?.clipFx?.length) {
    const clips = scenes.clipFx?.length ? tl.clips.map((c) => {
      const extra = scenes.clipFx!.filter((x) => x.clip === c.id).map((x) => x.fx);
      return extra.length ? { ...c, fx: [...(c.fx ?? []), ...extra] } : c;
    }) : tl.clips;
    tl = { ...tl, clips, ...(scenes.media.length && { broll: [...tl.broll, ...scenes.media] }) };
  }
  const media = await mediaMap(project, tl);
  if (!opts.alpha) await stageDialogueGain(project, placed, media);
  const compiled = compileAss(tl, words, placed, { ...(opts.reservePresenter && { reservePresenter: opts.reservePresenter }) });
  const { W, H } = outSize(tl, enc.scale);
  const progress = hooks.onProgress ?? (() => {});

  // per-render working dir (ASS + fonts referenced by relative names: avoids filtergraph path escaping on Windows)
  await fsp.writeFile(path.join(work, 'gfx.ass'), compiled.ass);
  // Use generated filenames for independent ASS overlays.
  const layers: (Omit<SceneGraphic, 'z'> & { z?: number })[] = [...compiled.layers, ...(scenes?.layers ?? [])];
  const overlays = layers.map(({ ass, id, ...g }, i) => ({ ...g, file: `gfx-fx-${i}.ass` }));
  await Promise.all(layers.map((g, i) => fsp.writeFile(path.join(work, overlays[i]!.file), g.ass)));
  // Path layers become content-addressed transparent frame sequences at the output size,
  // rasterized below only when an uncached unit needs them.
  const vectors = (scenes?.vectors ?? []).map((run) => {
    const key = hashOf({ v: VECTOR_VERSION, W, H, run: rasterIdentity(run) });
    return { run, key, overlay: { file: '', at: run.at, d: run.d, fx: [], z: run.z, seq: project.cachePath('vectors', key), ...(run.behind && { behind: true }), ...(run.backdrop && { backdrop: run.backdrop }) } };
  });
  const gfxOverlays: GfxOverlay[] = [...overlays, ...vectors.map((v) => v.overlay)];
  const fonts = [...compiled.fonts, ...(scenes?.fonts ?? [])];
  const hasFonts = fonts.some((f) => f.file);
  if (hasFonts) stageFonts(fonts, work);
  const fontKey = fonts.map((f) => (f.file ? path.basename(f.file) : f.name)).join('|');

  const baseName = opts.out ? path.basename(opts.out).replace(/\.[^.]+$/, '') : `render-${Date.now().toString(36)}`;

  const ensureMasks = async (items: [Effect[], number][], signal?: AbortSignal) => {
    const maskFiles = new Map<FxMask, string>();
    const MW = Math.max(2, Math.round(W / 2));
    const MH = Math.max(2, Math.round(H / 2));
    for (const [fxs, itemDur] of items) {
      for (const eff of fxs) {
        if (eff.type !== 'mask' || (eff.shape !== 'concave' && eff.shape !== 'bezier')) continue;
        if (signal?.aborted) break;
        const animated = maskAnimated(eff);
        const mFrames = animated ? Math.ceil((itemDur + 1) * fps) + 1 : 1;
        const mKey = hashOf({ v: 2, m: eff, MW, MH, fps: animated ? fps : 0, frames: mFrames });
        const mFile = project.cachePath('masks', animated ? mKey : `${mKey}.png`);
        if (!(await exists(mFile))) {
          await fsp.mkdir(path.dirname(mFile), { recursive: true });
          const tmpM = tmpFor(mFile, animated ? '' : '.png');
          try {
            if (animated) await rasterizeComplexMaskSequence(eff, MW, MH, fps, mFrames, tmpM, signal);
            else await fsp.writeFile(tmpM, rasterizeComplexMaskPng(eff, MW, MH, 0));
            await fsp.rename(tmpM, mFile).catch(async (e) => { if (!(await exists(mFile))) throw e; });
          } finally {
            await fsp.rm(tmpM, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
          }
        }
        maskFiles.set(eff, mFile);
      }
    }
    return maskFiles;
  };

  // ---- alpha graphics-only export ----
  if (opts.alpha) {
    const unsupported: string[] = [];
    for (const sc of tl.scenes ?? []) {
      if (sc.spec.behind) unsupported.push(`scene "${sc.id}" uses behind:true (subject matte requires underlying footage)`);
      if (sc.spec.cameraTarget === 'all' && sc.spec.camera?.length) unsupported.push(`scene "${sc.id}" uses cameraTarget:"all" (drives underlying footage camera)`);
      for (const layer of sc.spec.layers) {
        if ('backdrop' in layer && layer.backdrop) unsupported.push(`scene "${sc.id}" layer "${layer.id}" uses backdrop blur (requires underlying footage)`);
        if (layer.blend && layer.blend !== 'source-over') unsupported.push(`scene "${sc.id}" layer "${layer.id}" uses blend mode "${layer.blend}" (blends against underlying footage)`);
      }
    }
    for (const g of tl.gfx) {
      const b = g.fx?.find((f) => f.type === 'blend' && f.mode !== 'normal');
      if (b && b.type === 'blend') unsupported.push(`graphic "${g.id}" uses blend mode "${b.mode}" (blends against underlying footage)`);
    }
    if (unsupported.length) {
      throw new FrameError('E_INPUT', `alpha overlay export cannot render footage-dependent effects: ${unsupported.join('; ')}`, 'render normally (composited export) to include footage-dependent effects, or remove them before an alpha overlay export');
    }
    const alphaNotes: string[] = [];
    if (origBrollCount > 0) alphaNotes.push(`${origBrollCount} cutaway B-roll clip(s) omitted from graphics-only alpha overlay export`);

    const prores = info.encoders.has('prores_ks');
    const ext = prores ? 'mov' : 'webm';
    const out = opts.out ? path.resolve(opts.out) : project.rendersPath(`${baseName}-overlay.${ext}`);
    await fsp.mkdir(path.dirname(out), { recursive: true });
    const dur = frames / fps;
    progress(0.05, 'overlay');
    for (const { run, overlay } of vectors) {
      if (hooks.signal?.aborted) throw new FrameError('E_CANCELLED', 'render cancelled');
      if (await exists(overlay.seq)) continue;
      const tmp = tmpFor(overlay.seq, '');
      try {
        await rasterizeVectorRun(run, W, H, tmp, hooks.signal);
        await fsp.rename(tmp, overlay.seq).catch(async (e) => { if (!(await exists(overlay.seq))) throw e; });
      } finally {
        await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
      }
    }
    const maskFiles = await ensureMasks([
      ...sceneMedia.map((b) => [b.fx ?? [], b.d] as [Effect[], number]),
      ...gfxOverlays.map((g) => [g.fx ?? [], g.d] as [Effect[], number]),
    ], hooks.signal);
    const alphaPlan = alphaOverlayArgs({
      tl,
      placed,
      media,
      frames,
      W,
      H,
      gfxOverlays,
      sceneMedia,
      hasAssEvents: /^Dialogue:/m.test(compiled.ass),
      ...(hasFonts && { fontsDir: 'fonts' }),
      ...(maskFiles.size && { maskFiles }),
      prores,
      out,
    });
    await ffmpeg({
      cwd: work,
      args: await maybeScript(alphaPlan.args, work),
      frames,
      signal: hooks.signal,
      onProgress: (p) => progress(0.05 + p * 0.9, 'overlay'),
    });
    const v = await probe(out);
    progress(1, 'done');
    return { out, dur: r2(dur, 3), w: W, h: H, fps, units: 0, unitsCached: 0, audioCached: false, cacheHit: false, ms: Date.now() - t0, verified: { dur: v.dur, w: v.w ?? 0, h: v.h ?? 0, audio: v.audio }, ...(alphaNotes.length && { notes: alphaNotes }) };
  }

  // Behind-subject layers need a subject matte for every clip they overlap (optional model; transparent fallback).
  const mattes = new Map<string, string>();
  let matteNote: string | undefined;
  const behind = gfxOverlays.filter((o) => o.behind);
  if (behind.length) {
    const av = await matteAvailability();
    if (!av.ok) { matteNote = `behind-subject layers drawn in front: ${av.reason}`; for (const o of behind) delete o.behind; }
    else {
      for (const q of placed) {
        const m = media[q.clip.src];
        if (!m || m.kind !== 'video' || !behind.some((o) => o.at < q.start + q.dur && o.at + o.d > q.start)) continue;
        try { mattes.set(q.clip.id, await subjectMatte(info.ffmpeg, m.path, m.hash, q.clip.in, Math.max(0.1, q.clip.out - q.clip.in), tl.settings.fps, project.cachePath('mattes'))); }
        catch (e) { matteNote = (e as Error).message.slice(0, 200); }
      }
      if (!mattes.size) for (const o of behind) delete o.behind;
    }
  }

  // ---- units ----
  let units = planUnits(placed);
  let span: [number, number] | undefined;
  if (opts.range) {
    const [a, b] = opts.range;
    units = units.filter((u) => u.startFrame / fps < b && (u.startFrame + u.frames) / fps > a);
    if (!units.length) throw new FrameError('E_RANGE', `range ${a}-${b} is outside the timeline (0-${r2(frames / fps)})`);
    span = [units[0]!.startFrame / fps, (units[units.length - 1]!.startFrame + units[units.length - 1]!.frames) / fps];
  }
  if (scenes) {
    const intervals = [
      ...scenes.layers.map(({ at, d }) => ({ at, d })),
      ...scenes.media.map(({ ref, d }) => ({ at: ref.at!, d })),
      ...scenes.vectors.map(({ at, d }) => ({ at, d })),
    ];
    for (const unit of units) {
      // Compiled scene geometry already lies on the frame grid. Compare integer
      // boundaries so adjacent storyboard scenes cannot count as overlapping.
      const end = unit.startFrame + unit.frames;
      const inUnit = intervals.filter(({ at, d }) => {
        const first = Math.round(at * fps);
        return first < end && first + Math.round(d * fps) > unit.startFrame;
      });
      const events = inUnit.flatMap(({ at, d }) => {
        const s = Math.max(unit.startFrame, Math.round(at * fps));
        const e = Math.min(end, Math.round(at * fps) + Math.round(d * fps));
        return e > s ? [{ t: s, dt: 1 }, { t: e, dt: -1 }] : [];
      }).sort((a, b) => a.t - b.t || a.dt - b.dt);
      let active = 0, peak = 0;
      for (const ev of events) { active += ev.dt; if (active > peak) peak = active; }
      if (peak > 16 || inUnit.length > 48) {
        throw new FrameError('E_INPUT', 'a video render unit supports at most 16 concurrent (48 total) Visual Scene layers', 'reduce concurrent layers or split scenes across separate video units');
      }
    }
  }
  // In integer frames, matching the frame-exact placement of path runs in graph.ts.
  const overlaps = (g: { at: number; frames: number }, u: Unit) => {
    const first = Math.round(g.at * fps);
    return first < u.startFrame + u.frames && first + g.frames > u.startFrame;
  };
  const unitDir = project.cachePath('units');
  await fsp.mkdir(unitDir, { recursive: true });
  const unitHash = (u: Unit) =>
    hashOf({
      v: RENDERER_VERSION,
      s: tl.settings,
      enc,
      start: u.startFrame,
      frames: u.frames,
      clips: u.clips.map((p) => ({ c: { ...p.clip, id: undefined }, h: media[p.clip.src]!.hash, f: p.frames, t: p.transFrames, sf: p.startFrame - u.startFrame })),
      broll: tl.broll
        .map((b) => ({ b: { ...b, id: undefined, ref: undefined }, T: resolveRef(placed, b.ref), h: media[b.src]?.hash }))
        .filter((x) => x.T !== undefined && x.T < (u.startFrame + u.frames) / fps && x.T + x.b.d > u.startFrame / fps)
        .map((x) => ({ ...x, T: r2(x.T! - u.startFrame / fps, 4) })),
      ass: sha256(assWindow(compiled.ass, u.startFrame / fps, (u.startFrame + u.frames) / fps)),
      ...(layers.length || vectors.length ? {
        gfxFx: [
          ...layers
            .filter((g) => g.at < (u.startFrame + u.frames) / fps && g.at + g.d > u.startFrame / fps)
            .map((g) => ({ at: r2(g.at - u.startFrame / fps, 4), d: g.d, ass: sha256(g.ass), fx: g.fx, z: g.z ?? 10, ...(g.camera && { camera: g.camera }) })),
          ...vectors
            .filter(({ run }) => overlaps(run, u))
            .map(({ run, key }) => ({ at: r2(run.at - u.startFrame / fps, 4), d: run.d, vec: key, z: run.z, ...(run.behind && mattes.size && { behind: true }), ...(run.backdrop && { backdrop: run.backdrop }) })),
        ],
      } : {}),
      fonts: fontKey,
      ...(mattes.size && { mattes: u.clips.map((p) => mattes.get(p.clip.id) ? path.basename(mattes.get(p.clip.id)!) : null) }),
    });
  const hashes = units.map(unitHash);
  const unitFiles = hashes.map((h) => path.join(unitDir, `${h}.mp4`));
  let cachedUnits = 0;
  const todo: number[] = [];
  for (let i = 0; i < units.length; i++) {
    if ((await exists(unitFiles[i]!)) && (await validVideo(unitFiles[i]!))) cachedUnits++;
    else todo.push(i);
  }

  // ---- audio ----
  const sfxDir = project.cachePath('sfx');
  const sfxList: { file: string; t: number; vol: number }[] = [];
  const sfxUses = new Map<string, number>(); // rotate variants so repeated cues do not sound identical
  for (const s of tl.sfx) {
    const t = resolveRef(placed, s.ref);
    if (t === undefined) continue;
    const used = sfxUses.get(s.kind) ?? 0;
    sfxUses.set(s.kind, used + 1);
    sfxList.push({ file: await sfxFile(sfxDir, s.kind, used), t, vol: s.vol });
  }
  const audioRange = span ? { s: span[0], e: span[1] } : undefined;
  const duckEnvelope = tl.music?.duck && words.length
    ? words.map((w) => ({ t0: w.s, t1: w.e }))
    : undefined;
  const audioHash = hashOf({
    v: RENDERER_VERSION,
    a: AUDIO_VERSION,
    fps,
    // The per-clip audio hash covers everything the mixer reads for a clip (media, range, speed,
    // ramp, reverse, J/L offsets, per-clip post, volume/mute, length and crossfade). Keying the
    // final mix on anything less served a stale mix after audio-only edits.
    clips: clipAudio(placed, media, fps).map((c) => c.hash),
    master: tl.master ?? null,
    music: tl.music ? { ...tl.music, h: media[tl.music.src]?.hash } : null,
    duckEnvelope: duckEnvelope ?? null,
    sfx: sfxList.map((s) => [path.basename(s.file), r2(s.t, 3), s.vol]),
    lufs: tl.loudness,
    range: audioRange ?? null,
  });
  const audioFile = project.cachePath('audio', `${audioHash}.m4a`);
  const audioCached = (await exists(audioFile)) && (await validAudio(audioFile));

  const finalKey = hashOf({ hashes, audioHash });
  const outPath = opts.out ? path.resolve(opts.out) : project.rendersPath(`${baseName}${opts.preview ? '-preview' : ''}.mp4`);
  const markerFile = `${outPath}.tmep`;
  const expect = span ? span[1] - span[0] : frames / fps;
  // Phase 10: refuse early when the disk cannot hold the units, the audio stems and the output.
  await ensureDiskSpace(path.dirname(outPath), estimateRenderBytes(W, H, expect, quality));
  const verifyOutput = async (file: string) => {
    const v = await probe(file);
    if (Math.abs(v.dur - expect) > 2 / fps + 0.06 || v.w !== W || v.h !== H || !v.audio) {
      throw new FrameError('E_INTERNAL', `output verification failed: got ${v.dur}s ${v.w}x${v.h} audio=${v.audio}, expected ${r2(expect, 3)}s ${W}x${H}`);
    }
    // The container takes the longer stream's length: a picture that came out short would pass above and play
    // ahead of its sound. Check the picture itself.
    if (v.vdur !== undefined && Math.abs(v.vdur - expect) > 2 / fps + 0.02) {
      throw new FrameError('E_INTERNAL', `output verification failed: the picture is ${v.vdur}s but the edit is ${r2(expect, 3)}s (it would drift against the sound)`, 'a render unit came out short; re-render, and report the timeline if it repeats');
    }
    return v;
  };
  if ((await exists(outPath)) && (await fsp.readFile(markerFile, 'utf8').catch(() => '')) === finalKey) {
    try {
      const v = await verifyOutput(outPath);
      progress(1, 'cached');
      return { out: outPath, dur: v.dur, w: W, h: H, fps, units: units.length, unitsCached: units.length, audioCached: true, cacheHit: true, ms: Date.now() - t0, span, verified: { dur: v.dur, w: v.w ?? 0, h: v.h ?? 0, audio: v.audio } };
    } catch {
      await fsp.rm(markerFile, { force: true }).catch(() => {});
    }
  }

  const totalWork = todo.reduce((a, i) => a + units[i]!.frames, 0) + 1;
  const done = new Map<number, number>();
  const report = () => progress(Math.min(0.95, ([...done.values()].reduce((a, b) => a + b, 0) / totalWork) * 0.92), 'video');
  // Phase 9: unit parallelism is bounded by memory, not only CPU. libx264 already threads across all cores, so
  // two concurrent 1080×1920 'slow' encodes doubled peak memory (1.26 GB vs 0.63 GB) for ~4 % less time.
  const plan = unitParallelism({ w: W, h: H, preset: enc.preset, vcodec: enc.vcodec, cpus: os.cpus().length, budgetMB: opts.memoryBudgetMB });
  const requestedPar = opts.parallel ?? plan.parallel;

  // One controller for every ffmpeg child of this render: the first failure (or a caller
  // cancel) aborts the siblings. Temporary files are tracked and removed in `finally`.
  const ctrl = new AbortController();
  const onCallerAbort = () => ctrl.abort();
  if (hooks.signal?.aborted) ctrl.abort();
  hooks.signal?.addEventListener('abort', onCallerAbort, { once: true });
  const temps = new Set<string>();
  let audioStats: AudioStats | undefined;
  let admission: AdmissionGrant | undefined;
  let par = requestedPar;
  let failure: unknown;
  const isCancel = (e: unknown) => e instanceof FrameError && e.code === 'E_CANCELLED';
  const fail = (e: unknown) => {
    // keep the root cause: sibling processes killed by our own abort report E_CANCELLED
    if (failure === undefined || (isCancel(failure) && !isCancel(e))) failure = e;
    ctrl.abort();
  };

  try {
    if (todo.length > 0 || !audioCached) {
      admission = await admitRender({
        estUnitMB: plan.estUnitMB,
        requestedPar,
        budgetMB: plan.budgetMB,
        signal: ctrl.signal,
        onQueue: (info) => progress(0.01, `queued (mem ${info.activeRenders} active)`),
      });
      par = opts.parallel !== undefined ? Math.min(opts.parallel, admission.admittedPar) : admission.admittedPar;
    }
    // started first and handled immediately: a failed audio mix can never become an
    // unhandled rejection while video units are still rendering
    const audioTask = (async () => {
      if (audioCached) return;
      await fsp.mkdir(path.dirname(audioFile), { recursive: true });
      const tmp = tmpFor(audioFile, '.m4a');
      temps.add(tmp);
      // stems in bounded processes, then one final pass: no command grows with the timeline
      audioStats = await renderAudio({ tl, placed, media, sfx: sfxList, frames, parallel: Math.max(1, par), ...(duckEnvelope && { duckEnvelope }), ...(audioRange ? { range: audioRange } : {}), out: tmp, stemDir: project.cachePath('audio', 'stems'), work, signal: ctrl.signal, temps });
      await publish(tmp, audioFile, validAudio);
      temps.delete(tmp);
    })().catch(fail);

    for (const { run, overlay } of vectors) {
      if (ctrl.signal.aborted || !todo.some((i) => overlaps(run, units[i]!)) || (await exists(overlay.seq))) continue;
      const tmp = tmpFor(overlay.seq, '');
      try {
        await rasterizeVectorRun(run, W, H, tmp, ctrl.signal);
        // A concurrent render may publish the same content-addressed sequence first.
        await fsp.rename(tmp, overlay.seq).catch(async (e) => { if (!(await exists(overlay.seq))) throw e; });
      } catch (e) {
        fail(e);
      } finally {
        await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
      }
    }

    const maskFiles = await ensureMasks([
      ...placed.map((p) => [p.clip.fx ?? [], p.frames / fps] as [Effect[], number]),
      ...tl.broll.map((b) => [b.fx ?? [], b.d] as [Effect[], number]),
      ...gfxOverlays.map((g) => [g.fx ?? [], g.d] as [Effect[], number]),
    ], ctrl.signal);

    const vidstabMap = new Map<string, string>();
    if (hasVidstab) {
      for (const i of todo) {
        for (const p of units[i]!.clips) {
          const c = p.clip;
          const m = media[c.src];
          if (!c.stabilize || !m || m.kind !== 'video' || (c.freeze ?? 0) > 0 || c.hold !== undefined || vidstabMap.has(c.id)) continue;
          const key = hashOf({ v: 1, h: m.hash, in: c.in, out: c.out, sh: c.stabilize.shakiness ?? 5, ac: c.stabilize.accuracy ?? 10 });
          const cachedTrf = project.cachePath('vidstab', `${key}.trf`);
          const relName = `vs-${c.id}.trf`;
          if (!(await exists(cachedTrf))) {
            await fsp.mkdir(path.dirname(cachedTrf), { recursive: true });
            const sh = Math.min(10, Math.max(1, Math.round(c.stabilize.shakiness ?? 5)));
            const ac = Math.min(15, Math.max(1, Math.round(c.stabilize.accuracy ?? 10)));
            const dur = Math.max(0.1, c.out - c.in);
            const tmpTrfName = `tmp-${key}.trf`;
            await ffmpeg({
              args: ['-ss', String(c.in), '-t', String(dur), '-i', m.path, '-an', '-vf', `vidstabdetect=shakiness=${sh}:accuracy=${ac}:result=${tmpTrfName}`, '-f', 'null', '-'],
              cwd: path.dirname(cachedTrf),
              signal: ctrl.signal,
            });
            if (await exists(path.join(path.dirname(cachedTrf), tmpTrfName))) {
              await fsp.rename(path.join(path.dirname(cachedTrf), tmpTrfName), cachedTrf);
            }
          }
          if (await exists(cachedTrf)) {
            await fsp.copyFile(cachedTrf, path.join(work, relName));
            vidstabMap.set(c.id, relName);
          }
        }
      }
    }
    const encUnit: EncParams = {
      ...enc,
      ...(enc.vcodec === 'libx264' && { threads: Math.min(6, Math.max(1, os.cpus().length)) }),
      ...(vidstabMap.size && { vidstab: vidstabMap }),
      ...(mattes.size && { mattes }),
    };

    await pool(
      todo,
      par,
      async (i) => {
        const u = units[i]!;
        const tmp = tmpFor(unitFiles[i]!, '.mp4');
        temps.add(tmp);
        const { args } = unitArgs(tl, u, media, encUnit, placed, tmp, compiled.events ? 'gfx.ass' : undefined, hasFonts ? 'fonts' : undefined, gfxOverlays, maskFiles);
        await ffmpeg({
          args: await maybeScript(args, work),
          cwd: work,
          frames: u.frames,
          signal: ctrl.signal,
          onProgress: (p) => {
            done.set(i, p * u.frames);
            report();
          },
        });
        await publish(tmp, unitFiles[i]!, validVideo);
        temps.delete(tmp);
        done.set(i, u.frames);
        report();
      },
      () => ctrl.signal.aborted,
      fail,
    );
    await audioTask;
    if (failure === undefined && ctrl.signal.aborted) failure = new FrameError('E_CANCELLED', 'render cancelled');
    if (failure !== undefined) throw failure;

    // ---- concat + mux (stream copy) ----
    progress(0.96, 'mux');
    await fsp.mkdir(path.dirname(outPath), { recursive: true });
    const list = tmpFor(path.join(work, `concat-${finalKey}`), '.txt');
    temps.add(list);
    await fsp.writeFile(list, unitFiles.map((f) => `file '${toPosix(f).replace(/'/g, "'\\''")}'`).join('\n') + '\n');
    const tmpOut = tmpFor(outPath, '.mp4');
    temps.add(tmpOut);
    await ffmpeg({ args: ['-f', 'concat', '-safe', '0', '-i', list, '-i', audioFile, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', ...BT709_OUTPUT_TAGS, '-movflags', '+faststart', tmpOut], signal: ctrl.signal });
    await fsp.rename(tmpOut, outPath);
    temps.delete(tmpOut);
  } finally {
    await admission?.release();
    hooks.signal?.removeEventListener('abort', onCallerAbort);
    await Promise.all([...temps].map((f) => fsp.rm(f, { force: true }).catch(() => {})));
  }

  // ---- verify before writing cache marker ----
  let v: Awaited<ReturnType<typeof probe>>;
  try {
    v = await verifyOutput(outPath);
    await fsp.writeFile(markerFile, finalKey);
  } catch (e) {
    await fsp.rm(markerFile, { force: true }).catch(() => {});
    throw e;
  }
  progress(1, 'done');
  return {
    out: outPath,
    dur: r2(expect, 3),
    w: W,
    h: H,
    fps,
    units: units.length,
    unitsCached: cachedUnits,
    parallel: { units: par, estUnitMB: plan.estUnitMB, budgetMB: admission?.budgetMB ?? plan.budgetMB },
    ...(admission && { admission: { budgetMB: admission.budgetMB, allocatedMB: admission.allocatedMB, waitedMs: admission.waitedMs, activeAtStart: admission.activeAtStart, hostFreeMB: admission.freeMB } }),
    ...(mattes.size && { mattes: mattes.size }), ...(matteNote && { notes: [matteNote] }),
    audioCached,
    ...(audioStats ? { audioStems: audioStats.stems, audioStemsCached: audioStats.stemsCached } : {}),
    cacheHit: false,
    ms: Date.now() - t0,
    span: span ? [r2(span[0], 3), r2(span[1], 3)] : undefined,
    verified: { dur: v.dur, w: v.w ?? 0, h: v.h ?? 0, audio: v.audio },
  };
}

/** Extract a few frames as a contact sheet (for agents that can view images). */
export async function contactSheet(video: string, out: string, n = 4, width = 270): Promise<string> {
  const v = await probe(video);
  const total = Math.max(1, Math.floor(v.dur * (v.fps ?? 30)));
  const sel = Array.from({ length: n }, (_, i) => `eq(n,${Math.floor(((i + 1) * total) / (n + 1))})`).join('+');
  await ffmpeg({ args: ['-i', video, '-vf', `select='${sel}',scale=${width}:-2,tile=${n}x1`, '-frames:v', '1', '-update', '1', out] });
  return out;
}

/** Extract high-resolution beat-aligned PNG frames (≥ 540 px wide) + contact sheet for multimodal visual review. */
export async function reviewFrames(video: string, outDir: string, timestamps: number[], width = 640, opts: { contact?: boolean } = {}): Promise<{ sheet?: string; frames: { t: number; file: string }[] }> {
  await fsp.mkdir(outDir, { recursive: true });
  const v = await probe(video);
  const w = Math.max(540, Math.round(width));
  const cleanTimes = [...new Set(timestamps.map((t) => Math.max(0, Math.min(Math.max(0, v.dur - 0.05), Math.round(t * 100) / 100))))].sort((a, b) => a - b).slice(0, 16);
  const frames: { t: number; file: string }[] = [];
  for (const [i, t] of cleanTimes.entries()) {
    const f = path.join(outDir, `beat-${String(i + 1).padStart(2, '0')}-${Math.round(t * 1000)}ms.png`);
    await ffmpeg({ args: ['-ss', String(t), '-i', video, '-frames:v', '1', '-vf', `scale=${w}:-2`, '-update', '1', f] }).catch(() => undefined);
    if (await exists(f)) frames.push({ t, file: f });
  }
  let sheet: string | undefined;
  if (frames.length && opts.contact !== false) {
    sheet = path.join(outDir, 'review-sheet.png');
    await contactSheet(video, sheet, Math.min(8, frames.length), w).catch(() => { sheet = undefined; });
  }
  return { ...(sheet && { sheet }), frames };
}

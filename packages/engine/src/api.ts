/**
 * FRAME engine facade: the single API used by both the MCP server and the CLI.
 * Every function takes a small input object, does the heavy work locally, persists
 * results to the project, and returns a compact, detail-shaped object.
 */
import { creativeCritique, type ReviewEvidence, type ReviewerKind, type InspectedFrameEvidence } from '../../render/src/creative-qa.ts';
import { loadSkillManifest, recommendSkills } from './skills-router.ts';
import {
  PREFERENCE_DOMAINS,
  loadPreferenceStore,
  recordPreferenceDecisions,
  confirmHumanPreferences,
  updatePreferences,
  revertPreferences,
  resetPreferences,
  quarantinePreferences,
  restoreQuarantinedPreferences,
  type ActivePreferences,
  type PreferenceActor,
  type PreferenceDomain,
  type PreferenceObservation,
} from './preferences.ts';
import path from 'node:path';
import os from 'node:os';
import { retryTransient } from '../../core/src/util.ts';
import { randomUUID } from 'node:crypto';
import { promises as fsp, statSync } from 'node:fs';
import {
  Project,
  type Detail,
  type Timeline,
  type Word,
  type Asset,
  FrameError,
  asFrameError,
  shape,
  mediaHash,
  hashOf,
  sha256,
  readJsonOr,
  writeJson,
  exists,
  r2,
  applyOps,
  diffTimelines,
  layout,
  timelineWords,
  duration,
  emptyTimeline,
  resolveRef,
  resolveAnchor,
  fmtTime,
  OP_SCHEMAS,
  TRANSITIONS,
  fxSummary,
  type Ratio,
  RATIOS,
  VERSION,
  PROTOCOL,
  visualSceneSchema,
  assertSafeId,
  isUncOrDevicePath,
  parseAllowedRoots,
  resolveContainedPath,
  computeEnvelope,
  quietAt,
  retimeToVoice,
  parseOpString,
  addTransition,
  storedMotion,
  motionOnTimeline,
  followFromTrack,
  cropShare,
  srcToTl,
  MOTION_KINDS,
  type Envelope,
  type TakeEdge,
} from '../../core/src/index.ts';
import { eventLine, expandMotion, parseMotionString } from './motion-labels.ts';
import { checkMovement } from '../../media/src/movement.ts';
import { run } from '../../media/src/exec.ts';
import { critiqueSequence } from '../../story/src/graphics-critic.ts';
import { findMoments } from '../../story/src/moments.ts';
import { expandStory, labelsBySentence, parseStoryString, storedStory } from './story-labels.ts';
import { readingLang } from '../../speech/src/lexicon.ts';
import { readStory, sentenceTable } from '../../story/src/story-read.ts';
import { chooseStructure, fitStructure, type StructureFit } from '../../story/src/structure.ts';
import { GENRES as STRUCTURE_GENRES, loadStructure, loadStructures } from '../../story/src/structures.ts';
import { planDirection } from '../../story/src/direct.ts';
import { maxCameraScale } from '../../story/src/camera.ts';
import { probe, detectSilence, extractSpeechWav, ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { restoreVideo } from '../../media/src/restore.ts';
import { takeEdges } from '../../media/src/settle.ts';
import { presenterHead, type HeadBox } from '../../media/src/subject.ts';
import { speechMap, alignAudit } from '../../media/src/speech.ts';
import { analyzeReferenceReel, type ReferenceOptions, type ReferencePacing } from '../../media/src/reference.ts';
import { colourStats, extractReferencePalette, styleFromAnalysis, type StyleProfile } from '../../media/src/style.ts';
import { type Transcript, makeTranscript, parseSubtitles, parseTranscriptJson, transcriptText } from '../../speech/src/transcript.ts';
import { cleanSpeechWav, phraseChunks, cutWav, mergeChunkWords, contentCheck, transcriptScore, type ContentCheck } from '../../speech/src/robust.ts';
import { transcribeWhisperCpp, transcribeFasterWhisper, whisperCppBatch, fasterWhisperBatch, findWhisperCpp, resolveGgmlModel, hasFasterWhisper, engineStatus, hasSherpa, transcribeSherpa, sherpaModel } from '../../speech/src/engines.ts';
import { sentences, speechStats, keywords, searchSentences } from '../../speech/src/analyze.ts';
import { planTimeline } from '../../story/src/planner.ts';
import { loadStylePack } from '../../story/src/style-pack.ts';
import { styleCheck } from '../../render/src/style-qa.ts';
import { judge, settleFindings, cutFindings, graphicsFindings, dropoutFindings, type CheckFinding } from '../../render/src/self-check.ts';
import { rhythmFindings, structureFindings } from '../../render/src/craft-checks.ts';
import { motionFindings } from '../../render/src/motion-checks.ts';
import { audioEnvelope } from '../../media/src/speaker.ts';
import { AUTO_GRAPHIC_PRESETS } from '../../story/src/autographics.ts';
import { STRUCTURES } from '../../story/src/creative.ts';
import { compileIntent } from '../../story/src/compiler.ts';
import { compileStoryboard, storyboardSchema, STORYBOARD_FPS } from '../../story/src/storyboard.ts';
export { planScript } from '../../story/src/script.ts';
import { EASES } from '../../core/src/effects.ts';
import { GENRES } from '../../story/src/director.ts';
import { compilePreset, PRESET_KINDS, STYLE_PROFILES } from '../../story/src/presets.ts';
import { TEMPLATES } from '../../story/src/templates.ts';
import { gridPresenter } from '../../story/src/treatments.ts';
import { BEAT_KINDS, DIRECTION_SCHEMA } from './direction.ts';
import { discoverFontFamilies, FONT_ROLES, FONT_STACKS, resolveFont } from '../../motion/src/fonts.ts';
import { PRESET_NAMES, presetCatalog } from '../../motion/src/presets.ts';
import { compileScenes, diagnoseScenes, sceneRange } from '../../motion/src/scene.ts';
import { applyCaptionFixes, captionScenes } from '../../motion/src/captions.ts';
import { planVisuals, captionPaging, VISUALS_SCENE_PREFIX, VISUALS_TAG, type VScreen } from '../../story/src/visuals.ts';
import { ICON_NAMES } from '../../motion/src/icons.ts';
import { SFX, SFX_KINDS } from '../../render/src/sfx.ts';
import { musicBedFile, barsFor, MUSIC_MOODS, MUSIC_MOOD_IDS } from '../../render/src/music-gen.ts';
import { renderTimeline, contactSheet, reviewFrames, type RenderOptions } from '../../render/src/render.ts';
import { runInspector } from '../../render/src/inspector.ts';
import { reviewSampleTimes } from '../../render/src/review-sampling.ts';
import { compareSheet, phoneSheet, proportionalTimes, CRITIQUE_QUESTIONS } from '../../render/src/review-sheet.ts';
import { footageFindings, sourceToOutput } from '../../render/src/footage-qa.ts';
import { editorialFindings, type EditorialOptions } from '../../render/src/editorial-qa.ts';
import { analyzeFootage, extractFrameText, FOOTAGE_VERSION, type FootageAnalysis } from '../../media/src/footage.ts';
import { analyzeAudioEvidence, compareAudioSources, type AudioEvidence } from '../../media/src/audio-intel.ts';
import { diarizeAudio, diarizeAvailability, reconcileAudioVisualSpeakers, type DiarizationResult } from '../../media/src/diarize.ts';
import { analyzeMatchCut, type MatchCutAnalysis } from '../../media/src/matchcut.ts';
import { modelStatus, installModels } from '../../media/src/models.ts';
import { LIBRARY_SCHEMA, ASSET_KINDS, classifyAudioMood, describeAsset, duplicates as libraryDuplicates, search as librarySearch, recommend as libraryRecommend, similar as librarySimilar, locateInLibrary, verifyLicence, makeLicence, type Library, type EntryMeta, type AssetKind } from '../../media/src/library.ts';
import { beatGrid, pcm, SYNC_RATE } from '../../media/src/sync.ts';
import { embedFile } from '../../media/src/semantic.ts';
import { editingBrief, BRIEF_TASKS, type BriefTask } from '../../story/src/brief.ts';
import { buildPlan, refreshPlan, applyOverrides, compilePlan, type EditPlan, type Override } from '../../story/src/plan.ts';
import { computeShotMatch, measureSignalStats, gradeToMatch, exposureCorrection, type LumaStats } from '../../render/src/color.ts';
import { matchFraming } from '../../story/src/match.ts';
import { startJob, waitJob, cancelJob, jobView, readJob } from '../../render/src/jobs.ts';

export interface Ctx {
  project: string;
  detail: Detail;
  actor?: PreferenceActor;
  /** Trusted host attestation; never populated from CLI arguments or MCP request data. */
  reviewAuthority?: 'independent-critic';
  projectRoots?: string[];
  mediaRoots?: string[];
  outRoots?: string[];
}

export async function verifyReviewEvidence(
  p: Project,
  ctx: Ctx,
  raw: Partial<ReviewEvidence> | undefined,
): Promise<(ReviewEvidence & { verifiedFramesCount: number }) | undefined> {
  if (!raw || !Array.isArray(raw.inspectedFrames)) return undefined;
  const actor = ctx.actor ?? 'agent';
  const kind: ReviewerKind = raw.reviewerKind === 'human' || raw.reviewerKind === 'independent-critic' ? raw.reviewerKind : 'agent-self-review';
  if (actor === 'agent' && kind === 'human') {
    throw new FrameError('E_SECURITY', 'agent sessions cannot claim reviewerKind:"human"; use agent-self-review or independent-critic with verified inspectedFrames');
  }
  if (kind === 'independent-critic' && ctx.reviewAuthority !== 'independent-critic') {
    throw new FrameError('E_SECURITY', 'independent critic review requires trusted host attestation; a reviewerKind request alone cannot establish independence');
  }
  const verified: InspectedFrameEvidence[] = [];
  for (const item of raw.inspectedFrames.slice(0, 24)) {
    if (!item || typeof item.path !== 'string' || !item.path.trim()) continue;
    const obs = typeof item.observation === 'string' ? item.observation.trim() : '';
    let resolved: string | undefined;
    try {
      resolved = await resolveSafePath(item.path, p.root, ctx.outRoots ?? [p.root], 'inspected frame');
    } catch {
      resolved = undefined;
    }
    let onDisk = false;
    let bytes = 0;
    let fileSha = '';
    if (resolved && /\.(png|jpe?g|webp)$/i.test(resolved)) {
      try {
        const buf = await fsp.readFile(resolved);
        bytes = buf.byteLength;
        fileSha = sha256(buf);
        const shaOk = !item.sha256 || item.sha256 === fileSha;
        onDisk = bytes >= 512 && shaOk && obs.length >= 8;
      } catch {
        onDisk = false;
      }
    }
    verified.push({
      path: resolved ? path.relative(p.root, resolved).replace(/\\/g, '/') : item.path,
      ...(typeof item.time === 'number' && { time: item.time }),
      observation: obs,
      bytes,
      ...(fileSha && { sha256: fileSha }),
      verifiedOnDisk: onDisk,
    });
  }
  const verifiedFramesCount = verified.filter((f) => f.verifiedOnDisk).length;
  return {
    reviewerKind: kind,
    inspectedFrames: verified,
    verifiedFramesCount,
    ...(typeof raw.findingsCount === 'number' && { findingsCount: raw.findingsCount }),
    ...(raw.verdict && { verdict: raw.verdict }),
    ...(typeof raw.summary === 'string' && raw.summary.trim() && { summary: raw.summary.trim().slice(0, 500) }),
    ...(typeof raw.recordedAt === 'string' && { recordedAt: raw.recordedAt }),
    ...(typeof raw.rev === 'number' && { rev: raw.rev }),
    ...(raw.reviewSource && { reviewSource: raw.reviewSource }),
  };
}

export async function resolveSafePath(raw: string, base: string, roots: string[] | undefined, label: string): Promise<string> {
  if (roots && roots.length) return resolveContainedPath(raw, roots, label);
  if (isUncOrDevicePath(raw)) throw new FrameError('E_SECURITY', `${label} cannot use UNC or device paths: ${raw}`);
  return path.resolve(base, raw);
}

export async function openProject(dir: string, create = true, projectRoots?: string[]): Promise<Project> {
  const safeDir = await resolveSafePath(dir, process.cwd(), projectRoots, 'project');
  return Project.open(safeDir, { create });
}

// ---------------------------------------------------------------- import
export async function importMedia(ctx: Ctx, inp: { paths: string[] }): Promise<Record<string, unknown>> {
  const p = await openProject(ctx.project, true, ctx.projectRoots);
  const envRoots = parseAllowedRoots();
  const allowed = ctx.mediaRoots ?? (envRoots.length ? [ctx.project, ...envRoots] : undefined);
  const out: Record<string, unknown>[] = [];
  for (const raw of inp.paths) {
    const file = await resolveSafePath(raw, ctx.project, allowed, 'import path');
    if (!(await exists(file))) throw new FrameError('E_NOT_FOUND', `file not found: ${raw}`);
    const pr = await probe(file);
    const { asset, existed } = await p.addAsset({
      kind: pr.kind,
      path: file,
      name: path.basename(file),
      hash: mediaHash(file),
      dur: pr.dur,
      w: pr.w,
      h: pr.h,
      fps: pr.fps,
      audio: pr.audio,
      vcodec: pr.vcodec,
      acodec: pr.acodec,
      ...(pr.alead !== undefined && { alead: pr.alead }),
      size: statSync(file).size,
    });
    out.push(
      shape(ctx.detail, { id: asset.id, dur: asset.dur }, { kind: asset.kind, ...(asset.w ? { res: `${asset.w}x${asset.h}`, fps: asset.fps } : {}), audio: asset.audio, ...(existed ? { existed: true } : {}), ...(asset.tr ? { transcribed: true } : {}) }, { path: asset.path, hash: asset.hash }),
    );
  }
  return { ok: 1, assets: out };
}

// ---------------------------------------------------------------- footage restoration
/** Restore a low-res / blocky clip (deblock, denoise, one sharp upscale, light sharpen) into a NEW imported asset. The original stays. */
export async function restore(ctx: Ctx, inp: { asset: string; height?: number; strength?: number; flip?: boolean; noGpu?: boolean }): Promise<Record<string, unknown>> {
  const p = await openProject(ctx.project, true, ctx.projectRoots);
  const a = await p.asset(inp.asset);
  if (a.kind !== 'video') throw new FrameError('E_INPUT', 'restore requires a video asset');
  const out = p.workPath('restored', `${a.id}-restored.mp4`);
  const r = await restoreVideo(a.path, out, {
    ...(inp.height !== undefined && { height: inp.height }),
    ...(inp.strength !== undefined && { strength: inp.strength }),
    ...(inp.flip && { flip: true }),
    ...(inp.noGpu && { noGpu: true }),
  });
  const imp = await importMedia(ctx, { paths: [out] });
  return { ok: 1, action: 'restore', from: a.id, res: `${r.w}x${r.h}`, scaler: r.scaler, ...(r.note && { note: r.note }), assets: imp.assets };
}

// ---------------------------------------------------------------- reference-reel analysis
/** Compact, cached cut/pacing metrics (plus full StyleProfile when style:true); no external API or AI tokens required. */
export async function reference(ctx: Ctx, inp: { asset: string; style?: boolean } & ReferenceOptions): Promise<Record<string, unknown>> {
  const p = await openProject(ctx.project);
  const a = await p.asset(inp.asset);
  if (a.kind !== 'video') throw new FrameError('E_INPUT', 'reference analysis requires an imported video asset');
  const options: ReferenceOptions = {
    threshold: inp.threshold ?? 0.3,
    sampleFps: inp.sampleFps ?? 15,
    maxSeconds: inp.maxSeconds ?? 120,
    minGapSec: inp.minGapSec ?? 0.2,
  };
  if (!Object.values(options).every((n) => typeof n === 'number' && Number.isFinite(n)) ||
      options.threshold! < 0.05 || options.threshold! > 0.8 ||
      options.sampleFps! < 2 || options.sampleFps! > 30 ||
      options.maxSeconds! < 1 || options.maxSeconds! > 300 ||
      options.minGapSec! < 0.1 || options.minGapSec! > 2) {
    throw new FrameError('E_INPUT', 'invalid reference analysis settings');
  }
  const key = hashOf({ kind: 'reference-pacing-v1', media: a.hash, options });
  const file = p.cachePath('ref', key + '.json');
  let result = await readJsonOr<ReferencePacing | undefined>(file, undefined);
  const cached = !!result;
  if (!result) {
    result = await analyzeReferenceReel(a.path, options);
    await writeJson(file, result, false);
  }
  let styleProfile: StyleProfile | undefined;
  if (inp.style) {
    const sFile = p.cachePath('ref', hashOf({ kind: 'reference-style-v1', media: a.hash, maxSeconds: options.maxSeconds }) + '.json');
    styleProfile = await readJsonOr<StyleProfile | undefined>(sFile, undefined);
    if (!styleProfile) {
      const [{ analysis }, col, pal] = await Promise.all([
        footageAnalysis(p, { asset: a.id, faces: true, ocr: true, maxSeconds: options.maxSeconds }),
        colourStats(a.path, options.maxSeconds),
        extractReferencePalette(a.path, options.maxSeconds),
      ]);
      styleProfile = styleFromAnalysis(analysis, col, pal);
      await writeJson(sFile, styleProfile, false);
    }
  }
  return shape(ctx.detail,
    { ok: 1, asset: a.id, cuts: result.cutCount, pacing: result.pacing, analyzedSeconds: result.analyzedSeconds, ...(cached ? { cached: true } : {}), ...(styleProfile && { style: styleProfile }) },
    { meanShotSec: result.meanShotSec, medianShotSec: result.medianShotSec, cutsPerMinute: result.cutsPerMinute,
      cutTimes: result.cuts.slice(0, 24), ...(result.cuts.length > 24 ? { remainingCuts: result.cuts.length - 24 } : {}),
      truncated: result.truncated, method: result.method },
    { file: path.relative(ctx.project, file), width: result.width, height: result.height,
      fps: result.fps, threshold: result.threshold, sampleFps: result.sampleFps });
}

// ---------------------------------------------------------------- transcripts
async function loadTranscript(p: Project, a: Asset): Promise<Transcript | undefined> {
  if (!a.tr) return undefined;
  return onPictureClock(await readJsonOr<Transcript | undefined>(p.cachePath('tr', `${a.tr}.json`), undefined), a);
}

/** The language the takes were transcribed in (the first that names one), for the story reader's lexicon. */
async function spokenLang(p: Project, srcs: string[]): Promise<string | undefined> {
  for (const id of srcs) {
    const a = await p.asset(id).catch(() => undefined);
    const tr = a && await loadTranscript(p, a);
    if (tr?.lang && tr.lang !== 'und') return tr.lang;
  }
  return undefined;
}

const leads = new Map<string, number>();
/** The asset's audio lead: measured at import, or probed once for assets imported before that. */
async function leadOf(a: Asset): Promise<number> {
  if (a.alead !== undefined) return a.alead;
  if (!leads.has(a.path)) leads.set(a.path, a.audio && a.kind === 'video' ? ((await probe(a.path).catch(() => undefined))?.alead ?? 0) : 0);
  return leads.get(a.path)!;
}

/**
 * A transcript made before speech audio was put on the picture's clock has every word early by the audio's lead
 * (0.3 s on a phone take: cuts clip word ends and the next take opens on silence). Its times move to the picture's clock.
 * Imported subtitles already run on the player's clock and are left alone.
 */
export async function onPictureClock(tr: Transcript | undefined, a: Asset): Promise<Transcript | undefined> {
  if (!tr || tr.clock === 'picture' || tr.engine === 'import') return tr;
  const lead = await leadOf(a);
  return lead ? { ...tr, words: tr.words.map((w) => ({ ...w, s: r2(w.s + lead, 3), e: r2(w.e + lead, 3) })), clock: 'picture' } : tr;
}

export async function transcriptsFor(p: Project, ids: Iterable<string>): Promise<Record<string, Word[] | undefined>> {
  const out: Record<string, Word[] | undefined> = {};
  for (const id of new Set(ids)) {
    const a = await p.asset(id);
    const tr = await loadTranscript(p, a);
    const words = tr?.words;
    // Each word starts where its voice does: a recogniser times some in the silence before them (a take's first word
    // above all), which opened takes on silence and showed captions before the voice. Imported timings are a person's
    // (or a script's) and are kept as given.
    out[id] = words && a.audio && tr?.engine !== 'import' ? retimeToVoice(words, (await envelopesFor(p, [id]))[id]) : words;
  }
  return out;
}

interface SpeechOptions { engine?: string; lang?: string; model?: string; prompt?: string; glossary?: string[]; force?: boolean; signal?: AbortSignal; clean?: boolean; byPhrase?: boolean | 'auto'; tryLangs?: string[] }

function transcriptKey(a: Asset, engine: string, inp: SpeechOptions, fileHash?: string): string {
  // sherpa-onnx models come from an environment directory: the directory is part of the key.
  const model = inp.model ?? (engine === 'sherpa-onnx' ? sherpaModel() ?? null : null);
  return hashOf({ a: a.hash, engine, lang: inp.lang ?? 'auto', model, prompt: inp.prompt ?? null, ...(inp.glossary?.length && { glossary: inp.glossary }), f: fileHash ?? null,
    ...(inp.clean && { clean: 1 }), ...(inp.byPhrase === true && { byPhrase: 1 }), ...(inp.tryLangs?.length && { tryLangs: inp.tryLangs }) });
}

async function speechWav(p: Project, a: Asset, signal?: AbortSignal): Promise<string> {
  // `.pc`: on the picture's clock (older cached wavs dropped the audio's lead).
  const wav = p.cachePath('wav', `${a.hash}.pc.wav`);
  if (await exists(wav)) return wav;
  const tmp = p.cachePath('wav', `${a.hash}.${randomUUID()}.tmp.wav`);
  try {
    await extractSpeechWav(a.path, tmp, signal);
    await retryTransient(() => fsp.rename(tmp, wav), 16);
    return wav;
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

function validateTranscript(tr: Transcript, a: Asset): void {
  if (!tr.words.length) throw new FrameError('E_ENGINE_FAILED', 'transcript is empty');
  const last = tr.words.at(-1)!;
  if (last.s > a.dur + 1) throw new FrameError('E_INPUT', `transcript extends past media end (${r2(last.s)}s > ${r2(a.dur)}s)`, 'is this the right file?');
}

async function saveTranscriptText(p: Project, a: Asset, lines: ReturnType<typeof sentences>) {
  const txt = p.rendersPath('..', 'transcripts', `${a.id}.txt`);
  await fsp.mkdir(path.dirname(txt), { recursive: true });
  await fsp.writeFile(txt, lines.map((line) => `[${fmtTime(line.s)}] ${line.text}`).join('\n') + '\n');
  return txt;
}

/** Languages Whisper often reads better in Hindi mode (shared Devanagari-adjacent vocabulary, far more Hindi training data). */
const INDIC_VIA_HINDI = new Set(['gu', 'mr', 'pa', 'ne', 'bn', 'ur', 'sd', 'raj']);

/** One recognition pass over a 16 kHz mono wav, whole or phrase by phrase. */
async function recognise(p: Project, engine: string, wav: string, key: string, o: { lang?: string; model?: string; prompt?: string; signal?: AbortSignal }, phrases?: { s: number; e: number; core: [number, number] }[], ff?: string): Promise<Transcript> {
  const opts = { lang: o.lang, model: o.model, prompt: o.prompt, signal: o.signal };
  if (!phrases) {
    if (engine === 'whisper.cpp') return transcribeWhisperCpp(wav, p.workPath(`wcpp-${key}`), opts);
    if (engine === 'faster-whisper') return transcribeFasterWhisper(wav, opts);
    if (engine === 'sherpa-onnx') return transcribeSherpa(wav, { lang: o.lang, model: o.model, signal: o.signal });
    throw new FrameError('E_INPUT', `unknown engine "${engine}"`, 'engines: auto, whisper.cpp, faster-whisper, sherpa-onnx, import');
  }
  const dir = p.workPath(`phrases-${key}-${randomUUID().slice(0, 8)}`);
  await fsp.mkdir(dir, { recursive: true });
  try {
    const wavs: string[] = [];
    for (const [i, c] of phrases.entries()) wavs.push(await cutWav(ff!, wav, c.s, c.e, path.join(dir, `p${i}.wav`), o.signal));
    let parts: (Transcript | Error)[];
    if (engine === 'whisper.cpp') parts = await whisperCppBatch(wavs, dir, opts);
    else if (engine === 'faster-whisper') parts = await fasterWhisperBatch(wavs, dir, opts);
    else parts = await Promise.all(wavs.map((w) => transcribeSherpa(w, { lang: o.lang, model: o.model, signal: o.signal }).catch((e: Error) => e)));
    const ok = parts.find((x): x is Transcript => !(x instanceof Error));
    if (!ok) throw parts[0] as Error;
    const words = mergeChunkWords(phrases, parts.map((x) => (x instanceof Error ? undefined : x.words)));
    return makeTranscript(ok.engine, ok.lang, words, { model: ok.model, approx: parts.some((x) => !(x instanceof Error) && x.approx) });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

export async function transcribe(ctx: Ctx, inp: { asset: string; engine?: string; lang?: string; model?: string; file?: string; prompt?: string; glossary?: string[]; force?: boolean; signal?: AbortSignal; clean?: boolean; byPhrase?: boolean | 'auto'; tryLangs?: string[] }): Promise<Record<string, unknown>> {
  const p = await openProject(ctx.project);
  const a = await p.asset(inp.asset);
  if (a.kind === 'image') throw new FrameError('E_INPUT', `${a.id} is an image`);
  if (!a.audio && !inp.file) throw new FrameError('E_MEDIA', `${a.id} has no audio stream`);
  let engine = inp.engine ?? 'auto';
  if (engine === 'auto') {
    if (inp.file) engine = 'import';
    else if ((await findWhisperCpp()) && (await resolveGgmlModel(inp.model))) engine = 'whisper.cpp';
    else if (await hasFasterWhisper()) engine = 'faster-whisper';
    else if (await hasSherpa({ model: inp.model })) engine = 'sherpa-onnx';
    else throw new FrameError('E_ENGINE_MISSING', 'no local speech engine installed', 'run `frame setup` to see options and sizes (Windows: `frame setup --only speech-windows --confirm` installs whisper.cpp + a model without Python), or import subtitles: transcribe with file:"subs.srt|.vtt|.json"');
  }
  const envRoots = parseAllowedRoots();
  const allowed = ctx.mediaRoots ?? (envRoots.length ? [ctx.project, ...envRoots] : undefined);
  const safeImportFile = inp.file ? await resolveSafePath(inp.file, ctx.project, allowed, 'transcript file') : undefined;
  const fileHash = safeImportFile ? mediaHash(safeImportFile) : undefined;
  const key = transcriptKey(a, engine, inp, fileHash);
  const cacheFile = p.cachePath('tr', `${key}.json`);
  let tr = inp.force ? undefined : await onPictureClock(await readJsonOr<Transcript | undefined>(cacheFile, undefined), a);
  const cached = !!tr;
  const t0 = Date.now();
  const effectivePrompt = [inp.prompt, inp.glossary?.length ? `Vocabulary: ${inp.glossary.join(', ')}` : undefined].filter(Boolean).join('. ') || undefined;
  if (!tr) {
    if (engine === 'import') {
      if (!safeImportFile || !inp.file) throw new FrameError('E_INPUT', 'engine "import" needs file');
      const text = await fsp.readFile(safeImportFile, 'utf8');
      const isJson = /\.json$/i.test(inp.file) || text.trimStart().startsWith('{');
      const parsed = isJson ? parseTranscriptJson(text) : { words: parseSubtitles(text), lang: undefined, approx: true };
      tr = makeTranscript('import', inp.lang && inp.lang !== 'auto' ? inp.lang : (parsed.lang ?? 'und'), parsed.words, { approx: parsed.approx });
    } else {
      // Recognition the way the approved hand edits did it: optionally on cleaned audio, optionally phrase by phrase, optionally
      // in several language modes, keeping the transcript that covers the most measured speech with the most confidence.
      const ff = (await ffmpegInfo()).ffmpeg;
      const rawWav = await speechWav(p, a, inp.signal);
      let cleanWav: string | undefined;
      const cleaned = async () => {
        if (!cleanWav) { const out = p.cachePath('wav', `${a.hash}.pc.clean.wav`); cleanWav = (await exists(out)) ? out : await cleanSpeechWav(ff, rawWav, out, inp.signal); }
        return cleanWav;
      };
      // Speech is measured once, on the original audio, so every attempt is judged against the same spans.
      const map = await speechMap(ff, rawWav);
      const phrases = map.spans.length ? phraseChunks(map.spans, map.dur) : undefined;
      const tried: { lang: string; clean: boolean; byPhrase: boolean; tr: Transcript; check: ContentCheck; score: number }[] = [];
      const attempt = async (lang: string | undefined, clean: boolean, byPhrase: boolean) => {
        if (tried.some((x) => x.lang === (lang ?? 'auto') && x.clean === clean && x.byPhrase === byPhrase)) return;
        const t = await recognise(p, engine, clean ? await cleaned() : rawWav, key, { lang, model: inp.model, prompt: effectivePrompt, signal: inp.signal }, byPhrase ? phrases : undefined, ff);
        const check = contentCheck(t.words, map, t.lang);
        tried.push({ lang: lang ?? 'auto', clean, byPhrase, tr: t, check, score: transcriptScore(check) });
      };
      const auto = (inp.byPhrase ?? 'auto') === 'auto';
      const weak = (c: ContentCheck) => c.coverage < 0.85 || c.degenerate || c.density < 1;
      for (const lang of inp.tryLangs?.length ? inp.tryLangs : [inp.lang]) {
        await attempt(lang, !!inp.clean, inp.byPhrase === true && !!phrases);
        const last = tried[tried.length - 1]!;
        // A pass that leaves measured speech without words is retried phrase by phrase.
        if (auto && phrases && weak(last.check)) await attempt(lang, !!inp.clean, true);
      }
      // Non-English speech, nothing chosen by the caller: escalate the way the approved hand edits did. On a Gujarati shop clip the
      // default pass dropped two sentences; cleaned audio read in Hindi mode recovered them (sizes, "imported", "reasonable rate").
      const first = tried.reduce((x, y) => (y.score > x.score ? y : x));
      const detected = first.tr.lang;
      if (auto && !inp.tryLangs?.length && inp.clean === undefined && !/^(en|und)$/i.test(detected) && a.dur <= 600) {
        await attempt(inp.lang, true, false);
        if (INDIC_VIA_HINDI.has(detected)) await attempt('hi', true, false);
      }
      const best = tried.reduce((x, y) => (y.score > x.score ? y : x));
      tr = { ...best.tr, ...(tried.length > 1 && { tried: tried.map((x) => ({ lang: x.lang, clean: x.clean, byPhrase: x.byPhrase, detected: x.tr.lang, score: x.score, coverage: x.check.coverage, meanP: x.check.meanP, density: x.check.density, words: x.tr.words.length, ...(x.check.degenerate && { degenerate: true }), ...(x === best && { chosen: true }) })) }) } as Transcript;
    }
    validateTranscript(tr, a);
    await writeJson(cacheFile, tr, false);
  }
  await p.updateAsset(a.id, { tr: key, lang: tr.lang });
  const lines = sentences(tr.words);
  const txt = await saveTranscriptText(p, a, lines);
  const st = speechStats(tr.words);
  // What the words are worth, not only when they are: timing audits cannot see a skipped sentence or a misheard word.
  let check: ContentCheck | undefined;
  if (tr.engine !== 'import') {
    try { check = contentCheck(tr.words, await speechMap((await ffmpegInfo()).ffmpeg, await speechWav(p, a, inp.signal)), tr.lang); } catch { check = undefined; }
  }
  const tried = (tr as Transcript & { tried?: unknown[] }).tried;
  return shape(
    ctx.detail,
    { ok: 1, id: a.id, words: st.words, lang: tr.lang, ...(cached ? { cached: true } : {}),
      ...(check && { content: { verdict: check.verdict, coverage: check.coverage, ...(check.verdict !== 'ok' && { reasons: check.reasons, note: check.note }) } }),
      ...(tried && { tried }) },
    { engine: tr.engine, speech: st.speech, pauses: st.pauses, fillers: st.fillers, wpm: st.wpm, sentences: lines.length, top: keywords(tr.words, 6).map((k) => k.k), ...(tr.approx ? { approx: true } : {}) },
    { file: path.relative(ctx.project, txt), cache: cacheFile, ms: Date.now() - t0, model: tr.model },
  );
}

/** Return only editing metadata, with full word timings in the existing transcript cache. */
export async function transcribeBatch(ctx: Ctx, inp: SpeechOptions & { assets: string[] }) {
  const engines = ['whisper.cpp', 'faster-whisper'] as const;
  type Engine = typeof engines[number];
  if (!Array.isArray(inp.assets) || inp.assets.length < 1 || inp.assets.length > 64 ||
      inp.assets.some((id) => typeof id !== 'string' || !/^[vai]\d+$/.test(id))) {
    throw new FrameError('E_INPUT', 'transcribe-batch needs 1–64 imported asset IDs');
  }
  if (inp.engine !== undefined && inp.engine !== 'auto' && !engines.includes(inp.engine as Engine)) {
    throw new FrameError('E_INPUT', 'batch engines: auto, whisper.cpp, faster-whisper');
  }
  for (const value of [inp.lang, inp.model, inp.prompt]) {
    if (value !== undefined && (typeof value !== 'string' || !value.trim())) {
      throw new FrameError('E_INPUT', 'lang, model and prompt must be non-empty strings');
    }
  }
  const p = await openProject(ctx.project, false);
  const assets = new Map((await p.assets()).map((a) => [a.id, a]));
  const ids = [...new Set(inp.assets)];
  const summaries = new Map<string, Record<string, unknown>>();
  const failures = new Map<string, Record<string, unknown>>();
  const debug = ctx.detail === 'debug';
  const fail = (id: string, error: unknown) => {
    failures.set(id, { id, ...(assets.has(id) && { dur: assets.get(id)!.dur }), status: 'failed', err: asFrameError(error).toJSON(debug) });
  };
  const reference = (key: string) => p.cachePath('tr', key + '.json');
  async function complete(a: Asset, key: string, tr: Transcript, cached: boolean) {
    validateTranscript(tr, a);
    const lines = sentences(tr.words);
    if (!cached) {
      await writeJson(reference(key), tr, false);
      await saveTranscriptText(p, a, lines);
    }
    if (a.tr !== key || a.lang !== tr.lang) await p.updateAsset(a.id, { tr: key, lang: tr.lang });
    summaries.set(a.id, {
      id: a.id, dur: a.dur, status: cached ? 'cached' : 'done', lang: tr.lang,
      tr: path.relative(p.root, reference(key)).split(path.sep).join('/'),
      segments: lines.slice(0, debug ? lines.length : 8).map(({ s, e }) => [s, e]),
      ...(lines.length > 8 && !debug && { remainingSegments: lines.length - 8 }),
      top: keywords(tr.words, 3).map(({ k }) => k.slice(0, 32)),
      ...(tr.approx && { approx: true }),
      ...(debug && { engine: tr.engine, model: tr.model, words: tr.words.length }),
    });
  }
  const auto = !inp.engine || inp.engine === 'auto';
  const candidates: readonly Engine[] = auto ? engines : [inp.engine as Engine];
  const pending: Asset[] = [];
  for (const id of ids) {
    try {
      const a = assets.get(id);
      if (!a) throw new FrameError('E_NOT_FOUND', `asset ${id} not found`, 'import it first');
      if (a.kind === 'image') throw new FrameError('E_INPUT', `${id} is an image`);
      if (!a.audio) throw new FrameError('E_MEDIA', `${id} has no audio stream`);
      if (!inp.force) {
        for (const engine of candidates) {
          const key = transcriptKey(a, engine, inp);
          let tr: Transcript | undefined;
          try {
            tr = await onPictureClock(await readJsonOr<Transcript | undefined>(reference(key), undefined), a);
          } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
          }
          if (tr?.v === 1 && tr.engine === engine && typeof tr.lang === 'string' && Array.isArray(tr.words) &&
              tr.words.length && tr.words.every((w, i, all) => w && typeof w.w === 'string' && Number.isFinite(w.s) &&
              Number.isFinite(w.e) && w.s >= (all[i - 1]?.e ?? 0) && w.e > w.s) &&
              tr.words.at(-1)!.s <= a.dur + 1) {
            await complete(a, key, tr, true);
            break;
          }
        }
      }
      if (!summaries.has(id)) pending.push(a);
    } catch (error) { fail(id, error); }
  }
  if (pending.length) {
    let scratch: string | undefined;
    try {
      let engine = candidates[0]!;
      if (auto && !((await findWhisperCpp()) && (await resolveGgmlModel(inp.model)))) {
        engine = await hasFasterWhisper() ? 'faster-whisper' : 'whisper.cpp';
      }
      if (engine === 'whisper.cpp') {
        if (!(await findWhisperCpp())) throw new FrameError('E_ENGINE_MISSING', 'whisper-cli not found', 'set FRAME_WHISPER_CPP to the executable path or install whisper.cpp');
        if (!(await resolveGgmlModel(inp.model))) throw new FrameError('E_ENGINE_MISSING', 'whisper.cpp model not found', 'set FRAME_WHISPER_MODEL to a local GGML file or pass --model');
      }
      const ready: Asset[] = [];
      const wavs: string[] = [];
      for (const a of pending) {
        try {
          const wav = await speechWav(p, a, inp.signal);
          ready.push(a);
          wavs.push(wav);
        } catch (error) { fail(a.id, error); }
      }
      if (ready.length) {
        await fsp.mkdir(p.workPath(), { recursive: true });
        scratch = await fsp.mkdtemp(p.workPath('speech-'));
        const results = await (engine === 'whisper.cpp' ? whisperCppBatch : fasterWhisperBatch)(wavs, scratch, inp);
        for (const [i, a] of ready.entries()) {
          try {
            const tr = results[i]!;
            if (tr instanceof Error) throw tr;
            await complete(a, transcriptKey(a, engine, inp), tr, false);
          } catch (error) { fail(a.id, error); }
        }
      }
    } catch (error) {
      for (const { id } of pending) if (!failures.has(id) && !summaries.has(id)) fail(id, error);
    } finally {
      if (scratch) await fsp.rm(scratch, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  return { ok: failures.size ? 0 : 1, assets: ids.flatMap((id) => summaries.get(id) ?? []), failures: ids.flatMap((id) => failures.get(id) ?? []) };
}

// ---------------------------------------------------------------- plan
export async function plan(ctx: Ctx, inp: { reference?: string; src?: string | string[]; template?: string; target?: number; ratio?: Ratio; captions?: Record<string, unknown>; title?: string; sub?: string; music?: string; sfx?: boolean; graphics?: boolean; graphicsEngine?: 'scene' | 'legacy'; zooms?: boolean; transitions?: boolean }): Promise<Record<string, unknown>> {
  if (inp.ratio && !(inp.ratio in RATIOS)) throw new FrameError('E_INPUT', `ratio must be one of ${Object.keys(RATIOS).join('|')}`);
  const p = await openProject(ctx.project, true, ctx.projectRoots);
  return p.withLock(async () => {
    const all = await p.assets();
    let ids = typeof inp.src === 'string' ? [inp.src] : inp.src;
    if (!ids?.length) ids = all.filter((a) => a.kind === 'video' && a.id !== inp.reference).map((a) => a.id).slice(0, 1);
    if (!ids.length) throw new FrameError('E_STATE', 'no video assets imported', 'call video_import first');
    const sources = [];
    const warn: string[] = [];
    for (const id of ids) {
      const a = await p.asset(id);
      const tr = await loadTranscript(p, a);
      if (inp.reference && (!tr?.words.length || tr.approx)) throw new FrameError('E_INPUT', 'reference planning requires measured word timestamps for each source');
      if (!tr && a.kind !== 'image') warn.push(`${id}: no transcript (kept raw footage; run transcribe for smart cuts/captions)`);
      if (tr?.approx) warn.push(`${id}: word timing is approximate (imported subtitles)`);
      sources.push({ id, dur: a.dur, kind: a.kind, w: a.w, h: a.h, words: tr?.words });
    }
    const ref = inp.reference ? await reference({ ...ctx, detail: 'standard' }, { asset: inp.reference }) : undefined;
    if (ref?.truncated) warn.push('reference analysis limited to the first 120 seconds');
    if (ref) warn.push('reference pace is advisory; narration is preserved, target duration ignored; no style replication');
    if (inp.music) await p.asset(inp.music);
    const { tl, summary } = planTimeline({ referenceShotSec: ref ? Number(ref.medianShotSec) : undefined, template: inp.template ?? 'reel', sources, target: inp.target, ratio: inp.ratio, captions: inp.captions as never, title: inp.title, sub: inp.sub, music: inp.music, sfx: inp.sfx, graphics: inp.graphics, ...(inp.graphicsEngine && { graphicsEngine: inp.graphicsEngine }), zooms: inp.zooms, transitions: inp.transitions });
    const rev = await p.commit(tl, [{ op: 'plan', ...inp }], `plan ${inp.template ?? 'reel'}`);
    return shape(
      ctx.detail,
      { ok: 1, rev, dur: summary.dur, ...(ref ? { reference: inp.reference, shot: ref.medianShotSec } : {}), ...(warn.length ? { warn } : {}) },
      { clips: summary.clips, gfx: summary.gfx, zooms: summary.zooms, sfx: summary.sfx, trans: summary.trans, cap: tl.captions.style, ratio: tl.settings.ratio },
      { kept: summary.kept, sentences: summary.sentences, rejected: summary.rejected },
    );
  });
}

/** Compile one storyboard into one editable project revision. */
export async function storyboard(ctx: Ctx, input: unknown) {
  const plan = compileStoryboard(input);
  const p = await openProject(ctx.project, true, ctx.projectRoots);
  return p.withLock(async () => {
    const assets = new Map((await p.assets()).map((asset) => [asset.id, asset]));
  const narration = plan.narration ? await p.asset(plan.narration) : undefined;
  if (narration && (narration.kind !== 'audio' || !narration.audio || !Number.isFinite(narration.dur) || narration.dur <= 0)) {
    throw new FrameError('E_INPUT', 'narration must be an imported audio asset');
  }
  const audioFrames = Math.min(plan.frames, Math.floor((narration?.dur ?? 0) * STORYBOARD_FPS + 1e-8));
  const base = emptyTimeline('9:16', STORYBOARD_FPS);
  base.captions.style = 'none';
  // Keep the timeline's default loudness target (-14 LUFS). This used to be 0 (mastering off), which left an animated
  // explainer with only sound effects at -32.7 LUFS — near-silent on a phone. Pure digital silence is detected and skipped
  // at render time, so a silent storyboard still renders. Use the `loudness` op to change the target.
  base.meta.storyboard = { v: 1, script: plan.script };

  const placeholder = 'storyboardBackdrop';
  const ops: unknown[] = [];
  let frame = 0;
  for (const scene of plan.scenes) {
    const end = frame + scene.frames;
    const audioEnd = Math.min(end, audioFrames);
    if (narration && audioEnd > frame) {
      ops.push({ op: 'add', src: narration.id, in: frame / STORYBOARD_FPS, out: audioEnd / STORYBOARD_FPS });
    }
    const remaining = end - Math.max(frame, audioEnd);
    if (remaining > 0) ops.push({ op: 'add', src: placeholder, out: remaining / STORYBOARD_FPS });
    ops.push({ op: 'scene', spec: scene.spec });
    frame = end;
  }
  const { tl } = applyOps(base, ops, {
    assets: { ...Object.fromEntries(assets), [placeholder]: { kind: 'image', dur: 0 } },
    transcripts: {}, presets: PRESET_NAMES, sfxKinds: SFX_KINDS,
  });
  compileScenes(tl, [], assets);
  if (audioFrames < plan.frames) {
    // The regular image clip path loops this tiny, project-owned black source.
    const image = Buffer.concat([Buffer.from('P6\n2 2\n255\n'), Buffer.alloc(12)]);
    const hash = sha256(image);
    const file = path.join(p.dir, 'storyboard-black.ppm');
    const tmp = `${file}.${randomUUID()}.tmp`;
    if (!(await exists(file))) {
      try {
        await fsp.writeFile(tmp, image);
        await retryTransient(() => fsp.rename(tmp, file), 16);
      } finally {
        await fsp.rm(tmp, { force: true });
      }
    }
    const { asset } = await p.addAsset({ kind: 'image', path: file, name: path.basename(file), hash,
      dur: 0, w: 2, h: 2, audio: false, size: image.length });
    for (const clip of tl.clips) if (clip.src === placeholder) clip.src = asset.id;
    for (const op of ops as { src?: string }[]) if (op.src === placeholder) op.src = asset.id;
  }
    const rev = await p.commit(tl, ops, 'compile storyboard');
    return { ok: 1, rev, frames: plan.frames, dur: plan.frames / STORYBOARD_FPS, scenes: plan.scenes.length };
  });
}

// ---------------------------------------------------------------- edit
async function opContext(p: Project, tl: Timeline) {
  const assets: Record<string, { dur: number; kind: string; path?: string }> = {};
  for (const a of await p.assets()) assets[a.id] = { dur: a.dur, kind: a.kind, path: a.path };
  const transcripts = await transcriptsFor(p, tl.clips.map((c) => c.src));
  return { assets, transcripts, presets: PRESET_NAMES, sfxKinds: SFX_KINDS, envelopes: undefined as Record<string, Envelope | undefined> | undefined, edges: undefined as Record<string, TakeEdge | undefined> | undefined };
}

/** Speech-energy envelopes (10 ms RMS, dBFS) that `clean` reads pauses from; cached by asset hash. */
/** The presenter's head in each video (cached per media): where a split frames the face. `null`: none found. */
async function headsFor(p: Project, ids: Iterable<string>): Promise<Record<string, HeadBox | undefined>> {
  const out: Record<string, HeadBox | undefined> = {};
  let ff: string | undefined;
  for (const id of new Set(ids)) {
    const a = await p.asset(id).catch(() => undefined);
    if (!a || a.kind !== 'video' || !a.w || !a.h) continue;
    const key = p.cachePath('an', `${a.hash}-head1.json`);
    let h = await readJsonOr<HeadBox | null | undefined>(key, undefined);
    if (h === undefined) {
      ff ??= (await ffmpegInfo()).ffmpeg;
      h = (await presenterHead(ff, a.path, a.dur, a.w, a.h).catch(() => undefined)) ?? null;
      await writeJson(key, h, false);
    }
    out[id] = h ?? undefined;
  }
  return out;
}

export async function envelopesFor(p: Project, ids: Iterable<string>): Promise<Record<string, Envelope | undefined>> {
  const out: Record<string, Envelope | undefined> = {};
  let ff: string | undefined;
  for (const id of new Set(ids)) {
    const a = await p.asset(id).catch(() => undefined);
    if (!a?.audio) continue;
    const key = p.cachePath('an', `${a.hash}-env1.json`);
    let e = await readJsonOr<Envelope | undefined>(key, undefined);
    if (!e) {
      ff ??= (await ffmpegInfo()).ffmpeg;
      // No envelope means `clean` falls back to word gaps for this source, and says so.
      e = await pcm(ff, a.path, Math.ceil(a.dur) + 1).then((x) => computeEnvelope(x, SYNC_RATE, 0.01)).catch(() => undefined);
      if (e) await writeJson(key, e, false);
    }
    out[id] = e;
  }
  return out;
}

/**
 * Where each video source's picture is steady (the recording starting and stopping, read from the picture);
 * cached by asset hash. A source that cannot be read gets none, and `clean` leaves its ends as the audio has them.
 */
async function edgesFor(p: Project, ids: Iterable<string>): Promise<Record<string, TakeEdge | undefined>> {
  const out: Record<string, TakeEdge | undefined> = {};
  let ff: string | undefined;
  for (const id of new Set(ids)) {
    const a = await p.asset(id).catch(() => undefined);
    if (!a || a.kind !== 'video' || !(a.dur > 0)) continue;
    const key = p.cachePath('an', `${a.hash}-edges2.json`);
    let e = await readJsonOr<TakeEdge | undefined>(key, undefined);
    if (!e) {
      ff ??= (await ffmpegInfo()).ffmpeg;
      e = await takeEdges(ff, a.path, a.dur).catch(() => undefined);
      if (e) await writeJson(key, e, false);
    }
    out[id] = e;
  }
  return out;
}

export async function compile(ctx: Ctx, input: Record<string, unknown> & { dryRun?: boolean; expectedRev?: number }): Promise<Record<string, unknown>> {
  const p = await openProject(ctx.project, !(input as { dryRun?: boolean })?.dryRun, ctx.projectRoots);
  const hasTl = await exists(path.join(p.dir, 'revs', 'r0001.json')).catch(() => false) ? await p.hasTimeline() : false;
  const base = hasTl ? await p.timeline() : emptyTimeline('9:16');
  const assets = await p.assets().catch(() => []);
  const assetHashes = assets.map((a) => `${a.id}:${a.hash}`);
  const cacheKey = hashOf({ v: '4a.1', input, ratio: base.settings.ratio, captionPos: base.captions.pos, assetHashes });
  const cacheFile = p.cachePath('workflows', `${cacheKey}.json`);
  let compiled = await readJsonOr<ReturnType<typeof compileIntent> | undefined>(cacheFile, undefined);
  const cacheHit = !!compiled;
  if (!compiled) {
    let intent: Record<string, unknown> = input;
    const notes: { code: 'placement'; msg: string }[] = [];
    if (typeof input.footage === 'string') {
      // Footage-aware placement: keep presets clear of the presenter region found in the analysis.
      const { footage, ...rest } = input as Record<string, unknown> & { footage: string };
      intent = rest;
      const analysis = (await cachedFootage(p, [footage])).get(footage) ?? (await footageAnalysis(p, { asset: footage })).analysis;
      const pres = analysis.inferred.presenter;
      if (pres) {
        const [W, H] = RATIOS[(rest.ratio as Ratio | undefined) ?? base.settings.ratio];
        const clip = base.clips.find((c) => c.src === footage);
        const b = sourceToOutput(pres, { w: analysis.asset.w, h: analysis.asset.h }, { w: W, h: H }, clip?.cx, clip?.cy);
        const x0 = Math.max(0, b.x - b.w / 2), x1 = Math.min(1, b.x + b.w / 2), y0 = Math.max(0, b.y - b.h / 2), y1 = Math.min(1, b.y + b.h / 2);
        if (x1 - x0 > 0.01 && y1 - y0 > 0.01) {
          intent = { ...rest, avoid: [...((rest.avoid as unknown[]) ?? []), { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }] };
          notes.push({ code: 'placement', msg: `kept clear of the presenter region from ${footage} (confidence ${pres.confidence})` });
        }
      } else {
        notes.push({ code: 'placement', msg: `${footage}: no presenter region detected (${analysis.capabilities.faces.status === 'ok' ? 'no persistent face' : 'face detection unavailable'}); placement uses safe zones only` });
      }
    }
    compiled = compileIntent(intent, { ratio: base.settings.ratio, captionPos: base.captions.pos });
    compiled.corrections.push(...notes);
    if (!(input as { dryRun?: boolean })?.dryRun && (await exists(p.dir))) {
      await writeJson(cacheFile, compiled, false).catch(() => {});
    }
  }
  const rawDry = Boolean((input as { dryRun?: boolean })?.dryRun);
  if (rawDry) {
    const c = await opContext(p, base);
    const { tl } = applyOps(base, compiled.ops, c);
    const transcripts = await transcriptsFor(p, tl.clips.map((clip) => clip.src));
    const diag = diagnoseScenes(tl, timelineWords(tl, transcripts), new Map((await p.assets()).map((a) => [a.id, a])));
    return { ok: diag.ok ? 1 : 0, dryRun: true, cacheHit, ops: compiled.ops, corrections: compiled.corrections, diagnostics: diag.issues };
  }
  const noteKind = compiled.spec ? compiled.spec.layers.map((l) => l.kind).join('+') : String(input.kind ?? 'workflow');
  const res = await edit(ctx, { ops: compiled.ops, note: `compile ${noteKind}`, expectedRev: (input as { expectedRev?: number })?.expectedRev });
  return { ...res, cacheHit, ops: compiled.ops, corrections: compiled.corrections };
}

/** Deterministic shot-matching assistance between a reference clip and a target clip. */
export async function colormatch(ctx: Ctx, inp: { targetClip: string; refClip: string; apply?: boolean }): Promise<Record<string, unknown>> {
  const p = await openProject(ctx.project, false, ctx.projectRoots);
  const tl = await p.timeline();
  const target = tl.clips.find((c) => c.id === inp.targetClip);
  const ref = tl.clips.find((c) => c.id === inp.refClip);
  if (!target || !ref) throw new FrameError('E_NOT_FOUND', `clip not found: ${!target ? inp.targetClip : inp.refClip}`);
  const [ta, ra] = await Promise.all([p.asset(target.src), p.asset(ref.src)]);
  const { grade, refStats, targetStats } = await computeShotMatch(ra.path, ta.path);
  if (inp.apply !== false) {
    const res = await edit(ctx, { ops: [{ op: 'color', clip: target.id, ...grade }], note: `colormatch ${target.id}<-${ref.id}` });
    return { ...res, grade, refStats, targetStats };
  }
  return { ok: 1, grade, refStats, targetStats };
}

export async function edit(ctx: Ctx, inp: { ops?: unknown[]; undo?: number; redo?: number; checkout?: number; note?: string; ratio?: Ratio; expectedRev?: number; dryRun?: boolean }): Promise<Record<string, unknown>> {
  const p = await openProject(ctx.project, !inp.dryRun, ctx.projectRoots);
  if (inp.undo || inp.redo || inp.checkout !== undefined) {
    return p.withLock(async () => {
      if (inp.expectedRev !== undefined) {
        const m = await p.manifest();
        if (m.head !== inp.expectedRev) {
          throw new FrameError('E_CONFLICT', `expected revision ${inp.expectedRev}, but head is ${m.head}`, 're-read timeline with video_inspect and retry');
        }
      }
      const rev = inp.undo ? await p.undo(inp.undo) : inp.redo ? await p.redo(inp.redo) : await p.checkout(inp.checkout!);
      const dur = rev > 0 ? r2(duration(await p.timeline(rev))) : 0;
      return { ok: 1, rev, dur };
    });
  }
  if (!inp.ops?.length) throw new FrameError('E_INPUT', 'edit needs ops[] (or undo/redo/checkout)');
  return p.withLock(async () => {
    if (inp.expectedRev !== undefined) {
      const m = await p.manifest();
      if (m.head !== inp.expectedRev) {
        throw new FrameError('E_CONFLICT', `expected revision ${inp.expectedRev}, but head is ${m.head}`, 're-read timeline with video_inspect and retry');
      }
    }
    const base = (await p.hasTimeline()) ? await p.timeline() : emptyTimeline(inp.ratio ?? '9:16');
    const before = r2(duration(base));
    const c = await opContext(p, base);
    // transcripts for sources introduced by this batch
    for (const raw of inp.ops!) {
      if (typeof raw === 'object' && raw) {
        const o = raw as Record<string, unknown>;
        if (typeof o.src === 'string' && !(o.src in c.transcripts) && c.assets[o.src]) {
          Object.assign(c.transcripts, await transcriptsFor(p, [o.src]));
        }
        if (o.op === 'color' && typeof o.lut === 'string' && o.lut.length > 0) {
          o.lut = await resolveSafePath(o.lut, p.root, ctx.mediaRoots ?? [p.root], 'LUT file');
        }
        if (o.op === 'audio' && typeof o.roomToneFile === 'string' && o.roomToneFile.length > 0) {
          o.roomToneFile = await resolveSafePath(o.roomToneFile, p.root, ctx.mediaRoots ? [...ctx.mediaRoots, p.root] : [p.root], 'room tone file');
        }
      }
    }
    // `clean` reads pauses from the audio as well as the words: load (or compute once) each source's envelope.
    if (inp.ops!.some((raw) => (typeof raw === 'string' ? /^\s*clean\b/.test(raw) : (raw as { op?: unknown } | null)?.op === 'clean'))) {
      c.envelopes = await envelopesFor(p, [...base.clips.map((x) => x.src), ...Object.keys(c.transcripts)]);
      // ... and the picture, for the ends of each take (unless every clean says edges=false).
      const wantsEdges = inp.ops!.some((raw) => typeof raw === 'string' ? /^\s*clean\b/.test(raw) && !/\bedges=(false|0|no)\b/.test(raw) : (raw as { op?: unknown; edges?: unknown } | null)?.op === 'clean' && (raw as { edges?: unknown }).edges !== false);
      if (wantsEdges) c.edges = await edgesFor(p, [...base.clips.map((x) => x.src), ...Object.keys(c.transcripts)]);
    }
    const abstainedMatchcuts: { fromClip: string; toClip: string; reason: string }[] = [];
    const directNotes: string[] = [];
    // `direct`: find the moments in the cut so far (words + voice level) and place the style's effects on them.
    const expandDirect = async (o: Record<string, unknown>, sofar: unknown[]): Promise<unknown[]> => {
      const pack = loadStylePack(String(o.style));
      if (!pack.effects) throw new FrameError('E_INPUT', `style pack '${pack.id}' has no effects grammar`, 'add "effects" to its style.json');
      const draft = applyOps(structuredClone(base), [...sofar, { op: 'strip', tag: 'direct' }], c).tl;
      const placedD = layout(draft);
      const srcs = [...new Set(draft.clips.map((x) => x.src))];
      Object.assign(c.transcripts, await transcriptsFor(p, srcs.filter((s) => !(s in c.transcripts))));
      const envs = c.envelopes ?? await envelopesFor(p, srcs);
      const words = timelineWords(draft, c.transcripts, placedD);
      const level = (k: number) => {
        const w = words[k]!, sw = c.transcripts[w.src]?.[w.i], env = envs[w.src];
        if (!sw || !env) return undefined;
        const a = Math.max(0, Math.floor(sw.s / env.hop)), b = Math.min(env.db.length, Math.ceil(sw.e / env.hop));
        return b > a ? Math.max(...env.db.slice(a, b)) : undefined;
      };
      const moments = findMoments({ words, level, lang: readingLang(words, await spokenLang(p, srcs)), ...(pack.effects.keyTerms && { keyTerms: pack.effects.keyTerms }) });
      // Movements FRAME measured (motion op, confirmed or snapped) are moments too: the effect lands on the action.
      for (const m of motionOnTimeline(draft, placedD)) {
        const v = m.ev.check?.verdict;
        if (v !== 'confirmed' && v !== 'snapped') continue;
        moments.push({ kind: 'action', t: m.tlT, end: m.tlT1 ?? Math.round((m.tlT + 0.3) * 1000) / 1000, word: `${m.ev.kind}${m.ev.what ? ` ${m.ev.what}` : ''}`, strength: v === 'confirmed' ? 0.9 : 0.8, why: `${m.ev.kind} in the picture (${m.ev.check!.why})` });
      }
      moments.sort((a, b) => a.t - b.t);
      const meta = new Map((await p.assets()).map((x) => [x.id, x]));
      const maxScale = Math.min(...srcs.map((s) => maxCameraScale(meta.get(s) ?? {}, draft.settings)));
      const handleDur = (id: string) => (c.assets[id]?.kind === 'image' ? Infinity : c.assets[id]?.dur ?? Infinity);
      const plan = planDirection({
        clips: placedD.map((q) => ({ id: q.clip.id, start: q.start, dur: q.dur, src: q.clip.src })),
        words, moments, maxScale, focus: { x: 0.5, y: 0.42 }, maxStatic: pack.pacing.maxStatic,
        grammar: { ...pack.effects, ...(typeof o.perMin === 'number' && { perMin: o.perMin }), ...(typeof o.minGap === 'number' && { minGap: o.minGap }) },
        transitionFits: (id, type, d) => { const t = structuredClone(draft); const i = t.clips.findIndex((x) => x.id === id); return i > 0 ? addTransition(t, i, type, d, c.transcripts, handleDur) : 0; },
      });
      const kinds = Object.entries(moments.reduce<Record<string, number>>((a, m) => ({ ...a, [m.kind]: (a[m.kind] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', ');
      directNotes.push(`direct ${pack.id}: ${plan.placements.length} effects on ${moments.length} moments (${kinds}; max scale ${maxScale})`, ...plan.placements.map((x) => `  ${x.t}s ${x.moment} "${x.word}": ${x.effect} - ${x.why}`), ...plan.notes);
      return plan.ops;
    };
    // `story`: number the sentences of the cut so far and anchor their roles to the source words.
    const expandStoryOp = async (o: Record<string, unknown>, sofar: unknown[]): Promise<unknown[]> => {
      const draft = applyOps(structuredClone(base), sofar, c).tl;
      const placedS = layout(draft);
      const srcs = [...new Set(draft.clips.map((x) => x.src))];
      Object.assign(c.transcripts, await transcriptsFor(p, srcs.filter((s) => !(s in c.transcripts))));
      const r = expandStory(o, timelineWords(draft, c.transcripts, placedS), c.transcripts, storedStory(draft));
      directNotes.push(r.note);
      return r.ops;
    };
    // `motion`: movement an agent saw, anchored to the source and checked against the picture and sound here.
    const expandMotionOp = async (o: Record<string, unknown>, sofar: unknown[]): Promise<unknown[]> => {
      const draft = applyOps(structuredClone(base), sofar, c).tl;
      const ff = (await ffmpegInfo()).ffmpeg;
      const r = await expandMotion(o, {
        placed: layout(draft), assets: c.assets, before: storedMotion(draft),
        check: async (src, events, tracks) => {
          const a = await p.asset(src).catch(() => undefined);
          if (!a || a.kind !== 'video') { for (const e of events) e.check = { verdict: 'agent-only', t: e.t, dt: 0, why: 'not a video asset' }; return; }
          const an = (await cachedFootage(p, [src])).get(src);
          const words = (c.transcripts[src] ?? (await transcriptsFor(p, [src]))[src]) ?? [];
          await checkMovement(ff, { file: a.path, fps: a.fps ?? 30, audio: a.audio, dur: a.dur }, events, tracks, {
            ...(words.length && { speech: words.map((w) => [w.s, w.e] as [number, number]) }),
            ...(an?.inferred.gestureCues && { gestures: an.inferred.gestureCues.map((g) => ({ t: g.apexT, kind: g.kind })) }),
            ...(an?.observed.tracks && { tracks: an.observed.tracks.map((t) => ({ label: t.label, boxes: t.boxes })) }),
          });
        },
      });
      directNotes.push(r.note);
      return r.ops;
    };
    // `reframe follow=motion:<what>`: crop keys that keep a recorded track centred (one reframe per clip showing it).
    const expandFollowMotion = async (o: Record<string, unknown>, sofar: unknown[]): Promise<unknown[]> => {
      const draft = applyOps(structuredClone(base), sofar, c).tl;
      const what = String(o.follow).slice(7).trim().toLowerCase();
      const tracks = (storedMotion(draft)?.tracks ?? []).filter((t) => t.what.toLowerCase() === what && t.check?.verdict !== 'contradicted');
      if (!tracks.length) throw new FrameError('E_NOT_FOUND', `reframe: no usable track '${what}'`, 'record it with the motion op (tracks), then check its verdict with video_inspect {what:"motion"}');
      const meta = new Map((await p.assets()).map((x) => [x.id, x]));
      const clips = typeof o.clip === 'string' ? draft.clips.filter((x) => x.id === o.clip) : draft.clips;
      const out: unknown[] = [];
      for (const cl of clips) {
        const a = meta.get(cl.src);
        const tr = tracks.find((t) => t.src === cl.src);
        if (!tr || !a?.w || !a.h) continue;
        const keys = followFromTrack(tr, cl.in, cl.out, cropShare({ w: a.w, h: a.h }, { w: draft.settings.w, h: draft.settings.h }));
        if (keys.length) out.push({ op: 'reframe', clip: cl.id, follow: keys });
      }
      if (!out.length) throw new FrameError('E_RANGE', `reframe: track '${what}' is not in ${typeof o.clip === 'string' ? `clip ${o.clip}` : 'any clip'}`);
      directNotes.push(`reframe follows ${what} on ${out.length} clip(s)`);
      return out;
    };
    // `visuals`: read what is said in the cut so far and decide the panels, the split/full layout and the captions.
    // Product pictures must be imported images; their width/height place a cursor on them.
    const screensOf = async (list: VScreen[]): Promise<VScreen[]> => {
      const meta = new Map((await p.assets()).map((x) => [x.id, x]));
      return Promise.all(list.map(async (s) => {
        const m = meta.get(s.asset);
        if (m?.kind === 'video') {
          // A screen recording: its clicks come from the op, or from the markers its capture wrote beside it (rec.json).
          let clicks = s.clicks;
          if (!clicks) {
            const side = m.path.replace(/.[^.\/]+$/, '.json');
            const j = await fsp.readFile(side, 'utf8').then((t) => JSON.parse(t) as { markers?: { t: number }[] }).catch(() => undefined);
            clicks = j?.markers?.map((x) => x.t).filter((t) => Number.isFinite(t));
          }
          return { ...s, video: m.dur, ...(clicks?.length && { clicks }), ...(m.w && m.h && { aspect: m.w / m.h }) };
        }
        if (!m || m.kind !== 'image') throw new FrameError('E_INPUT', `visuals: screen ${s.asset} is not an imported image or screen recording`, 'frame import <screenshot.png|recording.mp4>, then name its id (i1…) in screens');
        return { ...s, ...(m.w && m.h && { aspect: m.w / m.h }) };
      }));
    };
    const expandVisuals = async (o: Record<string, unknown>, sofar: unknown[]): Promise<unknown[]> => {
      const pack = loadStylePack(String(o.style));
      const draft = applyOps(structuredClone(base), sofar, c).tl;
      const placedV = layout(draft);
      const srcs = [...new Set(draft.clips.map((x) => x.src))];
      Object.assign(c.transcripts, await transcriptsFor(p, srcs.filter((s) => !(s in c.transcripts))));
      const words = timelineWords(draft, c.transcripts, placedV);
      const dur = duration(draft);
      // The visuals set the captions' paging (whole phrases): the splits land on the pages as they will be.
      const capWords = draft.captions.maxWords;
      Object.assign(draft.captions, captionPaging(capWords));
      const pages = captionScenes(draft, words, dur)
        .flatMap((sc) => (sc.spec.layers as unknown as { start?: number }[]).map((l) => Math.round((Number(sc.spec.at) + (l.start ?? 0)) * 1000) / 1000))
        .sort((a, b) => a - b);
      // One framing for every split: the head where the takes, weighted by how long each plays, put it.
      const heads = await headsFor(p, srcs);
      const head = (() => {
        let wsum = 0, x = 0, y = 0, h = 0;
        for (const q of placedV) { const b = heads[q.clip.src]; if (b) { wsum += q.dur; x += b.x * q.dur; y += b.y * q.dur; h += b.h * q.dur; } }
        return wsum >= dur * 0.5 ? { x: Math.round((x / wsum) * 1000) / 1000, y: Math.round((y / wsum) * 1000) / 1000, h: Math.round((h / wsum) * 1000) / 1000 } : undefined;
      })();
      // Brand kit: its colour and font over the style pack's; its logo is an imported image.
      const theme = { ...pack.look.theme, ...(typeof o.accent === 'string' && { accent: o.accent }),
        ...(typeof o.font === 'string' && { fonts: { ...pack.look.theme.fonts, strong: o.font } }) };
      const logoMeta = typeof o.logo === 'string' ? (await p.assets()).find((x) => x.id === o.logo) : undefined;
      if (typeof o.logo === 'string' && logoMeta?.kind !== 'image') throw new FrameError('E_INPUT', `visuals: logo ${o.logo} is not an imported image`, 'frame import <logo.png>, then name its id in logo');
      // The end card plays over the last frame, held: a freeze after the last clip (one, however often visuals re-runs).
      const endD = typeof o.end === 'number' && o.end >= 1 ? o.end : 0;
      const lastClip = draft.clips.at(-1);
      const held = lastClip?.freeze && lastClip.mute ? lastClip.freeze : 0;
      const r3e = (x: number) => Math.round(x * 1000) / 1000;
      const fAt = r3e(Math.max(0, dur - held - 1 / draft.settings.fps)), fD = r3e(endD - held);
      const hold: unknown[] = endD > held + 1e-3 ? [{ op: 'freeze', at: fAt, d: fD }] : [];
      const plan = planVisuals({
        ...(head && { head }),
        words: applyCaptionFixes(words, draft.captions.fix), dur: Math.round((dur - held) * 1000) / 1000, theme, pageStarts: pages,
        hookFull: pack.layout.hookFull[0], maxSplitRun: pack.layout.maxSplitRun, fps: draft.settings.fps, captionFont: (typeof o.font === 'string' ? o.font : undefined) ?? draft.captions.font ?? pack.look.captions.font,
        ...(logoMeta && { logo: { asset: logoMeta.id, ...(logoMeta.w && logoMeta.h && { aspect: logoMeta.w / logoMeta.h }) } }),
        ...(endD && { end: { d: endD, ...(typeof o.follow === 'string' && { follow: o.follow }) } }),
        ...(o.progress === true && { progress: true }),
        ...(Array.isArray(o.names) && { names: o.names as string[] }), ...(typeof o.brand === 'string' && { brand: o.brand }),
        ...(Array.isArray(o.screens) && { screens: await screensOf(o.screens as VScreen[]) }),
        ...(o.site && typeof o.site === 'object' ? { site: o.site as { domain: string; title?: string } } : {}),
        ...(typeof o.captionY === 'number' && { captionY: o.captionY }),
        ...(typeof capWords === 'number' && { captionWords: capWords }),
      });
      directNotes.push(...plan.notes.map((x, k) => (k ? x : `${x} (${pack.id})`)));
      // Re-runnable: what an earlier `visuals` added goes first.
      const old = (draft.scenes ?? []).filter((s) => s.id.startsWith(VISUALS_SCENE_PREFIX)).map((s) => ({ op: 'remove', id: s.id }));
      return [...old, { op: 'strip', tag: VISUALS_TAG }, ...hold, ...plan.ops];
    };
    // `music mood <m>`: no track to license, so FRAME synthesizes one as long as the cut (in whole bars) and imports it.
    const expandMusic = async (o: Record<string, unknown>, sofar: unknown[]): Promise<Record<string, unknown>> => {
      const mood = String(o.mood);
      if (!MUSIC_MOODS[mood]) throw new FrameError('E_INPUT', `music: unknown mood ${mood}`, `one of ${MUSIC_MOOD_IDS.join(', ')}`);
      const bpm = typeof o.bpm === 'number' ? o.bpm : MUSIC_MOODS[mood]!.bpm;
      const total = duration(applyOps(structuredClone(base), sofar, c).tl);
      const file = await musicBedFile(path.join(p.dir, 'gen'), mood, { bpm, bars: barsFor(total + 4, bpm) });
      const pr = await probe(file);
      const { asset } = await p.addAsset({ kind: 'audio', path: file, name: path.basename(file), hash: mediaHash(file), dur: pr.dur, audio: true, acodec: pr.acodec, size: statSync(file).size });
      c.assets[asset.id] = { dur: asset.dur, kind: asset.kind, path: asset.path };
      const { mood: _m, ...rest } = o;
      return { ...rest, src: asset.id, bpm, resolveEnd: o.resolveEnd ?? true };
    };
    // `match`: the takes as one shoot. Look: each take's exposure and white balance to the reference take's, and a
    // too-bright or blown picture corrected. Framing: each take's head to the size and place of the largest one's.
    const expandMatch = async (o: Record<string, unknown>, sofar: unknown[]): Promise<unknown[]> => {
      const draft = applyOps(structuredClone(base), sofar, c).tl;
      const placedM = layout(draft);
      const what = String(o.what ?? 'all'), maxScale = typeof o.max === 'number' ? o.max : 1.2;
      const play = new Map<string, number>();
      for (const q of placedM) if (!q.clip.freeze) play.set(q.clip.src, (play.get(q.clip.src) ?? 0) + q.dur);
      const srcs = [...play.keys()];
      if (srcs.length === 0) return [];
      const ref = typeof o.ref === 'string' ? o.ref : srcs.reduce((a, b) => ((play.get(b) ?? 0) > (play.get(a) ?? 0) ? b : a));
      const out: unknown[] = [];
      if (what !== 'framing') {
        const stats = new Map<string, LumaStats>();
        for (const s of new Set([ref, ...srcs])) {
          const a = await p.asset(s).catch(() => undefined);
          if (!a || a.kind !== 'video') continue;
          const used = draft.clips.filter((x) => x.src === s);
          const r0 = used.length ? Math.min(...used.map((x) => x.in)) : 0, r1 = used.length ? Math.max(...used.map((x) => x.out)) : a.dur;
          const key = p.cachePath('an', `${a.hash}-luma1-${Math.round(r0 * 10)}-${Math.round(r1 * 10)}.json`);
          let st = await readJsonOr<LumaStats | undefined>(key, undefined);
          if (!st) { st = await measureSignalStats(a.path, [r0, Math.max(r0 + 0.1, r1)]); await writeJson(key, st, false); }
          stats.set(s, st);
        }
        const rs = stats.get(ref);
        if (rs) {
          const fix = exposureCorrection(rs);
          for (const s of srcs) {
            const st = stats.get(s);
            if (!st) continue;
            const m = s === ref ? {} : gradeToMatch(rs, st);
            const own = exposureCorrection(st);
            const exposure = Math.round(((m.exposure ?? 0) + (fix.exposure ?? 0)) * 100) / 100;
            const grade = { ...m, ...(Math.abs(exposure) > 0.03 ? { exposure } : {}), ...(own.highlights !== undefined && { highlights: own.highlights }) };
            // Contrast and saturation from a tiny sample swing too far: only white balance and light are matched.
            delete (grade as Record<string, unknown>).contrast; delete (grade as Record<string, unknown>).saturation;
            if (!Object.keys(grade).length) continue;
            for (const x of draft.clips.filter((y) => y.src === s)) out.push({ op: 'color', clip: x.id, ...grade });
            directNotes.push(`match look ${s}${s === ref ? ' (ref)' : ''}: luma ${Math.round(st.yAvg)}/${Math.round(st.yHigh)} -> ${JSON.stringify(grade)}`);
          }
        }
      }
      if (what !== 'look') {
        const heads = await headsFor(p, srcs);
        const plan = matchFraming(draft.clips.map((x) => ({ id: x.id, src: x.src, base: x.base })), heads, { maxScale, ...(typeof o.ref === 'string' && { ref: o.ref }) });
        out.push(...plan.ops);
        directNotes.push(...plan.notes);
      }
      return out;
    };
    const expandOps = async (rawList: unknown[]): Promise<unknown[]> => {
      const out: unknown[] = [];
      const placedBase = layout(base);
      const baseWords = timelineWords(base, c.transcripts, placedBase);
      const metaMap = new Map((await p.assets()).map((x) => [x.id, x]));
      const prof = 'editorial';
      const batchClipSrc = (() => {
        for (const r of rawList) {
          if (r && typeof r === 'object' && ('src' in r) && typeof (r as { src?: unknown }).src === 'string' && ((r as { op?: string }).op === 'add' || (r as { op?: string }).op === 'keep')) {
            return (r as { src: string }).src;
          }
        }
        return placedBase[0]?.clip.src;
      })();
      for (const raw of rawList) {
        const asDirect = typeof raw === 'string' && raw.trim().split(' ')[0] === 'direct' ? parseOpString(raw) : raw && typeof raw === 'object' && (raw as { op?: unknown }).op === 'direct' ? raw as Record<string, unknown> : undefined;
        const asStory = typeof raw === 'string' && raw.trim().split(/\s+/)[0] === 'story' ? parseStoryString(raw) : raw && typeof raw === 'object' && (raw as { op?: unknown }).op === 'story' && !(raw as { labels?: unknown }).labels ? raw as Record<string, unknown> : undefined;
        if (asStory) { out.push(...await expandStoryOp(asStory, out)); continue; }
        const asMotion = typeof raw === 'string' && raw.trim().split(/\s+/)[0] === 'motion' ? parseMotionString(raw) : raw && typeof raw === 'object' && (raw as { op?: unknown }).op === 'motion' && !(raw as { set?: unknown }).set ? raw as Record<string, unknown> : undefined;
        if (asMotion) { out.push(...await expandMotionOp(asMotion, out)); continue; }
        const asReframe = typeof raw === 'string' && raw.trim().split(/\s+/)[0] === 'reframe' && /\bfollow=motion:/.test(raw) ? parseOpString(raw) : raw && typeof raw === 'object' && (raw as { op?: unknown }).op === 'reframe' && typeof (raw as { follow?: unknown }).follow === 'string' && String((raw as { follow: string }).follow).startsWith('motion:') ? raw as Record<string, unknown> : undefined;
        if (asReframe && typeof asReframe.follow === 'string' && asReframe.follow.startsWith('motion:')) { out.push(...await expandFollowMotion(asReframe, out)); continue; }
        if (asDirect) { out.push(...await expandDirect(asDirect, out)); continue; }
        const asVisuals = typeof raw === 'string' && raw.trim().split(' ')[0] === 'visuals' ? parseOpString(raw) : raw && typeof raw === 'object' && (raw as { op?: unknown }).op === 'visuals' ? raw as Record<string, unknown> : undefined;
        if (asVisuals) { out.push(...await expandVisuals(asVisuals, out)); continue; }
        const asMatch = typeof raw === 'string' && raw.trim().split(' ')[0] === 'match' ? parseOpString(raw) : raw && typeof raw === 'object' && (raw as { op?: unknown }).op === 'match' ? raw as Record<string, unknown> : undefined;
        if (asMatch) { out.push(...await expandMatch(asMatch, out)); continue; }
        const asMusic = typeof raw === 'string' && raw.trim().split(' ')[0] === 'music' ? parseOpString(raw) : raw && typeof raw === 'object' && (raw as { op?: unknown }).op === 'music' ? raw as Record<string, unknown> : undefined;
        if (asMusic && typeof asMusic.mood === 'string' && !asMusic.src && !asMusic.off) { out.push(await expandMusic(asMusic, out)); continue; }
        if (raw && typeof raw === 'object') {
          const o = raw as Record<string, unknown>;
          if (o.op === 'matchcut' && o.mode !== 'legacy' && !o.align && typeof o.fromClip === 'string' && typeof o.toClip === 'string') {
            const draft = applyOps(structuredClone(base), out, c).tl;
            const clipA = draft.clips.find((x) => x.id === o.fromClip);
            const clipB = draft.clips.find((x) => x.id === o.toClip);
            const assetA = clipA ? metaMap.get(clipA.src) : undefined;
            const assetB = clipB ? metaMap.get(clipB.src) : undefined;
            if (clipA && clipB && assetA?.path && assetB?.path && assetA.kind === 'video' && assetB.kind === 'video') {
              const ffBin = (await ffmpegInfo()).ffmpeg;
              const mc = await analyzeMatchCut(ffBin, assetA.path, clipA.out, assetB.path, clipB.in, {
                ...(assetA.w && assetA.h && { srcSizeA: { w: assetA.w, h: assetA.h } }),
                ...(assetB.w && assetB.h && { srcSizeB: { w: assetB.w, h: assetB.h } }),
                outSize: { w: draft.settings.w, h: draft.settings.h },
                ...(typeof o.minConfidence === 'number' && { minConfidence: o.minConfidence }),
                ...(typeof o.maxUpscale === 'number' && { maxUpscale: o.maxUpscale }),
              });
              if (mc.matched && mc.alignment) {
                out.push({ ...o, mode: 'feature', align: { out: mc.alignment.out, in: mc.alignment.in, confidence: mc.alignment.confidence, inliers: mc.alignment.inliers, method: mc.alignment.method } });
                continue;
              }
              abstainedMatchcuts.push({ fromClip: clipA.id, toClip: clipB.id, reason: mc.reason });
              if (o.strict === true) throw new FrameError('E_INPUT', `matchcut ${clipA.id}->${clipB.id} rejected: ${mc.reason}`);
              continue;
            }
          }
          const wantStory = o.useStory === true || typeof o.title === 'string' || typeof o.corner === 'string' || typeof o.asset2 === 'string' || typeof o.presenterSrc === 'string';
          if (wantStory && (o.op === 'pip' || o.op === 'splitscreen')) {
            const atVal = typeof o.at === 'number' ? o.at : placedBase.length ? resolveAnchor(base, baseWords, String(o.at ?? 0)).t : Number(o.at ?? 0) || 0;
            const dVal = Number(o.d ?? 4);
            const srcs = Array.isArray(o.srcs) ? (o.srcs as string[]) : undefined;
            const primary = (o.op === 'splitscreen' ? srcs?.[0] : (o.src as string | undefined)) ?? batchClipSrc;
            const q = placedBase.find((x) => atVal >= x.start && atVal < x.start + x.dur) ?? placedBase[0];
            const secondary = (o.asset2 as string | undefined) ?? (o.presenterSrc as string | undefined) ?? (o.op === 'splitscreen' ? srcs?.[1] : q?.clip.src) ?? batchClipSrc;
            const a1 = primary ? metaMap.get(primary) : undefined;
            const a2 = secondary ? metaMap.get(secondary) : undefined;
            if (a1 && a2) {
              const compiled = compilePreset({
                kind: o.op === 'pip' ? 'media_pip' : 'media_split',
                profile: (o.profile as string | undefined) ?? prof,
                at: atVal,
                duration: dVal,
                asset: primary!,
                aspect: a1.w && a1.h ? a1.w / a1.h : 16 / 9,
                mediaVideo: a1.kind === 'video',
                ...(o.in !== undefined && { in1: Number(o.in) }),
                asset2: secondary!,
                aspect2: a2.w && a2.h ? a2.w / a2.h : 1,
                in2: q ? q.clip.in + Math.max(0, atVal - q.start) * q.clip.speed : 0,
                ...(typeof o.title === 'string' && { title: o.title }),
                ...(typeof o.corner === 'string' && { corner: o.corner as 'tl' | 'tr' | 'bl' | 'br' }),
              }, { ratio: base.settings.ratio, captionPos: base.captions.pos });
              out.push(...compiled.ops);
              continue;
            }
          }
        }
        out.push(raw);
      }
      return out;
    };
    const expandedOps = await expandOps(inp.ops!);
    const { tl, notes, created } = applyOps(base, expandedOps, c);
    for (const a of abstainedMatchcuts) notes.push(`matchcut ${a.fromClip}->${a.toClip} abstained: ${a.reason}`);
    notes.push(...directNotes);
    if (tl.scenes?.length) {
      // Resolve scene cues against the final batch, including clips added by compact string ops.
      const transcripts = await transcriptsFor(p, tl.clips.map((clip) => clip.src));
      const diag = diagnoseScenes(tl, timelineWords(tl, transcripts), new Map(Object.entries(c.assets)));
      if (inp.dryRun) {
        return { ok: diag.ok ? 1 : 0, dryRun: true, dur: r2(duration(tl)), did: notes, ...(abstainedMatchcuts.length && { abstained: abstainedMatchcuts }), diagnostics: diag.issues, diff: diffTimelines(base, tl) };
      }
      if (!diag.ok) throw new FrameError('E_INPUT', diag.issues[0]!.msg);
    }
    if (inp.dryRun) {
      return { ok: 1, dryRun: true, dur: r2(duration(tl)), did: notes, ...(abstainedMatchcuts.length && { abstained: abstainedMatchcuts }), diff: diffTimelines(base, tl) };
    }
    const rev = await p.commit(tl, inp.ops!, inp.note);
    return shape(ctx.detail, { ok: 1, rev, dur: r2(duration(tl)), ...(created.length ? { ids: created } : {}), ...(abstainedMatchcuts.length && { abstained: abstainedMatchcuts }) }, { was: before, did: notes }, { diff: diffTimelines(base, tl) });
  });
}

// ---------------------------------------------------------------- inspect
// ---------------------------------------------------------------- visual asset library (Phase 5)
const libFile = (p: Project) => path.join(p.root, '.tmep', 'library.json');
const readLib = async (p: Project) => readJsonOr<Library>(libFile(p), { schema: LIBRARY_SCHEMA, entries: [] });
export const readLibrary = readLib;

export interface LibraryInput { action?: 'list' | 'add' | 'search' | 'locate' | 'dups' | 'recommend' | 'licence' | 'similar' | 'verify' | 'audit'; paths?: string[]; meta?: EntryMeta; query?: string; kind?: string; max?: number; asset?: string; id?: string; minScore?: number; product?: string; like?: string; at?: number; evidence?: string }

/** The project's visual asset library: add with metadata and licence, search, find duplicates, recommend. */
export async function library(ctx: Ctx, inp: LibraryInput): Promise<Record<string, unknown>> {
  const action = inp.action ?? 'list';
  if (inp.kind !== undefined && !(ASSET_KINDS as readonly string[]).includes(inp.kind)) throw new FrameError('E_INPUT', `unknown asset kind "${inp.kind}"`, `kind: ${ASSET_KINDS.join('|')}`);
  if (inp.meta?.kind !== undefined && !(ASSET_KINDS as readonly string[]).includes(inp.meta.kind)) throw new FrameError('E_INPUT', `unknown asset kind "${inp.meta.kind}"`, `kind: ${ASSET_KINDS.join('|')}`);
  const p = await openProject(ctx.project, action === 'add', ctx.projectRoots);
  if (action === 'add' || action === 'licence' || action === 'verify') {
    return p.withLock(async () => {
      const lib = await readLib(p);
      if (action === 'licence') {
        const e = lib.entries.find((x) => x.id === inp.id);
        if (!e) throw new FrameError('E_NOT_FOUND', `library entry ${inp.id} not found`);
        const l = inp.meta?.licence ?? {};
        // A changed licence id drops any earlier verification: it verified a different claim.
        e.licence = makeLicence({ ...e.licence, ...l, verification: l.id && l.id !== e.licence.id ? undefined : e.licence.verification });
        if (inp.meta?.genuine !== undefined) e.genuine = inp.meta.genuine;
        await writeJson(libFile(p), lib, false);
        return { ok: 1, id: e.id, licence: e.licence, genuine: e.genuine };
      }
      if (action === 'verify') {
        // Independent evidence only: embedded metadata, or an attribution record file the user points to.
        let attribution: { file: string; text: string } | undefined;
        if (inp.evidence) {
          const envRoots = parseAllowedRoots();
          const f = await resolveSafePath(inp.evidence, ctx.project, ctx.mediaRoots ?? (envRoots.length ? [ctx.project, ...envRoots] : undefined), 'evidence file');
          attribution = { file: f, text: (await fsp.readFile(f, 'utf8')).slice(0, 8 << 20) };
        }
        const targets = inp.id ? lib.entries.filter((x) => x.id === inp.id) : lib.entries;
        if (inp.id && !targets.length) throw new FrameError('E_NOT_FOUND', `library entry ${inp.id} not found`);
        const out: Record<string, unknown>[] = [];
        for (const e of targets) { e.licence = await verifyLicence(e, attribution); out.push({ id: e.id, licence: e.licence.id, status: e.licence.status, ...(e.licence.verification && { evidence: e.licence.verification.evidence }) }); }
        await writeJson(libFile(p), lib, false);
        return { ok: 1, results: out };
      }
      if (!inp.paths?.length) throw new FrameError('E_INPUT', 'library add needs paths');
      const envRoots = parseAllowedRoots();
      const allowed = ctx.mediaRoots ?? (envRoots.length ? [ctx.project, ...envRoots] : undefined);
      const added: Record<string, unknown>[] = [];
      for (const raw of inp.paths) {
        const file = await resolveSafePath(raw, ctx.project, allowed, 'library path');
        if (!(await exists(file))) throw new FrameError('E_NOT_FOUND', `file not found: ${raw}`);
        const next = `L${lib.entries.reduce((m, e) => Math.max(m, Number(e.id.slice(1)) || 0), 0) + 1}`;
        const e = await describeAsset(file, inp.meta ?? {}, next);
        if (e.kind === 'audio') {
          const { ffmpeg } = await ffmpegInfo();
          if (!e.audio?.bpm) {
            const bg = await beatGrid(ffmpeg, file, Math.min(180, e.dur ?? 180)).catch(() => undefined);
            e.audio = classifyAudioMood({ title: e.title, tags: e.tags, file: path.basename(file), ...(bg?.confidence && bg.confidence >= 0.3 ? { bpm: bg.bpm } : e.audio?.bpm ? { bpm: e.audio.bpm } : {}) });
          }
        } else if (e.kind !== 'svg') {
          const { ffmpeg } = await ffmpegInfo();
          // Semantic features for similarity search and model tags (skipped when the models are absent).
          const f = await embedFile(ffmpeg, file, e.dur ? Math.min(1, e.dur / 2) : 0, e.w && e.h ? { w: e.w, h: e.h } : undefined).catch(() => undefined);
          if (f) { e.emb = f.emb; const tags = f.labels.filter(([, p]) => p >= 0.15).map(([n]) => n); if (tags.length) e.modelTags = tags; }
          // Temporal video/image OCR index when Tesseract is installed locally (#30).
          if ((e.kind === 'video' || e.kind === 'screen-recording') && (e.dur ?? 0) >= 2 && !e.segments?.length) {
            const step = Math.max(2, (e.dur ?? 8) / 4);
            const times = Array.from({ length: Math.min(4, Math.floor((e.dur ?? 8) / step)) }, (_, k) => Math.round((k * step + step * 0.5) * 100) / 100);
            const ocrSegs = await extractFrameText(ffmpeg, file, times, e.w, e.h).catch(() => []);
            if (ocrSegs.length) e.segments = ocrSegs.map((s) => ({ t0: s.t, t1: Math.min(e.dur ?? s.t + step, s.t + step), text: s.text }));
          } else if (e.kind === 'image' && !e.text) {
            const ocrImg = await extractFrameText(ffmpeg, file, [0], e.w, e.h).catch(() => []);
            if (ocrImg[0]?.text) e.text = ocrImg[0].text;
          }
        }
        const same = lib.entries.find((x) => x.sha256 === e.sha256 && x.file === e.file);
        if (same) { added.push({ id: same.id, existed: true }); continue; }
        lib.entries.push(e);
        added.push({ id: e.id, kind: e.kind, licence: e.licence.id, status: e.licence.status, ...(e.dhash && { dhash: e.dhash }), ...(e.emb && { embedded: true }), ...(e.modelTags && { modelTags: e.modelTags }), ...(e.audio && { audio: e.audio }) });
      }
      await writeJson(libFile(p), lib, false);
      const dups = libraryDuplicates(lib.entries).filter((d) => added.some((a) => a.id === d.a || a.id === d.b));
      return { ok: 1, added, ...(dups.length && { duplicates: dups }) };
    });
  }
  const lib = await readLib(p);
  const max = Math.min(50, Math.max(1, inp.max ?? 10));
  if (action === 'list') return { entries: lib.entries.slice(0, 200).map((e) => ({ id: e.id, kind: e.kind, file: path.basename(e.file), ...(e.title && { title: e.title }), tags: e.tags, ...(e.modelTags && { modelTags: e.modelTags }), ...(e.audio && { audio: e.audio }), licence: e.licence.id, status: e.licence.status ?? (e.licence.verified ? 'declared' : 'unknown'), ...(e.genuine !== undefined && { genuine: e.genuine }) })) };
  if (action === 'dups') return { duplicates: libraryDuplicates(lib.entries) };
  if (action === 'audit') {
    const by = (st: string) => lib.entries.filter((e) => (e.licence.status ?? (e.licence.verified ? 'declared' : 'unknown')) === st);
    return { verified: by('verified').length, declared: by('declared').length, unknown: by('unknown').length, declaredOnly: by('declared').map((e) => ({ id: e.id, licence: e.licence.id })), unknownIds: by('unknown').map((e) => e.id), note: 'declared = stated by the user, not independently checked; verify with an attribution record (verify evidence=file) or embedded metadata' };
  }
  if (action === 'similar') {
    let emb: number[] | undefined;
    if (inp.like) emb = lib.entries.find((e) => e.id === inp.like)?.emb;
    else if (inp.asset) { const a = await p.asset(inp.asset); emb = (await embedFile((await ffmpegInfo()).ffmpeg, a.path, inp.at ?? 0, a.w && a.h ? { w: a.w, h: a.h } : undefined))?.emb; }
    if (!emb) throw new FrameError('E_INPUT', 'similar needs like:<library id with an embedding> or asset (+at) with the scene models installed', 'frame models install sceneEmbed sceneClasses --yes');
    return { results: librarySimilar(lib.entries, emb, { k: max, kind: inp.kind as AssetKind | undefined, exclude: inp.like }) };
  }
  if (action === 'search') {
    if (!inp.query) throw new FrameError('E_INPUT', 'library search needs query');
    return { results: librarySearch(lib.entries, inp.query, { kind: inp.kind as AssetKind | undefined, max }) };
  }
  if (action === 'locate') {
    if (!inp.query) throw new FrameError('E_INPUT', 'library locate needs query');
    return { results: locateInLibrary(lib.entries, inp.query, { max }) };
  }
  if (action === 'recommend') {
    if (!inp.asset) throw new FrameError('E_INPUT', 'library recommend needs asset (a transcribed source)', 'e.g. {what:"library", action:"recommend", asset:"v1"}');
    const words = (await transcriptsFor(p, [inp.asset]))[inp.asset] ?? [];
    if (!words.length) throw new FrameError('E_NO_TRANSCRIPT', `${inp.asset} has no transcript`, 'run transcribe first');
    const segs: { t0: number; t1: number; text: string }[] = [];
    for (const w of words) {
      const last = segs.at(-1);
      if (last && w.s - last.t1 < 0.6 && last.t1 - last.t0 < 8 && !/[.!?]$/.test(last.text)) { last.t1 = w.e; last.text += ` ${w.w}`; } else segs.push({ t0: w.s, t1: w.e, text: w.w });
    }
    const tl = (await p.manifest()).head ? await p.timeline() : undefined;
    return libraryRecommend(lib.entries, segs, { minScore: inp.minScore, max, aspect: tl?.settings.ratio, product: inp.product }) as unknown as Record<string, unknown>;
  }
  throw new FrameError('E_INPUT', `unknown library action "${action}"`, 'action: list|add|search|locate|dups|recommend|licence|similar|verify|audit');
}

// ---------------------------------------------------------------- structured editing plan (Phase 5.4)
export interface EditPlanInput { action?: 'build' | 'show' | 'refresh' | 'override' | 'compile'; asset?: string; task?: string; overrides?: Record<string, Override>; dryRun?: boolean; rebase?: boolean; semantic?: boolean }
const planFile = (p: Project, asset: string, task: string) => path.join(p.root, '.tmep', 'plans', `${asset}-${task}.json`);

/**
 * build: analyse (cached) and propose; refresh: recompute only items whose inputs changed; override:
 * accept/drop/replace items; compile: resolve to ops and apply through `edit` (dryRun supported). A
 * plan compiles only against the revision it was built on unless `rebase` is set.
 */
export async function editPlan(ctx: Ctx, inp: EditPlanInput): Promise<Record<string, unknown>> {
  const action = inp.action ?? 'build';
  if (!inp.asset) throw new FrameError('E_INPUT', 'plan needs asset', 'e.g. {mode:"structured", asset:"v1", task:"informative"}');
  const task = inp.task ?? 'generic';
  if (!(BRIEF_TASKS as readonly string[]).includes(task)) throw new FrameError('E_INPUT', `unknown plan task "${task}"`, `task: ${BRIEF_TASKS.join('|')}`);
  const p = await openProject(ctx.project, action === 'build', ctx.projectRoots);
  const file = planFile(p, inp.asset, task);
  const inputs = async () => {
    const { analysis } = await footageAnalysis(p, { asset: inp.asset!, faces: true, semantic: inp.semantic });
    const m = await p.manifest();
    const tl = m.head ? await p.timeline() : undefined;
    return { asset: inp.asset!, dur: (await p.asset(inp.asset!)).dur, analysis, words: (await transcriptsFor(p, [inp.asset!]))[inp.asset!] ?? [], library: (await readLib(p)).entries, ratio: tl?.settings.ratio ?? '16:9', task, baseRev: m.head };
  };
  const view = (pl: EditPlan, extra: Record<string, unknown> = {}) => ({ ok: 1, plan: path.relative(p.root, file), baseRev: pl.baseRev, items: pl.items.map((it) => ({ id: it.id, kind: it.kind, status: it.status, ...(it.at && { at: it.at }), reason: it.reason, conf: it.confidence, ...(ctx.detail !== 'minimal' && { evidence: it.evidence, ops: it.ops }), ...(it.recomputed && { recomputed: true }) })), ...(pl.requests.length && { assetRequests: pl.requests }), notes: pl.notes, ...extra });
  if (action === 'build') { const pl = buildPlan(await inputs()); await writeJson(file, pl, false); return view(pl); }
  const prev = await readJsonOr<EditPlan | undefined>(file, undefined);
  if (!prev) throw new FrameError('E_NOT_FOUND', `no plan for ${inp.asset}/${task}`, 'build it first (action:"build")');
  if (action === 'show') return view(prev);
  if (action === 'refresh') { const r = refreshPlan(prev, await inputs()); await writeJson(file, r.plan, false); return view(r.plan, { changed: r.changed, kept: r.kept, recomputed: r.recomputed }); }
  if (action === 'override') {
    let pl: EditPlan;
    try { pl = applyOverrides(prev, inp.overrides ?? {}); } catch (e) { throw new FrameError('E_INPUT', (e as Error).message); }
    await writeJson(file, pl, false); return view(pl);
  }
  if (action !== 'compile') throw new FrameError('E_INPUT', `unknown plan action "${action}"`, 'action: build|show|refresh|override|compile');
  const pl = inp.overrides ? applyOverrides(prev, inp.overrides) : prev;
  const head = (await p.manifest()).head;
  if (head !== pl.baseRev && !inp.rebase) throw new FrameError('E_CONFLICT', `the project moved from rev ${pl.baseRev} to ${head} since the plan was built`, 'refresh the plan, or compile with rebase:true to apply it on the current head');
  const lib = await readLib(p);
  const imported = new Map<string, string>();
  for (const it of pl.items.filter((x) => x.status !== 'dropped')) for (const op of it.ops) for (const v of Object.values(op)) {
    if (typeof v !== 'string' || !v.startsWith('library:') || imported.has(v.slice(8))) continue;
    const e = lib.entries.find((x) => x.id === v.slice(8));
    if (!e) throw new FrameError('E_NOT_FOUND', `library entry ${v.slice(8)} no longer exists`);
    if (inp.dryRun) { imported.set(e.id, `(import ${path.basename(e.file)})`); continue; }
    const r = await importMedia(ctx, { paths: [e.file] }) as { assets?: { id: string }[] };
    imported.set(e.id, r.assets?.[0]?.id ?? '');
  }
  const { ops, skipped } = compilePlan(pl, (id) => imported.get(id)!);
  if (inp.dryRun && [...imported.values()].some((v) => v.startsWith('('))) return { ok: 1, dryRun: true, ops, skipped, note: 'library assets would be imported first; ops show placeholders' };
  // A fresh project gets the ratio the plan was composed for (its scene compositions are laid out for it).
  const res = await edit(ctx, { ops, dryRun: inp.dryRun, note: `plan ${inp.asset}/${task}`, ...(pl.ratio in RATIOS && { ratio: pl.ratio as Ratio }), ...(!inp.rebase && { expectedRev: pl.baseRev }) });
  return { ...res, compiled: ops.length, ...((inp.dryRun || ctx.detail !== 'minimal') && { ops }), ...(skipped.length && { skipped }) };
}

// ---------------------------------------------------------------- footage intelligence (Phase 4B)
interface FootageInput { asset: string; faces?: boolean; ocr?: boolean; temporalText?: boolean; semantic?: boolean; gestures?: boolean; force?: boolean; maxSeconds?: number }
const ADAPTERS = ['faces', 'ocr', 'temporalText', 'semantic', 'gestures'] as const;

/** Content-addressed cache keys: media hash + analyzer version + settings + transcript; adapters layer on the base. */
export async function footageKeys(p: Project, assetId: string, inp: Omit<FootageInput, 'asset'>) {
  const a = await p.asset(assetId);
  if (a.kind !== 'video') throw new FrameError('E_INPUT', `footage analysis needs a video asset (${assetId} is ${a.kind})`);
  const words = (await transcriptsFor(p, [assetId]))[assetId] ?? [];
  const maxSeconds = inp.maxSeconds ?? 1800;
  if (!(maxSeconds >= 1 && maxSeconds <= 7200)) throw new FrameError('E_INPUT', 'maxSeconds must be 1–7200');
  const base = hashOf({ kind: 'footage', v: FOOTAGE_VERSION, media: a.hash, maxSeconds, tr: words.length ? hashOf(words) : null });
  // Semantic results depend on the exact model files: their checksums are part of the key.
  const models = inp.semantic ? (await modelStatus()).models.filter((m) => m.verified).map((m) => m.file) : [];
  const layered = footageLayerKey(base, inp, models);
  return { a, words, maxSeconds, base, layered };
}

function footageLayerKey(base: string, inp: Omit<FootageInput, 'asset'>, models: string[]) {
  const on = ADAPTERS.filter((k) => inp[k] && (k !== 'gestures' || inp.semantic));
  const layered = !on.length ? base : on.length <= 2 && on.every((k) => k === 'faces' || k === 'ocr')
    ? hashOf({ base, faces: !!inp.faces, ocr: !!inp.ocr }) // Phase 4 keys stay valid
    : hashOf({ base, adapters: on, models });
  return layered;
}

export async function footageAnalysis(p: Project, inp: FootageInput, signal?: AbortSignal): Promise<{ analysis: FootageAnalysis; cached: boolean }> {
  const k = await footageKeys(p, inp.asset, inp);
  const layeredFile = p.cachePath('footage', `${k.layered}.json`);
  const hit = inp.force ? undefined : await readJsonOr<FootageAnalysis | undefined>(layeredFile, undefined);
  if (hit) return { analysis: hit, cached: true };
  if (!inp.force && ADAPTERS.some((k) => inp[k])) {
    const richer = (await cachedFootage(p, [inp.asset], inp)).get(inp.asset);
    if (richer) return { analysis: richer, cached: true };
  }
  const baseFile = p.cachePath('footage', `${k.base}.json`);
  let base = inp.force ? undefined : await readJsonOr<FootageAnalysis | undefined>(baseFile, undefined);
  if (!base) {
    base = await analyzeFootage(k.a.path, { maxSeconds: k.maxSeconds, words: k.words, signal });
    await writeJson(baseFile, base, false);
  }
  if (k.layered === k.base) return { analysis: base, cached: false };
  // Only the requested adapters run; the video/audio passes are reused from the base record.
  const layered = await analyzeFootage(k.a.path, { base, faces: inp.faces, ocr: inp.ocr, temporalText: inp.temporalText, semantic: inp.semantic, gestures: inp.gestures, words: k.words, signal });
  // An adapter that could not run is reported, not cached: installing it later must take effect.
  if (!(inp.semantic && layered.capabilities.semantic?.status !== 'ok')) await writeJson(layeredFile, layered, false);
  return { analysis: layered, cached: false };
}

/** Cached analyses of the given assets (most complete layer first); never runs a new analysis. */
export async function cachedFootage(p: Project, ids: Iterable<string>, requested: Omit<FootageInput, 'asset'> = {}): Promise<Map<string, FootageAnalysis>> {
  const out = new Map<string, FootageAnalysis>();
  // Verify the installed weights once, not once per possible adapter combination per asset.
  const models = (await modelStatus()).models.filter((m) => m.verified).map((m) => m.file);
  for (const id of new Set(ids)) {
    const a = await p.asset(id).catch(() => undefined);
    if (!a || a.kind !== 'video') continue;
    const { base } = await footageKeys(p, id, { maxSeconds: requested.maxSeconds });
    const combos = Array.from({ length: 32 }, (_, m) => ({ faces: !!(m & 1), ocr: !!(m & 2), temporalText: !!(m & 4), semantic: !!(m & 8), gestures: !!(m & 16) }))
      .filter((v) => !v.gestures || v.semantic)
      .filter((v) => ADAPTERS.every((k) => !requested[k] || k === 'gestures' && !requested.semantic || v[k]))
      .sort((x, y) => Number(y.semantic) - Number(x.semantic) || Object.values(y).filter(Boolean).length - Object.values(x).filter(Boolean).length);
    for (const v of combos) {
      const key = footageLayerKey(base, v, models);
      const hit = await readJsonOr<FootageAnalysis | undefined>(p.cachePath('footage', `${key}.json`), undefined);
      if (hit) { out.set(id, hit); break; }
    }
  }
  return out;
}

function footageSummary(a: FootageAnalysis, cached: boolean, detail: Ctx['detail']): Record<string, unknown> {
  if (detail === 'debug') return { ok: 1, cached, ...a };
  const caps = Object.fromEntries(Object.entries(a.capabilities).map(([k, c]) => [k, c.status === 'ok' ? 'ok' : `unavailable: ${(c as { reason: string }).reason}`]));
  return {
    ok: 1, ...(cached && { cached: true }), dur: a.asset.dur, shots: a.observed.shots.length, scenes: a.inferred.scenes.length,
    pacing: a.inferred.pacing.label, silences: a.observed.silences.length, moments: a.inferred.moments.slice(0, detail === 'minimal' ? 3 : 8).map((m) => ({ t: m.t, conf: m.confidence, why: m.evidence.join('; ') })),
    ...(a.inferred.presenter && { presenter: a.inferred.presenter }),
    ...(a.inferred.layout && (a.inferred.layout.kind === 'boxed' || a.inferred.layout.text.length) && { layout: detail === 'minimal' ? a.inferred.layout.notes : { kind: a.inferred.layout.kind, picture: a.inferred.layout.picture, text: a.inferred.layout.text, empty: a.inferred.layout.empty, notes: a.inferred.layout.notes } }),
    ...(a.observed.transitions?.length && { transitions: a.observed.transitions.map((g) => g.t) }),
    ...(a.inferred.subjects && { subjects: { presenter: a.inferred.subjects.presenter, primary: a.inferred.subjects.primary, moving: a.inferred.subjects.moving.length }, tracks: (a.observed.tracks ?? []).filter((t) => t.n >= 3).length }),
    ...(a.inferred.sceneTypes && { sceneTypes: a.inferred.sceneTypes.map((s) => `${s.shot}:${s.label}`) }),
    ...(a.inferred.events?.length && { events: a.inferred.events.slice(0, detail === 'minimal' ? 3 : 8).map((e) => ({ t: e.t, signals: Object.keys(e.signals) })) }),
    quiet: a.inferred.quietRegions.map((q) => [q.x, q.y]), ...(detail !== 'minimal' && { capabilities: caps }),
  };
}

/** Render + editorial QA of a revision (and, with `file`, of its rendered MP4): what `inspect qa` returns. */
async function qaInspect(ctx: Ctx, p: Awaited<ReturnType<typeof openProject>>, inp: Parameters<typeof inspect>[1]): Promise<Record<string, unknown> & { findings: unknown[] }> {
    const tl = await p.timeline(inp.rev);
    const words = timelineWords(tl, await transcriptsFor(p, tl.clips.map((c) => c.src)));
    const assets = new Map((await p.assets()).map((a) => [a.id, a]));
    const renderedPath = inp.file ? await resolveSafePath(inp.file, p.root, ctx.outRoots ?? [p.root], 'qa file') : undefined;
    if (inp.renderedRange && (!renderedPath || inp.renderedRange.length !== 2 || !inp.renderedRange.every(Number.isFinite) || inp.renderedRange[0] < 0 || inp.renderedRange[1] <= inp.renderedRange[0] || inp.renderedRange[1] > duration(tl) + 1 / tl.settings.fps)) throw new FrameError('E_INPUT', 'renderedRange needs the actual increasing timeline span of the supplied file');
    const report = await runInspector(tl, words, { renderedPath, renderedRange: inp.renderedRange, targetLufs: inp.targetLufs, assets });
    // Footage-aware advisories from cached analyses (inspect {what:"footage"} creates them).
    const analyses = await cachedFootage(p, tl.clips.map((c) => c.src));
    const extra = footageFindings(tl, analyses, { constraints: inp.constraints as never, genre: inp.genre, goal: inp.goal as never });
    // Phase 7.3 editorial checks: objective defects vs advisories vs explicit preferences, with evidence.
    const sources = await transcriptsFor(p, tl.clips.map((c) => c.src));
    // A stored transcript whose word times were spread over segments says so: the checks must know without being told.
    let approx = false;
    for (const id of new Set(tl.clips.map((c) => c.src))) if ((await loadTranscript(p, await p.asset(id)).catch(() => undefined))?.approx) approx = true;
    const transcript = inp.transcript ?? (approx ? { approx: true } : undefined);
    // The measured voice (the envelopes `clean` cut by): a cut in silence clips nothing, even inside a stretched word time.
    const envs = await envelopesFor(p, tl.clips.map((c) => c.src));
    // The side a cut removes must be silent; the kept side may still be decaying (20 ms).
    const silentAt = (src: string, t: number, edge: 'in' | 'out') => !!envs[src] && quietAt(envs[src]!, t, edge === 'out' ? 0.02 : 0.05, edge === 'out' ? 0.05 : 0.02);
    const lib =(tl.broll.length || tl.scenes?.length || inp.opportunities?.length ? (await readLibrary(p)).entries : []);
    const assetTerms = new Map<string, string[]>();
    for (const b of tl.broll) { const as = assets.get(b.src); const e = as && lib.find((x) => path.resolve(x.file) === path.resolve(as.path)); if (e) assetTerms.set(b.src, [...e.tags, ...(e.title ? [e.title] : []), ...(e.description ? [e.description] : []), ...(e.modelTags ?? [])]); }
    for (const sc of tl.scenes ?? []) for (const l of sc.spec.layers) {
      if ((l.kind === 'image' || l.kind === 'video') && (l as { asset?: string }).asset) {
        const id = (l as { asset: string }).asset;
        const as = assets.get(id);
        const e = as && lib.find((x) => path.resolve(x.file) === path.resolve(as.path));
        if (e) assetTerms.set(id, [...e.tags, ...(e.title ? [e.title] : []), ...(e.description ? [e.description] : []), ...(e.modelTags ?? [])]);
      }
    }
    const opportunities = inp.opportunities?.map((o) => {
      const found = o.need?.found;
      if (!found) return o;
      const entry = lib.find((e) => e.id === found.asset);
      const asset = entry && [...assets.values()].find((a) => path.resolve(a.path) === path.resolve(entry.file));
      return asset ? { ...o, need: { ...o.need!, found: { ...found, asset: asset.id } } } : o;
    });
    // Screen recordings are judged as interfaces (their text must be readable), not as footage.
    const qaAssets = new Map([...assets].map(([id, a]) => [id, { ...a, screen: lib.some((x) => (x.kind === 'screen-recording' || x.provenance === 'screen-capture') && path.resolve(x.file) === path.resolve(a.path)) }]));
    const ed = await editorialFindings(tl, words, analyses, { constraints: inp.constraints, genre: inp.genre, goal: inp.goal, direction: inp.direction, glossary: inp.glossary, transcript, opportunities, sources, quietAt: silentAt, assetTerms, renderedPath, renderedRange: inp.renderedRange, assets: qaAssets, ffmpeg: (await ffmpegInfo()).ffmpeg });
    const findings = [...report.findings, ...extra, ...ed.findings];
    const objective = report.defects + ed.summary.objective;
    const hasPresenter = [...analyses.values()].some((a) => (a.inferred.presenter?.confidence ?? 0) >= 0.4);
    const verifiedReview = await verifyReviewEvidence(p, ctx, inp.reviewEvidence);
    return { ...report, findings, defects: objective, advisories: report.advisories + extra.length + ed.summary.advisory + ed.summary.preference, ok: objective === 0 ? 1 : 0, editorial: ed.summary, critique: creativeCritique(findings, { rendered: !!renderedPath, range: inp.renderedRange, sources: new Set(tl.clips.map((c) => c.src)).size, analysed: analyses.size, ...(inp.genre && { genre: inp.genre }), hasPresenter, externalReviewCompleted: inp.externalReviewCompleted, ...(verifiedReview && { reviewEvidence: verifiedReview }) }) };
}

/** The newest finished full render of `rev` (not a preview, a range or a scene) whose file is still there. */
async function lastRender(p: Awaited<ReturnType<typeof openProject>>, rev: number): Promise<string | undefined> {
  const dir = path.join(p.dir, 'jobs');
  const jobs = [];
  for (const f of (await fsp.readdir(dir).catch(() => [])).filter((x) => x.endsWith('.json'))) {
    const j = await readJob(p, f.slice(0, -5)).catch(() => undefined);
    if (j && j.kind === 'render' && j.state === 'done' && j.rev === rev && !j.opts.preview && !j.opts.range && !j.opts.scene && !j.opts.alpha) jobs.push(j);
  }
  jobs.sort((a, b) => b.started.localeCompare(a.started));
  for (const j of jobs) {
    const out = (j.result?.out ?? j.opts.out) as string | undefined;
    if (out && (await exists(path.resolve(p.root, out)))) return path.resolve(p.root, out);
  }
  return undefined;
}

/** The op that set the edit's style: the newest `visuals`/`direct` op naming a style pack, back through the revisions. */
async function styleOpOfEdit(p: Awaited<ReturnType<typeof openProject>>, rev?: number): Promise<Record<string, unknown> | undefined> {
  let r = await p.revision(rev).catch(() => undefined);
  for (let k = 0; r && k < 500; k++) {
    for (const raw of [...r.ops].reverse()) {
      let o: Record<string, unknown> | undefined;
      try { o = typeof raw === 'string' ? parseOpString(raw) : (raw as Record<string, unknown>); } catch { o = undefined; }
      if (o && (o.op === 'visuals' || o.op === 'direct') && typeof o.style === 'string') return o;
    }
    r = r.parent ? await p.revision(r.parent).catch(() => undefined) : undefined;
  }
  return undefined;
}

/** The `visuals` op with each screen that reads too small (an `unreadable-screenshot` defect) cropped to what reads. */
export function tightenScreens(vis: Record<string, unknown>, findings: { code: string; severity: string; detail?: unknown }[]): Record<string, unknown> {
  if (!Array.isArray(vis.screens)) return vis;
  const keepOf = new Map<string, number>();
  for (const f of findings) {
    const dt = f.detail as { asset?: string; keep?: number } | undefined;
    if (f.severity !== 'defect' || f.code !== 'unreadable-screenshot' || !dt?.asset || typeof dt.keep !== 'number' || dt.keep >= 1) continue;
    keepOf.set(dt.asset, Math.min(keepOf.get(dt.asset) ?? 1, dt.keep));
  }
  if (!keepOf.size) return vis;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  const screens = (vis.screens as { asset: string; crop?: { x: number; y: number; w: number; h: number }; point?: [number, number] }[]).map((s) => {
    const keep = keepOf.get(s.asset);
    if (keep === undefined) return s;
    const c = s.crop ?? { x: 0.5, y: 0.5, w: 1, h: 1 };
    const k = Math.max(0.05, keep * 0.95); // a little under: the estimate is a guess, not a measurement
    const w = c.w * k, h = c.h * k;
    // Around what the cursor clicks when it is inside the region shown now, else the region's centre.
    const inside = s.point && Math.abs(s.point[0] - c.x) <= c.w / 2 && Math.abs(s.point[1] - c.y) <= c.h / 2;
    const [px, py] = inside ? s.point! : [c.x, c.y];
    const clamp = (v: number, half: number, lo: number, hi: number) => Math.min(hi - half, Math.max(lo + half, v));
    // Inside the region shown now (and the picture).
    const x = clamp(px, w / 2, Math.max(0, c.x - c.w / 2), Math.min(1, c.x + c.w / 2));
    const y = clamp(py, h / 2, Math.max(0, c.y - c.h / 2), Math.min(1, c.y + c.h / 2));
    return { ...s, crop: { x: r3(x), y: r3(y), w: r3(w), h: r3(h) } };
  });
  return { ...vis, screens };
}

/**
 * FRAME checks its own edit: the QA of the revision (and of its newest render, found by itself), read against what
 * the edit's style pack does on purpose, plus whether a shot shows the camera starting or stopping. A short verdict;
 * `fix` applies the fixes FRAME can make itself as a new revision (render it, then check again).
 */
async function selfCheckInspect(ctx: Ctx, p: Awaited<ReturnType<typeof openProject>>, inp: Parameters<typeof inspect>[1]): Promise<Record<string, unknown>> {
  const head = (await p.revision()).rev;
  const rev = inp.rev ?? head;
  const tl = await p.timeline(rev);
  const found = inp.file ? undefined : await lastRender(p, rev);
  const qa = await qaInspect(ctx, p, { ...inp, what: 'qa', rev, ...(found && { file: found }) });
  const styleOp = await styleOpOfEdit(p, rev);
  const style = inp.style ?? (styleOp?.style as string | undefined);
  let pack: ReturnType<typeof loadStylePack> | undefined;
  try { pack = style ? loadStylePack(style) : undefined; } catch { pack = undefined; }
  const edges = await edgesFor(p, tl.clips.map((c) => c.src));
  const placedC = layout(tl);
  const cutSrcs = [...new Set(tl.clips.map((c) => c.src))];
  const cutTrs = await transcriptsFor(p, cutSrcs);
  const cutWords = timelineWords(tl, cutTrs, placedC);
  const renderedFile = inp.file ? await resolveSafePath(inp.file, p.root, ctx.outRoots ?? [p.root], 'qa file').catch(() => undefined) : found;
  const heard = renderedFile ? await audioEnvelope((await ffmpegInfo()).ffmpeg, renderedFile, 0.02).catch(() => undefined) : undefined;
  const findings = [...(qa.findings as CheckFinding[]), ...settleFindings(tl, edges), ...cutFindings(tl, cutWords), ...graphicsFindings(tl), ...(heard ? dropoutFindings(heard, 0.02) : [])];
  // Once the editor has chosen a structure (the story op), the paper edit is checked against it, and the cut's rhythm.
  const story = storedStory(tl);
  if (story?.structure && cutWords.length) {
    let structure: ReturnType<typeof loadStructure> | undefined;
    try { structure = loadStructure(story.structure); } catch { structure = undefined; }
    if (structure) {
      const lang = await spokenLang(p, cutSrcs);
      const read = readStory({ words: cutWords, lang, labels: labelsBySentence(cutWords, cutTrs, story) });
      const dur = Math.max(0, ...placedC.map((x) => x.start + x.dur));
      findings.push(...structureFindings(fitStructure(read.sentences.map((x) => ({ t0: x.t0, t1: x.t1, role: x.role })), structure, dur)), ...rhythmFindings(tl, structure.rhythm));
    }
  }
  // Movement agents recorded (the motion op) and FRAME checked: joins, graphics, the crop and effects against it.
  if (storedMotion(tl)) {
    const sizes = new Map((await p.assets()).map((a) => [a.id, a.w && a.h ? { w: a.w, h: a.h } : undefined]));
    findings.push(...motionFindings(tl, (s) => sizes.get(s)));
  }
  // A defect inside a panel FRAME planned (`visuals`) is fixed by planning the panels again with the same op:
  // the planner fits and colours them for this machine and these words.
  // A product screenshot too small to read is planned again showing less of it: its crop narrowed to what reads on a
  // phone, around the point the cursor clicks (else its centre).
  const vis = styleOp?.op === 'visuals' ? tightenScreens(styleOp, findings) : undefined;
  if (vis) for (const f of findings) if (f.severity === 'defect' && !f.fixOps?.length && new RegExp(`scene ${VISUALS_SCENE_PREFIX}`).test(f.msg)) f.fixOps = [vis];
  const v = judge(findings, tl, { intended: pack?.checks.intended });
  const rendered = inp.file ?? (found ? path.relative(p.root, found).replace(/\\/g, '/') : undefined);
  const out: Record<string, unknown> = { rev, rendered: rendered ?? null, style: pack?.id ?? null, ...v };
  if (!rendered) out.note = 'no render of this revision found: the timeline was checked, not the picture and sound (render it, then check again)';
  if (!inp.fix) {
    if (v.fixable) out.hint = `check {fix:true} makes the ${v.fixable} fixable one(s) a new revision`;
    return out;
  }
  if (rev !== head) throw new FrameError('E_STATE', `check fix works on the head revision (${head}), not ${rev}`, 'checkout the revision first');
  if (!v.fixOps.length) return { ...out, fixed: null };
  const applied = await edit(ctx, { ops: v.fixOps });
  return { ...out, fixed: { rev: applied.rev, ops: v.fixOps }, hint: 'render the new revision, then check it' };
}

/**
 * A small copy of a take (source seconds) or of the cut (timeline seconds, no effects) for an agent's video reader, with
 * the time and frame number burned into a corner: the agent reads exact times off the picture instead of estimating
 * them. 480 px on the long side, the source's frame rate, sound kept; a draft encode made only when asked.
 */
async function watchCopy(p: Project, inp: { asset?: string; rev?: number; signal?: AbortSignal }): Promise<Record<string, unknown>> {
  const ff = (await ffmpegInfo()).ffmpeg;
  const dir = path.join(p.root, '.tmep', 'watch');
  await fsp.mkdir(dir, { recursive: true });
  // drawtext reads the font from the working folder: no drive letter to escape in the filter.
  const font = resolveFont('mono').file ?? resolveFont('regular').file;
  if (font) await fsp.copyFile(font, path.join(dir, 'tc.ttf')).catch(() => undefined);
  const hasFont = !!font && await exists(path.join(dir, 'tc.ttf'));
  const stamp = (fps: number) => hasFont ? `,drawtext=fontfile=tc.ttf:text='%{pts\\:hms}  f%{n}':x=8:y=8:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=4,fps=${fps}` : `,fps=${fps}`;
  const enc = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart'];
  const size = (w?: number, h?: number) => ((w ?? 16) >= (h ?? 9) ? 'scale=480:-2' : 'scale=-2:480');
  let out: string, base: 'source' | 'timeline', dur: number, fps: number, write: string, src: string | undefined;
  if (inp.asset) {
    const a = await p.asset(inp.asset);
    if (a.kind !== 'video') throw new FrameError('E_INPUT', `${a.id} is not a video`);
    fps = Math.round(a.fps ?? 30) || 30; dur = a.dur; base = 'source'; src = a.id;
    out = path.join(dir, `${a.id}.mp4`);
    await run(ff, ['-v', 'error', '-y', '-i', a.path, '-vf', `${size(a.w, a.h)}${stamp(fps)}`, ...(a.audio ? [] : ['-an']), ...enc, path.basename(out)], { cwd: dir, timeoutMs: 600000, signal: inp.signal });
    write = `motion ${a.id} 12.4=point@0.62,0.40 20.2=impact/ball (times as burned in: this take's own seconds)`;
  } else {
    const head = (await p.manifest()).head;
    const rev = inp.rev ?? head;
    const tl = await p.timeline(rev);
    const placed = layout(tl);
    if (!placed.length) throw new FrameError('E_STATE', 'the cut is empty', 'watch one take: video_inspect {what:"watch", asset:"v1"}');
    if (placed.length > 150) throw new FrameError('E_RANGE', `the cut has ${placed.length} clips (watch copies take up to 150)`, 'watch the takes one by one: video_inspect {what:"watch", asset}');
    const meta = new Map((await p.assets()).map((x) => [x.id, x]));
    fps = tl.settings.fps || 30; base = 'timeline';
    const first = meta.get(placed[0]!.clip.src);
    const [W, H] = (first?.w ?? 16) >= (first?.h ?? 9) ? [480, Math.round((480 * (first?.h ?? 9)) / (first?.w ?? 16) / 2) * 2] : [Math.round((480 * (first?.w ?? 9)) / (first?.h ?? 16) / 2) * 2, 480];
    const args: string[] = ['-v', 'error', '-y'];
    const chains: string[] = [];
    let n = 0;
    placed.forEach((q, i) => {
      // Each clip shows from its start to the next clip's start (the later clip is on top in a transition).
      const until = placed[i + 1]?.start ?? q.start + q.dur;
      const len = Math.max(1 / fps, until - q.start);
      const a = meta.get(q.clip.src);
      if (!a) throw new FrameError('E_NOT_FOUND', `no asset ${q.clip.src}`);
      const sp = q.clip.speed || 1;
      const iv = n++;
      args.push('-ss', String(Math.round(q.clip.in * 1000) / 1000), '-t', String(Math.round(len * sp * 1000) / 1000), ...(a.kind === 'image' ? ['-loop', '1'] : []), '-i', a.path);
      let ia = iv;
      if (!a.audio || a.kind !== 'video') { ia = n++; args.push('-f', 'lavfi', '-t', String(Math.round(len * 1000) / 1000), '-i', 'anullsrc=r=48000:cl=stereo'); }
      chains.push(`[${iv}:v]setpts=(PTS-STARTPTS)/${sp},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},trim=duration=${Math.round(len * 1000) / 1000}[v${i}]`);
      const tempo = sp !== 1 && ia === iv ? `,atempo=${sp}` : '';
      chains.push(`[${ia}:a]asetpts=PTS-STARTPTS${tempo},aformat=sample_rates=48000:channel_layouts=stereo,atrim=duration=${Math.round(len * 1000) / 1000}[a${i}]`);
    });
    const cat = placed.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${placed.length}:v=1:a=1[cv][ca]`;
    chains.push(cat, `[cv]null${stamp(fps)}[ov]`);
    out = path.join(dir, `cut-r${rev}.mp4`);
    dur = Math.round(Math.max(...placed.map((q) => q.start + q.dur)) * 1000) / 1000;
    await run(ff, [...args, '-filter_complex', chains.join(';'), '-map', '[ov]', '-map', '[ca]', ...enc, path.basename(out)], { cwd: dir, timeoutMs: 600000, signal: inp.signal });
    write = 'motion 12.4=point@0.62,0.40 20.2=impact/ball (times as burned in: seconds of the cut; FRAME anchors them to the takes)';
  }
  return {
    ok: 1, file: path.relative(p.root, out).replace(/\\/g, '/'), base, ...(src && { asset: src }), dur, fps, timecode: hasFont,
    read: hasFont ? 'the corner shows the time (h:m:s.ms) and the frame number: write the times you read there' : 'no font found for the timecode: times are the video\'s own seconds',
    write, kinds: MOTION_KINDS.join(', '),
    event: '<t>[-<t1>]=<kind>[:<dir>][/<what>][@x,y]: x, y where the movement happens (frame fractions), what with underscores for spaces; tracks as JSON {op:"motion", tracks:[{what, keys:[{t,x,y}]}]}',
    hint: 'FRAME checks every movement against the picture and sound and moves it to the frame it really happens on: read the verdicts with video_inspect {what:"motion"}',
  };
}

/**
 * The editing method as gates (the order the approved sessions worked in): which stages are done, the evidence, and the
 * one command to run next. Cheap: it reads the project, it measures nothing.
 */
async function nextInspect(p: Awaited<ReturnType<typeof openProject>>): Promise<Record<string, unknown>> {
  const stages: { stage: string; done: boolean; evidence: string; next: string; optional?: true }[] = [];
  const add = (stage: string, done: boolean, evidence: string, next: string, optional?: true) => stages.push({ stage, done, evidence, next, ...(optional && { optional }) });
  const assets = await p.assets();
  const videos = assets.filter((a) => a.kind === 'video');
  add('footage', videos.length > 0, `${videos.length} video asset(s)`, 'video_import {paths}');
  // Research before editing: how viral videos of this type are cut, with sources (or the built-in rules, said aloud).
  const guide = await readJsonOr<{ mode?: string; sources?: unknown[]; rules?: unknown[] } | undefined>(path.join(p.root, 'research', 'guide.json'), undefined);
  add('research', !!guide, guide ? `research/guide.md: ${guide.mode} guide, ${guide.sources?.length ?? 0} source(s), ${guide.rules?.length ?? 0} rule(s)` : 'no research guide', 'video_research {action:"plan", genre, topic}: search each query, then video_research {action:"save", guide} (no web: offline:true, and tell the user)');
  const head = (await p.manifest()).head;
  const tl = head > 0 ? await p.timeline(head) : undefined;
  const used = tl ? [...new Set(tl.clips.map((c) => c.src))] : videos.map((a) => a.id);
  const untranscribed: string[] = [];
  let lang: string | undefined;
  for (const id of used) {
    const a = assets.find((x) => x.id === id);
    if (!a || a.kind !== 'video' || !a.audio) continue;
    const tr = await loadTranscript(p, a);
    if (!tr) untranscribed.push(id); else lang ??= tr.lang;
  }
  add('words', used.length > 0 && !untranscribed.length, untranscribed.length ? `no transcript: ${untranscribed.join(', ')}` : `transcribed${lang ? ` (${lang})` : ''}`, `video_transcribe {asset:"${untranscribed[0] ?? videos[0]?.id ?? 'v1'}"} and read the words`);
  add('cut', !!tl?.clips.length, tl ? `rev ${head}: ${tl.clips.length} clip(s)` : 'no timeline', 'video_plan {template|script} or video_edit {ops:["keep v1 ..."]}');
  const story = tl ? storedStory(tl) : undefined;
  let paper = 'no structure chosen';
  let paperDone = false;
  if (tl && story?.structure) {
    const trs = await transcriptsFor(p, used);
    const placed = layout(tl);
    const words = timelineWords(tl, trs, placed);
    const read = readStory({ words, lang, labels: labelsBySentence(words, trs, story) });
    const fit = fitStructure(read.sentences.map((x) => ({ t0: x.t0, t1: x.t1, role: x.role })), loadStructure(story.structure), Math.max(0, ...placed.map((x) => x.start + x.dur)));
    paperDone = !fit.missing.length;
    paper = `${story.structure}: ${story.labels.length} label(s), fit ${fit.score}${fit.missing.length ? `, missing ${fit.missing.join(', ')}` : ''}`;
  }
  add('paper edit', paperDone, paper, 'video_inspect {what:"sentences"}, then video_edit {ops:["story <structure> 1=hook 2-3=problem 7=cut"]}');
  const moves = tl ? storedMotion(tl) : undefined;
  add('movement', !!moves?.events.length || !!moves?.tracks.length, moves ? `${moves.events.length} movement(s), ${moves.tracks.length} track(s) recorded` : 'no movements recorded (optional: for footage where something moves)', 'video_inspect {what:"watch"}, watch it, then video_edit {ops:["motion 12.4=point@0.62,0.40 20.2=impact"]}', true);
  const look = tl ? await styleOpOfEdit(p, head) : undefined;
  add('visuals', !!look, look ? `${String(look.op)} ${String(look.style ?? '')}`.trim() : 'no visuals or direct op', 'video_edit {ops:["visuals <style>"]} (or "direct <style>")', true);
  const sheet = path.join(p.root, '.tmep', 'review', `frames-r${head}`, 'phone-sheet.png');
  const reviewed = head > 0 && await exists(sheet);
  add('review', reviewed, reviewed ? path.relative(p.root, sheet).replace(/\\/g, '/') : `no review sheet for rev ${head}`, 'video_inspect {what:"review"}: look at the sheet and answer its questions');
  const out = head > 0 ? await lastRender(p, head) : undefined;
  add('render', !!out, out ? path.relative(p.root, out).replace(/\\/g, '/') : `no full render of rev ${head}`, 'video_render {}');
  add('check', false, 'run after the render, and after every fix', 'video_inspect {what:"check"}: fix the defects (fix:true where offered), render, check again');
  const first = stages.find((x) => !x.done && !x.optional) ?? stages.at(-1)!;
  return { rev: head, stages: stages.map((x) => `${x.done ? 'done' : x.optional ? 'skip' : 'todo'} ${x.stage}: ${x.evidence}`), next: first.next };
}

export async function inspect(ctx: Ctx, inp: { what?: string; style?: string; structure?: string; fix?: boolean; asset?: string; assets?: string[]; from?: number; to?: number; find?: string; max?: number; maxSegments?: number; maxFrames?: number; words?: boolean; rev?: number; scene?: string; spec?: unknown; file?: string; renderedRange?: [number, number]; targetLufs?: number; width?: number; task?: string; faces?: boolean; ocr?: boolean; temporalText?: boolean; semantic?: boolean; gestures?: boolean; force?: boolean; maxSeconds?: number; against?: string; at?: number[]; externalReviewCompleted?: boolean; reviewEvidence?: ReviewEvidence; constraints?: EditorialOptions['constraints']; transcript?: EditorialOptions['transcript']; opportunities?: EditorialOptions['opportunities']; genre?: string; goal?: EditorialOptions['goal']; direction?: EditorialOptions['direction']; glossary?: string[] }): Promise<Record<string, unknown>> {
  if (inp.what === 'footage' || inp.what === 'brief') {
    const p = await openProject(ctx.project, false);
    const task = (inp.task ?? 'generic') as BriefTask;
    if (inp.what === 'brief' && !(BRIEF_TASKS as readonly string[]).includes(task)) throw new FrameError('E_INPUT', `unknown brief task "${inp.task}"`, `task: ${BRIEF_TASKS.join('|')}`);
    const segLimit = Math.min(24, Math.max(1, inp.maxSegments ?? inp.max ?? 6));
    const batchIds = inp.assets?.length
      ? inp.assets
      : (!inp.asset && inp.what === 'brief')
        ? (await p.assets()).filter((a) => a.kind === 'video').map((a) => a.id)
        : undefined;
    if (!inp.asset && !inp.assets?.length && inp.what === 'brief' && batchIds && batchIds.length === 0) {
      return { ok: 1, briefs: [] };
    }
    if (batchIds?.length && !inp.asset) {
      const trs = await transcriptsFor(p, batchIds);
      const out: Record<string, unknown>[] = [];
      for (const sid of batchIds) {
        const { analysis, cached } = await footageAnalysis(p, { asset: sid, faces: inp.faces, ocr: inp.ocr, temporalText: inp.temporalText, semantic: inp.semantic, gestures: inp.gestures, force: inp.force, maxSeconds: inp.maxSeconds });
        out.push(inp.what === 'footage'
          ? { asset: sid, ...footageSummary(analysis, cached, ctx.detail) }
          : { asset: sid, ...(cached && { cached: true }), ...editingBrief(analysis, task, trs[sid] ?? [], segLimit) });
      }
      return { ok: 1, ...(inp.what === 'brief' ? { briefs: out } : { analyses: out }) };
    }
    if (!inp.asset) throw new FrameError('E_INPUT', `inspect ${inp.what} needs asset or assets[]`, 'e.g. {what:"brief", asset:"v1", task:"informative"}');
    const { analysis, cached } = await footageAnalysis(p, { asset: inp.asset, faces: inp.faces, ocr: inp.ocr, temporalText: inp.temporalText, semantic: inp.semantic, gestures: inp.gestures, force: inp.force, maxSeconds: inp.maxSeconds });
    if (inp.what === 'footage') return footageSummary(analysis, cached, ctx.detail);
    const words = (await transcriptsFor(p, [inp.asset]))[inp.asset] ?? [];
    return { ok: 1, ...(cached && { cached: true }), ...editingBrief(analysis, task, words, segLimit) };
  }
  if (inp.what === 'library' && ['add', 'licence', 'verify'].includes(String((inp as { action?: string }).action))) throw new FrameError('E_INPUT', 'inspect is read-only: add assets with video_import {library:{…}}; licence/verify via the CLI (frame library licence|verify)');
  if (inp.what === 'library') { const x = inp as { action?: LibraryInput['action']; kind?: string; minScore?: number; product?: string; like?: string; at?: number }; return library(ctx, { action: x.action ?? 'list', query: inp.find, kind: x.kind, max: inp.max, asset: inp.asset, minScore: x.minScore, product: x.product, like: x.like, at: x.at }); }
  if (inp.what === 'graphics') {
    const p = await openProject(ctx.project, false);
    const tl = await p.timeline(inp.rev);
    const specs = (tl.scenes ?? []).filter(({ id }) => inp.scene === undefined || id === inp.scene);
    if (inp.scene !== undefined && !specs.length) throw new FrameError('E_NOT_FOUND', `scene ${inp.scene} not found`);
    const r = critiqueSequence(specs.map((s) => s.spec), { W: tl.settings.w, H: tl.settings.h });
    return { ok: 1, scenes: specs.map((s, i) => ({ id: s.id, ...r.perScene[i]! })), score: r.score, findings: r.findings, hint: r.findings.length ? 'each finding names the layers and a fix; apply with the scene op, then inspect {what:"graphics"} again' : 'no findings' };
  }
  if (inp.what === 'scenes') {
    const p = await openProject(ctx.project, false);
    const tl = await p.timeline(inp.rev);
    const words = timelineWords(tl, await transcriptsFor(p, tl.clips.map((c) => c.src)));
    if (inp.spec !== undefined && inp.scene !== undefined) throw new FrameError('E_INPUT', 'choose scene or spec for diagnostics');
    if (inp.spec !== undefined) tl.scenes = [{ id: 'draft', spec: inp.spec as never }];
    if (inp.scene !== undefined) {
      tl.scenes = tl.scenes?.filter(({ id }) => id === inp.scene);
      if (!tl.scenes?.length) throw new FrameError('E_NOT_FOUND', `scene ${inp.scene} not found`);
    }
    return diagnoseScenes(tl, words, new Map((await p.assets()).map((a) => [a.id, a])));
  }
  const what = inp.what ?? 'project';
  const manifestFile = path.join(ctx.project, 'tmep.json');
  if (what === 'project' && !(await exists(manifestFile))) {
    return shape(
      ctx.detail,
      { name: path.basename(ctx.project), rev: 0, dur: 0, assets: [] },
      {},
      { root: ctx.project, revs: 0 },
    );
  }
  const p = await openProject(ctx.project, false, ctx.projectRoots);
  switch (what) {
    case 'project': {
      const m = await p.manifest();
      const assets = await p.assets();
      const tl = m.head ? await p.timeline() : undefined;
      return shape(
        ctx.detail,
        { name: m.name, rev: m.head, dur: tl ? r2(duration(tl)) : 0, assets: assets.map((a) => `${a.id}:${a.kind}:${r2(a.dur, 1)}s${a.tr ? ':tr' : ''}`) },
        tl ? { clips: tl.clips.length, gfx: tl.gfx.length, sfx: tl.sfx.length, broll: tl.broll.length, cap: tl.captions.style, fmt: `${tl.settings.ratio}@${tl.settings.fps}`, music: tl.music?.src } : {},
        { root: p.root, revs: m.revs },
      );
    }
    case 'assets': {
      const assets = await p.assets();
      return { assets: assets.map((a) => shape(ctx.detail, { id: a.id, kind: a.kind, dur: a.dur }, { name: a.name, ...(a.w ? { res: `${a.w}x${a.h}`, fps: a.fps } : {}), audio: a.audio, tr: !!a.tr, lang: a.lang }, { path: a.path, hash: a.hash, size: a.size })) };
    }
    case 'timeline': {
      const tl = await p.timeline(inp.rev);
      const placed = layout(tl);
      const a = inp.from ?? 0;
      const b = inp.to ?? Infinity;
      const clips = placed
        .filter((x) => x.start < b && x.start + x.dur > a)
        .map((x) => {
          const c = x.clip;
          let s = `${c.id} ${r2(x.start)}+${r2(x.dur)} ${c.src}[${r2(c.in)}-${r2(c.out)}]`;
          if (c.speed !== 1) s += ` x${c.speed}`;
          if (c.base !== 1) s += ` b${c.base}`;
          if (c.zoom.length) s += ` z${c.zoom.length}`;
          if (c.fx?.length) s += ` fx[${fxSummary(c.fx)}]`;
          if (c.trans) s += ` <${c.trans.type}`;
          if (ctx.detail !== 'minimal' && c.fit !== 'cover') s += ` ${c.fit}`;
          return s;
        });
      const items = [...tl.gfx.map((g) => ({ id: g.id, k: g.preset, t: resolveRef(placed, g.ref), d: g.d, extra: ctx.detail === 'minimal' ? '' : ` ${JSON.stringify(g.props).slice(0, 80)}` })), ...tl.sfx.map((s) => ({ id: s.id, k: `sfx:${s.kind}`, t: resolveRef(placed, s.ref), d: 0, extra: '' })), ...tl.broll.map((x) => ({ id: x.id, k: `broll:${x.src}`, t: resolveRef(placed, x.ref), d: x.d, extra: '' }))]
        .filter((x) => x.t !== undefined && x.t < b && x.t + x.d >= a)
        .sort((x, y) => x.t! - y.t!)
        .map((x) => `${x.id} ${x.k}@${r2(x.t!)}${x.d ? `+${r2(x.d)}` : ''}${x.extra}`);
      return shape(ctx.detail, { rev: inp.rev ?? (await p.manifest()).head, dur: r2(duration(tl)), clips, items,
        ...(tl.scenes?.length && { scenes: tl.scenes.map(({ id }) => id) }) },
        { cap: `${tl.captions.style}/${tl.captions.pos}`, fmt: `${tl.settings.ratio}@${tl.settings.fps}`, music: tl.music ? `${tl.music.src} ${tl.music.vol}dB${tl.music.duck ? ' duck' : ''}` : undefined, lufs: tl.loudness },
        { settings: tl.settings, captions: tl.captions, ...(tl.scenes?.length && { sceneSpecs: tl.scenes }) });
    }
    case 'transcript': {
      if (inp.assets?.length && !inp.asset) {
        const trs = await transcriptsFor(p, inp.assets);
        const maxPerAsset = inp.max ?? 400;
        const transcripts = Object.fromEntries(inp.assets.map((sid) => {
          const ws = trs[sid] ?? [];
          const lines: string[] = [];
          let used = 0;
          for (const s of sentences(ws)) {
            const line = `${r2(s.s)} ${s.text}`;
            used += line.length + 1;
            if (used > maxPerAsset) break;
            lines.push(line);
          }
          return [sid, lines];
        }));
        return { of: inp.assets, transcripts };
      }
      let words: { w: string; s: number; e: number; k?: number }[];
      let label: string;
      if (inp.asset) {
        const a = await p.asset(inp.asset);
        const tr = await loadTranscript(p, a);
        if (!tr) throw new FrameError('E_NO_TRANSCRIPT', `${a.id} has no transcript`, 'run video_transcribe');
        words = tr.words;
        label = `${a.id} source time`;
      } else {
        const tl = await p.timeline();
        words = timelineWords(tl, await transcriptsFor(p, tl.clips.map((c) => c.src)));
        label = 'timeline time';
      }
      if (inp.find) {
        const hits = searchSentences(words, inp.find, 5);
        return { of: label, hits: hits.map((h) => `${r2(h.s)}-${r2(h.e)} ${h.text}`) };
      }
      const a = inp.from ?? 0;
      const b = inp.to ?? Infinity;
      const sel = words.filter((w) => w.s >= a && w.s < b);
      const max = inp.max ?? 1500;
      if (inp.words) {
        const lines: string[] = [];
        let used = 0;
        for (const w of sel) {
          const s = `${w.k !== undefined ? `w${w.k}` : ''}@${r2(w.s)} ${w.w}`;
          used += s.length + 1;
          if (used > max) break;
          lines.push(s);
        }
        return { of: label, words: lines, more: lines.length < sel.length ? sel.length - lines.length : undefined };
      }
      const lines: string[] = [];
      let used = 0;
      for (const s of sentences(sel)) {
        const line = `${r2(s.s)} ${s.text}`;
        used += line.length + 1;
        if (used > max) break;
        lines.push(line);
      }
      const total = sentences(sel).length;
      return { of: label, text: lines, ...(lines.length < total ? { more: total - lines.length, hint: 'narrow with from/to or find' } : {}) };
    }
    case 'silence': {
      if (!inp.asset) throw new FrameError('E_INPUT', 'silence needs asset');
      const a = await p.asset(inp.asset);
      const key = p.cachePath('an', `${a.hash}-sil.json`);
      let r = await readJsonOr<{ silences: { s: number; e: number }[] } | undefined>(key, undefined);
      if (!r) {
        r = await detectSilence(a.path);
        await writeJson(key, r, false);
      }
      const total = r.silences.reduce((x, s) => x + s.e - s.s, 0);
      return shape(ctx.detail, { n: r.silences.length, total: r2(total) }, { longest: r.silences.sort((x, y) => y.e - y.s - (x.e - x.s)).slice(0, 5).map((s) => `${r2(s.s)}-${r2(s.e)}`) });
    }
    case 'speech': {
      // Where the voice actually is (measured), and whether the transcript's word times agree. Run before placing captions or graphics.
      if (!inp.asset) throw new FrameError('E_INPUT', 'speech needs asset');
      const a = await p.asset(inp.asset);
      if (a.kind === 'image' || !a.audio) throw new FrameError('E_MEDIA', `${a.id} has no audio stream`);
      const map = await speechMap((await ffmpegInfo()).ffmpeg, a.path);
      const words = (await transcriptsFor(p, [a.id]))[a.id] ?? [];
      const audit = alignAudit(words, map);
      // Timing agreement is not content agreement: also report speech the transcript has no words for, and when to re-read it.
      const tr = await loadTranscript(p, a);
      const content = words.length ? contentCheck(words, map, tr?.lang ?? a.lang ?? 'und') : undefined;
      return { ok: 1, asset: a.id, dur: map.dur, speech: map.spans.map((g) => `${g.s}-${g.e}`), leadTrim: map.leadTrim, tailTrim: map.tailTrim, floorDb: map.floorDb, align: audit, ...(content && { content }) };
    }
    case 'audio': {
      const ffBin = (await ffmpegInfo()).ffmpeg;
      const summarizeEv = (ev: AudioEvidence) => (ctx.detail === 'debug' ? ev : { ...ev, noiseFloor: { ...ev.noiseFloor, psd: undefined } });
      if (inp.file) {
        const renderedPath = await resolveSafePath(inp.file, p.root, ctx.outRoots ?? [p.root], 'audio file');
        const tl = (await p.hasTimeline()) ? await p.timeline(inp.rev) : undefined;
        const words = tl ? timelineWords(tl, await transcriptsFor(p, tl.clips.map((c) => c.src))) : undefined;
        const ev = await analyzeAudioEvidence(ffBin, renderedPath, { words, maxSeconds: inp.maxSeconds });
        return { ok: 1, audio: summarizeEv(ev) };
      }
      if (inp.asset) {
        const a = await p.asset(inp.asset);
        if (a.kind === 'image' || !a.audio) throw new FrameError('E_MEDIA', `${a.id} has no audio stream`);
        const words = (await transcriptsFor(p, [a.id]))[a.id] ?? [];
        const key = p.cachePath('audio-intel', `${hashOf({ v: 'ai1', h: a.hash, w: hashOf(words), max: inp.maxSeconds ?? 1800 })}.json`);
        let ev = inp.force ? undefined : await readJsonOr<AudioEvidence | undefined>(key, undefined);
        const cached = !!ev;
        if (!ev) {
          ev = await analyzeAudioEvidence(ffBin, a.path, { sourceId: a.id, words, maxSeconds: inp.maxSeconds, includePsd: ctx.detail === 'debug' });
          await writeJson(key, ev, false);
        }
        return { ok: 1, ...(cached && { cached: true }), audio: summarizeEv(ev) };
      }
      const assets = (await p.assets()).filter((a) => a.audio && a.kind !== 'image');
      if (!assets.length) throw new FrameError('E_INPUT', 'audio inspect needs asset, file, or imported audio/video sources');
      const trs = await transcriptsFor(p, assets.map((a) => a.id));
      const sources: Record<string, AudioEvidence> = {};
      for (const a of assets) {
        const words = trs[a.id] ?? [];
        const key = p.cachePath('audio-intel', `${hashOf({ v: 'ai1', h: a.hash, w: hashOf(words), max: inp.maxSeconds ?? 1800 })}.json`);
        let ev = inp.force ? undefined : await readJsonOr<AudioEvidence | undefined>(key, undefined);
        if (!ev) {
          ev = await analyzeAudioEvidence(ffBin, a.path, { sourceId: a.id, words, maxSeconds: inp.maxSeconds });
          await writeJson(key, ev, false);
        }
        sources[a.id] = summarizeEv(ev) as AudioEvidence;
      }
      return { ok: 1, sources, ...(assets.length >= 2 && { comparison: compareAudioSources(sources) }) };
    }
    case 'diarization': {
      const a = inp.asset ? await p.asset(inp.asset) : (await p.assets()).find((x) => x.audio && x.kind !== 'image');
      if (!a) throw new FrameError('E_INPUT', 'diarization needs asset or an imported audio/video source');
      if (a.kind === 'image' || !a.audio) throw new FrameError('E_MEDIA', `${a.id} has no audio stream`);
      const ffBin = (await ffmpegInfo()).ffmpeg;
      const key = p.cachePath('diarize', `${hashOf({ v: 'd1', h: a.hash })}.json`);
      let d = inp.force ? undefined : await readJsonOr<DiarizationResult | undefined>(key, undefined);
      const cached = !!(d && d.ok);
      if (!d || !d.ok) {
        d = await diarizeAudio(ffBin, a.path, { duration: a.dur });
        if (d.ok) await writeJson(key, d, false);
      }
      const analyses = await cachedFootage(p, [a.id]);
      const rec = d.ok && !d.abstained ? reconcileAudioVisualSpeakers(d, analyses.get(a.id)?.inferred.speakers) : undefined;
      return { ok: 1, asset: a.id, ...(cached && { cached: true }), diarization: d, ...(rec && { reconciliation: rec }) };
    }
    case 'matchcut': {
      const tl = await p.timeline(inp.rev);
      const assets = new Map((await p.assets()).map((a) => [a.id, a]));
      const ffBin = (await ffmpegInfo()).ffmpeg;
      const filterPair = inp.find ? inp.find.split(/\s*(?:->|,|:)\s*/) : undefined;
      const pairs: { from: typeof tl.clips[number]; to: typeof tl.clips[number] }[] = [];
      for (let i = 1; i < tl.clips.length; i++) {
        const prev = tl.clips[i - 1]!, cur = tl.clips[i]!;
        if (filterPair?.length === 2 && !(prev.id === filterPair[0] && cur.id === filterPair[1])) continue;
        pairs.push({ from: prev, to: cur });
      }
      const evaluations: ({ fromClip: string; toClip: string } & MatchCutAnalysis)[] = [];
      for (const pair of pairs.slice(0, 12)) {
        const aA = assets.get(pair.from.src), aB = assets.get(pair.to.src);
        if (!aA || !aB || aA.kind !== 'video' || aB.kind !== 'video') continue;
        const mc = await analyzeMatchCut(ffBin, aA.path, pair.from.out, aB.path, pair.to.in, {
          ...(aA.w && aA.h && { srcSizeA: { w: aA.w, h: aA.h } }),
          ...(aB.w && aB.h && { srcSizeB: { w: aB.w, h: aB.h } }),
          outSize: { w: tl.settings.w, h: tl.settings.h },
        });
        evaluations.push({ fromClip: pair.from.id, toClip: pair.to.id, ...mc });
      }
      return { ok: 1, evaluations };
    }
    case 'diff': {
      const m = await p.manifest();
      const to = inp.to ?? m.head;
      const from = inp.from ?? (await p.revision(to)).parent;
      if (!from) return { from: 0, to, created: true };
      return { from, to, ...diffTimelines(await p.timeline(from), await p.timeline(to)) };
    }
    case 'log':
      return { log: (await p.log(inp.max ?? 10)).map((l) => `r${l.rev}<r${l.parent} ${l.ops}op${l.note ? ` ${l.note}` : ''}`) };
    case 'jobs': {
      const dir = path.join(p.dir, 'jobs');
      const files = (await fsp.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json')).slice(-10);
      const jobs = [];
      for (const f of files) jobs.push(jobView(await readJob(p, f.slice(0, -5)), 'minimal'));
      return { jobs };
    }
    case 'style': {
      if (!inp.style) throw new FrameError('E_INPUT', 'inspect style needs style (a style pack id)', 'e.g. {what:"style", style:"story-explainer"}');
      const pack = loadStylePack(inp.style);
      const tl = await p.timeline(inp.rev);
      let lufs: number | undefined;
      if (inp.file) {
        const renderedPath = await resolveSafePath(inp.file, p.root, ctx.outRoots ?? [p.root], 'style file');
        lufs = (await runInspector(tl, [], { renderedPath, targetLufs: pack.sound.lufs })).metrics.integratedLufs;
      }
      const srcs = tl.clips.map((c) => c.src);
      const r = styleCheck(tl, pack, { lufs, transcripts: await transcriptsFor(p, srcs), envelopes: await envelopesFor(p, srcs) });
      return { ok: r.ok ? 1 : 0, style: pack.id, findings: r.findings };
    }
    case 'next':
      return nextInspect(p);
    case 'watch':
      return watchCopy(p, { asset: inp.asset, rev: inp.rev });
    case 'motion': {
      // Movement on the timeline: what agents reported with FRAME's verdict on each, and what FRAME found itself.
      const tl = await p.timeline(inp.rev);
      const placed = layout(tl);
      const m = storedMotion(tl) ?? { events: [], tracks: [] };
      const onTl = (src: string, t: number) => { const x = srcToTl(placed, src, t); return x === undefined ? undefined : Math.round(x * 1000) / 1000; };
      const verdicts: Record<string, number> = {};
      for (const e of m.events) verdicts[e.check?.verdict ?? 'unchecked'] = (verdicts[e.check?.verdict ?? 'unchecked'] ?? 0) + 1;
      const used = [...new Set(tl.clips.map((c) => c.src))];
      const own: string[] = [];
      for (const [src, an] of await cachedFootage(p, used)) {
        for (const g of an.inferred.gestureCues ?? []) {
          const t = onTl(src, g.apexT);
          if (t !== undefined) own.push(`${src} ${g.apexT}s ${g.kind} (cut ${t}s), hand landmarks, confidence ${g.confidence}`);
        }
      }
      return {
        rev: inp.rev ?? (await p.manifest()).head,
        events: m.events.map((e) => eventLine(e, onTl(e.src, e.check && e.check.verdict !== 'contradicted' ? e.check.t : e.t))),
        tracks: m.tracks.map((t) => `${t.src} ${t.what}: ${t.keys.length} keys ${t.keys[0]!.t}-${t.keys.at(-1)!.t}s${t.by ? ` by ${t.by}` : ''} — ${t.check ? `${t.check.verdict}: ${t.check.why}` : 'unchecked'}`),
        verdicts,
        frame: own.length ? own : 'FRAME found no gestures of its own (video_inspect {what:"footage", asset, semantic:true, gestures:true} looks for them)',
        use: m.events.length || m.tracks.length
          ? 'anchors "motion:<kind|N>" anywhere times go; cut … onAction=true; reframe <clip> follow=motion:<what>; direct puts effects on confirmed movements; contradicted ones are never used'
          : 'no movements recorded: video_inspect {what:"watch"}, watch it, then video_edit {ops:["motion 12.4=point@0.62,0.40 20.2=impact"]}',
      };
    }
    case 'sentences': {
      // The paper edit's table: one numbered line per sentence of the cut, its role (labelled, or read from the language's
      // cues and signals) and the fit to a structure from the library.
      const tl = await p.timeline(inp.rev);
      const placed = layout(tl);
      const srcs = [...new Set(tl.clips.map((x) => x.src))];
      const trs = await transcriptsFor(p, srcs);
      const words = timelineWords(tl, trs, placed);
      if (!words.length) throw new FrameError('E_NO_TRANSCRIPT', 'the cut has no words', 'transcribe the takes first');
      const lang = await spokenLang(p, srcs);
      const stored = storedStory(tl);
      const read = readStory({ words, lang, labels: labelsBySentence(words, trs, stored) });
      const dur = Math.max(0, ...placed.map((x) => x.start + x.dur));
      const units = read.sentences.map((x) => ({ t0: x.t0, t1: x.t1, role: x.role }));
      const want = inp.structure ?? stored?.structure;
      const brief = (f: StructureFit) => ({ id: f.id, score: f.score, missing: f.missing, beats: f.beats.map((b) => `${b.role} ${b.t0.toFixed(1)}-${b.t1.toFixed(1)}`), findings: f.findings.map((x) => `${x.code}: ${x.msg}`) });
      const fit = want ? { structure: brief(fitStructure(units, loadStructure(want), dur)) } : (() => {
        const ch = chooseStructure(units, loadStructures(inp.genre && (STRUCTURE_GENRES as readonly string[]).includes(inp.genre) ? inp.genre : 'talking-head'), dur);
        return { ...(ch.best && { structure: brief(ch.best) }), alternatives: ch.fits.slice(1, 3).map((f) => `${f.id} ${f.score}`), ...(ch.open && { open: 'the best two fit about as well: choose one in the story op' }) };
      })();
      const table = sentenceTable(read.sentences), max = inp.max ?? 4000;
      const lines: string[] = [];
      let used = 0;
      for (const l of table) { used += l.length + 1; if (used > max) break; lines.push(l); }
      return {
        lang: read.lang, ...(read.lexicon ? {} : { lexicon: 'none: roles come from signals and your labels' }),
        sentences: lines, ...(lines.length < table.length && { more: table.length - lines.length }),
        ...fit,
        hint: 'label in any language: edit "story <structure> 1=hook 2-3=problem 7=cut" (role~0.6 is FRAME\'s reading, (role?) a guess too weak to use)',
      };
    }
    case 'qa':
      return qaInspect(ctx, p, inp);
    case 'check':
      return selfCheckInspect(ctx, p, inp);
    case 'review': {
      const tl = await p.timeline(inp.rev);
      const placed = layout(tl);
      const dur = duration(tl);
      const words = timelineWords(tl, await transcriptsFor(p, tl.clips.map((c) => c.src)));
      const sampled = reviewSampleTimes(tl, words, inp.maxFrames ?? inp.max ?? 16);
      // Explicit moments (`at`) override the automatic sample: an agent that wants to see a specific state can ask for it.
      const asked = inp.at?.filter((t) => Number.isFinite(t) && t >= 0 && t < dur).map((t) => Math.round(t * 1000) / 1000).sort((x, y) => x - y).slice(0, 64);
      const timestamps = asked?.length ? asked : sampled.timestamps;
      const coverage = asked?.length ? { ...sampled.coverage, sampled: timestamps.length, note: 'Moments chosen by the caller (`at`).' } : sampled.coverage;
      let videoPath = inp.file ? await resolveSafePath(inp.file, p.root, ctx.outRoots ?? [p.root], 'review file') : undefined;
      if (!videoPath) {
        const tmpOut = path.join(p.root, '.tmep', 'review', `r${inp.rev ?? (await p.manifest()).head}.mp4`);
        await fsp.mkdir(path.dirname(tmpOut), { recursive: true });
        await render(ctx, { out: tmpOut, quality: 'draft', preview: true, wait: 300, ...(inp.rev !== undefined && { rev: inp.rev }) });
        videoPath = tmpOut;
      }
      const dir = path.join(p.root, '.tmep', 'review', `frames-r${inp.rev ?? (await p.manifest()).head}`);
      const pkg = await reviewFrames(videoPath, dir, timestamps, Math.max(540, inp.width ?? 640), { contact: false });
      const cuts = placed.slice(1).map((c) => c.start);
      const describe = (t: number) => {
        const cut = cuts.find((c) => Math.abs(c - t) <= 0.2);
        // What is being said around this frame (whether or not it is captioned), so the reviewer can match picture to words.
        const speech = words.filter((w) => w.e >= t - 0.8 && w.s <= t + 0.8).map((w) => w.w).join(' ');
        const scenes = (tl.scenes ?? []).filter((sc) => typeof sc.spec.at === 'number' && t >= sc.spec.at && t <= sc.spec.at + sc.spec.duration).map((sc) => sc.id);
        return { speech, scenes, label: [cut !== undefined ? (t < cut ? 'before cut' : 'after cut') : '', scenes.join(','), speech && `said: "${speech}"`].filter(Boolean).join(' · ') };
      };
      // One labelled phone-scale sheet replaces 16 separate images as the thing to look at first.
      const phone = await phoneSheet(videoPath, path.join(dir, 'phone-sheet.png'), pkg.frames.map((fr) => ({ t: fr.t, label: describe(fr.t).label })), { perSheet: 12 }).catch(() => undefined);
      return {
        ok: 1,
        schema: 'frame.review/1',
        coverage,
        video: path.relative(p.root, videoPath),
        ...(phone && { sheets: phone.sheets.map((f) => path.relative(p.root, f)), sheet: phone.sheets[0], scale: phone.note }),
        frames: pkg.frames.map((fr) => { const d = describe(fr.t); return { t: fr.t, file: fr.file, speech: d.speech, scenes: d.scenes }; }),
        rubric: CRITIQUE_QUESTIONS,
        next: 'Look at the phone sheet first and answer every rubric question per frame; open single frames only to check detail. Fix the timeline, re-render, then compare the same moments: video_inspect {what:"compare", file:"<old.mp4>", against:"<new.mp4>"}. Agent-run productions take findings via video_plan {mode:"produce", action:"critique", id, findings:[{code, class:"advisory"|"objective", at:[t0,t1], msg, fixOps:[...]}]}',
      };
    }
    case 'compare': {
      if (!inp.file || !inp.against) throw new FrameError('E_INPUT', 'compare needs two rendered videos: file and against', 'video_inspect {what:"compare", file:"renders/v1.mp4", against:"renders/v2.mp4", max:8, at:[1.2, 5.0]}');
      const roots = ctx.outRoots ?? [p.root];
      const fa = await resolveSafePath(inp.file, p.root, roots, 'compare file');
      const fb = await resolveSafePath(inp.against, p.root, roots, 'compare against');
      const [pa, pb] = await Promise.all([probe(fa), probe(fb)]);
      const n = Math.min(16, Math.max(2, Math.round(inp.max ?? 8)));
      const times = inp.at?.length ? { a: inp.at, b: inp.at } : proportionalTimes(pa.dur, pb.dur, n);
      const dir = path.join(p.root, '.tmep', 'review', `compare-${Date.now()}`);
      const r = await compareSheet(fa, fb, path.join(dir, 'compare.png'), times.a, { timesB: times.b });
      const rel = (f: string) => path.relative(p.root, f);
      return {
        ok: 1,
        schema: 'frame.compare/1',
        a: rel(fa), b: rel(fb), durations: [pa.dur, pb.dur],
        sheets: r.sheets.map(rel),
        timing: inp.at?.length ? 'the same times in both' : Math.abs(pa.dur - pb.dur) < 0.05 ? 'the same times in both' : 'the same fractions of each duration (the renders differ in length)',
        scale: r.note,
        rubric: CRITIQUE_QUESTIONS,
        next: 'For each pair, say which frame answers the rubric better and why, in terms of the picture, not the code. A revision is an improvement only if it is better at the moments that matter and worse at none.',
      };
    }
    default:
      throw new FrameError('E_INPUT', `unknown inspect target "${what}"`, 'what: project|assets|next|timeline|transcript|sentences|watch|motion|silence|speech|audio|diarization|matchcut|diff|log|jobs|scenes|qa|check|review|compare|footage|brief|library');
  }
}

// ---------------------------------------------------------------- render
export async function render(ctx: Ctx, inp: Omit<RenderOptions, 'range'> & { range?: (number | string)[]; wait?: number; frames?: number; scene?: string; rev?: number }): Promise<Record<string, unknown>> {
  if (inp.quality && !['draft', 'standard', 'high'].includes(inp.quality)) throw new FrameError('E_INPUT', 'quality must be draft|standard|high');
  if (inp.range && inp.range.length !== 2) throw new FrameError('E_INPUT', 'range needs [start, end]');
  const p = await openProject(ctx.project, inp.scene === undefined);
  const rev = inp.rev ?? (await p.manifest()).head;
  const tl = await p.timeline(rev);
  const transcripts = await transcriptsFor(p, tl.clips.map((c) => c.src));
  let range: [number, number] | undefined;
  if (inp.scene !== undefined) {
    const scene = tl.scenes?.find(({ id }) => id === inp.scene);
    if (!scene) throw new FrameError('E_NOT_FOUND', `scene ${inp.scene} not found`);
    if (inp.alpha) throw new FrameError('E_INPUT', 'scene previews use normal compositing');
    const [start, end] = sceneRange(tl, timelineWords(tl, transcripts), scene.spec);
    const local = inp.range ?? [0, end - start];
    if (local.some((v) => typeof v !== 'number' || !Number.isFinite(v)) ||
        Number(local[0]) < 0 || Number(local[1]) <= Number(local[0]) || Number(local[1]) > end - start + 1e-9) {
      throw new FrameError('E_RANGE', 'scene preview range must be increasing scene-local seconds within the scene');
    }
    range = [start + Number(local[0]), Math.min(end, start + Number(local[1]))];
  } else if (inp.range) {
    const words = timelineWords(tl, transcripts);
    const a = resolveAnchor(tl, words, inp.range[0]).t;
    const b = resolveAnchor(tl, words, inp.range[1]);
    range = [a, b.endT !== undefined && typeof inp.range[1] === 'string' && !String(inp.range[1]).startsWith('w:') ? b.endT : b.t];
  }
  const preview = inp.scene !== undefined ? true : inp.preview;
  let safeOut: string | undefined;
  if (inp.out) {
    if (!/\.(mp4|mov|webm)$/i.test(inp.out)) {
      throw new FrameError('E_INPUT', 'render out must end in .mp4, .mov, or .webm');
    }
    safeOut = await resolveSafePath(inp.out, ctx.project, ctx.outRoots, 'render output');
  }
  const cachedAnalyses = tl.captions.style !== 'none' ? await cachedFootage(p, tl.clips.map((c) => c.src)) : new Map();
  const mainClip = tl.clips[0];
  const mainAnalysis = mainClip ? cachedAnalyses.get(mainClip.src) : undefined;
  const pres = mainAnalysis?.inferred.presenter;
  const rawPres = pres && pres.confidence >= 0.4 ? (pres.headBox ?? pres) : (mainAnalysis ? gridPresenter(mainAnalysis) : undefined);
  const measuredPresenter = rawPres && mainClip && (mainClip.base ?? 1) > 1.001
    ? (() => {
        const z = mainClip.base!;
        const fx = mainClip.focus?.x ?? 0.5, fy = mainClip.focus?.y ?? 0.45;
        return {
          x: Math.max(0.05, Math.min(0.95, fx + (rawPres.x - fx) * z)),
          y: Math.max(0.05, Math.min(0.95, fy + (rawPres.y - fy) * z)),
          w: Math.min(1, rawPres.w * z),
          h: Math.min(1, rawPres.h * z),
        };
      })()
    : rawPres;
  const reservePresenter = inp.reservePresenter ?? measuredPresenter;
  const opts: RenderOptions = { preview, range, quality: inp.quality, out: safeOut, alpha: inp.alpha, parallel: inp.parallel, encoder: inp.encoder, ...(reservePresenter && { reservePresenter }), ...(inp.memoryBudgetMB && { memoryBudgetMB: inp.memoryBudgetMB }) };
  if (!opts.out && !opts.alpha) opts.out = p.rendersPath(`r${rev}${preview ? '-preview' : ''}${range ? `-${range.map((x) => r2(x, inp.scene !== undefined ? 3 : 1)).join('-')}` : ''}.mp4`);
  const job = await startJob(p, 'render', rev, { ...opts }, async (signal, progress) => {
    const res = await renderTimeline(p, tl, transcripts, opts, { signal, onProgress: progress });
    const out: Record<string, unknown> = { ...res, out: path.relative(ctx.project, res.out) || res.out };
    if (inp.frames && !opts.alpha) {
      const sheet = res.out.replace(/\.[^.]+$/, '-sheet.jpg');
      await contactSheet(res.out, sheet, Math.min(8, Math.max(1, inp.frames)));
      out.sheet = path.relative(ctx.project, sheet);
    }
    return out;
  });
  const j = await waitJob(p, job.id, inp.wait ?? 50);
  const view = jobView(j, ctx.detail);
  if (j.result?.sheet) view.sheet = j.result.sheet;
  // Fallbacks the caller must know about (e.g. behind-subject layers drawn in front: no matte model) are never hidden.
  if (j.result?.notes) view.notes = j.result.notes;
  if (j.result?.mattes) view.mattes = j.result.mattes;
  return view;
}

export async function status(ctx: Ctx, inp: { job: string; cancel?: boolean; wait?: number }): Promise<Record<string, unknown>> {
  assertSafeId(inp.job, 'job id');
  const p = await openProject(ctx.project, false, ctx.projectRoots);
  const j = inp.cancel ? await cancelJob(p, inp.job) : await waitJob(p, inp.job, inp.wait ?? 0);
  return jobView(j, ctx.detail);
}

export interface PreferencesInput {
  op?: 'get' | 'approve' | 'confirm' | 'reject' | 'update' | 'revert' | 'reset' | 'quarantine' | 'restore-quarantine';
  action?: 'get' | 'approve' | 'confirm' | 'reject' | 'update' | 'revert' | 'reset' | 'quarantine' | 'restore-quarantine';
  profile?: string;
  name?: string;
  productionId?: string;
  id?: string;
  entries?: PreferenceObservation[];
  patch?: ActivePreferences;
  domain?: string;
  key?: string;
  value?: unknown;
  reason?: string;
  promote?: boolean;
  humanConfirmed?: boolean;
  allReady?: boolean;
  batchId?: string;
  rev?: number;
  steps?: number;
  note?: string;
}

/** Shared handler for inspectable, human-governed 9-domain creative preferences. */
export async function preferences(ctx: Ctx, inp: PreferencesInput = {}): Promise<Record<string, unknown>> {
  const p = await openProject(ctx.project, false, ctx.projectRoots);
  const op = inp.op ?? inp.action ?? 'get';
  const profile = inp.profile ?? inp.name ?? 'default';
  const actor: PreferenceActor = ctx.actor ?? 'agent';
  if (op === 'get') {
    const store = await loadPreferenceStore(p.root, profile);
    const recommendations = store.candidates.filter((c) => c.status === 'pending');
    return {
      ok: 1,
      action: 'preferences',
      op: 'get',
      profile: store.name,
      rev: store.rev,
      minConfirmations: store.minConfirmations,
      domains: PREFERENCE_DOMAINS,
      active: store.active,
      pending: recommendations,
      recommendations,
      readyForHumanReview: recommendations.filter((c) => c.approvals.length >= store.minConfirmations),
      rejected: store.rejected,
      humanDecisions: (store.humanDecisions ?? []).slice(-10),
      ...(store.quarantined?.length && { quarantined: store.quarantined.map((b) => ({ id: b.id, productionId: b.productionId, count: b.entries.length, reason: b.reason, at: b.at })) }),
      history: store.history.slice(-10),
    };
  }
  if (op === 'quarantine') {
    const prodId = inp.productionId ?? inp.id;
    if (!prodId) throw new FrameError('E_INPUT', 'preferences quarantine needs productionId / id');
    const r = await quarantinePreferences(p.root, { name: profile, productionId: prodId, reason: inp.reason });
    return { ok: 1, action: 'preferences', op: 'quarantine', profile: r.store.name, rev: r.store.rev, quarantinedCount: r.quarantinedCount, batchId: r.batchId, active: r.store.active };
  }
  if (op === 'restore-quarantine') {
    const r = await restoreQuarantinedPreferences(p.root, { name: profile, batchId: inp.batchId, humanConfirmed: inp.humanConfirmed, actor, method: actor === 'human' ? 'cli' : 'api-human' });
    return { ok: 1, action: 'preferences', op: 'restore-quarantine', profile: r.store.name, rev: r.store.rev, restoredCount: r.restoredCount, active: r.store.active };
  }
  if (op === 'confirm') {
    const entries = inp.entries?.length
      ? inp.entries.map((e) => ({ domain: e.domain, key: e.key }))
      : inp.domain && inp.key
        ? [{ domain: inp.domain as PreferenceDomain, key: inp.key }]
        : undefined;
    const r = await confirmHumanPreferences(p.root, {
      name: profile,
      entries,
      productionId: inp.productionId ?? inp.id,
      allReady: inp.allReady,
      actor,
      humanConfirmed: inp.humanConfirmed,
      method: actor === 'human' ? 'cli' : 'api-human',
      note: inp.note ?? inp.reason,
    });
    return {
      ok: 1,
      action: 'preferences',
      op: 'confirm',
      profile: r.store.name,
      rev: r.store.rev,
      confirmed: r.promoted.map((c) => `${c.domain}.${c.key}`),
      active: r.store.active,
      humanDecisions: (r.store.humanDecisions ?? []).slice(-10),
    };
  }
  if (op === 'approve' || op === 'reject') {
    const entries: PreferenceObservation[] = inp.entries?.length
      ? inp.entries
      : inp.domain && inp.key !== undefined && inp.value !== undefined
        ? [{ domain: inp.domain as PreferenceDomain, key: inp.key, value: inp.value, ...(inp.reason && { reason: inp.reason }) }]
        : [];
    if (!entries.length) {
      throw new FrameError('E_INPUT', `preferences ${op} needs entries:[{domain,key,value}] or domain+key+value (or production id for signal extraction)`);
    }
    const res = await recordPreferenceDecisions(p.root, {
      name: profile,
      productionId: inp.productionId ?? inp.id ?? `manual-${Date.now().toString(36)}`,
      decision: op,
      entries,
      promote: inp.promote,
      humanConfirmed: inp.humanConfirmed,
      actor,
      method: actor === 'human' ? 'cli' : 'api-human',
    });
    return {
      ok: 1,
      action: 'preferences',
      op,
      profile: res.store.name,
      rev: res.store.rev,
      promoted: res.promoted,
      pending: res.pending,
      awaitingHumanConfirmation: res.awaitingHumanConfirmation,
      rejected: res.rejected,
      active: res.store.active,
    };
  }
  if (op === 'update') {
    const patch: ActivePreferences = inp.patch ?? (inp.domain && inp.key ? { [inp.domain as PreferenceDomain]: { [inp.key]: inp.value } } : {});
    if (!Object.keys(patch).length) throw new FrameError('E_INPUT', 'preferences update needs patch:{domain:{key:value}} or domain+key+value');
    const store = await updatePreferences(p.root, { name: profile, patch, note: inp.note ?? inp.reason, actor, humanConfirmed: inp.humanConfirmed, method: actor === 'human' ? 'cli' : 'api-human' });
    return { ok: 1, action: 'preferences', op: 'update', profile: store.name, rev: store.rev, active: store.active, rejected: store.rejected };
  }
  if (op === 'revert') {
    const store = await revertPreferences(p.root, { name: profile, rev: inp.rev, steps: inp.steps, actor, humanConfirmed: inp.humanConfirmed });
    return { ok: 1, action: 'preferences', op: 'revert', profile: store.name, rev: store.rev, active: store.active, rejected: store.rejected };
  }
  if (op === 'reset') {
    const store = await resetPreferences(p.root, { name: profile, actor, humanConfirmed: inp.humanConfirmed });
    return { ok: 1, action: 'preferences', op: 'reset', profile: store.name, rev: store.rev, active: store.active, rejected: store.rejected };
  }
  throw new FrameError('E_INPUT', `unknown preferences op "${op}"`, 'op: get | approve | confirm | reject | update | revert | reset | quarantine | restore-quarantine');
}

export { recommendSkills, loadSkillManifest };
// ---------------------------------------------------------------- help (on-demand docs keep tool schemas tiny)
const HELP_TOPIC_ALIASES: Record<string, string> = {
  fonts: 'design',
  font: 'design',
  typography: 'design',
  palette: 'design',
  subtitles: 'captions',
  skill: 'skills',
  scenes: 'scene',
  effects: 'motion',
  transitions: 'motion',
};
export function help(
  rawTopic = 'workflow',
  includeSchema = false,
  opts: { need?: string; genre?: string; stage?: string; beat?: string; max?: number; read?: boolean } = {},
): Record<string, unknown> {
  const topic = HELP_TOPIC_ALIASES[rawTopic.toLowerCase()] ?? rawTopic;
  switch (topic) {
    case 'skills': {
      if (opts.need || opts.genre || opts.stage || opts.beat) {
        return recommendSkills({ need: opts.need, genre: opts.genre, stage: opts.stage, beat: opts.beat, max: opts.max, read: opts.read });
      }
      const entries = loadSkillManifest();
      return {
        total: entries.length,
        pipeline: entries.filter((x) => x.category === 'pipeline').map((x) => `${x.slug}: ${x.summary}`),
        craft: entries.filter((x) => x.category === 'craft').map((x) => x.slug),
        playbooks: entries.filter((x) => x.category === 'playbook').map((x) => x.slug),
        usage: 'Pass need:"<creative challenge>" (plus optional genre/stage/beat/max) to retrieve top 2-4 matching frame://skills/<slug> URIs instead of loading all skills.',
      };
    }
    case 'storyboard':
      return includeSchema
        ? { schema: storyboardSchema.json, doc: 'docs/STORYBOARD.md' }
        : {
            templates: 'process|explanation|comparison|custom',
            fields: 'script,narration?,scenes[{id?,template,title,subtitle?,steps?,claim?,counter?,spec?,frames?}]',
            example: { scenes: [{ template: 'explanation', title: 'Topic', subtitle: 'Key point', frames: 90 }] },
            note: 'pass schema:true for full JSON Schema',
            doc: 'docs/STORYBOARD.md',
          };
    case 'scene':
      return includeSchema
        ? { op: { op: 'scene', spec: visualSceneSchema.json }, doc: 'docs/VISUAL_SCENE.md' }
        : {
            op: 'scene',
            fields: 'id?,at,offset?,duration,ratio?,z?,safe?,mblur?,camera:[{t,x?,y?,s?,r?,e?}],groups:[{id,parent?,x?,y?,s?,r?,opacity?,stagger?,keys?}],styles:[{id,color,font,size,tracking?,upper?,italic?,strokeColor?,strokeWidth?}],layers:[{kind:text|rect|rrect|ellipse|polygon|image|video|chart|icon|path,id?,x,y,w,h,keys?,crop?,clip?,blend?,shadow?,reveal?,depth?,motionPath?,anim?,spans?,overlap?,bleed?}]',
            tokens: ['$panel', '$panelEnd', '$accent', '$accent2', '$text', '$muted', '$head', '$body'],
            example: { op: 'scene', spec: { v: 1, at: '@key phrase', duration: 2.8, ratio: '9:16', styles: [{ id: 'hd', color: '$text', font: '$head', size: 68 }], layers: [{ id: 'bg', kind: 'rrect', x: 0.5, y: 0.28, w: 0.86, h: 0.14, fill: '$panel', overlap: true }, { id: 'tx', kind: 'text', text: 'Ship *Clean* Edits', style: 'hd', accentColor: '$accent', x: 0.5, y: 0.28, w: 0.8, h: 0.11, overlap: true, anim: { by: 'spoken', d: 0.3, from: { o: 0, y: 0.3 } } }] } },
            note: 'pass schema:true for full JSON Schema; use kind:"compose" in direction for automatic layout without coordinates; behind:true draws the scene behind the on-screen person (matte model)',
            choreography: 'choreography:[{lead, follow:[ids], action enter|exit|emphasis, from below|above|left|right|scale|fade, at, land (contact on "@word"), d, energy gentle|standard|snappy, ease (bezier/spring), distance, anticipate (s, e.g. 0.08), overshoot (0..0.3, e.g. 0.08), overlap, drag, camera none|nudge|push}] — coordinated keys for un-keyed layers/groups: lead then followers, follow-through, overshoot and settle; exits reverse the order',
            doc: 'docs/VISUAL_SCENE.md',
          };
    case 'workflow':
      return {
        start: 'Read frame://skills/directing-an-edit (or skills/directing-an-edit/SKILL.md) first. You are the editor: FRAME measures and renders; you decide and you look.',
        directed: ['video_import {paths}', 'video_transcribe {asset} and read the words', 'video_inspect {what:"brief", asset, task}', 'video_inspect {what:"sentences"}: the paper edit. Label it in any language: video_edit {ops:["story <structure> 1=hook 2-3=problem 7=cut"]}', 'decide: point, what not to add, one design system', 'video_plan {script|storyboard|intent} or video_edit {ops}', 'video_render {preview:true}', 'video_inspect {what:"review"}: look at the sheet, answer its questions', 'video_edit fixes -> re-render -> video_inspect {what:"compare"}', 'video_render {}'],
        autoDraft: 'the produce pipeline below makes an automatic draft from genre defaults; treat it as a first pass to direct and revise, not a finished edit',
        steps: ['video_import {paths}', 'video_transcribe {asset, glossary?}', 'video_plan {mode:"produce", asset|assets, genre, goal, until:"strategy"}', 'video_help {topic:"skills", need:"..."}', 'video_plan {mode:"produce", action:"revise", id, understanding?, direction?}', 'video_inspect {what:"review"}', 'video_plan {mode:"produce", action:"critique", id, findings}', 'video_plan {mode:"produce", action:"resume", id, until:"final"}', 'video_plan {mode:"produce", action:"approve", id, name}'],
        directEdit: ['video_plan {template|script|storyboard|intent}', 'video_render {preview:true}', 'video_edit {ops}', 'video_render {}'],
        sections: 'inspect selectively via action:"status" section: script | semantics | visual-plan | camera | audio | requirements | temporal | quality | critique',
        tips: ['Refer to media by asset id (v1, a1, i1); never paste transcripts', 'Times accept anchors: seconds | "@phrase" | "w:N" | "c:ID" | "end" | "gesture:kind|N" | "motion:kind|N"', 'Inspect selectively: video_inspect {what:"transcript|audio|diarization|matchcut|review", find:"..."}', 'Fetch only needed domain guides via video_help {topic:"skills", need:"..."}'],
      };
    case 'ops':
      return {
        ops: Object.fromEntries(Object.entries(OP_SCHEMAS).map(([k, s]) => [k, Object.keys((s.json.properties as Record<string, unknown>) ?? {}).filter((x) => x !== 'op').join(',')])),
        string_form: 'op positional... key=value (quote spaces) e.g. "gfx title 0 props.text=\'Hello\'"',
        transitions: TRANSITIONS.join(','),
      };
    case 'anchors':
      return { anchors: { '12.5': 'timeline seconds', '@phrase': 'first occurrence in timeline transcript', '@phrase#2': 'nth occurrence', '@phrase^end': 'end of phrase', 'w:42': 'timeline word 42', 'c:c7': 'clip start', 'c:c7^end': 'clip end', end: 'timeline end' }, note: 'anchored items follow their words through later cuts' };
    case 'presets':
      return { presets: presetCatalog(), storyPresets: PRESET_KINDS, profiles: Object.keys(STYLE_PROFILES), automatic: { ...AUTO_GRAPHIC_PRESETS, note: 'automatic graphics (spoken figures, lists, keywords, CTA, title) compile to these scene presets; graphicsEngine:"legacy" on video_plan keeps the flat presets; an explicit op gfx is never converted' } };
    case 'direction':
      return {
        schema: DIRECTION_SCHEMA,
        versions: ['frame.direction/1', 'frame.direction/2'],
        beatKinds: BEAT_KINDS,
        placements: ['auto', 'top', 'upper', 'center', 'lower', 'free', 'gesture-target', 'motion-target', '{x,y}'],
        variants: ['auto', 'plate', 'bare', 'band', 'fullscreen', 'zoom'],
        rules: ['auto', 'none', 'underline', 'bar'],
        sizeTiers: ['auto', 'hero', 'headline', 'sub'],
        textMotions: ['auto', 'mask-rise', 'typewriter', 'pop-emph', 'highlight-sweep'],
        anchoring: '"@spoken phrase" | "w:N" | "c:clip" | seconds | {sentence:"src:n"} | "gesture:<kind|N>" | {gesture:"pointing"} | "motion:<kind|N>" | {motion:"impact"}',
        note: 'Anchors: section:"script"; missing UI: action:"capture". Use beat kind:"compose"|"scene" (help:"scene"), kind:"matchcut", direction.camera motivated|punch|fixed, push|pull|drift|punch|none, inspect what:"audio|diarization|matchcut".',
        section: 'section beat {at, change cut-in|wipe|band, to?, title?, quiet?}: a visual section change inside continuous speech (held reframe; wipe/band hide the step); freeze beat with title = freeze-frame + kinetic title',
        behind: 'beat behind:true (or scene spec behind:true) composites the graphic BEHIND the on-screen person using a neural matte (optional matte model via video_doctor models); without it the graphic is drawn in front and the render reports why',
        captions: 'captions {engine:"canvas", motion pop|rise|reveal|phrase|none, highlight color|box|scale|none} for speech-locked animated captions (help topic captions)',
        structure: `structure: ${STRUCTURES.join('|')} | {chapters} | ["src:n", {sentence, hold}]. result-first / demo-first / cold-open (≤3.5 s teaser of the strongest later moment, then from the top) are never chosen automatically: they are listed under "opening alternatives" in section:"ask" and applied when named here. Semantic marks come from segment purposes (demonstrate → demo, proof → result, hook → hook), including a director's frame.understanding/1 document`,
      };
    case 'design':
      return includeSchema
        ? {
            profiles: Object.fromEntries(Object.entries(STYLE_PROFILES).map(([k, v]) => [k, { palette: v.palette, head: v.head, body: v.body, scale: v.scale, textMotion: v.textMotion }])),
            fontRoles: FONT_ROLES,
            fontStacks: Object.fromEntries(Object.entries(FONT_STACKS).map(([k, v]) => [k, v.slice(0, 4)])),
            ratios: RATIOS,
          }
        : {
            profiles: Object.fromEntries(Object.entries(STYLE_PROFILES).map(([k, v]) => [k, `${v.head}/${v.body} accent:${v.palette.accent} ${v.textMotion}`])),
            fontRoles: FONT_ROLES,
            installedFonts: discoverFontFamilies(),
            ratios: Object.keys(RATIOS),
            note: 'pass schema:true for full palettes & font stacks',
          };
    case 'motion':
      return {
        easings: EASES,
        transitions: TRANSITIONS,
        textBy: ['char', 'word', 'line', 'spoken'],
        chartTypes: ['bar', 'hbar', 'line', 'ring'],
        presetKinds: PRESET_KINDS,
      };
    case 'production':
      return {
        actions: ['start', 'resume', 'status', 'revise', 'report', 'approve', 'variants', 'fulfill', 'capture', 'critique', 'demo', 'preferences'],
        stages: ['ingest', 'intelligence', 'brief', 'strategy', 'roughcut', 'assets', 'motion', 'fine', 'finish', 'preview', 'inspect', 'correct', 'final'],
        genres: GENRES,
        sections: ['ask', 'decisions', 'quality', 'critique', 'routes', 'timeline', 'opportunities', 'semantics', 'visual-plan', 'camera', 'audio', 'requirements', 'temporal', 'chapters', 'selection', 'sources', 'longform', 'script', 'direction', 'stage:<name>'],
        preferences: 'action:"preferences" op:get|approve|confirm|reject|update|revert|reset|quarantine|restore-quarantine across 9 domains; autonomous approvals stay pending agent-recommendations until confirmed explicitly by human CLI (`frame preferences confirm --yes`) or human session',
      };
    case 'templates':
      return { templates: Object.fromEntries(Object.values(TEMPLATES).map((t) => [t.name, t.desc])) };
    case 'sfx':
      return { sfx: Object.fromEntries(Object.entries(SFX).map(([k, v]) => [k, v.desc])) };
    case 'icons':
      return { icons: ICON_NAMES.join(',') };
    case 'captions':
      return { styles: 'kinetic|karaoke|clean|boxed|none', fields: 'style,pos(lower|middle|upper),maxWords,upper,color,accent,size,font,emphasis,script(latin|native)', fix: 'op fix {find,replace} corrects transcript words in captions', engines: { ass: 'legacy subtitles (default; maximum compatibility)', canvas: 'speech-locked animated captions rendered as scene text: each word appears when spoken; motion pop|rise|reveal|phrase|none; highlight color|box|scale|none marks the word being spoken; emphasis words take the accent; same layout, safe areas, glossary fixes and subject/graphic avoid zones' }, choose: 'match the content: pop+box for energetic social edits, rise or reveal for explainers, phrase for documentary/interview restraint, style none when the picture should speak (direction.captions {engine,motion,highlight,style})' };
    default:
      throw new FrameError('E_INPUT', `unknown help topic "${topic}"`, 'topics: workflow,skills,production,direction,design,motion,ops,anchors,presets,templates,sfx,icons,captions,scene,storyboard');
  }
}

// ---------------------------------------------------------------- doctor
/**
 * Semantic model status, or an install. Nothing is downloaded unless `install` names models AND
 * `confirm` is true; otherwise the plan (files, sizes, licences, source host) is returned.
 */
export async function models(inp: { install?: string[]; confirm?: boolean } = {}): Promise<Record<string, unknown>> {
  if (inp.install?.length) {
    const r = await installModels(inp.install, { confirm: inp.confirm });
    return { ok: 1, installed: r.installed, ...(!inp.confirm && r.planned.length && { planned: r.planned.map((m) => ({ file: m.file, MB: +(m.bytes / 1e6).toFixed(1), licence: m.licence, from: new URL(m.url).host })), downloadMB: +(r.downloadBytes / 1e6).toFixed(1), hint: 'repeat with confirm:true (CLI: --yes) to download' }) };
  }
  const st = await modelStatus();
  const diar = await diarizeAvailability();
  return { dir: st.dir, models: st.models.map((m) => ({ name: m.name, file: m.file, MB: +(m.bytes / 1e6).toFixed(1), licence: m.licence, task: m.task, state: m.verified ? 'ok' : m.installed ? 'checksum mismatch' : 'missing' })), downloadMB: +(st.downloadBytes / 1e6).toFixed(1), runtime: st.runtime, diarization: { available: diar.ok, ...(diar.reason && { reason: diar.reason }) } };
}

/**
 * Explicit FFmpeg/ffprobe preflight (Phase 7): what a render needs, checked before any work starts.
 * Returns the problems found (empty = ready) with a remedy per platform.
 */
export async function preflight(): Promise<{ ok: boolean; problems: string[]; remedy?: string }> {
  const problems: string[] = [];
  try {
    const info = await ffmpegInfo(); // throws E_FFMPEG_MISSING when ffmpeg or ffprobe is absent
    for (const f of ['subtitles', 'ass', 'xfade', 'loudnorm', 'amix', 'overlay', 'scale', 'crop']) if (!info.filters.has(f)) problems.push(`ffmpeg lacks the ${f} filter`);
    for (const e of ['libx264', 'aac']) if (!info.encoders.has(e)) problems.push(`ffmpeg lacks the ${e} encoder`);
  } catch (e) { problems.push((e as Error).message); }
  const remedy = process.platform === 'win32' ? 'choco install ffmpeg (or a full build from github.com/BtbN/FFmpeg-Builds) and put ffmpeg.exe/ffprobe.exe on PATH, or set FRAME_FFMPEG/FRAME_FFPROBE'
    : process.platform === 'darwin' ? 'brew install ffmpeg-full (the minimal formula lacks libass)' : 'apt install ffmpeg (with libass), or set FRAME_FFMPEG/FRAME_FFPROBE';
  return { ok: !problems.length, problems, ...(problems.length && { remedy }) };
}

export async function doctor(inp: { models?: boolean; install?: string[]; confirm?: boolean } = {}): Promise<Record<string, unknown>> {
  if (inp.install?.length) return models(inp);
  const out: Record<string, unknown> = { frame: VERSION, protocol: PROTOCOL, node: process.version, platform: `${process.platform}-${process.arch}` };
  try {
    const info = await ffmpegInfo();
    const need = ['subtitles', 'xfade', 'perspective', 'loudnorm', 'sidechaincompress', 'acrossfade', 'amix', 'silencedetect'];
    out.ffmpeg = { version: info.version, missingFilters: need.filter((f) => !info.filters.has(f)), libx264: info.encoders.has('libx264'), prores: info.encoders.has('prores_ks'), nvenc: info.encoders.has('h264_nvenc') };
  } catch (e) {
    out.ffmpeg = { error: (e as Error).message };
  }
  out.speech = await engineStatus();
  out.fonts = discoverFontFamilies();
  const totalMB = Math.round(os.totalmem() / 1_048_576);
  const freeMB = Math.round(os.freemem() / 1_048_576);
  out.memory = { totalMB, freeMB, safeRenderBudgetMB: Math.max(256, Math.floor(freeMB * 0.72)), admissionControl: 'cross-process-leases' };
  if (inp.models) out.semantic = await models();
  return out;
}

/**
 * FRAME Phase 10 — environment readiness and provisioning.
 *
 * `setup()` detects every dependency first, then returns a plan: what is present, what each missing piece
 * would enable, where it comes from, how large it is, its licence, and whether FRAME can install it itself
 * (into FRAME's home, never globally) or the user must run a package-manager command. Nothing is downloaded
 * without `confirm: true`. Downloads resume from a `.part` file, are verified (SHA-256 of the archive, or of
 * each extracted file) and are renamed into place only after verification. A missing optional piece only
 * disables its own capability.
 *
 * FRAME home: $FRAME_HOME (alias $TMEP_HOME) or ~/.cache/frame — bin/, models/ (vision), speech/, py/ (venv).
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TmepError } from '../../core/src/index.ts';
import { run } from '../../media/src/exec.ts';
import { ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { MODELS, modelStatus, installModels } from '../../media/src/models.ts';
import { DIARIZE_MODELS } from '../../media/src/diarize.ts';
import { findPython, findWhisperCpp, resolveGgmlModel } from '../../speech/src/engines.ts';
import { discoverFontFamilies, fontIndex, OFL_FONT_PACK, resolveFont } from '../../motion/src/fonts.ts';

export const frameHome = (): string => process.env.FRAME_HOME ?? process.env.TMEP_HOME ?? path.join(os.homedir(), '.cache', 'frame');

export interface VerifiedFile { path: string; bytes: number; sha256: string }
export interface Download {
  url: string; bytes: number; licence: string; source: string;
  /** SHA-256 of the downloaded file, when FRAME pins it. */
  sha256?: string;
  /** Files expected after extraction, each verified (used when the archive itself is not pinned). */
  files?: VerifiedFile[];
  extract?: 'zip' | 'tar.bz2';
  /** Destination directory, relative to the FRAME home. */
  dest: string;
  /** True when no checksum is pinned (upstream file; FRAME records the hash it received). */
  unpinned?: boolean;
  /** Approximate size for planning when the exact size is not pinned (no size check then). */
  approxBytes?: number;
}
export type Group = 'core' | 'speech' | 'vision' | 'ocr' | 'acceleration' | 'fonts';
export interface ComponentState {
  id: string; group: Group; required: boolean; capability: string;
  installed: boolean; detail: string;
  /** What FRAME can fetch itself (into its home) after approval. */
  downloads?: Download[];
  /** Commands the user runs (system package managers) when FRAME cannot install it itself. */
  manual?: string[];
  licence?: string;
}

const isWin = process.platform === 'win32', isMac = process.platform === 'darwin';
const exe = (n: string) => (isWin ? `${n}.exe` : n);
const exists = (p: string) => fsp.access(p).then(() => true, () => false);

// ---- pinned artefacts (sizes and SHA-256 measured by the FRAME maintainers; see docs/phase-10/LICENSES.md)
const GH_SHERPA = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/';
export const SPEECH_MODELS: Record<string, { dir: string; lang: string; note: string; download: Download }> = {
  parakeet: {
    dir: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', lang: 'en', note: 'English; FLEURS-en WER 9.6 % (clean read speech) in Phase 7 — caption-grade only for English',
    download: { url: `${GH_SHERPA}sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2`, bytes: 482440461, licence: 'CC-BY-4.0 (NVIDIA Parakeet-TDT 0.6B v2)', source: 'k2-fsa/sherpa-onnx GitHub release', extract: 'tar.bz2', dest: 'speech',
      files: [
        { path: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/encoder.int8.onnx', bytes: 652282309, sha256: '92a10bd9c23936ea0566c29f963bc57c2a5df4261b6a8921c39abea66557ca8b' },
        { path: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/decoder.int8.onnx', bytes: 7257753, sha256: '4d097bae3bac5c96018d5293ba39f1b657296102b142affda40378f38b020f41' },
        { path: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/joiner.int8.onnx', bytes: 1739080, sha256: '77a29f3e5ac7d37074e0af465391b80f314015d5b97f0f90c6c7767f1d56f428' },
        { path: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8/tokens.txt', bytes: 9384, sha256: 'ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d' },
      ] },
  },
  'whisper-turbo': {
    dir: 'sherpa-onnx-whisper-turbo', lang: 'multi', note: 'multilingual incl. Hindi; FLEURS-hi WER 34.6 % in Phase 7 — captions always need review',
    download: { url: `${GH_SHERPA}sherpa-onnx-whisper-turbo.tar.bz2`, bytes: 563790207, licence: 'MIT (OpenAI Whisper large-v3-turbo)', source: 'k2-fsa/sherpa-onnx GitHub release', extract: 'tar.bz2', dest: 'speech',
      files: [
        { path: 'sherpa-onnx-whisper-turbo/turbo-encoder.int8.onnx', bytes: 674716297, sha256: 'b02dcdf54f348741e93fe732b67d933c8dcb6735655f710640143081db38878b' },
        { path: 'sherpa-onnx-whisper-turbo/turbo-decoder.int8.onnx', bytes: 361080764, sha256: '20accd02388482eb3a46bd615631adfdc85e1eb2c7db9ea3f02a40ffe6b81547' },
        { path: 'sherpa-onnx-whisper-turbo/turbo-tokens.txt', bytes: 816730, sha256: 'b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126' },
      ] },
  },
};
const WHISPER_CPP_WIN: Download = { url: 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-bin-x64.zip', bytes: 3675974, sha256: '0d2eca299c248f965bd0341bcb219db4b433c7f0c0ce2200d4df85765e8156a9', licence: 'MIT (whisper.cpp v1.7.6)', source: 'ggml-org/whisper.cpp GitHub release', extract: 'zip', dest: 'bin/whisper' };
/** ggml models are published on Hugging Face without a checksum FRAME could pin from its build environment. */
const GGML_SMALL: Download = { url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin', bytes: 0, approxBytes: 488_000_000, licence: 'MIT (OpenAI Whisper small)', source: 'huggingface.co/ggerganov/whisper.cpp', dest: 'speech', unpinned: true };

/** Executables and model locations inside the FRAME home (used by engine discovery). */
export const homePaths = () => ({
  whisperCli: [path.join(frameHome(), 'bin', 'whisper', 'Release', exe('whisper-cli')), path.join(frameHome(), 'bin', 'whisper', exe('whisper-cli'))],
  venvPython: path.join(frameHome(), 'py', isWin ? 'Scripts' : 'bin', exe(isWin ? 'python' : 'python3')),
  speech: path.join(frameHome(), 'speech'),
});

async function pyHas(mod: string): Promise<{ py?: string; ok: boolean }> {
  const py = (await exists(homePaths().venvPython)) ? homePaths().venvPython : await findPython();
  if (!py) return { ok: false };
  try { return { py, ok: (await run(py, ['-c', `import ${mod}`], { timeoutMs: 60000 })).code === 0 }; } catch { return { py, ok: false }; }
}

/** Detect every dependency (no network). */
export async function detect(): Promise<ComponentState[]> {
  const out: ComponentState[] = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  out.push({ id: 'node', group: 'core', required: true, capability: 'FRAME itself', installed: nodeMajor >= 22, detail: `Node ${process.versions.node}${nodeMajor >= 22 ? '' : ' (22 or newer required)'}`, ...(nodeMajor < 22 && { manual: ['install Node.js 22 LTS from nodejs.org'] }) });
  let ff: Awaited<ReturnType<typeof ffmpegInfo>> | undefined;
  try { ff = await ffmpegInfo(); } catch { /* missing */ }
  const missingFilters = ff ? ['subtitles', 'xfade', 'loudnorm', 'overlay'].filter((f) => !ff!.filters.has(f)) : [];
  out.push({ id: 'ffmpeg', group: 'core', required: true, capability: 'analysis, rendering, audio', installed: !!ff && missingFilters.length === 0 && ff.encoders.has('libx264'),
    detail: ff ? `FFmpeg ${ff.version}${missingFilters.length ? `, missing filters ${missingFilters.join(',')}` : ''}${ff.encoders.has('libx264') ? '' : ', no libx264'}` : 'ffmpeg/ffprobe not found',
    manual: ff && !missingFilters.length ? undefined : isWin ? ['winget install --id Gyan.FFmpeg -e   (then open a new terminal)'] : isMac ? ['brew install ffmpeg'] : ['sudo apt install ffmpeg   (or your distribution\'s package)'], licence: 'GPL (FFmpeg with libx264)' });
  // Speech: any one engine gives transcripts; captions from it still pass the review gate.
  const wcli = (await findWhisperCpp()) ?? (await Promise.all(homePaths().whisperCli.map(async (p) => ((await exists(p)) ? p : undefined)))).find(Boolean);
  const ggml = await resolveGgmlModel();
  out.push({ id: 'whisper.cpp', group: 'speech', required: false, capability: 'speech recognition without Python (cuts, captions, story)', installed: !!wcli, detail: wcli ? `whisper-cli at ${wcli}` : 'not found',
    ...(!wcli && (isWin ? { downloads: [WHISPER_CPP_WIN] } : { manual: isMac ? ['brew install whisper-cpp'] : ['build: git clone https://github.com/ggml-org/whisper.cpp && cmake -B build && cmake --build build -j --config Release   (or use sherpa-onnx below)'] })), licence: 'MIT' });
  out.push({ id: 'whisper-model', group: 'speech', required: false, capability: 'model for whisper.cpp (multilingual small)', installed: !!ggml, detail: ggml ? ggml : 'no ggml model found', ...(!ggml && { downloads: [GGML_SMALL] }), licence: 'MIT' });
  const sherpa = await pyHas('sherpa_onnx, numpy');
  out.push({ id: 'sherpa-onnx', group: 'speech', required: false, capability: 'Parakeet / multilingual Whisper engine (needs Python 3.9–3.13)', installed: sherpa.ok, detail: sherpa.ok ? `sherpa_onnx + numpy importable (${sherpa.py})` : sherpa.py ? `Python found (${sherpa.py}) but sherpa_onnx/numpy missing` : 'no Python found',
    ...(!sherpa.ok && { manual: sherpa.py ? [...(sherpa.py === homePaths().venvPython ? [] : [`${sherpa.py} -m venv "${path.join(frameHome(), 'py')}"`]), `"${homePaths().venvPython}" -m pip install sherpa-onnx==2.0.3 numpy`] : ['install Python 3.12 (python.org), then re-run tmep setup'] }), licence: 'Apache-2.0' });
  for (const [id, m] of Object.entries(SPEECH_MODELS)) {
    const dir = path.join(homePaths().speech, m.dir), have = await exists(path.join(dir, path.basename(m.download.files![0]!.path)));
    out.push({ id: `speech-${id}`, group: 'speech', required: false, capability: `sherpa-onnx model: ${m.note}`, installed: have, detail: have ? dir : 'not installed', ...(!have && { downloads: [m.download] }), licence: m.download.licence });
  }
  const segDir = path.join(homePaths().speech, DIARIZE_MODELS.seg.dir);
  const segHave = (await exists(path.join(segDir, DIARIZE_MODELS.seg.file))) || (await exists(path.join(segDir, DIARIZE_MODELS.seg.int8File)));
  out.push({
    id: DIARIZE_MODELS.seg.id,
    group: 'speech',
    required: false,
    capability: 'speaker diarization segmentation (pyannote-segmentation-3.0; anonymous speaker turns & overlaps)',
    installed: segHave,
    detail: segHave ? segDir : 'not installed',
    ...(!segHave && {
      downloads: [{
        url: DIARIZE_MODELS.seg.url,
        bytes: DIARIZE_MODELS.seg.archiveBytes,
        sha256: DIARIZE_MODELS.seg.archiveSha256,
        licence: DIARIZE_MODELS.seg.licence,
        source: 'k2-fsa/sherpa-onnx GitHub release',
        extract: 'tar.bz2',
        dest: 'speech',
        files: [
          { path: `${DIARIZE_MODELS.seg.dir}/${DIARIZE_MODELS.seg.file}`, bytes: DIARIZE_MODELS.seg.bytes, sha256: DIARIZE_MODELS.seg.sha256 },
          { path: `${DIARIZE_MODELS.seg.dir}/${DIARIZE_MODELS.seg.int8File}`, bytes: DIARIZE_MODELS.seg.int8Bytes, sha256: DIARIZE_MODELS.seg.int8Sha256 },
        ],
      }],
    }),
    licence: DIARIZE_MODELS.seg.licence,
  });
  const embedFile = path.join(homePaths().speech, DIARIZE_MODELS.embed.file);
  const embedHave = await exists(embedFile);
  out.push({
    id: DIARIZE_MODELS.embed.id,
    group: 'speech',
    required: false,
    capability: 'speaker diarization embeddings (3D-Speaker CAM++ zh/en)',
    installed: embedHave,
    detail: embedHave ? embedFile : 'not installed',
    ...(!embedHave && {
      downloads: [{
        url: DIARIZE_MODELS.embed.url,
        bytes: DIARIZE_MODELS.embed.bytes,
        sha256: DIARIZE_MODELS.embed.sha256,
        licence: DIARIZE_MODELS.embed.licence,
        source: 'k2-fsa/sherpa-onnx GitHub release',
        dest: 'speech',
      }],
    }),
    licence: DIARIZE_MODELS.embed.licence,
  });
  // Vision: MediaPipe runtime + pinned models (Phase 5 manager).
  const mp = await pyHas('mediapipe');
  out.push({ id: 'mediapipe', group: 'vision', required: false, capability: 'subjects, faces, framing, active speaker, scene types', installed: mp.ok, detail: mp.ok ? 'mediapipe importable' : 'mediapipe for Python not found',
    ...(!mp.ok && { manual: mp.py ? [`"${homePaths().venvPython}" -m pip install mediapipe   (≈ 580 MB with dependencies; create the venv as above first)`] : ['install Python 3.12, then re-run tmep setup'] }), licence: 'Apache-2.0' });
  const ms = await modelStatus();
  const missing = ms.models.filter((m) => !m.verified);
  out.push({ id: 'vision-models', group: 'vision', required: false, capability: 'MediaPipe models (objects, faces, pose, gestures, scene, face landmarks, embeddings)', installed: !missing.length, detail: missing.length ? `${missing.length}/${ms.models.length} missing (${missing.map((m) => m.name).join(', ')})` : `${ms.models.length} verified in ${ms.dir}`,
    ...(missing.length && { downloads: missing.map((m) => { const spec = MODELS.find((x) => x.name === m.name)!; return { url: spec.url, bytes: spec.bytes, sha256: spec.sha256, licence: spec.licence, source: 'storage.googleapis.com/mediapipe-models', dest: 'models' }; }) }), licence: 'Apache-2.0' });
  // OCR
  let tess = false; try { tess = (await run('tesseract', ['--version'], { timeoutMs: 15000 })).code === 0; } catch { /* missing */ }
  out.push({ id: 'tesseract', group: 'ocr', required: false, capability: 'on-screen text (OCR)', installed: tess, detail: tess ? 'tesseract found' : 'not found', ...(!tess && { manual: isWin ? ['winget install --id UB-Mannheim.TesseractOCR -e'] : isMac ? ['brew install tesseract'] : ['sudo apt install tesseract-ocr'] }), licence: 'Apache-2.0' });
  // Acceleration (informational): hardware encoders present in this FFmpeg build.
  const hw = ff ? ['h264_nvenc', 'h264_qsv', 'h264_videotoolbox'].filter((e) => ff!.encoders.has(e)) : [];
  out.push({ id: 'gpu-encoders', group: 'acceleration', required: false, capability: 'optional hardware encoding (opt-in: encoder option)', installed: hw.length > 0, detail: hw.length ? `${hw.join(', ')} compiled into this FFmpeg build (a matching GPU and driver are not verified; CPU libx264 stays the default)` : 'none in this FFmpeg build (CPU libx264 is used)' });
    // Fonts: libass needs a real font file for captions and graphics.
  let font = ''; try { font = resolveFont('bold').file ?? ''; } catch { /* none */ }
  const roleMap = discoverFontFamilies();
  const missingRoles = roleMap.filter((r) => !r.installed).map((r) => r.role);
  out.push({ id: 'fonts', group: 'fonts', required: true, capability: 'captions and graphics text', installed: !!font && fontIndex().length > 0, detail: font ? `${fontIndex().length} fonts indexed; bold → ${path.basename(font)}` : 'no usable font found', ...(!font && { manual: isWin ? ['fonts ship with Windows; check C:\\Windows\\Fonts'] : ['sudo apt install fonts-dejavu-core   (or any TrueType font)'] }) });
  const oflHints = OFL_FONT_PACK.filter((f) => missingRoles.includes(f.role)).map((f) => `Install ${f.family} (${f.licence}, ${f.source}) into ${path.join(frameHome(), 'fonts')}`);
  out.push({
    id: 'ofl-fonts',
    group: 'fonts',
    required: false,
    capability: 'specialized editorial display/serif/mono typography roles',
    installed: missingRoles.length === 0,
    detail: missingRoles.length === 0
      ? `all ${roleMap.length} typographic roles installed (${roleMap.map((r) => `${r.role}:${r.family}`).join(', ')})`
      : `${roleMap.length - missingRoles.length}/${roleMap.length} roles installed; missing ${missingRoles.join(', ')}`,
    ...(missingRoles.length && {
      manual: oflHints.length ? oflHints : [`Install font files for missing role(s) (${missingRoles.join(', ')}) into ${path.join(frameHome(), 'fonts')}`],
    }),
    licence: 'OFL-1.1',
  });
  return out;
}

export interface SetupPlan {
  home: string; ready: { core: boolean; speech: boolean; vision: boolean }; components: ComponentState[];
  downloadBytes: number; diskBytes: number; degraded: string[]; next: string[];
}
const speechReady = (c: ComponentState[]) => { const h = (id: string) => !!c.find((x) => x.id === id)?.installed; return (h('whisper.cpp') && h('whisper-model')) || (h('sherpa-onnx') && (h('speech-parakeet') || h('speech-whisper-turbo'))); };

export async function plan(only?: string[]): Promise<SetupPlan> {
  const all = await detect();
  const comps = only?.length ? all.filter((c) => only.includes(c.id) || only.includes(c.group)) : all;
  const dls = comps.filter((c) => !c.installed).flatMap((c) => c.downloads ?? []);
  const size = (d: Download) => d.bytes || d.approxBytes || 0;
  const downloadBytes = dls.reduce((s, d) => s + size(d), 0);
  const diskBytes = dls.reduce((s, d) => s + (d.files ? d.files.reduce((a, f) => a + f.bytes, 0) + size(d) : size(d) * (d.extract ? 2 : 1)), 0);
  const ready = { core: all.filter((c) => c.group === 'core' || c.id === 'fonts').every((c) => c.installed), speech: speechReady(all), vision: !!all.find((c) => c.id === 'mediapipe')?.installed && !!all.find((c) => c.id === 'vision-models')?.installed };
  const degraded = all.filter((c) => !c.installed && !c.required && c.group !== 'acceleration').map((c) => `${c.id}: ${c.capability}`);
  const next: string[] = [];
  if (!ready.core) next.push('install the required items listed with manual commands, then re-run `tmep setup`');
  if (!ready.speech) next.push(isWin ? '`tmep setup --only speech-windows --confirm` (whisper.cpp + small model, ≈ 491 MB) — or import subtitles with `tmep transcribe <asset> --file subs.srt`' : '`tmep setup --only sherpa-onnx,speech-parakeet --confirm` after creating the Python venv — or import subtitles');
  if (dls.length) next.push(`approve downloads with --confirm (${(downloadBytes / 1e6).toFixed(0)} MB to download, ≈ ${(diskBytes / 1e6).toFixed(0)} MB disk)`);
  return { home: frameHome(), ready, components: comps, downloadBytes, diskBytes, degraded, next };
}

/** Resumable download with verification and atomic placement. Returns the final file path. */
export async function download(d: Download, opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<string> {
  const dir = path.join(frameHome(), d.dest);
  await fsp.mkdir(dir, { recursive: true });
  const name = decodeURIComponent(new URL(d.url).pathname.split('/').pop()!);
  const final = path.join(dir, name), part = `${final}.part`;
  if (await exists(final) && (!d.sha256 || (await sha256(final)) === d.sha256)) return final;
  const have = await fsp.stat(part).then((s) => s.size, () => 0);
  const f = opts.fetchImpl ?? fetch;
  const res = await f(d.url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal: opts.signal });
  if (!res.ok && res.status !== 206) throw new TmepError('E_DOWNLOAD', `${name}: HTTP ${res.status} from ${new URL(d.url).host}`, 'check the network or proxy, or install offline (see docs/INSTALL.md)');
  const append = res.status === 206 && have > 0;
  const ws = createWriteStream(part, { flags: append ? 'a' : 'w' });
  const reader = res.body!.getReader();
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; if (!ws.write(value)) await new Promise<void>((r) => ws.once('drain', () => r())); }
  } finally { await new Promise<void>((r) => ws.end(() => r())); }
  const size = (await fsp.stat(part)).size;
  if (d.bytes && size !== d.bytes) { if (size > d.bytes) await fsp.rm(part, { force: true }); throw new TmepError('E_DOWNLOAD', `${name}: ${size} of ${d.bytes} bytes${size > d.bytes ? ' (oversized, discarded)' : ' (incomplete; run again to resume)'}`); }
  if (d.sha256) { const got = await sha256(part); if (got !== d.sha256) { await fsp.rm(part, { force: true }); throw new TmepError('E_DOWNLOAD', `${name}: sha256 ${got.slice(0, 12)}… does not match the pinned ${d.sha256.slice(0, 12)}…; discarded`); } }
  await fsp.rename(part, final);
  return final;
}

export async function sha256(file: string): Promise<string> {
  const h = createHash('sha256');
  await new Promise<void>((resolve, reject) => createReadStream(file).on('data', (b) => h.update(b)).on('end', resolve).on('error', reject));
  return h.digest('hex');
}

/** Extract an archive into its destination and verify the expected files; the archive is removed afterwards. */
export async function extract(file: string, d: Download): Promise<void> {
  // Staged: extract into a private folder, verify there, and only then move the top-level entries into place,
  // so an archive that fails verification never leaves files in the live directory. Archive tools reject
  // absolute and '..' member paths; entries are moved only from inside the staging folder.
  const dir = path.join(frameHome(), d.dest), stage = path.join(dir, `.staging-${process.pid}-${Date.now()}`);
  await fsp.mkdir(stage, { recursive: true });
  try {
    const r = d.extract === 'zip'
      ? (isWin ? await run('powershell', ['-NoProfile', '-Command', `Expand-Archive -Force -LiteralPath '${file}' -DestinationPath '${stage}'`], { timeoutMs: 600000 }) : await run('unzip', ['-o', '-q', file, '-d', stage], { timeoutMs: 600000 }))
      : await run('tar', ['-xjf', file, '-C', stage], { timeoutMs: 1800000 });
    if (r.code !== 0) throw new TmepError('E_DOWNLOAD', `could not extract ${path.basename(file)}`, 'the archive is kept; run setup again, or extract it manually into ' + dir, r.stderr.slice(-500));
    for (const f of d.files ?? []) {
      const got = await sha256(path.join(stage, f.path)).catch(() => '');
      if (got !== f.sha256) throw new TmepError('E_DOWNLOAD', `${f.path}: checksum mismatch after extraction`, 'nothing was installed; run setup again');
    }
    for (const e of await fsp.readdir(stage)) {
      const target = path.join(dir, e);
      await fsp.rm(target, { recursive: true, force: true });
      await fsp.rename(path.join(stage, e), target);
    }
    await fsp.rm(file, { force: true });
  } finally { await fsp.rm(stage, { recursive: true, force: true }); }
}

/** Install what FRAME can install itself (after approval). Manual items are returned, not run. */
export async function install(only: string[], opts: { confirm?: boolean; signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<{ plan: SetupPlan; installed: string[]; manual: { id: string; commands: string[] }[] }> {
  const ids = only.flatMap((o) => (o === 'speech-windows' ? ['whisper.cpp', 'whisper-model'] : [o]));
  const p = await plan(ids);
  const todo = p.components.filter((c) => !c.installed);
  const manual = todo.filter((c) => c.manual?.length).map((c) => ({ id: c.id, commands: c.manual! }));
  if (!opts.confirm) return { plan: p, installed: [], manual };
  const installed: string[] = [];
  for (const c of todo.filter((x) => x.downloads?.length)) {
    if (c.id === 'vision-models') { await installModels(MODELS.map((m) => m.name), { confirm: true }); installed.push(c.id); continue; }
    for (const d of c.downloads!) {
      const file = await download(d, opts);
      if (d.extract) await extract(file, d);
      else if (d.unpinned) {
        // Not pinned: check it is a ggml model at all, then record the hash that was received.
        const fh = await fsp.open(file, 'r'); const b = Buffer.alloc(4); await fh.read(b, 0, 4, 0); await fh.close();
        if (!['lmgg', 'ggml', 'GGUF'].includes(b.toString('latin1'))) { await fsp.rm(file, { force: true }); throw new TmepError('E_DOWNLOAD', `${path.basename(file)} is not a ggml model; discarded`); }
        await fsp.writeFile(`${file}.sha256`, `${await sha256(file)}  ${path.basename(file)}  (unpinned: recorded on download)\n`);
      }
    }
    installed.push(c.id);
  }
  return { plan: await plan(ids), installed, manual };
}

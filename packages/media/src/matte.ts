/**
 * FRAME subject mattes (Phase 18, audit #38/#105): neural person segmentation for occlusion-aware compositing
 * ("text behind the presenter"). Optional: needs the pinned `matte` model (selfie segmenter, Apache-2.0) and the same
 * Python/MediaPipe runtime as the semantic layer. Mattes are grey videos in SOURCE time/geometry, cached by content.
 * The original background and appearance are never altered: a matte only decides which original pixels are drawn
 * again on top of a graphic.
 */
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { hashOf } from '../../core/src/index.ts';
import { MODELS, modelDir } from './models.ts';
import { semanticAvailability } from './semantic.ts';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'py', 'matte.py');
export const MATTE_VERSION = 'm1';

export async function matteAvailability(): Promise<{ ok: boolean; python?: string; env: NodeJS.ProcessEnv; reason?: string }> {
  return semanticAvailability(['matte']);
}

/** Matte for `file` [start, start+dur) at `fps`; returns the cached path (created when missing). */
export async function subjectMatte(ffmpeg: string, file: string, hash: string, start: number, dur: number, fps: number, cacheDir: string): Promise<string> {
  const spec = MODELS.find((m) => m.name === 'matte')!;
  const out = path.join(cacheDir, `${hashOf({ v: MATTE_VERSION, hash, start: Math.round(start * 1000), dur: Math.round(dur * 1000), fps, model: spec.sha256 })}.mp4`);
  if (await fsp.access(out).then(() => true, () => false)) return out;
  const av = await matteAvailability();
  if (!av.ok || !av.python) throw new Error(`subject matte unavailable: ${av.reason ?? 'no Python runtime'}`);
  await fsp.mkdir(cacheDir, { recursive: true });
  const tmp = `${out}.tmp.mp4`;
  await new Promise<void>((resolve, reject) => {
    const p = spawn(av.python!, [WORKER, path.join(modelDir(), spec.file), ffmpeg, file, String(start), String(dur), String(fps), tmp], { env: av.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`matte worker failed (${code}): ${err.split('\n').filter((l) => /Error|error/.test(l)).slice(-2).join(' ')}`))));
  });
  await fsp.rename(tmp, out);
  return out;
}

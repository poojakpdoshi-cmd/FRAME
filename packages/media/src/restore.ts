/**
 * Footage restoration for low-resolution, heavily compressed sources (typically a phone clip re-encoded by a chat app:
 * 478x850, blocky, soft). Plain `scale=lanczos` at render time enlarges the blocks; restoring first (deblock, light
 * temporal denoise, one sharp GPU upscale, gentle contrast-adaptive sharpening) is what made the approved reels look
 * crisp. Original files are never touched: the result is a new file the agent imports and uses instead.
 *
 * Also normalises the audio start: chat-app clips can carry a ~0.35 s missing audio packet at the start, which makes
 * every cut and caption drift (`aresample=async=1:first_pts=0` pads it back to the video timeline).
 */
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { FrameError } from '../../core/src/errors.ts';
import { ffmpeg, ffmpegInfo, probe, type FfmpegInfo } from './ffmpeg.ts';

export interface RestoreOptions {
  /** Output height in px; width follows the source aspect. Default: smallest of 2x source or 1920 on the long edge. */
  height?: number;
  /** 0 = none, 1 = normal (default), 2 = strong. Scales deblock/denoise/sharpen together. */
  strength?: number;
  /** Flip horizontally (selfie cameras often record a mirrored image; check readable text on clothing or signs). */
  flip?: boolean;
  /** Skip the GPU upscaler even when libplacebo is available. */
  noGpu?: boolean;
  signal?: AbortSignal;
}

export interface RestorePlan {
  filter: string;
  /** 'libplacebo' when the GPU scaler is used, otherwise 'lanczos'. */
  scaler: 'libplacebo' | 'lanczos';
  outW: number;
  outH: number;
  /** Extra global ffmpeg args that must precede -i (hardware device init for libplacebo). */
  pre: string[];
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Pure planning step (unit-tested): which filters, at which size. */
export function planRestore(info: Pick<FfmpegInfo, 'filters'>, src: { w: number; h: number }, o: RestoreOptions = {}): RestorePlan {
  const s = Math.min(2, Math.max(0, o.strength ?? 1));
  const long = Math.max(src.w, src.h);
  const targetH = o.height ?? (src.h >= src.w ? Math.min(1920, long * 2) : Math.min(1080, src.h * 2));
  const outH = even(Math.max(src.h, targetH));
  const outW = even((src.w * outH) / src.h);
  const f: string[] = [];
  if (o.flip) f.push('hflip');
  if (s > 0 && info.filters.has('deblock')) f.push(`deblock=filter=${s >= 2 ? 'strong' : 'weak'}:block=8:alpha=0.12:beta=0.06`);
  if (s > 0 && info.filters.has('hqdn3d')) f.push(`hqdn3d=${(1 + s).toFixed(1)}:${(1 + s).toFixed(1)}:${(3 + s).toFixed(1)}:${(3 + s).toFixed(1)}`);
  const gpu = !o.noGpu && info.filters.has('libplacebo');
  if (gpu) f.push(`format=yuv420p,hwupload,libplacebo=w=${outW}:h=${outH}:upscaler=ewa_lanczossharp:downscaler=ewa_lanczos:format=yuv420p,hwdownload,format=yuv420p`);
  else f.push(`scale=${outW}:${outH}:flags=lanczos`);
  if (s > 0 && info.filters.has('cas')) f.push(`cas=strength=${(0.25 + 0.25 * s).toFixed(2)}`);
  f.push('setsar=1');
  return { filter: f.join(','), scaler: gpu ? 'libplacebo' : 'lanczos', outW, outH, pre: gpu ? ['-init_hw_device', 'vulkan=vk', '-filter_hw_device', 'vk'] : [] };
}

export async function restoreVideo(src: string, out: string, o: RestoreOptions = {}): Promise<{ out: string; scaler: string; w: number; h: number; note?: string }> {
  const info = await ffmpegInfo();
  const pr = await probe(src);
  if (pr.kind !== 'video' || !pr.w || !pr.h) throw new FrameError('E_INPUT', `restore needs a video file with a picture: ${path.basename(src)}`);
  await fsp.mkdir(path.dirname(out), { recursive: true });
  const attempt = async (plan: RestorePlan) => {
    const args = [...plan.pre, '-i', src, '-vf', plan.filter, '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
    if (pr.audio) args.push('-af', 'aresample=async=1:first_pts=0', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000');
    else args.push('-an');
    args.push('-movflags', '+faststart', out);
    await ffmpeg({ args, ...(o.signal && { signal: o.signal }), ...(pr.dur && { durationSec: pr.dur }) });
  };
  const plan = planRestore(info, { w: pr.w, h: pr.h }, o);
  try {
    await attempt(plan);
    return { out, scaler: plan.scaler, w: plan.outW, h: plan.outH };
  } catch (e) {
    if (plan.scaler !== 'libplacebo' || o.signal?.aborted) throw e;
    // No usable Vulkan device (common in CI and remote sessions): same restoration with the CPU scaler.
    const cpu = planRestore(info, { w: pr.w, h: pr.h }, { ...o, noGpu: true });
    await attempt(cpu);
    return { out, scaler: cpu.scaler, w: cpu.outW, h: cpu.outH, note: 'GPU upscaler unavailable; used lanczos' };
  }
}

/**
 * Professional Colour Pipeline (Stage 3.3).
 *
 * Deterministic FFmpeg filter compilation for:
 *  - Input colour-space detection & conversion to BT.709
 *  - Exposure, contrast, white balance (temperature), tint
 *  - Saturation, vibrance, highlights, shadows, RGB curves
 *  - .cube 3D LUTs (path-validated by caller) and vignette
 *  - Deterministic shot-matching assistance via FFmpeg signalstats
 */
import type { ColorGrade } from '../../core/src/index.ts';
import { run } from '../../media/src/exec.ts';
import { ffmpegInfo, probe } from '../../media/src/ffmpeg.ts';

const n3 = (x: number) => String(Math.round(x * 1000) / 1000);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface ColorSpaceInfo {
  colorSpace?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
  pixFmt?: string;
  isHdr: boolean;
}

/** Detect input colour space via ffprobe stream metadata. */
export async function detectColorSpace(filePath: string): Promise<ColorSpaceInfo> {
  const { ffprobe: bin } = await ffmpegInfo();
  const res = await run(bin, [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=color_space,color_primaries,color_transfer,pix_fmt',
    '-of', 'json', filePath,
  ]);
  const parsed = JSON.parse(res.stdout || '{}') as { streams?: Record<string, string>[] };
  const s = parsed.streams?.[0] ?? {};
  const trc = s.color_transfer?.toLowerCase();
  const isHdr = trc === 'smpte2084' || trc === 'arib-std-b67';
  return {
    colorSpace: s.color_space,
    colorPrimaries: s.color_primaries,
    colorTransfer: s.color_transfer,
    pixFmt: s.pix_fmt,
    isHdr,
  };
}

/** Input colour spaces that are converted to BT.709 (anything else is treated as BT.709). */
const SDR_601 = new Set(['bt601', 'smpte170m', 'bt470bg']);
const SDR_2020 = new Set(['bt2020', 'bt2020nc', 'bt2020c']);

/**
 * Filter converting a detected/declared input colour space to BT.709 SDR, or undefined for BT.709.
 *
 * With zscale (zimg) the matrix, primaries and transfer are all converted exactly; HDR (PQ/HLG) is
 * linearized with BT.2408 reference white at 203 nits and tone-mapped with a mobius curve whose
 * knee (0.8) leaves the SDR range untouched and rolls off highlights. Without zscale the
 * `colorspace` filter is used with full primaries conversion (fast=0); HDR then cannot be
 * tone-mapped and `hdrToneMapped` is false so callers can warn instead of claiming conversion.
 */
export function inputConversion(cs: string | undefined, zscale: boolean): { filter: string; hdrToneMapped?: boolean } | undefined {
  if (!cs) return undefined;
  const c = cs.toLowerCase();
  if (SDR_601.has(c)) {
    // zscale names BT.470BG primaries `bt470bg` (`470bg` is valid only for the matrix) — the short form failed to parse.
    const z = c === 'bt470bg' ? 'min=470bg:pin=bt470bg:tin=601' : 'min=170m:pin=170m:tin=601';
    return { filter: zscale ? `zscale=${z}:m=709:p=709:t=709` : `colorspace=all=bt709:iall=${c === 'bt470bg' ? 'bt470bg' : 'smpte170m'}:fast=0` };
  }
  if (SDR_2020.has(c)) {
    return { filter: zscale ? 'zscale=min=2020_ncl:pin=2020:tin=709:m=709:p=709:t=709' : 'colorspace=all=bt709:iall=bt2020:fast=0' };
  }
  if (c === 'pq' || c === 'hlg') {
    if (!zscale) return { filter: 'colorspace=all=bt709:iall=bt2020:fast=0', hdrToneMapped: false };
    const tin = c === 'pq' ? 'smpte2084' : 'arib-std-b67';
    return {
      filter: `zscale=min=2020_ncl:pin=2020:tin=${tin}:t=linear:npl=203,format=gbrpf32le,zscale=p=709,` +
        'tonemap=tonemap=mobius:param=0.8:desat=0,zscale=t=709:m=709:r=tv,format=yuv420p',
      hdrToneMapped: true,
    };
  }
  return undefined;
}

/** Build FFmpeg video filter chain for a ColorGrade. Returns undefined if no filters are needed. */
export function colorFilterChain(grade: ColorGrade | undefined, detectedCS?: string, zscale = false): string | undefined {
  if (!grade) return undefined;
  const f: string[] = [];

  const cs = grade.inputColorSpace && grade.inputColorSpace !== 'auto' ? grade.inputColorSpace : detectedCS;
  const conv = inputConversion(cs, zscale);
  if (conv) f.push(conv.filter);

  // Contrast, saturation (exposure uses curves gain + highlight shoulder so blacks aren't lifted/crushed linearly)
  const eqParts: string[] = [];
  if (grade.contrast !== undefined && grade.contrast !== 1) {
    eqParts.push(`contrast=${n3(clamp(grade.contrast, 0.2, 3))}`);
  }
  if (grade.saturation !== undefined && grade.saturation !== 1) {
    eqParts.push(`saturation=${n3(clamp(grade.saturation, 0, 3))}`);
  }
  if (eqParts.length) f.push(`eq=${eqParts.join(':')}`);

  // White balance (temperature in Kelvin, neutral ~6500K)
  if (grade.temp !== undefined && Math.abs(grade.temp - 6500) > 10) {
    f.push(`colortemperature=temperature=${Math.round(clamp(grade.temp, 2000, 15000))}`);
  }

  // Green-magenta tint
  if (grade.tint !== undefined && grade.tint !== 0) {
    const g = clamp(grade.tint * 0.25, -0.5, 0.5);
    f.push(`colorbalance=gm=${n3(g)}:gh=${n3(g * 0.5)}:gs=${n3(g * 0.5)}`);
  }

  // Vibrance
  if (grade.vibrance !== undefined && grade.vibrance !== 0) {
    f.push(`vibrance=intensity=${n3(clamp(grade.vibrance, -1, 1))}`);
  }

  // Exposure gain + shadows / highlights rolloff / RGB curves
  const curveParts: string[] = [];
  if (grade.curves?.master) curveParts.push(`master='${grade.curves.master}'`);
  else if (grade.exposure || grade.shadows || grade.highlights) {
    const exp = clamp(grade.exposure ?? 0, -2, 2);
    const gamma = Math.pow(2, -exp);
    const shAdj = (grade.shadows ?? 0) * 0.12;
    const hiAdj = (grade.highlights ?? 0) * 0.14;
    const y25 = clamp(Math.pow(0.25, gamma) + shAdj, 0.03, 0.48);
    const y50 = clamp(Math.pow(0.5, gamma), 0.12, 0.88);
    const y75 = clamp(Math.pow(0.75, gamma) + hiAdj, 0.5, 0.96);
    const y100 = clamp(1 + Math.min(0, grade.highlights ?? 0) * 0.12 + Math.min(0, exp) * 0.08, 0.78, 1);
    curveParts.push(`master='0/0 0.25/${n3(y25)} 0.5/${n3(y50)} 0.75/${n3(y75)} 1/${n3(y100)}'`);
  }
  if (grade.curves?.r) curveParts.push(`r='${grade.curves.r}'`);
  if (grade.curves?.g) curveParts.push(`g='${grade.curves.g}'`);
  if (grade.curves?.b) curveParts.push(`b='${grade.curves.b}'`);
  if (curveParts.length) f.push(`curves=${curveParts.join(':')}`);

  // .cube 3D LUT
  if (grade.lut) {
    const esc = grade.lut.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    f.push(`lut3d=file='${esc}':interp=trilinear`);
  }

  // Vignette
  if (grade.vignette !== undefined && grade.vignette > 0) {
    const angle = clamp(grade.vignette * 0.65, 0.05, Math.PI / 2);
    f.push(`vignette=angle=${n3(angle)}:mode=forward`);
  }

  return f.length ? f.join(',') : undefined;
}

export interface LumaStats {
  yAvg: number;
  yLow: number;
  yHigh: number;
  uAvg: number;
  vAvg: number;
  satAvg: number;
}

/** Sample deterministic frame statistics via FFmpeg signalstats across up to 5 distributed frames in the target span. */
export async function measureSignalStats(filePath: string, sampleSecOrRange: number | [number, number] = 1.0): Promise<LumaStats> {
  const { ffmpeg: bin } = await ffmpegInfo();
  const pr = await probe(filePath);
  const dur = Math.max(0.05, pr.dur);
  const [r0, r1] = Array.isArray(sampleSecOrRange)
    ? [clamp(sampleSecOrRange[0], 0, Math.max(0, dur - 0.05)), clamp(sampleSecOrRange[1], 0.05, dur)]
    : [Math.min(dur * 0.15, sampleSecOrRange), Math.max(Math.min(dur * 0.85, dur), Math.min(dur, Math.min(dur * 0.15, sampleSecOrRange) + Math.max(0.2, dur * 0.6)))];
  const span = Math.max(0.05, r1 - r0);
  const count = span < 0.3 ? 1 : 5;
  const times = Array.from({ length: count }, (_, i) => r0 + (span * (i + 0.5)) / count);
  const texts = await Promise.all(times.map((t) => run(bin, [
    '-v', 'info', '-ss', n3(t), '-i', filePath,
    '-frames:v', '1', '-vf', 'signalstats,metadata=mode=print:file=-',
    '-f', 'null', '-',
  ]).then((res) => `${res.stdout}\n${res.stderr}`).catch(() => '')));
  const text = texts.join('\n');
  const avgOf = (key: string, fallback: number): number => {
    const matches = [...text.matchAll(new RegExp(`lavfi\\.signalstats\\.${key}=([\\d.-]+)`, 'g'))].map((m) => Number(m[1]));
    if (!matches.length) return fallback;
    return matches.reduce((a, b) => a + b, 0) / matches.length;
  };
  return {
    yAvg: avgOf('YAVG', 128),
    yLow: avgOf('YLOW', 16),
    yHigh: avgOf('YHIGH', 235),
    uAvg: avgOf('UAVG', 128),
    vAvg: avgOf('VAVG', 128),
    satAvg: avgOf('SATAVG', 40),
  };
}

/** Compute deterministic ColorGrade adjustments to match `targetPath` to `refPath`. */
export async function computeShotMatch(refPath: string, targetPath: string, opts: { refRange?: [number, number]; targetRange?: [number, number] } = {}): Promise<{ grade: ColorGrade; refStats: LumaStats; targetStats: LumaStats }> {
  const [refStats, targetStats] = await Promise.all([measureSignalStats(refPath, opts.refRange), measureSignalStats(targetPath, opts.targetRange)]);
  return { grade: gradeToMatch(refStats, targetStats), refStats, targetStats };
}

/** Where a talking-head picture's mean luma should sit (8-bit, limited range): bright, not glaring. */
export const LUMA_TARGET = 150;
/** A 90th-percentile luma at or past this is a picture with a blown area (a white wall, a window). */
export const LUMA_BLOWN = 222;

/**
 * The correction a picture needs on its own: a picture brighter than LUMA_TARGET comes down (at most 0.4 stop), and
 * one with a blown area has its highlights rolled off, so the wall reads as a light wall, not a white glare.
 */
export function exposureCorrection(s: LumaStats): ColorGrade {
  const exposure = clamp((LUMA_TARGET - s.yAvg) / 110, -0.4, 0.15);
  const highlights = -clamp((s.yHigh - (LUMA_BLOWN - 7)) / 40, 0, 0.5);
  return {
    ...(Math.abs(exposure) > 0.05 ? { exposure: Math.round(exposure * 100) / 100 } : {}),
    ...(highlights < -0.05 ? { highlights: Math.round(highlights * 100) / 100 } : {}),
  };
}

/** Grade that makes `target` look like `ref` (exposure, contrast, saturation, white balance). Pure. */
export function gradeToMatch(refStats: LumaStats, targetStats: LumaStats): ColorGrade {
  const exposure = clamp((refStats.yAvg - targetStats.yAvg) / 110, -1.2, 1.2);
  const refRange = Math.max(20, Math.min(235, refStats.yHigh) - refStats.yLow);
  const tgtRange = Math.max(20, Math.min(235, targetStats.yHigh) - targetStats.yLow);
  const contrast = clamp(refRange / tgtRange, 0.7, 1.5);
  const saturation = clamp(refStats.satAvg / Math.max(8, targetStats.satAvg), 0.7, 1.5);
  // Warm/cool uses opposing V (+red/-blue) and U (-red/+blue) shifts; green-magenta uses aligned U+V shift.
  const uDelta = refStats.uAvg - targetStats.uAvg;
  const vDelta = refStats.vAvg - targetStats.vAvg;
  const warmShift = vDelta - uDelta * 0.5;
  const temp = Math.round(clamp(6500 + warmShift * 40, 3500, 10000));
  const tint = Math.round(clamp(-(uDelta + vDelta) * 0.015, -0.5, 0.5) * 100) / 100;
  const grade: ColorGrade = {
    ...(Math.abs(exposure) > 0.03 ? { exposure: Math.round(exposure * 100) / 100 } : {}),
    ...(Math.abs(contrast - 1) > 0.03 ? { contrast: Math.round(contrast * 100) / 100 } : {}),
    ...(Math.abs(saturation - 1) > 0.04 ? { saturation: Math.round(saturation * 100) / 100 } : {}),
    ...(Math.abs(temp - 6500) > 150 ? { temp } : {}),
    ...(Math.abs(tint) > 0.04 ? { tint } : {}),
  };
  return grade;
}

export const BT709_OUTPUT_TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'] as const;

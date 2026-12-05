/**
 * Frame layout: where the picture actually is inside the frame, and what text is already burned into it.
 *
 * Reposted clips, screen captures and "video in a vertical template" footage often carry a picture band inside black
 * bars, with someone else's title in the bars and word-by-word captions burned over the picture. An editor sees this
 * at a glance and plans around it: crop into the picture, mask the foreign text, never add a second caption track on
 * top of the first, use the empty black for type. FRAME's other signals (shots, motion, quiet 3×3 cells) do not see
 * it, and OCR needs tesseract, which is often not installed.
 *
 * This reads it from six small grey frames, with no OCR and no model:
 * - rows with visible content are grouped into horizontal bands;
 * - a band is burned-in TEXT when it is thin, sparse and edge-dense along the row (letters), otherwise PICTURE;
 * - inside a picture band, a thin strip whose rows carry many strong luma jumps (> 90: white letters with a dark
 *   stroke, shadow or box) in most samples, far more than the picture around them, is burned-in text over the
 *   picture (captions, a lower third, a watermark). Text that is part of the scene (a shirt print, a sign) rarely
 *   has edges that hard, and a scene texture rarely keeps them at the same rows across samples;
 * - text "changes" when its letter pattern differs between samples (word captions); otherwise it is static (a title);
 * - gaps between bands are EMPTY: room for type that covers nothing.
 * It is a measurement with known limits: a dark picture's black areas read as empty, large display type on a plain
 * background can read as picture, and a tripod shot of a sharp, regular texture (a bookshelf, blinds) can read as
 * static text. Confirm on a frame before masking.
 */
import { runBinary } from './exec.ts';

export interface LayoutBand { y0: number; y1: number; x0: number; x1: number; kind: 'picture' | 'text'; changes: boolean }
export interface LayoutText { y0: number; y1: number; x0: number; x1: number; changes: boolean; where: 'margin' | 'picture' }
export interface FrameLayout {
  /** full-frame: content fills the frame. boxed: content sits in bands with black (or empty) space around it. */
  kind: 'full-frame' | 'boxed';
  /** Union of the picture bands (frame fractions). */
  picture?: { x0: number; y0: number; x1: number; y1: number };
  bands: LayoutBand[];
  /** Burned-in text, in the margins or over the picture. `changes`: different letters between samples (captions). */
  text: LayoutText[];
  /** Horizontal spans with no content in any sample (≥ 4% of the frame height). */
  empty: { y0: number; y1: number }[];
  /** Plain-language reading for an editor. */
  notes: string[];
  basis: string;
}

const BLACK = 40, EDGE = 30, STRONG = 90;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)]! : 0; };

/**
 * Do the letters differ between samples? Static text keeps its strong edges at the same pixels from sample to sample;
 * word captions do not, even when consecutive words have the same length.
 */
function textChanges(frames: Uint8Array[], gw: number, r0: number, r1: number): boolean {
  const sets = frames.map((f) => {
    const s = new Set<number>();
    for (let r = r0; r <= r1; r++) for (let x = 1; x < gw; x++) if (Math.abs(f[r * gw + x]! - f[r * gw + x - 1]!) > STRONG) s.add(r * gw + x);
    return s;
  });
  const kept: number[] = [];
  for (let i = 1; i < sets.length; i++) {
    const a = sets[i - 1]!, b = sets[i]!;
    if (a.size < 5 || b.size < 5) { if (a.size + b.size >= 5) kept.push(0); continue; }
    let k = 0; for (const p of a) if (b.has(p)) k++;
    kept.push(k / a.size);
  }
  // Measured: a static title keeps 0.99 of its edge pixels, a watermark over moving video about 0.75–0.95, word captions 0.2–0.5.
  return kept.length > 0 && median(kept) < 0.6;
}

/** Classify grey frames (row-major, `gw`×`gh`, values 0–255) into a layout. Pure: exported for tests. */
export function classifyLayout(frames: Uint8Array[], gw: number, gh: number): FrameLayout {
  const n = frames.length;
  const density = frames.map((f) => Array.from({ length: gh }, (_, r) => { let c = 0; for (let x = 0; x < gw; x++) if (f[r * gw + x]! > BLACK) c++; return c / gw; }));
  const edges = frames.map((f) => Array.from({ length: gh }, (_, r) => { let c = 0; for (let x = 1; x < gw; x++) if (Math.abs(f[r * gw + x]! - f[r * gw + x - 1]!) > EDGE) c++; return c; }));
  const strong = frames.map((f) => Array.from({ length: gh }, (_, r) => { let c = 0; for (let x = 1; x < gw; x++) if (Math.abs(f[r * gw + x]! - f[r * gw + x - 1]!) > STRONG) c++; return c; }));
  const active = Array.from({ length: gh }, (_, r) => {
    const ds = density.map((d) => d[r]!);
    return ds.reduce((a, b) => a + b, 0) / n > 0.02 || Math.max(...ds) > 0.08;
  });
  // Group active rows into bands, bridging gaps of a row or two (line spacing inside a caption block).
  const gap = Math.max(1, Math.round(gh * 0.008));
  const runs: [number, number][] = [];
  for (let r = 0; r < gh; r++) {
    if (!active[r]) continue;
    const last = runs.at(-1);
    if (last && r - last[1] <= gap + 1) last[1] = r; else runs.push([r, r]);
  }
  const xExtent = (a: number, b: number) => {
    let x0 = gw, x1 = -1;
    for (const f of frames) for (let r = a; r <= b; r++) for (let x = 0; x < gw; x++) if (f[r * gw + x]! > BLACK) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
    return { x0: r3(Math.max(0, x0) / gw), x1: r3(Math.max(x0, x1 + 1) / gw) };
  };
  const bands: (LayoutBand & { r0: number; r1: number })[] = runs.filter(([a, b]) => b - a + 1 >= 2).map(([a, b]) => {
    let dSum = 0, eSum = 0, eN = 0;
    for (let f = 0; f < n; f++) for (let r = a; r <= b; r++) {
      dSum += density[f]![r]!;
      if (density[f]![r]! > 0.02) { eSum += (edges[f]![r]! / gw) * 100; eN++; }
    }
    const h = (b - a + 1) / gh, d = dSum / ((b - a + 1) * n), e = eN ? eSum / eN : 0;
    const kind: LayoutBand['kind'] = h <= 0.14 && d < 0.4 && e >= 6 ? 'text' : 'picture';
    return { y0: r3(a / gh), y1: r3((b + 1) / gh), ...xExtent(a, b), kind, changes: kind === 'text' ? textChanges(frames, gw, a, b) : true, r0: a, r1: b };
  });
  const text: LayoutText[] = bands.filter((b) => b.kind === 'text').map((b) => ({ y0: b.y0, y1: b.y1, x0: b.x0, x1: b.x1, changes: b.changes, where: 'margin' as const }));
  // Text over the picture: rows with many strong jumps, well above the picture around them, in most samples.
  for (const b of bands.filter((x) => x.kind === 'picture' && x.r1 - x.r0 >= 12)) {
    const base = frames.map((_, f) => median(Array.from({ length: b.r1 - b.r0 + 1 }, (_, i) => edges[f]![b.r0 + i]!)));
    const hot = (r: number) => frames.filter((_, f) => strong[f]![r]! >= gw * 0.03 && edges[f]![r]! >= Math.max(gw * 0.06, base[f]! * 2)).length >= Math.ceil(n / 2);
    const strips: [number, number][] = [];
    for (let r = b.r0 + 1; r < b.r1; r++) {
      if (!hot(r)) continue;
      const last = strips.at(-1);
      if (last && r - last[1] <= 2) last[1] = r; else strips.push([r, r]);
    }
    for (const [a, z] of strips) {
      const h = (z - a + 1) / gh;
      if (h < 0.008 || h > 0.09) continue;
      let x0 = gw, x1 = -1;
      for (const f of frames) for (let r = a; r <= z; r++) for (let x = 1; x < gw; x++) if (Math.abs(f[r * gw + x]! - f[r * gw + x - 1]!) > EDGE) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
      text.push({ y0: r3(a / gh), y1: r3((z + 1) / gh), x0: r3(Math.max(0, x0 - 1) / gw), x1: r3(Math.min(gw, x1 + 1) / gw), changes: textChanges(frames, gw, a, z), where: 'picture' });
    }
  }
  text.sort((x, y) => x.y0 - y.y0);
  const covered = bands.reduce((s, b) => s + (b.y1 - b.y0), 0);
  const pics = bands.filter((b) => b.kind === 'picture');
  const empty: FrameLayout['empty'] = [];
  let prev = 0;
  for (const b of [...bands, { y0: 1, y1: 1 }]) { if (b.y0 - prev >= 0.04) empty.push({ y0: r3(prev), y1: r3(b.y0) }); prev = Math.max(prev, b.y1); }
  const full = covered >= 0.85 && bands.every((b) => b.kind === 'picture') && pics.every((b) => b.x1 - b.x0 >= 0.85);
  const basis = `${n} grey samples at ${gw}×${gh}: row content density, horizontal edge density, letter-pattern change between samples (no OCR)`;
  const out = bands.map(({ r0: _a, r1: _b, ...rest }) => rest);
  const span = (a: number, b: number) => `${a.toFixed(2)}–${b.toFixed(2)}`;
  const textNotes = text.map((t) => `burned-in text ${t.where === 'picture' ? 'over the picture' : 'in the margin'} at y ${span(t.y0, t.y1)}, x ${span(t.x0, t.x1)} (${t.changes ? 'changing between samples: likely word captions' : 'static: a title, label or watermark'}). It is not yours: ${t.changes ? 'do not add a second caption track over it; mask it, crop past it, or keep captions off' : 'mask it or crop past it'}, and never place your own type on it.`);
  if (!bands.length) return { kind: 'full-frame', bands: out, text, empty, notes: ['no visible content in the samples (black or near-black footage)'], basis };
  if (full) return { kind: 'full-frame', bands: out, text, empty, notes: textNotes, basis };
  const picture = pics.length ? { x0: Math.min(...pics.map((b) => b.x0)), y0: Math.min(...pics.map((b) => b.y0)), x1: Math.max(...pics.map((b) => b.x1)), y1: Math.max(...pics.map((b) => b.y1)) } : undefined;
  const notes: string[] = [];
  if (picture) {
    const fill = r3(Math.min(1 / Math.max(0.05, picture.y1 - picture.y0), 1 / Math.max(0.05, picture.x1 - picture.x0)));
    notes.push(`the picture fills only y ${span(picture.y0, picture.y1)}, x ${span(picture.x0, picture.x1)} of the frame; the rest is black or empty. Shown as is, the subject is small on a phone. Cropping to the picture's height needs about ${Math.min(1 / Math.max(0.05, picture.y1 - picture.y0), 9).toFixed(1)}× (frame {clip, base, focus: {x: ${((picture.x0 + picture.x1) / 2).toFixed(2)}, y: ${((picture.y0 + picture.y1) / 2).toFixed(2)}}}); check that the source resolution holds up at that scale.`);
    void fill;
  }
  notes.push(...textNotes);
  for (const e of empty.filter((x) => x.y1 - x.y0 >= 0.08)) notes.push(`empty space at y ${span(e.y0, e.y1)}: room for type that covers nothing, if the frame is kept as is.`);
  return { kind: 'boxed', ...(picture && { picture }), bands: out, text, empty, notes, basis };
}

/** Sample six frames of a video and read its layout. */
export async function frameLayout(ffmpeg: string, file: string, dur: number, w: number, h: number, signal?: AbortSignal): Promise<FrameLayout | undefined> {
  if (!(dur > 0) || !w || !h) return undefined;
  const gw = 180, gh = Math.min(400, Math.max(2, Math.round((gw * h) / w / 2) * 2));
  const times = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map((f) => r3(f * dur));
  const frames: Uint8Array[] = [];
  for (const t of times) {
    if (signal?.aborted) return undefined;
    const b = await runBinary(ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${gw}:${gh}:flags=area,format=gray`, '-f', 'rawvideo', '-']).catch(() => undefined);
    if (b && b.length >= gw * gh) frames.push(new Uint8Array(b.buffer, b.byteOffset, gw * gh));
  }
  return frames.length >= 3 ? classifyLayout(frames, gw, gh) : undefined;
}

/** Burned-in text that overlaps the horizontal span y0–y1 (frame fractions). */
export function textIn(layout: FrameLayout | undefined, y0: number, y1: number): LayoutText[] {
  return (layout?.text ?? []).filter((t) => t.y1 > y0 && t.y0 < y1);
}

/** The source seems to carry its own word captions: changing text in the lower two-thirds. A measurement, not OCR. */
export function burnedCaptions(layout: FrameLayout | undefined): LayoutText | undefined {
  return (layout?.text ?? []).find((t) => t.changes && (t.y0 + t.y1) / 2 > 0.33 && t.y1 - t.y0 <= 0.12);
}

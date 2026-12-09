/**
 * Review sheets: the rendered video as a viewer meets it, in one image an agent can actually look at.
 *
 * A reviewer judges an edit from frames at the moments that matter (cuts, graphic entrances, held keys), seen at the
 * size of a phone, not at 1080 px full-screen where any type looks fine. One labelled sheet does that in a single
 * image instead of sixteen separate PNGs.
 *
 * - phoneSheet: frames at given times, each cell drawn at 300 px wide for a portrait frame (a phone shows it 390 pt
 *   wide, so the cell is about 3/4 of phone size) or 600 px for landscape. Type that is hard to read here will be hard
 *   to read on a phone.
 * - compareSheet: two renders at matched moments, side by side, under neutral labels (A/B), so a reviewer can judge
 *   them without knowing which is which.
 */
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { probe, ffmpegInfo } from '../../media/src/ffmpeg.ts';
import { runBinary } from '../../media/src/exec.ts';
import { canvasModule } from '../../motion/src/vector.ts';

export interface SheetItem { t: number; label?: string }
export interface SheetResult { sheets: string[]; cell: { w: number; h: number }; frames: number; note: string }

const LABEL_H = 44, GAP = 8;
const FONT = '"Segoe UI", "Nirmala UI", "Noto Sans", "Noto Sans Devanagari", "Noto Sans Gujarati", "Yu Gothic UI", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';
const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

/** Cell width at review scale: portrait frames 300 px (≈ 3/4 of a 390 pt phone), landscape 600 px (≈ 3/4 of 844 pt). */
export function cellWidth(w: number, h: number): number { return w >= h * 1.2 ? 600 : 300; }

async function grab(ff: string, video: string, t: number, w: number, h: number): Promise<Buffer | undefined> {
  const b = await runBinary(ff, ['-v', 'error', '-ss', String(Math.max(0, t)), '-i', video, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=lanczos`, '-f', 'image2pipe', '-vcodec', 'png', '-']).catch(() => undefined);
  return b && b.length > 100 ? b : undefined;
}

function clampTimes(items: SheetItem[], dur: number): SheetItem[] {
  const seen = new Set<number>();
  return items.map((i) => ({ ...i, t: Math.round(Math.max(0, Math.min(Math.max(0, dur - 0.05), i.t)) * 100) / 100 }))
    .filter((i) => (seen.has(i.t) ? false : (seen.add(i.t), true))).sort((a, b) => a.t - b.t);
}

function fitText(ctx: { measureText(s: string): { width: number } }, s: string, max: number): string {
  if (ctx.measureText(s).width <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ctx.measureText(`${s.slice(0, m)}…`).width <= max) lo = m; else hi = m - 1; }
  return `${s.slice(0, lo)}…`;
}

/** Frames of `video` at `items` (time + short label), as labelled sheets of up to `perSheet` cells. */
export async function phoneSheet(video: string, out: string, items: SheetItem[], opts: { perSheet?: number; cols?: number } = {}): Promise<SheetResult> {
  const ff = (await ffmpegInfo()).ffmpeg;
  const v = await probe(video);
  if (!v.w || !v.h) throw new Error(`${video}: no video stream`);
  const cw = cellWidth(v.w, v.h), ch = Math.round((cw * v.h) / v.w / 2) * 2;
  const cols = opts.cols ?? (cw === 300 ? 4 : 2);
  const per = Math.max(1, opts.perSheet ?? (cw === 300 ? 8 : 6));
  const list = clampTimes(items, v.dur);
  const { createCanvas, loadImage } = canvasModule();
  const sheets: string[] = [];
  await fsp.mkdir(path.dirname(out), { recursive: true });
  for (let s = 0; s * per < list.length; s++) {
    const page = list.slice(s * per, (s + 1) * per);
    const rows = Math.ceil(page.length / cols), ncol = Math.min(cols, page.length);
    const canvas = createCanvas(GAP + ncol * (cw + GAP), GAP + rows * (ch + LABEL_H + GAP));
    const g = canvas.getContext('2d');
    g.fillStyle = '#1c1c1c'; g.fillRect(0, 0, canvas.width, canvas.height);
    for (const [i, it] of page.entries()) {
      const x = GAP + (i % cols) * (cw + GAP), y = GAP + Math.floor(i / cols) * (ch + LABEL_H + GAP);
      const png = await grab(ff, video, it.t, cw, ch);
      if (png) g.drawImage(await loadImage(png), x, y, cw, ch);
      else { g.fillStyle = '#400'; g.fillRect(x, y, cw, ch); }
      g.fillStyle = '#f2f2f2'; g.font = `600 15px ${FONT}`; g.textBaseline = 'top';
      g.fillText(fmt(it.t), x + 2, y + ch + 5);
      if (it.label) { g.fillStyle = '#b8b8b8'; g.font = `13px ${FONT}`; g.fillText(fitText(g, it.label, cw - 4), x + 2, y + ch + 24); }
    }
    const file = list.length > per ? out.replace(/(\.png)?$/i, `-${s + 1}.png`) : out.endsWith('.png') ? out : `${out}.png`;
    await fsp.writeFile(file, canvas.toBuffer('image/png'));
    sheets.push(file);
  }
  return { sheets, cell: { w: cw, h: ch }, frames: list.length, note: `each frame is drawn ${cw} px wide, about 3/4 of its size on a phone: type that is hard to read here is hard to read there` };
}

/**
 * Several renders at matched moments, one row per moment: video k at `times[k][i]`. Labels are neutral (A, B, …);
 * the caller decides which render gets which letter. Two renders of a portrait reel share a row with the next moment.
 */
export async function lineupSheet(videos: string[], out: string, times: number[][], opts: { labels?: string[]; notes?: string[]; perSheet?: number } = {}): Promise<SheetResult> {
  if (videos.length < 2 || videos.length > 4) throw new Error('a line-up compares 2 to 4 renders');
  const ff = (await ffmpegInfo()).ffmpeg;
  const vs = await Promise.all(videos.map((v) => probe(v)));
  if (vs.some((v) => !v.w || !v.h)) throw new Error('every render needs a picture');
  const cw = cellWidth(vs[0]!.w!, vs[0]!.h!), hs = vs.map((v) => Math.round((cw * v.h!) / v.w! / 2) * 2), ch = Math.max(...hs);
  const labels = opts.labels ?? videos.map((_, i) => String.fromCharCode(65 + i));
  const n = Math.min(...times.map((t) => t.length));
  const rowsOf = Array.from({ length: n }, (_, i) => ({ ts: vs.map((v, k) => Math.max(0, Math.min(v.dur - 0.05, times[k]![i]!))), note: opts.notes?.[i] }));
  const groupsPerRow = cw === 300 && videos.length === 2 ? 2 : 1;
  const per = Math.max(1, opts.perSheet ?? (cw === 300 ? (videos.length === 2 ? 4 : 2) : 3));
  const { createCanvas, loadImage } = canvasModule();
  const sheets: string[] = [];
  await fsp.mkdir(path.dirname(out), { recursive: true });
  const gw = videos.length * (cw + GAP) - GAP;
  for (let s = 0; s * per < rowsOf.length; s++) {
    const page = rowsOf.slice(s * per, (s + 1) * per);
    const rows = Math.ceil(page.length / groupsPerRow);
    const canvas = createCanvas(GAP + Math.min(groupsPerRow, page.length) * (gw + GAP * 3), GAP + rows * (ch + LABEL_H + GAP));
    const g = canvas.getContext('2d');
    g.fillStyle = '#1c1c1c'; g.fillRect(0, 0, canvas.width, canvas.height);
    for (const [i, r] of page.entries()) {
      const x = GAP + (i % groupsPerRow) * (gw + GAP * 3), y = GAP + Math.floor(i / groupsPerRow) * (ch + LABEL_H + GAP);
      for (const [k, file] of videos.entries()) {
        const png = await grab(ff, file, r.ts[k]!, cw, hs[k]!);
        const xx = x + k * (cw + GAP);
        if (png) g.drawImage(await loadImage(png), xx, y, cw, hs[k]!); else { g.fillStyle = '#400'; g.fillRect(xx, y, cw, hs[k]!); }
        g.fillStyle = '#f2f2f2'; g.font = `600 15px ${FONT}`; g.textBaseline = 'top';
        g.fillText(`${labels[k]} · ${fmt(r.ts[k]!)}`, xx + 2, y + ch + 5);
      }
      if (r.note) { g.fillStyle = '#b8b8b8'; g.font = `13px ${FONT}`; g.fillText(fitText(g, r.note, gw - 4), x + 2, y + ch + 24); }
    }
    const file = rowsOf.length > per ? out.replace(/(.png)?$/i, `-${s + 1}.png`) : out.endsWith('.png') ? out : `${out}.png`;
    await fsp.writeFile(file, canvas.toBuffer('image/png'));
    sheets.push(file);
  }
  return { sheets, cell: { w: cw, h: ch }, frames: n * videos.length, note: `renders side by side at matched moments, each frame ${cw} px wide (about 3/4 of phone size); labels are neutral` };
}

/** Two renders at matched moments: A at `times[i]`, B at `timesB?.[i] ?? times[i]`. */
export function compareSheet(a: string, b: string, out: string, times: number[], opts: { timesB?: number[]; labels?: [string, string]; notes?: string[]; perSheet?: number } = {}): Promise<SheetResult> {
  return lineupSheet([a, b], out, [times, opts.timesB ?? times], { ...(opts.labels && { labels: opts.labels }), ...(opts.notes && { notes: opts.notes }), ...(opts.perSheet && { perSheet: opts.perSheet }) });
}

/** Times at the same fractions of each video's duration, for renders of different lengths. */
export function proportionalTimes(durA: number, durB: number, n: number): { a: number[]; b: number[] } {
  const [a, b] = fractionTimes([durA, durB], n);
  return { a: a!, b: b! };
}

/** n moments at the same fractions of each duration (the middle of n equal parts). */
export function fractionTimes(durs: number[], n: number): number[][] {
  const f = Array.from({ length: n }, (_, i) => (i + 0.5) / n);
  return durs.map((d) => f.map((x) => Math.round(x * d * 100) / 100));
}

/**
 * What to ask of every frame on a sheet (skills/directing-an-edit §9). Questions, not scores: the answers are the
 * reviewer's judgment, and "stop when every answer is yes" replaces "stop when QA is empty".
 */
export const CRITIQUE_QUESTIONS = [
  'Subject: is the person or thing that matters clear and big enough at this size, and framed with intent?',
  'Read order: is there one thing the eye reads first, then second (size, weight, colour), or does everything shout?',
  'Legibility: can every word be read at this size? If you squint, the viewer on a phone cannot read it.',
  'Collisions: does any type cover a face, the product, the action, or text already in the picture?',
  'Restraint: can you name the reason for every graphic, move and effect? Remove what has none.',
  'Captions: do pages break where speech breaks, keep names and numbers whole, and never repeat a title on screen?',
  'Consistency: do the same roles (headline, label, caption) keep the same font, colour and place across the piece?',
  'Craft defects: anything mirrored, soft from over-enlargement, badly masked, or with band edges that do not match the picture?',
  'Cuts: do neighbouring frames across a cut differ enough to feel intended, and match in colour and exposure?',
  'Open and close: does the first frame tell the viewer why to stay, and does the last land on a finished thought?',
] as const;

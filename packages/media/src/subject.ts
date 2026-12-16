/**
 * Where a presenter's head sits, without a face model: a talking head shot against a plain backdrop (a wall) is the
 * one thing in the top of the frame that is not the wall. The first rows that differ from the wall are the top of the
 * head; the width of what differs a little lower is the head's width, and a head is about 1.3× as tall as it is wide.
 * Frames whose top is not plain (a room, a street) give nothing: the caller keeps its default framing.
 */
import { runBinary } from './exec.ts';

export interface HeadBox { /** centre, frame fractions */ x: number; y: number; /** height, frame fraction */ h: number }

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The head in one grey frame (`gw`×`gh` bytes), or undefined when the backdrop is not plain. */
export function headOnPlain(px: Uint8Array, gw: number, gh: number): HeadBox | undefined {
  // The wall: the top tenth of the frame, which must be nearly one shade.
  const top = Math.max(2, Math.round(gh * 0.06));
  const wall: number[] = [];
  for (let y = 0; y < top; y++) for (let x = 0; x < gw; x++) wall.push(px[y * gw + x]!);
  wall.sort((a, b) => a - b);
  const bg = wall[wall.length >> 1]!;
  const spread = wall[Math.floor(wall.length * 0.9)]! - wall[Math.floor(wall.length * 0.1)]!;
  if (spread > 24) return undefined;
  const fg = (x: number, y: number) => Math.abs(px[y * gw + x]! - bg) > 30;
  const x0 = Math.round(gw * 0.1), x1 = Math.round(gw * 0.9);
  const span = (y: number): [number, number] | undefined => {
    let a = -1, b = -1;
    for (let x = x0; x < x1; x++) if (fg(x, y)) { if (a < 0) a = x; b = x; }
    return a >= 0 && b - a >= 2 ? [a, b] : undefined;
  };
  // The top of the head: the first row, in four that each differ from the wall.
  let headTop = -1;
  for (let y = top; y < gh * 0.8 && headTop < 0; y++) if ([0, 1, 2, 3].every((d) => span(y + d))) headTop = y;
  if (headTop < 0) return undefined;
  // Its width: the widest of the rows a little below the top (the hair narrows above, the shoulders widen below).
  const rows: [number, number][] = [];
  const unit = Math.max(1, Math.round(gh * 0.012));
  for (let y = headTop + 2 * unit; y < headTop + 8 * unit && y < gh; y++) { const s = span(y); if (s) rows.push(s); }
  if (rows.length < 3) return undefined;
  const widths = rows.map(([a, b]) => b - a + 1).sort((a, b) => a - b);
  const w = widths[Math.floor(widths.length * 0.75)]!;
  const cx = rows.reduce((s, [a, b]) => s + (a + b) / 2, 0) / rows.length;
  const h = 1.3 * w; // square pixels: the frames are scaled keeping the aspect
  if (w < gw * 0.08 || w > gw * 0.8) return undefined;
  return { x: r3(cx / gw), y: r3((headTop + h / 2) / gh), h: r3(h / gh) };
}

/** The presenter's head over a video, from five frames: the median of the frames that show one. */
export async function presenterHead(ffmpeg: string, file: string, dur: number, w: number, h: number, signal?: AbortSignal): Promise<HeadBox | undefined> {
  if (!(dur > 0) || !w || !h) return undefined;
  const gw = 90, gh = Math.max(2, Math.round((gw * h) / w / 2) * 2);
  const found: HeadBox[] = [];
  for (const f of [0.15, 0.3, 0.5, 0.7, 0.85]) {
    if (signal?.aborted) return undefined;
    const b = await runBinary(ffmpeg, ['-v', 'error', '-ss', String(r3(f * dur)), '-i', file, '-frames:v', '1', '-vf', `scale=${gw}:${gh}:flags=area,format=gray`, '-f', 'rawvideo', '-']).catch(() => undefined);
    if (!b || b.length < gw * gh) continue;
    const box = headOnPlain(new Uint8Array(b.buffer, b.byteOffset, gw * gh), gw, gh);
    if (box) found.push(box);
  }
  if (found.length < 3) return undefined;
  const med = (k: keyof HeadBox) => found.map((x) => x[k]).sort((a, b) => a - b)[found.length >> 1]!;
  return { x: med('x'), y: med('y'), h: med('h') };
}

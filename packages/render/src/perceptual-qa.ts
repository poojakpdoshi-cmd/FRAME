/**
 * Checks for two faults FRAME's own reels shipped with that the timeline looked fine for:
 *
 * - spread word timing: a recogniser that gives only segment times leaves FRAME (or another tool) to spread the
 *   words over the segment by length. Captions cut to those words run up to a second off the voice. The flag that
 *   says so can be lost (a JSON export, an import), so the words are read for the spread's signature itself:
 *   runs of words whose length on screen is proportional to their letters, or all equal, with no natural pauses.
 * - a blurred face: a whole-frame blur (a focus pull, a gaussian blur) while someone is talking softens the face
 *   people are watching. Over a pause, or confined by a mask, it is a deliberate accent.
 */
import { isPulse, type Clip, type Effect } from '../../core/src/index.ts';

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const cv = (xs: number[]) => { const m = mean(xs); return m > 0 ? Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) / m : 0; };

/** Words in a row that must look spread before they count (one short phrase). */
const RUN = 6;

/**
 * The share of words whose timing has the spread signature, and the time spans it covers.
 * A real word-timestamp recogniser varies a word's time per letter by far more than 6 % over six words in a row.
 */
export function spreadTiming(words: { w: string; s: number; e: number }[]): { share: number; spans: [number, number][] } {
  const ws = [...words].filter((w) => Number.isFinite(w.s) && Number.isFinite(w.e) && w.e > w.s).sort((a, b) => a.s - b.s);
  if (ws.length < RUN) return { share: 0, spans: [] };
  const marked = new Array<boolean>(ws.length).fill(false);
  for (let i = 0; i + RUN <= ws.length; i++) {
    const win = ws.slice(i, i + RUN);
    // Spread words follow each other closely: no word is separated from the next by a real pause.
    if (win.some((w, j) => j > 0 && (w.s - win[j - 1]!.e < -0.005 || w.s - win[j - 1]!.e > 0.25))) continue;
    const perLetter = win.map((w) => (w.e - w.s) / (w.w.length + 1));
    const dur = win.map((w) => w.e - w.s);
    if (cv(perLetter) < 0.06 || cv(dur) < 0.03) for (let j = i; j < i + RUN; j++) marked[j] = true;
  }
  const spans: [number, number][] = [];
  ws.forEach((w, i) => {
    if (!marked[i]) return;
    const last = spans.at(-1);
    if (last && w.s - last[1] < 0.5) last[1] = w.e; else spans.push([w.s, w.e]);
  });
  return { share: marked.filter(Boolean).length / ws.length, spans };
}

/** A blur stronger than this (gaussian sigma at 1080 px) visibly softens a face. */
const SOFT = 3;

export interface BlurSpan { from: number; to: number; kind: 'focus' | 'blur'; tag?: string }

/**
 * Where a clip's own effects blur the whole frame, in the clip's output seconds. A clip with a mask is left out:
 * its blur may be confined to the masked region, and the face outside it stays sharp.
 */
export function wholeFrameBlur(clip: Pick<Clip, 'fx'>, dur: number): BlurSpan[] {
  const fx = (clip.fx ?? []) as Effect[];
  if (fx.some((f) => f.type === 'mask')) return [];
  const out: BlurSpan[] = [];
  for (const f of fx) {
    if (isPulse(f) && f.type === 'focus') {
      // The pull's three steps (as rendered): sigma 14·amt, then /2.5, then /7, each a third of its length.
      const s = 14 * f.amt, k = f.d / 3;
      const steps = [s, s / 2.5, s / 7].filter((x) => x >= SOFT).length;
      if (steps) out.push({ from: f.at, to: Math.min(dur, f.at + steps * k), kind: 'focus', ...(f.tag && { tag: f.tag }) });
    } else if (f.type === 'blur' && f.sigma >= SOFT) {
      out.push({ from: 0, to: dur, kind: 'blur' });
    }
  }
  return out;
}

/** Seconds of speech inside [a, b]. */
export function speechWithin(words: { s: number; e: number }[], a: number, b: number): number {
  return words.reduce((sum, w) => sum + Math.max(0, Math.min(b, w.e) - Math.max(a, w.s)), 0);
}

/**
 * Take edges in the cut: never show the recording starting.
 *
 * A speaker who props up a phone and presses record is seen reaching back while the frame swings into place, and
 * usually starts talking before that is over. `TakeEdge.head` is the source second the picture is steady from
 * (measured from the picture by the media package; the audio cannot show it). `clean` keeps every word and removes
 * the sight of it, the way an editor would:
 *  - no word before the picture settles: the shot starts where it settles;
 *  - words before it, and a shot from another take to cut from: a J-cut. The outgoing shot stays on screen (its own
 *    steady footage after its out-point first, then its last frame held) while the new take's first words play, and
 *    the new take's picture comes in once it is steady;
 *  - words before it and nothing to cut from (the opening shot, or the same take continuing): the first steady
 *    frame is held under those words, and the picture moves on from that same frame.
 * At the end of a take only a silent stretch is trimmed: words said while reaching for the camera are kept, and noted.
 */
import { newClip, type Clip, type Timeline, type Word } from './timeline.ts';
import { shiftFx } from './effects.ts';

export interface TakeEdge {
  /** Source second the picture is steady from (0 when it starts steady). */
  head: number;
  /** Source second the picture stays steady until (the media duration when it ends steady). */
  tail: number;
  /** How far the picture moved before `head` / after `tail` (frame widths); 0 means no edge. */
  headMove: number;
  tailMove: number;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
/** A container can outlast its video stream by a frame or two: nothing is read from the last tenth of a second. */
const END = 0.1;

/** A shot whose picture runs at its own pace from `in` (no retiming, freeze, held frame or transition in). */
const plain = (c: Clip) => c.speed === 1 && !c.speedRamp?.length && !c.reverse && !(c.freeze ?? 0) && c.hold === undefined;

/** The look of a shot, for a frame held from it. */
const look = (c: Clip): Partial<Clip> => ({ fit: c.fit, cx: c.cx, cy: c.cy, base: c.base, ...(c.flip && { flip: true }), ...(c.focus && { focus: { ...c.focus } }) });

/** Steady footage after `c.out` that holds no word: how long a J-cut can keep the outgoing shot on screen. */
function tailHandle(c: Clip, words: Word[] | undefined, edge: TakeEdge | undefined, dur: number): number {
  const next = words?.find((w) => (w.s + w.e) / 2 > c.out);
  const limit = Math.min(dur - END, edge && edge.tailMove > 0 ? edge.tail : Infinity, next ? next.s - 0.05 : Infinity);
  return Math.max(0, limit - c.out);
}

/**
 * Apply the take edges to the cut (in place). Returns one note per change, and a note for every take end that
 * moves while words are still spoken.
 */
export function settleEdges(
  tl: Timeline,
  transcripts: Record<string, Word[] | undefined>,
  edges: Record<string, TakeEdge | undefined>,
  durOf: (src: string) => number,
): string[] {
  const F = 1 / tl.settings.fps;
  const notes: string[] = [];
  for (let i = 0; i < tl.clips.length; i++) {
    const c = tl.clips[i]!;
    const E = edges[c.src];
    if (!E || E.headMove <= 0 || c.in >= E.head - F / 2 || !plain(c)) continue;
    const S = E.head;
    const end = Math.min(S, c.out);
    const early = (transcripts[c.src] ?? []).filter((w) => w.e > c.in + 0.02 && w.s < end - 0.02);
    const said = early.map((w) => w.w).join(' ');
    if (!early.length) {
      if (c.out <= S + F) {
        tl.clips.splice(i--, 1);
        notes.push(`  ${c.id} removed: ${c.src} ${r2(c.in)}-${r2(c.out)} shows the camera starting (steady from ${r2(S)}s) and holds no word`);
      } else {
        const dt = S - c.in;
        c.in = S;
        if (c.fx) c.fx = shiftFx(c.fx, -dt);
        notes.push(`  ${c.id} starts at ${r2(S)}s: before that the camera is starting (${r2(dt)}s cut, no word lost)`);
      }
      continue;
    }
    const prev = tl.clips[i - 1];
    const d = end - c.in;
    if (c.out > S + F && prev && prev.src !== c.src && plain(prev) && !c.trans && !prev.lcut && !c.jcut) {
      // J-cut: the outgoing shot stays up while the new take's first words play.
      const h = tailHandle(prev, transcripts[prev.src], edges[prev.src], durOf(prev.src));
      const e = h >= 2 * F ? Math.min(d, h) : 0;
      prev.out += e;
      const r = d - e;
      if (r >= F) {
        // Not enough steady footage after it: its last frame holds (a slow push keeps a longer hold alive).
        const at = Math.min(prev.out, durOf(prev.src) - END) - F;
        const held = newClip(tl, prev.src, at, at + F, { ...look(prev), freeze: r2(r), mute: true, ...(r >= 0.4 && { push: 0.03 }) });
        tl.clips.splice(i++, 0, held);
      }
      c.in = end;
      c.jcut = r2(d);
      if (c.fx) c.fx = shiftFx(c.fx, -d);
      const over = [e >= F ? `${r2(e)}s of its steady tail` : '', r >= F ? `its last frame held ${r2(r)}s` : ''].filter(Boolean).join(' + ');
      notes.push(`  j-cut into ${c.id}: "${said}" starts over ${prev.id} (${over}); ${c.src} is steady from ${r2(S)}s`);
      continue;
    }
    // Nothing to cut from: hold the first steady frame under the early words; the picture moves on from it.
    const at = Math.min(S, durOf(c.src) - END);
    const why = i === 0 ? 'the opening shot has nothing to cut from' : 'the same take continues';
    if (c.out <= S + F) {
      c.hold = at;
    } else {
      const held = newClip(tl, c.src, c.in, end, { ...look(c), vol: c.vol, mute: c.mute, hold: at, ...(c.fx && { fx: c.fx }) });
      tl.clips.splice(i++, 0, held);
      c.in = end;
      if (c.fx) c.fx = shiftFx(c.fx, -d);
    }
    notes.push(`  ${c.id}: "${said}" plays over the first steady frame (${c.src} @ ${r2(at)}s) — ${why}`);
  }
  // Take ends: trim a silent stretch after the picture starts moving. When words are still being said, they play over
  // the last steady frame (held, pushing in slowly): the viewer never sees the camera being reached for.
  for (let i = 0; i < tl.clips.length; i++) {
    const c = tl.clips[i]!;
    const E = edges[c.src];
    if (!E || E.tailMove <= 0 || c.out <= E.tail + F / 2 || !plain(c)) continue;
    const late = (transcripts[c.src] ?? []).filter((w) => w.e > E.tail + 0.02 && w.s < c.out - 0.02);
    if (late.length) {
      const at = Math.max(0, Math.min(E.tail, durOf(c.src) - END) - F);
      const d = c.out - E.tail;
      const pushIn = d >= 0.4 ? { push: 0.03 } : {};
      if (E.tail <= c.in + F) {
        c.hold = at;
        if (d >= 0.4 && !c.push) c.push = 0.03;
      } else {
        const off = E.tail - c.in;
        const held = newClip(tl, c.src, E.tail, c.out, { ...look(c), vol: c.vol, mute: c.mute, hold: at, ...pushIn, ...(c.lcut && { lcut: c.lcut }), ...(c.fx && { fx: shiftFx(c.fx, -off) }) });
        delete c.lcut;
        c.out = E.tail;
        tl.clips.splice(++i, 0, held);
      }
      notes.push(`  ${c.id}: "${late.map((w) => w.w).join(' ')}" plays over the last steady frame (${c.src} @ ${r2(at)}s) — from ${r2(E.tail)}s the camera is being reached for`);
      continue;
    }
    if (E.tail <= c.in + F) {
      tl.clips.splice(i--, 1);
      notes.push(`  ${c.id} removed: ${c.src} ${r2(c.in)}-${r2(c.out)} shows the camera being reached for and holds no word`);
    } else {
      notes.push(`  ${c.id} ends at ${r2(E.tail)}s: after that the camera is being reached for (${r2(c.out - E.tail)}s cut, no word lost)`);
      c.out = E.tail;
    }
  }
  return notes;
}

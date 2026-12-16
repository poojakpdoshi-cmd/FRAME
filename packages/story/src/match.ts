/**
 * Matched framing between takes: a talk recorded in several takes jumps when the head changes size or place at a
 * join. Each take is enlarged (never shrunk, at most `maxScale`) so its head is the size of the largest one, and
 * its zoom is centred so the head lands where that take's head is. Pure: heads in, `frame` ops out.
 */
export interface HeadAt { x: number; y: number; h: number }
export interface FramingClip { id: string; src: string; base: number }

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/**
 * Zoom about a focus point (fx, fy) by B maps a picture point p to B·p − f·(B − 1) (the renderer's static zoom and
 * its zoom envelopes alike), so the focus that puts the head at `to` is (B·p − to) / (B − 1).
 */
export function focusFor(p: number, to: number, B: number): number {
  return B > 1.001 ? clamp((B * p - to) / (B - 1), 0, 1) : 0.5;
}

export function matchFraming(clips: FramingClip[], heads: Record<string, HeadAt | undefined>, o: { maxScale?: number; ref?: string } = {}): { ops: Record<string, unknown>[]; notes: string[] } {
  const maxScale = o.maxScale ?? 1.2;
  const srcs = [...new Set(clips.map((c) => c.src))].filter((s) => heads[s]);
  if (srcs.length < 2) return { ops: [], notes: srcs.length ? [] : ['match framing: no head found in the takes'] };
  const ref = o.ref && heads[o.ref] ? o.ref : srcs.reduce((a, b) => (heads[b]!.h > heads[a]!.h ? b : a));
  const R = heads[ref]!;
  const ops: Record<string, unknown>[] = [], notes: string[] = [];
  for (const s of srcs) {
    if (s === ref) continue;
    const h = heads[s]!;
    const B = r3(clamp(R.h / h.h, 1, maxScale));
    // Under 2% bigger and 1.5% off: already one shoot.
    if (B < 1.02 && Math.abs(h.x - R.x) < 0.015 && Math.abs(h.y - R.y) < 0.015) continue;
    const scale = Math.max(B, 1.04); // a take that is the right size but off-centre gets just enough room to move
    const focus = { x: r3(focusFor(h.x, R.x, scale)), y: r3(focusFor(h.y, R.y, scale)) };
    for (const c of clips.filter((x) => x.src === s)) ops.push({ op: 'frame', clip: c.id, base: r3(Math.max(c.base, 1) * scale), focus });
    notes.push(`match framing ${s}: head ${h.h} at ${h.x},${h.y} -> ${ref}'s ${R.h} at ${R.x},${R.y} (×${scale}, focus ${focus.x},${focus.y})`);
  }
  return { ops, notes };
}

/**
 * Dialogue levelling: an editor sets clip gain so every take sits at the same speech level before the mix,
 * because takes recorded minutes apart (a step closer to the phone, a different room) jump in loudness at
 * the cut, and a master loudness pass cannot fix a jump inside the piece.
 *
 * Each take's level is the median of its words' peak levels over the parts the edit uses; the target is the
 * median over all words the edit uses, so the takes meet in the middle. Pure: the engine supplies envelopes.
 */
import type { Envelope } from './pace.ts';
import type { Word } from './timeline.ts';

export interface LevelOptions {
  /** Differences smaller than this (dB) are left alone: inaudible, and every gain change is a risk. */
  min?: number;
  /** The most gain applied to one take (dB), up or down. */
  max?: number;
}
export interface TakeLevel { src: string; level: number; words: number; gainDb: number }

function wordPeak(env: Envelope, w: Word): number | undefined {
  const k0 = Math.max(0, Math.floor(w.s / env.hop)), k1 = Math.min(env.db.length, Math.ceil(w.e / env.hop));
  return k1 > k0 ? Math.max(...env.db.slice(k0, k1)) : undefined;
}
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const r1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The gain for each take. `used` lists the source ranges the edit plays; `words` and `envs` are per source.
 * A take with fewer than 4 measured words is not judged (too little to trust).
 */
export function levelTakes(used: { src: string; in: number; out: number }[], words: Record<string, Word[] | undefined>, envs: Record<string, Envelope | undefined>, o: LevelOptions = {}): TakeLevel[] {
  const min = o.min ?? 1, max = o.max ?? 6;
  const per = new Map<string, number[]>();
  for (const u of used) {
    const env = envs[u.src];
    if (!env) continue;
    for (const w of words[u.src] ?? []) {
      if (w.s < u.in - 1e-6 || w.e > u.out + 1e-6) continue;
      const p = wordPeak(env, w);
      if (p !== undefined && p > -60) (per.get(u.src) ?? per.set(u.src, []).get(u.src)!).push(p);
    }
  }
  const takes = [...per].filter(([, v]) => v.length >= 4);
  if (takes.length < 2) return [];
  const target = median(takes.flatMap(([, v]) => v));
  return takes.map(([src, v]) => {
    const level = median(v);
    const d = target - level;
    const gainDb = Math.abs(d) < min ? 0 : Math.max(-max, Math.min(max, d));
    return { src, level: r1(level), words: v.length, gainDb: r1(gainDb) };
  });
}

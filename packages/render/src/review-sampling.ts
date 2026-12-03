import { duration, layout, resolveAnchor, type Timeline, type TlWord } from '../../core/src/index.ts';
import { sceneRange } from '../../motion/src/scene.ts';

/** Bounded encoded-frame review of cuts AND authored animation, not just scene midpoints. */
export function reviewSampleTimes(tl: Timeline, words: TlWord[], maxFrames = 16) {
  const dur = duration(tl), raw = [Math.min(.1, dur / 2), dur / 2, Math.max(0, dur - .1)];
  for (const p of layout(tl).slice(1)) raw.push(p.start - .15, p.start + .15);
  for (const sc of tl.scenes ?? []) {
    const [start, end] = sceneRange(tl, words, sc.spec);
    raw.push(start + Math.min(.1, (end - start) / 2), (start + end) / 2, end - .1);
    for (const l of sc.spec.layers) {
      const origin = start + l.start;
      const resolve = (t: number | string) => typeof t === 'number' ? origin + t : resolveAnchor(tl, words, t).t;
      const keys = [...(l.keys ?? []), ...('draw' in l ? l.draw ?? [] : []), ...('morph' in l ? l.morph ?? [] : []), ...(l.motionPath?.keys ?? [])].map((k) => resolve(k.t));
      if (l.reveal) keys.push(resolve(l.reveal.at), resolve(l.reveal.at) + l.reveal.d);
      if (l.kind === 'text' && l.anim) keys.push(resolve(l.anim.at), resolve(l.anim.at) + l.anim.d + l.anim.stagger * Math.max(0, l.text.split(/\s+/).length - 1));
      keys.sort((a, b) => a - b);
      raw.push(...keys);
      for (let i = 1; i < keys.length; i++) if (keys[i]! - keys[i - 1]! > .15) raw.push((keys[i]! + keys[i - 1]!) / 2);
    }
  }
  const candidates: number[] = [];
  for (const t of raw.filter((t) => t >= 0 && t < dur).sort((a, b) => a - b)) {
    if (!candidates.some((x) => Math.abs(x - t) < .08)) candidates.push(Math.round(t * 1000) / 1000);
  }
  const cap = Math.max(1, Math.min(64, Math.floor(maxFrames)));
  const timestamps = candidates.length <= cap ? candidates : cap === 1 ? [candidates[0]!] : Array.from({ length: cap }, (_, i) => candidates[Math.round(i * (candidates.length - 1) / (cap - 1))]!);
  return { timestamps, coverage: { candidates: candidates.length, sampled: timestamps.length, limited: candidates.length > timestamps.length, note: 'Cut and animation-key/interval samples; stills do not establish complete motion or audio playback.' } };
}

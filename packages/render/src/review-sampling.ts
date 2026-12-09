import { duration, layout, resolveAnchor, type Timeline, type TlWord } from '../../core/src/index.ts';
import { sceneRange } from '../../motion/src/scene.ts';

/** Bounded encoded-frame review of cuts AND authored animation, not just scene midpoints. */
export function reviewSampleTimes(tl: Timeline, words: TlWord[], maxFrames = 16) {
  const dur = duration(tl), raw = [Math.min(.1, dur / 2), dur / 2, Math.max(0, dur - .1)];
  // A scene's settled state (its last animation key plus a beat) is what the viewer reads; an even spread over many candidates missed it.
  const settled: number[] = [];
  for (const p of layout(tl).slice(1)) raw.push(p.start - .15, p.start + .15);
  for (const sc of tl.scenes ?? []) {
    const [start, end] = sceneRange(tl, words, sc.spec);
    raw.push(start + Math.min(.1, (end - start) / 2), (start + end) / 2, end - .1);
    let last = start;
    for (const l of sc.spec.layers) {
      const origin = start + l.start;
      const resolve = (t: number | string) => typeof t === 'number' ? origin + t : resolveAnchor(tl, words, t).t;
      const keys = [...(l.keys ?? []), ...('draw' in l ? l.draw ?? [] : []), ...('morph' in l ? l.morph ?? [] : []), ...(l.motionPath?.keys ?? [])].map((k) => resolve(k.t));
      if (l.reveal) keys.push(resolve(l.reveal.at), resolve(l.reveal.at) + l.reveal.d);
      if (l.kind === 'text' && l.anim) keys.push(resolve(l.anim.at), resolve(l.anim.at) + l.anim.d + l.anim.stagger * Math.max(0, l.text.split(/\s+/).length - 1));
      keys.sort((a, b) => a - b);
      if (keys.length) last = Math.max(last, Math.min(keys[keys.length - 1]!, end - .1));
      raw.push(...keys);
      for (let i = 1; i < keys.length; i++) if (keys[i]! - keys[i - 1]! > .15) raw.push((keys[i]! + keys[i - 1]!) / 2);
    }
    settled.push(Math.min(end - .1, last + .3));
  }
  const candidates: number[] = [];
  for (const t of raw.filter((t) => t >= 0 && t < dur).sort((a, b) => a - b)) {
    if (!candidates.some((x) => Math.abs(x - t) < .08)) candidates.push(Math.round(t * 1000) / 1000);
  }
  const cap = Math.max(1, Math.min(64, Math.floor(maxFrames)));
  const spread = (list: number[], n: number) => n >= list.length ? list : n <= 1 ? list.slice(0, 1) : Array.from({ length: n }, (_, i) => list[Math.round(i * (list.length - 1) / (n - 1))]!);
  let timestamps: number[];
  if (candidates.length <= cap) timestamps = candidates;
  else {
    // Settled scene states first (and the last frame), then an even spread over the rest.
    const must = spread([...new Set([...settled, Math.max(0, dur - .1)].filter((t) => t >= 0 && t < dur).map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b), Math.ceil(cap * 0.6));
    const rest = candidates.filter((c) => !must.some((m) => Math.abs(m - c) < .3));
    timestamps = [...must, ...spread(rest, cap - must.length)].sort((a, b) => a - b);
  }
  return { timestamps, coverage: { candidates: candidates.length, sampled: timestamps.length, limited: candidates.length > timestamps.length, note: 'Cut and animation-key/interval samples; stills do not establish complete motion or audio playback.' } };
}

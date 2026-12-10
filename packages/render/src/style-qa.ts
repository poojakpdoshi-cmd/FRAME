/**
 * Style check: measures a timeline against a style pack's numbers and names the op that fixes each miss.
 * Everything is read off the timeline (no render), except loudness, which needs a measured value.
 */
import { duration, layout, resolveRef, srcToTl, planPace, type Timeline, type Word, type Envelope } from '../../core/src/index.ts';
import { stylePackPace, type StylePack } from '../../story/src/style-pack.ts';

export interface StyleFinding { rule: string; value: number; limit: number | [number, number]; at?: number; fix: string }

const r2 = (n: number) => Math.round(n * 100) / 100;
const EPS = 1e-6;

export interface StyleCheckInput {
  /** Measured integrated loudness of a render. */
  lufs?: number | undefined;
  /** Source transcripts and speech-energy envelopes: enable the `pace` rule. */
  transcripts?: Record<string, Word[] | undefined>;
  envelopes?: Record<string, Envelope | undefined>;
}

export function styleCheck(tl: Timeline, pack: StylePack, o: StyleCheckInput = {}): { ok: boolean; findings: StyleFinding[] } {
  const out: StyleFinding[] = [];
  const dur = duration(tl);
  const wins = [...(tl.layout ?? [])].sort((a, b) => a.at - b.at);
  const split = wins.reduce((s, w) => s + Math.max(0, Math.min(w.until, dur) - Math.max(w.at, 0)), 0);
  const { hookFull, splitShare, maxSplitRun } = pack.layout;

  // hook-full: full-face time before the first split window.
  const hook = wins.length ? Math.min(wins[0]!.at, dur) : dur;
  if (hook < hookFull[0] - EPS) {
    out.push({ rule: 'hook-full', value: r2(hook), limit: hookFull, at: 0, fix: `layout full at 0 until ${hookFull[0]}` });
  } else if (hook > hookFull[1] + EPS && wins.length) {
    out.push({ rule: 'hook-full', value: r2(hook), limit: hookFull, at: hookFull[1], fix: `layout split at ${hookFull[1]} until ${r2(wins[0]!.until)}` });
  } else if (hook > hookFull[1] + EPS) {
    out.push({ rule: 'hook-full', value: r2(hook), limit: hookFull, at: hookFull[1], fix: `layout split at ${hookFull[1]} until ${r2(Math.min(dur, hookFull[1] + maxSplitRun))}` });
  }

  // split-share
  const share = dur > 0 ? split / dur : 0;
  if (share < splitShare[0] - EPS || share > splitShare[1] + EPS) {
    let fix: string;
    if (share < splitShare[0]) {
      // Longest full stretch after the hook is the best place to add a split.
      let best: [number, number] = [Math.min(hookFull[1], dur), dur], cur = best[0];
      let gap: [number, number] | undefined;
      for (const w of [...wins, { at: dur, until: dur }]) {
        if (w.at - cur > (gap ? gap[1] - gap[0] : 0)) gap = [cur, w.at];
        cur = Math.max(cur, w.until);
      }
      best = gap ?? best;
      fix = `layout split at ${r2(best[0])} until ${r2(Math.min(best[1], best[0] + maxSplitRun))}`;
    } else {
      const w = wins.reduce((a, b) => (b.until - b.at > a.until - a.at ? b : a), wins[0]!);
      fix = `layout full at ${r2(w.at)} until ${r2(w.until)}`;
    }
    out.push({ rule: 'split-share', value: r2(share), limit: splitShare, fix });
  }

  // split-run
  for (const w of wins) {
    if (w.until - w.at > maxSplitRun + EPS) {
      out.push({ rule: 'split-run', value: r2(w.until - w.at), limit: maxSplitRun, at: r2(w.at), fix: `layout full at ${r2(w.at + maxSplitRun)} until ${r2(w.until)}` });
    }
  }

  // static: longest gap between visual changes.
  const placed = layout(tl);
  const marks = new Set<number>([0, dur]);
  for (const p of placed) {
    marks.add(p.start);
    for (const z of p.clip.zoom ?? []) {
      const t = srcToTl([p], p.clip.src, z.s);
      if (t !== undefined) marks.add(t);
    }
    for (const f of p.clip.fx ?? []) {
      if (f.type === 'kf' && f.tag !== 'layout' && f.keys?.length) marks.add(p.start + f.keys[0]!.t);
    }
  }
  for (const w of wins) { marks.add(w.at); marks.add(w.until); }
  for (const s of tl.scenes ?? []) if (typeof s.spec.at === 'number') marks.add(s.spec.at);
  for (const g of tl.gfx) { const t = resolveRef(placed, g.ref); if (t !== undefined) marks.add(t); }
  // A b-roll cutaway changes the picture when it comes in and when it leaves (scene media layers are covered by their scene).
  for (const b of tl.broll) { if (b.scene) continue; const t = resolveRef(placed, b.ref); if (t !== undefined) { marks.add(t); marks.add(t + b.d); } }
  const pts = [...marks].filter((t) => t >= 0 && t <= dur).sort((a, b) => a - b);
  let gapAt = 0, gap = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i]! - pts[i - 1]! > gap) { gap = pts[i]! - pts[i - 1]!; gapAt = pts[i - 1]!; }
  if (gap > pack.pacing.maxStatic + EPS) {
    out.push({ rule: 'static', value: r2(gap), limit: pack.pacing.maxStatic, at: r2(gapAt), fix: `punch at ${r2(gapAt + gap / 2)} d 0.6 to 1.08` });
  }

  // pace: speech the style would still cut (pauses, dead clip ends, fillers, stutters, retakes).
  if (o.transcripts) {
    const pace = stylePackPace(pack);
    let secs = 0, worst = 0, worstAt = 0;
    for (const p of placed) {
      const tr = o.transcripts[p.clip.src];
      if (!tr?.length) continue;
      for (const c of planPace(tr, [p.clip.in, p.clip.out], o.envelopes?.[p.clip.src], pace).cuts) {
        secs += (c.e - c.s) / (p.clip.speed || 1);
        if (c.e - c.s > worst) { worst = c.e - c.s; worstAt = srcToTl([p], p.clip.src, c.s) ?? p.start; }
      }
    }
    if (secs >= 0.1 - EPS) {
      out.push({ rule: 'pace', value: r2(secs), limit: pace.maxPause, at: r2(worstAt), fix: `clean maxPause=${pace.maxPause} breath=${pace.breath}${pace.land !== undefined ? ` land=${pace.land}` : ''}${pace.greetings ? ' greetings=true' : ''}` });
    }
  }

  // effects: a style with an effect grammar expects effects on the moments of the speech, placed by `direct` or by
  // hand. A move is a transform with more than one key (one key is a held framing; layout keys are the split), a
  // zoom, or a transition.
  if (pack.effects && placed.length) {
    const moves = tl.clips.reduce((n, c) => n + (c.fx ?? []).filter((f) => f.type === 'kf' && f.tag !== 'layout' && f.keys.length > 1).length + (c.zoom?.length ?? 0) + (c.trans ? 1 : 0), 0);
    if (!moves) out.push({ rule: 'effects', value: 0, limit: pack.effects.perMin, at: 0, fix: `direct ${pack.id}` });
  }

  // split-without-panel: split seconds with no backdrop scene (a layer reaching the top edge).
  const covered: [number, number][] = [];
  for (const s of tl.scenes ?? []) {
    if (typeof s.spec.at !== 'number') continue;
    for (const l of s.spec.layers) {
      const top = l.y - l.h / 2;
      if (top > 0.05 + EPS) continue;
      covered.push([s.spec.at + (l.start ?? 0), l.end !== undefined ? s.spec.at + l.end : s.spec.at + s.spec.duration]);
    }
  }
  let bare = 0, bareAt: number | undefined, bareTo = 0;
  for (const w of wins) {
    let cur = w.at;
    const hits = covered.filter(([a, b]) => b > w.at && a < w.until).sort((x, y) => x[0] - y[0]);
    const note = (a: number, b: number) => { if (b - a > 1 / tl.settings.fps) { bare += b - a; bareAt ??= a; bareTo = b; } };
    for (const [a, b] of hits) { if (a > cur) note(cur, a); cur = Math.max(cur, b); }
    if (cur < w.until) note(cur, w.until);
  }
  if (bareAt !== undefined) {
    out.push({ rule: 'split-without-panel', value: r2(bare), limit: 0, at: r2(bareAt), fix: `scene at ${r2(bareAt)} duration ${r2(bareTo - bareAt)} with a panelBackdrop layer (top y <= 0.05)` });
  }

  // caption-band: caption centre during split.
  const [lo, hi] = pack.checks.captionBand;
  const mid = r2((lo + hi) / 2);
  const portrait = tl.settings.h >= tl.settings.w;
  const c = tl.captions;
  if (c.style !== 'none' && wins.length) {
    const base = c.y ?? (c.pos === 'upper' ? (portrait ? 0.22 : 0.16) : c.pos === 'middle' ? 0.5 : portrait ? 0.7 : 0.84);
    const bad = (y: number) => y < lo - EPS || y > hi + EPS;
    const ranges = c.ranges ?? [];
    if (bad(base)) {
      out.push({ rule: 'caption-band', value: r2(base), limit: pack.checks.captionBand, at: r2(wins[0]!.at), fix: `captions y ${mid}` });
    }
    for (const rg of ranges) {
      const y = rg.y ?? base;
      const w = wins.find((x) => rg.to > x.at && rg.from < x.until);
      if (w && rg.y !== undefined && bad(y)) {
        out.push({ rule: 'caption-band', value: r2(y), limit: pack.checks.captionBand, at: r2(Math.max(rg.from, w.at)), fix: `captions ranges from ${r2(rg.from)} to ${r2(rg.to)} y ${mid}` });
      }
    }
  }

  // sfx-density
  const perMin = dur > 0 ? tl.sfx.length / (dur / 60) : 0;
  if (perMin > pack.sound.maxSfxPerMin + EPS) {
    // One op per finding: drop the sfx that sits furthest from any visual change (the least anchored one).
    const when = (x: { ref: { at?: number } }) => resolveRef(placed, x.ref) ?? 0;
    const near = (t: number) => pts.reduce((m, p) => Math.min(m, Math.abs(p - t)), Infinity);
    const worst = [...tl.sfx].sort((a, b) => near(when(b)) - near(when(a)))[0]!;
    out.push({ rule: 'sfx-density', value: r2(perMin), limit: pack.sound.maxSfxPerMin, at: r2(when(worst)), fix: `remove ${worst.id}` });
  }

  // loudness: only when a measured value is supplied.
  if (o.lufs !== undefined && Math.abs(o.lufs - pack.sound.lufs) > 1 + EPS) {
    out.push({ rule: 'loudness', value: r2(o.lufs), limit: [pack.sound.lufs - 1, pack.sound.lufs + 1], fix: `loudness ${pack.sound.lufs}` });
  }

  return { ok: out.length === 0, findings: out };
}

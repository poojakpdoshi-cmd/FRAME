/**
 * Motion choreography (#98): one compact intent → coordinated keyframes across a scene's layers.
 *
 * A phrase has a LEAD (primary motion) and FOLLOWERS (secondary motion) in a temporal hierarchy: followers start after
 * the lead by (1 − overlap) of its duration, travel a little farther and overshoot more (drag = follow-through), and
 * settle later. Every motion can wind up (anticipation: a small counter-move), overshoot its rest pose and settle back.
 * `land` times a phrase so its ARRIVAL falls on the anchor (e.g. "@spoken word"), not its start. Exits reverse the
 * hierarchy (followers leave first). An emphasis is a pulse with anticipation and a sympathetic, smaller, later pulse
 * on the followers. The camera can respond on landing (nudge / push). Targets are layer or group ids; a target that
 * already has hand-authored keys is refused rather than silently overwritten.
 */
import type { VisualScene } from '../../core/src/scene.ts';
import { ease, type Ease } from '../../core/src/effects.ts';

type Key = { t: number; x?: number; y?: number; s?: number; r?: number; o?: number; e?: Ease };
export type Choreo = NonNullable<VisualScene['choreography']>[number];

const ENERGY: Record<string, { main: Ease; settle: Ease; k: number }> = {
  gentle: { main: 'smooth', settle: 'smooth', k: 0.6 },
  standard: { main: 'out', settle: 'smooth', k: 1 },
  snappy: { main: { bezier: [0.16, 0.9, 0.24, 1] }, settle: 'out', k: 1.25 },
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** Direction (unit offsets) an element enters from / leaves toward. */
function vec(from: Choreo['from']): [number, number] {
  return from === 'below' ? [0, 1] : from === 'above' ? [0, -1] : from === 'left' ? [-1, 0] : from === 'right' ? [1, 0] : [0, 0];
}

/** Seconds after the phrase starts at which the element first reaches its rest pose (its "contact"). */
export function contactTime(c: Choreo, d: number): number {
  const keys = phraseKeys(c, 0, d);
  if ((c.action ?? 'enter') !== 'enter' || keys.length < 2) return d * 0.72;
  const [a, b] = keys as [Key, Key];
  const from = c.from ?? 'below';
  const prop = from === 'scale' ? 's' : from === 'left' || from === 'right' ? 'x' : from === 'fade' ? 'o' : 'y';
  const v0 = (a[prop] ?? (prop === 's' || prop === 'o' ? 1 : 0)) as number, v1 = (b[prop] ?? (prop === 's' || prop === 'o' ? 1 : 0)) as number, rest = prop === 's' || prop === 'o' ? 1 : 0;
  if (v0 === v1 || prop === 'o') return b.t; // a fade "arrives" when fully visible
  for (let i = 1; i <= 400; i++) { const p = i / 400; const v = v0 + (v1 - v0) * ease(b.e ?? 'linear', p); if ((v1 - rest) * (v - rest) >= 0) return r3(b.t * p); }
  return b.t;
}

/** Keys (relative to `t0` = 0) for one element of a phrase. `rank` 0 = lead; followers get more drag. */
export function phraseKeys(c: Choreo, rank: number, d: number): Key[] {
  const en0 = ENERGY[c.energy ?? 'standard']!;
  const en = c.ease ? { ...en0, main: c.ease as Ease } : en0;
  const drag = rank ? 1 + (c.drag ?? 0.3) * rank : 1;
  const dist = (c.distance ?? 0.08) * (rank ? 1 + (c.drag ?? 0.3) * 0.5 : 1);
  const over = Math.min(0.5, (c.overshoot ?? 0.08) * en.k * drag);
  const ant = c.anticipate ?? 0;
  const [vx, vy] = vec(c.from ?? 'below');
  const at = (x: number, y: number) => ({ ...(vx && { x: r3(x) }), ...(vy && { y: r3(y) }) });
  const dd = d * (rank ? 1 + 0.25 * (c.drag ?? 0.3) * rank : 1); // followers settle later
  const action = c.action ?? 'enter';
  if (action === 'enter') {
    const scale = c.from === 'scale';
    const start: Key = { t: 0, o: 0, ...(scale ? { s: 0.55 } : at(vx * dist, vy * dist)) };
    const main: Key = { t: r3(dd * 0.72), o: 1, e: en.main, ...(scale ? { s: r3(1 + over * 1.5) } : at(-vx * dist * over * 2, -vy * dist * over * 2)) };
    const settle: Key = { t: r3(dd), e: en.settle, ...(scale ? { s: 1 } : at(0, 0)) };
    return over > 0.001 ? [start, main, settle] : [start, { ...settle, o: 1, e: en.main }];
  }
  if (action === 'exit') {
    const wind: Key[] = ant > 0 ? [{ t: 0, ...at(0, 0), o: 1 }, { t: r3(dd * 0.3), e: 'smooth', ...at(-vx * dist * ant * 2, -vy * dist * ant * 2) }] : [{ t: 0, ...at(0, 0), o: 1 }];
    const gone: Key = { t: r3(dd), o: 0, e: 'in', ...(c.from === 'scale' ? { s: 0.6 } : at(vx * dist, vy * dist)) };
    return [...wind, gone];
  }
  // emphasis: wind-up (smaller), pulse, overshoot below rest, settle
  const amp = 0.12 * en.k / drag;
  return [
    { t: 0, s: 1 },
    ...(ant > 0 ? [{ t: r3(dd * 0.2), s: r3(1 - ant * 0.4), e: 'smooth' as Ease }] : []),
    { t: r3(dd * 0.5), s: r3(1 + amp), e: en.main },
    { t: r3(dd * 0.78), s: r3(1 - amp * over * 3), e: 'smooth' },
    { t: r3(dd), s: 1, e: en.settle },
  ];
}

/**
 * Apply a scene's choreography: returns the spec with keys written to the targets (and camera keys when asked).
 * `at(v)` resolves a timing (seconds or "@anchor") to scene-local seconds. Throws (via `bad`) on unknown or conflicting
 * targets.
 */
export function applyChoreography(spec: VisualScene, at: (v: number | string) => number, bad: (msg: string) => never): VisualScene {
  if (!spec.choreography?.length) return spec;
  const layers = spec.layers.map((l) => ({ ...l })) as VisualScene['layers'];
  const groups = (spec.groups ?? []).map((g) => ({ ...g }));
  let camera = spec.camera ? [...spec.camera] : undefined;
  const used = new Set<string>();
  for (const [i, rawC] of spec.choreography.entries()) {
    const gDir = rawC.gesture?.direction;
    const gFrom = gDir === 'right' ? 'left' : gDir === 'left' ? 'right' : gDir === 'up' ? 'below' : gDir === 'down' ? 'above' : undefined;
    const c: Choreo = rawC.gesture ? {
      ...rawC,
      from: (rawC.from === 'below' && gFrom) ? gFrom : rawC.from,
      anticipate: Math.max(rawC.anticipate ?? 0, 0.08),
      overshoot: Math.max(rawC.overshoot ?? 0.08, 0.08),
      at: rawC.gesture.apex !== undefined && (rawC.at === undefined || rawC.at === 0) ? rawC.gesture.apex : rawC.at,
      land: rawC.gesture.apex !== undefined && rawC.land === undefined ? true : rawC.land,
    } : rawC;
    const d = c.d ?? 0.5;
    const order = [c.lead, ...(c.follow ?? [])];
    const anchor = at(c.at ?? 0);
    // Temporal hierarchy: followers start (1 − overlap)·d after the one before; exits reverse the order.
    const gap = d * (1 - (c.overlap ?? 0.6));
    const ranked = (c.action ?? 'enter') === 'exit' ? [...order].reverse() : order;
    const leadIdx = ranked.indexOf(c.lead);
    // `land`: the LEAD's contact (first arrival at its rest pose) falls on the anchor, as an animator syncs a hit.
    const t0 = c.land ? anchor - contactTime(c, d) - gap * leadIdx : anchor;
    if (t0 < -1e-6) bad(`choreography[${i}]: landing at ${r3(anchor)} s needs the phrase to start at ${r3(t0)} s, before the scene`);
    for (const [k, id] of ranked.entries()) {
      if (used.has(id)) bad(`choreography[${i}]: "${id}" is already choreographed`);
      used.add(id);
      const rank = id === c.lead ? 0 : order.indexOf(id);
      const keys = phraseKeys(c, rank, d);
      const start = Math.max(0, t0) + gap * k;
      const layer = layers.find((l) => l.id === id), group = groups.find((g) => g.id === id);
      if (!layer && !group) bad(`choreography[${i}]: no layer or group "${id}"`);
      if ((layer ?? group)!.keys?.length) bad(`choreography[${i}]: "${id}" already has keys (choreograph it or key it, not both)`);
      const base = layer ? layer.start : 0;
      const shifted = keys.map((kk) => ({ ...kk, t: r3(Math.max(0, start - base + kk.t)) }));
      // Before its phrase starts an entering element holds its first pose (invisible); keys are clamped outside.
      if (layer) (layer as { keys?: Key[] }).keys = shifted;
      else (group as { keys?: Key[] }).keys = shifted;
    }
    if (c.camera && c.camera !== 'none') {
      if (camera?.length && !used.has('__camera')) bad(`choreography[${i}]: the scene already has camera keys`);
      used.add('__camera');
      const land = c.land ? anchor : t0 + contactTime(c, d);
      const s = c.camera === 'push' ? 1.05 : 1.025;
      const end = spec.duration - 0.01;
      camera = [{ t: 0, s: 1 }, { t: r3(Math.min(end - 0.02, Math.max(0.01, land - 0.05))), s: 1 }, { t: r3(Math.min(end, land + (c.camera === 'push' ? 1.4 : 0.6))), s, e: 'smooth' }] as unknown as NonNullable<VisualScene['camera']>;
    }
  }
  return { ...spec, layers, ...(groups.length && { groups }), ...(camera && { camera }) } as VisualScene;
}

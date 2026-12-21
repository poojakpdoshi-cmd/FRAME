/**
 * Sound effects synthesized locally with FFmpeg sources (no third-party audio assets,
 * no licensing questions). Every effect is a layered design (transient + body + air), shaped
 * (filters, room tail, soft saturation, stereo spread) and has three audibly different variants
 * so repeated cues do not sound identical. Generated once per kind/variant, peak-normalized to
 * -1 dBFS (so a cue's volume keeps its meaning) and cached as WAV.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { mkdir, rename, rm } from 'node:fs/promises';
import { exists } from '../../core/src/index.ts';
import { ffmpeg } from '../../media/src/ffmpeg.ts';
import { tmpFor } from './stage.ts';

const SR = 48000;
const PEAK_TARGET_DB = -1;
const PEAK_OK: [number, number] = [-1.5, -0.5];

// ---- graph building blocks (all sources live inside the graph; no inputs) ----

const f = (x: number): string => String(+x.toFixed(5));
/** Exponential-decay envelope with a 1-3 ms linear attack. */
const tr = (k: number, a = 0.002): string => `min(t/${f(a)},1)*exp(-t*${f(k)})`;
/** Gaussian bump envelope centred on c with width w (seconds). */
const bump = (c: number, w: number): string => `exp(-pow((t-${f(c)})/${f(w)},2))`;
const expr = (e: string, d: number): string => `aevalsrc='${e}':s=${SR}:d=${f(d)}`;
/** Noise layer: filtered anoisesrc shaped by a sample-exact envelope (aeval), optionally delayed. */
function noise(o: { seed: number; d: number; a: number; color?: string; chain?: string; env: string; delay?: number }): string {
  return `anoisesrc=d=${f(o.d)}:c=${o.color ?? 'white'}:r=${SR}:a=${f(o.a)}:seed=${o.seed}${o.chain ? `,${o.chain}` : ''},aeval='val(0)*(${o.env})':c=same${o.delay ? `,adelay=${o.delay}:all=1` : ''}`;
}
interface Ev { t: number; a: number; f?: number }
/** Sum of transient envelopes at event times (per-sample exact). */
const evEnv = (evs: Ev[], k: number, att = 0.002): string => evs.map((e) => `${f(e.a)}*gte(t,${f(e.t)})*min((t-${f(e.t)})/${f(att)},1)*exp(-(t-${f(e.t)})*${f(k)})`).join('+');
/** Sum of decaying tonal events; harm = [ratio, amp, decayMultiplier]. */
function evTone(evs: Ev[], k: number, harm: [number, number, number?][], att = 0.002): string {
  return evs.map((e) => {
    const h = harm.map(([r, a, km]) => `${f(a)}*exp(-(t-${f(e.t)})*${f(k * (km ?? 1) - k)})*sin(2*PI*${f((e.f ?? 1000) * r)}*(t-${f(e.t)}))`).join('+');
    return `${f(e.a)}*gte(t,${f(e.t)})*min((t-${f(e.t)})/${f(att)},1)*exp(-(t-${f(e.t)})*${f(k)})*(${h})`;
  }).join('+');
}
/** A tonal body slightly detuned (two copies, 0.4% apart). */
const detuned = (ph: string, a: number): string => `${f(a * 0.6)}*sin(2*PI*${ph})+${f(a * 0.4)}*sin(2*PI*1.004*${ph})`;

interface Mix { L: number; echo?: string; drive?: number; crush?: string; hp?: number; lpL?: number; lpR?: number; haas?: number; widen?: number; fo?: number; pan?: 'lr' | 'rl' }
/** Mix mono layers, shape them, spread to stereo, fade, and finish at exactly L seconds as [out]. */
function build(layers: string[], m: Mix): string {
  const fo = Math.min(m.fo ?? 0.02, m.L / 2);
  const parts = layers.map((l, i) => `${l}[s${i}]`).join(';');
  const mix = [
    `${layers.map((_, i) => `[s${i}]`).join('')}amix=inputs=${layers.length}:normalize=0:duration=longest`,
    `highpass=f=${m.hp ?? 40}`,
    ...(m.crush ? [m.crush] : []),
    ...(m.drive ? [`volume=${f(m.drive)}`] : []),
    'asoftclip=type=tanh',
    ...(m.echo ? [`aecho=${m.echo}`] : []),
    'asplit=2[a][b]',
  ].join(',');
  // pan mode: no haas/widen; a moving equal-power pan (position kept within 0.15-0.85) travels across the field
  const pp = `clip((t-${f(0.1 * m.L)})/${f(0.7 * m.L)},0,1)`;
  const pos = m.pan === 'rl' ? `(0.85-0.7*${pp})` : `(0.15+0.7*${pp})`;
  const stereo = [
    `[a]lowpass=f=${m.lpL ?? 14000}[L]`,
    m.pan ? `[b]lowpass=f=${m.lpR ?? 11000}[R]` : `[b]adelay=${f(m.haas ?? 0.7)}:all=1,lowpass=f=${m.lpR ?? 11000},volume=0.9[R]`,
    `[L][R]join=inputs=2:channel_layout=stereo:map=0.0-FL|1.0-FR,${m.pan ? `aeval='val(0)*cos(${pos}*PI/2)|val(1)*sin(${pos}*PI/2)':c=same` : `extrastereo=m=${f(m.widen ?? 1.4)}`},afade=t=in:d=0.002,afade=t=out:st=${f(m.L - fo)}:d=${f(fo)}:curve=qsin,atrim=end=${f(m.L)},apad=whole_dur=${f(m.L)}[out]`,
  ].join(';');
  return `${parts};${mix};${stereo}`;
}

const V3 = [0, 1, 2];
const scale = (dur: number, v: number): number => +(dur * [1, 0.9, 1.12][v]!).toFixed(4);

export interface SfxDef { desc: string; dur: number; variants: string[] }

const pop = (v: number): string => {
  const f0 = [260, 330, 215][v]!; const sw = [1100, 850, 1350][v]!; const k = [22, 27, 18][v]!; const L = scale(0.22, v);
  const ph = `(${f0}*t+${sw}*(1-exp(-t*38))/38)`;
  return build([
    expr(`${tr(k)}*(${detuned(ph, 0.6)})`, L),
    expr(`${tr(k * 1.6)}*0.2*sin(2*PI*2.01*${ph})`, L),
    noise({ seed: 11 + v, d: L, a: 0.6, chain: `bandpass=f=${[2500, 3200, 2000][v]}:width_type=q:w=0.8`, env: `${tr(420, 0.001)}` }),
    noise({ seed: 21 + v, d: L, a: 0.15, color: 'pink', chain: 'highpass=f=5000', env: tr(70) }),
  ], { L, echo: '0.85:0.4:17|31:0.22|0.12', hp: 120, lpR: 9000, haas: [0.5, 0.8, 0.3][v], fo: 0.03 });
};

const click = (v: number): string => {
  const L = scale(0.09, v);
  return build([
    noise({ seed: 31 + v, d: L, a: 0.8, chain: `bandpass=f=${[2600, 3200, 2200][v]}:width_type=q:w=0.7`, env: tr(500, 0.001) }),
    noise({ seed: 35 + v, d: L, a: 0.8, chain: 'highpass=f=5000', env: `0.35*${tr(900, 0.001)}` }),
    expr(`${tr(140, 0.0015)}*0.5*sin(2*PI*${[300, 360, 260][v]}*t)`, L),
  ], { L, hp: 120, lpR: 8000, haas: 0.3, fo: 0.015 });
};

const ding = (v: number): string => {
  const f1 = [1318.5, 1568, 1174.7][v]!; const k = [5.5, 4.5, 6.5][v]!; const L = scale(0.9, v);
  const harm: [number, number, number?][] = [[1, 0.5], [1.004, 0.3], [2.01, 0.25, 1.6], [3.02, 0.12, 2.2], [4.17, 0.06, 3]];
  return build([
    expr(`${evTone([{ t: 0, a: 0.5, f: f1 }], k, harm)}`, L),
    expr(`${evTone([{ t: 0.012, a: 0.22, f: f1 * 2 }], k * 1.4, [[1, 0.6], [1.006, 0.4]])}*(0.8+0.2*sin(2*PI*${[5.5, 7, 4.5][v]}*t))`, L),
    noise({ seed: 41 + v, d: L, a: 0.5, chain: 'highpass=f=4500', env: tr(300, 0.001) }),
  ], { L, echo: '0.8:0.5:37|71|113:0.3|0.2|0.12', hp: 300, lpR: 10000, haas: 0.9, widen: 1.6, fo: 0.15 });
};

const whoosh = (v: number): string => {
  const L = scale(0.6, v);
  const fs = [[650, 1900, 4600], [900, 2400, 5400], [500, 1500, 3800]][v]!;
  const cs = [[0.17, 0.3, 0.43], [0.15, 0.27, 0.4], [0.2, 0.33, 0.46]][v]!.map((c) => c * L / 0.6);
  return build([
    noise({ seed: 51 + v, d: L, a: 0.8, chain: `bandpass=f=${fs[0]}:width_type=q:w=1.1`, env: `0.5*${bump(cs[0]!, 0.11)}` }),
    noise({ seed: 61 + v, d: L, a: 0.8, chain: `bandpass=f=${fs[1]}:width_type=q:w=1.2`, env: `0.8*${bump(cs[1]!, 0.1)}` }),
    noise({ seed: 71 + v, d: L, a: 0.8, chain: `bandpass=f=${fs[2]}:width_type=q:w=1.3`, env: `1.0*${bump(cs[2]!, 0.09)}` }),
    noise({ seed: 81 + v, d: L, a: 0.5, color: 'brown', chain: 'lowpass=f=700', env: `0.6*${bump(L * 0.42, L * 0.25)}` }),
  ], { L, echo: '0.8:0.4:41|67:0.25|0.14', hp: 80, lpR: 9000, haas: [1.0, 1.4, 0.7][v], widen: 1.8, fo: 0.18 });
};

const riser = (v: number): string => {
  const L = scale(1.0, v); const f0 = [180, 240, 140][v]!; const k = [700, 600, 820][v]!;
  const ph = `(${f0}*t+0.5*${k}*t*t)`;
  const swell = (p: number): string => `pow(min(t/${f(L * 0.95)},1),${p})`;
  return build([
    expr(`${swell(1.6)}*(${detuned(ph, 0.4)})`, L),
    expr(`${swell(2)}*0.16*sin(2*PI*2.005*${ph})`, L),
    noise({ seed: 91 + v, d: L, a: 0.6, color: 'pink', chain: `bandpass=f=${[1400, 1800, 1100][v]}:width_type=q:w=0.8`, env: `0.7*${swell(2)}` }),
    noise({ seed: 101 + v, d: L, a: 0.5, chain: `highpass=f=${[4200, 5000, 3600][v]}`, env: `0.5*${swell(3)}` }),
  ], { L, echo: '0.85:0.35:29|53:0.2|0.12', hp: 100, lpR: 10000, haas: 0.8, widen: 1.7, fo: 0.07 });
};

const swoosh = (v: number): string => {
  const L = scale(0.4, v);
  // filter sweep: 8 bandpass centres, log-spaced along a path, peaking one after another
  const pathF = (u: number): number => [
    500 * (6000 / 500) ** u,
    5000 * (600 / 5000) ** u,
    u < 0.6 ? 700 * (4000 / 700) ** (u / 0.6) : 4000 * (1500 / 4000) ** ((u - 0.6) / 0.4),
  ][v]!;
  const cf = Array.from({ length: 8 }, (_, i) => pathF(i / 7));
  const lo = Math.min(...cf); const hi = Math.max(...cf);
  const w = 0.045 * L / 0.4;
  // asymmetric overall shape: fast rise to a peak at 0.55 L, quicker fall
  const pk = 0.55 * L; const wa = 0.27 * L; const wb = 0.2 * L;
  const shape = `exp(-pow((t-${f(pk)})/(${f(wa)}+${f(wb - wa)}*gte(t,${f(pk)})),2))`;
  const layers = cf.map((c, i) => {
    const taper = 1 - 0.4 * Math.log(c / lo) / Math.log(hi / lo);
    return noise({ seed: 111 + v * 10 + i, d: L, a: 0.8, chain: `bandpass=f=${Math.round(c)}:width_type=q:w=1.2`, env: `${f(taper)}*${bump((0.18 + 0.44 * i / 7) * L, w)}*${shape}` });
  });
  return build(layers, { L, hp: 120, lpL: 12000, lpR: 12000, pan: v === 1 ? 'rl' : 'lr', fo: 0.1 });
};

const uiClick = (v: number): string => {
  const L = scale(0.07, v);
  return build([
    noise({ seed: 131 + v, d: L, a: 0.8, chain: `bandpass=f=${[3800, 4500, 3300][v]}:width_type=q:w=0.8`, env: tr(800, 0.001) }),
    noise({ seed: 135 + v, d: L, a: 0.8, chain: 'highpass=f=6500', env: `0.4*${tr(1200, 0.001)}` }),
    expr(`${tr(220, 0.0015)}*0.3*sin(2*PI*${[520, 600, 460][v]}*t)`, L),
  ], { L, hp: 200, lpR: 9000, haas: 0.3, fo: 0.012 });
};

const impact = (v: number): string => {
  const L = scale(0.6, v); const f0 = [90, 75, 105][v]!; const f1 = [50, 42, 58][v]!; const kp = 18;
  const ph = `(${f1}*t+${f0 - f1}*(1-exp(-t*${kp}))/${kp})`;
  return build([
    expr(`${tr(6.5, 0.003)}*(${detuned(ph, 0.9)})`, L),
    noise({ seed: 141 + v, d: L, a: 0.9, chain: `bandpass=f=${[2200, 3200, 1600][v]}:width_type=q:w=0.6`, env: tr(95, 0.001) }),
    expr(`${tr(26)}*0.3*sin(2*PI*${[180, 150, 220][v]}*t)`, L),
    noise({ seed: 151 + v, d: L, a: 0.35, color: 'pink', chain: 'lowpass=f=900', env: `${tr(5.5, 0.01)}`, delay: 8 }),
  ], { L, drive: 1.5, echo: '0.8:0.45:29|53:0.28|0.16', hp: 30, lpR: 8000, haas: 0.6, widen: 1.2, fo: 0.12 });
};

const chime = (v: number): string => {
  const L = scale(1.1, v);
  const chords = [[523.25, 659.25, 783.99], [587.33, 740, 880], [493.88, 622.25, 739.99]][v]!;
  const harm: [number, number, number?][] = [[1, 0.5], [1.003, 0.3], [2.0, 0.18, 1.5], [3.01, 0.07, 2]];
  return build([
    expr(evTone(chords.map((c, i) => ({ t: i * 0.045, a: 0.4, f: c })), 3.2, harm), L),
    expr(`${evTone([{ t: 0, a: 0.3, f: chords[0]! / 2 }], 2.6, [[1, 0.6], [1.005, 0.4]])}`, L),
    noise({ seed: 161 + v, d: L, a: 0.25, chain: 'highpass=f=3500', env: evEnv([{ t: 0, a: 1 }, { t: 0.045, a: 0.7 }, { t: 0.09, a: 0.5 }], 260, 0.001) }),
  ], { L, echo: '0.8:0.5:43|79|127:0.3|0.2|0.12', hp: 120, lpR: 9500, haas: 1.0, widen: 1.7, fo: 0.25 });
};

const tick = (v: number): string => {
  const L = scale(0.07, v); const f1 = [1900, 2300, 1600][v]!;
  return build([
    noise({ seed: 171 + v, d: L, a: 0.8, chain: `bandpass=f=${[5000, 5800, 4300][v]}:width_type=q:w=0.9`, env: tr(750, 0.001) }),
    expr(`${tr(230)}*0.6*sin(2*PI*${f1}*t)`, L),
    expr(`${tr(300, 0.0015)}*0.4*sin(2*PI*${f1 * 0.33}*t)`, L),
  ], { L, echo: '0.9:0.25:4|9:0.15|0.08', hp: 300, lpR: 9000, haas: 0.3, fo: 0.012 });
};

const ambience = (v: number): string => {
  const L = scale(1.0, v);
  return build([
    noise({ seed: 181 + v, d: L, a: 0.5, color: 'pink', chain: `highpass=f=220,lowpass=f=${[2400, 3000, 1900][v]}`, env: bump(L * 0.5, L * 0.28) }),
    noise({ seed: 191 + v, d: L, a: 0.6, color: 'brown', chain: 'lowpass=f=600', env: `0.7*${bump(L * 0.45, L * 0.3)}` }),
    expr(`${bump(L * 0.5, L * 0.26)}*(0.08*sin(2*PI*${[220, 261.6, 196][v]}*t)+0.05*sin(2*PI*${[330.5, 392.4, 294.3][v]}*t)+0.03*sin(2*PI*${[441.6, 523, 392.5][v]}*t))`, L),
    noise({ seed: 201 + v, d: L, a: 0.15, chain: `bandpass=f=${[5200, 6400, 4600][v]}:width_type=q:w=1.5`, env: `${bump(L * 0.55, L * 0.2)}*(0.6+0.4*sin(2*PI*${[3, 4, 2.5][v]}*t))` }),
  ], { L, echo: '0.7:0.5:61|97|149:0.3|0.22|0.15', hp: 150, lpR: 8000, haas: 1.3, widen: 2.0, fo: 0.35 });
};

const typing = (v: number): string => {
  const L = scale(0.9, v);
  // hand-picked, irregular 60-150 ms spacing per variant; one heavier "space bar" key per variant
  const times = [
    [0, 0.11, 0.2, 0.34, 0.43, 0.56, 0.64],
    [0, 0.08, 0.19, 0.27, 0.41, 0.5, 0.6, 0.72],
    [0, 0.13, 0.2, 0.33, 0.46, 0.52, 0.66],
  ][v]!;
  const spaceIdx = [3, 5, 2][v]!;
  let seed = 7919 * (v + 1);
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const keys = times.map((t, i) => {
    const space = i === spaceIdx;
    const a = space ? 1 : +(0.55 + 0.45 * rnd()).toFixed(3);
    const rel = t + 0.025 + 0.015 * rnd();
    const centre = [1800, 2300, 2900, 2100, 2600][(i + v) % 5]!;
    return { t, a, space, rel, centre, thock: space ? 120 : 150 + 110 * rnd() };
  });
  const noiseLayers = keys.map((k, i) => noise({
    seed: 211 + v * 10 + i, d: L, a: 0.9, chain: `bandpass=f=${k.centre}:width_type=q:w=0.8`,
    env: evEnv([{ t: k.t, a: k.a }, { t: k.rel, a: 0.35 * k.a }], 450, 0.001),
  }));
  const thock = expr(evTone(keys.map((k) => ({ t: k.t, a: k.space ? 0.9 : 0.55 * k.a, f: k.thock })), 120, [[1, 1]], 0.002), L);
  return build([...noiseLayers, thock], { L, drive: 1.2, hp: 80, lpR: 8000, haas: 0.5, widen: 1.5, fo: 0.08 });
};

const mouseClick = (v: number): string => {
  const L = scale(0.15, v);
  const gap = [0.06, 0.055, 0.066][v]!;
  const press: Ev[] = [{ t: 0, a: 1, f: [2000, 2400, 1700][v] }];
  const rel: Ev[] = [{ t: gap, a: 0.6, f: [2800, 3200, 2400][v] }];
  const both = [...press, ...rel];
  return build([
    noise({ seed: 231 + v, d: L, a: 0.8, chain: `bandpass=f=${[3200, 3800, 2700][v]}:width_type=q:w=0.7`, env: evEnv(both, 480, 0.001) }),
    expr(evTone(both, 200, [[1, 0.55], [1.005, 0.3], [0.5, 0.3, 1.2]], 0.0015), L),
    expr(evTone(press.map((e) => ({ ...e, f: [320, 380, 280][v] })), 130, [[1, 0.7], [1.006, 0.3]], 0.002), L),
  ], { L, echo: '0.9:0.3:6|13:0.18|0.1', hp: 180, lpR: 9000, haas: 0.4, fo: 0.03 });
};

/** One FM note: env * sin(2 PI fc t' + sum_k I_k exp(-t' kI_k) sin(2 PI fm_k t')), t' = t - t0. */
const fmNote = (t0: number, fc: number, a: number, kA: number, ops: { fm: number; I: number; k: number }[], att = 0.002): string => {
  const tt = `(t-${f(t0)})`;
  const mod = ops.map((o) => `${f(o.I)}*exp(-${tt}*${f(o.k)})*sin(2*PI*${f(o.fm)}*${tt})`).join('+');
  return `${f(a)}*gte(t,${f(t0)})*min(${tt}/${f(att)},1)*exp(-${tt}*${f(kA)})*sin(2*PI*${f(fc)}*${tt}+${mod})`;
};

const notification = (v: number): string => {
  const L = scale(0.7, v);
  let e: string;
  if (v === 0) { // glass ping
    const g = (t0: number, fc: number, a: number): string => fmNote(t0, fc, a, 9, [{ fm: 3.5 * fc, I: 2.2, k: 18 }]);
    e = `${g(0, 1046.5, 0.8)}+${g(0.09, 1568, 1)}`;
  } else if (v === 1) { // soft electric piano with a tine attack
    const p = (t0: number, fc: number, a: number): string => fmNote(t0, fc, a, 7, [{ fm: fc, I: 1.8, k: 10 }, { fm: 14 * fc, I: 0.6, k: 60 }]);
    e = `${p(0, 659.25, 0.8)}+${p(0.11, 987.8, 1)}`;
  } else { // bubble pop (400 -> 1200 Hz in 35 ms) then one FM bell
    const pop35 = `0.6*lt(t,0.035)*min(t/0.002,1)*exp(-t*110)*sin(2*PI*(1200*t-800*(1-exp(-t*80))/80))`;
    e = `${pop35}+${fmNote(0.06, 1318.5, 1, 8, [{ fm: 1.4 * 1318.5, I: 3, k: 12 }])}`;
  }
  return build([expr(e, L)], { L, echo: '0.85:0.4:50|90:0.1|0.05', hp: 200, lpR: 8000, haas: 0.5, widen: 1.4, fo: 0.15 });
};

const shutter = (v: number): string => {
  const L = scale(0.3, v); const gap = [0.11, 0.09, 0.13][v]!;
  const c1: Ev[] = [{ t: 0, a: 1, f: [1800, 2200, 1500][v] }];
  const c2: Ev[] = [{ t: gap, a: 0.75, f: [1100, 1300, 900][v] }];
  const both = [...c1, ...c2];
  return build([
    noise({ seed: 251 + v, d: L, a: 0.9, chain: `bandpass=f=${[6000, 7000, 5200][v]}:width_type=q:w=0.5`, env: `0.6*${bump(gap * 0.5, 0.035)}` }),
    noise({ seed: 261 + v, d: L, a: 0.8, chain: `bandpass=f=${[2500, 3000, 2100][v]}:width_type=q:w=0.7`, env: evEnv(both, 330, 0.001) }),
    expr(evTone(both, 170, [[1, 0.55], [1.005, 0.3], [0.5, 0.35, 1.3]], 0.0015), L),
    expr(`${bump(gap * 0.5, 0.05)}*0.12*sin(2*PI*${[180, 210, 150][v]}*t)`, L),
  ], { L, echo: '0.85:0.35:11|23:0.2|0.1', hp: 150, lpR: 9500, haas: 0.6, widen: 1.5, fo: 0.07 });
};

const glitch = (v: number): string => {
  const L = scale(0.35, v); const rate = [26, 34, 20][v]!; const f1 = [260, 340, 190][v]!;
  const gate = `lt(mod(t*${rate},1),${[0.5, 0.42, 0.6][v]})*lt(t,${f(L * 0.85)})`;
  const sq = `sgn(sin(2*PI*t*${f1}*(1+mod(floor(t*${rate}),3)*0.5)))`;
  return build([
    expr(`0.5*${gate}*${sq}`, L),
    noise({ seed: 271 + v, d: L, a: 0.6, chain: 'highpass=f=2500', env: `lt(mod(t*${f(rate * 1.7)},1),0.3)*lt(t,${f(L * 0.85)})` }),
    expr(`0.35*${gate}*sin(2*PI*t*${f1 * 6}*(1+mod(floor(t*${rate * 2}),4)*0.25))`, L),
  ], { L, crush: `acrusher=bits=${[5, 4, 6][v]}:mode=lin:aa=0:samples=${[6, 9, 4][v]}:mix=1`, echo: '0.9:0.25:7|15:0.15|0.08', hp: 100, lpR: 9000, haas: 0.5, widen: 1.8, fo: 0.04 });
};

const sparkle = (v: number): string => {
  const L = scale(0.9, v);
  const base = [3520, 4186, 3136][v]!;
  const ratios = [1, 1.26, 1.5, 1.68, 2, 1.19];
  const tms = [[0, 0.07, 0.13, 0.22, 0.31, 0.43], [0, 0.05, 0.16, 0.2, 0.35, 0.47], [0, 0.09, 0.12, 0.26, 0.29, 0.41]][v]!;
  const evs: Ev[] = tms.map((t, i) => ({ t, a: 1 - i * 0.1, f: base * ratios[(i * 2 + v) % 6]! }));
  return build([
    expr(`${evTone(evs, 8, [[1, 0.5], [1.005, 0.3], [2.76, 0.12, 1.5]], 0.002)}`, L),
    expr(`${evTone(evs.map((e) => ({ ...e, t: e.t + 0.02, f: (e.f ?? 4000) * 0.5 })), 6, [[1, 0.6], [1.004, 0.4]], 0.003)}*0.35*(0.7+0.3*sin(2*PI*${[9, 11, 7][v]}*t))`, L),
    noise({ seed: 281 + v, d: L, a: 0.2, chain: 'highpass=f=7000', env: `${evEnv(evs, 90, 0.002)}` }),
  ], { L, echo: '0.8:0.5:47|83|131:0.3|0.22|0.14', hp: 800, lpR: 12000, haas: 1.1, widen: 2.0, fo: 0.25 });
};

const bassDrop = (v: number): string => {
  const L = scale(0.8, v); const f0 = [120, 140, 105][v]!; const f1 = [40, 36, 45][v]!; const kp = [5, 6, 4.2][v]!;
  const ph = `(${f1}*t+${f0 - f1}*(1-exp(-t*${kp}))/${kp})`;
  return build([
    expr(`min(t/0.003,1)*exp(-t*${[2.6, 3.2, 2.2][v]})*(${detuned(ph, 0.9)})`, L),
    expr(`min(t/0.003,1)*exp(-t*${[4.5, 5, 4][v]})*0.3*sin(2*PI*2*${ph})`, L),
    noise({ seed: 291 + v, d: L, a: 0.8, chain: `bandpass=f=${[2000, 2600, 1500][v]}:width_type=q:w=0.6`, env: tr(160, 0.001) }),
    noise({ seed: 301 + v, d: L, a: 0.3, color: 'brown', chain: 'lowpass=f=500', env: `${tr(5, 0.01)}` }),
  ], { L, drive: 1.8, echo: '0.85:0.4:37|71:0.25|0.14', hp: 20, lpR: 7000, haas: 0.5, widen: 1.1, fo: 0.2 });
};

function def(desc: string, dur: number, fn: (v: number) => string): SfxDef {
  return { desc, dur, variants: V3.map(fn) };
}

export const SFX: Record<string, SfxDef> = {
  pop: def('short bubbly pop (icon/list reveals)', 0.22, pop),
  click: def('tight UI click (steps, badges)', 0.09, click),
  ding: def('bright bell (stats, highlights)', 0.9, ding),
  whoosh: def('air whoosh (transitions)', 0.6, whoosh),
  riser: def('rising sweep (build-up before reveal)', 1.0, riser),
  swoosh: def('swept-filter swish moving across the stereo field (text slides)', 0.4, swoosh),
  'ui-click': def('capacitive crisp UI tap (cursor / button click)', 0.07, uiClick),
  impact: def('tight low sub-hit (hero title / bold stat slam)', 0.6, impact),
  chime: def('warm harmonic resolve (end card / section close)', 1.1, chime),
  tick: def('subtle rhythmic tick (stepped list / countdown)', 0.07, tick),
  ambience: def('soft airy swell (section breather / b-roll texture)', 1.0, ambience),
  typing: def('6-8 soft keyboard keystrokes with a heavier space bar (typing on screen, text appearing, chat)', 0.9, typing),
  'mouse-click': def('two-part plastic mouse click, press then release (screen recordings, cursor clicks)', 0.15, mouseClick),
  notification: def('FM glass/e-piano two-note UI ping or bubble pop plus bell (message/alert, app notification)', 0.7, notification),
  shutter: def('camera shutter, noise burst plus mechanical click pair (photo/screenshot moment)', 0.3, shutter),
  glitch: def('short digital stutter (error, cut-to-glitch, tech transition)', 0.35, glitch),
  sparkle: def('quiet high shimmering bell cluster (magic, polish, success; use low volume)', 0.9, sparkle),
  'bass-drop': def('sub sweep down 120 to 40 Hz with click attack (big reveal, beat drop)', 0.8, bassDrop),
};

export const SFX_KINDS = Object.keys(SFX);

/** Peak / RMS (dBFS, all channels) and duration of an audio file, via ffmpeg astats. */
export async function measureSfx(file: string): Promise<{ peakDb: number; rmsDb: number; dur: number }> {
  const { log } = await ffmpeg({ args: ['-i', file, '-af', 'astats=metadata=0:reset=0', '-f', 'null', '-'] });
  const overall = log.slice(log.lastIndexOf('Overall'));
  const num = (re: RegExp): number => {
    const m = re.exec(overall);
    if (!m) throw new Error(`could not measure ${file}: ${re}`);
    return m[1] === '-inf' ? -120 : Number(m[1]);
  };
  const peakDb = num(/Peak level dB:\s*(-?[\d.]+|-inf)/);
  const rmsDb = num(/RMS level dB:\s*(-?[\d.]+|-inf)/);
  const samples = num(/Number of samples:\s*(\d+)/);
  // "Number of samples" in Overall counts all channels' samples per channel group; take the per-channel figure.
  const ch = /Channel: 1[\s\S]*?Number of samples:\s*(\d+)/.exec(log);
  const perChannel = ch ? Number(ch[1]) : samples / 2;
  return { peakDb, rmsDb, dur: perChannel / SR };
}

export async function sfxFile(cacheDir: string, kind: string, variant = 0): Promise<string> {
  const def = SFX[kind];
  if (!def) throw new Error(`unknown sfx ${kind}`);
  const n = ((Math.trunc(variant) % def.variants.length) + def.variants.length) % def.variants.length;
  // name carries a hash of the graph so any change to a variant regenerates instead of serving stale audio
  const file = path.join(cacheDir, `${kind}-${createHash('sha1').update(def.variants[n]!).digest('hex').slice(0, 8)}.wav`);
  if (await exists(file)) return file;
  await mkdir(cacheDir, { recursive: true });
  const tmp = tmpFor(file, '.wav');
  const tmp2 = tmpFor(file, '.gain.wav');
  try {
    await ffmpeg({ args: ['-filter_complex', def.variants[n]!, '-map', '[out]', '-t', f(def.dur + 0.05), '-ac', '2', '-ar', String(SR), '-c:a', 'pcm_s16le', tmp] });
    const m = await measureSfx(tmp);
    let done = tmp;
    if (m.peakDb < PEAK_OK[0] || m.peakDb > PEAK_OK[1]) {
      const gain = PEAK_TARGET_DB - m.peakDb;
      await ffmpeg({ args: ['-i', tmp, '-af', `volume=${f(gain)}dB`, '-ac', '2', '-ar', String(SR), '-c:a', 'pcm_s16le', tmp2] });
      done = tmp2;
    }
    await rename(done, file);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
    await rm(tmp2, { force: true }).catch(() => {});
  }
  return file;
}

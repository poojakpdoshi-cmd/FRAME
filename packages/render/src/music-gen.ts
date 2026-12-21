/**
 * A music bed synthesized locally with FFmpeg expressions: no downloads, no licences, nothing to credit. A chord
 * progression on a soft pad, a bass on the roots, and (by mood) a kick on the beat and a hat off it, at a tempo, so a
 * bed exists for every reel and its bars are known (the mix resolves on a bar; visuals can land on beats).
 */
import path from 'node:path';
import { mkdir, rename, rm } from 'node:fs/promises';
import { exists } from '../../core/src/index.ts';
import { ffmpeg } from '../../media/src/ffmpeg.ts';
import { tmpFor } from './stage.ts';

const SR = 48000;

/** A chord: three pad notes and the bass root (Hz). */
type Chord = { pad: [number, number, number]; root: number };
const C: Record<string, Chord> = {
  Am: { pad: [220, 261.63, 329.63], root: 110 },
  F: { pad: [174.61, 220, 261.63], root: 87.31 },
  C: { pad: [261.63, 329.63, 392], root: 130.81 },
  G: { pad: [196, 246.94, 293.66], root: 98 },
  Em: { pad: [164.81, 196, 246.94], root: 82.41 },
  Dm: { pad: [146.83, 174.61, 220], root: 73.42 },
};

export interface MusicMood { desc: string; bpm: number; chords: string[]; kick: number; hat: number; bass: number; pad: number; cutoff: number }
export const MUSIC_MOODS: Record<string, MusicMood> = {
  tech: { desc: 'minor, steady pulse: explainers, tools, tech news', bpm: 100, chords: ['Am', 'F', 'C', 'G'], kick: 0.5, hat: 0.07, bass: 0.22, pad: 0.075, cutoff: 2600 },
  upbeat: { desc: 'major, bright and driving: launches, wins, how-tos', bpm: 116, chords: ['C', 'G', 'Am', 'F'], kick: 0.55, hat: 0.09, bass: 0.22, pad: 0.07, cutoff: 3400 },
  calm: { desc: 'slow pad and bass, no drums: stories, reflective talk', bpm: 76, chords: ['Am', 'Em', 'F', 'C'], kick: 0, hat: 0, bass: 0.16, pad: 0.09, cutoff: 1800 },
  lofi: { desc: 'laid-back minor with a soft kick: chill tips, vlogs', bpm: 84, chords: ['Dm', 'Am', 'F', 'C'], kick: 0.38, hat: 0.05, bass: 0.18, pad: 0.08, cutoff: 1500 },
};
export const MUSIC_MOOD_IDS = Object.keys(MUSIC_MOODS);

const n = (x: number) => String(Math.round(x * 10000) / 10000);

/** The bar length (s) of a tempo in 4/4. */
export const barOf = (bpm: number) => (60 / bpm) * 4;

/** Whole bars covering `dur` seconds plus one to fade on (a bed never loops mid-reel), at most 64. */
export function barsFor(dur: number, bpm: number): number {
  return Math.max(4, Math.min(64, Math.ceil(dur / barOf(bpm)) + 1));
}

/**
 * The lavfi graph of a bed: `aevalsrc` voices (pad, bass, kick, hat) mixed, low-passed for warmth, faded at both ends.
 * Pure: the same mood, tempo and bars give the same graph, so the file is cached by them.
 */
export function musicGraph(mood: string, bpm?: number, bars = 16): string {
  const m = MUSIC_MOODS[mood];
  if (!m) throw new Error(`unknown music mood ${mood} (${MUSIC_MOOD_IDS.join(', ')})`);
  const tempo = bpm ?? m.bpm;
  const beat = 60 / tempo, bar = beat * 4, cyc = bar * m.chords.length, d = bar * bars;
  const chords = m.chords.map((k) => C[k]!);
  // Which chord sounds: the bar within the progression (a gate per chord), with a soft swell inside each bar.
  const gate = (k: number) => `between(mod(t\\,${n(cyc)})\\,${n(k * bar)}\\,${n((k + 1) * bar - 1e-4)})`;
  const swell = `min(1\\,mod(t\\,${n(bar)})/0.25)*min(1\\,(${n(bar)}-mod(t\\,${n(bar)}))/0.2)`;
  const tone = (f: number) => `(sin(2*PI*${n(f)}*t)+0.35*sin(2*PI*${n(f * 2.003)}*t)+0.5*sin(2*PI*${n(f * 0.998)}*t))`;
  const pad = chords.map((c, k) => `${gate(k)}*(${c.pad.map(tone).join('+')})`).join('+');
  const tb = `mod(t\\,${n(beat)})`;
  const bass = chords.map((c, k) => `${gate(k)}*sin(2*PI*${n(c.root)}*t)`).join('+');
  const voices: string[] = [
    `aevalsrc='${n(m.pad)}*(${pad})*${swell}*(0.85+0.15*sin(2*PI*0.25*t))':s=${SR}:d=${n(d)}[pad]`,
    `aevalsrc='${n(m.bass)}*(${bass})*(0.35+0.65*exp(-${tb}*3.5))':s=${SR}:d=${n(d)}[bass]`,
  ];
  const mix = ['[pad]', '[bass]'];
  if (m.kick > 0) {
    voices.push(`aevalsrc='${n(m.kick)}*sin(2*PI*${tb}*(48+110*exp(-${tb}*32)))*exp(-${tb}*9)':s=${SR}:d=${n(d)}[kick]`);
    mix.push('[kick]');
  }
  if (m.hat > 0) {
    const th = `mod(t+${n(beat / 2)}\\,${n(beat)})`;
    voices.push(`anoisesrc=d=${n(d)}:c=white:r=${SR}:a=1:s=5,highpass=f=7000,volume='${n(m.hat)}*exp(-${th}*55)':eval=frame[hat]`);
    mix.push('[hat]');
  }
  const fadeOut = Math.min(bar, 2.5);
  return `${voices.join(';')};${mix.join('')}amix=inputs=${mix.length}:normalize=0,lowpass=f=${m.cutoff},afade=t=in:d=0.6,afade=t=out:st=${n(d - fadeOut)}:d=${n(fadeOut)},alimiter=limit=0.7[out]`;
}

/** Render a bed to `<dir>/music-<mood>-<bpm>-<bars>.wav` (cached) and return its path. */
export async function musicBedFile(dir: string, mood: string, opts: { bpm?: number; bars?: number } = {}): Promise<string> {
  const m = MUSIC_MOODS[mood];
  if (!m) throw new Error(`unknown music mood ${mood} (${MUSIC_MOOD_IDS.join(', ')})`);
  const bpm = Math.round(opts.bpm ?? m.bpm), bars = opts.bars ?? 16;
  const file = path.join(dir, `music-${mood}-${bpm}-${bars}-v1.wav`);
  if (await exists(file)) return file;
  await mkdir(dir, { recursive: true });
  const tmp = tmpFor(file, '.wav');
  try {
    await ffmpeg({ args: ['-filter_complex', musicGraph(mood, bpm, bars), '-map', '[out]', '-ac', '2', '-ar', String(SR), '-c:a', 'pcm_s16le', tmp] });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
  return file;
}

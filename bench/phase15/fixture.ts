/**
 * Phase 15 synthetic multi-source fixture (deterministic correctness only — never evidence of creative quality).
 * Sources are handed over in a scrambled order: an outro, the main recording (with a flubbed take and a clean retake of
 * the same line), a speech-free ambient clip, an intro, a second camera angle of the main recording (same audio, starts
 * 2.3 s later, no transcript) and a byte-identical duplicate of the ambient clip. Audio is speech-like synthetic bursts;
 * transcripts are scripted.
 */
import fs from 'node:fs';
import path from 'node:path';
type W = { w: string; s: number; e: number };
const words = (t: string, s0: number): W[] => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.28 }));
const burst = (f: number, k: number) => `aevalsrc='0.5*sin(2*PI*(${f}+40*sin(${k}*t))*t)*gt(sin(2*PI*1.7*t+${k})+sin(2*PI*0.53*t+1)+0.4*sin(2*PI*3.1*t),0.5)':s=48000`;
export const MAIN_OFFSET = 2.3;
export function scale(n: number): number { return Math.max(1, Math.round(n)); }

export async function buildFixture(dir: string, ffmpeg: (o: { args: string[] }) => Promise<unknown>, o: { mainSeconds?: number } = {}): Promise<{ files: Record<string, string>; transcripts: Record<string, W[]> }> {
  fs.mkdirSync(dir, { recursive: true });
  const M = o.mainSeconds ?? 36;
  const f = (n: string) => path.join(dir, `${n}.mp4`);
  const enc = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-shortest'];
  const master = path.join(dir, 'master.wav');
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `${burst(180, 3)}:d=${M + MAIN_OFFSET + 1}`, master] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `testsrc2=s=1280x720:r=30:d=12`, '-f', 'lavfi', '-i', `${burst(240, 5)}:d=12`, ...enc, f('intro')] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `smptebars=s=1280x720:r=30:d=${M}`, '-i', master, '-t', String(M), ...enc, f('main')] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `testsrc=s=1280x720:r=30:d=${M}`, '-ss', String(MAIN_OFFSET), '-i', master, '-t', String(M - 3), ...enc, f('angle')] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `mandelbrot=s=1280x720:r=30`, '-f', 'lavfi', '-i', 'anoisesrc=d=10:a=0.05:color=brown', '-t', '10', ...enc, f('ambient')] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', `rgbtestsrc=s=1280x720:r=30:d=9`, '-f', 'lavfi', '-i', `${burst(320, 7)}:d=9`, ...enc, f('outro')] });
  fs.copyFileSync(f('ambient'), f('ambient-copy'));
  // Scripted speech. Main: an explanation, a flubbed take ("um", trails off) and a clean retake of the same line, more
  // explanation; extended with numbered points for longer workloads.
  const main: W[] = [
    ...words('Every recording we make has long pauses and repeated takes.', 0.5),
    ...words('Um the editor um finds the best version of each line and', 5),
    ...words('The editor finds the best version of each line automatically.', 9.5),
    ...words('It also groups the recordings into chapters that make sense.', 14.5),
    ...words('Each chapter gets its own pacing and its own treatment.', 19.5),
  ];
  for (let t = 25, k = 1; t + 4 < M; t += 5.5, k++) main.push(...words(`Point ${k} covers another detail of the workflow in depth.`, t));
  return {
    files: { outro: f('outro'), main: f('main'), ambient: f('ambient'), intro: f('intro'), angle: f('angle'), 'ambient-copy': f('ambient-copy') },
    transcripts: {
      intro: [...words('Hi and welcome to this walkthrough.', 0.6), ...words('Today I will show you how long recordings become one story.', 4)],
      main,
      outro: [...words('That is all for today.', 0.5), ...words('Thanks for watching and see you next time.', 3.5)],
    },
  };
}

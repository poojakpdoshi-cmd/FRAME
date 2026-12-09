/**
 * Phase 14 synthetic multi-shot fixture (deterministic correctness only — never evidence of creative quality):
 * shot A moving test pattern; shots B1/B2 two different camera pans to the right; shot C a static, darker frame;
 * a continuous tone as audio; a scripted transcript with sentence pauses so the rough cut creates real boundaries.
 */
import path from 'node:path';
import fs from 'node:fs';
export const SCRIPT: [string, number][] = [
  ['Most editors waste hours on setup before they cut anything.', 0.3],
  ['So we built a tool that checks everything first.', 4.6],
  ['The camera follows the road as we move to the next part.', 9.4],
  ['Every frame here keeps moving in the same direction.', 14.4],
  ['Finally the results speak for themselves.', 20.4],
  ['Follow for more editing tools.', 24.4],
];
export const words = () => SCRIPT.flatMap(([t, s]) => t.split(' ').map((x, i) => ({ w: x, s: s + i * 0.33, e: s + i * 0.33 + 0.28 })));
export async function buildFixture(dir: string, ffmpeg: (o: { args: string[] }) => Promise<unknown>): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  const seg = (n: string) => path.join(dir, `${n}.mp4`);
  const enc = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-an'];
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=9', ...enc, seg('a')] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc=s=3200x720:r=30:d=5', '-vf', 'crop=1280:720:x=t*320:y=0', ...enc, seg('b1')] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'mandelbrot=s=3200x720:r=30', '-t', '6', '-vf', 'crop=1280:720:x=t*300:y=0', ...enc, seg('b2')] });
  await ffmpeg({ args: ['-f', 'lavfi', '-i', 'smptehdbars=s=1280x720:r=30:d=9', '-vf', 'eq=brightness=-0.35', ...enc, seg('c')] });
  const list = path.join(dir, 'list.txt');
  fs.writeFileSync(list, ['a', 'b1', 'b2', 'c'].map((n) => `file '${seg(n)}'`).join('\n'));
  const out = path.join(dir, 'talk.mp4');
  await ffmpeg({ args: ['-f', 'concat', '-safe', '0', '-i', list, '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=29', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out] });
  return out;
}

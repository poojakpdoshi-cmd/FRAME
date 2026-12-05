/**
 * Agent-directed edit through FRAME's public API: a creator's phone-shot explainer about NVIDIA × SpaceX
 * "Kyber Galaxy". Usage: node eval/directed/nvidia.ts <project> edit|preview|final|review
 *
 * Creative decisions (and why):
 *  - Story: open on the strongest spoken line (v1 without "I mean seriously"), keep the creator's argument order
 *    (announcement → question → Earth problem → orbit answer → catch → date), and answer "here's the catch" with the
 *    keynote engineer's own words as evidence instead of an illustrative graphic.
 *  - Frame: every take shares one composition with an empty white wall above the head. Type lives there, in dark ink,
 *    so it never covers the face, the hands or the busy shirt print. One chaptered header tracks the argument;
 *    captions carry the speech. No zoom schedule, no sound effects, no transitions between talking-head takes.
 *  - Insert: the keynote clip is a repost with someone else's burned title and word captions. A black band masks
 *    both, leaving the picture full-width; captions turn white below it. It is labelled as NVIDIA's keynote.
 *  - Accuracy: on-screen text restates only what is said. "dataset" (v1) is kept as spoken and flagged for review.
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import * as frame from '../../packages/engine/src/api.ts';

const project = path.resolve(process.argv[2] ?? '.');
const mode = process.argv[3] ?? 'edit';
const ctx: frame.Ctx = { project, actor: 'agent', detail: 'standard' };

// ---- cut: [asset, from, to] in source seconds, trimmed to word boundaries with short handles
const CUT: [string, number, number][] = [
  ['v1', 1.74, 7.86],   // "We are now planning to launch an entire dataset of AI into outer space."
  ['v3', 0.10, 10.22],  // "On December 1, NVIDIA and SpaceX announced Kyber Galaxy, a supercomputer…"
  ['v4', 0.12, 3.42],   // "But the main question is, why are we taking it into space?"
  ['v5', 0.24, 8.36],   // "Well, in Earth, AI data centers consume enormous amount of electricity…"
  ['v6', 0.12, 5.72],   // "In space, this supercomputer could harness abundant solar energy and"
  ['v7', 0.12, 4.16],   // "can reduce their dependence on earth's power infrastructure."
  ['v9', 0.16, 2.17],   // "But here's the catch."
  ['v10', 6.30, 13.52], // keynote: "It's eight feet tall, four feet deep… shock and vibe of a rocket launch."
  ['v9', 2.18, 12.12],  // "Cooling supercomputers and protecting it from cosmic radiations… launch it in 2027."
  ['v2', 0.16, 3.32],   // "There is no limit of humans what they can achieve."
  ['v8', 0.22, 4.42],   // "For these types of updates and tools, don't forget to follow me."
];
// cut on frame boundaries so every clip, caption range and scene starts on a real frame
const FPS = 30, q = (t: number) => Math.round(t * FPS) / FPS;
for (const c of CUT) { c[1] = +q(c[1]).toFixed(4); c[2] = +q(c[2]).toFixed(4); }
const starts: number[] = [];
let acc = 0;
for (const [, a, b] of CUT) { starts.push(+acc.toFixed(4)); acc = q(acc + b - a); }
const T = (i: number, srcT: number) => +(starts[i]! + srcT - CUT[i]![1]).toFixed(3); // source time of clip i → timeline
const total = +acc.toFixed(3);

// ---- design system
const INK = '#15181D', ACCENT = '#B8461B';
const styles = [
  // hierarchy by size, width and colour, not by decoration: a rust chapter kicker, a condensed headline, wider speech
  { id: 'kicker', font: 'semibold', size: 38, color: ACCENT, tracking: 0.14, upper: true },
  { id: 'title', font: 'news-condensed', size: 88, color: INK },
];
// keys must stay strictly inside the scene span: end one frame early
const fadeKeys = (d: number) => [{ t: 0, o: 0, y: 0.008 }, { t: 0.35, o: 1, y: 0, e: 'out' }, { t: +Math.max(0.4, d - 0.33).toFixed(3), o: 1 }, { t: +(d - 0.034).toFixed(3), o: 0, e: 'in' }];
const header = (id: string, at: number, to: number, kicker: string, title?: string) => {
  const a = +at.toFixed(3), d = +(to - a).toFixed(3);
  return {
    op: 'scene', id, spec: {
      v: 1, at: a, duration: d, ratio: '9:16', styles,
      layers: [
        { id: 'k', kind: 'text', render: 'canvas', style: 'kicker', text: kicker, x: 0.5, y: 0.098, w: 0.8, h: 0.028, keys: fadeKeys(d) },
        ...(title ? [{ id: 't', kind: 'text', render: 'canvas', style: 'title', text: title, x: 0.5, y: 0.143, w: 0.86, h: 0.056, keys: fadeKeys(d) }] : []),
      ],
    },
  };
};

// Keynote: the subject (an 8-ft rack with the presenter for scale) is a narrow vertical strip, x≈270–420, y≈460–790 of
// the 720×1280 repost. A 1.7× crop window (424×753 at x≈133, y≈250) centres it and fills the frame height with it.
// After the crop the picture spans y≈0.16–0.72; the repost's burned title ends ≈0.107 and its captions start ≈0.724,
// so black bands cover 0–0.15 and 0.722–1 and the picture's own black stage merges into them.
const KEY_BASE = 1.7, keyWin = 1 - 1 / KEY_BASE;
const keyFocus = { x: +(133 / (720 * keyWin)).toFixed(4), y: +(250 / (1280 * keyWin)).toFixed(4) };
const kIn = starts[7]!, kOut = starts[8]!;
const keynoteMask = {
  op: 'scene', id: 'keynote', spec: {
    v: 1, at: kIn, duration: +(kOut - kIn).toFixed(3), ratio: '9:16',
    styles: [{ id: 'kicker', font: 'semibold', size: 38, color: '#A7AFBC', tracking: 0.14, upper: true }],
    layers: [
      { id: 'top', kind: 'rect', fill: '#000000', x: 0.5, y: 0.075, w: 1, h: 0.15, overlap: true, bleed: true },
      { id: 'bottom', kind: 'rect', fill: '#000000', x: 0.5, y: 0.861, w: 1, h: 0.278, overlap: true, bleed: true },
      { id: 'label', kind: 'text', render: 'canvas', style: 'kicker', text: 'NVIDIA keynote', x: 0.5, y: 0.098, w: 0.8, h: 0.028 },
    ],
  },
};

const ops: Record<string, unknown>[] = [
  { op: 'format', ratio: '9:16', fps: 30 },
  ...CUT.map(([src, a, b], i) => ({ op: 'keep', src, ranges: [[a, b]], append: i > 0 })),
  // one shared composition for the talking-head takes, un-mirrored (front camera: the shirt read "ꓤONOH");
  // the keynote insert is not mirrored and is cropped in on its subject
  { op: 'frame', fit: 'cover', base: 1, flip: true },
  { op: 'frame', clip: '$KEYNOTE', flip: false, base: KEY_BASE, focus: keyFocus },
  { op: 'fix', find: 'radiations', replace: 'radiation' },
  { op: 'fix', find: 'mass', replace: 'massive' },
  { op: 'captions', engine: 'canvas', style: 'clean', motion: 'phrase', highlight: 'none', font: 'grotesk', size: 0.8,
    color: INK, accent: ACCENT, emphasis: true, emphasisWords: ['Kyber Galaxy', '2027'], stroke: 0, upper: false, maxWords: 6, y: 0.262,
    ranges: [{ from: kIn, to: kOut, color: '#F2F4F7', accent: '#F2F4F7', y: 0.80 }] },
  header('h1', 0, T(1, 4.17), 'NVIDIA × SpaceX'),
  header('h2', T(1, 4.17), starts[2]!, 'NVIDIA × SpaceX', 'Kyber Galaxy'),
  header('h3', starts[2]!, starts[3]!, 'The question', 'Why space?'),
  header('h4', starts[3]!, starts[4]!, 'On Earth', 'Power and cooling'),
  header('h5', starts[4]!, starts[6]!, 'In orbit', 'Abundant sunlight'),
  keynoteMask,
  header('h7', kOut, T(8, 8.10), 'The catch', 'Cooling and radiation'),
  header('h8', T(8, 8.10), starts[9]!, 'Planned launch', '2027'),
  { op: 'audio', hp: 80, comp: 'light', fadeIn: 0.012, fadeOut: 0.02 },
  { op: 'loudness', lufs: -15 },
];

const out = (n: string) => path.join(project, 'renders', n);
if (mode === 'edit') {
  // pass 1 cuts; clip ids are assigned then, so the keynote clip is found by its source before pass 2
  const cutOps = ops.filter((o) => o.op === 'format' || o.op === 'keep');
  await frame.edit(ctx, { ops: cutOps });
  const revDir = path.join(project, '.tmep', 'revs');
  const last = (await fs.readdir(revDir)).filter((n) => n.endsWith('.json')).sort().at(-1)!;
  const tl = JSON.parse(await fs.readFile(path.join(revDir, last), 'utf8')).tl as { clips: { id: string; src: string }[] };
  const keyClip = tl.clips.find((c) => c.src === 'v10')!.id;
  const rest = ops.filter((o) => !cutOps.includes(o)).map((o) => (o.clip === '$KEYNOTE' ? { ...o, clip: keyClip } : o));
  const r = await frame.edit(ctx, { ops: rest });
  console.log(JSON.stringify({ rev: (r as { rev?: number }).rev, total, starts: starts.map((s) => +s.toFixed(2)), kIn, kOut }, null, 1));
} else if (mode === 'preview' || mode === 'final') {
  const r = await frame.render(ctx, { preview: mode === 'preview', out: `renders/nvidia-${mode}.mp4`, parallel: 1, wait: 1000 } as never);
  console.log(JSON.stringify(r).slice(0, 600));
} else if (mode === 'review') {
  const file = process.argv[4] ?? `renders/nvidia-preview.mp4`;
  const r = await frame.inspect(ctx, { what: 'review', file, maxFrames: 12, width: 540 } as never);
  await fs.writeFile(out('nvidia-review.json'), JSON.stringify(r, null, 1));
  console.log(JSON.stringify(r).slice(0, 1500));
}

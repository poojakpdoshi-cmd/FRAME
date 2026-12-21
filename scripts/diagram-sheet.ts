/**
 * Contact sheet: one still per diagram kind at 85% of a 6 s scene, 540x960, then a grid of all of them.
 *   SCENES=1 instead draws character scenes (SCENE_EXAMPLES) to outputs/scene-sheet.
 *   node scripts/diagram-sheet.ts [theme] [ratio]
 * Stills go to outputs/diagram-sheet/<kind>.png and the grid to outputs/diagram-sheet/sheet.png. Frames are drawn with the
 * same path as a render (compileScenes -> VectorRun -> drawVectorFrame); only the one frame is rasterised.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { applyOps, emptyTimeline, newClip, visualSceneSchema, type Ratio } from '../packages/core/src/index.ts';
import { compileScenes } from '../packages/motion/src/scene.ts';
import { canvasModule, drawVectorFrame } from '../packages/motion/src/vector.ts';
import { compileDiagram, DIAGRAM_KINDS, THEMES, type DiagramKind, type DiagramSpec } from '../packages/story/src/diagrams.ts';

export const EXAMPLES: Record<DiagramKind, DiagramSpec> = {
  flow: { kind: 'flow', title: 'How a request becomes a reply', items: [
    { label: 'Your request arrives', icon: 'arrow' }, { label: 'The server checks its cache' }, { label: 'The model writes an answer' }, { label: 'The reply streams back to you' }] },
  cycle: { kind: 'cycle', title: 'The water cycle', items: [
    { label: 'Sun heats the ocean' }, { label: 'Water evaporates' }, { label: 'Clouds form' }, { label: 'Rain falls' }, { label: 'Rivers run to sea', icon: 'globe' }] },
  hub: { kind: 'hub', title: 'One idea, many places', center: { label: 'Your brand', icon: 'star' }, items: [
    { label: 'Short videos', icon: 'video' }, { label: 'Email list', icon: 'text' }, { label: 'Website', icon: 'globe' }, { label: 'Community', icon: 'users' }] },
  timeline: { kind: 'timeline', title: 'A short history of the web', items: [
    { label: 'First website goes live', note: '1991', icon: 'globe' }, { label: 'Search engines appear', note: '1998', icon: 'search' },
    { label: 'Phones get browsers', note: '2007', icon: 'phone' }, { label: 'Video takes over', note: '2015', icon: 'video' }] },
  compare: { kind: 'compare', title: 'Editing, two ways', columnTitles: ['By hand', 'Automated'], columns: [
    [{ label: 'Hours per video', good: false }, { label: 'Style drifts', good: false }, { label: 'Burnout', good: false }],
    [{ label: 'Minutes per video', good: true }, { label: 'Same look every time', good: true }, { label: 'Time to create', good: true }]] , items: [] },
  stat: { kind: 'stat', title: 'What changed', items: [{ label: 'faster edits with templates', value: 85 }], unit: '%' },
  list: { kind: 'list', title: 'What a good hook needs', items: [
    { label: 'A clear promise', icon: 'target' }, { label: 'One strong visual', icon: 'image' }, { label: 'A fast first second', icon: 'bolt' }, { label: 'A reason to stay', icon: 'clock' }] },
  funnel: { kind: 'funnel', title: 'From view to customer', items: [
    { label: 'People see the reel' }, { label: 'Some follow you' }, { label: 'A few click the link' }, { label: 'Fewer still buy' }] },
  tree: { kind: 'tree', title: 'Content plan', center: { label: 'Content plan', icon: 'book' }, items: [
    { label: 'Reels', icon: 'video', note: 'Hooks|Trends' }, { label: 'Stories', icon: 'phone', note: 'Polls|Q and A' }, { label: 'Posts', icon: 'image', note: 'Carousels' }] },
  venn: { kind: 'venn', title: 'Finding your niche', items: [{ label: 'What people want' }, { label: 'What you know' }], center: { label: 'Your niche' } },
  'before-after': { kind: 'before-after', title: 'The editing workflow', items: [{ label: 'Hours of editing for every clip' }, { label: 'Rendered in minutes' }] },
  headline: { kind: 'headline', title: 'Stop editing *manually*', items: [{ label: 'Let the engine do the repetitive work' }] },
  scene: { kind: 'scene', title: 'Launch *faster*', items: [{ label: 'Ship the first version this week' }], character: { action: 'present' }, prop: 'rocket' },
};

const ratios: Record<string, [Ratio, number, number]> = { '9:16': ['9:16', 540, 960], '1:1': ['1:1', 540, 540], '16:9': ['16:9', 960, 540] };

export const SCENE_EXAMPLES: DiagramSpec[] = [
  { kind: 'scene', title: 'Editing every reel *by hand*?', character: { action: 'stressed' }, items: [] },
  { kind: 'scene', title: 'Launch *faster*', items: [{ label: 'Ship the first version this week' }], character: { action: 'present' }, prop: 'rocket' },
  { kind: 'scene', title: 'What if it edited itself?', character: { action: 'think', look: 2, side: 'left' }, prop: 'lightbulb', items: [] },
  { kind: 'scene', items: [{ label: 'Record it on your phone' }], character: { action: 'hold', look: 1 }, prop: 'phone' },
  { kind: 'scene', title: '*1M* views', character: { action: 'celebrate', look: 4 }, prop: 'trophy', items: [] },
  { kind: 'scene', items: [{ label: 'Follow for part two' }], character: { action: 'wave', look: 3, side: 'left' } },
  { kind: 'scene', title: 'Nobody tells you this', character: { action: 'shrug', look: 5 }, items: [{ label: 'Consistency beats talent' }] },
  { kind: 'scene', title: 'Look at the *numbers*', character: { action: 'point' }, prop: 'chart', items: [] },
];

async function main(): Promise<void> {
  const theme = process.argv[2] ?? 'midnight';
  const [ratio, W, H] = ratios[process.argv[3] ?? '9:16'] ?? ratios['9:16']!;
  if (!THEMES[theme]) throw new Error(`unknown theme ${theme}`);
  const scenes = !!process.env.SCENES;
  const out = path.resolve(scenes ? 'outputs/scene-sheet' : 'outputs/diagram-sheet');
  const list = scenes ? SCENE_EXAMPLES.map((d, i) => ({ name: `scene${i}-${d.character!.action}`, d })) : DIAGRAM_KINDS.map((k) => ({ name: k, d: EXAMPLES[k] }));
  mkdirSync(out, { recursive: true });
  const { createCanvas } = canvasModule();
  const stills: ReturnType<typeof createCanvas>[] = [];
  for (const { name: kind, d } of list) {
    const { content, notes } = compileDiagram(d, { duration: 6, theme, ratio: ratio as '9:16' | '1:1' | '16:9' });
    const spec = { v: 1, at: 0, duration: 6, ratio, ...content };
    const parsed = visualSceneSchema.parse(spec);
    if (!parsed.ok) throw new Error(`${kind}: ${JSON.stringify(parsed.issues)}`);
    const tl = emptyTimeline(ratio);
    tl.clips = [newClip(tl, 'v1', 0, 8)];
    const assets = { v1: { kind: 'video', dur: 8 } };
    const withScene = applyOps(tl, [{ op: 'scene', spec }], { assets, transcripts: {} }).tl;
    const compiled = compileScenes(withScene, [], new Map(Object.entries(assets)));
    if (compiled.layers.length) console.warn(`${kind}: ${compiled.layers.length} layers fell back to the ASS path and are not in the still`);
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    for (const run of compiled.vectors) {
      const shapes = run.layers.map((l) => (l.d ? new (canvasModule().Path2D)(l.d) : undefined));
      const layer = createCanvas(W, H);
      const f = Math.min(run.frames - 1, Math.round(0.85 * 6 * run.fps) - Math.round(run.at * run.fps));
      drawVectorFrame(layer.getContext('2d'), run, f, W / run.w, shapes);
      ctx.drawImage(layer, 0, 0);
    }
    writeFileSync(path.join(out, `${kind}.png`), canvas.encodeSync('png'));
    stills.push(canvas);
    console.log(`${kind}: ${content.layers.length} layers${notes.length ? `, notes: ${notes.join(' | ')}` : ''}`);
  }
  const sheet = createCanvas(W * 4, H * Math.ceil(stills.length / 4));
  const sctx = sheet.getContext('2d');
  stills.forEach((s, i) => sctx.drawImage(s, (i % 4) * W, Math.floor(i / 4) * H));
  writeFileSync(path.join(out, 'sheet.png'), sheet.encodeSync('png'));
  console.log(`wrote ${path.join(out, 'sheet.png')}`);
}
await main();

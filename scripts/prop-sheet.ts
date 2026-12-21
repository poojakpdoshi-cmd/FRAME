/**
 * Contact sheet of the prop library: one still per prop at 3.0 s of a 6 s 1:1 scene (540x540, solid theme background,
 * prop 360 px at the centre), then a 6-column grid of all of them (270x270 cells with the name).
 *   node scripts/prop-sheet.ts [theme]
 * Stills go to outputs/prop-sheet/<name>.png and the grid to outputs/prop-sheet/sheet.png. Frames use the same path as a
 * render (compileScenes -> VectorRun -> drawVectorFrame); only the one frame is rasterised.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { applyOps, emptyTimeline, newClip, visualSceneSchema } from '../packages/core/src/index.ts';
import { compileScenes } from '../packages/motion/src/scene.ts';
import { canvasModule, drawVectorFrame } from '../packages/motion/src/vector.ts';
import { THEMES } from '../packages/story/src/diagrams.ts';
import { compileProp, PROP_NAMES, propPalette } from '../packages/story/src/props.ts';

const S = 540, STILL = 3.0, COLS = 6, CELL = 270;

async function main(): Promise<void> {
  const theme = process.argv[2] ?? 'midnight';
  const th = THEMES[theme];
  if (!th) throw new Error(`unknown theme ${theme}`);
  const out = path.resolve('outputs/prop-sheet');
  mkdirSync(out, { recursive: true });
  const { createCanvas } = canvasModule();
  const stills: ReturnType<typeof createCanvas>[] = [];
  for (const name of PROP_NAMES) {
    const res = compileProp(name, { cx: S / 2, cy: S / 2, size: 360, W: S, H: S, tIn: 0.4, D: 6, palette: propPalette(th), idPrefix: 'prop' });
    const bg = { id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, fill: th.bg[0] };
    const spec = { v: 1, at: 0, duration: 6, ratio: '1:1', layers: [bg, ...res.layers] };
    const parsed = visualSceneSchema.parse(spec);
    if (!parsed.ok) throw new Error(`${name}: ${JSON.stringify(parsed.issues)}`);
    const tl = emptyTimeline('1:1');
    tl.clips = [newClip(tl, 'v1', 0, 8)];
    const assets = { v1: { kind: 'video', dur: 8 } };
    const withScene = applyOps(tl, [{ op: 'scene', spec }], { assets, transcripts: {} }).tl;
    const compiled = compileScenes(withScene, [], new Map(Object.entries(assets)));
    const canvas = createCanvas(S, S);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = th.bg[0];
    ctx.fillRect(0, 0, S, S);
    for (const run of compiled.vectors) {
      const shapes = run.layers.map((l) => (l.d ? new (canvasModule().Path2D)(l.d) : undefined));
      const layer = createCanvas(S, S);
      const f = Math.min(run.frames - 1, Math.round(STILL * run.fps) - Math.round(run.at * run.fps));
      drawVectorFrame(layer.getContext('2d'), run, f, S / run.w, shapes);
      ctx.drawImage(layer, 0, 0);
    }
    writeFileSync(path.join(out, `${name}.png`), canvas.encodeSync('png'));
    stills.push(canvas);
    console.log(`${name}: ${res.layers.length} layers`);
  }
  const rows = Math.ceil(PROP_NAMES.length / COLS);
  const sheet = createCanvas(COLS * CELL, rows * CELL);
  const sctx = sheet.getContext('2d');
  sctx.fillStyle = th.bg[0];
  sctx.fillRect(0, 0, sheet.width, sheet.height);
  stills.forEach((s, i) => {
    const x = (i % COLS) * CELL, y = Math.floor(i / COLS) * CELL;
    sctx.drawImage(s, x, y, CELL, CELL);
    sctx.font = '14px sans-serif';
    sctx.fillStyle = th.muted;
    sctx.fillText(PROP_NAMES[i]!, x + 8, y + 18);
  });
  writeFileSync(path.join(out, 'sheet.png'), sheet.encodeSync('png'));
  console.log(`wrote ${path.join(out, 'sheet.png')}`);
}
await main();

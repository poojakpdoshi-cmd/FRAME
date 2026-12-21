/**
 * Character contact sheet: every action at three moments (entrance settled, mid-action, held pose), 9:16 frames.
 *   node scripts/character-sheet.ts [theme] [look]
 * Writes outputs/character-sheet/sheet.png (one row per action). Frames use the render path (compileScenes -> drawVectorFrame).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { applyOps, emptyTimeline, newClip, visualSceneSchema } from '../packages/core/src/index.ts';
import { compileScenes } from '../packages/motion/src/scene.ts';
import { canvasModule, drawVectorFrame } from '../packages/motion/src/vector.ts';
import { THEMES } from '../packages/story/src/diagrams.ts';
import { CHARACTER_ACTIONS, compileCharacter } from '../packages/story/src/character.ts';

async function main(): Promise<void> {
  const theme = THEMES[process.argv[2] ?? 'midnight']!;
  const look = process.argv[3] === undefined ? undefined : Number(process.argv[3]);
  const W = 540, H = 960, D = 6, cell = 180, moments = [0.75, 2.0, 4.6];
  const out = path.resolve('outputs/character-sheet');
  mkdirSync(out, { recursive: true });
  const { createCanvas } = canvasModule();
  const sheet = createCanvas(cell * moments.length * 2, (cell * 16 / 9) * Math.ceil(CHARACTER_ACTIONS.length / 2));
  const g = sheet.getContext('2d');
  let i = 0;
  for (const action of CHARACTER_ACTIONS) {
    const ch = compileCharacter({ action, side: 'right', ...(look !== undefined && { look: look + i }) }, { cx: W * 0.4, bottom: H * 0.74, height: H * 0.46, W, H, tIn: 0.2, D, theme, seed: action });
    const spec = { v: 1, at: 0, duration: D, ratio: '9:16', layers: [{ id: 'bg', render: 'canvas', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, fill: theme.bg[0] }, ...ch.layers] };
    const parsed = visualSceneSchema.parse(spec);
    if (!parsed.ok) throw new Error(`${action}: ${JSON.stringify(parsed.issues).slice(0, 600)}`);
    const tl = emptyTimeline('9:16');
    tl.clips = [newClip(tl, 'v1', 0, 8)];
    const assets = { v1: { kind: 'video', dur: 8 } };
    const withScene = applyOps(tl, [{ op: 'scene', spec }], { assets, transcripts: {} }).tl;
    const compiled = compileScenes(withScene, [], new Map(Object.entries(assets)));
    moments.forEach((t, j) => {
      const c = createCanvas(W, H);
      const ctx = c.getContext('2d');
      for (const run of compiled.vectors) {
        const shapes = run.layers.map((l) => (l.d ? new (canvasModule().Path2D)(l.d) : undefined));
        const layer = createCanvas(W, H);
        const f = Math.min(run.frames - 1, Math.round(t * run.fps) - Math.round(run.at * run.fps));
        drawVectorFrame(layer.getContext('2d'), run, f, W / run.w, shapes);
        ctx.drawImage(layer, 0, 0);
      }
      const col = (i % 2) * moments.length + j, row = Math.floor(i / 2);
      if (j === 1) writeFileSync(path.join(out, `${action}.png`), c.encodeSync('png'));
      g.drawImage(c, col * cell, row * cell * 16 / 9, cell, cell * 16 / 9);
    });
    g.fillStyle = '#FFFFFF'; g.font = '14px sans-serif';
    g.fillText(action, (i % 2) * moments.length * cell + 6, Math.floor(i / 2) * cell * 16 / 9 + 18);
    i++;
  }
  writeFileSync(path.join(out, 'sheet.png'), sheet.encodeSync('png'));
  console.log(path.join(out, 'sheet.png'));
}
main().catch((e) => { console.error(e); process.exit(1); });

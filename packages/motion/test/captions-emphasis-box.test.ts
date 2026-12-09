import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip } from '../../core/src/index.ts';
import { applyOps } from '../../core/src/ops.ts';
import { captionScenes } from '../src/captions.ts';
import { compileScenes } from '../src/scene.ts';
import { canvasModule, drawVectorFrame } from '../src/vector.ts';

const words = [
  { w: 'Two', s: 0, e: 0.3, src: 'v1', i: 0, k: 0 },
  { w: 'major', s: 0.3, e: 0.7, src: 'v1', i: 1, k: 1 },
  { w: 'problems.', s: 0.7, e: 1.2, src: 'v1', i: 2, k: 2 },
];

test('captions op stores emphasisBox and the canvas page carries it as accentBox', () => {
  const { tl } = applyOps(emptyTimeline(), [{ op: 'captions', engine: 'canvas', style: 'clean', emphasisWords: ['problems'], emphasisBox: true }], { transcripts: {}, assets: {} });
  assert.equal(tl.captions.emphasisBox, true);
  const layer = (captionScenes(tl, words, 3)[0]!.spec as { layers: Record<string, unknown>[] }).layers[0]!;
  assert.equal(layer.accentBox, true);
  assert.match(String(layer.text), /\*problems\.?\*/i);
});

test('an accent word sits on a box of its accent colour, in white; without the box it is coloured text', () => {
  const assets = { v1: { kind: 'video', dur: 5 } };
  const draw = (accentBox: boolean) => {
    const tl = emptyTimeline();
    tl.clips = [newClip(tl, 'v1', 0, 5)];
    const layer = { id: 't', kind: 'text', render: 'canvas', text: 'Two *problems* here', x: 0.5, y: 0.5, w: 0.9, h: 0.1, style: 'cap', accentColor: '#0000FF', ...(accentBox && { accentBox: true }), anim: { by: 'spoken', at: 0, stagger: 0, d: 0.01 } };
    const spec = { v: 1, at: 0, duration: 2, layers: [layer], styles: [{ id: 'cap', color: '#FF0000', size: 90, font: 'regular' }] };
    const out = compileScenes(applyOps(tl, [{ op: 'scene', spec }], { assets, transcripts: {} }).tl, [], new Map(Object.entries(assets)));
    const ctx = canvasModule().createCanvas(1080, 1920).getContext('2d');
    drawVectorFrame(ctx, out.vectors[0]!, 45, 1, []);
    const { data } = ctx.getImageData(0, 0, 1080, 1920);
    let blue = 0, white = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! < 200) continue;
      if (data[i + 2]! > 200 && data[i]! < 60 && data[i + 1]! < 60) blue++;
      if (data[i]! > 220 && data[i + 1]! > 220 && data[i + 2]! > 220) white++;
    }
    return { blue, white };
  };
  const plain = draw(false), boxed = draw(true);
  assert.ok(boxed.blue > plain.blue * 3, `the box fills the word's area in the accent colour (${boxed.blue} vs ${plain.blue})`);
  assert.ok(boxed.white > 100 && plain.white < 20, 'the boxed word is drawn in white');
});

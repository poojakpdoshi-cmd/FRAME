import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip } from '../../core/src/index.ts';
import { applyOps } from '../../core/src/ops.ts';
import { captionPageWords, captionScenes } from '../src/captions.ts';
import { fontIndex, resolveFont } from '../src/fonts.ts';
import { compileScenes } from '../src/scene.ts';
import { canvasModule, drawVectorFrame } from '../src/vector.ts';

const words = [
  { w: 'Two', s: 0, e: 0.3, src: 'v1', i: 0, k: 0 },
  { w: 'FRAME', s: 0.3, e: 0.7, src: 'v1', i: 1, k: 1 },
  { w: 'problems.', s: 0.7, e: 1.2, src: 'v1', i: 2, k: 2 },
];
const captions = (extra: Record<string, unknown>) => ({ ...emptyTimeline().captions, style: 'clean' as const, upper: false, emphasisWords: ['FRAME'], ...extra });

test('serif-italic resolves to an italic face or a serif fallback', () => {
  const r = resolveFont('serif-italic');
  assert.ok(r.name.length > 0);
  if (fontIndex().some((f) => f.italic && /georgia|palatino|cambria|times|fraunces|playfair|dejavu serif/i.test(f.family))) {
    assert.match(r.name, /italic/i);
  } else {
    assert.equal(r.name, resolveFont('serif').name);
  }
  // Upright lookups are unchanged: never an italic face.
  assert.doesNotMatch(resolveFont('serif').name, /italic/i);
});

test('captionPageWords uses emphasisFont for emphasis words only', () => {
  const c = captions({ font: 'regular', emphasisFont: 'serif-italic' });
  const lay = captionPageWords(words, c);
  assert.equal(lay.find((x) => x.text === 'FRAME')!.font, resolveFont('serif-italic').name);
  assert.ok(lay.find((x) => x.text === 'FRAME')!.emphasized);
  for (const x of lay.filter((y) => y.text !== 'FRAME')) assert.equal(x.font, resolveFont('regular').name);
});

test('a missing emphasisFont role falls back without throwing', () => {
  const c = captions({ font: 'regular', emphasisFont: 'NoSuchFont Italic' });
  const lay = captionPageWords(words, c);
  const f = lay.find((x) => x.text === 'FRAME')!.font;
  assert.ok(f === resolveFont('serif').name || f === resolveFont('regular').name, f);
});

test('captions op stores emphasisFont and the canvas layer carries it as accentFont', () => {
  const { tl } = applyOps(emptyTimeline(), [{ op: 'captions', engine: 'canvas', style: 'clean', emphasisFont: 'serif-italic' }], { transcripts: {}, assets: {} });
  assert.equal(tl.captions.emphasisFont, 'serif-italic');
  const scenes = captionScenes(tl, words, 3);
  const layer = (scenes[0]!.spec as { layers: Record<string, unknown>[] }).layers[0]!;
  assert.equal(layer.accentFont, 'serif-italic');
  assert.match(String(layer.text), /\*FRAME\*/);
});

test('canvas renders accent words in accentFont and wraps with its width', () => {
  const assets = { v1: { kind: 'video', dur: 5 } };
  const draw = (accentFont?: string) => {
    const tl = emptyTimeline();
    tl.clips = [newClip(tl, 'v1', 0, 5)];
    const layer = { id: 't', kind: 'text', render: 'canvas', text: 'Two *problems* here', x: 0.5, y: 0.5, w: 0.9, h: 0.1, style: 'cap', accentColor: '#0000FF', ...(accentFont && { accentFont }), anim: { by: 'spoken', at: 0, stagger: 0, d: 0.01 } };
    const spec = { v: 1, at: 0, duration: 2, layers: [layer], styles: [{ id: 'cap', color: '#FF0000', size: 90, font: 'regular' }] };
    const out = compileScenes(applyOps(tl, [{ op: 'scene', spec }], { assets, transcripts: {} }).tl, [], new Map(Object.entries(assets)));
    const { createCanvas } = canvasModule();
    const ctx = createCanvas(1080, 1920).getContext('2d');
    drawVectorFrame(ctx, out.vectors[0]!, 45, 1, []);
    const { data } = ctx.getImageData(0, 0, 1080, 1920);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 200 && data[i + 2]! > 200 && data[i]! < 60) n++;
    return { n };
  };
  const upright = draw(), italic = draw('serif-italic');
  assert.ok(upright.n > 100 && italic.n > 100, 'accent word is drawn in both cases');
  assert.notEqual(italic.n, upright.n, 'a different face changes the accent word pixels');
});

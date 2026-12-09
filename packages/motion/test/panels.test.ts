import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, emptyTimeline, newClip, FrameError, visualSceneSchema } from '../../core/src/index.ts';
import { compileScenes } from '../src/scene.ts';
import { SCENE_STYLE_CAP } from '../../core/src/scene.ts';
import { kitStyles, type KitLayer, type KitTheme } from '../src/kit.ts';
import { panelStyles, sceneStyles, panelBackdrop, chapterStrip, meter, compareBars, beforeAfter, flow, countUp, checklist, socialCta } from '../src/panels.ts';

const theme: KitTheme = {
  surface: '#10131A', ink: '#F2F4F8', muted: '#9AA3B5', line: '#2A3040', accent: '#3B82F6', danger: '#EF4444', ok: '#22C55E',
  fonts: { ui: 'regular', strong: 'semibold', mono: 'mono' }, radius: 34,
};
const styles = [...kitStyles(theme), ...panelStyles(theme)];
const box = { x: 0.5, y: 0.25, w: 0.9, h: 0.4 };
const assets = { v1: { kind: 'video', dur: 8 } };

/** Parse as a scene and compile it, which is where text clipping is checked. */
function compile(layers: KitLayer[]) {
  const spec = { v: 1, at: 0, duration: 6, ratio: '9:16', styles, layers };
  const parsed = visualSceneSchema.parse(spec);
  assert.ok(parsed.ok, JSON.stringify((parsed as { issues?: unknown }).issues));
  const tl = emptyTimeline();
  tl.clips = [newClip(tl, 'v1', 0, 8)];
  return compileScenes(applyOps(tl, [{ op: 'scene', spec }], { assets, transcripts: {} }).tl, [], new Map(Object.entries(assets)));
}

const cases: [string, () => KitLayer[]][] = [
  ['panelBackdrop', () => panelBackdrop('bg', { x: 0.5, y: 0.25, w: 1, h: 0.5 }, theme)],
  ['chapterStrip', () => chapterStrip('ch', { x: 0.5, y: 0.06, w: 0.9, h: 0.04 }, 1, 'The cost', theme)],
  ['meter', () => meter('m', box, { label: 'token usage', from: 11, to: 56, unit: '%', at: 0.2, dur: 1.5 }, theme)],
  ['compareBars', () => compareBars('cb', box, [{ label: 'Before', value: 100 }, { label: 'After', value: 64, tone: 'ok' }, { label: 'Third', value: 30, tone: 'danger' }], { at: 0.3, suffix: 'k' }, theme)],
  ['beforeAfter', () => beforeAfter('ba', box, 'Pay per seat', 'Pay per use', { at: 0.2, strikeAt: 1.2, afterAt: 1.8 }, theme)],
  ['flow', () => flow('fl', box, ['Prompt', 'Model', 'Tool call', 'Answer'], { at: 0.2, focus: 2 }, theme)],
  ['countUp', () => countUp('cu', box, { value: 1200, label: 'saved per month', at: 0.2, prefix: '$', chips: ['fast', 'cheap', 'safe'] }, theme)],
  ['checklist', () => checklist('ck', box, [{ label: 'Cached', ok: true, at: 0.3 }, { label: 'Retried', ok: false, at: 0.8 }, { label: 'Logged', ok: true, at: 1.3 }], theme)],
  ['socialCta', () => socialCta('cta', box, { brand: 'FRAME', tagline: 'Follow for more', comment: 'frame', saveAt: 2, at: 0.2 }, theme)],
];

for (const [name, build] of cases) {
  test(`panels: ${name} validates as an ordinary scene within 32 layers`, () => {
    const layers = build();
    assert.ok(layers.length >= 1 && layers.length <= 32, `${layers.length} layers`);
    compile(layers);
  });
}

type Win = { start?: number; end?: number; text?: string; id: string };
const texts = (layers: KitLayer[]) => (layers as Win[]).filter((l) => typeof l.text === 'string');
const visibleAt = (l: Win, t: number) => (l.start ?? 0) <= t && (l.end === undefined || l.end > t);

test('panels: meter counts from 11% to 56% in stepped text layers', () => {
  const layers = meter('m', box, { label: 'token usage', from: 11, to: 56, unit: '%', at: 0.2, dur: 1.5 }, theme);
  const steps = texts(layers).filter((l) => /^\d+%$/.test(l.text!));
  assert.ok(steps.length >= 2 && steps.length <= 12);
  assert.equal(steps[0]!.text, '11%');
  assert.equal(steps.at(-1)!.text, '56%');
  assert.ok(visibleAt(steps.at(-1)!, 1.7));
  assert.ok(!visibleAt(steps[0]!, 1.7));
  assert.ok(steps.every((l) => (l.start ?? 0) <= 1.7 + 1e-9) && steps.filter((l) => visibleAt(l, 1.7)).length === 1);
});

test('panels: compareBars widths follow values', () => {
  const layers = compareBars('cb', box, [{ label: 'a', value: 100 }, { label: 'b', value: 64 }], { at: 0 }, theme) as { id: string; w: number }[];
  const w = (id: string) => layers.find((l) => l.id === id)!.w;
  assert.ok(Math.abs(w('cb-bar1') / w('cb-bar0') - 0.64) <= 0.01);
});

test('panels: a label just too long for its box shrinks to fit; a 200-character label throws E_INPUT with the needed size', () => {
  const wide = { x: 0.5, y: 0.25, w: 0.9, h: 0.4 };
  // Font metrics differ by machine (the fallback face on Linux/macOS is narrower), so grow the label a word at a
  // time until it no longer fits at full size: the first one that overflows must shrink, by no more than 30%.
  const labelOf = (layers: unknown[]) => (layers as { id: string; style: string }[]).find((l) => l.id === 'cb-label0')!.style;
  const bars = (label: string) => compareBars('cb', wide, [{ label, value: 80 }, { label: 'short', value: 40 }], { at: 0 }, theme);
  let label = 'Monthly cost of running the same long agent loop';
  for (const w of 'every day of every week across the whole team and its budget'.split(' ')) {
    if (labelOf(bars(label)) !== 'kit-small') break;
    label += ` ${w}`;
  }
  const layers = bars(label);
  compile(layers);
  const style = labelOf(layers);
  const sizeOf = (id: string) => (styles as { id: string; size: number }[]).find((s) => s.id === id)!.size;
  const def = sizeOf('kit-small');
  assert.notEqual(style, 'kit-small');
  assert.match(style, /^kit-small-\d+$/);
  assert.ok(sizeOf(style) < def && sizeOf(style) >= 0.7 * def, `font size ${sizeOf(style)} of ${def}`);
  assert.throws(() => compareBars('cb', wide, [{ label: 'x'.repeat(200), value: 80 }], { at: 0 }, theme),
    (e: unknown) => e instanceof FrameError && e.code === 'E_INPUT' && /needs about w [\d.]+/.test(e.message));
});

test('panels: socialCta flips Save to Saved', () => {
  const layers = socialCta('cta', box, { brand: 'FRAME', tagline: 'Follow for more', comment: 'frame', saveAt: 2, at: 0.2 }, theme) as { text?: string; keys: { t: number; o?: number }[] }[];
  const saved = layers.find((l) => l.text === 'Saved')!;
  const at = (t: number) => { let o = 0; for (const k of saved.keys) if (k.t <= t && k.o !== undefined) o = k.o; return o; };
  assert.equal(at(1.9), 0);
  assert.equal(at(2.3), 1);
  const save = layers.find((l) => l.text === 'Save')!;
  assert.equal(save.keys.at(-1)!.o, 0);
});

test('panels: a flow focus node shrinks like any other node instead of throwing', () => {
  const label = 'Retrieve the matching documents';
  const narrow = { x: 0.5, y: 0.25, w: 0.5, h: 0.4 };
  const layers = flow('fl', narrow, ['Prompt', label, 'Answer'], { at: 0, focus: 1 }, theme) as { id: string; style?: string }[];
  const style = layers.find((l) => l.id === 'fl-text1')!.style!;
  assert.match(style, /^kit-accent-\d+$/);
  compile(layers as KitLayer[]);
});

test('panels: sceneStyles keeps only used styles and leaves room for a caller style', () => {
  const layers = [...meter('m', box, { label: 'tokens', from: 11, to: 56, unit: '%', at: 0.2, dur: 1.5 }, theme), ...chapterStrip('ch', { x: 0.5, y: 0.06, w: 0.9, h: 0.04 }, 1, 'The cost', theme)];
  const extra = { id: 'serif-title', font: 'regular', size: 60, color: '#FFFFFF', italic: true };
  const used = sceneStyles(theme, layers, [extra]);
  assert.ok(used.length < SCENE_STYLE_CAP && used.includes(extra));
  const spec = { v: 1, at: 0, duration: 6, ratio: '9:16', styles: used, layers };
  const tl = emptyTimeline();
  tl.clips = [newClip(tl, 'v1', 0, 8)];
  compileScenes(applyOps(tl, [{ op: 'scene', spec }], { assets, transcripts: {} }).tl, [], new Map(Object.entries(assets)));
});

test('panels: sceneStyles throws E_INPUT naming the count past the cap; the full style set fits the cap', () => {
  const layers = meter('m', box, { label: 'tokens', from: 11, to: 56, unit: '%', at: 0.2, dur: 1.5 }, theme);
  const extra = Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, font: 'regular', size: 30, color: '#FFFFFF' }));
  assert.throws(() => sceneStyles(theme, layers, extra), (e: unknown) => e instanceof FrameError && e.code === 'E_INPUT' && /3\d styles/.test(e.message));
  assert.ok(kitStyles(theme).length + panelStyles(theme).length <= SCENE_STYLE_CAP);
});

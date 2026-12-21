import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visualSceneSchema, type VisualScene } from '../../core/src/index.ts';
import { type CriticFinding, critiqueScene, critiqueSequence, contrastRatio, parseColor } from '../src/graphics-critic.ts';

const scene = (o: Record<string, unknown>): VisualScene => {
  const r = visualSceneSchema.parse({ v: 1, at: 0, duration: 4, ratio: '9:16', ...o });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.value;
};
const bg = (fill = '#101820', extra: Record<string, unknown> = {}) => ({ id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, fill, ...extra });
const txt = (id: string, text: string, x = 0.5, y = 0.4, extra: Record<string, unknown> = {}) => ({ id, kind: 'text', text, x, y, w: 0.6, h: 0.08, style: 'body', ...extra });
const styles = (size = 60, color = '#FFFFFF') => [{ id: 'body', size, color }];
const codes = (r: { findings: { code: string }[] }) => r.findings.map((f) => f.code);
const find = (r: { findings: CriticFinding[] }, code: string) => r.findings.find((f) => f.code === code);

test('colour parsing and contrast', () => {
  assert.deepEqual(parseColor('#FF000080')!.map((v) => Math.round(v * 100) / 100), [255, 0, 0, 0.5]);
  assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), [10, 20, 30, 0.5]);
  assert.ok(contrastRatio([0, 0, 0], [255, 255, 255]) > 20.9);
});

test('grey #888 text on #777 fails contrast and the fix names the layer and a colour', () => {
  const r = critiqueScene(scene({ styles: styles(60, '#888888'), layers: [bg('#777777'), txt('t1', 'Hello there')] }));
  const f = find(r, 'contrast')!;
  assert.equal(f.severity, 'fix');
  assert.deepEqual(f.layers, ['t1']);
  assert.match(f.fix, /#/);
  // white on dark passes
  assert.ok(!codes(critiqueScene(scene({ styles: styles(60), layers: [bg(), txt('t1', 'Hello there')] }))).includes('contrast'));
});

test('contrast blends a translucent card and uses the card, not the wall, under the text', () => {
  const card = { id: 'card', kind: 'rrect', x: 0.5, y: 0.4, w: 0.8, h: 0.2, fill: '#FFFFFF' };
  const r = critiqueScene(scene({ styles: styles(60, '#FFFFFF'), layers: [bg(), card, txt('t1', 'On a white card')] }));
  assert.equal(find(r, 'contrast')!.severity, 'fix');
});

test('30 px text fails size', () => {
  const r = critiqueScene(scene({ styles: styles(30), layers: [bg(), txt('t1', 'Tiny label')] }));
  const f = find(r, 'text-size')!;
  assert.equal(f.severity, 'fix');
  assert.deepEqual(f.layers, ['t1']);
  assert.ok(!codes(critiqueScene(scene({ styles: styles(64), layers: [bg(), txt('t1', 'Big label')] }))).includes('text-size'));
});

test('wordy text', () => {
  const eight = 'one two three four five six seven eight';
  assert.equal(find(critiqueScene(scene({ styles: styles(), layers: [bg(), txt('t', eight)] })), 'wordy')!.severity, 'advise');
  assert.equal(find(critiqueScene(scene({ styles: styles(), layers: [bg(), txt('t', `${eight} nine ten eleven twelve thirteen`)] })), 'wordy')!.severity, 'fix');
  assert.equal(find(critiqueScene(scene({ styles: styles(), layers: [bg(), txt('t', 'a\nb\nc\nd')] })), 'wordy')!.severity, 'fix');
});

test('a 3 s static stretch fails idle; a drifting background passes', () => {
  const still = critiqueScene(scene({ duration: 4, styles: styles(), layers: [bg(), txt('t1', 'Static')] }));
  assert.equal(find(still, 'idle')!.severity, 'fix');
  const drift = critiqueScene(scene({ duration: 4, styles: styles(), layers: [bg('#101820', { keys: [{ t: 0, s: 1 }, { t: 4, s: 1.1 }] }), txt('t1', 'Static')] }));
  assert.ok(!codes(drift).includes('idle'));
  const cam = critiqueScene(scene({ duration: 4, styles: styles(), camera: [{ t: 0, s: 1 }, { t: 4, s: 1.08 }], layers: [bg(), txt('t1', 'Static')] }));
  assert.ok(!codes(cam).includes('idle'));
});

test('nine items on screen fail density', () => {
  const layers = [bg(), ...Array.from({ length: 9 }, (_, i) => txt(`t${i}`, `Item ${i}`, 0.2 + (i % 3) * 0.3, 0.2 + Math.floor(i / 3) * 0.2, { w: 0.2, h: 0.05 }))];
  const r = critiqueScene(scene({ styles: styles(), layers }));
  assert.equal(find(r, 'density')!.severity, 'fix');
  const six = critiqueScene(scene({ styles: styles(), layers: layers.slice(0, 7) }));
  assert.equal(find(six, 'density')!.severity, 'advise');
});

test('content in the caption zone of a 9:16 frame is a fix, and fine on 16:9', () => {
  const low = txt('low', 'Bottom line', 0.5, 0.92);
  assert.equal(find(critiqueScene(scene({ styles: styles(), layers: [bg(), low] })), 'caption-zone')!.severity, 'fix');
  assert.ok(!codes(critiqueScene(scene({ ratio: '16:9', styles: styles(), layers: [bg(), low] }))).includes('caption-zone'));
  assert.ok(!codes(critiqueScene(scene({ styles: styles(), layers: [bg(), txt('hi', 'Up high', 0.5, 0.4)] }))).includes('caption-zone'));
});

test('three items entering together is all-at-once; staggered is not', () => {
  const mk = (delays: number[]) => scene({ styles: styles(), layers: [bg(), ...delays.map((d, i) => txt(`t${i}`, `Item ${i}`, 0.5, 0.2 + i * 0.12, { start: d }))] });
  assert.ok(codes(critiqueScene(mk([0, 0, 0]))).includes('all-at-once'));
  assert.ok(!codes(critiqueScene(mk([0, 0.3, 0.6]))).includes('all-at-once'));
});

test('same-motion fires when every entrance is identical', () => {
  const keys = [{ t: 0, o: 0, y: 0.03 }, { t: 0.4, o: 1, y: 0 }];
  const r = critiqueScene(scene({ styles: styles(), layers: [bg(), ...[0, 1, 2].map((i) => txt(`t${i}`, `Item ${i}`, 0.5, 0.2 + i * 0.12, { start: i * 0.3, keys }))] }));
  assert.ok(codes(r).includes('same-motion'));
});

test('flat design is advised and depth clears it', () => {
  assert.ok(codes(critiqueScene(scene({ styles: styles(), layers: [bg(), txt('t', 'Plain')] }))).includes('flat'));
  const deep = critiqueScene(scene({ styles: styles(), layers: [bg('#101820', { gradient: { stops: [{ offset: 0, color: '#101820' }, { offset: 1, color: '#203040' }] } }), txt('t', 'Plain')] }));
  assert.ok(!codes(deep).includes('flat'));
});

test('empty and lopsided frames', () => {
  const r = critiqueScene(scene({ duration: 5, styles: styles(), layers: [bg(), txt('t', 'Tiny', 0.15, 0.4, { w: 0.2, h: 0.04 })] }));
  assert.ok(codes(r).includes('empty'));
  assert.ok(codes(r).includes('balance'));
});

test('repeat-layout, theme-drift and pace across a sequence', () => {
  const a = scene({ styles: styles(), layers: [bg(), txt('t', 'One')] });
  const b = scene({ styles: styles(), layers: [bg(), txt('t', 'Two')] });
  const c = scene({ duration: 10, styles: [{ id: 'body', size: 60, font: 'serif' }], layers: [bg('#AA2222'), txt('t', 'Three', 0.5, 0.3, { w: 0.3 })] });
  const d = scene({ duration: 1, styles: styles(), layers: [bg(), txt('t', 'Four')] });
  const r = critiqueSequence([a, b, c, d]);
  const seq = r.findings.filter((f) => ['repeat-layout', 'theme-drift', 'pace'].includes(f.code));
  assert.ok(seq.some((f) => f.code === 'repeat-layout' && f.scene === 1));
  assert.ok(seq.some((f) => f.code === 'theme-drift'));
  assert.ok(seq.filter((f) => f.code === 'pace').length === 2);
  assert.equal(r.perScene.length, 4);
  assert.ok(r.score <= Math.max(...r.perScene.map((p) => p.score)));
});

test('score arithmetic: 100 - 12 per fix - 4 per advise, floored at 0', () => {
  const r = critiqueScene(scene({ styles: styles(30, '#888888'), layers: [bg('#777777'), txt('t1', 'Hello there')] }));
  const fixes = r.findings.filter((f) => f.severity === 'fix').length, adv = r.findings.filter((f) => f.severity === 'advise').length;
  assert.ok(fixes >= 2);
  assert.equal(r.score, Math.max(0, 100 - 12 * fixes - 4 * adv));
  const many = Array.from({ length: 10 }, (_, i) => txt(`t${i}`, 'one two three four five six seven eight nine ten eleven twelve thirteen', 0.5, 0.9));
  assert.equal(critiqueScene(scene({ styles: styles(20, '#777777'), layers: [bg('#777777'), ...many] })).score, 0);
});

test('density counts a card with its badge, icon and label as one item', async () => {
  const { compileDiagram } = await import('../src/diagrams.ts');
  const r = compileDiagram({ kind: 'flow', title: 'How it works', items: [{ label: 'Cut the silences' }, { label: 'Add captions' }, { label: 'Pick music' }] }, { duration: 6 });
  const s = scene({ ...r.content, duration: 6 });
  assert.equal(critiqueScene(s).findings.filter((f) => f.code === 'density').length, 0);
});

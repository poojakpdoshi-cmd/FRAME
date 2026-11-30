import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseWhisperCppJson } from '../../speech/src/transcript.ts';
import { compilePreset, contrastOnLuma } from '../src/presets.ts';
import { backdropLuma, gridPresenter, subjectBoxes } from '../src/treatments.ts';
import { chaptersOf, narrativeOrder, unitsOf, type SourceInfo } from '../src/longform.ts';

// Phase 16 quality recovery: defects found by inspecting real-footage outputs (A/B/C comparison).

const tok = (text: string, from: number, to: number) => ({ text, offsets: { from, to }, p: 0.9 });
const seg = (tokens: ReturnType<typeof tok>[]) => ({ timestamps: { from: '', to: '' }, offsets: { from: tokens[0]!.offsets.from, to: tokens.at(-1)!.offsets.to }, text: tokens.map((t) => t.text).join(''), tokens });

test('a few zero-length tokens keep measured word timing; a mostly zero-length segment is approximate', () => {
  const few = parseWhisperCppJson({ result: { language: 'en' }, transcription: [seg([tok(' If', 140, 140), tok(' your', 210, 430), tok(' websites', 600, 1370), tok(' still', 1370, 1960), tok(' look', 1960, 2150), tok(' fine.', 2530, 2530)])] } as never);
  assert.equal(few.approx, false, 'two quantized tokens in six words are not segment-level timing');
  assert.deepEqual(few.words.slice(0, 2).map((w) => [w.w, w.s, w.e]), [['If', 0.14, 0.21], ['your', 0.21, 0.43]], 'a zero-length word ends at the next word');
  const most = parseWhisperCppJson({ result: { language: 'en' }, transcription: [seg([tok(' a', 100, 100), tok(' b', 200, 200), tok(' c', 300, 300), tok(' d', 400, 900)])] } as never);
  assert.equal(most.approx, true);
});

const analysis = (grid: number[], luma = 182) => ({ asset: { w: 478, h: 850 }, inferred: {}, observed: { gridActivity: grid, shots: [{ id: 's1', t0: 0, t1: 10, luma }], quality: [{ shot: 's1', luma }] } }) as never;

test('without a face model, a talking head is located from the activity grid; other footage assumes nothing', () => {
  const head = analysis([0.16, 0.17, 0.18, 0.26, 1, 0.09, 0.65, 0.82, 0.64]);
  const box = gridPresenter(head)!;
  assert.ok(box && box.y - box.h / 2 < 0.4 && box.y + box.h / 2 > 0.6, 'covers the centre cell (head and shoulders)');
  assert.deepEqual(subjectBoxes(head, '9:16'), [box]);
  assert.equal(gridPresenter(analysis([0.8, 0.9, 0.85, 0.9, 1, 0.9, 0.8, 0.9, 0.85])), undefined, 'uniformly busy frame: no presenter assumed');
  assert.equal(gridPresenter(analysis([0.9, 0.95, 0.9, 0.2, 0.3, 0.2, 0.1, 0.1, 0.1])), undefined, 'busy top row (screen, landscape): no presenter assumed');
  assert.equal(backdropLuma(head, 2), 182);
});

test('titles get a plate when the measured footage cannot give 4.5:1 contrast, and none on dark footage', () => {
  assert.ok(contrastOnLuma('#E2E8F0', 182) < 2 && contrastOnLuma('#E2E8F0', 25) > 7);
  const bright = compilePreset({ kind: 'kinetic_title', title: 'Still looks AI-generated?', profile: 'tech', platform: 'reels', backdrop: 182, duration: 3 }, { ratio: '9:16' });
  const plate = bright.spec.layers.find((l) => l.id === 'plate') as { w: number; h: number; y: number } | undefined;
  const head = bright.spec.layers.find((l) => l.id === 'head') as { w: number; y: number };
  assert.ok(plate && plate.w > head.w && Math.abs(plate.y - head.y) < plate.h / 2, 'the plate sits behind the heading');
  assert.ok(bright.corrections.some((c) => c.code === 'contrast'));
  const dark = compilePreset({ kind: 'kinetic_title', title: 'Still looks AI-generated?', profile: 'tech', platform: 'reels', backdrop: 25, duration: 3 }, { ratio: '9:16' });
  assert.ok(!dark.spec.layers.some((l) => l.id === 'plate'));
});

test('media_focus shows a near-square screenshot across most of a portrait frame, above the captions', () => {
  const r = compilePreset({ kind: 'media_focus', asset: 'i1', aspect: 0.96, title: 'Google Stitch Skills', profile: 'tech', platform: 'reels', duration: 4 }, { ratio: '9:16' });
  const m = r.spec.layers.find((l) => l.id === 'media') as { w: number; y: number; h: number };
  assert.ok(m.w >= 0.75, `media width ${m.w}`);
  assert.ok(m.y + m.h / 2 < 0.68, 'clear of the lower caption band');
  const card = compilePreset({ kind: 'media_card', asset: 'i1', aspect: 0.96, profile: 'tech', platform: 'reels', duration: 4 }, { ratio: '9:16' });
  assert.ok((card.spec.layers.find((l) => l.id === 'media') as { w: number }).w < 0.7, 'the card it replaces is smaller');
});

test('kinetic_list: rows enter at their own times, struck rows draw a line after landing, swatches show the colours', () => {
  const r = compilePreset({ kind: 'kinetic_list', profile: 'tech', platform: 'reels', duration: 4, strike: true, mark: 'x',
    items: [{ text: 'Cyberpunk colours', t: 0.2, swatch: ['#22D3EE', '#F0ABFC'] }, { text: 'Purple gradients', t: 1.4, swatch: ['#7C3AED', '#DB2777'] }],
    avoid: [{ x: 0.5, y: 0.5, w: 0.46, h: 0.36 }] }, { ratio: '9:16' });
  const L = r.spec.layers as { id: string; y: number; h: number; reveal?: { at: number }; keys?: { t: number; o?: number }[] }[];
  const firstVisible = (id: string) => L.find((l) => l.id === id)!.keys!.find((k) => (k.o ?? 0) > 0)!.t;
  assert.ok(firstVisible('r1p') > firstVisible('r0p') + 1, 'second row arrives with its own word');
  assert.ok(L.find((l) => l.id === 'r1x')!.reveal!.at > 1.4, 'strike drawn after the row lands');
  assert.ok(L.some((l) => l.id === 'r0s') && L.some((l) => l.id === 'r1s'), 'swatch markers');
  const bottom = Math.max(...L.filter((l) => l.id.endsWith('p')).map((l) => l.y + l.h / 2));
  assert.ok(bottom <= 0.32 + 1e-6, `rows stay above the presenter box (bottom ${bottom.toFixed(3)})`);
});

test('a short-form call to action closes the video even when its clip was recorded or named earlier', () => {
  const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.3, e: s0 + i * 0.3 + 0.25 }));
  const src = (id: string, text: string): SourceInfo => ({ id, kind: 'video', dur: 8, audio: true, words: w(text, 0) });
  const srcs = [src('v1', 'Google has an open source project for designers.'), src('v2', 'Just follow me and comment GUIDE, I will share the setup.'), src('v3', 'The best part is that it is completely free.')];
  const map = new Map(srcs.map((s) => [s.id, s]));
  const { chapters } = narrativeOrder(chaptersOf(unitsOf(srcs), map), map, ['v1', 'v2', 'v3']);
  assert.deepEqual(chapters.map((c) => c.sources[0]), ['v1', 'v3', 'v2']);
});

test('a short-form opener that names the viewer\'s situation and promises a payoff is a strong hook; "AI-generated" is not a product', async () => {
  const { understand } = await import('../src/creative.ts');
  const { productNames } = await import('../src/understanding.ts');
  const ws = 'If your AI-generated websites still look like AI-generated, you must see this. Google has a project called Google Stitch Skills.'.split(' ').map((w, i) => ({ w, s: i * 0.35, e: i * 0.35 + 0.3 }));
  const u = understand(ws as never);
  assert.ok(u.beats[0]!.hook >= 0.6, `hook ${u.beats[0]!.hook}: ${u.beats[0]!.evidence.join(', ')}`);
  assert.deepEqual(productNames(ws as never), ['Google Stitch Skills']);
});

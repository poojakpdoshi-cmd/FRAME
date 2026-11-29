import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chapterRanges, chaptersOf, chooseTakes, narrativeOrder, unitsOf, type SourceInfo } from '../src/longform.ts';

const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.28 }));
const src = (id: string, words: ReturnType<typeof w>, o: Partial<SourceInfo> = {}): SourceInfo => ({ id, kind: 'video', dur: 60, audio: true, words, ...o });

test('units split at sentence ends, long pauses and restarts; speech-free video becomes shot units', () => {
  const s = src('v1', [...w('Um the editor um finds the best version and', 0), ...w('The editor finds the best version of each line.', 4.2)]);
  const amb = src('v2', [], { analysis: { observed: { shots: [{ id: 's1', t0: 0, t1: 4 }, { id: 's2', t0: 4, t1: 9 }] } } as never });
  const us = unitsOf([s, amb]);
  assert.equal(us.filter((u) => u.src === 'v1').length, 2, 'the restart after a pause is its own unit');
  assert.deepEqual(us.filter((u) => u.src === 'v2').map((u) => [u.t0, u.t1, u.speech]), [[0, 4, false], [4, 9, false]]);
});

test('takes: the clean retake wins with reasons; different figures are never the same line', () => {
  const s = src('v1', [...w('Um the editor um finds the best version of each line and', 0), ...w('The editor finds the best version of each line.', 5), ...w('Point 1 covers another detail of the workflow.', 10), ...w('Point 2 covers another detail of the workflow.', 14)]);
  const us = unitsOf([s]);
  const { keep, takes } = chooseTakes(us, new Map([['v1', s]]));
  assert.equal(takes.length, 1);
  assert.match(takes[0]!.rejected[0]!.why, /filler|trails off/);
  assert.ok(keep.has(takes[0]!.kept) && us.find((u) => u.id === takes[0]!.kept)!.text.startsWith('The editor'));
  assert.equal(us.filter((u) => /Point/.test(u.text) && keep.has(u.id)).length, 2, 'point 1 and point 2 are both kept');
});

test('chapters and order: intro first and outro last regardless of the given order; recordings are not shuffled internally; strategies adapt', () => {
  const intro = src('vI', [...w('Hi and welcome to this walkthrough.', 0), ...w('Today we look at three things.', 3)]);
  const main = src('vM', [...w('First the recording is cleaned up quickly and carefully.', 0), ...w('Then the best takes are chosen.', 4)]);
  const outro = src('vO', [...w('That is all.', 0), ...w('Thanks for watching.', 2)]);
  const amb = src('vA', [], { analysis: { observed: { shots: [{ id: 's1', t0: 0, t1: 8 }], motion: new Array(20).fill(3) } } as never });
  const all = [outro, amb, main, intro], m = new Map(all.map((x) => [x.id, x]));
  const { chapters, uncertainty } = narrativeOrder(chaptersOf(unitsOf(all), m), m, all.map((x) => x.id));
  assert.deepEqual(chapters.map((c) => c.sources[0]), ['vI', 'vM', 'vA', 'vO']);
  assert.ok(chapters[1]!.order.reason.includes('ordinal'), chapters[1]!.order.reason);
  assert.ok(uncertainty.some((u) => u.startsWith('vA')), 'no cue for the ambient clip: stated as uncertain');
  const a = chapters.find((c) => c.sources[0] === 'vA')!;
  assert.ok(a.strategy.preserve && !a.strategy.captions);
  assert.deepEqual(chapterRanges(a, amb, new Map(unitsOf(all).map((u) => [u.id, u]))), [[0, 8]], 'speech-free footage kept uninterrupted');
});

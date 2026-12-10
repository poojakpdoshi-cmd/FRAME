import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyTimeline } from '../../core/src/timeline.ts';
import { applyOps } from '../../core/src/ops.ts';
import { listStylePacks, loadStylePack, stylePackOps } from '../src/style-pack.ts';

test('loads story-explainer', () => {
  const p = loadStylePack('story-explainer');
  assert.equal(p.look.captions.emphasisFont, 'serif-italic');
  assert.equal(p.id, 'story-explainer');
  assert.deepEqual(p.layout.hookFull, [2, 5]);
  assert.deepEqual(p.checks.captionBand, [0.45, 0.56]);
});

test('list includes story-explainer', () => {
  assert.ok(listStylePacks().some((s) => s.id === 'story-explainer'));
});

test('unknown id throws E_INPUT naming available ids', () => {
  assert.throws(() => loadStylePack('nope'), (e: any) => e.code === 'E_INPUT' && /story-explainer/.test(e.message));
});

test('malformed pack throws E_INPUT', () => {
  const root = mkdtempSync(join(tmpdir(), 'packs-'));
  mkdirSync(join(root, 'bad'));
  writeFileSync(join(root, 'bad', 'style.json'), '{"schema":"frame.style-pack/1"}');
  try { assert.throws(() => loadStylePack('bad', root), (e: any) => e.code === 'E_INPUT'); }
  finally { rmSync(root, { recursive: true, force: true }); }
});

test('ops apply to a fresh timeline', () => {
  const ops = stylePackOps(loadStylePack('story-explainer'));
  // Pace first: cutting shifts every later time, so the cut is settled before anything is placed on it.
  // Then the effects on the moments of the speech, which need the engine (they read the voice level).
  // Last, the panels and layout, read from the finished cut (engine-expanded too).
  // Every take at one speech level comes right after the cut, before anything is mixed on top.
  assert.deepEqual(ops.map((o) => o.op), ['clean', 'level', 'direct', 'captions', 'color', 'loudness', 'visuals']);
  assert.deepEqual(ops[0], { op: 'clean', maxPause: 0.25, breath: 0.06, land: 0.35, greetings: true });
  assert.deepEqual(ops[2], { op: 'direct', style: 'story-explainer' });
  assert.deepEqual(ops[6], { op: 'visuals', style: 'story-explainer' });
  const { tl } = applyOps(emptyTimeline('9:16', 10), ops.filter((o) => o.op !== 'direct' && o.op !== 'visuals' && o.op !== 'level'), { transcripts: {}, assets: {} });
  assert.equal(tl.captions.engine, 'canvas');
  assert.equal(tl.captions.emphasisFont, 'serif-italic');
  assert.equal(tl.loudness, -14);
});

test('the effect grammar only names effects FRAME can place and sounds the pack allows', () => {
  const pack = JSON.parse(readFileSync(join(process.cwd(), 'styles', 'story-explainer', 'style.json'), 'utf8'));
  assert.ok(loadStylePack('story-explainer').effects!.rules.length >= 5);
  const root = mkdtempSync(join(tmpdir(), 'packs-'));
  try {
    const write = (id: string, effects: unknown) => { mkdirSync(join(root, id)); writeFileSync(join(root, id, 'style.json'), JSON.stringify({ ...pack, id, effects })); };
    write('fine', { perMin: 10, minGap: 2, rules: [{ on: 'number', do: ['punch', 'transition:flash-cut'], sfx: 'ding' }] });
    write('bad-fx', { perMin: 10, minGap: 2, rules: [{ on: 'number', do: ['explode'] }] });
    write('bad-sfx', { perMin: 10, minGap: 2, rules: [{ on: 'number', do: ['punch'], sfx: 'impact' }] });
    write('bad-kind', { perMin: 10, minGap: 2, rules: [{ on: 'joke', do: ['punch'] }] });
    assert.equal(loadStylePack('fine', root).effects!.rules[0]!.do[1], 'transition:flash-cut');
    assert.throws(() => loadStylePack('bad-fx', root), /unknown effect 'explode'/);
    assert.throws(() => loadStylePack('bad-sfx', root), /uses sfx 'impact', not in sound\.sfx/);
    assert.throws(() => loadStylePack('bad-kind', root), (e: any) => e.code === 'E_INPUT');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

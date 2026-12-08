import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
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
  assert.throws(() => loadStylePack('bad', root), (e: any) => e.code === 'E_INPUT');
});

test('ops apply to a fresh timeline', () => {
  const ops = stylePackOps(loadStylePack('story-explainer'));
  assert.deepEqual(ops.map((o) => o.op), ['captions', 'color', 'loudness']);
  const { tl } = applyOps(emptyTimeline('9:16', 10), ops, { transcripts: {}, assets: {} });
  assert.equal(tl.captions.engine, 'canvas');
  assert.equal(tl.captions.emphasisFont, 'serif-italic');
  assert.equal(tl.loudness, -14);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { recordUsage, summarizeUsage } from '../src/usage.ts';
import { route, routeSummary } from '../../engine/src/router.ts';
import { unitParallelism } from '../../render/src/render.ts';

test('router: cheapest reliable tier first; subjective and review items go out as questions', () => {
  assert.equal(route({ task: 'a', cached: true, deterministic: true }).tier, 'cache');
  assert.equal(route({ task: 'b', deterministic: true, heuristic: true }).reason, 'rule-based heuristic (not semantic understanding)');
  assert.equal(route({ task: 'c', confidence: 0.6, threshold: 0.4 }).tier, 'local-light');
  assert.equal(route({ task: 'd', confidence: 0.2, threshold: 0.4, heavyAvailable: true, heavyJustified: true }).tier, 'local-heavy');
  assert.equal(route({ task: 'e', confidence: 0.2, threshold: 0.4, heavyAvailable: true, heavyJustified: true, overBudget: true }).tier, 'external');
  assert.equal(route({ task: 'f', cached: true, subjective: true }).tier, 'external', 'taste is never settled from cache by FRAME');
  assert.equal(route({ task: 'g', deterministic: true, needsReview: true }).tier, 'external');
  assert.deepEqual(routeSummary([route({ task: 'x', deterministic: true }), route({ task: 'y', subjective: true })]), { cache: 0, deterministic: 1, 'local-light': 0, 'local-heavy': 0, external: 1 });
});

test('usage recorder: opt-in, sizes only, provider numbers never invented', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'frame-usage-')), f = path.join(dir, 'u.jsonl');
  try {
    recordUsage({ kind: 'tool', tool: 'video_plan', reqChars: 120, resChars: 400, ms: 5 }, undefined); // no log configured: nothing written
    recordUsage({ kind: 'tool', tool: 'video_plan', mode: 'produce', reqChars: 120, resChars: 400, ms: 5 }, f);
    recordUsage({ kind: 'tool', tool: 'video_inspect', reqChars: 30, resChars: 900, ms: 2 }, f);
    let s = summarizeUsage(f);
    assert.deepEqual([s.tool.calls, s.tool.reqChars, s.tool.resChars], [2, 150, 1300]);
    assert.equal(s.provider, 'unavailable');
    recordUsage({ kind: 'provider', provider: 'test', model: 'm', input: 10, output: 5, cacheRead: 100 }, f);
    s = summarizeUsage(f);
    assert.deepEqual(s.provider, { records: 1, input: 10, output: 5, cacheRead: 100, cacheWrite: 0, reasoning: 0 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('render units run concurrently only within the memory budget', () => {
  assert.equal(unitParallelism({ w: 1080, h: 1920, preset: 'slow', vcodec: 'libx264', cpus: 8 }).parallel, 1, '≈ 760 MB per unit: one at a time under 1 GB');
  assert.equal(unitParallelism({ w: 1080, h: 1920, preset: 'slow', vcodec: 'libx264', cpus: 8, budgetMB: 4096 }).parallel, 3);
  assert.equal(unitParallelism({ w: 540, h: 960, preset: 'ultrafast', vcodec: 'libx264', cpus: 4 }).parallel, 2, 'previews stay parallel');
  assert.equal(unitParallelism({ w: 1080, h: 1920, preset: 'slow', vcodec: 'libx264', cpus: 2, budgetMB: 100 }).parallel, 1, 'never below one');
});

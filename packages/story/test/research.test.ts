import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtinGuide, citeGuide, GUIDE_GENRES, guideMarkdown, guideSettings, researchQueries, validateGuide, type ResearchGuide } from '../src/research.ts';

const good = (): ResearchGuide => ({
  kind: 'frame.research/1', genre: 'informative', topic: 'ai tools', platform: 'instagram', createdAt: '2026-01-01T00:00:00Z', mode: 'live', queries: ['q'],
  sources: [1, 2, 3].map((n) => ({ id: `s${n}`, url: `https://example.com/${n}`, title: `T${n}`, kind: 'article' as const })),
  rules: [
    { area: 'hook', rule: 'Open on the claim.', sources: ['s1'] },
    { area: 'pacing', rule: 'Cut pauses.', sources: ['s2'], set: { pacing: { maxPause: 0.3 } } },
    { area: 'captions', rule: 'Short captions.', sources: ['s1', 's3'] },
  ],
  settings: { pacing: { maxPause: 0.25 } },
});

test('queries mention topic and are unique', () => {
  const q = researchQueries({ genre: 'product', topic: 'standing desk' });
  assert.ok(q.length >= 6 && q.length <= 8);
  assert.equal(new Set(q).size, q.length);
  assert.ok(q.some((x) => x.includes('standing desk')));
});

test('validateGuide accepts good and rejects bad', () => {
  assert.equal(validateGuide(good()).ok, true);
  const two = good(); two.sources.pop(); two.rules[2]!.sources = ['s1'];
  assert.equal(validateGuide(two).ok, false);
  const missing = good(); missing.rules[0]!.sources = ['s9'];
  assert.ok(validateGuide(missing).errors.some((e) => e.includes('s9')));
  const nocap = good(); nocap.rules.pop();
  assert.ok(validateGuide(nocap).errors.some((e) => e.includes('captions')));
  const pause = good(); pause.settings = { pacing: { maxPause: 5 } };
  assert.equal(validateGuide(pause).ok, false);
});

test('builtin guides validate for every genre', () => {
  for (const g of GUIDE_GENRES) {
    const v = validateGuide(builtinGuide(g, 'topic'));
    assert.deepEqual(v.errors, [], g);
    assert.equal(v.ok, true);
  }
});

test('guideSettings later wins', () => {
  assert.equal(guideSettings(good()).pacing?.maxPause, 0.25);
  const g = good(); g.settings = {};
  assert.equal(guideSettings(g).pacing?.maxPause, 0.3);
});

test('markdown and cite', () => {
  const md = guideMarkdown(good());
  assert.ok(md.includes('https://example.com/1'));
  assert.ok(md.includes('[s1'));
  assert.ok(citeGuide(good(), 'hook').startsWith('guide (live): Open on the claim.'));
  assert.equal(citeGuide(good(), 'sfx'), '');
});

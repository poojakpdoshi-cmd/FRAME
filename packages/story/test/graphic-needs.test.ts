import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphicNeeds } from '../src/graphic-needs.ts';
import type { Sent } from '../src/rules.ts';

/** One word per 0.3 s starting at `t`. */
const sent = (text: string, t: number): Sent => {
  const words = text.split(' ').map((w, k) => ({ w, s: t + k * 0.3, e: t + k * 0.3 + 0.25, src: 'a', i: k, k }));
  return { words, s: words[0]!.s, e: words.at(-1)!.e };
};

test('a spoken figure is chosen and explained', () => {
  const r = graphicNeeds([sent('Sales grew 40% last year.', 10)], { dur: 60, perMinute: 4 });
  assert.equal(r.chosen.length, 1);
  assert.equal(r.chosen[0]!.kind, 'stat');
  assert.match(r.chosen[0]!.why.join('; '), /spoken figure "40%/);
  assert.match(r.chosen[0]!.why.join('; '), /picture static/);
});

test('the budget caps the count', () => {
  const ss = [10, 20, 30, 40, 50].map((t) => sent(`Revenue hit ${t * 2}% growth.`, t));
  const r = graphicNeeds(ss, { dur: 60, perMinute: 2 });
  assert.equal(r.chosen.length, 2);
  assert.equal(r.skipped.filter((x) => /budget/.test(x.why)).length, 3);
  assert.equal(graphicNeeds(ss, { dur: 60, perMinute: 0 }).chosen.length, 0);
});

test('minGap rejects a need too close to a chosen one', () => {
  const r = graphicNeeds([sent('It grew 40% fast.', 10), sent('Then 50% more.', 11.6)], { dur: 60, perMinute: 6, minGap: 3 });
  assert.equal(r.chosen.length, 1);
  assert.match(r.skipped[0]!.why, /too close/);
});

test('a static stretch lifts a keyword over the threshold; right after a change it stays below', () => {
  const s = sent('I switched to Notion recently.', 20);
  const stale = graphicNeeds([s], { dur: 60, perMinute: 4, visualChanges: [5] });
  assert.equal(stale.chosen.length, 1);
  assert.equal(stale.chosen[0]!.keyword, 'Notion');
  const fresh = graphicNeeds([s], { dur: 60, perMinute: 4, visualChanges: [19] });
  assert.equal(fresh.chosen.length, 0);
  assert.match(fresh.skipped[0]!.why, /below 2/);
});

test('the hook penalty applies to non-stats only', () => {
  const kw = sent('Everyone uses iPhone daily.', 0.5);
  // same 5 s of staleness: inside the hook the keyword (1 + 1 - 1) is not enough, after it (1 + 1) is
  assert.equal(graphicNeeds([kw], { dur: 60, perMinute: 4, visualChanges: [-4.5] }).chosen.length, 0);
  const later = sent('Everyone uses iPhone daily.', 8);
  assert.equal(graphicNeeds([later], { dur: 60, perMinute: 4, visualChanges: [3.5] }).chosen.length, 1);
  assert.equal(graphicNeeds([sent('Sales grew 40% overall.', 0.5)], { dur: 60, perMinute: 4 }).chosen.length, 1);
});

test('an emotional sentence is penalised', () => {
  const r = graphicNeeds([sent('Honestly I felt the 40% drop hard.', 20)], { dur: 60, perMinute: 4, visualChanges: [19] });
  assert.equal(r.chosen.length, 0);
  assert.match(r.skipped[0]!.need.why.join('; '), /personal/);
});

test('a comparison is split into its two sides', () => {
  const r = graphicNeeds([sent('Today ChatGPT vs Claude for coding.', 20)], { dur: 60, perMinute: 4 });
  assert.equal(r.chosen[0]!.kind, 'compare');
  assert.deepEqual(r.chosen[0]!.compare, { a: 'Today ChatGPT', b: 'Claude for coding' });
  const r2 = graphicNeeds([sent('ChatGPT vs Claude.', 20)], { dur: 60, perMinute: 4 });
  assert.deepEqual(r2.chosen[0]!.compare, { a: 'ChatGPT', b: 'Claude' });
  assert.match(r2.chosen[0]!.why.join('; '), /comparison: ChatGPT vs Claude/);
});

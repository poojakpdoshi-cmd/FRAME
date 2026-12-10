import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyTimeline, newClip, applyOps, type Timeline } from '../../core/src/index.ts';
import { styleCheck } from '../src/style-qa.ts';
import { loadStylePack } from '../../story/src/style-pack.ts';

const pack = loadStylePack('story-explainer');
const ctx = { transcripts: {}, assets: { v1: { dur: 60, kind: 'video' } } };
const backdrop = (id: string, at: number, duration: number, y = 0.25, h = 0.5) =>
  ({ id, spec: { at, duration, layers: [{ id: `${id}-bg`, kind: 'rect', x: 0.5, y, w: 1, h, start: 0 }] } }) as never;

/** A 30 s explainer: 3 s full hook, split 3–14 and 15–25 (70%), a change every <= 3 s. */
function explainer(): Timeline {
  let tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 30));
  const ops: unknown[] = [
    { op: 'layout', kind: 'split', at: 3, until: 14 },
    { op: 'layout', kind: 'split', at: 15, until: 25 },
  ];
  for (const t of [1, 6, 9, 12, 18, 21, 24, 27]) ops.push({ op: 'punch', at: t, d: 0.6, to: 1.1 });
  tl = applyOps(tl, ops, ctx).tl;
  tl.scenes = [backdrop('s1', 3, 11), backdrop('s2', 15, 10)];
  tl.captions.y = 0.5;
  return tl;
}

test('clean explainer passes', () => {
  const r = styleCheck(explainer(), pack);
  assert.deepEqual(r.findings, []);
  assert.equal(r.ok, true);
});

test('static stretch flagged', () => {
  let tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 9));
  tl = applyOps(tl, [{ op: 'layout', kind: 'split', at: 0, until: 9 }], ctx).tl;
  const f = styleCheck(tl, pack).findings.find((x) => x.rule === 'static');
  assert.ok(f);
  assert.equal(f.value, 9);
  assert.equal(f.at, 0);
});

test('split without panel flagged', () => {
  const tl = explainer();
  tl.scenes = [backdrop('s1', 3, 11)];
  const f = styleCheck(tl, pack).findings.find((x) => x.rule === 'split-without-panel');
  assert.ok(f);
  assert.equal(f.at, 15);
  assert.match(f.fix, /scene/);
});

test('a panel that does not reach the top is not a backdrop', () => {
  const tl = explainer();
  tl.scenes = [backdrop('s1', 3, 11), backdrop('s2', 15, 10, 0.4, 0.3)];
  assert.ok(styleCheck(tl, pack).findings.some((x) => x.rule === 'split-without-panel'));
});

test('caption on the sweater flagged', () => {
  const tl = explainer();
  tl.captions.y = 0.8;
  const f = styleCheck(tl, pack).findings.find((x) => x.rule === 'caption-band');
  assert.ok(f);
  assert.equal(f.value, 0.8);
  assert.deepEqual(f.limit, pack.checks.captionBand);
  tl.captions.y = 0.5;
  tl.captions.ranges = [{ from: 16, to: 18, y: 0.9 }];
  assert.equal(styleCheck(tl, pack).findings.find((x) => x.rule === 'caption-band')?.at, 16);
});

test('long split run, short hook and share are measured', () => {
  const tl = explainer();
  tl.layout = [{ at: 1, until: 29, kind: 'split', shift: 0.25, ease: 0.3 }];
  const rules = styleCheck(tl, pack).findings.map((x) => x.rule);
  assert.ok(rules.includes('hook-full') && rules.includes('split-run') && rules.includes('split-share'), rules.join());
});

test('sfx density and loudness', () => {
  const tl = explainer();
  for (let i = 0; i < 10; i++) tl.sfx.push({ id: `x${i}`, kind: 'pop', ref: { at: i }, vol: 1 });
  const dense = styleCheck(tl, pack).findings.find((x) => x.rule === 'sfx-density');
  assert.ok(dense);
  assert.match(dense.fix, /^remove x\d+$/);
  // The fix is a runnable op: applying it removes exactly one sfx.
  const fixed = applyOps(tl, [dense.fix], ctx).tl;
  assert.equal(fixed.sfx.length, tl.sfx.length - 1);
  assert.ok(!styleCheck(explainer(), pack).findings.some((x) => x.rule === 'loudness'));
  assert.ok(!styleCheck(explainer(), pack, { lufs: -14.5 }).findings.some((x) => x.rule === 'loudness'));
  assert.ok(styleCheck(explainer(), pack, { lufs: -20 }).findings.some((x) => x.rule === 'loudness'));
});

test('bare timeline', () => {
  const tl = emptyTimeline('9:16', 30);
  const r = styleCheck(tl, pack);
  const share = r.findings.find((x) => x.rule === 'split-share');
  assert.ok(share);
  assert.equal(share.value, 0);
  assert.equal(r.ok, false);
});

test('a b-roll cutaway is a visual change', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 12));
  const before = styleCheck(tl, pack).findings.find((x) => x.rule === 'static');
  assert.equal(before?.value, 12);
  tl.broll.push({ id: 'b1', src: 'v1', in: 0, ref: { at: 5 }, d: 2, fit: 'cover' } as never);
  const after = styleCheck(tl, pack).findings.find((x) => x.rule === 'static');
  assert.equal(after?.value, 5);
  assert.equal(after?.at, 0);
});

// pace: untightened speech is a style miss, with the op that fixes it.
const paceEnv = (dur: number, speech: [number, number][]) => {
  const db = Array.from({ length: Math.round(dur / 0.01) }, () => -65);
  for (const [a, b] of speech) for (let k = Math.round(a / 0.01); k < Math.round(b / 0.01); k++) db[k] = -10;
  return { hop: 0.01, db };
};
const paceWords = [{ w: 'hello', s: 0.1, e: 1.4 }, { w: 'world', s: 1.5, e: 2.0 }];
const paceIn = { transcripts: { v1: paceWords }, envelopes: { v1: paceEnv(2, [[0.1, 0.5], [1.5, 2.0]]) } };

test('pace: a long pause left in the cut is flagged with clean as the fix', () => {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0.1, 2.0));
  const f = styleCheck(tl, pack, paceIn).findings.find((x) => x.rule === 'pace');
  assert.ok(f, 'pace finding');
  assert.equal(f.limit, 0.25);
  assert.ok(f.value >= 0.8, `removable seconds ${f.value}`);
  assert.equal(f.at, 0.46);
  assert.equal(f.fix, 'clean maxPause=0.25 breath=0.06 land=0.35 greetings=true');
});

test('pace: quiet once clean has run, and skipped without transcripts', () => {
  let tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0.1, 2.0));
  tl = applyOps(tl, [{ op: 'clean', maxPause: 0.25, breath: 0.06 }], { transcripts: paceIn.transcripts, envelopes: paceIn.envelopes, assets: { v1: { dur: 2, kind: 'video' } } }).tl;
  assert.equal(styleCheck(tl, pack, paceIn).findings.find((x) => x.rule === 'pace'), undefined);
  const raw = emptyTimeline('9:16', 30);
  raw.clips.push(newClip(raw, 'v1', 0.1, 2.0));
  assert.equal(styleCheck(raw, pack).findings.find((x) => x.rule === 'pace'), undefined);
});

test('effects: a cut with no moves at all is flagged with direct as the fix; held framing does not count', () => {
  let tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 6), newClip(tl, 'v1', 6, 12));
  tl = applyOps(tl, [{ op: 'fx', kind: 'kf', clip: 'c2', keys: '0:s=1.07', tag: 'direct' }], ctx).tl;
  assert.deepEqual(styleCheck(tl, pack).findings.find((x) => x.rule === 'effects'), { rule: 'effects', value: 0, limit: 12, at: 0, fix: 'direct story-explainer' });
  const moved = applyOps(tl, [{ op: 'fx', kind: 'kf', clip: 'c1', keys: '1:s=1;1.1:s=1.1,e=out;1.6:s=1,e=io', tag: 'direct' }], ctx).tl;
  assert.equal(styleCheck(moved, pack).findings.find((x) => x.rule === 'effects'), undefined);
});

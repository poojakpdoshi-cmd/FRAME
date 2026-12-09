import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyTimeline, newClip, layout } from '../../core/src/index.ts';
import { compilePlan, buildPlan, type EditPlan } from '../src/plan.ts';
import { creativeOpportunities, creativeCritique } from '../../render/src/creative-qa.ts';
import { editorialFindings } from '../../render/src/editorial-qa.ts';

test('source-scoped compile maps reordered sources and scopes audio/colour/framing to their clips', () => {
  const tl = emptyTimeline('1:1', 30);
  tl.clips.push(newClip(tl, 'v2', 10, 15), newClip(tl, 'v1', 0, 8));
  const plan = { items: [
    { id: 'a', kind: 'graphic', source: 'v1', ops: [{ op: 'gfx', at: 'tl:2', preset: 'stat' }] },
    { id: 'b', kind: 'graphic', source: 'v2', ops: [{ op: 'scene', spec: { at: 'tl:11', duration: 2, layers: [{ asset: 'library:cap' }] } }] },
    { id: 'c', kind: 'reframe', source: 'v2', ops: [{ op: 'reframe', cx: 0.1 }] },
    { id: 'd', kind: 'audio', source: 'v1', ops: [{ op: 'audio', comp: 'medium' }] },
    { id: 'e', kind: 'colour', source: 'v2', ops: [{ op: 'color', exposure: 0.2 }] },
    { id: 'f', kind: 'graphic', source: 'v2', ops: [{ op: 'gfx', at: 'tl:2', preset: 'stat' }] },
    { id: 'g', kind: 'asset', source: 'v2', ops: [{ op: 'scene', spec: { at: 'tl:14', duration: 3 } }] },
  ] } as unknown as EditPlan;
  const result = compilePlan(plan, () => 'i1', { timeline: tl });
  assert.equal(result.ops.find((o) => o.op === 'gfx')!.at, 7);
  const sp = result.ops.find((o) => o.op === 'scene')!.spec as any;
  assert.equal(sp.at, 1); assert.equal(sp.layers[0].asset, 'i1');
  assert.equal(result.ops.find((o) => o.op === 'audio')!.clip, tl.clips[1]!.id);
  assert.equal(result.ops.find((o) => o.op === 'color')!.clip, tl.clips[0]!.id);
  assert.equal(result.ops.find((o) => o.op === 'reframe')!.clip, tl.clips[0]!.id);
  assert.deepEqual(result.skipped.map((i) => i.id).sort(), ['f', 'g']);
});

test('square speaker framing preserves detector timing and derives square crop dimensions', () => {
  const a = { asset: { dur: 10, audio: true, w: 1920, h: 1080 }, capabilities: {}, provenance: [],
    observed: { silences: [], quality: [], shots: [], motion: [], faces: [] },
    inferred: { moments: [], quietRegions: [], reframe: [{ aspect: '1:1', subject: 'active speaker', keys: [{ t: 0, cx: 0.3, cy: 0.5 }, { t: 4, cx: 0.3, cy: 0.5 }, { t: 4.5, cx: 0.7, cy: 0.5 }], subjectInside: 1, basis: 'test detector' }] },
  } as never;
  const p = buildPlan({ asset: 'v1', dur: 10, ratio: '1:1', task: 'informative', words: [], analysis: a, library: [], baseRev: 0 });
  const op = p.items.find((i) => i.kind === 'reframe')!.ops[0]!;
  const f = op.follow as { t: number; cx: number }[];
  assert.equal(f[2]!.t, 4.5);
  assert.ok(Math.abs(f[2]!.cx - (0.7 - 0.5625 / 2) / (1 - 0.5625)) < 0.001, 'uses square crop, preserves the turn at 4.5 s');
});

test('criticism distinguishes missing treatments, excess interventions and unknown judgements across sources', () => {
  const tl = emptyTimeline('16:9', 30);
  tl.clips.push(newClip(tl, 'v2', 0, 5), newClip(tl, 'v1', 0, 5));
  tl.gfx.push({ id: 'g1', preset: 'stat', ref: { at: 1 }, d: 2, props: {} });
  const fs = creativeOpportunities(tl, [], { opportunities: [
    { id: 'v2:q', source: 'v2', at: [0, 4], kind: 'preserve', priority: 'essential', purpose: 'keep the visible demonstration clear' },
    { id: 'v1:f', source: 'v1', at: [0, 4], kind: 'motion-graphic', priority: 'recommended', purpose: 'explain this comparison' },
  ] });
  assert.deepEqual(fs.find((f) => f.code === 'missing-graphic-opportunity')!.at, [5, 9]);
  assert.equal(fs.find((f) => f.code === 'unnecessary-intervention')!.fixOps![0]!.id, 'g1');
  const c = creativeCritique(fs, { rendered: false, sources: 2, analysed: 2 });
  assert.equal(c.criteria.length, 17); assert.ok(c.criteria.every((i) => i.status !== 'pass'));
  assert.equal(c.scope.encodedOutput, false);
});

test('unrelated cutaways cannot satisfy a genuine visual requirement on another source', async () => {
  const tl = emptyTimeline('16:9', 30);
  tl.captions.style = 'none';
  tl.clips.push(newClip(tl, 'v1', 0, 5), newClip(tl, 'v2', 0, 5));
  tl.broll.push({ id: 'b1', src: 'iWrong', in: 0, d: 4, ref: { at: 5 }, fit: 'contain' });
  const opts = { opportunities: [{ id: 'q', source: 'v2', at: [0, 4] as [number, number], kind: 'supporting-visual', priority: 'essential', purpose: 'show this control', need: { describe: 'genuine interface', found: { asset: 'iRight' } } }] };
  const before = await editorialFindings(tl, [], new Map(), opts);
  assert.deepEqual(before.findings.find((f) => f.code === 'missing-supporting-visual')!.at, [5, 9]);
  tl.broll[0]!.src = 'iRight';
  const after = await editorialFindings(tl, [], new Map(), opts);
  assert.ok(!after.findings.some((f) => f.code === 'missing-supporting-visual'));
});

test('criticism catches a comparison flattened into a misleading stat label', async () => {
  const tl = emptyTimeline('16:9', 30); tl.captions.style = 'none';
  tl.clips.push(newClip(tl, 'v1', 0, 7));
  tl.gfx.push({ id: 'g1', preset: 'stat', ref: { at: 2 }, d: 2.5, props: { value: '40', label: 'minutes 12' } });
  const words = 'Time dropped from 40 minutes to 12 minutes.'.split(' ').map((w, i) => ({ w, s: i * 0.4, e: i * 0.4 + 0.3, src: 'v1', i, k: i }));
  const q = await editorialFindings(tl, words, new Map());
  assert.ok(q.findings.some((f) => f.code === 'collapsed-comparison-graphic'), JSON.stringify(q.findings));
});

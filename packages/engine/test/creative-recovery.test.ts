import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promises as fs } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as api from '../src/api.ts';
import { writeJson } from '../../core/src/index.ts';
import { creativeCritique } from '../../render/src/creative-qa.ts';
import { produce } from '../src/production.ts';
import { ffmpeg } from '../../media/src/ffmpeg.ts';

test('gesture-enriched perception is reused by QA and subset requests; settings remain isolated', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-cache-recovery-'));
  try {
    const p = await api.openProject(dir, true);
    const { asset } = await p.addAsset({ kind: 'video', path: path.join(dir, 'fixture.mp4'), name: 'fixture.mp4', hash: 'technical-cache-fixture', dur: 4, w: 640, h: 360, fps: 30, audio: false, size: 1 });
    const k = await api.footageKeys(p, asset.id, { semantic: true, gestures: true });
    const fixture = { capabilities: { semantic: { status: 'ok' } }, inferred: { presenter: { confidence: .9 } }, observed: { tracks: [{ id: 'person1' }] } };
    await writeJson(p.cachePath('footage', `${k.layered}.json`), fixture, false);
    assert.deepEqual((await api.cachedFootage(p, [asset.id])).get(asset.id), fixture);
    const subset = await api.footageAnalysis(p, { asset: asset.id, semantic: true });
    assert.equal(subset.cached, true); // no media file exists: inference would fail if attempted
    assert.deepEqual(subset.analysis, fixture);
    assert.equal((await api.cachedFootage(p, [asset.id], { maxSeconds: 2 })).size, 0);
    assert.equal((await api.cachedFootage(p, [asset.id], { ocr: true })).size, 0);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('shell --yes cannot promote preferences or attest human/independent review', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-cli-authority-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal', actor: 'agent' };
    const p = await api.openProject(dir, true);
    for (const productionId of ['one', 'two']) await api.preferences(ctx, { op: 'approve', productionId, entries: [{ domain: 'motion', key: 'camera', value: 'fixed' }] });
    const cli = fileURLToPath(new URL('../../../bin/frame.js', import.meta.url));
    const result = spawnSync(process.execPath, [cli, 'preferences', 'confirm', '--all-ready', '--yes', '-p', dir], { encoding: 'utf8' });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout + result.stderr, /E_SECURITY/);
    assert.deepEqual((await api.preferences(ctx, { op: 'get' })).active, {});
    await assert.rejects(api.verifyReviewEvidence(p, ctx, { reviewerKind: 'independent-critic', inspectedFrames: [] }), /trusted host attestation/);
    await assert.rejects(api.verifyReviewEvidence(p, ctx, { reviewerKind: 'human', inspectedFrames: [] }), /cannot claim/);
    const humanReview = { reviewerKind: 'human' as const, verdict: 'needs-revision' as const, inspectedFrames: [{ path: 'fixture.png', observation: 'Text needs revision', verifiedOnDisk: true }] };
    const critique = creativeCritique([], { rendered: true, sources: 1, analysed: 1, reviewEvidence: humanReview });
    assert.equal(critique.scope.humanAccepted, false);
    assert.equal(critique.evaluationLayers.visualReview.status, 'human-reviewed');
    const selfReview = creativeCritique([], { rendered: true, sources: 1, analysed: 1, reviewEvidence: { ...humanReview, reviewerKind: 'agent-self-review' } });
    assert.equal(selfReview.scope.externalReviewCompleted, false);
    assert.equal(selfReview.scope.fullPlaybackVerified, false);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('selective skill reading returns operative knowledge, without forcing surface variation', () => {
  const result = api.help('skills', false, { need: 'creative direction', max: 1, read: true }) as any;
  assert.match(result.recommended[0].guidance, /stable frame|no graphics/i);
  assert.doesNotMatch(result.applyWorkflow, /vary surfaces/i);
  const compact = api.help('skills', false, { need: 'creative direction', max: 1 }) as any;
  assert.equal(compact.recommended[0].guidance, undefined);
});

test('an unfamiliar production description reaches the public director brief without imposed decoration', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-neutral-production-'));
  try {
    const file = path.join(dir, 'technical-fixture.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', file] });
    const ctx: api.Ctx = { project: path.join(dir, 'project'), detail: 'standard', actor: 'agent', mediaRoots: [dir] };
    await api.importMedia(ctx, { paths: [file] });
    await produce(ctx, { action: 'start', id: 'neutral', asset: 'v1', genre: 'unfamiliar observational study', goal: 'Preserve a continuous observed action with its original field of view.', until: 'roughcut' });
    const brief = await produce(ctx, { action: 'status', id: 'neutral', section: 'creative-brief' }) as any;
    assert.match(brief.intention, /continuous observed action/);
    assert.ok(brief.knowledge.recommended.some((s: any) => s.guidance));
    const p = await api.openProject(ctx.project, false);
    const tl = await p.timeline();
    assert.equal(tl.captions.style, 'none');
    assert.equal(tl.gfx.length, 0);
    assert.equal(tl.scenes?.length ?? 0, 0);
    assert.ok(tl.clips.every((c) => !c.push && !(c.zoom?.length)));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

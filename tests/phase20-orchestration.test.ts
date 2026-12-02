import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { McpServer } from '../packages/mcp/src/server.ts';
import { compilePreset } from '../packages/story/src/presets.ts';
import { ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { analyzeAudioEvidence, writeFloatWav } from '../packages/media/src/audio-intel.ts';
import { makeFixture } from './fixtures.ts';

test('phase20 orchestration: skills discovery, audio/visual-plan sections, multi-run preference learning, and MCP parity', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p20-orch-'));
  try {
    // 1. Selective skill discovery for advanced Phase 18-20 capabilities without inflating skill count
    const manifest = api.loadSkillManifest();
    assert.equal(manifest.length, 38);

    const checks: [string, string[]][] = [
      ['draw animated text behind subject using neural matte segmentation', ['layered-compositions', 'advanced-compositing']],
      ['sync entrance to speaker pointing gesture apex target', ['motion-choreography']],
      ['feature-aligned matchcut transition between visually similar shots', ['creative-transitions']],
      ['multi-speaker podcast diarization and crosstalk split', ['podcast']],
      ['original bespoke layered scene composition', ['layered-compositions', 'creative-direction']],
      ['save house style preferences and handle rejected choices', ['frame-production']],
    ];
    for (const [need, expectedAny] of checks) {
      const rec = api.help('skills', false, { need, max: 3 }) as { recommended: { slug: string; uri: string }[] };
      const slugs = rec.recommended.map((r) => r.slug);
      assert.ok(expectedAny.some((e) => slugs.includes(e)), `need="${need}" got ${slugs.join(',')}`);
    }

    // Help topics include new actions, sections, and placements cleanly
    const prodHelp = api.help('production') as { actions: string[]; sections: string[]; preferences?: string };
    assert.ok(prodHelp.actions.includes('preferences'));
    assert.ok(prodHelp.actions.includes('variants'));
    assert.ok(prodHelp.sections.includes('audio'));
    assert.ok(prodHelp.sections.includes('camera'));
    assert.ok(prodHelp.sections.includes('semantics'));
    assert.ok(typeof prodHelp.preferences === 'string');

    const dirHelp = api.help('direction') as { placements: string[] };
    assert.ok(dirHelp.placements.includes('gesture-target'));

    // 2. Real fixture production flow: start -> strategy/correct -> standard view orchestration vs compact minimal view
    const mediaDir = path.join(dir, 'media');
    const projDir = path.join(dir, 'proj');
    const fx = await makeFixture(mediaDir, { w: 640, h: 360, fps: 24 });
    const ctx: api.Ctx = { project: projDir, detail: 'standard', projectRoots: [projDir], mediaRoots: [mediaDir, projDir], outRoots: [projDir] };

    await api.importMedia(ctx, { paths: [fx.video] });
    await api.transcribe(ctx, { asset: 'v1', engine: 'import', file: fx.truth });

    const p1 = await produce(ctx, { action: 'start', id: 'p1', asset: 'v1', genre: 'informative', until: 'correct' }) as Record<string, any>;
    assert.equal(p1.ok, 1);
    assert.ok(p1.orchestration, 'standard view must expose compact orchestration hints');
    assert.ok(Array.isArray(p1.orchestration.nextActions) && p1.orchestration.nextActions.length > 0);
    assert.ok(Array.isArray(p1.orchestration.skills) && p1.orchestration.skills.length > 0);

    // Minimal view remains compact (< 1500 chars) without orchestration bloat
    const minView = await produce({ ...ctx, detail: 'minimal' }, { action: 'status', id: 'p1' });
    assert.ok(JSON.stringify(minView).length < 1500, `minimal view grew too large: ${JSON.stringify(minView).length}`);
    assert.equal(minView.orchestration, undefined);

    // section:"audio" and section:"visual-plan" capabilityHints work out of the box
    const audioSec = await produce(ctx, { action: 'status', id: 'p1', section: 'audio' }) as Record<string, any>;
    assert.ok('audio' in audioSec);
    assert.ok(audioSec.audio?.sources?.v1);

    const vpSec = await produce(ctx, { action: 'status', id: 'p1', section: 'visual-plan' }) as Record<string, any>;
    assert.ok(vpSec.capabilityHints?.originalComposition);
    assert.ok('available' in vpSec.capabilityHints.behindMatte);
    assert.ok('available' in vpSec.capabilityHints.diarization);
    assert.ok(vpSec.capabilityHints.audioIntelligence?.analyzedSources >= 1);

    // 3. Preference learning end-to-end across productions + critique rejection + MCP parity
    const app1 = await produce(ctx, {
      action: 'revise',
      id: 'p1',
      constraints: { design: { profile: 'editorial', accent: '#38BDF8', fonts: { head: 'Georgia Bold', body: 'Segoe UI' } }, minimal: true },
      until: 'strategy',
    });
    assert.equal(app1.ok, 1);
    const saved1 = await produce(ctx, { action: 'approve', id: 'p1', name: 'house-a' }) as Record<string, any>;
    assert.equal(saved1.preferences.promoted, 0);
    assert.ok(saved1.preferences.pending > 0);

    // Production 2 starts before 2 confirmations -> preferences not promoted yet
    await produce(ctx, { action: 'start', id: 'p2', asset: 'v1', genre: 'informative', constraints: { design: { profile: 'editorial', accent: '#38BDF8', fonts: { head: 'Georgia Bold', body: 'Segoe UI' } }, minimal: true }, until: 'strategy' });
    const p2State = await produce(ctx, { action: 'status', id: 'p2' }) as Record<string, any>;
    assert.equal(p2State.preferencesApplied, undefined);

    // Second approval promotes shared signals into active defaults
    const saved2 = await produce(ctx, { action: 'approve', id: 'p2', name: 'house-b' }) as Record<string, any>;
    assert.ok(saved2.preferences.promoted > 0);

    // Production 3 inherits active preferences without re-specifying constraints
    const p3 = await produce(ctx, { action: 'start', id: 'p3', asset: 'v1', genre: 'informative', until: 'strategy' }) as Record<string, any>;
    assert.ok(p3.preferencesApplied?.applied?.includes('identity.accent'));
    assert.ok(p3.preferencesApplied?.applied?.includes('restraint.minimal'));

    // Rejecting via critique removes the rejected preference cleanly
    await produce(ctx, {
      action: 'critique',
      id: 'p3',
      findings: [{
        code: 'accent-too-cool',
        class: 'advisory',
        msg: 'Prefer warmer accent for studio footage',
        rejectPreference: { domain: 'identity', key: 'accent', value: '#38BDF8', reason: 'too cool' },
      }],
    });

    // MCP video_plan action:"preferences" round-trip (get / update / revert / reset)
    const srv = new McpServer({ cwd: projDir, allowedRoots: [projDir], mediaRoots: [mediaDir, projDir] });
    const rpc = async (args: Record<string, unknown>) => {
      const resp = (await srv.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'video_plan', arguments: args } })) as { result: { content: { text: string }[] } };
      return JSON.parse(resp.result.content[0]!.text);
    };
    const mcpGet = await rpc({ project: projDir, mode: 'produce', action: 'preferences', op: 'get' });
    assert.equal(mcpGet.ok, 1);
    assert.equal(mcpGet.active.identity?.accent, undefined);
    assert.equal(mcpGet.rejected.length, 1);

    const mcpUpd = await rpc({ project: projDir, mode: 'produce', action: 'preferences', op: 'update', patch: { captions: { style: 'clean', pos: 'lower' } }, reason: 'manual caption rule' });
    assert.equal(mcpUpd.active.captions.style, 'clean');

    const mcpRev = await rpc({ project: projDir, mode: 'produce', action: 'preferences', op: 'revert', steps: 1 });
    assert.equal(mcpRev.active.captions?.style, undefined);

    // Custom id + asset passed to produce without action:"start" starts a new production instead of E_NOT_FOUND
    const autoStart = await produce(ctx, { id: 'p-custom-id', asset: 'v1', genre: 'informative', until: 'strategy' }) as Record<string, any>;
    assert.equal(autoStart.ok, 1);
    assert.equal(autoStart.id, 'p-custom-id');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('phase20 regressions: dual-mono stereo clipping accuracy, subtitle contrast plate, compose headroom, and help scene docs', async () => {
  // 1. Clean -2.2 dBFS dual-mono stereo track must NOT falsely trip +3.01 dB clipping via -ac 1 sum
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p20-reg-'));
  try {
    const sr = 48000;
    const n = sr * 1;
    const mono = new Float32Array(n);
    const amp = Math.pow(10, -2.2 / 20); // ~0.776 (-2.2 dBFS)
    for (let i = 0; i < n; i++) mono[i] = amp * Math.sin((2 * Math.PI * 440 * i) / sr);
    const wav = path.join(dir, 'dual-mono.wav');
    await writeFloatWav(wav, [mono, mono], sr);
    const ff = (await ffmpegInfo()).ffmpeg;
    const ev = await analyzeAudioEvidence(ff, wav);
    assert.equal(ev.clipping.clippedEvents, 0, `expected 0 clipping events at -2.2 dBFS, got ${ev.clipping.clippedEvents}`);
    assert.ok(ev.clipping.peakDbfs < -1.5, `expected true peak ~ -2.2 dBFS, got ${ev.clipping.peakDbfs}`);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }

  // 2. kinetic_title with low-contrast muted subtitle on mid-luma backdrop enables protective plate
  const kt = compilePreset({
    kind: 'kinetic_title',
    profile: 'editorial',
    title: 'Clear Title',
    subtitle: 'Muted subtitle text',
    backdrop: 95,
    at: 0,
    duration: 2,
  }, { ratio: '9:16', captionPos: 'lower' });
  const layers = (kt.ops[0]!.spec as { layers: { id: string }[] }).layers;
  assert.ok(layers.some((l) => l.id === 'plate'), 'kinetic_title backs muted subtitle on dark backdrop with a plate');

  // 3. compose fits cleanly inside upper headroom above presenter box without oversized bleed
  const cmp = compilePreset({
    kind: 'compose',
    composeLayout: 'stack',
    profile: 'tech',
    avoid: [{ x: 0.5, y: 0.52, w: 0.34, h: 0.40 }], // subject top at y=0.32
    blocks: [
      { kind: 'kicker', text: 'SPEEDUP' },
      { kind: 'stat', value: 85, unit: '%', label: 'Faster deploy' },
      { kind: 'body', text: 'Measured improvement' },
    ],
    at: 0,
    duration: 2.5,
  }, { ratio: '9:16', captionPos: 'lower' });
  const cpanel = (cmp.ops[0]!.spec as { layers: { id: string; y: number; h: number }[] }).layers.find((l) => l.id === 'cpanel')!;
  assert.ok(cpanel.y + cpanel.h / 2 <= 0.33, `compose panel bottom ${(cpanel.y + cpanel.h / 2).toFixed(3)} should stay near/above subjectTop 0.32`);

  // 4. help('scene') documents numeric units for choreography anticipate & overshoot
  const sceneHelp = api.help('scene') as { choreography?: string };
  assert.match(sceneHelp.choreography ?? '', /anticipate \(s/);
  assert.match(sceneHelp.choreography ?? '', /overshoot \(0\.\.0\.3/);
});

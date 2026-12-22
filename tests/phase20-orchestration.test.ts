import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import * as api from '../packages/engine/src/api.ts';
import { produce, conflicts } from '../packages/engine/src/production.ts';
import { McpServer } from '../packages/mcp/src/server.ts';
import { compilePreset } from '../packages/story/src/presets.ts';
import { compileDirection } from '../packages/engine/src/direction.ts';
import { diagnoseScenes } from '../packages/motion/src/scene.ts';
import { ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { analyzeAudioEvidence, writeFloatWav } from '../packages/media/src/audio-intel.ts';
import { makeFixture } from './fixtures.ts';

test('phase20 orchestration: skills discovery, audio/visual-plan sections, multi-run preference learning, and MCP parity', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p20-orch-'));
  try {
    // 1. Selective skill discovery for advanced Phase 18-20 capabilities without inflating skill count
    const manifest = api.loadSkillManifest();
    // 39 craft/playbook skills (faceless-explainer the newest) + directing-an-edit (the method that routes to them) + edit-structures (the paper edit)
    assert.equal(manifest.length, 42);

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

    // Second autonomous approval keeps suggestions in awaitingHumanConfirmation instead of self-promoting
    const saved2 = await produce(ctx, { action: 'approve', id: 'p2', name: 'house-b' }) as Record<string, any>;
    assert.equal(saved2.preferences.promoted, 0);
    assert.ok(saved2.preferences.awaitingHumanConfirmation > 0);

    // Production 3 before human confirmation does NOT inherit unconfirmed recommendations
    const p3Before = await produce(ctx, { action: 'start', id: 'p3', asset: 'v1', genre: 'informative', until: 'strategy' }) as Record<string, any>;
    assert.equal(p3Before.preferencesApplied, undefined);

    // Authenticated human operator confirms ready recommendations -> Production 4 inherits active defaults
    const humanCtx: api.Ctx = { ...ctx, actor: 'human' };
    const humanConf = await api.preferences(humanCtx, { op: 'confirm', allReady: true, humanConfirmed: true }) as Record<string, any>;
    assert.ok(humanConf.confirmed.includes('identity.accent'));
    const p4 = await produce(ctx, { action: 'start', id: 'p4', asset: 'v1', genre: 'informative', until: 'strategy' }) as Record<string, any>;
    assert.ok(p4.preferencesApplied?.applied?.includes('identity.accent'));
    assert.ok(p4.preferencesApplied?.applied?.includes('restraint.minimal'));

    // Rejecting via critique removes the rejected preference cleanly
    await produce(ctx, {
      action: 'critique',
      id: 'p4',
      findings: [{
        code: 'accent-too-cool',
        class: 'advisory',
        msg: 'Prefer warmer accent for studio footage',
        rejectPreference: { domain: 'identity', key: 'accent', value: '#38BDF8', reason: 'too cool' },
      }],
    });

    // MCP video_plan action:"preferences" blocks agent self-promotion/update while allowing get; human ctx updates/reverts cleanly
    const srv = new McpServer({ cwd: projDir, allowedRoots: [projDir], mediaRoots: [mediaDir, projDir] });
    const rpc = async (args: Record<string, unknown>) => {
      const resp = (await srv.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'video_plan', arguments: args } })) as { result: { isError?: boolean; content: { text: string }[] } };
      return { isError: !!resp.result.isError, body: JSON.parse(resp.result.content[0]!.text) };
    };
    const mcpGet = await rpc({ project: projDir, mode: 'produce', action: 'preferences', op: 'get' });
    assert.equal(mcpGet.body.ok, 1);
    assert.equal(mcpGet.body.active.identity?.accent, undefined);
    assert.equal(mcpGet.body.rejected.length, 1);

    const mcpSelfPromote = await rpc({ project: projDir, mode: 'produce', action: 'approve', id: 'p4', name: 'house-forge', promote: true, humanConfirmed: true });
    assert.equal(mcpSelfPromote.isError, true);
    assert.equal(mcpSelfPromote.body.err?.code, 'E_SECURITY');

    const mcpUpd = await rpc({ project: projDir, mode: 'produce', action: 'preferences', op: 'update', patch: { captions: { style: 'clean', pos: 'lower' } }, reason: 'manual caption rule', humanConfirmed: true });
    assert.equal(mcpUpd.isError, true);
    assert.equal(mcpUpd.body.err?.code, 'E_SECURITY');

    const humanUpd = await api.preferences(humanCtx, { op: 'update', patch: { captions: { style: 'clean', pos: 'lower' } }, reason: 'manual caption rule', humanConfirmed: true }) as Record<string, any>;
    assert.equal(humanUpd.active.captions.style, 'clean');

    const humanRev = await api.preferences(humanCtx, { op: 'revert', steps: 1, humanConfirmed: true }) as Record<string, any>;
    assert.equal(humanRev.active.captions?.style, undefined);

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

test('phase20 regressions: direction scene anchor precedence, cross-scene collision check, and portrait compose legibility', async () => {
  const tl = {
    v: 1,
    settings: { w: 1080, h: 1920, fps: 30, ratio: '9:16' as const },
    clips: [{ id: 'c1', src: 'v1', in: 0, out: 6, speed: 1 }],
    broll: [],
    gfx: [],
    sfx: [],
    scenes: [],
    captions: { style: 'clean' as const, pos: 'lower' as const, fix: [] },
  };
  const words = [
    { w: 'Start', s: 0.4, e: 0.8, src: 'v1', i: 0, k: 0 },
    { w: 'Zero', s: 2.4, e: 2.9, src: 'v1', i: 1, k: 1 },
    { w: 'latency', s: 3.0, e: 3.5, src: 'v1', i: 2, k: 2 },
  ];
  const baseCtx = {
    tl: tl as never,
    words: words as never,
    wordsBy: { v1: words.map(({ w, s, e }) => ({ w, s, e })) },
    ratio: '9:16',
    captionPos: 'lower' as const,
    analyses: new Map(),
    library: [{ id: 'shot1', kind: 'image' as const, file: 'shot1.png', tags: ['ui'], w: 960, h: 540, provenance: 'screen-capture' as const, genuine: true, licence: { status: 'self-owned' as const } }] as never,
    assets: new Map([['v1', { kind: 'video', w: 1080, h: 1920, dur: 6 }], ['shot1', { kind: 'image', w: 960, h: 540 }]]),
    importLibrary: async (id: string) => id,
  };

  // 1a. Explicit scene beat.at must override schema placeholder spec.at:0
  const anchored = await compileDirection({
    schema: 'frame.direction/2',
    beats: [{
      id: 'sc1',
      kind: 'scene',
      at: '@Zero',
      d: 1.5,
      spec: { v: 1, at: 0, duration: 1.5, styles: [], layers: [{ id: 'badge', kind: 'rect', x: 0.5, y: 0.2, w: 0.4, h: 0.08, fill: '#38BDF8', overlap: true }] },
    }],
  } as never, baseCtx as never);
  const compiledScene = anchored.ops.find((o) => o.op === 'scene') as { spec: { at: number } } | undefined;
  assert.ok(compiledScene && Math.abs(compiledScene.spec.at - 2.4) < 0.05, `expected scene spec.at ~2.4, got ${compiledScene?.spec?.at} (results: ${JSON.stringify(anchored.results)})`);

  // 1b. Titled freeze + overlapping graphic scene must flag beat-overlap
  const freezeOverlap = await compileDirection({
    schema: 'frame.direction/2',
    beats: [
      { id: 'fr1', kind: 'freeze', at: 0.2, d: 1.6, title: 'HOOK', place: 'upper' },
      { id: 'sc1', kind: 'title', at: '@Start', d: 1.5, title: 'OVERLAP', place: 'upper' },
    ],
  } as never, baseCtx as never);
  assert.match(freezeOverlap.results[1]?.note ?? '', /beat-overlap/, JSON.stringify(freezeOverlap.results));

  // 2. diagnoseScenes catches cross-scene bounding-box collision on simultaneous foreground scenes
  const collided = diagnoseScenes({
    ...tl,
    scenes: [
      { id: 's1', spec: { v: 1, at: 0, duration: 2, styles: [], layers: [{ id: 'b1', kind: 'rrect', x: 0.5, y: 0.25, w: 0.5, h: 0.14, fill: '#111827' }] } },
      { id: 's2', spec: { v: 1, at: 0.2, duration: 1.5, styles: [], layers: [{ id: 'b2', kind: 'rrect', x: 0.5, y: 0.25, w: 0.48, h: 0.12, fill: '#1D4ED8' }] } },
    ],
  } as never, [], new Map());
  assert.equal(collided.ok, false);
  assert.ok(collided.issues.some((i) => i.code === 'collision' && i.layers.includes('s1/b1') && i.layers.includes('s2/b2')), JSON.stringify(collided.issues));

  // 3. Portrait compose enforces >= 26px text floor and enlarges wide media blocks
  const cmpPortrait = compilePreset({
    kind: 'compose',
    composeLayout: 'stack',
    profile: 'editorial',
    blocks: [
      { kind: 'kicker', text: 'PROOF' },
      { kind: 'media', asset: 'shot1', aspect: 16 / 9 },
      { kind: 'body', text: 'Verified before execution' },
    ],
    at: 0,
    duration: 2.5,
  }, { ratio: '9:16', captionPos: 'lower' });
  const cSpec = cmpPortrait.ops[0]!.spec as { styles: { id: string; size: number }[]; layers: { id: string; kind: string; w: number; h: number }[] };
  assert.ok(cSpec.styles.every((s) => s.size >= 26), `expected portrait compose fonts >= 26px: ${JSON.stringify(cSpec.styles)}`);
  const mediaL = cSpec.layers.find((l) => l.kind === 'image');
  assert.ok(mediaL && mediaL.h >= 0.17, `expected enlarged wide portrait media, got h=${mediaL?.h}`);

  // 4. media_split & media_pip full-frame bg layers must include overlap:true when captions are spoken
  for (const kind of ['media_split', 'media_pip'] as const) {
    const compiled = compilePreset({
      kind,
      asset: 'shot1',
      asset2: 'v1',
      aspect: 16 / 9,
      aspect2: 1,
      in2: 0,
      at: 0,
      duration: 2.5,
    }, { ratio: '9:16', captionPos: 'lower' });
    const bgLayer = (compiled.ops[0]!.spec as { layers: { id: string; overlap?: boolean }[] }).layers.find((l) => l.id === 'bg');
    assert.equal(bgLayer?.overlap, true, `${kind} bg must set overlap:true`);
    const diag = diagnoseScenes({
      ...tl,
      scenes: [{ id: kind, spec: compiled.ops[0]!.spec }],
    } as never, words as never, baseCtx.assets as never);
    assert.equal(diag.issues.some((i) => i.code === 'caption'), false, `${kind} bg must not trip caption overlap: ${JSON.stringify(diag.issues)}`);
  }

  // 5. Explicit caption position must refuse conflicting auto-corrections, and direction.captions forwards font/accent
  assert.match(conflicts([{ op: 'captions', pos: 'upper' }], { captions: { burn: true, pos: 'lower' } }) ?? '', /lower/);
  assert.match(conflicts([{ op: 'captions', pos: 'upper' }], { captions: true }, { beats: [], captions: { pos: 'lower' } }) ?? '', /lower/);
  const dirCapDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-p20-dircap-'));
  try {
    const mDir = path.join(dirCapDir, 'media');
    const pDir = path.join(dirCapDir, 'proj');
    const fx = await makeFixture(mDir, { w: 640, h: 360, fps: 24 });
    const dCtx: api.Ctx = { project: pDir, detail: 'standard', projectRoots: [pDir], mediaRoots: [mDir, pDir], outRoots: [pDir] };
    await api.importMedia(dCtx, { paths: [fx.video] });
    await api.transcribe(dCtx, { asset: 'v1', engine: 'import', file: fx.truth });
    const prRes = await produce(dCtx, {
      action: 'start',
      id: 'dircap',
      asset: 'v1',
      genre: 'product',
      goal: 'Caption font propagation regression test',
      constraints: { captions: true, product: 'TestApp' },
      direction: {
        schema: 'frame.direction/2',
        captions: { engine: 'canvas', style: 'kinetic', pos: 'lower', font: 'bold', accent: '#38BDF8' },
        beats: [],
      },
      until: 'finish',
    });
    assert.equal(prRes.ok, 1);
    const resolvedTl = await (await api.openProject(pDir)).timeline();
    assert.equal(resolvedTl.captions.pos, 'lower');
    assert.equal(resolvedTl.captions.font, 'bold');
    assert.equal(resolvedTl.captions.accent, '#38BDF8');
  } finally {
    await fsp.rm(dirCapDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

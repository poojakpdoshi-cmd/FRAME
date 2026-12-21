import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { genMask, genTransitionExpr, validateGen, signatureTransition, designTransitions, GEN_SHAPES, TRANSITION_PRESETS, TRANSITIONS, type GenSpec } from '../src/index.ts';
import { ffmpegInfo } from '../../media/src/ffmpeg.ts';

const ALLOWED = new Set(['X', 'Y', 'W', 'H', 'A', 'B', 'P', 'PI', 'clip', 'hypot', 'atan2', 'abs', 'mod', 'floor', 'sin', 'lt', 'if', 'pow']);
const balanced = (s: string) => { let d = 0; for (const c of s) { if (c === '(') d++; if (c === ')') d--; if (d < 0) return false; } return d === 0; };
const spec = (shape: GenSpec['shape']): GenSpec => ({ shape, angle: 30, count: 8, feather: 0.1 });

test('every shape yields balanced expressions with allowed identifiers', () => {
  for (const shape of GEN_SHAPES) {
    for (const e of [genMask(spec(shape)), genTransitionExpr(spec(shape), 'P'), genTransitionExpr({ ...spec(shape), reverse: true }, 'P')]) {
      assert.ok(e.length > 0 && balanced(e), shape);
      for (const id of e.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) assert.ok(ALLOWED.has(id), `${shape}: ${id}`);
    }
  }
});

test('validateGen rejects bad input and clamps ranges', () => {
  assert.equal(validateGen({ shape: 'nope' }).ok, false);
  assert.equal(validateGen(null).ok, false);
  assert.equal(validateGen({ shape: 'linear', angle: 'x' }).ok, false);
  const v = validateGen({ shape: 'blinds', count: 99, feather: 5 });
  assert.ok(v.ok);
  assert.equal(v.spec!.count, 24);
  assert.equal(v.spec!.feather, 0.3);
  assert.equal(validateGen({ shape: 'checker', count: 1 }).spec!.count, 2);
  assert.equal(validateGen({ shape: 'pixel', count: 1 }).spec!.count, 4);
});

test('signatureTransition is deterministic, varies by seed and respects energy ranges', () => {
  assert.deepEqual(signatureTransition('reel-1', 'medium'), signatureTransition('reel-1', 'medium'));
  const names = new Set(Array.from({ length: 30 }, (_, i) => signatureTransition(`s${i}`, 'high').name));
  assert.ok(names.size > 3);
  const ranges = { calm: [0.15, 0.3, 0.5, 0.7, ['linear', 'radial', 'diamond']], medium: [0.05, 0.15, 0.35, 0.5, ['blinds', 'clock', 'split', 'band']], high: [0.01, 0.06, 0.2, 0.32, ['checker', 'pixel', 'blinds']] } as const;
  for (const e of ['calm', 'medium', 'high'] as const) {
    const [fl, fh, dl, dh, shapes] = ranges[e];
    for (let i = 0; i < 40; i++) {
      const s = signatureTransition(`seed-${i}`, e);
      assert.ok(s.spec.feather! >= fl && s.spec.feather! <= fh, `${e} feather ${s.spec.feather}`);
      assert.ok(s.d >= dl && s.d <= dh, `${e} d ${s.d}`);
      assert.ok((shapes as readonly string[]).includes(s.spec.shape));
      assert.match(s.name, /^sig-[a-z]+(-\d+)?$/);
      assert.ok(validateGen(s.spec).ok);
    }
  }
});

test('designTransitions honours known guide names and ignores unknown ones', () => {
  const d = designTransitions({ seed: 'x', energy: 'calm', guideNames: ['nonsense', 'checker', 'wipeleft'] });
  assert.equal(d.primary, 'checker');
  assert.equal(d.secondary, 'wipeleft');
  assert.ok(d.why.some((w) => /nonsense/.test(w)));
  const def = designTransitions({ seed: 'x', energy: 'high' });
  assert.deepEqual([def.primary, def.secondary], ['whip-blur-left', 'flash-cut']);
  for (const e of ['calm', 'medium', 'high'] as const) {
    const r = designTransitions({ seed: 'y', energy: e });
    assert.ok(r.primary in TRANSITION_PRESETS && r.secondary in TRANSITION_PRESETS);
  }
});

test('new presets are listed transitions', () => {
  for (const n of ['soft-wipe-left', 'angle-wipe', 'blinds-h', 'venetian', 'checker', 'diamond-iris', 'clock-wipe', 'pixel-dissolve', 'shutter-split', 'whip-blur-up']) {
    assert.ok((TRANSITIONS as readonly string[]).includes(n), n);
  }
  assert.ok((TRANSITIONS as readonly string[]).includes('gen'));
});

test('ffmpeg renders every shape and the whip-blur chain, mixing both colours mid-transition', async (t) => {
  const info = await ffmpegInfo().catch(() => undefined);
  if (!info) return t.skip('no ffmpeg');
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-transgen-'));
  try {
    const W = 64, H = 112;
    const run = (filter: string, frame = 18) => spawnSync(info.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=red:s=${W}x${H}:r=25:d=1`, '-f', 'lavfi', '-i', `color=c=blue:s=${W}x${H}:r=25:d=1`,
      '-filter_complex', `${filter},select=eq(n\\,${frame})[o]`, '-map', '[o]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 });
    const stats = (buf: Buffer) => { let red = 0, blue = 0; for (let i = 0; i + 2 < buf.length; i += 3) { if (buf[i]! > 150 && buf[i + 2]! < 100) red++; if (buf[i + 2]! > 150 && buf[i]! < 100) blue++; } return { red, blue }; };
    // transition spans 0.5-1.0s; frame 18 (0.72s) is mid-transition
    for (const shape of GEN_SHAPES) {
      const expr = genTransitionExpr({ shape, angle: 30, count: 6, feather: 0.05 }, 'P');
      const r = run(`[0:v][1:v]xfade=transition=custom:expr='${expr}':duration=0.5:offset=0.5`);
      assert.equal(r.status, 0, `${shape}: ${r.stderr}`);
      assert.equal(r.stdout.length, W * H * 3, shape);
      const s = stats(r.stdout);
      assert.ok(s.red > 20 && s.blue > 20, `${shape} mid-frame should mix: ${JSON.stringify(s)}`);
    }
    // whip-blur chain: smoothleft + timed avgblur (horizontal and vertical)
    for (const sz of ['sizeX=3:sizeY=1', 'sizeX=1:sizeY=3']) {
      const r = run(`[0:v][1:v]xfade=transition=smoothleft:duration=0.5:offset=0.5,avgblur=${sz}:enable='between(t,0.5,1)'`);
      assert.equal(r.status, 0, String(r.stderr));
      assert.equal(r.stdout.length, W * H * 3);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileFx } from '../src/effects.ts';
import type { Clip } from '../../core/src/index.ts';

test('pulse accents render only inside their window', () => {
  const c = { id: 'c1', src: 'v1', in: 0, out: 2, speed: 1, fx: [{ type: 'rgb', at: 0.2, d: 0.3, amt: 1 }, { type: 'flash', at: 0.7, d: 0.2, amt: 1 }, { type: 'focus', at: 1, d: 0.45, amt: 1 }, { type: 'glitch', at: 1.5, d: 0.2, amt: 1 }] } as unknown as Clip;
  const f = compileFx(c, 1080, 1920, 30, '#000000', 60, 't1')!;
  assert.deepEqual(f.split(/,(?=[a-z]+=)/).map((x) => x.split('=')[0]), ['chromashift', 'chromashift', 'eq', 'gblur', 'gblur', 'gblur', 'chromashift', 'chromashift', 'noise']);
  assert.match(f, /chromashift=cbh=-6:crh=6:edge=smear:enable='between\(t,0\.2,0\.35\)'/);
  assert.match(f, /eq=brightness='0\.55\*\(1-\(t-0\.7\)\/0\.2\)':eval=frame:enable='between\(t,0\.7,0\.9\)'/);
  assert.match(f, /gblur=sigma=14:enable='between\(t,1,1\.15\)'/);
  assert.match(f, /noise=alls=28:allf=t:enable='between\(t,1\.5,1\.7\)'/);
});

test('transforms read clip time from a 1-based frame counter: frame k shows time k/fps, not (k+1)/fps', async () => {
  const { transformFilter } = await import('../src/effects.ts');
  const { zoomExpr } = await import('../src/graph.ts');
  // ffmpeg's perspective sets `in` to 1 on the first frame; reading in/fps ran every move one frame early.
  const tf = transformFilter([{ type: 'kf', keys: [{ t: 0, y: 0 }, { t: 0.3, y: 0.25, e: 'io' }] }], 1080, 1920, 30, '#000000')!;
  assert.match(tf, /\(\(in-1\)\/30\)/);
  assert.doesNotMatch(tf, /\(in\/30\)/);
  const z = zoomExpr({ id: 'c1', src: 'v1', in: 2, out: 4, speed: 1, base: 1, push: 0.1, zoom: [{ s: 2.5, d: 0.6, to: 1.1, mode: 'punch' }] } as unknown as Clip, 60, 30)!;
  assert.match(z, /\(2\+\(in-1\)\*1\/30\)/);
  assert.match(z, /\*\(in-1\)\/60\)/);
});

test('an overlay spanning render units keeps each pulse in its own seconds: none fires again in a later unit', async () => {
  const { compileOverlayFx } = await import('../src/effects.ts');
  const fx = [{ type: 'rgb', at: 1, d: 0.3, amt: 1 }, { type: 'flash', at: 1.9, d: 0.2, amt: 1 }] as never;
  // The second unit starts 2 s into the overlay: the RGB split (1-1.3 s) is over, the flash (1.9-2.1 s) runs 0.1 s more.
  const f = compileOverlayFx(fx, 1080, 1920, 30, 60, 'b1', 2) ?? '';
  assert.doesNotMatch(f, /chromashift/);
  assert.match(f, /eq=brightness=[^:]*:eval=frame:enable='between\(t,0,0\.1\)'/);
});

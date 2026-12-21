import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uiTextPx, phonePt, readableCropWidth } from '../../render/src/legibility.ts';
import { tightenScreens } from '../src/api.ts';

const OW = 1080, OH = 1920;

test('a phone capture cropped to a wide strip is still read as a phone layout at 2x', () => {
  // A 390-pt phone page captured at 2x (780×1688), its top strip shown 989 px wide: phone text, readable.
  const pt = phonePt(uiTextPx(780, 1688, 989, 1), OW, OH);
  assert.ok(pt >= 11, `${pt} pt`);
  // Judged from the strip alone (780×464) it would have passed for a small desktop page and failed.
  assert.ok(phonePt(uiTextPx(780, 464, 989), OW, OH) < 11);
});

test('a cropped 2x desktop capture is judged at its real density', () => {
  // 1280-pt page at 2x; 72% of it shown 989 px wide: 921 pt of page, not 1843.
  const pt = phonePt(uiTextPx(2560, 1600, 989, 0.72), OW, OH);
  assert.ok(Math.abs(pt - 5.4) < 0.3, `${pt} pt`);
  assert.ok(Math.abs(readableCropWidth(2560, 1600, 989, OW, OH, 11, 0.72) - pt / 11) < 0.01);
});

test('a capture that says its page width is read at that width', () => {
  // 1024-pt page at 2x (2048 px): from its pixels alone it passes for a 1x desktop and reads half size.
  const guessed = phonePt(uiTextPx(2048, 1800, 989, 0.42), OW, OH);
  const told = phonePt(uiTextPx(2048, 1800, 989, 0.42, 1024), OW, OH);
  assert.ok(Math.abs(told - guessed * 2) < 0.2, `${guessed} → ${told}`);
  assert.ok(told >= 11);
  // A phone page (390 pt) is read with phone body text.
  assert.ok(phonePt(uiTextPx(780, 464, 989, 1, 390), OW, OH) >= 11);
});

test('the self-check fix narrows an unreadable product screen around what the cursor clicks', () => {
  const vis = { op: 'visuals', screens: [
    { asset: 'i1', crop: { x: 0.36, y: 0.38, w: 0.72, h: 0.72 } },
    { asset: 'i3', crop: { x: 0.5, y: 0.345, w: 0.62, h: 0.56 }, point: [0.627, 0.13] as [number, number] },
    { asset: 'i9' },
  ] };
  const f = (asset: string, keep: number) => ({ code: 'unreadable-screenshot', severity: 'defect', detail: { asset, keep } });
  const out = tightenScreens(vis, [f('i1', 0.5), f('i3', 0.4), f('i3', 0.6), { code: 'low-contrast-text', severity: 'defect' }]);
  const [a, b, c] = out.screens as { asset: string; crop?: { x: number; y: number; w: number; h: number } }[];
  assert.deepEqual(a!.crop, { x: 0.36, y: 0.38, w: 0.342, h: 0.342 }); // centre kept, 95% of the keep
  // The narrower of the two estimates; centred on the point, kept inside the region shown before.
  assert.equal(b!.crop!.w, 0.236);
  assert.equal(b!.crop!.x, 0.627);
  assert.ok(b!.crop!.y - b!.crop!.h / 2 >= 0.345 - 0.28 - 0.001); // within rounding to 0.001
  assert.equal(c!.crop, undefined); // read well: untouched
  // Nothing unreadable: the op as it was.
  assert.equal(tightenScreens(vis, []), vis);
});

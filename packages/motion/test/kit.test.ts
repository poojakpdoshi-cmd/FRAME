import test from 'node:test';
import assert from 'node:assert/strict';
import { visualSceneSchema } from '../../core/src/scene.ts';
import { kitStyles, uiWindow, uiButton, uiText, uiCursor, uiBadge, contentBox, seq, pop, fadeIn, type KitTheme } from '../src/kit.ts';

const theme: KitTheme = {
  surface: '#FFFFFF', ink: '#14161C', muted: '#5B6372', line: '#D5DAE4', accent: '#2B59FF', danger: '#E5391F', ok: '#1E9E6A',
  fonts: { ui: 'regular', strong: 'semibold', mono: 'mono' }, radius: 34, shadow: { color: '#14161C33', blur: 40, y: 14 },
};

test('kit: a concrete interface moment is a handful of calls and validates as an ordinary scene', () => {
  const win = { x: 0.5, y: 0.2, w: 0.9, h: 0.3 };
  const c = contentBox(win);
  const layers = [
    ...uiWindow('page', win, theme, { address: 'store.example / checkout' }),
    uiText('h', { x: c.x - 0.25, y: c.y - 0.04, w: 0.35, h: 0.04 }, 'Checkout', 'kit-title'),
    ...uiBadge('err', { x: 0.75, y: 0.3, w: 0.26, h: 0.035 }, 'No response', 'danger', theme, seq(pop(1))),
    ...uiButton('go', { x: 0.7, y: 0.2, w: 0.3, h: 0.05 }, 'Submit Order', theme, { keys: fadeIn(0.2) }),
    ...uiCursor('cur', [0.9, 0.3], [0.7, 0.21], 1, 1.5, theme, { out: 2.2 }),
  ];
  const spec = visualSceneSchema.parse({ v: 1, at: 0, duration: 3, ratio: '9:16', styles: kitStyles(theme), layers });
  assert.ok(spec.ok, JSON.stringify((spec as { error?: unknown }).error));
  assert.equal((spec as { value: { layers: unknown[] } }).value.layers.length, layers.length);
  assert.ok(layers.length <= 32);
});

test('kit: seq merges key lists in time order and a later key wins at the same instant', () => {
  const k = seq([{ t: 0, o: 0 }, { t: 1, o: 1 }], [{ t: 1, o: 0.5 }, { t: 2, o: 0 }]);
  assert.deepEqual(k.map((x) => [x.t, x.o]), [[0, 0], [1, 0.5], [2, 0]]);
});

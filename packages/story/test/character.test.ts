import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visualSceneSchema } from '../../core/src/index.ts';
import { actionForText, CHARACTER_ACTIONS, compileCharacter, EXPRESSIONS, LOOKS, lookFor } from '../src/character.ts';
import { THEMES } from '../src/diagrams.ts';

const W = 1080, H = 1920;
const opts = (o: Record<string, unknown> = {}) => ({ cx: 540, bottom: 1500, height: 900, W, H, tIn: 0.2, D: 6, theme: THEMES.midnight!, ...o });
const wrap = (layers: Record<string, unknown>[], D = 6) => visualSceneSchema.parse({ v: 1, at: 0, duration: D, ratio: '9:16', layers: [{ id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, fill: '#101820' }, ...layers] });

for (const action of CHARACTER_ACTIONS) {
  for (const side of ['left', 'right'] as const) {
    test(`character ${action} (${side}) is a valid scene and moves`, () => {
      const r = compileCharacter({ action, side }, opts());
      const p = wrap(r.layers);
      assert.ok(p.ok, JSON.stringify(!p.ok && p.issues).slice(0, 400));
      assert.ok(r.layers.length >= 11 && r.layers.length <= 14, `${r.layers.length} layers`);
      const ids = r.layers.map((l) => l.id);
      assert.equal(new Set(ids).size, ids.length);
      for (const l of r.layers) {
        assert.ok(String(l.d).length < 4000);
        assert.ok(((l.morph as unknown[] | undefined)?.length ?? 0) <= 32);
        assert.ok(((l.keys as unknown[] | undefined)?.length ?? 0) <= 16);
      }
      // the face blinks or changes and, except idle, an arm moves
      assert.ok((r.layers.find((l) => l.id === 'char-face')!.morph as unknown[]).length >= 2);
      if (action !== 'idle') assert.ok((r.layers.find((l) => l.id === 'char-nearFore')!.morph as unknown[] | undefined)?.length, 'near arm moves');
      assert.ok(r.bounds.x0 < r.bounds.x1 && r.bounds.y0 < r.bounds.y1 && r.bounds.y1 <= 1500 + 1);
      assert.ok(r.head.r > 50 && r.head.y < 1500 - 600);
    });
  }
}

test('gestures follow the side: pointing right puts the hand right of centre, left puts it left', () => {
  const r = compileCharacter({ action: 'point', side: 'right' }, opts());
  const l = compileCharacter({ action: 'point', side: 'left' }, opts());
  assert.ok(r.hand.x > 540 + 150, `right hand at ${r.hand.x}`);
  assert.ok(l.hand.x < 540 - 150, `left hand at ${l.hand.x}`);
});

test('a short scene still compiles and every expression is accepted', () => {
  for (const expression of EXPRESSIONS) assert.ok(wrap(compileCharacter({ action: 'wave', expression }, opts({ D: 1.2, tIn: 0 })).layers, 1.2).ok);
});

test('looks: explicit index, theme clothes, overrides', () => {
  const lk = lookFor({ action: 'idle', look: 1 }, THEMES.paper!);
  assert.equal(lk.skin, LOOKS[1]!.skin);
  assert.equal(lk.top, THEMES.paper!.accent);
  assert.equal(lookFor({ action: 'idle', look: { top: '#123456' } }, THEMES.clean!).top, '#123456');
  assert.equal(new Set(LOOKS.map((l) => l.skin)).size, LOOKS.length);
});

test('actionForText reads gestures and feelings from words', () => {
  assert.equal(actionForText('Most creators are tired of editing'), 'stressed');
  assert.equal(actionForText('Imagine posting every day'), 'think');
  assert.equal(actionForText('Follow for part two'), 'wave');
  assert.equal(actionForText('We finally hit a million views'), 'celebrate');
  assert.equal(actionForText('Why does nobody tell you this?'), 'think');
  assert.equal(actionForText('The cat sat on the mat'), undefined);
});

test('rejects unknown actions', () => {
  assert.throws(() => compileCharacter({ action: 'dance' as never }, opts()), /unknown action/);
});

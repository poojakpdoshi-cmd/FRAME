import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visualSceneSchema } from '../../core/src/index.ts';
import { THEMES } from '../src/diagrams.ts';
import { compileProp, PROP_KEYWORDS, PROP_NAMES, propForText, propPalette } from '../src/props.ts';

for (const theme of Object.keys(THEMES)) {
  test(`every prop compiles to a valid scene (${theme})`, () => {
    const palette = propPalette(THEMES[theme]!);
    const allowed = new Set(Object.values(palette));
    for (const name of PROP_NAMES) for (const animate of [true, false]) {
      const res = compileProp(name, { cx: 540, cy: 900, size: 400, W: 1080, H: 1920, tIn: 0.5, D: 6, palette, animate });
      const scene = { v: 1, at: 0, duration: 6, ratio: '9:16', layers: [{ id: 'bg', kind: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, fill: '#101820' }, ...res.layers] };
      const parsed = visualSceneSchema.parse(scene);
      assert.ok(parsed.ok, `${name}: ${JSON.stringify(!parsed.ok && parsed.issues)}`);
      assert.ok(res.layers.length >= 2 && res.layers.length <= 5, `${name}: ${res.layers.length} layers`);
      const ids = res.layers.map((l) => l.id as string);
      assert.equal(new Set(ids).size, ids.length, `${name}: duplicate ids`);
      for (const l of res.layers) {
        assert.ok((l.d as string).length < 1500, `${l.id}: d is ${(l.d as string).length} chars`);
        assert.ok(((l.keys as unknown[]) ?? []).length <= 16, `${l.id}: too many keys`);
        assert.ok(((l.morph as unknown[]) ?? []).length <= 12, `${l.id}: too many morph keys`);
        assert.ok(allowed.has(l.fill as string), `${l.id}: fill ${String(l.fill)} is not a palette colour`);
        assert.equal(l.stroke, 0);
      }
      assert.ok(res.top.x > 540 - 200 && res.top.x < 540 + 200 && res.top.y > 700 && res.top.y < 1100, `${name}: top ${JSON.stringify(res.top)} outside the box`);
    }
  });
}

test('keyword lookup', () => {
  assert.equal(propForText('Launch your app faster'), 'rocket');
  assert.ok(['coins', 'money'].includes(propForText('Save money every month')!));
  assert.equal(propForText('qwerty zzz'), undefined);
  assert.equal(propForText('Our passwords stay safe'), 'lock');
});

test('keyword table is large and consistent', () => {
  const entries = Object.entries(PROP_KEYWORDS);
  assert.ok(entries.length >= 150, `only ${entries.length} keywords`);
  for (const [w, p] of entries) {
    assert.equal(w, w.toLowerCase());
    assert.ok(PROP_NAMES.includes(p), `${w} -> ${p}`);
  }
  for (const n of PROP_NAMES) assert.ok(entries.some(([, p]) => p === n), `${n} has no keyword`);
});

test('entrance hides the prop before tIn and exit fades it out', () => {
  const res = compileProp('rocket', { cx: 270, cy: 270, size: 300, W: 540, H: 540, tIn: 1, D: 6, palette: propPalette(THEMES.midnight!) });
  for (const l of res.layers) {
    const keys = l.keys as { t: number; o?: number }[];
    assert.equal(keys[0]!.t, 0);
    assert.equal(keys[0]!.o, 0);
    assert.equal(keys.at(-1)!.o, 0);
    assert.ok(keys.at(-1)!.t <= 6);
  }
});

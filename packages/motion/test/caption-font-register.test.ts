import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWidthMeasurer } from '../src/captions.ts';
import { resolveFont } from '../src/fonts.ts';
import { canvasModule } from '../src/vector.ts';

// Its own file (own process): nothing may register the face before the measurer does.
test('measuring a caption face registers it first, so the canvas never pins a fallback face', (t) => {
  const f = resolveFont('semibold');
  if (!f.file) return t.skip('no font file for the semibold role here');
  // Bold lookup first, as the caption paginator does; the canvas caches what a family resolves to on first use.
  const measure = makeWidthMeasurer(f.name, 80);
  const ctx = canvasModule().createCanvas(1, 1).getContext('2d');
  ctx.font = `80px "${f.name}"`;
  const face = ctx.measureText('much token usage').width;
  assert.ok(Math.abs(measure('much token usage') - face) < 1, `measured ${measure('much token usage')} vs the face's own ${face}`);
});

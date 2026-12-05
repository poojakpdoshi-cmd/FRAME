import test from 'node:test';
import assert from 'node:assert/strict';
import { planRestore } from '../src/restore.ts';

const full = { filters: new Set(['deblock', 'hqdn3d', 'libplacebo', 'cas']) };
test('restore plan: low-res portrait is upscaled once on the GPU, deblocked before scaling, sharpened after', () => {
  const p = planRestore(full, { w: 478, h: 850 });
  assert.equal(p.outH, 1700);
  assert.equal(p.outW % 2, 0);
  assert.equal(p.scaler, 'libplacebo');
  const f = p.filter;
  assert.ok(f.indexOf('deblock') < f.indexOf('libplacebo') && f.indexOf('libplacebo') < f.indexOf('cas'));
  assert.deepEqual(p.pre, ['-init_hw_device', 'vulkan=vk', '-filter_hw_device', 'vk']);
});
test('restore plan: falls back to lanczos without libplacebo, never shrinks, honours flip and strength 0', () => {
  const p = planRestore({ filters: new Set(['cas']) }, { w: 1080, h: 1920 }, { flip: true, strength: 0 });
  assert.equal(p.scaler, 'lanczos');
  assert.equal(p.outH, 1920);
  assert.ok(p.filter.startsWith('hflip'));
  assert.ok(!p.filter.includes('cas') && !p.filter.includes('deblock'));
  assert.deepEqual(p.pre, []);
});

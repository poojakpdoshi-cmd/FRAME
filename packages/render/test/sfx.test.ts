import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { measureSfx, SFX, SFX_KINDS, sfxFile } from '../src/sfx.ts';

const dir = mkdtempSync(path.join(os.tmpdir(), 'frame-sfx-test-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('every kind has a description, a duration and three layered variants', () => {
  assert.ok(SFX_KINDS.length >= 18);
  for (const k of SFX_KINDS) {
    const d = SFX[k]!;
    assert.ok(d.desc.length > 10 && d.dur > 0, k);
    assert.equal(d.variants.length, 3, k);
    for (const g of d.variants) assert.match(g, /\[out\]$/, k);
  }
});

for (const kind of SFX_KINDS) {
  test(`sfx ${kind}: peak, length and body of all variants`, async () => {
    const def = SFX[kind]!;
    const bytes: Buffer[] = [];
    for (let v = 0; v < def.variants.length; v++) {
      const file = await sfxFile(dir, kind, v);
      assert.match(path.basename(file), new RegExp(`^${kind}-[0-9a-f]{8}\\.wav$`));
      const m = await measureSfx(file);
      assert.ok(m.peakDb >= -1.6 && m.peakDb <= -0.4, `${kind}#${v} peak ${m.peakDb}`);
      assert.ok(m.dur >= def.dur * 0.8 && m.dur <= def.dur * 1.25, `${kind}#${v} dur ${m.dur} vs ${def.dur}`);
      assert.ok(m.peakDb - m.rmsDb >= 3, `${kind}#${v} crest ${m.peakDb - m.rmsDb}`);
      assert.ok(m.rmsDb > -50, `${kind}#${v} rms ${m.rmsDb}`);
      bytes.push(readFileSync(file));
    }
    assert.ok(!bytes[0]!.equals(bytes[1]!) && !bytes[1]!.equals(bytes[2]!) && !bytes[0]!.equals(bytes[2]!), `${kind} variants differ`);
    // variant index wraps modulo the variant count
    assert.equal(await sfxFile(dir, kind, 3), await sfxFile(dir, kind, 0));
  });
}

test('a second call returns the cached file without regenerating', async () => {
  const a = await sfxFile(dir, 'pop', 1);
  const t0 = statSync(a).mtimeMs;
  const b = await sfxFile(dir, 'pop', 1);
  assert.equal(b, a);
  assert.equal(statSync(b).mtimeMs, t0);
});

test('unknown kinds are rejected', async () => {
  await assert.rejects(() => sfxFile(dir, 'nope'), /unknown sfx/);
});

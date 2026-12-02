import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import {
  PREFERENCE_DOMAINS,
  loadPreferenceStore,
  recordPreferenceDecisions,
  updatePreferences,
  revertPreferences,
  resetPreferences,
  applyActivePreferencesToConstraints,
} from '../src/preferences.ts';

test('preferences: 9 domains, single-production non-promotion, multi-production learning, rejection override, and reversible edits', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-prefs-'));
  try {
    assert.equal(PREFERENCE_DOMAINS.length, 9);

    // 1. Single production approval creates pending candidates only — never auto-promotes to permanent defaults
    const r1 = await recordPreferenceDecisions(dir, {
      productionId: 'prod-1',
      decision: 'approve',
      entries: [
        { domain: 'typography', key: 'headFont', value: 'serif' },
        { domain: 'identity', key: 'accent', value: '#38BDF8' },
        { domain: 'restraint', key: 'minimal', value: true },
        { domain: 'music', key: 'sparseRestraint', value: true },
      ],
    });
    assert.equal(r1.promoted.length, 0);
    assert.equal(r1.pending.length, 4);
    assert.deepEqual(r1.store.active, {});
    const cBefore = applyActivePreferencesToConstraints(r1.store, {});
    assert.deepEqual(cBefore.applied, []);

    // 2. Second independent production confirmation promotes cleanly
    const r2 = await recordPreferenceDecisions(dir, {
      productionId: 'prod-2',
      decision: 'approve',
      entries: [
        { domain: 'typography', key: 'headFont', value: 'serif' },
        { domain: 'identity', key: 'accent', value: '#38BDF8' },
        { domain: 'restraint', key: 'minimal', value: true },
      ],
    });
    assert.equal(r2.promoted.length, 3);
    assert.equal(r2.store.active.typography?.headFont, 'serif');
    assert.equal(r2.store.active.identity?.accent, '#38BDF8');

    // Explicit caller constraints always win over active defaults
    const merged = applyActivePreferencesToConstraints(r2.store, { design: { profile: 'bold' } as never });
    assert.equal(merged.constraints.minimal, true);
    assert.equal(merged.constraints.design?.profile, 'bold');

    // 3. Rejecting an unwanted choice removes it from active and prevents silent re-promotion from unforced approvals
    const rej = await recordPreferenceDecisions(dir, {
      productionId: 'prod-3',
      decision: 'reject',
      entries: [{ domain: 'identity', key: 'accent', value: '#38BDF8', reason: 'too cool for warm studio shot' }],
    });
    assert.equal(rej.store.active.identity?.accent, undefined);
    assert.equal(rej.store.rejected.length, 1);

    // 4. Manual edit + reversible undo back to rev before reset
    const edited = await updatePreferences(dir, {
      patch: { captions: { style: 'clean', pos: 'lower' }, motion: { camera: 'motivated' } },
      note: 'user customized captions and camera',
    });
    assert.equal(edited.active.captions?.style, 'clean');
    const afterReset = await resetPreferences(dir);
    assert.deepEqual(afterReset.active, {});
    assert.equal(afterReset.rejected.length, 0);

    const restored = await revertPreferences(dir, { rev: edited.rev });
    assert.equal(restored.active.captions?.style, 'clean');
    assert.equal(restored.active.motion?.camera, 'motivated');
    const loaded = await loadPreferenceStore(dir);
    assert.equal(loaded.active.typography?.headFont, 'serif');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

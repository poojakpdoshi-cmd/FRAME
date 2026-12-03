import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import {
  PREFERENCE_DOMAINS,
  loadPreferenceStore,
  recordPreferenceDecisions,
  confirmHumanPreferences,
  updatePreferences,
  revertPreferences,
  resetPreferences,
  applyActivePreferencesToConstraints,
} from '../src/preferences.ts';

test('preferences: 9 domains, blocks autonomous promotion across multiple runs, enforces human-authenticated confirm/edit/revert', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'frame-prefs-'));
  try {
    assert.equal(PREFERENCE_DOMAINS.length, 9);

    // 1. Agent approvals record pending recommendations only — never auto-promote on run 1 or across multiple runs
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

    // 2. Second & third autonomous runs STILL stay pending agent-recommendations without active promotion
    const r2 = await recordPreferenceDecisions(dir, {
      productionId: 'prod-2',
      decision: 'approve',
      entries: [
        { domain: 'typography', key: 'headFont', value: 'serif' },
        { domain: 'identity', key: 'accent', value: '#38BDF8' },
        { domain: 'restraint', key: 'minimal', value: true },
      ],
    });
    assert.equal(r2.promoted.length, 0);
    assert.equal(r2.awaitingHumanConfirmation.length, 3);
    assert.deepEqual(r2.store.active, {});
    const cBefore = applyActivePreferencesToConstraints(r2.store, {});
    assert.deepEqual(cBefore.applied, []);

    // Even with humanConfirmed:true, an agent actor is rejected cleanly (prevents AI self-authorization)
    await assert.rejects(
      () => recordPreferenceDecisions(dir, {
        productionId: 'prod-2',
        decision: 'approve',
        entries: [{ domain: 'identity', key: 'accent', value: '#38BDF8' }],
        promote: true,
        humanConfirmed: true,
        actor: 'agent',
      }),
      /authenticated human/i,
    );
    await assert.rejects(
      () => updatePreferences(dir, { patch: { captions: { style: 'clean' } }, actor: 'agent', humanConfirmed: true }),
      /authenticated human/i,
    );

    // 3. Explicit authenticated human confirmation promotes ready recommendations into active defaults
    const conf = await confirmHumanPreferences(dir, {
      allReady: true,
      actor: 'human',
      humanConfirmed: true,
      method: 'cli',
      note: 'human operator confirmed ready defaults',
    });
    assert.equal(conf.promoted.length, 3);
    assert.equal(conf.store.active.typography?.headFont, 'serif');
    assert.equal(conf.store.active.identity?.accent, '#38BDF8');
    assert.ok((conf.store.humanDecisions?.length ?? 0) >= 1);

    // Explicit caller constraints always win over active defaults
    const merged = applyActivePreferencesToConstraints(conf.store, { design: { profile: 'bold' } as never });
    assert.equal(merged.constraints.minimal, true);
    assert.equal(merged.constraints.design?.profile, 'bold');

    // 4. Rejecting an unwanted choice removes it from active and prevents unconfirmed re-activation
    const rej = await recordPreferenceDecisions(dir, {
      productionId: 'prod-3',
      decision: 'reject',
      entries: [{ domain: 'identity', key: 'accent', value: '#38BDF8', reason: 'too cool for warm studio shot' }],
    });
    assert.equal(rej.store.active.identity?.accent, undefined);
    assert.equal(rej.store.rejected.length, 1);

    // 5. Authenticated human edit + reversible reset/revert
    const edited = await updatePreferences(dir, {
      patch: { captions: { style: 'clean', pos: 'lower' }, motion: { camera: 'motivated' } },
      note: 'user customized captions and camera',
      actor: 'human',
      humanConfirmed: true,
    });
    assert.equal(edited.active.captions?.style, 'clean');
    const afterReset = await resetPreferences(dir, { actor: 'human', humanConfirmed: true });
    assert.deepEqual(afterReset.active, {});
    assert.equal(afterReset.rejected.length, 0);

    const restored = await revertPreferences(dir, { rev: edited.rev, actor: 'human', humanConfirmed: true });
    assert.equal(restored.active.captions?.style, 'clean');
    assert.equal(restored.active.motion?.camera, 'motivated');
    const loaded = await loadPreferenceStore(dir);
    assert.equal(loaded.active.typography?.headFont, 'serif');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

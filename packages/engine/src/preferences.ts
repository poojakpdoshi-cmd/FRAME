/**
 * Phase 20 — Transparent, user-controlled creative preference learning & customization.
 *
 * Builds cleanly on top of FRAME's house profiles:
 *  - Covers 9 explicit editorial domains: typography, identity, captions, motion, rhythm,
 *    music, composition, restraint, and reference styling.
 *  - Learns from BOTH approved AND rejected creative decisions.
 *  - Never permanently promotes a preference from a single production unless explicitly
 *    edited/confirmed (`promote: true` or `updatePreferences`); automatic promotion requires
 *    `MIN_CONFIRMATIONS` (2) independent productions without rejection conflicts.
 *  - Every active setting, pending candidate, and rejection record stays inspectable,
 *    editable, and losslessly reversible via revision snapshots (`revertPreferences` / `resetPreferences`).
 *  - Zero telemetry or external uploads.
 */
import path from 'node:path';
import { assertSafeId, readJsonOr, writeJson, TmepError } from '../../core/src/index.ts';
import type { Constraints, CaptionConstraint } from '../../story/src/director.ts';

export const PREFERENCES_SCHEMA = 'frame.preferences/1';
export const MIN_CONFIRMATIONS = 2;

export const PREFERENCE_DOMAINS = [
  'typography',
  'identity',
  'captions',
  'motion',
  'rhythm',
  'music',
  'composition',
  'restraint',
  'reference',
] as const;
export type PreferenceDomain = (typeof PREFERENCE_DOMAINS)[number];

export interface PreferenceObservation {
  domain: PreferenceDomain;
  key: string;
  value: unknown;
  reason?: string;
}

export interface PreferenceCandidate {
  domain: PreferenceDomain;
  key: string;
  value: unknown;
  approvals: string[];
  rejections: string[];
  status: 'pending' | 'active' | 'rejected';
  updatedAt: string;
}

export interface RejectedPreference {
  domain: PreferenceDomain;
  key: string;
  value: unknown;
  reason?: string;
  productionId?: string;
  at: string;
}

export type ActivePreferences = Partial<Record<PreferenceDomain, Record<string, unknown>>>;

export interface PreferenceHistoryEntry {
  rev: number;
  at: string;
  event: string;
  active: ActivePreferences;
  rejected: RejectedPreference[];
}

export interface PreferenceStore {
  schema: typeof PREFERENCES_SCHEMA;
  name: string;
  updatedAt: string;
  rev: number;
  minConfirmations: number;
  active: ActivePreferences;
  candidates: PreferenceCandidate[];
  rejected: RejectedPreference[];
  history: PreferenceHistoryEntry[];
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const prefPath = (root: string, name = 'default') => {
  assertSafeId(name, 'preference profile name');
  return path.join(root, '.tmep', 'preferences', `${name}.json`);
};

function emptyStore(name: string): PreferenceStore {
  return {
    schema: PREFERENCES_SCHEMA,
    name,
    updatedAt: new Date().toISOString(),
    rev: 0,
    minConfirmations: MIN_CONFIRMATIONS,
    active: {},
    candidates: [],
    rejected: [],
    history: [],
  };
}

function pushHistory(store: PreferenceStore, event: string): void {
  store.rev += 1;
  store.updatedAt = new Date().toISOString();
  store.history.push({
    rev: store.rev,
    at: store.updatedAt,
    event,
    active: structuredClone(store.active),
    rejected: structuredClone(store.rejected),
  });
  if (store.history.length > 50) store.history = store.history.slice(-50);
}

export async function loadPreferenceStore(root: string, name = 'default'): Promise<PreferenceStore> {
  const loaded = await readJsonOr<PreferenceStore | undefined>(prefPath(root, name), undefined);
  return loaded && loaded.schema === PREFERENCES_SCHEMA ? loaded : emptyStore(name);
}

/** Record approved or rejected creative decisions cleanly. Single-production approvals stay `pending` until confirmed across `minConfirmations` productions unless `promote: true`. */
export async function recordPreferenceDecisions(
  root: string,
  inp: {
    name?: string;
    productionId: string;
    decision: 'approve' | 'reject';
    entries: PreferenceObservation[];
    promote?: boolean;
  },
): Promise<{
  store: PreferenceStore;
  promoted: PreferenceObservation[];
  pending: PreferenceObservation[];
  rejected: PreferenceObservation[];
}> {
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  const now = new Date().toISOString();
  const promoted: PreferenceObservation[] = [];
  const pending: PreferenceObservation[] = [];
  const rejectedOut: PreferenceObservation[] = [];

  for (const item of inp.entries) {
    if (!PREFERENCE_DOMAINS.includes(item.domain)) {
      throw new TmepError('E_INPUT', `unknown preference domain "${String(item.domain)}"`);
    }
    if (!item.key || item.value === undefined) continue;

    if (inp.decision === 'reject') {
      // Remove from active if matching this value
      const dom = store.active[item.domain];
      if (dom && sameValue(dom[item.key], item.value)) {
        delete dom[item.key];
        if (!Object.keys(dom).length) delete store.active[item.domain];
      }
      // Update or add candidate rejection state
      for (const c of store.candidates) {
        if (c.domain === item.domain && c.key === item.key && sameValue(c.value, item.value)) {
          if (!c.rejections.includes(inp.productionId)) c.rejections.push(inp.productionId);
          c.status = 'rejected';
          c.updatedAt = now;
        }
      }
      const alreadyRej = store.rejected.some((r) => r.domain === item.domain && r.key === item.key && sameValue(r.value, item.value));
      if (!alreadyRej) {
        store.rejected.push({
          domain: item.domain,
          key: item.key,
          value: item.value,
          ...(item.reason && { reason: item.reason }),
          productionId: inp.productionId,
          at: now,
        });
      }
      rejectedOut.push(item);
      continue;
    }

    // decision === 'approve'
    // Respect explicit prior rejections unless explicitly promoted by the user
    const priorRejected = store.rejected.some((r) => r.domain === item.domain && r.key === item.key && sameValue(r.value, item.value));
    if (priorRejected && !inp.promote) {
      pending.push(item);
      continue;
    }
    if (priorRejected && inp.promote) {
      store.rejected = store.rejected.filter((r) => !(r.domain === item.domain && r.key === item.key && sameValue(r.value, item.value)));
    }

    let cand = store.candidates.find((c) => c.domain === item.domain && c.key === item.key && sameValue(c.value, item.value));
    if (!cand) {
      cand = {
        domain: item.domain,
        key: item.key,
        value: item.value,
        approvals: [inp.productionId],
        rejections: [],
        status: 'pending',
        updatedAt: now,
      };
      store.candidates.push(cand);
    } else {
      if (!cand.approvals.includes(inp.productionId)) cand.approvals.push(inp.productionId);
      cand.updatedAt = now;
    }

    if (inp.promote || cand.approvals.length >= store.minConfirmations) {
      cand.status = 'active';
      const dom = (store.active[item.domain] ??= {});
      dom[item.key] = item.value;
      promoted.push(item);
    } else {
      pending.push(item);
    }
  }

  pushHistory(
    store,
    `${inp.decision} (${inp.productionId}): ${promoted.length} promoted, ${pending.length} pending, ${rejectedOut.length} rejected`,
  );
  await writeJson(prefPath(root, name), store, false);
  return { store, promoted, pending, rejected: rejectedOut };
}

/** Directly edit active preferences (always creates a reversible history checkpoint). */
export async function updatePreferences(
  root: string,
  inp: { name?: string; patch: ActivePreferences; note?: string },
): Promise<PreferenceStore> {
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  for (const [rawDomain, fields] of Object.entries(inp.patch)) {
    const domain = rawDomain as PreferenceDomain;
    if (!PREFERENCE_DOMAINS.includes(domain)) {
      throw new TmepError('E_INPUT', `unknown preference domain "${rawDomain}"`, `valid domains: ${PREFERENCE_DOMAINS.join(', ')}`);
    }
    if (!fields || typeof fields !== 'object') continue;
    const target = (store.active[domain] ??= {});
    for (const [k, v] of Object.entries(fields)) {
      if (v === null || v === undefined) delete target[k];
      else {
        target[k] = v;
        // Clear matching prior rejection since user explicitly set this preference
        store.rejected = store.rejected.filter((r) => !(r.domain === domain && r.key === k && sameValue(r.value, v)));
      }
    }
    if (!Object.keys(target).length) delete store.active[domain];
  }
  pushHistory(store, inp.note ?? `manual edit (${Object.keys(inp.patch).join(', ')})`);
  await writeJson(prefPath(root, name), store, false);
  return store;
}

/** Revert active + rejected preferences to a specific prior revision or `steps` back. */
export async function revertPreferences(
  root: string,
  inp: { name?: string; rev?: number; steps?: number },
): Promise<PreferenceStore> {
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  if (!store.history.length) throw new TmepError('E_STATE', `preference profile "${name}" has no prior revisions to revert to`);
  let snap: PreferenceHistoryEntry | undefined;
  if (inp.rev !== undefined) {
    snap = store.history.find((h) => h.rev === inp.rev);
  } else {
    const back = Math.max(1, inp.steps ?? 1);
    const idx = Math.max(0, store.history.length - 1 - back);
    snap = store.history[idx];
  }
  if (!snap) throw new TmepError('E_NOT_FOUND', `preference revision ${inp.rev} not found`);
  store.active = structuredClone(snap.active);
  store.rejected = structuredClone(snap.rejected);
  pushHistory(store, `reverted to pref rev ${snap.rev}`);
  await writeJson(prefPath(root, name), store, false);
  return store;
}

/** Reset active preferences and rejections cleanly (preserving history so reset itself can be undone). */
export async function resetPreferences(root: string, name = 'default'): Promise<PreferenceStore> {
  const store = await loadPreferenceStore(root, name);
  store.active = {};
  store.candidates = [];
  store.rejected = [];
  pushHistory(store, 'reset preferences');
  await writeJson(prefPath(root, name), store, false);
  return store;
}

/** Extract preference signals across the 9 domains from a completed/reviewed production without mutating active state. */
export function extractPreferenceSignals(pr: {
  genre: string;
  constraints: Constraints;
  style?: { head?: string; body?: string; palette?: { accent?: string; accent2?: string; panel?: string } };
  reference?: string;
  direction?: { structure?: unknown; camera?: unknown; captions?: Record<string, unknown>; music?: Record<string, unknown>; beats?: { kind: string; layout?: string }[] };
  strategy?: {
    captions?: { burn?: boolean; style?: string; position?: string };
    zooms?: { allowed?: boolean; perMinute?: number };
    pacing?: { removePausesOver?: number; padding?: number; preset?: string };
    design?: { profile?: string; accent?: string; accent2?: string; panel?: string; headFamily?: string; bodyFamily?: string; textMotion?: string };
    minimal?: boolean;
    music?: { track?: string; duck?: boolean };
  };
}): PreferenceObservation[] {
  const out: PreferenceObservation[] = [];
  const d = pr.strategy?.design;
  const st = pr.style;
  if (d?.headFamily ?? st?.head) out.push({ domain: 'typography', key: 'headFont', value: d?.headFamily ?? st?.head });
  if (d?.bodyFamily ?? st?.body) out.push({ domain: 'typography', key: 'bodyFont', value: d?.bodyFamily ?? st?.body });
  if (d?.profile) out.push({ domain: 'identity', key: 'profile', value: d.profile });
  if (d?.accent ?? st?.palette?.accent) out.push({ domain: 'identity', key: 'accent', value: d?.accent ?? st?.palette?.accent });
  if (d?.panel ?? st?.palette?.panel) out.push({ domain: 'identity', key: 'panel', value: d?.panel ?? st?.palette?.panel });

  const cap = pr.strategy?.captions;
  if (cap?.style) out.push({ domain: 'captions', key: 'style', value: cap.style });
  if (cap?.position) out.push({ domain: 'captions', key: 'pos', value: cap.position });
  if (pr.direction?.captions?.engine) out.push({ domain: 'captions', key: 'engine', value: pr.direction.captions.engine });
  if (pr.direction?.captions?.motion) out.push({ domain: 'captions', key: 'motion', value: pr.direction.captions.motion });

  if (d?.textMotion) out.push({ domain: 'motion', key: 'textMotion', value: d.textMotion });
  if (pr.constraints.camera) out.push({ domain: 'motion', key: 'camera', value: pr.constraints.camera });
  if (pr.strategy?.zooms?.allowed !== undefined) out.push({ domain: 'motion', key: 'zooms', value: pr.strategy.zooms.allowed });

  if (pr.strategy?.pacing?.removePausesOver !== undefined) out.push({ domain: 'rhythm', key: 'pauseThreshold', value: pr.strategy.pacing.removePausesOver });
  if (pr.constraints.order) out.push({ domain: 'rhythm', key: 'order', value: pr.constraints.order });

  if (typeof pr.constraints.music === 'string') out.push({ domain: 'music', key: 'track', value: pr.constraints.music });
  else if (pr.constraints.music === false) out.push({ domain: 'music', key: 'sparseRestraint', value: true });

  const layouts = [...new Set((pr.direction?.beats ?? []).map((b) => b.layout).filter((x): x is string => !!x))];
  if (layouts.length) out.push({ domain: 'composition', key: 'preferredLayouts', value: layouts.slice(0, 4) });
  if (pr.constraints.design?.plate) out.push({ domain: 'composition', key: 'plate', value: pr.constraints.design.plate });
  if (pr.constraints.design?.rule) out.push({ domain: 'composition', key: 'rule', value: pr.constraints.design.rule });

  if (pr.constraints.minimal !== undefined) out.push({ domain: 'restraint', key: 'minimal', value: pr.constraints.minimal });
  if (pr.constraints.sfx !== undefined) out.push({ domain: 'restraint', key: 'sfx', value: pr.constraints.sfx });

  if (pr.reference) {
    out.push({ domain: 'reference', key: 'asset', value: pr.reference });
    if (pr.constraints.allowLook !== undefined) out.push({ domain: 'reference', key: 'allowLook', value: pr.constraints.allowLook });
  }
  return out;
}

/** Merge ONLY confirmed `active` preferences onto `constraints` without overriding explicit caller choices. */
export function applyActivePreferencesToConstraints(
  store: PreferenceStore,
  current: Constraints,
): { constraints: Constraints; applied: string[] } {
  const next: Constraints = { ...current };
  const applied: string[] = [];
  const a = store.active;
  if (!Object.keys(a).length) return { constraints: next, applied };

  // Identity + Typography -> design override
  const designObj: Record<string, unknown> = { ...(next.design ?? {}) };
  if (a.identity?.profile && designObj.profile === undefined) { designObj.profile = a.identity.profile; applied.push('identity.profile'); }
  if (a.identity?.accent && designObj.accent === undefined) { designObj.accent = a.identity.accent; applied.push('identity.accent'); }
  if (a.identity?.panel && designObj.panel === undefined) { designObj.panel = a.identity.panel; applied.push('identity.panel'); }
  if (a.composition?.plate && designObj.plate === undefined) { designObj.plate = a.composition.plate; applied.push('composition.plate'); }
  if (a.composition?.rule && designObj.rule === undefined) { designObj.rule = a.composition.rule; applied.push('composition.rule'); }
  if (a.typography?.headFont || a.typography?.bodyFont) {
    const fonts = { ...(designObj.fonts as Record<string, unknown> | undefined) };
    if (a.typography.headFont && !fonts.head) { fonts.head = a.typography.headFont; applied.push('typography.headFont'); }
    if (a.typography.bodyFont && !fonts.body) { fonts.body = a.typography.bodyFont; applied.push('typography.bodyFont'); }
    if (Object.keys(fonts).length) designObj.fonts = fonts;
  }
  if (Object.keys(designObj).length && !next.design) next.design = designObj as Constraints['design'];

  if (a.captions && next.captions === undefined) {
    const cObj: Exclude<CaptionConstraint, boolean> = {};
    if (typeof a.captions.style === 'string') cObj.style = a.captions.style as never;
    if (typeof a.captions.pos === 'string') cObj.pos = a.captions.pos as never;
    if (typeof a.captions.font === 'string') cObj.font = a.captions.font;
    if (typeof a.captions.accent === 'string') cObj.accent = a.captions.accent;
    if (typeof a.captions.burn === 'boolean') cObj.burn = a.captions.burn;
    if (Object.keys(cObj).length) { next.captions = cObj; applied.push('captions'); }
  }
  if (a.motion) {
    if (typeof a.motion.camera === 'string' && next.camera === undefined) { next.camera = a.motion.camera as never; applied.push('motion.camera'); }
    if (typeof a.motion.zooms === 'boolean' && next.zooms === undefined) { next.zooms = a.motion.zooms; applied.push('motion.zooms'); }
    if (typeof a.motion.maxEffectsPerMinute === 'number' && next.maxEffectsPerMinute === undefined) { next.maxEffectsPerMinute = a.motion.maxEffectsPerMinute; applied.push('motion.maxEffectsPerMinute'); }
  }
  if (a.rhythm?.order && next.order === undefined) { next.order = a.rhythm.order as never; applied.push('rhythm.order'); }
  if (a.music && next.music === undefined) {
    if (a.music.sparseRestraint === true) { next.music = false; applied.push('music.sparseRestraint'); }
    else if (typeof a.music.track === 'string') { next.music = a.music.track; applied.push('music.track'); }
  }
  if (a.restraint) {
    if (typeof a.restraint.minimal === 'boolean' && next.minimal === undefined) { next.minimal = a.restraint.minimal; applied.push('restraint.minimal'); }
    if (typeof a.restraint.sfx === 'boolean' && next.sfx === undefined) { next.sfx = a.restraint.sfx; applied.push('restraint.sfx'); }
  }
  if (a.reference?.allowLook !== undefined && next.allowLook === undefined) {
    next.allowLook = Boolean(a.reference.allowLook);
    applied.push('reference.allowLook');
  }
  return { constraints: next, applied };
}

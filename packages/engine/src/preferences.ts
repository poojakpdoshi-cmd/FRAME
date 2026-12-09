/**
 * Phase 20 — Transparent, human-governed creative preference learning & customization.
 *
 * Builds cleanly on top of FRAME's house profiles:
 *  - Covers 9 explicit editorial domains: typography, identity, captions, motion, rhythm,
 *    music, composition, restraint, and reference styling.
 *  - Strictly separates autonomous agent recommendations from authenticated human decisions.
 *  - NEVER auto-promotes agent recommendations into permanent active defaults — even after multiple
 *    autonomous runs reaching `MIN_CONFIRMATIONS`. Active preference mutation, promotion, direct
 *    updates, reverts, resets, and quarantine restoration require `actor: 'human'` + `humanConfirmed: true`
 *    (e.g. CLI operator approval outside MCP tool calls).
 *  - Every active setting, pending recommendation, rejection record, and human decision stays inspectable,
 *    editable, and losslessly reversible via revision snapshots.
 */
import path from 'node:path';
import { assertSafeId, readJsonOr, writeJson, FrameError } from '../../core/src/index.ts';
import type { Constraints, CaptionConstraint } from '../../story/src/director.ts';

export const PREFERENCES_SCHEMA = 'frame.preferences/1';
export const MIN_CONFIRMATIONS = 2;
export type PreferenceActor = 'agent' | 'human';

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
  origin?: 'agent-recommendation' | 'human-decision';
  readyForHumanReview?: boolean;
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

export interface HumanPreferenceDecision {
  id: string;
  at: string;
  method: 'cli' | 'api-human';
  keys: string[];
  productionId?: string;
  note?: string;
}

export type ActivePreferences = Partial<Record<PreferenceDomain, Record<string, unknown>>>;

export interface PreferenceHistoryEntry {
  rev: number;
  at: string;
  event: string;
  active: ActivePreferences;
  rejected: RejectedPreference[];
}

export interface QuarantinedPreferencesBatch {
  id: string;
  productionId: string;
  at: string;
  reason: string;
  entries: PreferenceCandidate[];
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
  humanDecisions?: HumanPreferenceDecision[];
  quarantined?: QuarantinedPreferencesBatch[];
  history: PreferenceHistoryEntry[];
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const prefPath = (root: string, name = 'default') => {
  assertSafeId(name, 'preference profile name');
  return path.join(root, '.tmep', 'preferences', `${name}.json`);
};

function assertHumanAuthority(actor: PreferenceActor | undefined, humanConfirmed: boolean | undefined, actionDesc: string): void {
  if (actor !== 'human' || humanConfirmed !== true) {
    throw new FrameError(
      'E_SECURITY',
      `${actionDesc} requires an authenticated human confirmation from a trusted host session; autonomous agents cannot self-confirm preference promotion or alter active defaults`,
      'inspect pending recommendations first; a trusted human session must supply confirmation. Shell access and --yes alone do not establish identity',
    );
  }
}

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
    humanDecisions: [],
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

/**
 * Record creative preference decisions.
 * Agent approvals ONLY create or reinforce pending `agent-recommendation` candidates (even across multiple runs).
 * Promoting any preference to `active` requires explicit authenticated `actor: 'human'` + `humanConfirmed: true`.
 */
export async function recordPreferenceDecisions(
  root: string,
  inp: {
    name?: string;
    productionId: string;
    decision: 'approve' | 'reject';
    entries: PreferenceObservation[];
    promote?: boolean;
    humanConfirmed?: boolean;
    actor?: PreferenceActor;
    method?: 'cli' | 'api-human';
  },
): Promise<{
  store: PreferenceStore;
  promoted: PreferenceObservation[];
  pending: PreferenceObservation[];
  awaitingHumanConfirmation: PreferenceObservation[];
  rejected: PreferenceObservation[];
}> {
  const actor: PreferenceActor = inp.actor ?? 'agent';
  if (inp.promote || inp.humanConfirmed) {
    assertHumanAuthority(actor, inp.humanConfirmed, 'preference promotion');
  }
  const canPromote = Boolean(inp.promote && actor === 'human' && inp.humanConfirmed === true);
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  const now = new Date().toISOString();
  const promoted: PreferenceObservation[] = [];
  const pending: PreferenceObservation[] = [];
  const awaitingHumanConfirmation: PreferenceObservation[] = [];
  const rejectedOut: PreferenceObservation[] = [];

  for (const item of inp.entries) {
    if (!PREFERENCE_DOMAINS.includes(item.domain)) {
      throw new FrameError('E_INPUT', `unknown preference domain "${String(item.domain)}"`);
    }
    if (!item.key || item.value === undefined) continue;

    if (inp.decision === 'reject') {
      const dom = store.active[item.domain];
      if (dom && sameValue(dom[item.key], item.value)) {
        delete dom[item.key];
        if (!Object.keys(dom).length) delete store.active[item.domain];
      }
      for (const c of store.candidates) {
        if (c.domain === item.domain && c.key === item.key && sameValue(c.value, item.value)) {
          if (!c.rejections.includes(inp.productionId)) c.rejections.push(inp.productionId);
          c.status = 'rejected';
          c.readyForHumanReview = false;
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
    const priorRejected = store.rejected.some((r) => r.domain === item.domain && r.key === item.key && sameValue(r.value, item.value));
    if (priorRejected && !canPromote) {
      pending.push(item);
      continue;
    }
    if (priorRejected && canPromote) {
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
        origin: canPromote ? 'human-decision' : 'agent-recommendation',
        readyForHumanReview: false,
        updatedAt: now,
      };
      store.candidates.push(cand);
    } else {
      if (!cand.approvals.includes(inp.productionId)) cand.approvals.push(inp.productionId);
      if (cand.status !== 'active') cand.origin = canPromote ? 'human-decision' : (cand.origin ?? 'agent-recommendation');
      cand.updatedAt = now;
    }

    if (canPromote) {
      cand.status = 'active';
      cand.origin = 'human-decision';
      cand.readyForHumanReview = false;
      const dom = (store.active[item.domain] ??= {});
      dom[item.key] = item.value;
      promoted.push(item);
    } else {
      cand.status = cand.status === 'active' && actor === 'human' ? 'active' : 'pending';
      cand.origin = 'agent-recommendation';
      cand.readyForHumanReview = cand.approvals.length >= store.minConfirmations;
      pending.push(item);
      if (cand.readyForHumanReview) awaitingHumanConfirmation.push(item);
    }
  }

  if (canPromote && promoted.length) {
    store.humanDecisions = [
      ...(store.humanDecisions ?? []),
      {
        id: `hd-${Date.now().toString(36)}`,
        at: now,
        method: inp.method ?? 'api-human',
        keys: promoted.map((x) => `${x.domain}.${x.key}`),
        productionId: inp.productionId,
        note: 'authenticated human promotion',
      },
    ].slice(-50);
  }

  pushHistory(
    store,
    `${inp.decision} (${inp.productionId}, ${actor}): ${promoted.length} promoted, ${pending.length} pending, ${rejectedOut.length} rejected`,
  );
  await writeJson(prefPath(root, name), store, false);
  return { store, promoted, pending, awaitingHumanConfirmation, rejected: rejectedOut };
}

/** Explicitly confirm and promote pending agent recommendations under authenticated human authority. */
export async function confirmHumanPreferences(
  root: string,
  inp: {
    name?: string;
    entries?: { domain: PreferenceDomain; key: string }[];
    productionId?: string;
    allReady?: boolean;
    actor?: PreferenceActor;
    humanConfirmed?: boolean;
    method?: 'cli' | 'api-human';
    note?: string;
  },
): Promise<{ store: PreferenceStore; promoted: PreferenceCandidate[] }> {
  assertHumanAuthority(inp.actor, inp.humanConfirmed, 'confirming recommended preferences');
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  const now = new Date().toISOString();
  const promoted: PreferenceCandidate[] = [];
  for (const cand of store.candidates) {
    if (cand.status !== 'pending') continue;
    const matchEntry = inp.entries?.some((e) => e.domain === cand.domain && e.key === cand.key);
    const matchProd = inp.productionId ? cand.approvals.includes(inp.productionId) : false;
    const matchReady = inp.allReady && cand.approvals.length >= store.minConfirmations;
    if (!matchEntry && !matchProd && !matchReady) continue;
    cand.status = 'active';
    cand.origin = 'human-decision';
    cand.readyForHumanReview = false;
    cand.updatedAt = now;
    const dom = (store.active[cand.domain] ??= {});
    dom[cand.key] = cand.value;
    store.rejected = store.rejected.filter((r) => !(r.domain === cand.domain && r.key === cand.key && sameValue(r.value, cand.value)));
    promoted.push(cand);
  }
  if (!promoted.length) {
    throw new FrameError('E_NOT_FOUND', 'no matching pending recommendation found to confirm');
  }
  store.humanDecisions = [
    ...(store.humanDecisions ?? []),
    {
      id: `hd-${Date.now().toString(36)}`,
      at: now,
      method: inp.method ?? 'cli',
      keys: promoted.map((x) => `${x.domain}.${x.key}`),
      ...(inp.productionId && { productionId: inp.productionId }),
      ...(inp.note && { note: inp.note }),
    },
  ].slice(-50);
  pushHistory(store, `human confirmed ${promoted.length} recommendation(s)`);
  await writeJson(prefPath(root, name), store, false);
  return { store, promoted };
}

/** Directly edit active preferences (requires authenticated human authority; creates a reversible checkpoint). */
export async function updatePreferences(
  root: string,
  inp: { name?: string; patch: ActivePreferences; note?: string; actor?: PreferenceActor; humanConfirmed?: boolean; method?: 'cli' | 'api-human' },
): Promise<PreferenceStore> {
  assertHumanAuthority(inp.actor, inp.humanConfirmed, 'updating active preferences');
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  const changedKeys: string[] = [];
  for (const [rawDomain, fields] of Object.entries(inp.patch)) {
    const domain = rawDomain as PreferenceDomain;
    if (!PREFERENCE_DOMAINS.includes(domain)) {
      throw new FrameError('E_INPUT', `unknown preference domain "${rawDomain}"`, `valid domains: ${PREFERENCE_DOMAINS.join(', ')}`);
    }
    if (!fields || typeof fields !== 'object') continue;
    const target = (store.active[domain] ??= {});
    for (const [k, v] of Object.entries(fields)) {
      changedKeys.push(`${domain}.${k}`);
      if (v === null || v === undefined) delete target[k];
      else {
        target[k] = v;
        store.rejected = store.rejected.filter((r) => !(r.domain === domain && r.key === k && sameValue(r.value, v)));
      }
    }
    if (!Object.keys(target).length) delete store.active[domain];
  }
  store.humanDecisions = [
    ...(store.humanDecisions ?? []),
    { id: `hd-${Date.now().toString(36)}`, at: new Date().toISOString(), method: inp.method ?? 'api-human', keys: changedKeys, ...(inp.note && { note: inp.note }) },
  ].slice(-50);
  pushHistory(store, inp.note ?? `human edit (${Object.keys(inp.patch).join(', ')})`);
  await writeJson(prefPath(root, name), store, false);
  return store;
}

/** Revert active + rejected preferences to a specific prior revision or `steps` back. */
export async function revertPreferences(
  root: string,
  inp: { name?: string; rev?: number; steps?: number; actor?: PreferenceActor; humanConfirmed?: boolean },
): Promise<PreferenceStore> {
  assertHumanAuthority(inp.actor, inp.humanConfirmed, 'reverting preferences');
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  if (!store.history.length) throw new FrameError('E_STATE', `preference profile "${name}" has no prior revisions to revert to`);
  let snap: PreferenceHistoryEntry | undefined;
  if (inp.rev !== undefined) {
    snap = store.history.find((h) => h.rev === inp.rev);
  } else {
    const back = Math.max(1, inp.steps ?? 1);
    const idx = Math.max(0, store.history.length - 1 - back);
    snap = store.history[idx];
  }
  if (!snap) throw new FrameError('E_NOT_FOUND', `preference revision ${inp.rev} not found`);
  store.active = structuredClone(snap.active);
  store.rejected = structuredClone(snap.rejected);
  pushHistory(store, `reverted to pref rev ${snap.rev}`);
  await writeJson(prefPath(root, name), store, false);
  return store;
}

/** Reset active preferences and rejections cleanly (preserving history so reset itself can be undone). */
export async function resetPreferences(
  root: string,
  nameOrInp: string | { name?: string; actor?: PreferenceActor; humanConfirmed?: boolean } = 'default',
): Promise<PreferenceStore> {
  const opts = typeof nameOrInp === 'string' ? { name: nameOrInp } : nameOrInp;
  assertHumanAuthority(opts.actor, opts.humanConfirmed, 'resetting preferences');
  const name = opts.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  store.active = {};
  store.candidates = [];
  store.rejected = [];
  pushHistory(store, 'reset preferences');
  await writeJson(prefPath(root, name), store, false);
  return store;
}

/**
 * Reversibly quarantine active preferences whose candidate approvals came solely from an unconfirmed
 * or rejected production (e.g. an autonomous agent bypassing minConfirmations). Restores previous active
 * cleanliness while keeping the quarantined snapshot inside `store.quarantined` and `store.history`.
 */
export async function quarantinePreferences(
  root: string,
  inp: { name?: string; productionId: string; reason?: string },
): Promise<{ store: PreferenceStore; quarantinedCount: number; batchId: string }> {
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  const now = new Date().toISOString();
  const reason = inp.reason ?? `quarantined unconfirmed promotion from ${inp.productionId}`;
  const moved: PreferenceCandidate[] = [];
  for (const cand of store.candidates) {
    const soleSource = cand.approvals.includes(inp.productionId) && cand.approvals.length < store.minConfirmations;
    const onlyProd = cand.approvals.length === 1 && cand.approvals[0] === inp.productionId;
    if (!soleSource && !onlyProd) continue;
    const dom = store.active[cand.domain];
    if (dom && sameValue(dom[cand.key], cand.value)) {
      delete dom[cand.key];
      if (!Object.keys(dom).length) delete store.active[cand.domain];
    }
    moved.push(structuredClone(cand));
    if (cand.status === 'active') cand.status = 'pending';
    cand.updatedAt = now;
  }
  const batchId = `q-${Date.now().toString(36)}`;
  if (moved.length) {
    store.quarantined = [
      ...(store.quarantined ?? []),
      { id: batchId, productionId: inp.productionId, at: now, reason, entries: moved },
    ].slice(-20);
    pushHistory(store, `quarantined ${moved.length} setting(s) from ${inp.productionId}: ${reason}`);
    await writeJson(prefPath(root, name), store, false);
  }
  return { store, quarantinedCount: moved.length, batchId };
}

/** Restore a previously quarantined preference batch (authenticated human confirmation required). */
export async function restoreQuarantinedPreferences(
  root: string,
  inp: { name?: string; batchId?: string; humanConfirmed?: boolean; actor?: PreferenceActor; method?: 'cli' | 'api-human' },
): Promise<{ store: PreferenceStore; restoredCount: number }> {
  assertHumanAuthority(inp.actor, inp.humanConfirmed, 'restoring quarantined preferences');
  const name = inp.name ?? 'default';
  const store = await loadPreferenceStore(root, name);
  const qList = store.quarantined ?? [];
  const batch = inp.batchId ? qList.find((b) => b.id === inp.batchId) : qList.at(-1);
  if (!batch) throw new FrameError('E_NOT_FOUND', `quarantined batch ${inp.batchId ?? '(latest)'} not found`);
  for (const item of batch.entries) {
    const dom = (store.active[item.domain] ??= {});
    dom[item.key] = item.value;
    const cand = store.candidates.find((c) => c.domain === item.domain && c.key === item.key && sameValue(c.value, item.value));
    if (cand) {
      cand.status = 'active';
      cand.origin = 'human-decision';
      cand.readyForHumanReview = false;
    }
  }
  store.quarantined = qList.filter((b) => b.id !== batch.id);
  store.humanDecisions = [
    ...(store.humanDecisions ?? []),
    { id: `hd-${Date.now().toString(36)}`, at: new Date().toISOString(), method: inp.method ?? 'api-human', keys: batch.entries.map((e) => `${e.domain}.${e.key}`), productionId: batch.productionId, note: `restored quarantine batch ${batch.id}` },
  ].slice(-50);
  pushHistory(store, `human restored quarantined batch ${batch.id} (${batch.entries.length} entries)`);
  await writeJson(prefPath(root, name), store, false);
  return { store, restoredCount: batch.entries.length };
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

/**
 * Semantic product demonstration briefs (`frame.demo/1`, audit #3/#24).
 *
 * A director describes WHAT to show, step by step, in product terms ("click the button named Export", "type
 * hello@example.com into the Email box", "the page then shows Report ready"), and WHEN (the spoken phrase each step
 * belongs to). The brief compiles to:
 *  1. a browser capture of the REAL interface on an authorized host (SSRF guard, redaction applied before every
 *     recorded frame), with each step's hold timed to the gap between its spoken anchors, so the recording is
 *     choreographed to the speech; every step's target must be found and its expected state observed;
 *  2. a presentation beat (ui_demo: cursor travelling between the measured element centres, tap ripples, speech-synced
 *     callouts, optional spotlight/zoom focus) whose scene starts `lead` seconds before the first spoken step.
 * Nothing is drawn that the capture did not show: an unverified step fails the brief instead of being faked.
 */
import { FrameError } from '../../core/src/index.ts';
import { checkCaptureUrl, type Capture, type CaptureExpect, type CaptureOptions, type CaptureStep, type CaptureTarget } from '../../media/src/capture.ts';

export const DEMO_SCHEMA = 'frame.demo/1';
export interface DemoStep {
  do: 'click' | 'type' | 'hover' | 'scroll' | 'wait';
  target?: CaptureTarget;
  /** Text to type (type) or pixels to scroll (scroll). */
  value?: string;
  /** State the interface must reach after the step (verified on the page; required for click and type). */
  expect?: CaptureExpect;
  /** When the step happens: "@spoken phrase" | "w:N" | timeline seconds. Defaults to 1.6 s after the previous step. */
  say?: string | number;
  /** Callout shown at the step (≤ 40 characters). */
  callout?: string;
}
export interface DemoBrief {
  schema?: typeof DEMO_SCHEMA;
  url: string;
  title?: string;
  steps: DemoStep[];
  /** Seconds the cursor travels before the first step (0.4–2, default 0.8); seconds held after the last (default 1.2). */
  lead?: number; tail?: number;
  focus?: 'none' | 'spotlight' | 'zoom';
  viewport?: { w: number; h: number };
  /** CSS selectors redacted in every recorded frame (added to the production's capture redaction). */
  redact?: string[];
}

const plainText = (v: unknown, max: number) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f]/.test(v);

/** Validate an untrusted brief against the capture authorization. Throws E_INPUT / E_SECURITY with the reason. */
export function validateDemoBrief(raw: unknown, hosts: string[]): DemoBrief {
  const b = raw as DemoBrief;
  if (!b || typeof b !== 'object' || typeof b.url !== 'string' || !Array.isArray(b.steps)) throw new FrameError('E_INPUT', 'demo brief needs url and steps:[...]', `schema ${DEMO_SCHEMA}: {url, steps:[{do, target:{text|role|selector}, value?, expect:{text|selector|url}, say:"@phrase", callout?}]}`);
  if (b.schema !== undefined && b.schema !== DEMO_SCHEMA) throw new FrameError('E_INPUT', `demo schema must be ${DEMO_SCHEMA}`);
  checkCaptureUrl(b.url, hosts);
  if (!b.steps.length || b.steps.length > 12) throw new FrameError('E_INPUT', 'a demo has 1–12 steps');
  b.steps.forEach((st, i) => {
    if (!['click', 'type', 'hover', 'scroll', 'wait'].includes(st?.do)) throw new FrameError('E_INPUT', `step ${i}: do must be click|type|hover|scroll|wait`);
    const t = st.target;
    if (['click', 'type', 'hover'].includes(st.do)) {
      if (!t || !(plainText(t.text, 80) || plainText(t.role, 32) || plainText(t.selector, 200))) throw new FrameError('E_INPUT', `step ${i}: ${st.do} needs target {text | role | selector}`);
    }
    if (t?.nth !== undefined && !(Number.isInteger(t.nth) && t.nth >= 0 && t.nth < 50)) throw new FrameError('E_INPUT', `step ${i}: target.nth must be 0–49`);
    if (st.do === 'type' && !plainText(st.value, 200)) throw new FrameError('E_INPUT', `step ${i}: type needs value (≤ 200 characters)`);
    if ((st.do === 'click' || st.do === 'type') && !st.expect) throw new FrameError('E_INPUT', `step ${i}: ${st.do} needs expect {text | selector | url} so the result can be verified`);
    if (st.expect && !(plainText(st.expect.text, 120) || plainText(st.expect.selector, 200) || plainText(st.expect.url, 200))) throw new FrameError('E_INPUT', `step ${i}: expect needs text, selector or url`);
    if (st.callout !== undefined && !plainText(st.callout, 40)) throw new FrameError('E_INPUT', `step ${i}: callout must be text ≤ 40 characters`);
    if (st.say !== undefined && !(typeof st.say === 'number' ? st.say >= 0 : plainText(st.say, 160))) throw new FrameError('E_INPUT', `step ${i}: say must be an anchor ("@phrase", "w:N") or seconds`);
  });
  if (b.lead !== undefined && !(b.lead >= 0.4 && b.lead <= 2)) throw new FrameError('E_INPUT', 'lead must be 0.4–2 s');
  if (b.tail !== undefined && !(b.tail >= 0.3 && b.tail <= 4)) throw new FrameError('E_INPUT', 'tail must be 0.3–4 s');
  if (b.focus !== undefined && !['none', 'spotlight', 'zoom'].includes(b.focus)) throw new FrameError('E_INPUT', 'focus must be none|spotlight|zoom');
  if (b.redact !== undefined && (!Array.isArray(b.redact) || b.redact.length > 20 || b.redact.some((x) => !plainText(x, 200)))) throw new FrameError('E_INPUT', 'redact must be ≤ 20 CSS selectors');
  if (b.title !== undefined && !plainText(b.title, 120)) throw new FrameError('E_INPUT', 'title must be text ≤ 120 characters');
  return b;
}

/** Timeline times of each step: its spoken anchor, else 1.6 s after the previous one; strictly increasing. */
export function stepTimes(b: DemoBrief, resolveAt: (a: string | number) => number): number[] {
  const out: number[] = [];
  b.steps.forEach((st, i) => {
    const t = st.say !== undefined ? resolveAt(st.say) : i ? out[i - 1]! + 1.6 : 0;
    if (i && t <= out[i - 1]! + 0.35) throw new FrameError('E_INPUT', `step ${i} is spoken ${Math.round((t - out[i - 1]!) * 100) / 100} s after step ${i - 1}: steps need ≥ 0.35 s between them, in order`);
    out.push(Math.round(t * 1000) / 1000);
  });
  return out;
}

/** Capture options: a lead-in, then each step held exactly until the next step is spoken. */
export function demoCaptureOptions(b: DemoBrief, times: number[], base: Pick<CaptureOptions, 'hosts' | 'viewport' | 'deviceScaleFactor' | 'mobile' | 'colorScheme' | 'redact'>): CaptureOptions {
  const lead = b.lead ?? 0.8, tail = b.tail ?? 1.2;
  const steps: CaptureStep[] = [{ action: 'wait', holdMs: Math.round(lead * 1000) }];
  b.steps.forEach((st, i) => {
    const hold = i + 1 < times.length ? times[i + 1]! - times[i]! : tail;
    steps.push({ action: st.do, ...(st.target && { target: st.target }), ...(st.value !== undefined && { value: st.value }), ...(st.expect && { expect: st.expect }), ...(st.callout && { label: st.callout }), holdMs: Math.round(hold * 1000) });
  });
  const redact = [...new Set([...(base.redact ?? []), ...(b.redact ?? [])])];
  return { ...base, ...(b.viewport && { viewport: b.viewport }), ...(redact.length && { redact }), steps, recordVideo: true };
}

/** Why a capture cannot be presented (a target not found, a state not reached), or undefined when every step held. */
export function demoFailures(b: DemoBrief, c: Capture): string[] {
  const res = (c.steps ?? []).slice(1); // step 0 is the lead-in
  return b.steps.flatMap((st, i) => {
    const r = res[i];
    if (!r) return [`step ${i} (${st.do}) did not run`];
    if (!r.found) return [`step ${i} (${st.do}): no element matches ${JSON.stringify(st.target)}`];
    if (r.verified === false) return [`step ${i} (${st.do}): the page did not reach ${JSON.stringify(st.expect)}`];
    return [];
  });
}

/** The presentation beat: ui_demo over the capture, clicks at the measured element centres at their spoken times. */
export function demoBeat(b: DemoBrief, c: Capture, times: number[], libraryId: string, id: string): Record<string, unknown> {
  const lead = b.lead ?? 0.8, tail = b.tail ?? 1.2;
  const markers = (c.markers ?? []).filter((m) => m.step !== undefined && m.step >= 1);
  const clicks = b.steps.flatMap((st, i) => {
    const m = markers.find((x) => x.step === i + 1);
    if (!m?.box || st.do === 'scroll' || st.do === 'wait') return [];
    return [{ x: m.box.x, y: m.box.y, t: Math.round((times[i]! - times[0]! + lead) * 100) / 100, ...(st.callout && { label: st.callout }) }];
  });
  const d = Math.min(c.dur ?? Infinity, times.at(-1)! - times[0]! + lead + tail);
  return {
    id, at: b.steps[0]!.say ?? times[0]!, lead, kind: 'ui', asset: `library:${libraryId}`, in: 0, d: Math.round(d * 100) / 100,
    ...(clicks.length && { clicks }),
    ...(b.focus === 'spotlight' && { spotlight: true }), ...(b.focus === 'zoom' && { variant: 'zoom' }),
    demo: { anchors: b.steps.map((st, i) => st.say ?? times[i]!), spacing: times.slice(1).map((t, k) => Math.round((t - times[k]!) * 1000) / 1000) },
    why: `demonstration "${b.title ?? new URL(c.finalUrl).hostname}": ${b.steps.length} verified step(s) captured from ${new URL(c.finalUrl).hostname}, timed to speech`,
  };
}

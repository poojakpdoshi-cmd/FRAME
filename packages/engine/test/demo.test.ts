import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoBeat, demoCaptureOptions, demoFailures, stepTimes, validateDemoBrief, type DemoBrief } from '../src/demo.ts';
import type { Capture } from '../../media/src/capture.ts';

const brief: DemoBrief = { url: 'https://app.example.com/reports', steps: [
  { do: 'type', target: { role: 'textbox', text: 'Email' }, value: 'a@b.co', expect: { selector: '#email:valid' }, say: '@type', callout: 'Email' },
  { do: 'click', target: { text: 'Export' }, expect: { text: 'Report ready' }, say: '@press' },
  { do: 'scroll', value: '300', say: '@scroll' },
] };

test('demo brief validation: authorization, verifiable steps, bounded text', () => {
  assert.equal(validateDemoBrief(brief, ['app.example.com']).steps.length, 3);
  assert.throws(() => validateDemoBrief(brief, ['other.example.com']), /not authorized|host/i);
  assert.throws(() => validateDemoBrief({ ...brief, url: 'http://169.254.169.254/' }, ['169.254.169.254']), /E_SECURITY|private|not allowed|link-local|use https/i);
  assert.throws(() => validateDemoBrief({ ...brief, steps: [{ do: 'click', target: { text: 'Export' } }] }, ['app.example.com']), /needs expect/);
  assert.throws(() => validateDemoBrief({ ...brief, steps: [{ do: 'click', expect: { text: 'x' } }] }, ['app.example.com']), /needs target/);
  assert.throws(() => validateDemoBrief({ ...brief, steps: [{ do: 'type', target: { text: 'Email' }, expect: { text: 'x' } }] }, ['app.example.com']), /needs value/);
  assert.throws(() => validateDemoBrief({ ...brief, steps: Array.from({ length: 13 }, () => brief.steps[2]!) }, ['app.example.com']), /1–12 steps/);
  assert.throws(() => validateDemoBrief({ ...brief, steps: [{ ...brief.steps[1]!, callout: 'x'.repeat(41) }] }, ['app.example.com']), /callout/);
});

test('demo choreography: each step is held until the next is spoken; the beat matches the capture', () => {
  const at: Record<string, number> = { '@type': 3, '@press': 5.5, '@scroll': 7 };
  const times = stepTimes(brief, (a) => at[a as string]!);
  assert.deepEqual(times, [3, 5.5, 7]);
  assert.throws(() => stepTimes(brief, (a) => ({ '@type': 3, '@press': 3.2, '@scroll': 7 } as Record<string, number>)[a as string]!), /≥ 0.35 s/);
  const o = demoCaptureOptions(brief, times, { hosts: ['app.example.com'], redact: ['.secret'] });
  assert.equal(o.recordVideo, true);
  assert.deepEqual(o.steps!.map((s) => s.holdMs), [800, 2500, 1500, 1200], 'lead, spoken gaps, tail');
  assert.deepEqual(o.steps![1]!.target, { role: 'textbox', text: 'Email' });
  assert.deepEqual(o.redact, ['.secret']);
  // A capture whose second step never reached its state cannot be presented.
  const cap = (verified: boolean): Capture => ({ blocked: [], text: '', file: 'x.mp4', w: 1280, h: 720, dur: 6, bytes: 1, sha256: '0', url: brief.url, finalUrl: brief.url, title: 'Reports', annotated: false, at: '',
    steps: [{ step: 0, action: 'wait', found: true }, { step: 1, action: 'type', found: true, verified: true }, { step: 2, action: 'click', found: true, verified }, { step: 3, action: 'scroll', found: true }],
    markers: [{ t: 0.8, label: 'Email', step: 1, box: { x: 0.2, y: 0.3, w: 0.3, h: 0.05 } }, { t: 3.3, label: 'Export', step: 2, box: { x: 0.25, y: 0.42, w: 0.1, h: 0.05 } }] });
  assert.match(demoFailures(brief, cap(false)).join(), /step 1 \(click\): the page did not reach/);
  assert.deepEqual(demoFailures(brief, cap(true)), []);
  const b = demoBeat(brief, cap(true), times, 'L7', 'demo-x');
  assert.equal(b.at, '@type'); assert.equal(b.lead, 0.8); assert.equal(b.asset, 'library:L7');
  // Clicks at the measured element centres, at their spoken times relative to the scene start (anchor − lead).
  assert.deepEqual(b.clicks, [{ x: 0.2, y: 0.3, t: 0.8, label: 'Email' }, { x: 0.25, y: 0.42, t: 3.3 }]);
  assert.equal(b.d, 6, 'bounded by the capture length');
  assert.deepEqual((b.demo as { spacing: number[] }).spacing, [2.5, 1.5]);
});

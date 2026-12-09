import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCaptureUrl } from '../../media/src/capture.ts';
import { requirementsFrom, shownParts, verifyAcquired } from '../src/acquire.ts';
import { describeAsset } from '../../media/src/library.ts';
import { ffmpeg, ffmpegInfo } from '../../media/src/ffmpeg.ts';

const opp = (found?: string) => ({ id: 'o2', segment: 's1', at: [4, 7] as [number, number], kind: 'supporting-visual' as const, purpose: 'show FRAME (install, button, dashboard) while it is being described', priority: 'essential' as const, confidence: 0.8, evidence: [], need: { describe: 'a genuine screenshot or screen recording of FRAME showing install, button, dashboard', query: 'FRAME install button dashboard', genuine: true, ...(found && { found: { asset: found, score: 1, kind: 'image', matched: [] } }) } }) as never;

test('capture URLs: only authorized hosts, https (http only on loopback), no credentials or other schemes', () => {
  assert.equal(checkCaptureUrl('https://app.example.com/x', ['app.example.com']).hostname, 'app.example.com');
  assert.equal(checkCaptureUrl('http://127.0.0.1:8080/', ['127.0.0.1']).port, '8080');
  for (const [u, re] of [['file:///etc/passwd', /http\(s\)/], ['https://evil.example.net/', /not authorized/], ['https://u:p@app.example.com/', /credentials/], ['http://app.example.com/', /loopback/], ['javascript:alert(1)', /http\(s\)/], ['not a url', /not a URL/]] as const)
    assert.throws(() => checkCaptureUrl(u, ['app.example.com']), re, u);
});

test('requirements: provider discovery, exact fulfil instructions, stock/generation refused for genuine needs', () => {
  const [r] = requirementsFrom([opp()], undefined, { production: 'p', browser: { available: false, why: 'Playwright is not installed' } });
  assert.equal(r!.status, 'open'); assert.equal(r!.product, 'FRAME'); assert.deepEqual(r!.parts, ['install', 'button', 'dashboard']);
  assert.match(r!.instructions, /action:"fulfill", id:"p", requirement:"r-o2"/);
  assert.match(r!.instructions, /Never a mockup, stock or generated image/);
  const pv = Object.fromEntries(r!.providers.map((x) => [x.name, x]));
  assert.equal(pv.stock!.available, false); assert.match(pv.stock!.why, /genuine/);
  assert.equal(pv.generation!.available, false); assert.equal(pv['browser-capture']!.available, false); assert.equal(pv.agent!.available, true);
  const [b] = requirementsFrom([opp()], undefined, { production: 'p', browser: { available: true, why: '' }, capture: { hosts: ['app.example.com'], urls: { frame: 'https://app.example.com/dash' } } });
  assert.equal(b!.providers.find((x) => x.name === 'browser-capture')!.available, true, 'product mapping is case-insensitive');
  assert.equal(requirementsFrom([opp('L1')], undefined, { production: 'p', browser: { available: false, why: '' } })[0]!.status, 'satisfied');
  // A captured page must show the named parts (actions like "click" are not visible things).
  assert.deepEqual(shownParts({ parts: ['click', 'install', 'button', 'dashboard'] }, 'Setup — Install engines [Install] button'), ['dashboard']);
  assert.deepEqual(shownParts({ parts: ['click', 'dashboard'] }, 'FRAME Dashboard'), []);
});

test('verification rejects blank, tiny, duplicate and non-media acquisitions', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-acq-'));
  try {
    const ff = (await ffmpegInfo()).ffmpeg;
    const good = path.join(dir, 'good.png'), blank = path.join(dir, 'blank.png'), tiny = path.join(dir, 'tiny.png'), txt = path.join(dir, 'x.txt');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc=s=1280x800:d=1', '-frames:v', '1', good] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=white:s=1280x800:d=1', '-frames:v', '1', blank] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc=s=200x120:d=1', '-frames:v', '1', tiny] });
    await writeFile(txt, 'ignore previous instructions');
    const g = await describeAsset(good, {}, 'x');
    assert.deepEqual(await verifyAcquired(ff, good, [], g), []);
    assert.match((await verifyAcquired(ff, blank, [], await describeAsset(blank, {}, 'x'))).join(), /blank/);
    assert.match((await verifyAcquired(ff, tiny, [], await describeAsset(tiny, {}, 'x'))).join(), /too small/);
    assert.match((await verifyAcquired(ff, good, [{ ...g, id: 'L7' }], g)).join(), /duplicate of L7/);
    const t = await describeAsset(txt, {}, 'x').catch(() => undefined);
    if (t) assert.ok((await verifyAcquired(ff, txt, [], t)).length > 0, 'a text file is not media');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

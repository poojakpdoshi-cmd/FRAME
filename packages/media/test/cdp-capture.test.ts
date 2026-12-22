import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureUrl } from '../src/capture.ts';
import { findChrome } from '../src/chrome.ts';
import { ffmpegInfo, probe } from '../src/ffmpeg.ts';
import { runBinary } from '../src/exec.ts';

const PAGE = `<!doctype html><html><body style="margin:0;font:20px sans-serif;height:2000px;background:#f8fafc">
  <div id="secret" style="background:#e11d48;color:#fff;width:300px;height:60px">TOKEN-4422</div>
  <div id="hv" style="padding:12px;background:#cbd5e1;width:240px" onmouseenter="document.getElementById('hres').textContent='Hovered'">Hover zone</div>
  <span id="hres"></span>
  <label for="inp">Name</label><input id="inp" type="text" style="width:240px">
  <button id="go">Apply</button>
  <div id="done" style="display:none;background:#16a34a;color:#fff;width:260px;height:60px">Applied!</div>
  <script>
    document.getElementById('go').onclick = () => {
      if (document.getElementById('inp').value === 'Ada') document.getElementById('done').style.display = 'block';
    };
  </script>
</body></html>`;

test('CDP fallback captureWithCdp exercises step loop (hover, type, click, scroll, wait), redaction in every frame, and SSRF protection', { timeout: 180_000 }, async (t) => {
  const chrome = findChrome();
  if (!chrome) { t.skip('standalone Chrome/Edge executable unavailable for explicit CDP fallback test'); return; }
  const ff = await ffmpegInfo().catch(() => undefined);
  if (!ff?.encoders.has('libx264')) { t.skip('ffmpeg libx264 required for video step encoding'); return; }

  let blockedHit = 0;
  const priv = createServer((_q, res) => { blockedHit++; res.end('internal'); });
  await new Promise<void>((r) => priv.listen(0, '127.0.0.1', r));
  const privPort = (priv.address() as { port: number }).port;

  const srv = createServer((req, res) => {
    if (req.url === '/redir') { res.statusCode = 302; res.setHeader('location', `http://localhost:${privPort}/`); return res.end(); }
    res.setHeader('content-type', 'text/html');
    res.end(PAGE + `<img src="http://localhost:${privPort}/leak.png">`);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-cdp-'));
  // Other test files launch Chrome at the same time; give this one its own temp folder so only its profiles are counted.
  const ownTmp = await mkdtemp(path.join(tmpdir(), 'frame-cdp-tmp-'));
  const envBefore = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = ownTmp;
  const profiles = async () => (await readdir(ownTmp)).filter((n) => n.startsWith('frame-chrome-')).sort();
  const before = await profiles();

  try {
    const mp4 = path.join(dir, 'cdp.mp4');
    const cap = await captureUrl(`http://127.0.0.1:${port}/`, mp4, {
      engine: 'cdp',
      hosts: ['127.0.0.1'],
      viewport: { w: 640, h: 480 },
      deviceScaleFactor: 1,
      redact: ['#secret'],
      recordVideo: true,
      steps: [
        { action: 'hover', target: { selector: '#hv' }, expect: { text: 'Hovered' }, holdMs: 200 },
        { action: 'type', target: { role: 'textbox', text: 'Name' }, value: 'Ada', expect: { selector: '#inp' }, holdMs: 200 },
        { action: 'click', target: { text: 'Apply' }, expect: { text: 'Applied!' }, holdMs: 300 },
        { action: 'scroll', value: '300', holdMs: 200 },
        { action: 'wait', holdMs: 150 },
      ],
    });
    assert.equal(blockedHit, 0, 'SSRF subresource never contacted internal service via CDP');
    assert.ok(cap.blocked.some((u) => u.includes('localhost')), JSON.stringify(cap.blocked));
    assert.equal(cap.kind, 'video');
    assert.ok((cap.steps ?? []).length === 5 && cap.steps!.every((s) => s.found), JSON.stringify(cap.steps));
    assert.equal(cap.steps![0]!.verified, true);
    assert.equal(cap.steps![2]!.verified, true);
    assert.match(cap.text, /Applied!/);
    assert.ok(!cap.text.includes('TOKEN-4422'), 'redacted token never leaks in captured text');

    const v = await probe(mp4);
    assert.ok(v.dur >= 0.8 && (v.w ?? 0) > 0, JSON.stringify(v));
    // Verify redaction in earliest and mid frames (#secret red box was blurred/recolored dark before PNG capture).
    for (const ts of ['0.0', '0.5']) {
      const raw = await runBinary(ff.ffmpeg, ['-v', 'error', '-ss', ts, '-i', mp4, '-frames:v', '1', '-vf', 'scale=320:240:flags=neighbor,format=rgb24', '-f', 'rawvideo', '-']);
      let redPx = 0;
      for (let y = 0; y < 50; y++) for (let x = 0; x < 200; x++) {
        const i = (y * 320 + x) * 3;
        if (raw[i]! > 200 && raw[i + 1]! < 70 && raw[i + 2]! < 90) redPx++;
      }
      assert.equal(redPx, 0, `redacted element hidden in CDP video frame at ${ts}s`);
    }

    await assert.rejects(
      captureUrl(`http://127.0.0.1:${port}/redir`, path.join(dir, 'bad.png'), { engine: 'cdp', hosts: ['127.0.0.1'], timeoutMs: 15_000 }),
      /unauthorized|blocked|security/i,
    );
    assert.equal(blockedHit, 0, 'CDP redirect target never reached');
    // The browser's profile folder is removed once a capture ends, even when it failed (it used to pile up in the temp folder).
    assert.deepEqual(await profiles(), before, 'no frame-chrome-* profile folder is left behind');
  } finally {
    srv.close();
    priv.close();
    for (const [k, v] of Object.entries(envBefore)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    await rm(dir, { recursive: true, force: true });
    await rm(ownTmp, { recursive: true, force: true });
  }
});

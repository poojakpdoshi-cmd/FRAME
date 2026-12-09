import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { authorizedNameIsPublic, browserCapability, captureUrl, isPrivateAddress, subresourceAllowed } from '../src/capture.ts';

test('address classification: loopback, private, link-local, CGNAT, unique-local, mapped and multicast are private', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', 'not-an-ip']) assert.equal(isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('subresources: authorized hosts and public hosts only; private targets refused after DNS resolution', async () => {
  const allowed = new Set(['127.0.0.1']);
  assert.equal(await subresourceAllowed('http://127.0.0.1:9/x.png', allowed), true, 'the authorized host itself');
  assert.equal(await subresourceAllowed('http://localhost:9/', allowed), false, 'a name resolving to loopback');
  assert.equal(await subresourceAllowed('http://169.254.169.254/latest/meta-data/', allowed), false, 'cloud metadata');
  assert.equal(await subresourceAllowed('http://[::1]:9/', allowed), false);
  assert.equal(await subresourceAllowed('file:///etc/passwd', allowed), false);
  assert.equal(await subresourceAllowed('data:image/png;base64,AA==', allowed), true);
  assert.equal(await subresourceAllowed('http://8.8.8.8/', allowed), true, 'a public address');
});

test('DNS rebinding: an authorized hostname that resolves to a private address is refused; explicit IPs/loopback stay', async () => {
  const c = new Map<string, boolean>();
  assert.equal(await authorizedNameIsPublic('127.0.0.1', c), true, 'an explicitly authorized IP literal');
  assert.equal(await authorizedNameIsPublic('localhost', c), true, 'an explicitly authorized loopback name');
  // A hostname (not a literal) that resolves to loopback — what a rebinding attack produces — is refused.
  const rebound = async () => [{ address: '10.0.0.5' }], pub = async () => [{ address: '93.184.215.14' }];
  assert.equal(await authorizedNameIsPublic('app.example.com', new Map(), rebound), false, 'rebound to an internal address');
  assert.equal(await authorizedNameIsPublic('app.example.com', new Map(), pub), true, 'a public resolution');
  assert.equal(await authorizedNameIsPublic('mixed.example.com', new Map(), async () => [{ address: '93.184.215.14' }, { address: '127.0.0.1' }]), false, 'any private answer is refused');
  assert.equal(await authorizedNameIsPublic('no-such-host.invalid', c), false, 'unresolvable names are refused');
});

const required = process.env.FRAME_REQUIRE_BROWSER === '1';
test('browser capture: SSRF subresources never reach private services; redirects off the allowlist are refused', { timeout: 120_000 }, async (t) => {
  const cap = await browserCapability();
  if (!cap.available) { if (required) assert.fail(`browser capture is required here but unavailable: ${cap.why}`); t.skip(cap.why); return; }
  let hits = 0;
  const inner = createServer((_q, r) => { hits++; r.end('secret'); });
  await new Promise<void>((r) => inner.listen(0, '127.0.0.1', r));
  const ip = (inner.address() as { port: number }).port;
  const outer = createServer((q, r) => {
    if (q.url === '/redir') { r.statusCode = 302; r.setHeader('location', `http://localhost:${ip}/`); return r.end(); }
    r.setHeader('content-type', 'text/html');
    r.end(`<!doctype html><body style="background:#123;color:#fff;font:40px sans-serif"><h1>Dashboard setup screen</h1><img src="http://localhost:${ip}/a.png"><iframe src="http://[::1]:${ip}/"></iframe><script>fetch('http://localhost:${ip}/f').catch(()=>{});fetch('http://169.254.169.254/latest/meta-data/').catch(()=>{});</script></body>`);
  });
  await new Promise<void>((r) => outer.listen(0, '127.0.0.1', r));
  const op = (outer.address() as { port: number }).port;
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-ssrf-'));
  try {
    const c = await captureUrl(`http://127.0.0.1:${op}/`, path.join(dir, 'a.png'), { hosts: ['127.0.0.1'], timeoutMs: 15_000 });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(hits, 0, 'no request reached the private service');
    assert.ok(c.blocked.some((u) => u.includes('localhost')) && c.blocked.some((u) => u.includes('169.254.169.254')), JSON.stringify(c.blocked));
    assert.match(c.text, /Dashboard setup screen/);
    await assert.rejects(captureUrl(`http://127.0.0.1:${op}/redir`, path.join(dir, 'b.png'), { hosts: ['127.0.0.1'], timeoutMs: 15_000 }), /unauthorized|blocked|ERR_BLOCKED/i);
    assert.equal(hits, 0, 'the redirect target was never contacted');
  } finally { inner.close(); outer.close(); await rm(dir, { recursive: true, force: true }); }
});

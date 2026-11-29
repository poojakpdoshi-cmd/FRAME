/**
 * FRAME Phase 13 — authorized browser capture of a genuine web interface (screenshot), through a locally installed
 * Playwright + Chromium when present (capability-discovered; never installed or downloaded by FRAME).
 *
 * Security: only http(s); no credentials in URLs; plain http only for loopback; every main-frame navigation (including
 * redirects) must stay on the explicitly authorized hosts; a fresh browser context (no cookies, no stored sign-in),
 * downloads refused, service workers blocked; bounded viewport, timeout and output size. Page text (title) is untrusted
 * data: stored as truncated metadata, never interpreted.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { TmepError } from '../../core/src/index.ts';

export interface CaptureOptions {
  /** Hosts the user authorized for capture (exact hostnames). */
  hosts: string[];
  viewport?: { w: number; h: number };
  /** CSS selector of the interface region to capture (else the viewport). */
  selector?: string;
  /** CSS selector to highlight (an outline drawn on the page; recorded as an annotation). */
  highlight?: string;
  timeoutMs?: number;
  maxBytes?: number;
}
export interface Capture { /** Requests refused by the network policy (SSRF guard). */ blocked: string[]; /** Visible text of the captured region (untrusted; used only to check it shows what was asked). */ text: string; file: string; w: number; h: number; bytes: number; sha256: string; url: string; finalUrl: string; title: string; selector?: string; annotated: boolean; at: string }

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Loopback, private, link-local, CGNAT, unique-local, multicast and unspecified addresses (IPv4 and IPv6). */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase().replace(/^\[|\]$/g, '');
    if (x === '::' || x === '::1') return true;
    const m = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (m) return isPrivateAddress(m[1]!);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true; // not an address: treat as unsafe
}

/** May a page subresource go to this URL? Authorized hosts yes; otherwise only public http(s) hosts (DNS-resolved). */
export async function subresourceAllowed(raw: string, allowed: Set<string>, cache = new Map<string, boolean>()): Promise<boolean> {
  let u: URL; try { u = new URL(raw); } catch { return false; }
  if (u.protocol === 'data:' || u.protocol === 'blob:') return true;
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (allowed.has(host)) return true;
  if (cache.has(host)) return cache.get(host)!;
  let ok: boolean;
  if (isIP(host)) ok = !isPrivateAddress(host);
  else { try { const addrs = await lookup(host, { all: true }); ok = addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address)); } catch { ok = false; } }
  cache.set(host, ok);
  return ok;
}

/**
 * An authorized HOSTNAME must resolve to public addresses (an attacker-controlled name re-pointed at an internal address
 * — DNS rebinding — is refused). Authorized IP literals and loopback names are explicit choices and stay allowed.
 * Residual: Playwright's own fetch resolves again after this check (a narrow time-of-check window).
 */
export async function authorizedNameIsPublic(host: string, cache: Map<string, boolean>, resolve: (h: string) => Promise<{ address: string }[]> = (h) => lookup(h, { all: true })): Promise<boolean> {
  const h = host.replace(/^\[|\]$/g, '');
  if (isIP(h) || LOOPBACK.has(h)) return true;
  const k = `auth:${h}`;
  if (cache.has(k)) return cache.get(k)!;
  let ok: boolean;
  try { const addrs = await resolve(h); ok = addrs.length > 0 && addrs.every((a) => !isPrivateAddress(a.address)); } catch { ok = false; }
  cache.set(k, ok);
  return ok;
}

/** Validate a capture URL against the authorization; returns the parsed URL or throws E_INPUT/E_PERMISSION. */
export function checkCaptureUrl(raw: string, hosts: string[]): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new TmepError('E_INPUT', `not a URL: ${String(raw).slice(0, 80)}`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new TmepError('E_INPUT', `capture needs http(s), not ${u.protocol}`);
  if (u.username || u.password) throw new TmepError('E_INPUT', 'credentials in capture URLs are refused');
  const host = u.hostname.toLowerCase();
  if (u.protocol === 'http:' && !LOOPBACK.has(host)) throw new TmepError('E_INPUT', 'plain http is allowed only for loopback hosts; use https');
  if (!hosts.map((h) => h.toLowerCase()).includes(host)) throw new TmepError('E_SECURITY', `host ${host} is not authorized for capture`, 'authorize it: constraints.capture.hosts:["' + host + '"]');
  return u;
}

/** Load a locally installed Playwright: ESM resolution first, then CommonJS resolution (which honours NODE_PATH). */
async function loadPlaywright(): Promise<any> {
  const name = 'playwright';
  try { return await import(name); } catch { /* try CommonJS resolution */ }
  try { return createRequire(import.meta.url)(name); } catch { return undefined; }
}

/** Is a local Playwright + Chromium available? (capability discovery; no install, no download). */
export async function browserCapability(): Promise<{ available: boolean; why: string }> {
  const pw = await loadPlaywright();
  return pw?.chromium ? { available: true, why: 'local Playwright + Chromium' } : { available: false, why: 'Playwright is not installed on this machine' };
}

export async function captureUrl(raw: string, out: string, o: CaptureOptions): Promise<Capture> {
  const u = checkCaptureUrl(raw, o.hosts);
  const pw: { chromium: { launch: (o: Record<string, unknown>) => Promise<any> } } | undefined = await loadPlaywright();
  if (!pw?.chromium) throw new TmepError('E_ENGINE_MISSING', 'browser capture needs a local Playwright + Chromium', 'or capture the screen yourself and fulfill the requirement with a file');
  const vw = Math.max(320, Math.min(3840, o.viewport?.w ?? 1440)), vh = Math.max(240, Math.min(2160, o.viewport?.h ?? 900));
  const timeout = Math.max(2000, Math.min(60_000, o.timeoutMs ?? 20_000)), maxBytes = o.maxBytes ?? 20 << 20;
  const exe = process.env.FRAME_CHROMIUM ?? (await fsp.access('/opt/pw-browsers/chromium').then(() => undefined, () => undefined));
  const browser = await pw.chromium.launch({ headless: true, ...(exe && { executablePath: exe }) });
  const allowed = new Set(o.hosts.map((h) => h.toLowerCase()));
  try {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1, acceptDownloads: false, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    // Every main-frame navigation (including redirects) must stay on authorized hosts. Every other request (images,
    // scripts, fetch/XHR, iframes) may reach only authorized hosts or public internet hosts: loopback, private,
    // link-local (cloud metadata), CGNAT and unique-local addresses are refused after DNS resolution (SSRF).
    const dnsCache = new Map<string, boolean>();
    const blocked: string[] = [];
    let redirectedOff = '', finalNav = '', rebound = '';
    await ctx.route('**/*', async (route: any) => {
      const req = route.request(), url = req.url();
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
        let h = ''; try { h = new URL(url).hostname.toLowerCase(); } catch { /* invalid */ }
        if (!allowed.has(h)) { blocked.push(url); return route.abort('blockedbyclient'); }
        if (!(await authorizedNameIsPublic(h, dnsCache))) { blocked.push(url); rebound = h; return route.abort('blockedbyclient'); }
      } else if (!(await subresourceAllowed(url, allowed, dnsCache))) { blocked.push(url); return route.abort('blockedbyclient'); }
      // Redirects are followed HERE, hop by hop, each hop checked by the same policy (the browser would follow them
      // below the route handler, unchecked). The page receives the final, verified response.
      if (url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      const nav = req.isNavigationRequest() && req.frame() === page.mainFrame();
      try {
        let next = url, resp = await route.fetch({ maxRedirects: 0, timeout });
        for (let hop = 0; resp.status() >= 300 && resp.status() < 400 && resp.headers()['location']; hop++) {
          next = new URL(resp.headers()['location'], next).href;
          let h = ''; try { h = new URL(next).hostname.toLowerCase(); } catch { /* invalid */ }
          const ok = hop < 5 && (nav ? allowed.has(h) && /^https?:$/.test(new URL(next).protocol) : await subresourceAllowed(next, allowed, dnsCache));
          if (!ok) { blocked.push(next); if (nav) redirectedOff = next; return route.abort('blockedbyclient'); }
          resp = await route.fetch({ url: next, maxRedirects: 0, timeout });
        }
        if (nav) finalNav = next;
        return await route.fulfill({ response: resp });
      } catch { return route.abort('failed').catch(() => undefined); }
    });
    // WebSockets are not routed like HTTP: allow only authorized hosts.
    if (typeof ctx.routeWebSocket === 'function') await ctx.routeWebSocket(/.*/, (ws: any) => { let h = ''; try { h = new URL(ws.url()).hostname.toLowerCase(); } catch { /* invalid */ } if (!allowed.has(h)) { blocked.push(ws.url()); ws.close(); } else ws.connectToServer(); });
    page.on('download', (d: any) => d.cancel().catch(() => undefined));
    await page.goto(u.href, { timeout, waitUntil: 'load' }).catch((e: Error) => { if (!redirectedOff && !rebound) throw e; });
    if (rebound) throw new TmepError('E_SECURITY', `authorized host ${rebound} resolves to a private address (DNS rebinding or an internal host)`, 'authorize the IP literal or a loopback name explicitly if an internal page is intended');
    if (redirectedOff) throw new TmepError('E_SECURITY', `the page redirected to an unauthorized destination (${redirectedOff.slice(0, 120)})`);
    const finalUrl = finalNav || page.url();
    if (!allowed.has(new URL(finalUrl).hostname.toLowerCase())) throw new TmepError('E_SECURITY', 'the page redirected to an unauthorized host');
    if (o.highlight) await page.addStyleTag({ content: `${o.highlight}{outline:4px solid #22D3EE !important;outline-offset:3px !important;border-radius:6px}` }).catch(() => undefined);
    await fsp.mkdir(path.dirname(out), { recursive: true });
    const target = o.selector ? await page.$(o.selector) : null;
    if (o.selector && !target) throw new TmepError('E_NOT_FOUND', `selector ${o.selector} not found on the page`);
    const buf: Buffer = target ? await target.screenshot({ type: 'png', timeout }) : await page.screenshot({ type: 'png', timeout });
    if (buf.length > maxBytes) throw new TmepError('E_MEDIA', `capture is ${buf.length} bytes (limit ${maxBytes})`);
    await fsp.writeFile(out, buf);
    const box = target ? await target.boundingBox() : { width: vw, height: vh };
    const title = String(await page.title().catch(() => '')).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120);
    const text = String(await (target ?? (await page.$('body')))?.innerText().catch(() => '') ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 20_000);
    return { blocked: blocked.slice(0, 50), text, file: out, w: Math.round(box?.width ?? vw), h: Math.round(box?.height ?? vh), bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), url: u.href, finalUrl, title, ...(o.selector && { selector: o.selector }), annotated: !!o.highlight, at: new Date().toISOString() };
  } finally { await browser.close().catch(() => undefined); }
}

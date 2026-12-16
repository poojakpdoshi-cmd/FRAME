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
import { FrameError } from '../../core/src/index.ts';

import { tmpdir as _osTmpdir } from 'node:os';
import { ChromePage, findChrome } from './chrome.ts';
import { ffmpegInfo } from './ffmpeg.ts';
import { run as _runExec } from './exec.ts';

export interface CaptureRegion { text: string; role: string; box: { x: number; y: number; w: number; h: number } }
export interface CaptureMarker { t: number; label: string; box?: { x: number; y: number; w: number; h: number }; step?: number; action?: string; verified?: boolean }
/** Semantic element target: visible text / accessible name, ARIA role (explicit or implicit), or a CSS selector. */
export interface CaptureTarget { text?: string; role?: string; selector?: string; nth?: number }
/** The state a step must reach: text shown, an element present and visible, or the URL containing a string. */
export interface CaptureExpect { text?: string; selector?: string; url?: string }
export interface CaptureStep {
  action: 'click' | 'type' | 'scroll' | 'hover' | 'wait';
  selector?: string;
  text?: string;
  value?: string;
  holdMs?: number;
  target?: CaptureTarget;
  expect?: CaptureExpect;
  label?: string;
}
/** Per-step outcome: whether the target was found and the expected state was observed. */
export interface CaptureStepResult { step: number; action: string; found: boolean; verified?: boolean; expect?: CaptureExpect }
export interface CaptureOptions {
  /** Hosts the user authorized for capture (exact hostnames). */
  hosts: string[];
  viewport?: { w: number; h: number };
  deviceScaleFactor?: number;
  mobile?: boolean;
  colorScheme?: 'dark' | 'light';
  fullPage?: boolean;
  /** CSS selector of the interface region to capture (else the viewport). */
  selector?: string;
  waitFor?: string;
  scrollTo?: string | number;
  /** CSS selector whose bounding box is recorded as highlightBox (does not paint cyan pixels unless bakeHighlight is true). */
  highlight?: string;
  bakeHighlight?: boolean;
  /** CSS selectors whose contents are redacted in the rendered DOM before capture. */
  redact?: string[];
  steps?: CaptureStep[];
  recordVideo?: boolean;
  /** A recording made to be shown: a visible cursor that glides to what it clicks, a ring where it clicks, smooth
   *  scrolling, typing letter by letter, and the view zoomed onto the element being used (CDP engine). */
  studio?: StudioOptions;
  /** Capture engine preference: 'auto' (Playwright when installed, else Chrome/Edge via CDP) or explicit override. */
  engine?: 'auto' | 'playwright' | 'cdp';
  timeoutMs?: number;
  maxBytes?: number;
}
export interface StudioOptions {
  /** Frames per second of the recording (default 20). */
  fps?: number;
  /** How far the view zooms onto a clicked or typed-in element (1 = none; default 1.5). */
  zoom?: number;
  /** The colour of the click ring and the focus ring (default #4C8DFF). */
  accent?: string;
  /** Characters typed per second (default 14). */
  cps?: number;
}
export interface Capture {
  /** Requests refused by the network policy (SSRF guard). */
  blocked: string[];
  /** Visible text of the captured region (untrusted; used only to check it shows what was asked). */
  text: string;
  file: string;
  kind?: 'image' | 'video';
  w: number;
  h: number;
  dur?: number;
  bytes: number;
  sha256: string;
  url: string;
  finalUrl: string;
  title: string;
  selector?: string;
  annotated: boolean;
  highlightBox?: { x: number; y: number; w: number; h: number };
  regions?: CaptureRegion[];
  markers?: CaptureMarker[];
  steps?: CaptureStepResult[];
  at: string;
}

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
  try { u = new URL(raw); } catch { throw new FrameError('E_INPUT', `not a URL: ${String(raw).slice(0, 80)}`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new FrameError('E_INPUT', `capture needs http(s), not ${u.protocol}`);
  if (u.username || u.password) throw new FrameError('E_INPUT', 'credentials in capture URLs are refused');
  const host = u.hostname.toLowerCase();
  if (u.protocol === 'http:' && !LOOPBACK.has(host)) throw new FrameError('E_INPUT', 'plain http is allowed only for loopback hosts; use https');
  if (!hosts.map((h) => h.toLowerCase()).includes(host)) throw new FrameError('E_SECURITY', `host ${host} is not authorized for capture`, 'authorize it: constraints.capture.hosts:["' + host + '"]');
  return u;
}

/** Load a locally installed Playwright: ESM resolution first, then CommonJS resolution (which honours NODE_PATH). */
async function loadPlaywright(): Promise<any> {
  const name = 'playwright';
  try { return await import(name); } catch { /* try CommonJS resolution */ }
  try { return createRequire(import.meta.url)(name); } catch { return undefined; }
}

/** Is a local Playwright or Chromium/Edge CDP browser available? (capability discovery; no install, no download). */
export async function browserCapability(): Promise<{ available: boolean; why: string; engine?: 'playwright' | 'cdp' }> {
  const pw = await loadPlaywright();
  if (pw?.chromium) return { available: true, why: 'local Playwright + Chromium', engine: 'playwright' };
  const bin = findChrome();
  if (bin) return { available: true, why: `local Chromium/Edge via CDP (${path.basename(bin)})`, engine: 'cdp' };
  return { available: false, why: 'neither Playwright nor a Chromium/Edge executable was found' };
}

/** Redaction applied in the page (before every recorded frame, and before the final capture). */
function redactScript(redact: string[]): string {
  return `(() => { const red = ${JSON.stringify(redact)}; for (const r of red) { try { document.querySelectorAll(r).forEach((el) => {
    el.style.setProperty('filter', 'blur(8px)', 'important'); el.style.setProperty('color', 'transparent', 'important');
    el.style.setProperty('background', '#0f172a', 'important'); el.style.setProperty('border-radius', '4px', 'important');
    if ('value' in el && typeof el.value === 'string' && el.value) el.value = '••••••••';
    if (el.hasAttribute('aria-label')) el.setAttribute('aria-label', '[redacted]');
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
    while ((n = tw.nextNode())) { if (n.nodeValue && n.nodeValue.trim()) n.nodeValue = '\\u2022'.repeat(Math.min(12, n.nodeValue.trim().length)); }
  }); } catch {} } })()`;
}

/**
 * Resolve a step's target in the page (scrolled into view): CSS selector, or the smallest visible element whose
 * accessible name / text matches (exact before contained, interactive before static), optionally of an ARIA role.
 * Returns viewport pixels and a normalized box, or undefined.
 */
export function targetScript(t: CaptureTarget, scroll = true): string {
  return `(() => {
    const SCROLL = ${scroll ? 'true' : 'false'};
    const T = ${JSON.stringify(t)};
    const IMPLICIT = { button: 'button,input[type=button],input[type=submit]', link: 'a[href]', textbox: 'input:not([type]),input[type=text],input[type=email],input[type=search],input[type=url],input[type=number],textarea', checkbox: 'input[type=checkbox]', radio: 'input[type=radio]', combobox: 'select', heading: 'h1,h2,h3,h4,h5,h6', tab: '[role=tab]', menuitem: '[role=menuitem]', img: 'img' };
    const visible = (el) => { const st = getComputedStyle(el); const b = el.getBoundingClientRect(); return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0 && b.width >= 2 && b.height >= 2; };
    const name = (el) => ((el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || el.innerText || el.value || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || '') + '').replace(/\\s+/g, ' ').trim().toLowerCase();
    let pool = [];
    if (T.selector) { try { pool = [...document.querySelectorAll(T.selector)]; } catch { return undefined; } }
    else if (T.role) pool = [...document.querySelectorAll('[role="' + T.role + '"]' + (IMPLICIT[T.role] ? ',' + IMPLICIT[T.role] : ''))];
    else pool = [...document.querySelectorAll('body *')];
    pool = pool.filter(visible);
    if (T.text) {
      const want = String(T.text).replace(/\\s+/g, ' ').trim().toLowerCase();
      const inter = (el) => el.matches('button,a,input,select,textarea,label,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[tabindex]') ? 0 : 1;
      const area = (el) => { const b = el.getBoundingClientRect(); return b.width * b.height; };
      const exact = pool.filter((el) => name(el) === want), part = pool.filter((el) => name(el).includes(want));
      pool = (exact.length ? exact : part).sort((a, b) => inter(a) - inter(b) || area(a) - area(b));
    }
    const el = pool[T.nth || 0];
    if (!el) return undefined;
    if (SCROLL) el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, box: { x: Number(((b.left + b.width / 2) / window.innerWidth).toFixed(4)), y: Number(((b.top + b.height / 2) / window.innerHeight).toFixed(4)), w: Number((b.width / window.innerWidth).toFixed(4)), h: Number((b.height / window.innerHeight).toFixed(4)) } };
  })()`;
}

/** Whether the page shows the expected state (all given conditions). */
export function expectScript(e: CaptureExpect): string {
  return `(() => {
    const E = ${JSON.stringify(e)};
    if (E.url && !location.href.includes(E.url)) return false;
    if (E.selector) { let el; try { el = document.querySelector(E.selector); } catch { return false; } if (!el) return false; const b = el.getBoundingClientRect(); const st = getComputedStyle(el); if (b.width < 1 || b.height < 1 || st.visibility === 'hidden' || st.display === 'none') return false; }
    if (E.text && !(document.body && document.body.innerText.replace(/\\s+/g, ' ').toLowerCase().includes(String(E.text).replace(/\\s+/g, ' ').trim().toLowerCase()))) return false;
    return true;
  })()`;
}

/** Poll a page condition until it holds (≤ 3 s): UI updates after an action are asynchronous. */
async function waitFor(check: () => Promise<boolean>, ms = 3000): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) { if (await check()) return true; if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 80)); }
}

const stepTarget = (st: CaptureStep): CaptureTarget | undefined => st.target ?? (st.selector ? { selector: st.selector } : undefined);

function inspectDomScript(selector: string | undefined, highlight: string | undefined, redact: string[]): string {
  return `(() => {
    const sel = ${JSON.stringify(selector ?? null)};
    const hl = ${JSON.stringify(highlight ?? null)};
    ${redactScript(redact)};
    const root = sel ? document.querySelector(sel) : null;
    if (sel && !root) return { missingSelector: sel };
    const rr = root ? root.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const rw = Math.max(1, rr.width), rh = Math.max(1, rr.height);
    const norm = (box) => ({
      x: Math.max(0, Math.min(1, Number(((box.left + box.width / 2 - rr.left) / rw).toFixed(4)))),
      y: Math.max(0, Math.min(1, Number(((box.top + box.height / 2 - rr.top) / rh).toFixed(4)))),
      w: Math.max(0.01, Math.min(1, Number((box.width / rw).toFixed(4)))),
      h: Math.max(0.01, Math.min(1, Number((box.height / rh).toFixed(4)))),
    });
    const hasPw = !!document.querySelector('input[type="password"]');
    const bodyText = (document.body?.innerText || '').replace(/[\\u0000-\\u001f\\u007f]+/g, ' ').trim();
    const wordCount = bodyText ? bodyText.split(/\\s+/).length : 0;
    const isAuthUrl = /\\/(login|signin|sign-in|auth|sso|oauth)(\\/|$|\\?)/i.test(location.pathname) || /accounts\\.google\\.com|login\\.microsoftonline\\.com/i.test(location.hostname);
    if (hasPw && (isAuthUrl || wordCount < 90)) return { authRequired: true, authReason: 'login page detected' };
    const regions = [];
    const seen = new Set();
    const els = document.querySelectorAll('button,a,h1,h2,h3,[role=button],[role=tab],[role=menuitem],input,select,textarea,pre,code,table,[data-testid],[aria-label]');
    for (const el of els) {
      if (regions.length >= 200) break;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
      const b = el.getBoundingClientRect();
      if (b.width < 8 || b.height < 8 || b.right < rr.left || b.left > rr.left + rw || b.bottom < rr.top || b.top > rr.top + rh) continue;
      const txt = ((el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || '') + '').replace(/\\s+/g, ' ').trim().slice(0, 80);
      if (!txt) continue;
      const role = el.getAttribute('role') || el.tagName.toLowerCase();
      const box = norm(b);
      const k = txt + ':' + box.x + ':' + box.y;
      if (seen.has(k)) continue;
      seen.add(k);
      regions.push({ text: txt, role, box });
    }
    let highlightBox = undefined;
    if (hl) {
      const hel = document.querySelector(hl);
      if (hel) {
        const hb = hel.getBoundingClientRect();
        if (hb.width > 0 && hb.height > 0) highlightBox = norm(hb);
      }
    }
    const text = ((root ? root.innerText : bodyText) || '').replace(/[\\u0000-\\u001f\\u007f]+/g, ' ').slice(0, 20000);
    return { title: (document.title || '').replace(/[\\u0000-\\u001f\\u007f]/g, ' ').slice(0, 120), text, regions, highlightBox, w: Math.round(rr.width), h: Math.round(rr.height), rect: { left: rr.left, top: rr.top, width: rr.width, height: rr.height } };
  })()`;
}

function captureSize(o: CaptureOptions) {
  const vw = Math.max(320, Math.min(3840, o.viewport?.w ?? (o.mobile ? 390 : 1440)));
  const vh = Math.max(240, Math.min(2160, o.viewport?.h ?? (o.mobile ? 844 : 900)));
  const dpr = Math.max(1, Math.min(3, o.deviceScaleFactor ?? (o.selector ? 2 : 2)));
  return { vw, vh, dpr, timeout: Math.max(2000, Math.min(60_000, o.timeoutMs ?? 20_000)), maxBytes: o.maxBytes ?? (o.recordVideo || /\.mp4$/i ? 80 << 20 : 20 << 20) };
}

async function encodeCapturedFrames(framesDir: string, out: string, fps: number): Promise<{ dur: number; w: number; h: number }> {
  const { ffmpeg } = await ffmpegInfo();
  await fsp.mkdir(path.dirname(out), { recursive: true });
  const r = await _runExec(ffmpeg, ['-v', 'error', '-y', '-framerate', String(fps), '-i', path.join(framesDir, '%04d.png'), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { timeoutMs: 120_000 });
  if (r.code !== 0) throw new FrameError('E_ENGINE_FAILED', `failed to encode captured recording: ${r.stderr.slice(0, 300)}`);
  const files = (await fsp.readdir(framesDir)).filter((f) => f.endsWith('.png'));
  return { dur: Math.round((files.length / fps) * 1000) / 1000, w: 0, h: 0 };
}

/** The page side of a studio recording: a cursor, a click ring, a focus ring and a zoom, all driven frame by frame. */
export function studioScript(accent: string): string {
  return `(() => {
    if (window.__fs) return;
    const A = ${JSON.stringify(accent)};
    const mk = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;pointer-events:none;z-index:2147483647;' + css; return d; };
    const cur = mk('left:0;top:0;width:34px;height:34px;transform-origin:0 0;');
    cur.innerHTML = '<svg width="34" height="34" viewBox="0 0 26 26"><path d="M3 2 L3 21 L8.2 16.4 L11.6 24 L15 22.5 L11.7 15 L19 15 Z" fill="#111" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
    const ring = mk('width:20px;height:20px;border-radius:50%;border:3px solid ' + A + ';opacity:0;');
    const focus = mk('border-radius:10px;border:3px solid ' + A + ';box-shadow:0 0 0 6px ' + A + '33;opacity:0;');
    const attach = () => { const r = document.documentElement; for (const d of [focus, ring, cur]) if (d.parentNode !== r) r.appendChild(d); };
    const doc = (x, y) => [x + window.scrollX, y + window.scrollY];
    window.__fs = {
      cursor(x, y) { attach(); const [dx, dy] = doc(x, y); cur.style.left = (dx - 3) + 'px'; cur.style.top = (dy - 2) + 'px'; },
      press(s) { cur.style.transform = 'scale(' + s + ')'; },
      ripple(x, y, u) { attach(); const [dx, dy] = doc(x, y); const r = 10 + 34 * u; ring.style.width = ring.style.height = (2 * r) + 'px'; ring.style.left = (dx - r) + 'px'; ring.style.top = (dy - r) + 'px'; ring.style.opacity = String(u >= 1 ? 0 : 0.9 * (1 - u)); },
      focus(b, o) { attach(); if (!b) { focus.style.opacity = '0'; return; } const p = 6; focus.style.left = (b.left + window.scrollX - p) + 'px'; focus.style.top = (b.top + window.scrollY - p) + 'px'; focus.style.width = (b.width + 2 * p) + 'px'; focus.style.height = (b.height + 2 * p) + 'px'; focus.style.opacity = String(o); },
      box(sel) { const el = document.activeElement; if (!el || el === document.body) return null; const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; },
    };
  })()`;
}

/** Ease in and out (smoothstep), 0..1. */
const ease = (u: number) => u * u * (3 - 2 * u);

async function captureWithCdp(u: URL, out: string, o: CaptureOptions): Promise<Capture> {
  const { vw, vh, dpr, timeout, maxBytes } = captureSize(o);
  const allowed = new Set(o.hosts.map((h) => h.toLowerCase()));
  const dnsCache = new Map<string, boolean>();
  const blocked: string[] = [];
  let redirectedOff = '', finalNav = '', rebound = '';
  const page = await ChromePage.launch({ allowFileAccess: false });
  const framesDir = (o.recordVideo || /\.mp4$/i.test(out)) ? await fsp.mkdtemp(path.join(_osTmpdir(), 'frame-cap-')) : undefined;
  try {
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
    const tree = (await page.send('Page.getFrameTree')) as { frameTree: { frame: { id: string } } };
    const mainFrameId = tree.frameTree.frame.id;
    await page.send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: dpr, mobile: !!o.mobile });
    if (o.colorScheme) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: o.colorScheme }] }).catch(() => undefined);
    await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => { const allow = new Set(${JSON.stringify([...allowed])}); const Orig = window.WebSocket; window.WebSocket = function(u, p) { try { const h = new URL(u, location.href).hostname.toLowerCase(); if (!allow.has(h)) throw new DOMException('Blocked by capture policy', 'SecurityError'); } catch (e) { throw e; } return new Orig(u, p); }; window.WebSocket.prototype = Orig.prototype; })()`,
    });
    const studio = o.studio && (o.recordVideo || /\.mp4$/i.test(out)) ? o.studio : undefined;
    if (studio) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('DOMContentLoaded', () => { ${studioScript(studio.accent ?? '#4C8DFF')} })` });
    const inflight = new Set<Promise<void>>();
    page.on('Fetch.requestPaused', (rawParams) => {
      const params = rawParams as { requestId: string; request: { url: string; method: string; headers?: Record<string, string> }; resourceType?: string; frameId?: string };
      const p = (async () => {
        const { requestId, request, resourceType, frameId } = params;
        const url = request.url;
        if (url.startsWith('data:') || url.startsWith('blob:')) {
          await page.send('Fetch.continueRequest', { requestId }).catch(() => undefined);
          return;
        }
        const nav = resourceType === 'Document' && frameId === mainFrameId;
        let h = ''; try { h = new URL(url).hostname.toLowerCase(); } catch { /* invalid */ }
        if (nav) {
          if (!allowed.has(h)) { blocked.push(url); redirectedOff = redirectedOff || url; await page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => undefined); return; }
          if (!(await authorizedNameIsPublic(h, dnsCache))) { blocked.push(url); rebound = rebound || h; await page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => undefined); return; }
        } else if (!(await subresourceAllowed(url, allowed, dnsCache))) {
          blocked.push(url);
          await page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => undefined);
          return;
        }
        try {
          let next = url;
          let resp = await fetch(next, { method: request.method || 'GET', headers: request.headers as Record<string, string> | undefined, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
          for (let hop = 0; resp.status >= 300 && resp.status < 400 && resp.headers.get('location'); hop++) {
            next = new URL(resp.headers.get('location')!, next).href;
            let nh = ''; try { nh = new URL(next).hostname.toLowerCase(); } catch { /* invalid */ }
            const ok = hop < 5 && (nav ? allowed.has(nh) && /^https?:$/.test(new URL(next).protocol) && await authorizedNameIsPublic(nh, dnsCache) : await subresourceAllowed(next, allowed, dnsCache));
            if (!ok) { blocked.push(next); if (nav) redirectedOff = redirectedOff || next; await page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => undefined); return; }
            resp = await fetch(next, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeout) });
          }
          if (nav) finalNav = next;
          const buf = Buffer.from(await resp.arrayBuffer());
          const responseHeaders: { name: string; value: string }[] = [];
          resp.headers.forEach((value, name) => {
            const lower = name.toLowerCase();
            if (lower !== 'content-encoding' && lower !== 'content-length' && lower !== 'transfer-encoding') responseHeaders.push({ name, value });
          });
          await page.send('Fetch.fulfillRequest', { requestId, responseCode: resp.status, responseHeaders, body: buf.toString('base64') }).catch(() => undefined);
        } catch {
          await page.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => undefined);
        }
      })();
      inflight.add(p);
      void p.finally(() => inflight.delete(p));
    });
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    let loadFired = false;
    page.on('Page.loadEventFired', () => { loadFired = true; });
    const navRes = (await page.send('Page.navigate', { url: u.href }, { timeoutMs: timeout })) as { errorText?: string };
    const deadline = Date.now() + timeout;
    while (!loadFired && Date.now() < deadline && !redirectedOff && !rebound && !navRes.errorText) {
      await new Promise((r) => setTimeout(r, 40));
    }
    if (rebound) throw new FrameError('E_SECURITY', `authorized host ${rebound} resolves to a private address (DNS rebinding or an internal host)`, 'authorize the IP literal or a loopback name explicitly if an internal page is intended');
    if (redirectedOff) throw new FrameError('E_SECURITY', `the page redirected to an unauthorized destination (${redirectedOff.slice(0, 120)})`);
    if (navRes.errorText && !finalNav) throw new FrameError('E_SECURITY', `navigation refused (${navRes.errorText})`);
    for (let i = 0; i < 20 && inflight.size > 0; i++) await Promise.race([Promise.allSettled([...inflight]), new Promise((r) => setTimeout(r, 50))]);
    if (o.waitFor) {
      const waitDeadline = Date.now() + Math.min(timeout, 10_000);
      while (Date.now() < waitDeadline) {
        const found = await page.eval<boolean>(`!!(document.querySelector(${JSON.stringify(o.waitFor)}) || (document.body && document.body.innerText.includes(${JSON.stringify(o.waitFor)})))`).catch(() => false);
        if (found) break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    if (o.scrollTo !== undefined) {
      await page.eval(typeof o.scrollTo === 'number'
        ? `window.scrollTo({ top: ${Math.max(0, o.scrollTo)}, behavior: 'instant' })`
        : `document.querySelector(${JSON.stringify(o.scrollTo)})?.scrollIntoView({ block: 'center', behavior: 'instant' })`).catch(() => undefined);
    }
    const markers: CaptureMarker[] = [];
    const lens = { z: 1, x: vw / 2, y: vh / 2 };
    const wantVideo = Boolean(framesDir);
    let frameIndex = 0;
    const snapFrame = async () => {
      if (!framesDir) return;
      if (o.redact?.length) await page.eval(redactScript(o.redact)).catch(() => undefined);
      // A studio zoom is a camera move: the region around the point, captured at Z times the scale (sharp, not upscaled).
      let clip: Record<string, number> | undefined;
      if (lens.z > 1.0005) {
        const [sx, sy] = (await page.eval<[number, number]>('[window.scrollX, window.scrollY]').catch(() => [0, 0])) ?? [0, 0];
        const w = vw / lens.z, h = vh / lens.z;
        clip = { x: sx + lens.x * (1 - 1 / lens.z), y: sy + lens.y * (1 - 1 / lens.z), width: w, height: h, scale: lens.z };
      }
      const r = (await page.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true, captureBeyondViewport: false, ...(clip && { clip }) })) as { data: string };
      await fsp.writeFile(path.join(framesDir, `${String(frameIndex++).padStart(4, '0')}.png`), Buffer.from(r.data, 'base64'));
    };
    const fps = studio ? Math.max(8, Math.min(30, Math.round(studio.fps ?? 20))) : 10;
    let simTime = 0;
    const results: CaptureStepResult[] = [];
    if (studio) {
      await page.eval(studioScript(studio.accent ?? '#4C8DFF')).catch(() => undefined);
      await recordStudio(page, o.steps ?? [], studio, { vw, vh, fps }, lens, async () => { await snapFrame(); simTime += 1 / fps; }, () => simTime, markers, results);
    }
    if (wantVideo && !studio) await snapFrame();
    for (const [si, st] of (studio ? [] : o.steps ?? []).entries()) {
      let pt: { x: number; y: number; box?: { x: number; y: number; w: number; h: number } } | undefined;
      const tg = stepTarget(st);
      if (tg) pt = await page.eval<typeof pt>(targetScript(tg)).catch(() => undefined);
      if ((st.action === 'click' || st.action === 'hover') && pt) {
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
        if (st.action === 'click') {
          await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
          await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
        }
      } else if (st.action === 'type' && (st.text ?? st.value) !== undefined) {
        if (pt) {
          await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
          await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
          await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
        }
        if (pt) await page.eval('document.activeElement && document.activeElement.select && document.activeElement.select()').catch(() => undefined);
        await page.send('Input.insertText', { text: String(st.value ?? st.text ?? '') });
      } else if (st.action === 'scroll') {
        await page.eval(`window.scrollBy({ top: ${Number(st.value ?? 320)}, behavior: 'instant' })`).catch(() => undefined);
      }
      const verified = st.expect ? await waitFor(() => page.eval<boolean>(expectScript(st.expect!)).catch(() => false)) : undefined;
      results.push({ step: si, action: st.action, found: !tg || !!pt, ...(verified !== undefined && { verified, expect: st.expect }) });
      if (tg || st.text) markers.push({ t: Math.round(simTime * 1000) / 1000, label: st.label ?? st.text ?? tg?.text ?? st.selector ?? st.action, step: si, action: st.action, ...(verified !== undefined && { verified }), ...(pt?.box && { box: pt.box }) });
      const ticks = wantVideo ? Math.max(1, Math.round((st.holdMs ?? 500) / (1000 / fps))) : 1;
      for (let ti = 0; ti < ticks; ti++) {
        await new Promise((r) => setTimeout(r, wantVideo ? 100 : (st.holdMs ?? 150)));
        if (wantVideo) { await snapFrame(); simTime += 1 / fps; }
      }
    }
    const finalUrl = finalNav || await page.eval<string>('location.href').catch(() => u.href);
    if (!allowed.has(new URL(finalUrl).hostname.toLowerCase())) throw new FrameError('E_SECURITY', 'the page redirected to an unauthorized host');
    if (o.highlight && o.bakeHighlight) {
      await page.eval(`(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(`${o.highlight}{outline:4px solid #22D3EE !important;outline-offset:3px !important;border-radius:6px}`)}; document.head.appendChild(s); })()`).catch(() => undefined);
    }
    const info = await page.eval<{ missingSelector?: string; authRequired?: boolean; authReason?: string; title?: string; text?: string; regions?: CaptureRegion[]; highlightBox?: Capture['highlightBox']; w?: number; h?: number; rect?: { left: number; top: number; width: number; height: number } }>(inspectDomScript(o.selector, o.highlight, o.redact ?? []));
    if (info?.authRequired) throw new FrameError('E_SECURITY', 'sign-in required: needs a user/agent capture', info.authReason ?? 'sign in locally or capture the screen manually and fulfill the requirement');
    if (info?.missingSelector) throw new FrameError('E_NOT_FOUND', `selector ${info.missingSelector} not found on the page`);
    await fsp.mkdir(path.dirname(out), { recursive: true });
    let kind: 'image' | 'video' = 'image';
    let dur: number | undefined;
    if (framesDir) {
      const enc = await encodeCapturedFrames(framesDir, out, fps);
      kind = 'video'; dur = enc.dur;
    } else {
      const clip = o.selector && info?.rect ? { x: Math.max(0, info.rect.left), y: Math.max(0, info.rect.top), width: Math.max(1, info.rect.width), height: Math.max(1, info.rect.height), scale: 1 } : undefined;
      const metrics = o.fullPage ? await page.send('Page.getLayoutMetrics').catch(() => undefined) as { cssContentSize?: { width: number; height: number } } | undefined : undefined;
      const ssParams: Record<string, unknown> = { format: 'png', optimizeForSpeed: true, ...(clip ? { clip } : o.fullPage && metrics?.cssContentSize ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: metrics.cssContentSize.width, height: metrics.cssContentSize.height, scale: 1 } } : {}) };
      const r = (await page.send('Page.captureScreenshot', ssParams)) as { data: string };
      const buf = Buffer.from(r.data, 'base64');
      if (buf.length > maxBytes) throw new FrameError('E_MEDIA', `capture is ${buf.length} bytes (limit ${maxBytes})`);
      await fsp.writeFile(out, buf);
    }
    const buf = await fsp.readFile(out);
    if (buf.length > maxBytes) throw new FrameError('E_MEDIA', `capture is ${buf.length} bytes (limit ${maxBytes})`);
    return {
      blocked: blocked.slice(0, 50), text: info?.text ?? '', file: out, kind,
      w: Math.round((info?.w ?? vw) * (kind === 'image' ? dpr : 1)), h: Math.round((info?.h ?? vh) * (kind === 'image' ? dpr : 1)),
      ...(dur !== undefined && { dur }),
      bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), url: u.href, finalUrl, title: info?.title ?? '',
      ...(o.selector && { selector: o.selector }), annotated: Boolean(o.highlight && o.bakeHighlight),
      ...(info?.highlightBox && { highlightBox: info.highlightBox }),
      ...(info?.regions?.length && { regions: info.regions }),
      ...(markers.length && { markers }),
      ...(results.length && { steps: results }),
      at: new Date().toISOString(),
    };
  } finally {
    await page.close();
    if (framesDir) await fsp.rm(framesDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * The steps of a studio recording, frame by frame: the cursor glides (eased) to each target while the view zooms onto
 * it, a click shows a ring, typing comes a letter at a time inside a focus ring, scrolling glides. Markers hold the
 * moment of each click or keystroke run, so an edit can land them on the words that name them.
 */
async function recordStudio(page: ChromePage, steps: CaptureStep[], so: StudioOptions, v: { vw: number; vh: number; fps: number }, lens: { z: number; x: number; y: number }, frame: () => Promise<void>, now: () => number, markers: CaptureMarker[], results: CaptureStepResult[]): Promise<void> {
  const Z = Math.max(1, Math.min(2.5, so.zoom ?? 1.5)), fps = v.fps, cps = Math.max(4, Math.min(40, so.cps ?? 14));
  const ev = (js: string) => page.eval(`window.__fs && ${js}`).catch(() => undefined);
  const frames = (sec: number) => Math.max(1, Math.round(sec * fps));
  let cur = { x: v.vw * 0.82, y: v.vh * 0.78 }, z = 1, zAt = { x: v.vw / 2, y: v.vh / 2 };
  const setZoom = async (to: number, at: { x: number; y: number }) => { z = to; zAt = at; lens.z = to; lens.x = at.x; lens.y = at.y; };
  await ev(`__fs.cursor(${cur.x}, ${cur.y})`);
  for (let k = 0; k < frames(0.6); k++) await frame();
  const glideScroll = async (dy: number) => {
    if (Math.abs(dy) < 2) return;
    const n = frames(Math.min(1.4, 0.45 + Math.abs(dy) / 1400));
    let done = 0;
    for (let k = 1; k <= n; k++) {
      const want = Math.round(dy * ease(k / n));
      await page.eval(`window.scrollBy(0, ${want - done})`).catch(() => undefined);
      done = want;
      await ev(`__fs.cursor(${cur.x}, ${cur.y})`);
      await frame();
    }
  };
  const zoomOut = async () => {
    if (z <= 1.0005) return;
    const z0 = z, n = frames(0.4);
    for (let k = 1; k <= n; k++) { await setZoom(1 + (z0 - 1) * (1 - ease(k / n)), zAt); await frame(); }
  };
  for (const [si, st] of steps.entries()) {
    const tg = stepTarget(st);
    let pt: { x: number; y: number; box?: { x: number; y: number; w: number; h: number } } | undefined;
    if (tg) {
      pt = await page.eval<typeof pt>(targetScript(tg, false)).catch(() => undefined);
      // Off the middle of the view: glide there first (the view never jumps).
      if (pt && (pt.y < v.vh * 0.2 || pt.y > v.vh * 0.8)) {
        await zoomOut();
        await glideScroll(pt.y - v.vh * 0.5);
        pt = await page.eval<typeof pt>(targetScript(tg, false)).catch(() => undefined);
      }
    }
    const pointer = st.action === 'click' || st.action === 'hover' || st.action === 'type';
    if (pointer && pt) {
      // Glide to the target while the view eases in onto it.
      const from = { ...cur }, n = frames(0.65), zoomTo = Z, z0 = z;
      for (let k = 1; k <= n; k++) {
        const e = ease(k / n);
        cur = { x: from.x + (pt.x - from.x) * e, y: from.y + (pt.y - from.y) * e };
        await ev(`__fs.cursor(${cur.x}, ${cur.y})`);
        if (zoomTo !== z0 || z > 1) await setZoom(z0 + (zoomTo - z0) * e, { x: pt.x, y: pt.y });
        await frame();
      }
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
    }
    let typed = '';
    if (st.action === 'hover' && pt) markers.push({ t: Math.round(now() * 1000) / 1000, label: st.label ?? tg?.text ?? st.selector ?? 'hover', step: si, action: 'hover', ...(pt.box && { box: pt.box }) });
    if ((st.action === 'click' || st.action === 'type') && pt) {
      markers.push({ t: Math.round(now() * 1000) / 1000, label: st.label ?? st.text ?? tg?.text ?? st.selector ?? st.action, step: si, action: st.action, ...(pt.box && { box: pt.box }) });
      await ev('__fs.press(0.82)');
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      const n = frames(0.35);
      for (let k = 1; k <= n; k++) { await ev(`__fs.ripple(${pt.x}, ${pt.y}, ${k / n})`); if (k === 2) await ev('__fs.press(1)'); await frame(); }
    }
    if (st.action === 'type' && (st.text ?? st.value) !== undefined) {
      typed = String(st.value ?? st.text ?? '');
      if (pt) await page.eval('document.activeElement && document.activeElement.select && document.activeElement.select()').catch(() => undefined);
      await ev(`__fs.focus(__fs.box(), 1)`);
      const per = Math.max(1, Math.round(cps / fps));
      for (let k = 0; k < typed.length; k += per) {
        await page.send('Input.insertText', { text: typed.slice(k, k + per) });
        await ev(`__fs.focus(__fs.box(), 1)`);
        for (let w = 0; w < Math.max(1, Math.round(fps / cps)); w++) await frame();
      }
    } else if (st.action === 'scroll') {
      await zoomOut();
      await glideScroll(Number(st.value ?? 320));
    }
    const verified = st.expect ? await waitFor(() => page.eval<boolean>(expectScript(st.expect!)).catch(() => false)) : undefined;
    results.push({ step: si, action: st.action, found: !tg || !!pt, ...(verified !== undefined && { verified, expect: st.expect }) });
    if (!pointer && (tg || st.text)) markers.push({ t: Math.round(now() * 1000) / 1000, label: st.label ?? st.text ?? tg?.text ?? st.selector ?? st.action, step: si, action: st.action, ...(verified !== undefined && { verified }) });
    // A page that loaded anew has lost the overlay: bring it back where the cursor is.
    await page.eval(studioScript(so.accent ?? '#4C8DFF')).catch(() => undefined);
    await ev(`__fs.cursor(${cur.x}, ${cur.y})`);
    for (let k = 0; k < frames((st.holdMs ?? 700) / 1000); k++) await frame();
    if (typed) await ev('__fs.focus(null, 0)');
    if (st.action !== 'hover' && st.action !== 'wait') await zoomOut();
  }
  for (let k = 0; k < frames(0.4); k++) await frame();
}

export async function captureUrl(raw: string, out: string, o: CaptureOptions): Promise<Capture> {
  const u = checkCaptureUrl(raw, o.hosts);
  if (o.engine === 'cdp' || (o.studio && o.engine !== 'playwright' && findChrome())) {
    if (findChrome()) return captureWithCdp(u, out, o);
    throw new FrameError('E_ENGINE_MISSING', 'CDP capture requested but no Chromium/Edge executable was found', 'install Chrome/Edge or set FRAME_CHROME');
  }
  const pw: { chromium: { launch: (o: Record<string, unknown>) => Promise<any> } } | undefined = o.engine === 'playwright' ? await loadPlaywright() : await loadPlaywright();
  if (!pw?.chromium) {
    if (o.engine === 'playwright') throw new FrameError('E_ENGINE_MISSING', 'Playwright capture requested but playwright is not installed');
    if (findChrome()) return captureWithCdp(u, out, o);
    throw new FrameError('E_ENGINE_MISSING', 'browser capture needs a local Playwright or Chromium/Edge executable', 'or capture the screen yourself and fulfill the requirement with a file');
  }
  const { vw, vh, dpr, timeout, maxBytes } = captureSize(o);
  const exe = process.env.FRAME_CHROMIUM ?? (await fsp.access('/opt/pw-browsers/chromium').then(() => undefined, () => undefined));
  const browser = await pw.chromium.launch({ headless: true, ...(exe && { executablePath: exe }) });
  const allowed = new Set(o.hosts.map((h) => h.toLowerCase()));
  const framesDir = (o.recordVideo || /\.mp4$/i.test(out)) ? await fsp.mkdtemp(path.join(_osTmpdir(), 'frame-cap-')) : undefined;
  try {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: dpr, isMobile: !!o.mobile, colorScheme: o.colorScheme, acceptDownloads: false, serviceWorkers: 'block' });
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
    if (rebound) throw new FrameError('E_SECURITY', `authorized host ${rebound} resolves to a private address (DNS rebinding or an internal host)`, 'authorize the IP literal or a loopback name explicitly if an internal page is intended');
    if (redirectedOff) throw new FrameError('E_SECURITY', `the page redirected to an unauthorized destination (${redirectedOff.slice(0, 120)})`);
    const finalUrl = finalNav || page.url();
    if (!allowed.has(new URL(finalUrl).hostname.toLowerCase())) throw new FrameError('E_SECURITY', 'the page redirected to an unauthorized host');
    if (o.waitFor) {
      await page.waitForFunction(`Boolean(document.querySelector(${JSON.stringify(o.waitFor)}) || document.body?.innerText.includes(${JSON.stringify(o.waitFor)}))`, null, { timeout: Math.min(timeout, 10_000) }).catch(() => undefined);
    }
    if (o.scrollTo !== undefined) {
      await page.evaluate(typeof o.scrollTo === 'number'
        ? `window.scrollTo({ top: ${Math.max(0, o.scrollTo)}, behavior: 'instant' })`
        : `document.querySelector(${JSON.stringify(o.scrollTo)})?.scrollIntoView({ block: 'center', behavior: 'instant' })`).catch(() => undefined);
    }
    const markers: CaptureMarker[] = [];
    let frameIndex = 0;
    const fps = 10;
    let simTime = 0;
    const snap = async () => { if (!framesDir) return; if (o.redact?.length) await page.evaluate(redactScript(o.redact)).catch(() => undefined); await page.screenshot({ path: path.join(framesDir, `${String(frameIndex++).padStart(4, '0')}.png`) }); };
    if (framesDir) await snap();
    const results: CaptureStepResult[] = [];
    for (const [si, st] of (o.steps ?? []).entries()) {
      const tg = stepTarget(st);
      const pt = tg ? await page.evaluate(targetScript(tg)).catch(() => undefined) as { x: number; y: number; box: CaptureMarker['box'] } | undefined : undefined;
      if ((st.action === 'click' || st.action === 'hover' || st.action === 'type') && pt) {
        await page.mouse.move(pt.x, pt.y).catch(() => undefined);
        if (st.action !== 'hover') await page.mouse.click(pt.x, pt.y).catch(() => undefined);
      }
      if (st.action === 'type' && (st.text ?? st.value) !== undefined) {
        if (pt) await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A').catch(() => undefined);
        await page.keyboard.type(String(st.value ?? st.text ?? '')).catch(() => undefined);
      } else if (st.action === 'scroll') await page.evaluate(`window.scrollBy({ top: ${Number(st.value ?? 320)}, behavior: 'instant' })`).catch(() => undefined);
      const verified = st.expect ? await waitFor(() => page.evaluate(expectScript(st.expect!)).catch(() => false) as Promise<boolean>) : undefined;
      results.push({ step: si, action: st.action, found: !tg || !!pt, ...(verified !== undefined && { verified, expect: st.expect }) });
      if (tg || st.text) markers.push({ t: Math.round(simTime * 1000) / 1000, label: st.label ?? st.text ?? tg?.text ?? st.selector ?? st.action, step: si, action: st.action, ...(verified !== undefined && { verified }), ...(pt?.box && { box: pt.box }) });
      const ticks = framesDir ? Math.max(1, Math.round((st.holdMs ?? 500) / (1000 / fps))) : 1;
      for (let ti = 0; ti < ticks; ti++) { await new Promise((r) => setTimeout(r, framesDir ? 100 : (st.holdMs ?? 150))); if (framesDir) { await snap(); simTime += 1 / fps; } }
    }
    if (o.highlight && o.bakeHighlight) await page.addStyleTag({ content: `${o.highlight}{outline:4px solid #22D3EE !important;outline-offset:3px !important;border-radius:6px}` }).catch(() => undefined);
    const info = await page.evaluate(inspectDomScript(o.selector, o.highlight, o.redact ?? []));
    if (info?.authRequired) throw new FrameError('E_SECURITY', 'sign-in required: needs a user/agent capture', info.authReason ?? 'sign in locally or capture the screen manually and fulfill the requirement');
    if (info?.missingSelector) throw new FrameError('E_NOT_FOUND', `selector ${info.missingSelector} not found on the page`);
    await fsp.mkdir(path.dirname(out), { recursive: true });
    let kind: 'image' | 'video' = 'image';
    let dur: number | undefined;
    if (framesDir) {
      const enc = await encodeCapturedFrames(framesDir, out, fps);
      kind = 'video'; dur = enc.dur;
    } else {
      const target = o.selector ? await page.$(o.selector) : null;
      if (o.selector && !target) throw new FrameError('E_NOT_FOUND', `selector ${o.selector} not found on the page`);
      const buf: Buffer = target ? await target.screenshot({ type: 'png', timeout }) : await page.screenshot({ type: 'png', fullPage: !!o.fullPage, timeout });
      if (buf.length > maxBytes) throw new FrameError('E_MEDIA', `capture is ${buf.length} bytes (limit ${maxBytes})`);
      await fsp.writeFile(out, buf);
    }
    const buf = await fsp.readFile(out);
    if (buf.length > maxBytes) throw new FrameError('E_MEDIA', `capture is ${buf.length} bytes (limit ${maxBytes})`);
    return {
      blocked: blocked.slice(0, 50), text: info?.text ?? '', file: out, kind,
      w: Math.round((info?.w ?? vw) * (kind === 'image' ? dpr : 1)), h: Math.round((info?.h ?? vh) * (kind === 'image' ? dpr : 1)),
      ...(dur !== undefined && { dur }),
      bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), url: u.href, finalUrl, title: info?.title ?? '',
      ...(o.selector && { selector: o.selector }), annotated: Boolean(o.highlight && o.bakeHighlight),
      ...(info?.highlightBox && { highlightBox: info.highlightBox }),
      ...(info?.regions?.length && { regions: info.regions }),
      ...(markers.length && { markers }),
      ...(results.length && { steps: results }),
      at: new Date().toISOString(),
    };
  } finally {
    await browser.close().catch(() => undefined);
    if (framesDir) await fsp.rm(framesDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

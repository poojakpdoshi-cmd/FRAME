/**
 * FRAME Phase 13 — visual requirement acquisition.
 *
 * Content understanding → visual requirement → asset discovery → acquisition → verification → (production resumes:
 * composition → render → inspection → correction). Provider-neutral: each requirement lists which providers could
 * satisfy it here and why/why not (capability discovery + authorization), and carries exact instructions an agent
 * with screenshot/browser tools can follow. A genuine requirement is never satisfied by stock or generated media.
 *
 * Everything acquired is untrusted: verified for type, size, dimensions, blankness and duplication before it enters
 * the library with provenance, acquisition method, source, authenticity (captured vs declared) and a content hash.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { FrameError, hashOf } from '../../core/src/index.ts';
import { hamming, estimateGlyphHeightPx, type LibraryEntry } from '../../media/src/library.ts';
import { runBinary } from '../../media/src/exec.ts';
import { browserCapability, captureUrl, type CaptureStep } from '../../media/src/capture.ts';
import { extractFrameText } from '../../media/src/footage.ts';
import type { Opportunity } from '../../story/src/understanding.ts';

export interface CaptureAuth {
  /** Hosts the user authorized FRAME to open in a fresh, signed-out browser. */
  hosts: string[];
  /** Where to capture: by requirement id, by product name (case-insensitive), or `*`. */
  urls?: Record<string, string>;
  /** Optional interface region and highlight by requirement id or product. */
  selector?: Record<string, string>; highlight?: Record<string, string>;
  viewport?: { w: number; h: number };
  deviceScaleFactor?: number;
  mobile?: boolean;
  colorScheme?: 'dark' | 'light';
  redact?: string[];
  steps?: Record<string, CaptureStep[]>;
  recordVideo?: Record<string, boolean>;
}
export interface Provider { name: 'library' | 'browser-capture' | 'agent' | 'user' | 'stock' | 'generation'; available: boolean; why: string }
export interface Requirement {
  id: string; opportunity: string; at: [number, number]; priority: string; describe: string; product?: string; parts: string[];
  source?: string;
  genuine: boolean; treatment: string; status: 'satisfied' | 'open' | 'acquired' | 'unavailable';
  asset?: string; providers: Provider[]; instructions: string; attempts: { at: string; via: string; result: string }[];
}
export interface Acquisition { requirements: Requirement[]; updated: string }

const LIMITS = { imageBytes: 25 << 20, videoBytes: 500 << 20, minW: 480, minH: 270 };

export function requirementsFrom(opps: Opportunity[], prev: Acquisition | undefined, ctx: { production: string; browser: { available: boolean; why: string }; capture?: CaptureAuth }): Requirement[] {
  const out: Requirement[] = [];
  for (const o of opps.filter((x) => x.kind === 'supporting-visual' && x.need)) {
    const n = o.need!;
    const product = o.purpose.match(/^show (.+?)(?: \(|$| while)/)?.[1];
    const parts = n.query.split(/\s+/).filter((t) => t && t.toLowerCase() !== product?.toLowerCase());
    const id = `r-${o.id}`;
    const old = prev?.requirements.find((r) => r.id === id);
    const url = ctx.capture?.urls?.[id] ?? (product && Object.entries(ctx.capture?.urls ?? {}).find(([k]) => k.toLowerCase() === product.toLowerCase())?.[1]) ?? ctx.capture?.urls?.['*'];
    const providers: Provider[] = [
      { name: 'library', available: true, why: n.found ? `found ${n.found.asset}` : 'no genuine capture in the library shows this' },
      { name: 'browser-capture', available: ctx.browser.available && !!url && !!ctx.capture?.hosts.length, why: !ctx.browser.available ? ctx.browser.why : !url ? 'no authorized URL for this product (constraints.capture.urls)' : `authorized: ${new URL(url).hostname}` },
      { name: 'agent', available: true, why: 'an agent with screenshot or screen-recording tools can fulfill it' },
      { name: 'user', available: true, why: 'the user can supply a capture' },
      { name: 'stock', available: false, why: n.genuine ? 'a genuine interface is required: stock cannot stand in' : 'no licensed stock provider configured' },
      { name: 'generation', available: false, why: n.genuine ? 'a genuine interface is required: generated media would fabricate it' : 'no authorized generation provider configured' },
    ];
    const call = `video_plan {mode:"produce", action:"fulfill", id:"${ctx.production}", requirement:"${id}", path:"<capture.png|.mp4>"}`;
    out.push({
      id, opportunity: o.id, ...(o.source && { source: o.source }), at: o.at, priority: o.priority, describe: n.describe, ...(product && { product }), parts, genuine: n.genuine, treatment: o.treatment ?? 'supporting visual',
      status: n.found ? (old?.status === 'acquired' ? 'acquired' : 'satisfied') : old?.status === 'unavailable' ? 'unavailable' : 'open', ...(n.found && { asset: n.found.asset }),
      providers, attempts: old?.attempts ?? [],
      instructions: n.found ? '' : `Capture ${n.describe.replace(/^a genuine /, 'a genuine ')} (the real interface, ${o.at[0]}–${o.at[1]} s of the source). Then ${call}${url ? ` — or let FRAME capture ${url} itself (authorized)` : ''}. Never a mockup, stock or generated image.`,
    });
  }
  return out;
}

/** Verify an acquired file before it may enter the library. Returns rejection reasons (empty when acceptable). */
export async function verifyAcquired(ffmpeg: string, file: string, lib: LibraryEntry[], probe: { kind?: string; w?: number; h?: number; dur?: number; dhash?: string; bytes: number; sha256: string }): Promise<string[]> {
  const why: string[] = [];
  if (probe.kind !== 'image' && probe.kind !== 'video') why.push(`not an image or video (${probe.kind ?? 'unknown'})`);
  if (probe.bytes > (probe.kind === 'video' ? LIMITS.videoBytes : LIMITS.imageBytes)) why.push(`too large (${probe.bytes} bytes)`);
  const minDim = Math.min(probe.w ?? 0, probe.h ?? 0), maxDim = Math.max(probe.w ?? 0, probe.h ?? 0);
  if (minDim < LIMITS.minH || maxDim < LIMITS.minW) why.push(`too small to be readable (${probe.w}×${probe.h}; needs ≥ ${LIMITS.minW}×${LIMITS.minH} or mobile ${LIMITS.minH}×${LIMITS.minW})`);
  const dup = lib.find((e) => e.sha256 === probe.sha256);
  if (dup) why.push(`duplicate of ${dup.id}`);
  else if (probe.dhash) {
    const near = lib.find((e) => e.dhash && hamming(probe.dhash!, e.dhash) <= 3);
    if (near) why.push(`near-duplicate of ${near.id}`);
  }
  // Blank / failed captures: sample up to 4 frames for video so a dark fade-in isn't misread and static blanks fail.
  const vf = probe.kind === 'video' ? 'fps=1,scale=64:36:flags=area,format=gray' : 'scale=64:36:flags=area,format=gray';
  const g = await runBinary(ffmpeg, ['-v', 'error', ...(probe.kind === 'video' ? ['-t', '4'] : []), '-i', file, ...(probe.kind === 'video' ? ['-frames:v', '4'] : ['-frames:v', '1']), '-vf', vf, '-f', 'rawvideo', '-'], { maxBytes: 4 * 64 * 36 + 64 }).catch(() => undefined);
  const frameSz = 64 * 36;
  if (!g || g.length < frameSz) why.push('the file cannot be decoded');
  else {
    const nFrames = Math.floor(g.length / frameSz);
    let maxSd = 0, maxMotion = 0;
    let prevPx: number[] | undefined;
    for (let fi = 0; fi < nFrames; fi++) {
      const px = [...g.subarray(fi * frameSz, (fi + 1) * frameSz)];
      const m = px.reduce((s, v) => s + v, 0) / px.length;
      const sd = Math.sqrt(px.reduce((s, v) => s + (v - m) ** 2, 0) / px.length);
      if (sd > maxSd) maxSd = sd;
      if (prevPx) {
        const diff = px.reduce((s, v, idx) => s + Math.abs(v - prevPx![idx]!), 0) / frameSz;
        if (diff > maxMotion) maxMotion = diff;
      }
      prevPx = px;
    }
    if (maxSd < 4) why.push(`blank capture (luma σ ${maxSd.toFixed(1)})`);
    if (probe.kind === 'video' && (probe.dur ?? 0) >= 1.5 && nFrames >= 2 && maxMotion < 0.25) {
      why.push(`static video capture (inter-frame delta ${maxMotion.toFixed(2)} < 0.25; capture an interactive flow or supply a screenshot)`);
    }
  }
  if (probe.kind === 'image' && probe.w && probe.h) {
    const shownW = Math.min(1080, probe.w);
    const estChars = probe.w > 1800 ? 900 : 120;
    const glyphPx = estimateGlyphHeightPx(shownW, shownW * (probe.h / probe.w), estChars);
    if (glyphPx < 10 && probe.w > 1800) {
      why.push(`full-viewport capture (${probe.w}×${probe.h}) scales glyphs to ~${glyphPx}px in 9:16 mobile view; capture a closer selector/region`);
    }
  }
  return why;
}

export const authFrom = (c: unknown): CaptureAuth | undefined => {
  const a = c as CaptureAuth | undefined;
  if (!a || !Array.isArray(a.hosts) || !a.hosts.length) return undefined;
  return {
    hosts: a.hosts.filter((h) => typeof h === 'string' && /^[a-z0-9.:[\]-]{1,253}$/i.test(h)).slice(0, 20),
    ...(a.urls && { urls: a.urls }), ...(a.selector && { selector: a.selector }), ...(a.highlight && { highlight: a.highlight }),
    ...(a.viewport && { viewport: a.viewport }), ...(a.deviceScaleFactor && { deviceScaleFactor: a.deviceScaleFactor }),
    ...(a.mobile !== undefined && { mobile: a.mobile }), ...(a.colorScheme && { colorScheme: a.colorScheme }),
    ...(a.redact && { redact: a.redact }), ...(a.steps && { steps: a.steps }), ...(a.recordVideo && { recordVideo: a.recordVideo }),
  };
};

/** Capture one requirement with the authorized browser; returns the written file or a reason. */
export async function captureFor(r: Requirement, auth: CaptureAuth, dir: string): Promise<{ file?: string; meta?: Record<string, unknown>; why?: string }> {
  const pick = <T>(m?: Record<string, T>): T | undefined => m?.[r.id] ?? (r.product ? Object.entries(m ?? {}).find(([k]) => k.toLowerCase() === r.product!.toLowerCase())?.[1] : undefined) ?? m?.['*'];
  const url = pick(auth.urls);
  if (!url) return { why: 'no authorized URL' };
  const steps = pick(auth.steps);
  const recordVideo = Boolean(pick(auth.recordVideo) || (steps?.length && r.treatment === 'ui_demo'));
  const ext = recordVideo ? '.mp4' : '.png';
  const out = path.join(dir, `${hashOf(r.id).slice(0, 20)}-${Date.now().toString(36)}${ext}`);
  try {
    const c = await captureUrl(url, out, {
      hosts: auth.hosts,
      ...(auth.viewport && { viewport: auth.viewport }),
      ...(auth.deviceScaleFactor && { deviceScaleFactor: auth.deviceScaleFactor }),
      ...(auth.mobile !== undefined && { mobile: auth.mobile }),
      ...(auth.colorScheme && { colorScheme: auth.colorScheme }),
      ...(auth.redact?.length && { redact: auth.redact }),
      ...(pick(auth.selector) && { selector: pick(auth.selector) }),
      ...(pick(auth.highlight) && { highlight: pick(auth.highlight) }),
      ...(steps?.length && { steps }),
      ...(recordVideo && { recordVideo }),
    });
    // Reject gated login walls or anti-bot pages unless login itself was requested.
    const asksAuth = /\b(login|log in|sign in|password|auth)\b/i.test(`${r.describe} ${r.parts.join(' ')}`);
    if (!asksAuth && /\b(sign in to|log in to|create an account|verify you are human|captcha|enter your password|forgot password)\b/i.test(c.text)) {
      await fsp.rm(out, { force: true });
      return { why: 'captured page is a login or anti-bot wall rather than the interface' };
    }
    // The page must show what the requirement names: a product URL is not evidence of a specific screen.
    const miss = shownParts(r, c.text);
    if (miss.length) { await fsp.rm(out, { force: true }); return { why: `the captured page does not show ${miss.join(', ')}` }; }
    return {
      file: c.file,
      meta: {
        source: c.finalUrl, annotated: c.annotated, title: c.title, selector: c.selector,
        ...(c.highlightBox && { highlightBox: c.highlightBox }),
        ...(c.regions?.length && { regions: c.regions }),
        ...(c.markers?.length && { markers: c.markers }),
      },
    };
  } catch (e) { await fsp.rm(out, { force: true }); return { why: (e as Error).message.slice(0, 200) }; }
}

export const capability = browserCapability;
const ACTIONS = new Set('click tap press select open type drag scroll choose enter go hit use show see look'.split(' '));
const fuzzyWordMatch = (tok: string, words: string[]): boolean => {
  const stem = tok.slice(0, Math.max(4, tok.length - 2));
  if (words.some((w) => w.includes(stem))) return true;
  if (tok.length < 5) return false;
  return words.some((w) => {
    if (Math.abs(w.length - tok.length) > 1) return false;
    let i = 0, j = 0, d = 0;
    while (i < tok.length && j < w.length) {
      if (tok[i] === w[j]) { i++; j++; continue; }
      if (++d > 1) return false;
      if (tok.length > w.length) i++; else if (w.length > tok.length) j++; else { i++; j++; }
    }
    return d + (tok.length - i) + (w.length - j) <= 1;
  });
};
/** Interface parts a requirement names that the captured text does not contain (actions are not visible things). */
export function shownParts(r: Pick<Requirement, 'parts'>, text: string): string[] {
  const t = text.toLowerCase();
  const words = t.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const parts = r.parts.map((x) => x.toLowerCase()).filter((x) => !ACTIONS.has(x) && x.length > 2);
  if (!parts.length) return [];
  return parts.filter((x) => !t.includes(x.slice(0, Math.max(4, x.length - 2))) && !fuzzyWordMatch(x, words));
}

/** Optional OCR verification on manually supplied files when Tesseract is locally available. */
export async function verifyDeclaredOcr(ffmpeg: string, file: string, r: Pick<Requirement, 'parts' | 'describe'>, w?: number, h?: number): Promise<string | undefined> {
  const extracted = await extractFrameText(ffmpeg, file, [0], w, h).catch(() => []);
  const combined = extracted.map((x) => x.text).join(' ').trim();
  if (!combined) return undefined;
  const words = combined.split(/\s+/).filter(Boolean);
  if (words.length < 5) return undefined;
  const asksAuth = /\b(login|log in|sign in|password|auth)\b/i.test(`${r.describe} ${r.parts.join(' ')}`);
  if (!asksAuth && /\b(sign in to|log in to|verify you are human|captcha|enter your password)\b/i.test(combined)) {
    return 'OCR shows a login or anti-bot wall rather than the target interface';
  }
  const miss = shownParts(r, combined);
  if (r.parts.length >= 2 && miss.length === r.parts.length) {
    return `OCR text (${words.slice(0, 8).join(' ')}) does not match expected interface parts (${r.parts.join(', ')})`;
  }
  return undefined;
}
export function assertRequirement(acq: Acquisition | undefined, id: unknown): Requirement {
  const r = acq?.requirements.find((x) => x.id === id);
  if (!r) throw new FrameError('E_NOT_FOUND', `requirement ${String(id)} not found`, 'section:"requirements" lists them');
  return r;
}

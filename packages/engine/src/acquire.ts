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
import { TmepError, hashOf } from '../../core/src/index.ts';
import type { LibraryEntry } from '../../media/src/library.ts';
import { runBinary } from '../../media/src/exec.ts';
import { browserCapability, captureUrl } from '../../media/src/capture.ts';
import type { Opportunity } from '../../story/src/understanding.ts';

export interface CaptureAuth {
  /** Hosts the user authorized FRAME to open in a fresh, signed-out browser. */
  hosts: string[];
  /** Where to capture: by requirement id, by product name (case-insensitive), or `*`. */
  urls?: Record<string, string>;
  /** Optional interface region and highlight by requirement id or product. */
  selector?: Record<string, string>; highlight?: Record<string, string>;
  viewport?: { w: number; h: number };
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
export async function verifyAcquired(ffmpeg: string, file: string, lib: LibraryEntry[], probe: { kind?: string; w?: number; h?: number; bytes: number; sha256: string }): Promise<string[]> {
  const why: string[] = [];
  if (probe.kind !== 'image' && probe.kind !== 'video') why.push(`not an image or video (${probe.kind ?? 'unknown'})`);
  if (probe.bytes > (probe.kind === 'video' ? LIMITS.videoBytes : LIMITS.imageBytes)) why.push(`too large (${probe.bytes} bytes)`);
  if ((probe.w ?? 0) < LIMITS.minW || (probe.h ?? 0) < LIMITS.minH) why.push(`too small to be readable (${probe.w}×${probe.h}; needs ≥ ${LIMITS.minW}×${LIMITS.minH})`);
  const dup = lib.find((e) => e.sha256 === probe.sha256);
  if (dup) why.push(`duplicate of ${dup.id}`);
  // Blank / failed captures: a flat frame (a white page, a black window) shows nothing.
  const g = await runBinary(ffmpeg, ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=64:36:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBytes: 64 * 36 + 16 }).catch(() => undefined);
  if (!g || g.length < 64 * 36) why.push('the file cannot be decoded');
  else { const px = [...g.subarray(0, 64 * 36)]; const m = px.reduce((s, v) => s + v, 0) / px.length; const sd = Math.sqrt(px.reduce((s, v) => s + (v - m) ** 2, 0) / px.length); if (sd < 4) why.push(`blank capture (luma σ ${sd.toFixed(1)})`); }
  return why;
}

export const authFrom = (c: unknown): CaptureAuth | undefined => {
  const a = c as CaptureAuth | undefined;
  if (!a || !Array.isArray(a.hosts) || !a.hosts.length) return undefined;
  return { hosts: a.hosts.filter((h) => typeof h === 'string' && /^[a-z0-9.:[\]-]{1,253}$/i.test(h)).slice(0, 20), ...(a.urls && { urls: a.urls }), ...(a.selector && { selector: a.selector }), ...(a.highlight && { highlight: a.highlight }), ...(a.viewport && { viewport: a.viewport }) };
};

/** Capture one requirement with the authorized browser; returns the written file or a reason. */
export async function captureFor(r: Requirement, auth: CaptureAuth, dir: string): Promise<{ file?: string; meta?: Record<string, unknown>; why?: string }> {
  const key = (m?: Record<string, string>) => m?.[r.id] ?? (r.product && Object.entries(m ?? {}).find(([k]) => k.toLowerCase() === r.product!.toLowerCase())?.[1]) ?? m?.['*'];
  const url = key(auth.urls);
  if (!url) return { why: 'no authorized URL' };
  // Requirement ids are logical ids (multi-source ids can contain ':'); filenames must also work
  // on Windows. Hashing avoids both reserved characters and collisions after sanitization.
  const out = path.join(dir, `${hashOf(r.id).slice(0, 20)}-${Date.now().toString(36)}.png`);
  try {
    const c = await captureUrl(url, out, { hosts: auth.hosts, ...(auth.viewport && { viewport: auth.viewport }), ...(key(auth.selector) && { selector: key(auth.selector) }), ...(key(auth.highlight) && { highlight: key(auth.highlight) }) });
    // The page must show what the requirement names: a product URL is not evidence of a specific screen.
    const miss = shownParts(r, c.text);
    if (miss.length) { await fsp.rm(out, { force: true }); return { why: `the captured page does not show ${miss.join(', ')}` }; }
    return { file: c.file, meta: { source: c.finalUrl, annotated: c.annotated, title: c.title, selector: c.selector } };
  } catch (e) { await fsp.rm(out, { force: true }); return { why: (e as Error).message.slice(0, 200) }; }
}

export const capability = browserCapability;
const ACTIONS = new Set('click tap press select open type drag scroll choose enter go hit use'.split(' '));
/** Interface parts a requirement names that the captured text does not contain (actions are not visible things). */
export function shownParts(r: Pick<Requirement, 'parts'>, text: string): string[] {
  const t = text.toLowerCase();
  const parts = r.parts.map((x) => x.toLowerCase()).filter((x) => !ACTIONS.has(x) && x.length > 2);
  return parts.filter((x) => !t.includes(x.slice(0, Math.max(4, x.length - 2))));
}
export function assertRequirement(acq: Acquisition | undefined, id: unknown): Requirement {
  const r = acq?.requirements.find((x) => x.id === id);
  if (!r) throw new TmepError('E_NOT_FOUND', `requirement ${String(id)} not found`, 'section:"requirements" lists them');
  return r;
}

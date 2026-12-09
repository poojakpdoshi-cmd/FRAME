/**
 * FRAME visual asset engine (Phase 5): a project-local library of images, clips, screen recordings,
 * SVG icons/illustrations, charts, diagrams and reusable compositions, with licence records,
 * content hashes, perceptual hashes, text search, duplicate detection, relevance scoring and
 * timestamped recommendations. When nothing suitable exists it emits a structured asset request
 * instead — and a product demonstration is only ever requested, never synthesized.
 */
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { FrameError } from '../../core/src/index.ts';
import { ffmpegInfo, probe } from './ffmpeg.ts';
import { runBinary } from './exec.ts';

export const LIBRARY_SCHEMA = 'frame.assets/1';
export const ASSET_KINDS = ['image', 'video', 'audio', 'svg', 'screen-recording', 'chart', 'diagram', 'composition', 'stock'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export interface Licence {
  /** SPDX-style id (CC-BY-4.0, CC0-1.0, Apache-2.0…), 'owned' for the user's own material, or 'unknown'. */
  id: string;
  source?: string; attribution?: string; url?: string;
  /**
   * Phase 6: `declared` = stated by the user (not checked); `verified` = independently confirmed by
   * evidence (embedded file metadata or an attribution record naming this file and licence);
   * `unknown` = no licence. Only declared or verified assets are recommended.
   */
  status: 'declared' | 'verified' | 'unknown';
  verification?: { method: 'embedded-metadata' | 'attribution-record'; evidence: string; at: string };
  rightsHolder?: string;
  permission?: string;
  /** @deprecated Phase 5 meaning (a licence was stated); kept equal to `status !== 'unknown'` for old readers. */
  verified: boolean;
}
export interface LibraryRegion { text: string; role: string; box: { x: number; y: number; w: number; h: number } }
export interface LibraryMarker { t: number; label: string; box?: { x: number; y: number; w: number; h: number } }
export interface LibrarySegment { t0: number; t1: number; text: string }
export interface LibraryAudioMeta { bpm?: number; mood: 'calm' | 'upbeat' | 'dramatic' | 'tech' | 'neutral'; energy: 'low' | 'medium' | 'high'; lufs?: number }
export interface LibraryEntry {
  id: string; file: string; kind: AssetKind; title?: string; description?: string; tags: string[];
  w?: number; h?: number; dur?: number; bytes: number; sha256: string;
  /** Audio/music metadata when the asset is an audio track or music bed. */
  audio?: LibraryAudioMeta;
  /** 64-bit difference hash (16 hex chars) of a representative frame; absent for SVG. */
  dhash?: string;
  /** Text visible in the asset (SVG <title>/<text>, or OCR when requested). */
  text?: string;
  /** Semantic regions detected in UI screenshots/captures (normalized box coords). */
  regions?: LibraryRegion[];
  /** Timestamped markers within a video or recorded demo. */
  markers?: LibraryMarker[];
  /** Timestamped speech/OCR transcript segments for long-form video indexing. */
  segments?: LibrarySegment[];
  /** Phase 6: MobileNetV3-large embedding (L2-normalized, 3 decimals) for similarity search. */
  emb?: number[];
  /** Phase 6: ImageNet labels from EfficientNet-Lite2 (p ≥ 0.15), model-derived, searchable. */
  modelTags?: string[];
  licence: Licence;
  provenance: 'user' | 'stock' | 'generated' | 'screen-capture';
  /** A real recording of the product or interface it shows (required for product demonstrations). */
  genuine?: boolean;
  /** Phase 13: how the asset was acquired, from where, for which requirement, and how authentic that makes it.
   *  `captured` = FRAME captured it itself from the stated source; `declared` = a person or agent supplied it and
   *  declared it genuine (FRAME cannot independently confirm what it shows). */
  acquisition?: { method: 'user' | 'agent' | 'browser' | 'library'; source?: string; requirement?: string; production?: string; authenticity: 'captured' | 'declared'; annotated?: boolean; title?: string; at: string };
  added: string;
}
export interface Library { schema: typeof LIBRARY_SCHEMA; entries: LibraryEntry[] }
export type EntryMeta = Partial<Pick<LibraryEntry, 'kind' | 'title' | 'description' | 'tags' | 'provenance' | 'genuine' | 'acquisition' | 'regions' | 'markers' | 'segments' | 'audio'>> & { licence?: Partial<Licence> };

/** Classify music mood & energy deterministically from tags, filename, BPM and dynamics. */
export function classifyAudioMood(meta: { title?: string; tags?: string[]; file?: string; bpm?: number }): LibraryAudioMeta {
  const txt = `${meta.title ?? ''} ${(meta.tags ?? []).join(' ')} ${meta.file ?? ''}`.toLowerCase();
  const bpm = meta.bpm;
  const mood: LibraryAudioMeta['mood'] = /\b(chill|ambient|calm|soft|lofi|piano|acoustic)\b/.test(txt) ? 'calm'
    : /\b(upbeat|hype|fast|pop|fun|dance|energetic|groove)\b/.test(txt) ? 'upbeat'
    : /\b(epic|cinematic|dramatic|tension|orch)\b/.test(txt) ? 'dramatic'
    : /\b(tech|synth|corp|modern|product|minimal)\b/.test(txt) ? 'tech'
    : bpm && bpm >= 122 ? 'upbeat' : bpm && bpm <= 88 ? 'calm' : 'neutral';
  const energy: LibraryAudioMeta['energy'] = (bpm && bpm >= 120) || mood === 'upbeat' || mood === 'dramatic' ? 'high'
    : (bpm && bpm <= 88) || mood === 'calm' ? 'low' : 'medium';
  return { ...(bpm !== undefined && { bpm }), mood, energy };
}

const STOP = new Set('a an and are as at be but by for from has have in is it its of on or that the this to was were will with you your we our i me my they them their there here what when where which who how not no yes do does did can could should would just so if then than into out up down over about also very more most some any all each'.split(' '));
/** Light suffix stripping so "launched", "launches" and "launch" meet. */
const stem = (w: string) => w.length > 5 && w.endsWith('ing') ? w.slice(0, -3) : w.length > 5 && w.endsWith('ed') ? w.slice(0, -2) : w.length > 4 && w.endsWith('es') && /(ch|sh|x|ss)es$/.test(w) ? w.slice(0, -2) : w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;
export const tokens = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= 2 && !STOP.has(w)).map(stem);

// ---------- hashing / probing ----------

async function dhashOf(file: string, t: number | undefined): Promise<string | undefined> {
  const { ffmpeg } = await ffmpegInfo();
  const b = await runBinary(ffmpeg, ['-v', 'error', ...(t !== undefined ? ['-ss', String(t)] : []), '-i', file, '-frames:v', '1', '-vf', 'scale=9:8:flags=area,format=gray', '-f', 'rawvideo', '-']).catch(() => undefined);
  if (!b || b.length < 72) return undefined;
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (b[y * 9 + x]! > b[y * 9 + x + 1]! ? 1n : 0n);
  return bits.toString(16).padStart(16, '0');
}
export const hamming = (a: string, b: string) => { let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; };

function svgInfo(src: string): { w?: number; h?: number; text: string } {
  const num = (re: RegExp) => { const m = src.match(re); return m ? parseFloat(m[1]!) : undefined; };
  const vb = src.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  const w = num(/<svg[^>]*\swidth\s*=\s*["']([\d.]+)/) ?? (vb ? parseFloat(vb[1]!) : undefined);
  const h = num(/<svg[^>]*\sheight\s*=\s*["']([\d.]+)/) ?? (vb ? parseFloat(vb[2]!) : undefined);
  const text = [...src.matchAll(/<(title|desc|text|tspan)[^>]*>([^<]{1,200})</g)].map((m) => m[2]!.trim()).filter(Boolean).join(' ');
  return { w, h, text };
}

export function makeLicence(l: Partial<Licence> = {}): Licence {
  const id = l.id && l.id.trim() ? l.id.trim() : 'unknown';
  const status = id === 'unknown' ? 'unknown' : l.verification ? 'verified' : 'declared';
  return { id, ...(l.source && { source: l.source }), ...(l.attribution && { attribution: l.attribution }), ...(l.url && { url: l.url }), ...(l.rightsHolder && { rightsHolder: l.rightsHolder }), ...(l.permission && { permission: l.permission }), status, ...(l.verification && status === 'verified' && { verification: l.verification }), verified: status !== 'unknown' };
}

/** Accepted spellings of a licence id in metadata or attribution text (e.g. CC-BY-4.0 ↔ "CC BY 4.0" ↔ licenses/by/4.0). */
export function licenceMentioned(id: string, text: string): boolean {
  const t = text.toLowerCase(), m = /^cc-?(by(?:-sa|-nd|-nc|-nc-sa|-nc-nd)?|0)-?(\d\.\d)$/i.exec(id.replace(/\s+/g, '-'));
  if (m) {
    const kind = m[1]!.toLowerCase(), ver = m[2]!;
    if (kind === '0') return /\bcc0\b|publicdomain\/zero/.test(t);
    return t.includes(`licenses/${kind}/${ver}`) || new RegExp(`\\bcc[ -]${kind.replace(/-/g, '[ -]')}[ -]${ver.replace('.', '\\.')}\\b`).test(t);
  }
  return t.includes(id.toLowerCase());
}

/**
 * Independent verification: (1) the file's own metadata (license/copyright/comment tags) names the
 * declared licence, or (2) an attribution record (a text file the user provides, e.g. a dataset's
 * ATTRIBUTION list) has a line naming this file and the declared licence. Nothing else counts.
 */
export async function verifyLicence(e: LibraryEntry, attribution?: { file: string; text: string }): Promise<Licence> {
  if (e.licence.id === 'unknown') return e.licence;
  const at = new Date().toISOString();
  if (attribution) {
    const stem = path.basename(e.file, path.extname(e.file)).toLowerCase();
    const keys = [stem, stem.split(/_crf|_\d{3,4}p/i)[0]!].filter((k) => k.length >= 4);
    const line = attribution.text.split(/\r?\n/).find((l) => keys.some((k) => l.toLowerCase().includes(k)) && licenceMentioned(e.licence.id, l));
    if (line) return makeLicence({ ...e.licence, verification: { method: 'attribution-record', evidence: `${path.basename(attribution.file)}: ${line.trim().slice(0, 200)}`, at } });
  }
  if (e.kind !== 'svg') {
    try {
      const { ffprobe } = await ffmpegInfo();
      const r = await runBinary(ffprobe, ['-v', 'error', '-show_entries', 'format_tags:stream_tags', '-of', 'json', e.file]);
      const tags = JSON.stringify(JSON.parse(r.toString('utf8')));
      const hit = /"(license|licence|copyright|comment|rights)":"([^"]{1,300})"/gi.exec(tags);
      if (hit && licenceMentioned(e.licence.id, hit[2]!)) return makeLicence({ ...e.licence, verification: { method: 'embedded-metadata', evidence: `${hit[1]}: ${hit[2]!.slice(0, 200)}`, at } });
    } catch { /* unreadable metadata: stays declared */ }
  } else {
    const src = await fsp.readFile(e.file, 'utf8').catch(() => '');
    const meta = /<metadata[\s\S]*?<\/metadata>/i.exec(src)?.[0] ?? '';
    if (meta && licenceMentioned(e.licence.id, meta)) return makeLicence({ ...e.licence, verification: { method: 'embedded-metadata', evidence: `svg <metadata>: ${meta.replace(/\s+/g, ' ').slice(0, 200)}`, at } });
  }
  return makeLicence({ ...e.licence, verification: undefined });
}

/** Describe one file for the library (no network, no models). */
export async function describeAsset(file: string, meta: EntryMeta, id: string): Promise<LibraryEntry> {
  const buf = await fsp.readFile(file);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const ext = path.extname(file).toLowerCase();
  const base: Omit<LibraryEntry, 'kind'> = {
    id, file, bytes: buf.length, sha256, tags: [...new Set((meta.tags ?? []).map((t) => t.toLowerCase()))],
    ...(meta.title && { title: meta.title }), ...(meta.description && { description: meta.description }),
    licence: makeLicence(meta.licence),
    provenance: meta.provenance ?? 'user', ...(meta.genuine !== undefined && { genuine: meta.genuine }), ...(meta.acquisition && { acquisition: meta.acquisition }),
    ...(meta.regions?.length && { regions: meta.regions }), ...(meta.markers?.length && { markers: meta.markers }), ...(meta.segments?.length && { segments: meta.segments }),
    added: new Date().toISOString(),
  };
  if (ext === '.svg') {
    const s = svgInfo(buf.toString('utf8'));
    return { ...base, kind: meta.kind ?? 'svg', ...(s.w && { w: s.w }), ...(s.h && { h: s.h }), ...(s.text && { text: s.text.slice(0, 400) }) };
  }
  const pr = await probe(file);
  if (pr.kind === 'audio' && meta.kind === 'audio') {
    const aMeta = meta.audio ?? classifyAudioMood({ title: meta.title, tags: meta.tags, file: path.basename(file) });
    return { ...base, kind: 'audio', dur: pr.dur, audio: aMeta };
  }
  if (pr.kind !== 'video' && pr.kind !== 'image') throw new FrameError('E_MEDIA', `${path.basename(file)}: the asset library holds visual media (got ${pr.kind})`);
  const dhash = await dhashOf(file, pr.kind === 'video' ? Math.min(1, pr.dur / 2) : undefined);
  return { ...base, kind: meta.kind ?? (pr.kind === 'video' ? 'video' : 'image'), w: pr.w, h: pr.h, ...(pr.kind === 'video' && { dur: pr.dur }), ...(dhash && { dhash }) };
}

// ---------- duplicates ----------

export function duplicates(entries: LibraryEntry[], maxDistance = 6): { a: string; b: string; kind: 'exact' | 'near'; distance: number }[] {
  const out: { a: string; b: string; kind: 'exact' | 'near'; distance: number }[] = [];
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const a = entries[i]!, b = entries[j]!;
    if (a.sha256 === b.sha256) out.push({ a: a.id, b: b.id, kind: 'exact', distance: 0 });
    else if (a.dhash && b.dhash) { const d = hamming(a.dhash, b.dhash); if (d <= maxDistance) out.push({ a: a.id, b: b.id, kind: 'near', distance: d }); }
  }
  return out;
}

// ---------- search / relevance ----------

const damerau1 = (a: string, b: string): boolean => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0, j = 0, diffs = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diffs > 1) return false;
    if (i + 1 < a.length && j + 1 < b.length && a[i] === b[j + 1] && a[i + 1] === b[j]) { i += 2; j += 2; continue; }
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return diffs + (a.length - i) + (b.length - j) <= 1;
};

const docTokens = (e: LibraryEntry) => [
  ...e.tags.flatMap(tokens), ...e.tags.flatMap(tokens), // tags count double
  ...tokens(e.title ?? ''), ...tokens(e.title ?? ''), ...tokens(e.description ?? ''), ...tokens(e.text ?? ''), ...(e.modelTags ?? []).flatMap(tokens),
  ...(e.regions ?? []).flatMap((r) => tokens(r.text)),
  ...(e.markers ?? []).flatMap((m) => tokens(m.label)),
  ...(e.segments ?? []).flatMap((s) => tokens(s.text)),
  ...tokens(path.basename(e.file, path.extname(e.file)).replace(/[-_]+/g, ' ')),
];

/** BM25 over tags, title, description, visible text, DOM regions, markers, segments and file name (with fuzzy fallback). */
export function search(entries: LibraryEntry[], query: string, opts: { kind?: AssetKind; max?: number; usableOnly?: boolean; aliases?: Record<string, string[]> } = {}): { id: string; score: number; matched: string[]; licence: string; usable: boolean }[] {
  const baseQ = [...new Set(tokens(query))];
  const q = [...new Set([...baseQ, ...baseQ.flatMap((w) => (opts.aliases?.[w] ?? []).flatMap(tokens))])];
  if (!q.length) return [];
  const docs = entries.filter((e) => !opts.kind || e.kind === opts.kind).map((e) => ({ e, t: docTokens(e) }));
  const N = docs.length, avg = docs.reduce((a, d) => a + d.t.length, 0) / Math.max(1, N);
  const countMatches = (t: string[], w: string) => {
    const exact = t.filter((x) => x === w).length;
    if (exact > 0 || w.length < 5) return { tf: exact, weight: 1 };
    const fuzzy = t.filter((x) => damerau1(x, w)).length;
    return { tf: fuzzy, weight: 0.7 };
  };
  const df = new Map(q.map((w) => [w, docs.filter((d) => countMatches(d.t, w).tf > 0).length]));
  const k1 = 1.2, b = 0.75;
  return docs.map(({ e, t }) => {
    let s = 0; const matched: string[] = [];
    for (const w of q) {
      const m = countMatches(t, w); if (!m.tf) continue;
      matched.push(w);
      const idf = Math.log(1 + (N - df.get(w)! + 0.5) / (df.get(w)! + 0.5));
      s += m.weight * idf * (m.tf * (k1 + 1)) / (m.tf + k1 * (1 - b + (b * t.length) / Math.max(1, avg)));
    }
    const idfs = q.filter((w) => df.get(w)! > 0).map((w) => Math.log(1 + (N - df.get(w)! + 0.5) / (df.get(w)! + 0.5))).sort((x, y) => y - x).slice(0, 3);
    const ideal = idfs.reduce((a, idf) => a + idf * (k1 + 1) / (1 + k1), 0);
    return { id: e.id, score: Math.round(Math.min(1, s / Math.max(1e-9, ideal)) * 1000) / 1000, matched, licence: e.licence.id, usable: usable(e) };
  }).filter((r) => r.score > 0 && (!opts.usableOnly || r.usable)).sort((x, y) => y.score - x.score).slice(0, opts.max ?? 10);
}

/** Locate matching UI regions, video markers or timestamped segments across the library. */
export function locateInLibrary(entries: LibraryEntry[], query: string, opts: { max?: number } = {}): { id: string; kind: 'region' | 'marker' | 'segment'; label: string; role?: string; t?: number; t1?: number; box?: { x: number; y: number; w: number; h: number }; score: number }[] {
  const q = [...new Set(tokens(query))];
  if (!q.length) return [];
  const scoreText = (txt: string) => {
    const dt = tokens(txt);
    if (!dt.length) return 0;
    const hits = q.filter((w) => dt.includes(w) || (w.length >= 5 && dt.some((x) => damerau1(x, w)))).length;
    return hits / q.length;
  };
  const out: { id: string; kind: 'region' | 'marker' | 'segment'; label: string; role?: string; t?: number; t1?: number; box?: { x: number; y: number; w: number; h: number }; score: number }[] = [];
  for (const e of entries) {
    for (const r of e.regions ?? []) { const s = scoreText(r.text); if (s > 0) out.push({ id: e.id, kind: 'region', label: r.text, role: r.role, box: r.box, score: Math.round(s * 1000) / 1000 }); }
    for (const m of e.markers ?? []) { const s = scoreText(m.label); if (s > 0) out.push({ id: e.id, kind: 'marker', label: m.label, t: m.t, ...(m.box && { box: m.box }), score: Math.round(s * 1000) / 1000 }); }
    for (const sg of e.segments ?? []) { const s = scoreText(sg.text); if (s > 0) out.push({ id: e.id, kind: 'segment', label: sg.text.slice(0, 140), t: sg.t0, t1: sg.t1, score: Math.round(s * 1000) / 1000 }); }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, opts.max ?? 12);
}

export const usable = (e: LibraryEntry) => (e.licence.status ?? (e.licence.verified ? 'declared' : 'unknown')) !== 'unknown';

// ---------- semantic similarity (Phase 6) ----------

/** Nearest library entries to an embedding (cosine), optionally filtered by kind and usability. */
export function similar(entries: LibraryEntry[], emb: number[], opts: { k?: number; kind?: AssetKind; exclude?: string; usableOnly?: boolean } = {}): { id: string; score: number; licence: string; status: string }[] {
  const n = Math.sqrt(emb.reduce((s, v) => s + v * v, 0)) || 1;
  return entries.filter((e) => e.emb?.length === emb.length && e.id !== opts.exclude && (!opts.kind || e.kind === opts.kind) && (!opts.usableOnly || usable(e)))
    .map((e) => { let d = 0, m = 0; e.emb!.forEach((v, i) => { d += v * emb[i]!; m += v * v; }); return { id: e.id, score: Math.round((d / (n * (Math.sqrt(m) || 1))) * 1000) / 1000, licence: e.licence.id, status: e.licence.status }; })
    .sort((a, b) => b.score - a.score).slice(0, opts.k ?? 10);
}

// ---------- recommendations / requests ----------

const DEMO = /(?=.*\b(screen|dashboard|interface|ui|app|settings|menu|button)\b)(?=.*\b(click|tap|open|select|demo|workflow|see|show|look|here|use|using|build)\b)|\b(screenshot|screencast|screen recording|ui demo|dashboard|walkthrough)\b/i;
const NUMERIC = /\d|percent|per cent|million|billion|thousand|growth|increase|decrease|rate|share/i;
const PROCESS = /\b(first|second|third|then|next|finally|step|steps|stage|process|pipeline|flow|cycle)\b/i;

export interface Recommendation { at: [number, number]; text: string; asset: string; kind: AssetKind; score: number; matched: string[]; in?: number; region?: { x: number; y: number; w: number; h: number } }
export interface AssetRequest { at: [number, number]; text: string; need: string; kind: AssetKind; reason: string; mustBeGenuine: boolean; aspect?: string; seconds: number }

/** Estimate rendered UI text glyph pixel height for legibility checks (cropping into regionH magnifies). */
export function estimateGlyphHeightPx(shownW: number, shownH: number, charCount = 120, regionH?: number): number {
  const mag = regionH ? 1 / Math.max(0.12, Math.min(1, regionH)) : 1;
  const estLines = Math.max(28, Math.min(72, Math.ceil(Math.max(120, charCount) / 14)));
  return Math.round(((shownH * mag) / estLines) * 10) / 10;
}

/**
 * Timestamped recommendations for transcript segments. A segment gets the best usable asset scoring
 * ≥ `minScore`; otherwise, when it carries a visual idea, a structured request.
 */
export function recommend(entries: LibraryEntry[], segments: { t0: number; t1: number; text: string }[], opts: { minScore?: number; aspect?: string; max?: number; product?: string } = {}): { recommendations: Recommendation[]; requests: AssetRequest[]; skipped: { at: [number, number]; asset: string; reason: string }[] } {
  const min = opts.minScore ?? 0.35;
  const recs: Recommendation[] = [], reqs: AssetRequest[] = [], skipped: { at: [number, number]; asset: string; reason: string }[] = [];
  const used = new Set<string>();
  for (const sg of segments) {
    const at: [number, number] = [Math.round(sg.t0 * 10) / 10, Math.round(sg.t1 * 10) / 10];
    const isDemo = DEMO.test(sg.text) || (!!opts.product && sg.text.toLowerCase().includes(opts.product.toLowerCase()));
    const hits = search(entries, sg.text, { max: 5 });
    let chosen: (typeof hits)[number] | undefined;
    for (const h of hits) {
      if (h.score < min) break;
      const e = entries.find((x) => x.id === h.id)!;
      if (!h.usable) { skipped.push({ at, asset: h.id, reason: `no licence recorded (${e.licence.id}): record one before use` }); continue; }
      if (isDemo && !['chart', 'diagram', 'svg', 'composition'].includes(e.kind) && e.genuine !== true) { skipped.push({ at, asset: h.id, reason: 'not marked as a genuine recording of the product; a demonstration needs one' }); continue; }
      if (used.has(h.id) && hits.some((o) => o.id !== h.id && o.score >= min && o.usable)) continue; // prefer variety
      chosen = h; break;
    }
    if (chosen) {
      const e = entries.find((x) => x.id === chosen!.id)!;
      used.add(e.id);
      const loc = (e.segments?.length || e.markers?.length || e.regions?.length) ? locateInLibrary([e], sg.text, { max: 3 }) : [];
      const bestTime = loc.find((l) => l.t !== undefined);
      const bestReg = loc.find((l) => l.box);
      recs.push({
        at, text: sg.text.slice(0, 120), asset: e.id, kind: e.kind, score: chosen.score, matched: chosen.matched,
        ...(bestTime?.t !== undefined && { in: Math.round(bestTime.t * 100) / 100 }),
        ...(bestReg?.box && { region: bestReg.box }),
      });
      continue;
    }
    const kind: AssetKind | undefined = isDemo ? 'screen-recording' : NUMERIC.test(sg.text) ? 'chart' : PROCESS.test(sg.text) ? 'diagram' : tokens(sg.text).length >= 3 ? 'image' : undefined;
    if (!kind) continue;
    const key = [...new Set(tokens(sg.text))].slice(0, 6).join(' ');
    reqs.push({
      at, text: sg.text.slice(0, 120), kind, seconds: Math.round((sg.t1 - sg.t0) * 10) / 10, ...(opts.aspect && { aspect: opts.aspect }),
      need: kind === 'screen-recording' ? `a real screen recording of ${opts.product ?? 'the product'} showing: ${key}` : kind === 'chart' ? `the source figures for: ${key} (FRAME can animate a chart from data you confirm)` : kind === 'diagram' ? `the steps or structure for: ${key} (FRAME can build an animated diagram)` : `an image or clip of: ${key}`,
      reason: hits.length ? `best library match ${hits[0]!.id} scored ${hits[0]!.score} (< ${min})` : 'no library asset matches',
      mustBeGenuine: kind === 'screen-recording',
    });
  }
  return { recommendations: recs.slice(0, opts.max ?? 50), requests: reqs.slice(0, opts.max ?? 50), skipped: skipped.slice(0, 50) };
}

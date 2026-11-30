/**
 * FRAME creative direction (frame.direction/1) — the interface between an AI Creative Director (any capable model or a
 * human editor) and FRAME's compiler.
 *
 * The director reads compact evidence (`section:"script"`: numbered sentences with source and timeline times;
 * `section:"opportunities"`, `video_inspect what:"brief"`) and writes a short list of beats: WHAT should happen, WHERE
 * in the speech, and WHY. FRAME resolves anchors to frames, lays graphics out with the production's design system
 * (clear of the presenter and captions), enforces the genuine-asset rule, compiles through the existing presets and
 * operations, and reports per beat what was compiled or refused and why. Directions persist in the production, so
 * revisions and re-runs never wipe them, and only the stages they affect recompute.
 */
import { TmepError, layout, resolveAnchor, type Timeline, type TlWord } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import type { LibraryEntry } from '../../media/src/library.ts';
import { compilePreset } from '../../story/src/presets.ts';
import { backdropLuma, subjectBoxes, type Design } from '../../story/src/treatments.ts';
import { SFX_KINDS } from '../../render/src/sfx.ts';

export const DIRECTION_SCHEMA = 'frame.direction/1';
export const BEAT_KINDS = ['title', 'keyword', 'lower_third', 'card', 'split', 'pip', 'chart', 'steps', 'ui', 'callout', 'broll', 'punch', 'transition', 'sfx', 'preserve', 'focus', 'list'] as const;
export type BeatKind = (typeof BEAT_KINDS)[number];
export interface Beat {
  id?: string;
  /** "@spoken phrase" | "w:N" | "c:clip" | timeline seconds | {sentence:"<src>:<n>"} (stable across re-cuts). */
  at: string | number | { sentence: string };
  kind: BeatKind; d?: number; why?: string;
  /** Text the director writes (titles, keywords, labels) — the director owns its wording. */
  title?: string; subtitle?: string; label?: string;
  /** Library entry ("library:L1" or "L1") or project asset id. */
  asset?: string; genuine?: boolean;
  chart?: { chartType: string; data: { label: string; value: number }[]; unit?: string; highlight?: string };
  nodes?: string[]; clicks?: { x: number; y: number; t: number }[]; target?: { x: number; y: number };
  type?: string; to?: number; vol?: number; fit?: 'cover' | 'contain' | 'blur'; corner?: 'tl' | 'tr' | 'bl' | 'br';
  /** list: rows, each anchored to when it is spoken (default: staggered from the beat); optional colour swatch. */
  items?: { text: string; at?: string | number | { sentence: string }; swatch?: string[] }[]; mark?: 'x' | 'check' | 'num' | 'dot'; strike?: boolean;
}
export interface Direction { schema?: typeof DIRECTION_SCHEMA; mode?: 'augment' | 'replace'; transitions?: 'auto' | 'director'; beats: Beat[] }
export interface BeatResult { id: string; kind: BeatKind; ok: boolean; at?: [number, number]; why?: string; ops?: number; /** What FRAME changed to make the beat work (e.g. a card promoted to a readable full-frame focus). */ note?: string }

const r2 = (x: number) => Math.round(x * 100) / 100;
const DEFAULT_D: Partial<Record<BeatKind, number>> = { title: 2.4, keyword: 1.6, lower_third: 3.5, card: 4, split: 4.5, pip: 4.5, chart: 4, steps: 5, ui: 5, callout: 3, broll: 3, punch: 0.6, sfx: 0, preserve: 3, focus: 4 };

/** Schema and limits (directors are external: their documents are untrusted input). */
export function validateDirection(raw: unknown): Direction {
  const d = raw as Direction;
  if (!d || typeof d !== 'object' || !Array.isArray(d.beats)) throw new TmepError('E_INPUT', 'direction needs beats:[...]', 'see section:"script" for anchors');
  if (d.beats.length > 200) throw new TmepError('E_INPUT', 'at most 200 beats per direction');
  if (d.mode && !['augment', 'replace'].includes(d.mode)) throw new TmepError('E_INPUT', 'direction.mode: augment | replace');
  const ids = new Set<string>();
  d.beats.forEach((b, i) => {
    if (!b || !(BEAT_KINDS as readonly string[]).includes(b.kind)) throw new TmepError('E_INPUT', `beat ${i}: kind must be one of ${BEAT_KINDS.join('|')}`);
    if (b.at === undefined) throw new TmepError('E_INPUT', `beat ${i}: at is required ("@phrase", {sentence}, w:N or seconds)`);
    for (const k of ['title', 'subtitle', 'label', 'why'] as const) if (b[k] !== undefined && (typeof b[k] !== 'string' || (b[k] as string).length > 200)) throw new TmepError('E_INPUT', `beat ${i}: ${k} must be text ≤ 200 characters`);
    if (b.d !== undefined && !(b.d > 0 && b.d <= 30)) throw new TmepError('E_INPUT', `beat ${i}: d must be 0–30 s`);
    if (b.items !== undefined && (!Array.isArray(b.items) || !b.items.length || b.items.length > 6 || b.items.some((x) => !x || typeof x.text !== 'string' || !x.text.length || x.text.length > 60))) throw new TmepError('E_INPUT', `beat ${i}: items must be 1–6 rows of text ≤ 60 characters`);
    if (b.kind === 'list' && !b.items) throw new TmepError('E_INPUT', `beat ${i}: list needs items`);
    const id = b.id ?? `b${i + 1}`; if (ids.has(id)) throw new TmepError('E_INPUT', `duplicate beat id ${id}`); ids.add(id);
  });
  return { schema: DIRECTION_SCHEMA, mode: d.mode ?? 'augment', transitions: d.transitions ?? 'auto', beats: d.beats.map((b, i) => ({ ...b, id: b.id ?? `b${i + 1}` })) };
}

/** Stable sentence ids per source ("<src>:<n>"), with source time and where they landed on the timeline (or null). */
export function script(tl: Timeline, wordsBy: Record<string, { w: string; s: number; e: number }[]>): { id: string; src: string; src_t: number; t: number | null; text: string }[] {
  const placed = layout(tl);
  const onTl = (src: string, t: number) => { for (const q of placed) if (q.clip.src === src && t >= q.clip.in - 1e-3 && t < q.clip.out - 1e-3) return r2(q.start + (t - q.clip.in) / q.clip.speed); return null; };
  const out: { id: string; src: string; src_t: number; t: number | null; text: string }[] = [];
  for (const [src, ws] of Object.entries(wordsBy)) {
    let cur: typeof ws = [], n = 0;
    const flush = () => { if (cur.length) { out.push({ id: `${src}:${++n}`, src, src_t: r2(cur[0]!.s), t: onTl(src, cur[0]!.s + 0.01), text: cur.map((w) => w.w).join(' ') }); cur = []; } };
    ws.forEach((w, i) => { const p = ws[i - 1]; if (p && (w.s - p.e > 1 || /[.!?]$/.test(p.w))) flush(); cur.push(w); });
    flush();
  }
  return out.sort((a, b) => (a.t ?? 1e9) - (b.t ?? 1e9));
}

export interface CompileCtx {
  tl: Timeline; words: TlWord[]; wordsBy: Record<string, { w: string; s: number; e: number }[]>; ratio: string; captionPos: 'lower' | 'upper' | 'middle';
  design?: Design; analyses: Map<string, FootageAnalysis>; library: LibraryEntry[];
  /** The production's zoom policy: false when the user declined zooms (director punches are then refused). */
  zooms?: boolean; assets: Map<string, { kind: string; w?: number; h?: number }>;
  importLibrary: (id: string) => Promise<string>;
}

/** Resolve a beat's anchor to timeline [t0, t1]. */
function resolve(b: Beat, c: CompileCtx, sents: ReturnType<typeof script>): [number, number] {
  const dur = b.d ?? DEFAULT_D[b.kind] ?? 3;
  if (typeof b.at === 'object') {
    const sid = b.at.sentence;
    const s = sents.find((x) => x.id === sid);
    if (!s) throw new TmepError('E_ANCHOR', `sentence ${sid} not found`);
    if (s.t === null) throw new TmepError('E_ANCHOR', `sentence ${sid} is not in the edit (it was cut)`);
    return [s.t, s.t + dur];
  }
  const r = resolveAnchor(c.tl, c.words, b.at);
  return [r2(r.t), r2(r.t + dur)];
}

export async function compileDirection(d: Direction, c: CompileCtx): Promise<{ ops: Record<string, unknown>[]; results: BeatResult[]; spans: [number, number][]; transitionClips: string[] }> {
  const sents = script(c.tl, c.wordsBy);
  const placed = layout(c.tl);
  const total = placed.reduce((m, q) => Math.max(m, q.start + q.dur), 0);
  const ops: Record<string, unknown>[] = [], results: BeatResult[] = [], spans: [number, number][] = [], transitionClips: string[] = [];
  const clipAt = (t: number) => placed.find((q) => t >= q.start && t < q.start + q.dur);
  for (const b of d.beats) {
    const res: BeatResult = { id: b.id!, kind: b.kind, ok: false };
    try {
      let [t0, t1] = resolve(b, c, sents);
      if (t0 >= total) throw new TmepError('E_RANGE', `starts at ${t0} s, after the end of the edit (${r2(total)} s)`);
      t1 = Math.min(t1, total - 0.05);
      const d0 = r2(t1 - t0);
      const q = clipAt(t0);
      const an = q ? c.analyses.get(q.clip.src) : undefined;
      const avoid = an ? subjectBoxes(an, c.ratio) : [];
      const backdrop = an && q ? backdropLuma(an, q.clip.in + (t0 - q.start) * q.clip.speed) : undefined;
      const compile = (intent: Record<string, unknown>) => compilePreset({ profile: c.design?.profile ?? 'editorial', ...(c.design?.accent && { accent: c.design.accent }), platform: c.ratio === '9:16' ? 'reels' : 'default', avoid, ...(backdrop !== undefined && { backdrop }), at: t0, duration: Math.max(0.8, d0), ...intent } as never, { ratio: c.ratio as never, captionPos: c.captionPos === 'middle' ? 'lower' : c.captionPos });
      const preset = (intent: Record<string, unknown>) => compile(intent).ops;
      const media = async (): Promise<{ id: string; aspect: number; video: boolean }> => {
        if (!b.asset) throw new TmepError('E_INPUT', `${b.kind} needs asset`);
        const libId = b.asset.replace(/^library:/, '');
        const e = c.library.find((x) => x.id === libId);
        if (e) {
          if (b.genuine !== false && e.provenance !== 'screen-capture' && !e.genuine && e.provenance !== 'user') throw new TmepError('E_INPUT', `asset ${e.id} is ${e.provenance}, not a genuine capture; set genuine:false only for illustrative material`);
          const id = await c.importLibrary(e.id);
          return { id, aspect: e.w && e.h ? e.w / e.h : 16 / 9, video: e.kind === 'video' };
        }
        const a = c.assets.get(b.asset);
        if (!a) throw new TmepError('E_NOT_FOUND', `asset ${b.asset} is neither a library entry nor a project asset`);
        return { id: b.asset, aspect: a.w && a.h ? a.w / a.h : 16 / 9, video: a.kind === 'video' };
      };
      const presenter = () => (q ? { asset2: q.clip.src, in2: r2(q.clip.in + (t0 - q.start) * q.clip.speed) } : {});
      let out: Record<string, unknown>[] = [];
      switch (b.kind) {
        case 'title': out = preset({ kind: 'kinetic_title', title: b.title ?? b.label, ...(b.subtitle && { subtitle: b.subtitle }) }); break;
        case 'keyword': out = preset({ kind: 'kinetic_title', title: b.title ?? b.label }); break;
        case 'lower_third': out = preset({ kind: 'lower_third', title: b.title, ...(b.subtitle && { subtitle: b.subtitle }) }); break;
        case 'card': case 'split': case 'pip': case 'focus': {
          const m = await media();
          const base = { asset: m.id, aspect: m.aspect, mediaVideo: m.video, ...(b.title && { title: b.title }) };
          if (b.kind === 'card') {
            // A card shares the frame with the presenter; when that leaves the screen too small to read on a phone
            // (under 70 % of a portrait frame's width, 45 % of a landscape one), show it as a full-frame focus instead.
            const r = compile({ kind: 'media_card', ...base });
            const mw = (r.spec.layers.find((l) => l.id === 'media') as { w?: number } | undefined)?.w ?? 1;
            if (mw < (c.ratio === '9:16' || c.ratio === '4:5' ? 0.7 : 0.45)) { out = preset({ kind: 'media_focus', ...base }); res.note = `card would show the screen at ${Math.round(mw * 100)}% of the frame width (unreadable): full-frame focus instead`; }
            else out = r.ops;
            break;
          }
          const kind = b.kind === 'split' ? 'media_split' : b.kind === 'pip' ? 'media_pip' : 'media_focus';
          out = preset({ kind, ...base, ...(b.kind !== 'focus' && presenter()), ...(b.corner && { corner: b.corner }) });
          break;
        }
        case 'list': {
          // Each row arrives when it is spoken; rows without an anchor follow the previous one by a beat.
          let prev = t0 - 0.6;
          const rows = b.items!.map((it) => {
            const t = it.at !== undefined ? resolve({ ...b, at: it.at }, c, sents)[0] : prev + 0.6;
            prev = t;
            return { text: it.text, t, ...(it.swatch && { swatch: it.swatch }) };
          });
          const start = Math.max(0, Math.min(t0, ...rows.map((x) => x.t)) - 0.12);
          const end = Math.min(total - 0.05, b.d !== undefined ? t0 + b.d : Math.max(...rows.map((x) => x.t)) + 2.2);
          if (end - start < 0.8) throw new TmepError('E_RANGE', 'list rows end before the list can be read');
          [t0, t1] = [start, end];
          const r = compilePreset({ profile: c.design?.profile ?? 'editorial', ...(c.design?.accent && { accent: c.design.accent }), platform: c.ratio === '9:16' ? 'reels' : 'default', avoid, ...(backdrop !== undefined && { backdrop }), at: r2(start), duration: r2(end - start), kind: 'kinetic_list',
            items: rows.map((x) => ({ ...x, t: r2(Math.max(0, x.t - start)) })), mark: b.mark ?? (b.strike ? 'x' : 'dot'), strike: !!b.strike, ...(b.title && { title: b.title }) } as never, { ratio: c.ratio as never, captionPos: c.captionPos === 'middle' ? 'lower' : c.captionPos });
          out = r.ops;
          break;
        }
        case 'chart': out = preset({ kind: 'dynamic_chart', title: b.title, chart: b.chart }); break;
        case 'steps': out = preset({ kind: 'animated_diagram', nodes: b.nodes, layout: c.ratio === '9:16' ? 'column' : 'row' }); break;
        case 'ui': { const m = await media(); out = preset({ kind: 'ui_demo', asset: m.id, clicks: b.clicks }); break; }
        case 'callout': out = preset({ kind: 'callout', target: b.target, label: b.label ?? b.title }); break;
        case 'broll': { const m = await media(); out = [{ op: 'broll', src: m.id, at: t0, d: Math.max(0.2, d0), fit: b.fit ?? 'blur' }]; break; }
        case 'punch': if (c.zooms === false) throw new TmepError('E_INPUT', "zooms were declined (constraints.zooms:false): the user's constraint wins");
          out = [{ op: 'punch', at: t0, to: b.to ?? 1.12, d: b.d ?? 0.6 }]; break;
        case 'sfx': { const k = b.type ?? 'whoosh'; if (!SFX_KINDS.includes(k)) throw new TmepError('E_INPUT', `sfx type must be one of ${SFX_KINDS.join('|')}`); out = [{ op: 'sfx', kind: k, at: t0, vol: b.vol ?? -14 }]; break; }
        case 'transition': {
          const next = placed.slice(1).reduce<(typeof placed)[number] | undefined>((best, x) => (Math.abs(x.start - t0) < 0.8 && (!best || Math.abs(x.start - t0) < Math.abs(best.start - t0)) ? x : best), undefined);
          if (!next) throw new TmepError('E_ANCHOR', `no cut within 0.8 s of ${t0} s`);
          out = [{ op: 'transition', clip: next.clip.id, type: b.type ?? 'fade', ...(b.d && { d: b.d }) }];
          transitionClips.push(next.clip.id);
          break;
        }
        case 'preserve': out = []; break;
      }
      ops.push(...out);
      if (!['sfx', 'transition', 'punch'].includes(b.kind)) spans.push([t0, t1]);
      Object.assign(res, { ok: true, at: [r2(t0), r2(t1)], ops: out.length });
    } catch (e) { res.why = (e as Error).message.slice(0, 200); }
    results.push(res);
  }
  return { ops, results, spans, transitionClips };
}

/** Timeline span of an op that shows something (for replacing heuristic items under director beats). */
export function opSpan(o: Record<string, unknown>): [number, number] | undefined {
  if (o.op === 'scene') { const s = o.spec as { at?: unknown; duration?: number }; return typeof s?.at === 'number' ? [s.at, s.at + (s.duration ?? 0)] : undefined; }
  if ((o.op === 'gfx' || o.op === 'broll') && typeof o.at === 'number') return [o.at, o.at + Number(o.d ?? 3)];
  return undefined;
}

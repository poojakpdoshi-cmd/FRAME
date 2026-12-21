/**
 * FRAME Inspector, editorial checks (Phase 7.3). Deterministic, evidence-backed checks over the timeline,
 * its words, cached footage analyses and (optionally) a rendered preview. Every finding is classed:
 *
 *  - objective   a measurable defect or a broken explicit instruction (clipped word, caption flash,
 *                unverified captions burned in, active speaker outside the crop, unauthorized look, …)
 *  - advisory    a craft judgement with its evidence (pacing, repetition, unmotivated b-roll/SFX, …)
 *  - preference  an advisory that the user's explicit instruction overrides: reported, never "fixed"
 *
 * A report with no objective findings is not evidence of creative quality; the summary says so.
 */
import { layout, motionOnTimeline, resolveRef, type Timeline, type TlWord } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { centreToOffset } from '../../media/src/semantic.ts';
import { audioEnvelope } from '../../media/src/speaker.ts';
import { captionLayout, makeWidthMeasurer, paginate, sceneCaptionAvoidZones } from '../../motion/src/captions.ts';
import { resolveFont } from '../../motion/src/fonts.ts';
import { cropCentre } from './footage-qa.ts';
import { designFindings } from './design-qa.ts';
import { avFindings } from './av-qa.ts';
import { sceneRange } from '../../motion/src/scene.ts';
import { creativeOpportunities, hasStrongSpokenHook, isRestrainedIntent } from './creative-qa.ts';
import { speechWithin, spreadTiming, wholeFrameBlur } from './perceptual-qa.ts';

export type EditorialClass = 'objective' | 'advisory' | 'preference';
export interface EditorialFinding {
  code: string; class: EditorialClass; severity: 'defect' | 'advisory' | 'info'; msg: string; evidence: string[];
  /** Timeline seconds the finding concerns (the correction engine re-renders only this range). */
  at?: [number, number];
  /** Ops that address the finding (objective fixes; for some advisories an alternative to compare). */
  fixOps?: Record<string, unknown>[];
  detail?: Record<string, unknown>;
}
export interface EditorialOptions {
  constraints?: { target?: number; ratio?: string; captions?: boolean | { burn?: boolean; style?: string; pos?: string; emphasis?: boolean; emphasisWords?: string[] }; zooms?: boolean; graphics?: boolean; minimal?: boolean; transitions?: boolean; music?: string | boolean; product?: string; glossary?: string[]; design?: { profile?: string; plate?: string; rule?: string }; brand?: { colors?: string[]; fonts?: unknown }; keep?: [number, number][]; avoid?: [number, number][]; allowLook?: boolean; allowBackgroundChange?: boolean; maxEffectsPerMinute?: number };
  genre?: string;
  goal?: string | { audience?: string; objective?: string; outcome?: string; takeaway?: string; product?: string; keyPoints?: string[]; cta?: string; tone?: string };
  direction?: { beats?: { id?: string; kind?: string; title?: string; label?: string }[]; sections?: { id: string; t0?: number; t1?: number }[] };
  glossary?: string[];
  /** Transcript quality of the sources (engine without measured caption-grade accuracy, or approximate timing). */
  transcript?: { approx?: boolean; unverified?: string };
  /** Words describing each b-roll / media asset (library tags, description), by asset id. */
  assetTerms?: Map<string, string[]>;
  /** Source transcripts (source time) by asset id, for cut-through-word checks. */
  sources?: Record<string, { w: string; s: number; e: number }[] | undefined>;
  /** Whether a source's measured audio is silent around a source time: a cut there clips no word, whatever the word times say. */
  quietAt?: (src: string, t: number, edge: 'in' | 'out') => boolean;
  renderedPath?: string;
  renderedRange?: [number, number];
  ffmpeg?: string;
  /** Phase 12: asset dimensions (screenshot legibility in compositions). */
  assets?: Map<string, { w?: number; h?: number; screen?: boolean }>;
  /** Phase 11: creative opportunities (source time) to check the edit against. */
  opportunities?: { id: string; source?: string; at: [number, number]; kind: string; priority: string; purpose: string; need?: { describe: string; found?: { asset: string } } }[];
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const norm = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}%.]+/gu, ' ').trim();
const STOP = new Set('the a an and or of to in on for with is are was were be this that it its at by from as your you we our'.split(' '));
const GOAL_STOP = new Set('show explain make help build create learn use watch how why what when where which who the this that these their developers users people teams founders creators customers videos reels shorts clips audio music design fast simple clean best new more better every automate automation workflow walkthrough guide tutorial tips steps demo demos calm restrained minimal'.split(' '));
const GENRE_FLOORS: Record<string, { minPerMin: number; captions: boolean }> = {
  product: { minPerMin: 2.5, captions: true },
  informative: { minPerMin: 2.0, captions: true },
  educational: { minPerMin: 2.0, captions: true },
  podcast: { minPerMin: 0.5, captions: true },
  sports: { minPerMin: 0.5, captions: false },
  cinematic: { minPerMin: 0, captions: false },
};

export async function editorialFindings(tl: Timeline, words: TlWord[], analyses: Map<string, FootageAnalysis>, o: EditorialOptions = {}): Promise<{ findings: EditorialFinding[]; summary: { objective: number; advisory: number; preference: number; note: string } }> {
  const out: EditorialFinding[] = [];
  const c = o.constraints ?? {};
  const restrained = isRestrainedIntent(o);
  const add = (f: Omit<EditorialFinding, 'severity'>) => out.push({ ...f, severity: f.class === 'objective' ? 'defect' : 'advisory' });
  const placed = layout(tl);
  const dur = placed.reduce((m, p) => Math.max(m, p.start + p.dur), 0);
  const at = (ref: unknown) => resolveRef(placed, ref as never);
  const spoken = (t0: number, t1: number) => words.filter((w) => w.e >= t0 && w.s <= t1).map((w) => norm(w.w)).join(' ');

  // ---- cuts that clip words (objective): a clip edge inside a source word (source transcripts needed)
  // The sound's own edges: a J-cut plays the clip's sound before its picture (an L-cut after it), so a word that
  // starts before the picture's in point is still heard whole. A muted clip (a held frame) has no words to cut.
  for (const p of placed) {
    const src = o.sources?.[p.clip.src] ?? [];
    if (p.clip.mute) continue;
    const sp = p.clip.speed || 1;
    const aIn = Math.max(0, p.clip.in - (p.clip.jcut ?? 0) * sp), aOut = p.clip.out + (p.clip.lcut ?? 0) * sp;
    for (const [edge, t, tlT] of [['in', aIn, p.start], ['out', aOut, p.start + p.dur]] as const) {
      const w = src.find((x) => t > x.s + 0.04 && t < x.e - 0.04);
      // The voice is measured silent at the cut: the word's recorded end ran past its sound.
      if (w && o.quietAt?.(p.clip.src, t, edge)) continue;
      if (w) add({ code: 'clipped-word', class: 'objective', msg: `clip ${p.clip.id} ${edge} point ${r2(t)} s cuts through "${w.w}" (${r2(w.s)}–${r2(w.e)} s)`, evidence: [`source word ${r2(w.s)}–${r2(w.e)} s; cut at ${r2(t)} s`], at: [r2(Math.max(0, tlT - 0.5)), r2(tlT + 0.5)], fixOps: [{ op: 'trim', clip: p.clip.id, [edge]: r2(edge === 'in' ? Math.max(0, w.s - 0.05) : w.e + 0.05) }], detail: { clip: p.clip.id, edge } });
    }
  }

  // ---- a whole-frame blur while someone talks (objective over a known presenter): the face people watch goes soft.
  // Over a pause, or confined by a mask, the same blur is a deliberate accent and is not reported.
  for (const p of placed) {
    for (const b of wholeFrameBlur(p.clip, p.dur)) {
      const a0 = p.start + b.from, a1 = p.start + b.to;
      const talk = speechWithin(words, a0, a1);
      if (talk < 0.12) continue;
      const pres = analyses.get(p.clip.src)?.inferred.presenter;
      const face = (pres?.confidence ?? 0) >= 0.4;
      const what = b.kind === 'focus' ? 'a focus pull' : 'a gaussian blur';
      add({
        code: face ? 'blurred-face' : 'blur-over-speech',
        class: face ? 'objective' : 'advisory',
        msg: `clip ${p.clip.id}: ${what} softens the whole frame${face ? ', the presenter’s face included,' : ''} for ${r2(talk)} s of speech (${r2(a0)}–${r2(a1)} s)`,
        evidence: [`blur ${r2(a0)}–${r2(a1)} s over "${spoken(a0, a1).slice(0, 60)}"`, ...(face ? [`presenter ${pres!.basis} (confidence ${pres!.confidence})`] : ['no presenter analysis: run inspect footage to know whether a face is in frame'])],
        at: [r2(a0), r2(a1)],
        ...(b.tag && { fixOps: [{ op: 'strip', tag: b.tag, clip: p.clip.id, kind: b.kind }] }),
        detail: { clip: p.clip.id },
      });
    }
  }

  const sceneSpans = (tl.scenes ?? []).flatMap((e) => { try { const [a, b] = sceneRange(tl, words, e.spec); return [{ id: e.id, a, b, d: b - a, layers: e.spec.layers, styles: e.spec.styles ?? [] }]; } catch { return []; } });
  // ---- captions: flashes (objective), reading speed and confidence (advisory), unverified text (objective)
  if (tl.captions.style !== 'none' && words.length) {
    const reservePresenter = tl.meta?.presenter as { x: number; y: number; w: number; h: number } | undefined;
    const avoidZones = sceneCaptionAvoidZones(tl);
    const lay = captionLayout(tl.captions, tl.settings.w, tl.settings.h, { ...(reservePresenter && { reservePresenter }), ...(avoidZones.length && { avoidZones }) });
    const capFont = resolveFont(tl.captions.font ?? 'heavy').name;
    const pages = paginate(words, tl.captions, lay.maxChars, makeWidthMeasurer(capFont, lay.size), lay.maxWidthPx);
    const flash = pages.filter((pg) => pg.words.length >= 2 && pg.e - pg.s < 0.3);
    if (flash.length) add({ code: 'caption-flash', class: 'objective', msg: `${flash.length} caption page(s) of 2+ words stay on screen < 0.3 s`, evidence: flash.slice(0, 3).map((pg) => `${r2(pg.s)} s "${pg.words.map((w) => w.w).join(' ')}" for ${r2(pg.e - pg.s)} s`), at: [r2(flash[0]!.s), r2(flash.at(-1)!.e)], fixOps: [{ op: 'captions', maxWords: Math.max(1, tl.captions.maxWords - 1) }] });
    const fast = pages.filter((pg) => pg.e - pg.s >= 0.3 && pg.words.map((w) => w.w).join(' ').length / Math.max(0.3, pg.e - pg.s) > 22);
    if (fast.length > pages.length * 0.2) add({ code: 'caption-fast', class: 'advisory', msg: `${fast.length}/${pages.length} caption pages exceed 22 characters/s (subtitle guidelines: ≤ 20 cps for adults)`, evidence: [`median page ${r2(median(pages.map((pg) => pg.e - pg.s)))} s`], at: [r2(fast[0]!.s), r2(fast.at(-1)!.e)] });
    const low = words.filter((w) => (w.p ?? 1) < 0.5);
    if (low.length) add({ code: 'low-confidence-caption', class: 'advisory', msg: `${low.length} captioned words have recogniser confidence < 0.5: review them`, evidence: low.slice(0, 6).map((w) => `"${w.w}" at ${r2(w.s)} s (p=${r2(w.p!)})`) });
    // Spread timing whose flag was lost: read the words themselves (a flagged transcript is reported just below).
    if (!o.transcript?.approx) {
      const used = new Set(placed.map((p) => p.clip.src));
      const spread = [...used].map((id) => ({ id, ...spreadTiming(o.sources?.[id] ?? words.filter((w) => w.src === id)) })).filter((x) => x.share >= 0.3);
      if (spread.length) add({
        code: 'interpolated-timing',
        class: c.captions === true ? 'preference' : 'objective',
        msg: `captions follow word times that were spread over whole phrases, not measured (${spread.map((x) => `${x.id}: ${Math.round(x.share * 100)} % of words`).join(', ')}): they can run up to a second off the voice`,
        evidence: [...spread.flatMap((x) => x.spans.slice(0, 2).map(([a, b]) => `${x.id} source ${r2(a)}–${r2(b)} s: word lengths proportional to their letters, no pauses`)), 'transcribe again with a word-timestamp engine (whisper.cpp with -ml 1 / faster-whisper word_timestamps / parakeet)'],
        fixOps: [],
      });
    }
    if (o.transcript?.unverified || o.transcript?.approx) add({ code: 'unverified-captions', class: c.captions === true ? 'preference' : 'objective', msg: `burned-in captions (${c.captions === true ? 'explicitly requested' : 'not reviewed'}) come from ${o.transcript.unverified ?? 'an approximate transcript'} without measured caption-grade accuracy`, evidence: ['docs/phase-7/INTELLIGENCE.md: only Parakeet-TDT measured caption-grade (FLEURS-en WER 9.6 %)'], fixOps: [] });
    // Competing text: BOTH tl.gfx AND tl.scenes text layers sharing screen with captions for > 1.5 s.
    for (const g of tl.gfx) {
      const t = at(g.ref);
      if (t === undefined) continue;
      const overlap = pages.filter((pg) => pg.e > t && pg.s < t + g.d).reduce((s, pg) => s + Math.min(pg.e, t + g.d) - Math.max(pg.s, t), 0);
      if (overlap > 1.5 && /title|stat|lower|quote|text|icons|list/i.test(g.preset)) add({ code: 'competing-text', class: 'advisory', msg: `graphic ${g.id} (${g.preset}) shares the screen with captions for ${r2(overlap)} s: two text elements compete for attention`, evidence: [`${g.id} ${r2(t)}–${r2(t + g.d)} s`], at: [r2(t), r2(t + g.d)] });
    }
    for (const sc of sceneSpans) {
      const textLs = sc.layers.filter((l) => l.kind === 'text');
      const totalWords = textLs.reduce((s, l) => s + ((l as { text?: string }).text ?? '').split(/\s+/).filter(Boolean).length, 0);
      if (totalWords >= 4) {
        const overlap = pages.filter((pg) => pg.e > sc.a && pg.s < sc.b).reduce((s, pg) => s + Math.min(pg.e, sc.b) - Math.max(pg.s, sc.a), 0);
        if (overlap > 1.8) add({ code: 'competing-text', class: 'advisory', msg: `scene ${sc.id} (${totalWords} words) overlaps captions for ${r2(overlap)} s`, evidence: [`scene ${r2(sc.a)}–${r2(sc.b)} s`], at: [r2(sc.a), r2(sc.b)], detail: { scene: sc.id } });
      }
      const spokenNorm = norm(spoken(sc.a, sc.b));
      for (const l of textLs) {
        const tNorm = norm(String((l as { text?: string }).text ?? ''));
        if (tNorm.length >= 16 && spokenNorm.includes(tNorm)) {
          add({ code: 'caption-duplicates-title', class: 'advisory', msg: `scene ${sc.id} repeats exact caption text verbatim ("${tNorm.slice(0, 40)}")`, evidence: ['visual title duplicates concurrent spoken captions'], at: [r2(sc.a), r2(sc.b)], detail: { scene: sc.id, layer: l.id } });
          break;
        }
      }
    }
    if (!tl.captions.font || (tl.captions.style === 'kinetic' && tl.captions.font === 'heavy' && !tl.captions.accent)) {
      if (dur >= 15 && o.genre && ['product', 'informative', 'educational'].includes(o.genre)) {
        out.push({ code: 'caption-style-generic', class: 'preference', severity: 'info', msg: 'captions use bare default style/font without brand accent customization', evidence: [`style=${tl.captions.style}, font=${tl.captions.font ?? 'heavy'}`] });
      }
    }
  }

  // ---- literal label card check: repetitive plate+text labels substituting for visual explanations
  const bareLabelCards = sceneSpans.filter((sc) => {
    const hasVisual = sc.layers.some((l) => ['path', 'image', 'video', 'icon', 'ellipse', 'polygon'].includes(l.kind));
    if (hasVisual) return false;
    const hasPlate = sc.layers.some((l) => l.kind === 'rect' || l.kind === 'rrect');
    const textLs = sc.layers.filter((l) => l.kind === 'text');
    const totalWords = textLs.reduce((s, l) => s + ((l as { text?: string }).text ?? '').split(/\s+/).filter(Boolean).length, 0);
    return hasPlate && textLs.length > 0 && textLs.length <= 2 && totalWords <= 8;
  });
  if (!restrained && !['cinematic', 'documentary', 'podcast'].includes(o.genre ?? '') && bareLabelCards.length >= 2) {
    const conceptHits = bareLabelCards.filter((sc) => (o.opportunities ?? []).some((op) => op.at[0] < sc.b && op.at[1] > sc.a && /explain|concept|mechanism|compare|process|demonstrate|how/i.test(op.purpose)));
    if (conceptHits.length >= 1 || bareLabelCards.length >= 3) {
      const hit = conceptHits[0] ?? bareLabelCards[0]!;
      add({
        code: 'literal-label-card',
        class: 'advisory',
        msg: `${bareLabelCards.length} scene(s) render only static plate+label boxes without visual diagrams, paths, charts, or media; replace repetitive label cards with visual explanations`,
        evidence: bareLabelCards.slice(0, 4).map((sc) => `${sc.id} (${r2(sc.a)}–${r2(sc.b)}s)`),
        at: [r2(hit.a), r2(hit.b)],
        detail: { scene: hit.id, labelCardCount: bareLabelCards.length, reviewRequired: true },
      });
    }
  }

  // ---- glossary fuzzy misrecognition check (likely-misrecognition: catches confident Whisper errors like Stitch Skins -> Stitch Skills)
  const glossaryTerms = [...new Set([
    ...(c.glossary ?? []), ...(o.glossary ?? []), ...(c.product ? [c.product] : []),
    ...((o.direction?.beats ?? []).flatMap((b) => [b.title, b.label].filter((x): x is string => !!x && x.length >= 4 && x.length <= 40))),
    ...[...analyses.values()].flatMap((a) => (a.observed.text ?? []).map((x) => x.text).filter((x) => x.length >= 4 && x.length <= 40)),
  ])].filter((t) => norm(t).length >= 5);
  if (glossaryTerms.length && words.length) {
    const lev = (a: string, b: string) => {
      const m = a.length, n = b.length;
      if (Math.abs(m - n) > Math.ceil(Math.max(m, n) * 0.35)) return 999;
      const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
      for (let i = 0; i <= m; i++) dp[i]![0] = i;
      for (let j = 0; j <= n; j++) dp[0]![j] = j;
      for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      return dp[m]![n]!;
    };
    const fixedAlready = new Set((tl.captions.fix ?? []).map(([k]) => norm(k)));
    const fixMap: Record<string, string> = {};
    const misEvidence: string[] = [];
    for (const term of glossaryTerms.slice(0, 40)) {
      const nt = norm(term);
      const nGrams = nt.split(' ').length;
      if (nGrams > 3) continue;
      for (let i = 0; i + nGrams <= words.length; i++) {
        const rawSlice = words.slice(i, i + nGrams).map((w) => w.w.replace(/^[.,!?;:'"()-]+|[.,!?;:'"()-]+$/g, '')).join(' ');
        const ns = norm(rawSlice);
        if (!ns || ns === nt || fixedAlready.has(ns)) continue;
        const dist = lev(ns, nt);
        if (dist > 0 && dist / Math.max(ns.length, nt.length) <= 0.34) {
          fixMap[rawSlice] = term;
          misEvidence.push(`"${rawSlice}" -> "${term}" (${r2(words[i]!.s)}s)`);
        }
      }
    }
    const keys = Object.keys(fixMap);
    if (keys.length) {
      add({ code: 'likely-misrecognition', class: 'objective', msg: `${keys.length} spoken phrase(s) closely mis-match glossary/OCR terms (${misEvidence.slice(0, 3).join('; ')})`, evidence: misEvidence.slice(0, 6), fixOps: Object.entries(fixMap).map(([find, replace]) => ({ op: 'fix', find, replace })) });
    }
  }

  // ---- active speaker outside the crop (objective when speaker framing exists for this aspect)
  for (const p of placed) {
    const a = analyses.get(p.clip.src);
    const sp = a?.inferred.speakers, rf = a?.inferred.reframe?.find((r) => r.aspect === tl.settings.ratio && r.subject === 'active speaker');
    if (!a || !sp || !rf?.crop || rf.crop.w >= 0.999) continue;
    let off = 0, total = 0;
    for (const s of sp.segments) {
      const t0 = Math.max(s.t0, p.clip.in), t1 = Math.min(s.t1, p.clip.out);
      if (t1 <= t0) continue;
      const tr = sp.faceTracks.find((f) => f.id === s.track);
      if (!tr) continue;
      for (let t = t0; t < t1; t += 0.25) {
        total += 0.25;
        const [ox] = cropCentre(p.clip, t);
        const centre = rf.crop.w / 2 + ox * (1 - rf.crop.w);
        if (Math.abs(tr.x - centre) > rf.crop.w / 2) off += 0.25;
      }
    }
    if (off >= 1 && off / Math.max(1e-6, total) > 0.15) {
      // Keep surrounding keys too: deleting them changes interpolation at a trimmed clip's edges.
      const keys = rf.keys.map((k) => ({ t: k.t, cx: centreToOffset(k.cx, rf.crop!.w), cy: centreToOffset(k.cy, rf.crop!.h) }));
      add({ code: 'speaker-off-crop', class: 'objective', msg: `clip ${p.clip.id}: the active speaker is outside the ${tl.settings.ratio} crop for ${r2(off)} of ${r2(total)} s of speech`, evidence: [sp.basis, `speaker segments ${sp.segments.length}`], at: [r2(p.start), r2(p.start + p.dur)], ...(keys.length && { fixOps: [{ op: 'reframe', clip: p.clip.id, cx: keys[0]!.cx, cy: keys[0]!.cy, ...(keys.length > 1 && { follow: keys }) }] }), detail: { clip: p.clip.id } });
    }
  }

  // ---- excessive crop motion (advisory): follow keys travelling > 1.5 frame widths per minute in a clip
  for (const p of placed) {
    const a = analyses.get(p.clip.src), f = p.clip.follow;
    if (!a || !f || f.length < 2) continue;
    const cw = Math.min(1, (a.asset.h * tl.settings.w) / tl.settings.h / a.asset.w);
    // Only the movement inside this clip's source range (follow keys may span the whole source).
    const ox = (t: number) => cropCentre(p.clip, t)[0];
    let travel = 0;
    for (let t = p.clip.in; t + 0.1 <= p.clip.out; t += 0.1) travel += Math.abs(ox(t + 0.1) - ox(t)) * (1 - cw);
    for (const k of f) if (k.t > p.clip.in && k.t < p.clip.out) { const i = f.indexOf(k); if (i > 0 && k.t - f[i - 1]!.t <= 0.05) travel -= Math.abs(k.cx - f[i - 1]!.cx) * (1 - cw); }
    const perMin = (travel / Math.max(1, p.clip.out - p.clip.in)) * 60;
    const inClip = f.filter((k) => k.t >= p.clip.in && k.t <= p.clip.out).map((k) => k.cx).sort((x, y) => x - y);
    const med = inClip.length ? inClip[Math.floor(inClip.length / 2)]! : p.clip.cx;
    // Alternative (Phase 8 creative revision): one static crop at the median position; re-inspection rejects it
    // if it leaves the active speaker out.
    // Movement that follows speaker changes is motivated: no static alternative is offered for it.
    const speakerDriven = !!a.inferred.reframe?.some((r) => r.subject === 'active speaker' && r.aspect === tl.settings.ratio);
    if (perMin > 1.5) add({ code: 'excessive-crop-motion', class: 'advisory', msg: `clip ${p.clip.id}: the crop travels ${r2(perMin)} frame widths/min${speakerDriven ? ' (following speaker changes)' : ''}`, evidence: [`${f.length} follow keys`], at: [r2(p.start), r2(p.start + p.dur)], ...(!speakerDriven && { fixOps: [{ op: 'reframe', clip: p.clip.id, cx: r2(med), cy: p.clip.cy, follow: [] }] }), detail: { clip: p.clip.id } });
  }

  // ---- b-roll: hides a gesture (advisory), unmotivated by what is said (advisory)
  for (const b of tl.broll) {
    const t = at(b.ref);
    if (t === undefined) continue;
    for (const p of placed.filter((q) => q.start < t + b.d && q.start + q.dur > t)) {
      const gest = analyses.get(p.clip.src)?.observed.gestures ?? [];
      const src0 = p.clip.in + (Math.max(t, p.start) - p.start) * p.clip.speed, src1 = p.clip.in + (Math.min(t + b.d, p.start + p.dur) - p.start) * p.clip.speed;
      const hidden = gest.filter((x) => x.score >= 0.7 && x.t >= src0 && x.t <= src1);
      if (hidden.length) add({ code: 'broll-hides-gesture', class: 'advisory', msg: `b-roll ${b.id} covers ${hidden.length} deliberate gesture(s) (${[...new Set(hidden.map((x) => x.label))].join(', ')})`, evidence: hidden.slice(0, 3).map((x) => `${x.label} at source ${r2(x.t)} s (${r2(x.score)})`), at: [r2(t), r2(t + b.d)] });
    }
    const terms = (o.assetTerms?.get(b.src) ?? []).flatMap((x) => norm(x).split(' ')).filter((x) => x.length > 2 && !STOP.has(x));
    if (terms.length) {
      const said = spoken(t - 2, t + b.d + 1);
      if (!terms.some((x) => said.includes(x.replace(/s$/, '')))) add({ code: 'unmotivated-broll', class: 'advisory', msg: `b-roll ${b.id} (${terms.slice(0, 4).join(', ')}) matches nothing said around it`, evidence: [`speech ${r2(t - 2)}–${r2(t + b.d + 1)} s: "${said.slice(0, 80)}"`], at: [r2(t), r2(t + b.d)] });
    }
  }

  // ---- graphics: a figure that is not said nearby (advisory)
  for (const g of tl.gfx) {
    const t = at(g.ref), v = g.props?.value;
    if (t === undefined || v === undefined) continue;
    const said = spoken(t - 4, t + g.d + 2).replace(/\s+/g, ''), val = norm(String(v)).replace(/\s+/g, '');
    if (val && !said.includes(val.replace(/%$/, ''))) add({ code: 'irrelevant-graphic', class: 'advisory', msg: `graphic ${g.id} shows "${v}" but that figure is not said within 4 s`, evidence: [`speech near ${r2(t)} s`], at: [r2(t), r2(t + g.d)] });
    const comparison = /\bfrom\s+(\d+(?:[.,]\d+)?)\b.*?\bto\s+(\d+(?:[.,]\d+)?)\b/.exec(spoken(t - 4, t + g.d + 2));
    if (comparison && val === comparison[1] && String(g.props?.label ?? '').includes(comparison[2]!)) add({ code: 'collapsed-comparison-graphic', class: 'advisory', msg: `graphic ${g.id} folds the second comparison value into a stat label; compare a labelled two-value chart or captions alone`, evidence: [`spoken comparison ${comparison[1]} → ${comparison[2]}`, `value "${v}", label "${g.props?.label}"`], at: [r2(t), r2(t + g.d)], detail: { scene: g.id } });
  }

  // ---- SFX without a visual cause (advisory): not within 0.3 s of a cut, graphic, zoom, b-roll start or a movement
  // in the picture FRAME measured (the motion op)
  const moved = motionOnTimeline(tl, placed).filter((m) => m.ev.check?.verdict === 'confirmed' || m.ev.check?.verdict === 'snapped').map((m) => m.tlT);
  const events = [...moved, ...placed.slice(1).map((p) => p.start), ...tl.gfx.map((g) => at(g.ref)), ...sceneSpans.map((s) => s.a), ...tl.broll.map((b) => at(b.ref)), ...placed.flatMap((p) => p.clip.zoom.map((z) => p.start + (z.s - p.clip.in) / p.clip.speed))].filter((x): x is number => x !== undefined);
  const loose = tl.sfx.filter((s) => { const t = at(s.ref); return t !== undefined && !events.some((e) => Math.abs(e - t) <= 0.3); });
  if (loose.length) add({ code: 'unmotivated-sfx', class: 'advisory', msg: `${loose.length} sound effect(s) do not coincide with any cut, graphic, zoom, b-roll or movement`, evidence: loose.slice(0, 4).map((s) => `${s.kind} at ${r2(at(s.ref)!)} s`) });

  // ---- density, repetition, under-designed check, and pacing (advisory, or preference/objective)
  const zooms = placed.reduce((n, p) => n + p.clip.zoom.length, 0), trans = placed.filter((p) => p.clip.trans).length;
  // A sound effect on a graphic's entrance is part of that graphic, not a separate effect.
  const gfxStarts = [...tl.gfx.map((g) => at(g.ref)), ...sceneSpans.map((s) => s.a)].filter((x): x is number => x !== undefined);
  const looseSfx = tl.sfx.filter((s) => { const t = at(s.ref); return t === undefined || !gfxStarts.some((g) => Math.abs(g - t) <= 0.3); }).length;
  const decorCount = zooms + trans + tl.gfx.length + sceneSpans.length * 0.5 + looseSfx + tl.broll.length, fxCount = Math.round(decorCount), perMin = dur > 0 ? (decorCount / dur) * 60 : 0, lim = c.maxEffectsPerMinute ?? 12;
  if (dur >= 15 && perMin > lim) add({ code: 'effects-density', class: c.maxEffectsPerMinute === undefined && (c.zooms === true || c.transitions === true || c.graphics === true) ? 'preference' : c.maxEffectsPerMinute !== undefined ? 'objective' : 'advisory', msg: `${fxCount} weighted effects in ${r2(dur)} s (${r2(perMin)}/min; limit ${lim}/min)`, evidence: [`zooms ${zooms}, transitions ${trans}, graphics ${tl.gfx.length}, scenes ${sceneSpans.length}, sfx ${looseSfx}, b-roll ${tl.broll.length}`] });
  const designedTotal = tl.gfx.length + sceneSpans.length + tl.broll.length;
  const designedPerMin = dur > 0 ? (designedTotal / dur) * 60 : 0;
  const genreFloor = o.genre ? GENRE_FLOORS[o.genre]?.minPerMin ?? 1.5 : 1.5;
  const capDeclined = c.captions === false || (typeof c.captions === 'object' && (c.captions.burn === false || c.captions.style === 'none'));
  const capRequested = c.captions === true || (typeof c.captions === 'object' && (c.captions.burn === true || (!!c.captions.style && c.captions.style !== 'none')));
  const calmWithCaptions = o.genre && ['informative', 'educational'].includes(o.genre) && tl.captions.style !== 'none' && (designedTotal >= 1 || restrained);
  if (dur >= 18 && c.graphics !== false && !restrained && genreFloor > 0 && !calmWithCaptions && (designedPerMin < genreFloor || (designedTotal === 0 && tl.captions.style === 'none' && words.length >= 10))) {
    const rawUnedited = designedTotal === 0 && tl.captions.style === 'none' && !capDeclined && words.length >= 10;
    const explicitMissing = c.graphics === true && designedTotal === 0;
    add({
      code: 'under-designed',
      class: rawUnedited || explicitMissing ? 'objective' : 'advisory',
      msg: `visually minimal output: ${designedTotal} graphic/scene/b-roll moments in ${r2(dur)} s (${r2(designedPerMin)}/min, floor ${genreFloor}/min, captions ${tl.captions.style}); verify visually if restrained talking-head style is intended`,
      evidence: [`genre ${o.genre}; ${designedTotal} designed visuals, captions ${tl.captions.style}`],
      detail: { reviewRequired: true, designedPerMin: r2(designedPerMin), genreFloor },
    });
  }
  // ---- section differentiation & beat survival checks (#9, #13)
  if (dur >= 20 && sceneSpans.length >= 3 && !restrained && !(o.constraints?.brand?.colors?.length)) {
    const secSignatures = sceneSpans.map((s) => {
      const fills = s.layers.map((l) => (l as { fill?: string; bg?: string }).fill ?? (l as { bg?: string }).bg).filter(Boolean).slice(0, 2).join(',');
      return `${s.layers.map((l) => l.kind).slice(0, 3).join('+')}:${fills}`;
    });
    if (new Set(secSignatures).size === 1) {
      add({
        code: 'undifferentiated-sections',
        class: 'advisory',
        msg: `all ${sceneSpans.length} scene compositions share identical surface palette and layout; differentiate section acts unless intentional`,
        evidence: [secSignatures[0]!],
        detail: { reviewRequired: true },
      });
    }
  }
  const directedVisual = (o.direction?.beats ?? []).filter((b) => b.kind && ['title', 'keyword', 'hook', 'quote', 'stat', 'compare', 'card', 'split', 'pip', 'focus', 'ui', 'chart', 'steps', 'compose', 'end_card', 'broll'].includes(b.kind));
  if (directedVisual.length > 0 && designedTotal === 0 && dur >= 3) {
    add({
      code: 'directed-beat-dropped',
      class: 'advisory',
      msg: `direction specified ${directedVisual.length} visual beat(s) but 0 graphics/scenes/b-roll compiled onto the timeline`,
      evidence: directedVisual.slice(0, 4).map((b) => `${b.id ?? '?'}:${b.kind}`),
    });
  }
  const types = placed.filter((p) => p.clip.trans).map((p) => p.clip.trans!.type);
  if (types.length >= 4 && new Set(types).size === 1 && types[0] !== 'cut') add({ code: 'repetitive-pattern', class: c.transitions === true ? 'preference' : 'advisory', msg: `every transition is "${types[0]}" (${types.length}×): a uniform effect reads as a template`, evidence: [`${types.length} transitions`] });
  const unifiedItems = [
    ...tl.gfx.map((g) => ({ t: at(g.ref) ?? 0, sig: g.preset })),
    ...sceneSpans.map((s) => ({ t: s.a, sig: `scene:${s.layers.map((l) => l.kind).slice(0, 3).join('+')}` })),
  ].sort((x, y) => x.t - y.t);
  for (let i = 0; i + 2 < unifiedItems.length; i++) if (unifiedItems[i]!.sig === unifiedItems[i + 1]!.sig && unifiedItems[i]!.sig === unifiedItems[i + 2]!.sig) { add({ code: 'repetitive-pattern', class: 'advisory', msg: `three consecutive "${unifiedItems[i]!.sig}" graphics`, evidence: unifiedItems.map((x) => x.sig) }); break; }
  // Scale moves: zoom entries (source time) and keyframed scale changes such as punch-ins (clip-local time).
  const kfMoves = (p: (typeof placed)[number]) => (p.clip.fx ?? []).flatMap((e) => (e.type === 'kf' ? e.keys.filter((k, i) => i > 0 && k.s !== undefined && Math.abs(k.s - (e.keys[i - 1]!.s ?? 1)) > 0.04).slice(0, 1).map(() => p.start + e.keys[0]!.t) : []));
  const zt = placed.flatMap((p) => [...p.clip.zoom.map((z) => p.start + (z.s - p.clip.in) / p.clip.speed), ...kfMoves(p)]).sort((x, y) => x - y), gaps = zt.slice(1).map((t, i) => t - zt[i]!);
  if (gaps.length >= 4) { const m = gaps.reduce((s, x) => s + x, 0) / gaps.length, sd = Math.sqrt(gaps.reduce((s, x) => s + (x - m) ** 2, 0) / gaps.length); if (sd < 0.15 * m) add({ code: 'repetitive-pattern', class: c.zooms === true ? 'preference' : 'advisory', msg: `zooms every ${r2(m)} s like clockwork (sd ${r2(sd)} s): motivate them by content`, evidence: [`${zt.length} zooms`] }); }
  const framingChanges = placed.slice(1).filter((p, i) => {
    const prev = placed[i]!;
    return p.clip.trans || p.clip.src !== prev.clip.src || Math.abs((p.clip.base ?? 1) - (prev.clip.base ?? 1)) >= 0.08 || Math.abs(p.clip.cx - prev.clip.cx) >= 0.08;
  }).map((p) => p.start);
  const changes = [0, ...framingChanges, ...zt, ...tl.gfx.map((g) => at(g.ref) ?? 0), ...sceneSpans.flatMap((s) => [s.a, s.b]), ...tl.broll.flatMap((b) => { const t = at(b.ref) ?? 0; return [t, t + b.d]; }), dur].sort((x, y) => x - y);
  const still = changes.slice(1).map((t, i) => [changes[i]!, t] as const).filter(([x, y]) => y - x > (tl.settings.h > tl.settings.w ? 12 : 20));
  // Alternative: a restrained punch-in on the sentence start nearest the middle of each stretch (motivated by
  // the speech, not a fixed interval); zoom constraints are enforced by the correction engine.
  const limit = tl.settings.h > tl.settings.w ? 12 : 20;
  const punchAt = (x: number, y: number) => {
    const n = Math.floor((y - x) / (limit * 0.75)), starts = words.filter((w, k) => w.s > x + 2 && w.s < y - 2 && (k === 0 || w.s - words[k - 1]!.e > 0.25 || /[.!?]$/.test(words[k - 1]!.w)));
    return Array.from({ length: n }, (_, i) => x + ((i + 1) * (y - x)) / (n + 1)).map((g) => [...starts].sort((a, b) => Math.abs(a.s - g) - Math.abs(b.s - g))[0]?.s).filter((t, i, a): t is number => t !== undefined && a.indexOf(t) === i);
  };
  const punches = still.flatMap(([x, y]) => punchAt(x, y));
  if (still.length && dur <= 180) add({ code: 'static-stretch', class: 'advisory', msg: `${still.length} stretch(es) with no visual change longer than ${tl.settings.h > tl.settings.w ? 12 : 20} s: a held shot is right when the delivery carries it; change the picture only for a reason in the content`, detail: { reviewRequired: true }, evidence: still.map(([x, y]) => `${r2(x)}–${r2(y)} s`), at: [r2(still[0]![0]), r2(still[0]![1])], ...(punches.length && { fixOps: punches.map((t) => ({ op: 'punch', at: r2(t), to: 1.08, d: 0.5 })) }) });
  const shotLen = placed.length > 3 ? dur / placed.length : Infinity;
  if (shotLen < 1.2 && words.length / Math.max(1, dur) > 1.5) add({ code: 'frantic-pacing', class: 'advisory', msg: `average clip length ${r2(shotLen)} s under continuous speech`, evidence: [`${placed.length} clips in ${r2(dur)} s`] });

  // ---- typography and colour coherence (across BOTH tl.gfx and tl.scenes)
  const fonts = new Set([
    tl.captions.style !== 'none' ? tl.captions.font ?? 'default' : undefined,
    ...tl.gfx.map((g) => g.props?.font as string | undefined),
    ...sceneSpans.flatMap((s) => s.styles.map((st) => st.font)),
  ].filter(Boolean));
  if (fonts.size > 3) add({ code: 'typography-inconsistent', class: 'advisory', msg: `${fonts.size} type families on screen (${[...fonts].join(', ')}); 2–3 read as a system`, evidence: [...fonts].map(String) });
  const accents = new Set([tl.captions.style !== 'none' ? tl.captions.accent : undefined, ...tl.gfx.map((g) => g.props?.accent as string | undefined)].filter(Boolean).map((x) => String(x).toLowerCase()));
  if (accents.size > 3) add({ code: 'typography-inconsistent', class: 'advisory', msg: `${accents.size} accent colours`, evidence: [...accents] });

  // ---- product demonstration, narrative structure (hook / CTA), and audio bed checks
  const goalText = typeof o.goal === 'string'
    ? o.goal
    : o.goal
      ? [o.goal.objective, o.goal.outcome, o.goal.takeaway, o.goal.product, o.goal.cta].filter(Boolean).join(' ')
      : '';
  const goalProper = [...goalText.matchAll(/\b[A-Z][a-zA-Z0-9]{2,}\b/g)].map((m) => m[0]!).filter((w) => !GOAL_STOP.has(w.toLowerCase()));
  const prodTerms = [...new Set([...(c.product ? [c.product] : []), ...(typeof o.goal === 'object' && o.goal?.product ? [o.goal.product] : []), ...goalProper])];
  if (prodTerms.length && dur >= 12 && c.graphics !== false && !restrained) {
    // Normalize joined multi-word ASR variants and apply caption fixes so "agent proof" / "Agent 2" match "AgentProof".
    const fixPairs = (tl.captions.fix ?? []).map(([find, rep]) => [norm(find), norm(rep)] as const).filter(([f]) => f.length >= 3);
    const fixToks = words.map((w) => norm(w.w)).filter(Boolean);
    let correctedSpeech = fixToks.join(' ');
    for (const [f, rep] of fixPairs) {
      correctedSpeech = correctedSpeech.replace(new RegExp(`\\b${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), rep);
    }
    const compactSpeech = correctedSpeech.replace(/\s+/g, '');
    const countMatches = (ptRaw: string) => {
      const ptNorm = norm(ptRaw);
      const ptCompact = ptNorm.replace(/\s+/g, '');
      const wordRe = ptNorm ? new RegExp(`\\b${ptNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g') : undefined;
      const directHits = wordRe ? (correctedSpeech.match(wordRe) ?? []).length : 0;
      const joinedRe = ptCompact.length >= 6 ? new RegExp(ptCompact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : undefined;
      const joinedHits = joinedRe ? (compactSpeech.match(joinedRe) ?? []).length : 0;
      return Math.max(directHits, joinedHits);
    };
    const mentions = prodTerms.reduce((m, pt) => Math.max(m, countMatches(pt)), 0);
    const shownAssets = new Set([
      ...tl.broll.map((b) => b.src),
      ...(tl.scenes ?? []).flatMap((sc) => sc.spec.layers.filter((l) => l.kind === 'image' || l.kind === 'video').map((l) => (l as { asset?: string }).asset).filter((x): x is string => !!x)),
    ]);
    const matchedShown = (o.assetTerms?.size ?? 0) > 0
      ? [...shownAssets].some((id) => (o.assetTerms?.get(id) ?? []).some((t) => prodTerms.some((pt) => norm(t).includes(norm(pt)) || norm(t).replace(/\s+/g, '').includes(norm(pt).replace(/\s+/g, '')))))
      : shownAssets.size > 0;
    const hasInteractiveOrVideo = tl.broll.some((b) => shownAssets.has(b.src)) || (tl.scenes ?? []).some((sc) => sc.spec.layers.some((l) => l.kind === 'video' || l.id === 'cursor'));
    const minMentions = c.product ? 2 : 3;
    if (mentions >= minMentions && !matchedShown) {
      const sustainedDemo = o.genre === 'product' && Boolean(c.product) && mentions >= 3;
      add({ code: 'product-not-demonstrated', class: sustainedDemo ? 'objective' : 'advisory', msg: `product (${prodTerms.join(', ')}) named ${mentions}× in speech without visual demo/UI overlay; confirm via review if a casual mention was intentional`, evidence: [`${shownAssets.size} media overlay(s) in edit`], detail: { reviewRequired: !sustainedDemo, hasInteractiveOrVideo }, fixOps: [] });
    } else if (matchedShown && !hasInteractiveOrVideo && o.genre === 'product' && mentions >= 3) {
      add({ code: 'static-product-only', class: 'advisory', msg: `product (${prodTerms.join(', ')}) shown via static screenshot only; consider adding an animated ui_demo cursor click or screen recording`, evidence: ['no video layer or ui_demo cursor animation found'], detail: { reviewRequired: true, hasInteractiveOrVideo: false } });
    }
  }
  if (tl.captions.style !== 'none' && words.length >= 12 && !restrained && !tl.captions.emphasis && !(tl.captions.emphasisWords?.length)) {
    const keySet = new Set<string>([
      ...(o.glossary ?? []),
      ...(c.product ? [c.product] : []),
      ...words.filter((w) => /\d{2,}/.test(w.w)).map((w) => w.w.replace(/[^\p{L}\p{M}\p{N}%]/gu, '')),
    ].filter((x) => x.length >= 2));
    if (keySet.size) {
      add({
        code: 'unemphasised-key-term',
        class: 'advisory',
        msg: `key terms/figures (${[...keySet].slice(0, 4).join(', ')}) appear in captions without typographic emphasis`,
        evidence: ['captions.emphasis is disabled and emphasisWords is empty'],
        fixOps: [{ op: 'captions', emphasis: true, emphasisWords: [...keySet].slice(0, 6) }],
      });
    }
  }
  const fullSpeech = words.map((w) => w.w).join(' ');
  const ctaMatch = /\b(follow (me|us)|subscribe|comment below|link in (the )?bio|dm me|save this)\b/i.exec(fullSpeech);
  if (ctaMatch && dur >= 15) {
    const idx = words.findIndex((w) => ctaMatch[0]!.toLowerCase().startsWith(norm(w.w)));
    const wT = idx >= 0 ? words[idx]!.s : undefined;
    if (wT !== undefined && wT < dur * 0.72 && !sceneSpans.some((s) => s.a >= dur * 0.75)) {
      add({ code: 'cta-misplaced', class: 'advisory', msg: `call-to-action ("${ctaMatch[0]}") appears at ${r2(wT)}s (${Math.round((wT / dur) * 100)}% through); move CTA toward the ending`, evidence: [`CTA at ${r2(wT)}/${r2(dur)}s`], at: [r2(Math.max(0, wT - 0.5)), r2(wT + 2)] });
    }
  }
  if (words.length >= 12 && dur >= 15 && o.genre && ['product', 'informative', 'educational'].includes(o.genre) && !restrained) {
    const first4 = words.filter((w) => w.s < 4).map((w) => w.w).join(' ');
    const weakFillerStart = /^(?:hey|hi|hello|okay|ok|um+|uh+|welcome back|so (?:hey|today|basically|guys))\b/i.test(first4.trim());
    if (weakFillerStart && !hasStrongSpokenHook(first4) && !sceneSpans.some((s) => s.a < 2)) {
      add({ code: 'weak-hook', class: 'advisory', msg: 'opening 4s starts with low-tension filler/greeting and no strong spoken hook or visual hook', evidence: [`opening: "${first4.slice(0, 60)}"`], at: [0, 4], detail: { reviewRequired: true } });
    }
    if (!tl.music && c.music !== false && !c.music) {
      add({ code: 'no-music-bed', class: 'advisory', msg: 'no background music bed on spoken-word edit (valid if intentional sparse style)', evidence: ['tl.music is unset'], detail: { reviewRequired: true } });
    }
  }

  // ---- Phase 11: essential visual needs left unmet (advisory: the asset may simply not exist yet)
  for (const op of (o.opportunities ?? []).filter((x) => x.kind === 'supporting-visual' && x.priority === 'essential')) {
    const win = placed.filter((p) => !op.source || p.clip.src === op.source).flatMap((p) => { const a0 = Math.max(op.at[0], p.clip.in), a1 = Math.min(op.at[1], p.clip.out); return a1 > a0 ? [[p.start + (a0 - p.clip.in) / p.clip.speed, p.start + (a1 - p.clip.in) / p.clip.speed] as const] : []; });
    const span = win.reduce((sum, [x, y]) => sum + y - x, 0);
    if (span < 0.5) continue; // segment not in the edit
    // Phase 12: a composition (scene) that shows an image or video counts as a supporting visual too.
    // A random cutaway cannot satisfy an essential interface requirement. The engine resolves the
    // genuine library match to its imported media identity before asking the Inspector.
    const requiredAsset = op.need?.found?.asset;
    const shown = [...tl.broll.filter((b) => requiredAsset && b.src === requiredAsset).map((b) => [at(b.ref), b.d] as const), ...(tl.scenes ?? []).filter((e) => requiredAsset && e.spec.layers.some((l) => (l.kind === 'image' || l.kind === 'video') && (l as { asset?: string }).asset === requiredAsset)).map((e) => { try { const [a, b] = sceneRange(tl, words, e.spec); return [a, b - a] as const; } catch { return [undefined, 0] as const; } })];
    const covered = win.reduce((sum, [x, y]) => sum + shown.reduce((c, [t, d]) => (t === undefined ? c : c + Math.max(0, Math.min(y, t + d) - Math.max(x, t))), 0), 0);
    if (covered / span < 0.4) add({ code: 'missing-supporting-visual', class: 'advisory', msg: `${r2(win[0]![0])}–${r2(win.at(-1)![1])} s: ${op.purpose}, but nothing shows it (${op.need?.found ? 'the matched asset was not placed' : `needs ${op.need?.describe ?? 'a supporting visual'}`})`, evidence: [`opportunity ${op.id} (essential)`, `covered ${Math.round((covered / span) * 100)} %`], at: [r2(win[0]![0]), r2(win.at(-1)![1])] });
  }

  // ---- explicit requirements (objective)
  const req = (ok: boolean, what: string, fixOps?: Record<string, unknown>[]) => { if (!ok) add({ code: 'unfulfilled-requirement', class: 'objective', msg: what, evidence: ['production constraints'], ...(fixOps && { fixOps }) }); };
  if (c.target !== undefined) req(dur <= c.target + 1.5, `length ${r2(dur)} s exceeds the requested ${c.target} s`);
  if (c.ratio) req(tl.settings.ratio === c.ratio, `ratio ${tl.settings.ratio} but ${c.ratio} was requested`, [{ op: 'format', ratio: c.ratio }]);
  if (capRequested) req(tl.captions.style !== 'none', 'captions were requested but none are burned in', [{ op: 'captions', pos: 'lower' }]);
  if (capDeclined) req(tl.captions.style === 'none', 'captions were declined but are burned in', [{ op: 'captions', style: 'none' }]);
  if (c.zooms === false) req(zooms === 0 && !placed.some((p) => (p.clip.fx ?? []).some((e) => e.type === 'kf')), 'zooms were declined but the edit zooms');
  if (c.graphics === false) req(tl.gfx.length === 0, `graphics were declined but ${tl.gfx.length} are present`, tl.gfx.map((g) => ({ op: 'remove', id: g.id })));
  if (c.transitions === false) req(trans === 0, `transitions were declined but ${trans} are present`);
  if (c.music) req(!!tl.music, `music "${c.music}" was requested but there is none`);
  for (const [k0, k1] of c.keep ?? []) req(placed.some((p) => p.clip.in <= k0 + 0.2 && p.clip.out >= k1 - 0.2), `must-keep range ${k0}–${k1} s is not fully in the edit`);
  for (const [v0, v1] of c.avoid ?? []) req(!placed.some((p) => p.clip.in < v1 - 0.2 && p.clip.out > v0 + 0.2), `range ${v0}–${v1} s was to be avoided but is in the edit`);
  const look = (g?: { saturation?: number; lut?: string; curves?: unknown; temp?: number; tint?: number; vignette?: number }) => !!g && (g.lut !== undefined || g.curves !== undefined || (g.saturation !== undefined && g.saturation !== 1) || !!g.temp || !!g.tint || !!g.vignette);
  // Authorization applies to automated (production) edits: a look the user applied by hand is their instruction.
  if (o.constraints && !c.allowLook && (look(tl.color) || tl.clips.some((x) => look(x.color)))) add({ code: 'unauthorized-look', class: 'objective', msg: 'a colour look (LUT, curves, saturation, temperature, tint or vignette) is applied without authorization', evidence: ['constraints.allowLook is not set'], fixOps: [...(look(tl.color) ? [{ op: 'color', clear: true }] : []), ...tl.clips.filter((x) => look(x.color)).map((x) => ({ op: 'color', clip: x.id, clear: true }))] });
  if (o.constraints && !c.allowBackgroundChange && tl.clips.some((x) => (x.fx ?? []).some((e) => e.type === 'chromakey' || e.type === 'mask'))) add({ code: 'unauthorized-background', class: 'objective', msg: 'a chroma key or mask changes the background without authorization', evidence: ['constraints.allowBackgroundChange is not set'] });

  // ---- audio balance from the rendered preview (objective, measured): music in pauses vs speech level
  if (o.renderedPath && tl.music && words.length >= 10) {
    const origin = o.renderedRange?.[0] ?? 0, end = o.renderedRange?.[1] ?? dur;
    const env = await audioEnvelope(o.ffmpeg ?? 'ffmpeg', o.renderedPath, 0.1, end - origin + 1);
    const inSpeech = (t: number) => words.some((w) => t >= w.s && t <= w.e);
    const sp = env.filter((_, i) => inSpeech(origin + i * 0.1 + 0.05)), gap = env.filter((_, i) => !words.some((w) => origin + i * 0.1 + 0.05 >= w.s - 0.3 && origin + i * 0.1 + 0.05 <= w.e + 0.3));
    if (sp.length > 20 && gap.length > 10) {
      const s = median(sp), g = median(gap);
      if (g > s - 6) add({ code: 'music-masks-speech', class: 'objective', msg: `music between phrases (${r2(g)} dBFS) is within 6 dB of speech (${r2(s)} dBFS): speech will be hard to follow`, evidence: [`median RMS over ${sp.length} speech / ${gap.length} pause windows of the preview`], fixOps: [{ op: 'music', src: tl.music.src, vol: r2(Math.max(-40, (tl.music.vol ?? -18) - 6)), duck: true, fade: tl.music.fade }] });
    }
  }

  // ---- Phase 12: composition design checks (decoded-frame contrast, legibility, obstruction, density, motion)
  for (const f of await designFindings(tl, words, analyses, { renderedPath: o.renderedPath, renderedRange: o.renderedRange, ffmpeg: o.ffmpeg, assets: o.assets, genre: o.genre, goal: o.goal, constraints: c })) out.push(f);
  // ---- Phase 14: audiovisual checks on the rendered output (freezes, abrupt cuts, transition patterns, cues, loudness)
  for (const f of await avFindings(tl, words, analyses, { renderedPath: o.renderedPath, renderedRange: o.renderedRange, ffmpeg: o.ffmpeg, constraints: c, genre: o.genre, goal: o.goal })) out.push(f);
  out.push(...creativeOpportunities(tl, words, o));

  const n = (k: EditorialClass) => out.filter((f) => f.class === k).length;
  return { findings: out, summary: { objective: n('objective'), advisory: n('advisory'), preference: n('preference'), note: 'No objective defects is not proof of creative quality: advisories and human review still apply.' } };
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)]! : 0; };


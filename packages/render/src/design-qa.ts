/**
 * FRAME Inspector, design checks (Phase 12). Compositions (timeline scenes) are checked for:
 * text contrast measured on DECODED frames of the rendered preview, screenshot legibility at its displayed size,
 * obstruction of the presenter/subject, composition density, reading time and excess motion. Geometry checks
 * (safe area, collisions, clipping) are the scene diagnostics (`diagnoseScenes`), which the Inspector already runs.
 *
 * Contrast is measured, not assumed: inside a text layer's box the median luminance of the rendered pixels stands for the ground and
 * the farther of the 0.2nd/99.8th percentiles for the glyphs (small type covers well under 1 % of
 * a generous text box); their WCAG ratio below 3:1 (large text) is an objective defect.
 */
import { layout, resolveRef, resolveAnchor, sampleKeys, RATIOS, type Key, type Timeline, type TlWord } from '../../core/src/index.ts';
import { sceneRange } from '../../motion/src/scene.ts';
import { makeWidthMeasurer } from '../../motion/src/captions.ts';
import { resolveFont } from '../../motion/src/fonts.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import { estimateGlyphHeightPx } from '../../media/src/library.ts';
import { PHONE_PT, phonePt, uiTextPx, readableCropWidth } from './legibility.ts';
import { runBinary } from '../../media/src/exec.ts';
import { cropCentre, sourceToOutput } from './footage-qa.ts';
import { hasStrongSpokenHook, isRestrainedIntent } from './creative-qa.ts';
import type { EditorialFinding } from './editorial-qa.ts';

type Box = { x: number; y: number; w: number; h: number };
type L = { id: string; kind: string; x: number; y: number; w: number; h: number; text?: string; asset?: string; fit?: string; bleed?: boolean; start?: number; end?: number; opacity?: number; group?: string; rotation?: number; motionPath?: unknown; reveal?: unknown; keys?: Key[]; anim?: unknown };
const r2 = (x: number) => Math.round(x * 100) / 100;
const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const ratio = (a: number, b: number) => { const [x, y] = [lin(a), lin(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
const hexContrast = (a: string, b: string) => {
  const ch = (h: string, i: number) => lin(parseInt(h.slice(i, i + 2), 16));
  const l = (h: string) => 0.2126 * ch(h, 1) + 0.7152 * ch(h, 3) + 0.0722 * ch(h, 5);
  const [x, y] = [l(a), l(b)].sort((p, q) => q - p);
  return r2((x! + 0.05) / (y! + 0.05));
};
const overlapFrac = (a: Box, b: Box) => (Math.max(0, Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)) * Math.max(0, Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2))) / Math.max(1e-9, b.w * b.h);

/** Decode one grey frame of `file` at `t` seconds, scaled to `w`×`h`. */
export async function grayFrame(ffmpeg: string, file: string, t: number, w: number, h: number): Promise<Uint8Array | undefined> {
  const b = await runBinary(ffmpeg, ['-v', 'error', '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { maxBytes: w * h + 16 }).catch(() => undefined);
  return b && b.length >= w * h ? new Uint8Array(b.buffer, b.byteOffset, w * h) : undefined;
}

/** Glyph/ground contrast inside a box of a decoded grey frame (median ground vs the 0.2nd/99.8th-percentile glyph). */
export function boxContrast(px: Uint8Array, W: number, H: number, b: Box): { ratio: number; lo: number; hi: number } | undefined {
  const x0 = Math.max(0, Math.floor((b.x - b.w / 2) * W)), x1 = Math.min(W, Math.ceil((b.x + b.w / 2) * W));
  const y0 = Math.max(0, Math.floor((b.y - b.h / 2) * H)), y1 = Math.min(H, Math.ceil((b.y + b.h / 2) * H));
  if (x1 - x0 < 4 || y1 - y0 < 4) return undefined;
  const hist = new Array(256).fill(0); let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[px[y * W + x]!]++; n++; }
  const pct = (p: number) => { let c = 0; for (let v = 0; v < 256; v++) { c += hist[v]; if (c >= p * n) return v; } return 255; };
  // Ground = the median; glyphs = the extreme percentile farthest from it (glyphs cover a small share of the box).
  const mid = pct(0.5), lo = pct(0.002), hi = pct(0.998);
  const glyph = Math.abs(hi - mid) >= Math.abs(mid - lo) ? hi : lo;
  return { ratio: r2(ratio(mid, glyph)), lo: Math.min(mid, glyph), hi: Math.max(mid, glyph) };
}

/**
 * Text contrast measured locally: the glyphs' estimated extent (characters × size, aligned in the box) is cut into
 * slices of ~2.5 em and each slice is measured against its own ground; the worst slice counts. A box that straddles
 * a light and a dark background is therefore judged where the text actually is.
 */
export function textContrast(px: Uint8Array, W: number, H: number, l: Box & { text: string; align?: string }, size: number, measuredWidth?: number): { ratio: number; lo: number; hi: number } | undefined {
  const bw = l.w * W, est = Math.min(bw, measuredWidth ?? l.text.length * size * 0.55);
  const left = (l.x - l.w / 2) * W + (l.align === 'left' ? 0 : l.align === 'right' ? bw - est : (bw - est) / 2);
  const n = Math.max(1, Math.round(est / (2.5 * size)));
  let worst: { ratio: number; lo: number; hi: number } | undefined;
  for (let i = 0; i < n; i++) {
    const c = boxContrast(px, W, H, { x: (left + (est * (i + 0.5)) / n) / W, y: l.y, w: est / n / W, h: l.h });
    if (c && (!worst || c.ratio < worst.ratio)) worst = c;
  }
  return worst;
}

/** Select actual visible layer times, not one shared scene midpoint (late reveals may be absent there). */
export function textSampleTimes(l: Pick<L, 'start' | 'end' | 'opacity' | 'keys'>, duration: number, fps: number): number[] {
  const start = l.start ?? 0, end = Math.min(duration, l.end ?? duration);
  const visible: number[] = [];
  for (let frame = Math.ceil(start * fps); frame < Math.floor(end * fps); frame++) {
    const t = frame / fps;
    if ((l.opacity ?? 1) * sampleKeys(l.keys ?? [], 'o', t - start) >= .98) visible.push(t);
  }
  if (!visible.length) return [];
  return [...new Set([.2, .5, .8].map((q) => visible[Math.floor((visible.length - 1) * q)]!))];
}

export async function designFindings(tl: Timeline, words: TlWord[], analyses: Map<string, FootageAnalysis>, o: { renderedPath?: string; renderedRange?: [number, number]; ffmpeg?: string; assets?: Map<string, { w?: number; h?: number; screen?: boolean }>; genre?: string; goal?: string | { tone?: string }; constraints?: { minimal?: boolean; graphics?: boolean; design?: { profile?: string; plate?: string }; brand?: { colors?: string[]; fonts?: unknown } } } = {}): Promise<EditorialFinding[]> {
  const out: EditorialFinding[] = [];
  const add = (f: Omit<EditorialFinding, 'severity'>) => out.push({ ...f, severity: f.class === 'objective' ? 'defect' : 'advisory' });
  const scenes = tl.scenes ?? [];
  const placed = layout(tl);
  const dur = placed.reduce((m, p) => Math.max(m, p.start + p.dur), 0);
  const restrained = isRestrainedIntent(o);
  const when = scenes.flatMap((e) => { try { const [a, b] = sceneRange(tl, words, e.spec); return [{ e, t0: a, d: b - a, layers: e.spec.layers as unknown as L[] }]; } catch { return []; } });
  // Empty first frame check (hook/cover frame at t = 0) when no graphic/title/broll opens AND speech doesn't already carry a strong spoken hook.
  if (o.genre && ['product', 'informative', 'educational'].includes(o.genre) && dur >= 10 && !restrained) {
    const first4s = words.filter((w) => w.s < 4).map((w) => w.w).join(' ');
    const strongSpeech = hasStrongSpokenHook(first4s) && o.constraints?.graphics !== true;
    const hasOpen = when.some((x) => x.t0 <= 1.5) || tl.gfx.some((g) => (resolveRef(placed, g.ref as never) ?? 99) <= 1.5) || tl.broll.some((b) => (resolveRef(placed, b.ref as never) ?? 99) <= 1.5);
    if (!hasOpen && !strongSpeech) add({ code: 'empty-hook-frame', class: 'advisory', msg: 'frame 0–1.5 s has no visual hook and speech does not establish an immediate tension/question; review visually', evidence: ['first 1.5 s contains unillustrated opening speech'], at: [0, 1.5], detail: { reviewRequired: true } });
  }
  if (!scenes.length) return out;
  const [OW, OH] = RATIOS[tl.settings.ratio];
  const portrait = OH > OW;
  // Frames are decoded at full output size: thin small type loses its contrast when downscaled.
  const FW = OW, FH = OH;

  for (const { e, t0, d, layers } of when) {
    const at: [number, number] = [r2(t0), r2(t0 + d)];
    // ---- text contrast on the decoded preview (objective when measured below 3:1)
    if (o.renderedPath) {
      const texts = layers.filter((l) => l.kind === 'text' && l.text);
      const decoded = new Map<number, Promise<Uint8Array | undefined>>();
      for (const l of texts) {
        // These transforms need glyph masks for faithful measurement; never certify the static box instead.
        if (l.group || l.anim || l.motionPath || l.reveal || l.rotation || e.spec.camera?.length || l.keys?.some((k) => k.r)) {
          add({ code: 'contrast-not-measured', class: 'advisory', msg: `scene ${e.id}/${l.id}: animated glyph/group/camera geometry requires direct frame review`, evidence: ['static box sampling cannot establish glyph contrast for this transform'], at, detail: { scene: e.id, layer: l.id, reviewRequired: true } });
          continue;
        }
        const keys = l.keys?.map((k) => ({ ...k, t: typeof k.t === 'number' ? k.t : Math.max(0, resolveAnchor(tl, words, k.t).t - t0 - (l.start ?? 0)) }));
        const times = textSampleTimes({ ...l, keys }, d, tl.settings.fps).map((t) => t0 + t).filter((t) => !o.renderedRange || (t >= o.renderedRange[0] && t < o.renderedRange[1]));
        if (!times.length) {
          add({ code: 'contrast-not-measured', class: 'advisory', msg: `scene ${e.id}/${l.id}: no settled visible text sample in the inspected range`, evidence: ['no text sample at ≥98% layer opacity'], at, detail: { scene: e.id, layer: l.id, reviewRequired: true } });
          continue;
        }
        const frames = await Promise.all(times.map((t) => {
          if (!decoded.has(t)) decoded.set(t, grayFrame(o.ffmpeg ?? 'ffmpeg', o.renderedPath!, t - (o.renderedRange?.[0] ?? 0), FW, FH));
          return decoded.get(t)!;
        }));
        if (frames.some((px) => !px)) throw new Error(`encoded scene ${e.id} contrast inspection could not decode every requested frame`);
        const st = (e.spec.styles ?? []).find((x) => x.id === (l as { style?: string }).style);
        const ms = frames.map((px, i) => {
          const local = times[i]! - t0 - (l.start ?? 0), scale = sampleKeys(keys ?? [], 's', local);
          const box = { ...l, text: l.text!, x: l.x + sampleKeys(keys ?? [], 'x', local), y: l.y + sampleKeys(keys ?? [], 'y', local), w: l.w * scale, h: l.h * scale };
          const size = (st?.size ?? 48) * scale * (FW / OW);
          const measuredWidth = makeWidthMeasurer(resolveFont(st?.font ?? 'regular').name, size, /bold|heavy|display/i.test(st?.font ?? '') ? 700 : 400)(l.text!);
          return textContrast(px!, FW, FH, box, size, measuredWidth);
        }).filter((x) => !!x).sort((a, b) => a!.ratio - b!.ratio);
        const c = ms[Math.floor(ms.length / 2)], tm = times[Math.floor(times.length / 2)]!;
        if (c && c.ratio < 3) add({ code: 'low-contrast-text', class: 'objective', msg: `scene ${e.id}: "${l.text!.slice(0, 40)}" measures ${c.ratio}:1 against its ground in the rendered frames around ${r2(tm)} s (needs ≥ 3:1)`, evidence: [`median of ${ms.length} decoded frames ${FW}×${FH} (${ms.map((m) => m!.ratio).join(', ')}:1); ground/glyph luma ${c.lo}–${c.hi}`], at, detail: { scene: e.id, layer: l.id, ratio: c.ratio } });
      }
    }
    // ---- chart label contrast against its panel background (objective below 3:1)
    for (const l of layers as (L & { textColor?: string; mutedColor?: string })[]) {
      if (l.kind !== 'chart') continue;
      const panel = (layers as (L & { fill?: string; gradient?: { stops?: { color: string }[] } })[])
        .find((q) => q !== l && q.kind !== 'text' && overlapFrac(q, l) >= 0.6);
      const panelHex = (panel?.fill ?? panel?.gradient?.stops?.[0]?.color)?.slice(0, 7);
      if (!panelHex || panelHex.length !== 7) continue;
      for (const [role, col] of [['textColor', l.textColor], ['mutedColor', l.mutedColor]] as const) {
        if (!col || col.length < 7) continue;
        const c = hexContrast(col.slice(0, 7), panelHex);
        if (c < 3) add({ code: 'low-contrast-chart-label', class: 'objective', msg: `scene ${e.id}/${l.id}: chart ${role} (${col}) against panel ${panelHex} measures ${c}:1 (< 3:1)`, evidence: [`chart ${role} contrast ${c}:1`], at, detail: { scene: e.id, layer: l.id, role, ratio: c } });
      }
    }
    // ---- interface legibility at its displayed size: screenshots, and video layers known to be screen recordings.
    // Objective when body text lands below the phone floor and the capture stays up long enough to be read (≥ 1.5 s);
    // a shorter whole-screen glimpse can be a deliberate establishing shot and stays advisory.
    // A thumbnail shown in passing (`glance`) is not there to be read.
    for (const l of layers.filter((x) => (x.kind === 'image' || (x.kind === 'video' && o.assets?.get(x.asset ?? '')?.screen)) && x.asset && !(x as { glance?: boolean }).glance)) {
      const src = o.assets?.get(l.asset!);
      if (!src?.w || !src.h) continue;
      const [srcW, srcH] = [src.w, src.h];
      const shown = l.fit === 'cover' ? l.w * OW : Math.min(l.w * OW, l.h * OH * (srcW / srcH));
      const shownH = l.fit === 'cover' ? l.h * OH : shown * (srcH / srcW);
      const crop = (l as { crop?: { w?: number; h?: number } }).crop;
      const cropW = crop?.w, cropH = crop?.h;
      const effSrcW = Math.round(srcW * (cropW ?? 1));
      const effSrcH = Math.round(srcH * (cropH ?? 1));
      // Small square badges/brand logos (< 750px on both axes) are not dense multi-column UI screenshots.
      if (effSrcW < 750 && effSrcH < 750) continue;
      const denseDesktopUi = effSrcW >= 1200 && effSrcH >= 750;
      const charsEst = denseDesktopUi ? 165 : effSrcW >= 950 && effSrcH >= 900 ? 145 : 120;
      const glyphPx = estimateGlyphHeightPx(shown, shownH, charsEst, cropH);
      const k = shown / effSrcW;
      const severelyShrunk = (k < 0.45 && shown < 760) || (denseDesktopUi && k < 0.56 && shown < 900);
      const tinyPortraitText = portrait && l.w < 0.72 && effSrcW >= 800 && shown / OW < 0.72;
      const hasSiblingComposeStack = layers.some((sl) => sl.id !== l.id && (sl.id === 'cpanel' || sl.id.startsWith('ct')));
      const page = (l as { page?: number }).page; // the page's CSS width, when the capture says
      const uiPt = phonePt(uiTextPx(srcW, srcH, shown, cropW ?? 1, page), OW, OH);
      const keep = readableCropWidth(srcW, srcH, shown, OW, OH, undefined, cropW ?? 1, page);
      const span = Number.isFinite(d) ? d : e.spec.duration; // scene span when timing resolves, else its declared duration
      const dwell = Math.max(0, Math.min(span, l.end ?? span) - (l.start ?? 0));
      if ((severelyShrunk && (!cropH || cropH >= 0.75 || glyphPx < 22)) || (glyphPx < 15 && k < 0.65 && shown < 950) || tinyPortraitText || uiPt < PHONE_PT.comfortable) {
        const sf = e.spec.safe ?? { left: 0.05, top: 0.08, right: 0.11, bottom: 0.21 };
        const safeW = Math.max(0.4, 1 - sf.left - sf.right);
        const safeH = Math.max(0.3, 1 - sf.top - sf.bottom);
        const cx = Math.round((sf.left + safeW / 2) * 1000) / 1000;
        const widerW = Math.min(safeW - 0.01, Math.max(l.w * 1.45, OH > OW ? 0.83 : 0.78));
        const newH = Math.min(safeH - 0.02, 0.62, Math.round(((widerW * OW * (srcH / srcW)) / OH) * 100) / 100);
        const cy = Math.round(Math.min(1 - sf.bottom - newH / 2, Math.max(sf.top + newH / 2, l.y)) * 1000) / 1000;
        add({
          code: 'unreadable-screenshot',
          class: uiPt < PHONE_PT.floor && dwell >= 1.5 ? 'objective' : 'advisory',
          msg: `scene ${e.id}: ${l.asset} (${effSrcW}×${effSrcH} px) is shown ${Math.round(shown)} px wide (${Math.round(k * 100)}%); its body text is ≈${uiPt} pt on a phone (readable ≥ ${PHONE_PT.comfortable} pt). Crop to ≈${Math.round(keep * 100)}% of its width around the part being discussed`,
          evidence: ['displayed width / source width', `estimated UI body text ${uiPt} pt on phone`, `on screen ${r2(dwell)} s`],
          at,
          ...(!hasSiblingComposeStack && widerW > l.w + 0.08 && {
            fixOps: [{
              op: 'scene',
              id: e.id,
              spec: {
                ...e.spec,
                layers: e.spec.layers.map((sl) => (sl.id === l.id ? { ...sl, x: cx, y: cy, w: Math.round(widerW * 100) / 100, h: newH } : sl)),
              },
            }],
          }),
          detail: { scene: e.id, layer: l.id, asset: l.asset, scale: r2(k), glyphPx, uiPt, keep: r2(keep) },
        });
      }
      if (l.fit === 'cover' && Math.abs(l.w * OW / (l.h * OH) - srcW / srcH) > 0.15) add({ code: 'cropped-screenshot', class: 'advisory', msg: `scene ${e.id}: ${l.asset} is cover-cropped; parts of the interface are cut`, evidence: [`box aspect ${r2((l.w * OW) / (l.h * OH))} vs source ${r2(srcW / srcH)}`], at });
    }
    // ---- obstruction of the presenter / subject (advisory). Full-bleed cutaways (split/pip/focus or full-canvas diagrams)
    // and behind-subject compositions intentionally replace or frame the presenter rather than crashing into them.
    const p = placed.find((q) => t0 + d / 2 >= q.start && t0 + d / 2 < q.start + q.dur);
    const an = p && analyses.get(p.clip.src), pr = an?.inferred.presenter;
    const isBehindSubject = Boolean((e.spec as { behind?: boolean }).behind);
    const hasFullCutawayBg = layers.some((l) => l.bleed && l.kind === 'rect' && l.w >= 0.95 && l.h >= 0.95);
    const reshown = layers.some((l) => l.kind === 'video' && l.asset === p?.clip.src);
    const hasIntentionalShowcase = hasFullCutawayBg && (reshown || layers.some((l) => (l.kind === 'image' && l.w >= 0.6) || l.kind === 'path' || l.kind === 'chart' || l.id === 'fbg' || l.id === 'cbg'));
    if (p && an && pr && pr.confidence >= 0.4 && !isBehindSubject && !hasIntentionalShowcase) {
      const srcT = p.clip.in + (t0 + d / 2 - p.start) * p.clip.speed;
      const [cx, cy] = cropCentre(p.clip, srcT);
      const box = sourceToOutput(pr, { w: an.asset.w, h: an.asset.h }, { w: OW, h: OH }, cx, cy);
      const cover = layers.filter((l) => l.kind !== 'text' && !(reshown && l.bleed)).filter((l) => !(reshown && l.kind === 'video'));
      const f = Math.min(1, cover.reduce((s, l) => s + overlapFrac(l, box), 0));
      if (f > 0.25) {
        const altY = box.y > 0.5 ? Math.max(0.16, Math.min(0.32, box.y - box.h / 2 - 0.14)) : Math.min(0.82, Math.max(0.68, box.y + box.h / 2 + 0.14));
        add({
          code: 'composition-covers-subject',
          class: 'advisory',
          msg: `scene ${e.id} covers ${Math.round(f * 100)} % of the presenter`,
          evidence: [`presenter box ${r2(box.x)},${r2(box.y)} ${r2(box.w)}×${r2(box.h)} (analysis)`],
          at,
          fixOps: [{ op: 'scene', id: e.id, spec: { ...e.spec, layers: e.spec.layers.map((sl) => (cover.includes(sl as never) ? { ...sl, y: Math.round(altY * 100) / 100 } : sl)) } }],
        });
      }
    }
    // ---- reading time (advisory): on-screen words vs time visible
    const wordCount = layers.filter((l) => l.kind === 'text').reduce((s, l) => s + (l.text ?? '').split(/\s+/).filter(Boolean).length, 0);
    if (wordCount >= 6 && wordCount / Math.max(0.1, d - 0.8) > 3.5) add({ code: 'text-too-fast', class: 'advisory', msg: `scene ${e.id}: ${wordCount} words on screen for ${r2(d)} s (> 3.5 words/s)`, evidence: ['comfortable reading ≈ 3 words/s'], at });
    // ---- excess motion (advisory): many layers travelling far or spinning
    const moving = layers.filter((l) => { const k = l.keys ?? []; const span = (f: 'x' | 'y' | 's' | 'r') => { const v = k.map((q) => q[f]).filter((x): x is number => x !== undefined); return v.length ? Math.max(...v) - Math.min(...v) : 0; }; return span('x') + span('y') > 0.25 || span('s') > 0.6 || span('r') > 30; });
    if (moving.length >= 4) add({ code: 'excess-motion', class: 'advisory', msg: `scene ${e.id}: ${moving.length} layers travel far, scale or spin at once`, evidence: moving.slice(0, 6).map((l) => l.id), at });
  }
  // ---- density across the edit (advisory): compositions too close or too many in 10 s
  const starts = [...when.map((x) => [x.t0, x.t0 + x.d] as const), ...tl.broll.flatMap((b) => { const t = resolveRef(placed, b.ref as never); return t === undefined ? [] : [[t, t + b.d] as const]; })].sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < starts.length; i++) {
    const inTen = starts.filter(([x]) => x >= starts[i]![0] && x < starts[i]![0] + 10).length;
    const next = starts[i + 1];
    if (inTen > 2 || (next && next[0] - starts[i]![1] < 0.8 && next[0] > starts[i]![0])) { add({ code: 'composition-density', class: 'advisory', msg: inTen > 2 ? `${inTen} compositions within 10 s from ${r2(starts[i]![0])} s` : `compositions at ${r2(starts[i]![0])} s and ${r2(next![0])} s leave < 0.8 s of clean footage between them`, evidence: ['about one composition per 5–10 s reads as designed, not busy'], at: [r2(starts[i]![0]), r2((next ?? starts[i]!)[1])] }); break; }
  }
  // ---- styling coherence, typographic ladder, and template repetition across compositions
  const plateFills = new Set<string>();
  const textSizes: number[] = [];
  const signatures: string[] = [];
  const lockedBrandDesign = Boolean(o.constraints?.brand?.colors?.length || o.constraints?.brand?.fonts || o.constraints?.minimal);
  for (const x of when) {
    const fills: string[] = [];
    for (const l of x.layers as (L & { fill?: string; bg?: string; gradient?: { stops?: { color: string }[] }; style?: string })[]) {
      if (l.fill && !l.fill.endsWith('00')) fills.push(l.fill.slice(0, 7).toLowerCase());
      if (l.bg) fills.push(l.bg.slice(0, 7).toLowerCase());
      if (l.gradient?.stops?.[0]?.color) fills.push(l.gradient.stops[0].color.slice(0, 7).toLowerCase());
      if (l.kind === 'text' && l.style) {
        const st = (x.e.spec.styles ?? []).find((s) => s.id === l.style);
        if (st?.size) {
          textSizes.push(st.size);
          // Judged at phone size for every ratio: a landscape frame watched on a phone shrinks type too.
          const pt = phonePt(st.size, OW, OH);
          if (pt < PHONE_PT.comfortable) {
            add({ code: 'type-too-small', class: pt < PHONE_PT.floor ? 'objective' : 'advisory', msg: `scene ${x.e.id}/${l.id}: ${st.size}px text is ${pt} pt on a phone (floor ${PHONE_PT.floor} pt, readable ≥ ${PHONE_PT.comfortable} pt)`, evidence: [`${st.size}px at ${OW}x${OH} → ${pt} pt`], at: [r2(x.t0), r2(x.t0 + x.d)], detail: { scene: x.e.id, layer: l.id, pt } });
          }
        }
      }
    }
    fills.forEach((f) => plateFills.add(f));
    const isSpeakerLowerThird = x.layers.some((l) => l.id === 'bar' || l.id === 'name') && x.layers.every((l) => l.y >= 0.65);
    const sig = isSpeakerLowerThird ? `lt:${x.layers.map((l) => l.kind).join('+')}` : `${x.layers.map((l) => l.kind).join('+')}:${fills.slice(0, 2).join(',')}`;
    if (!isSpeakerLowerThird) signatures.push(sig);
  }
  if (plateFills.size >= 5) add({ code: 'design-system', class: 'advisory', msg: `${plateFills.size} distinct panel/surface colours across scenes; consolidate to 1–2 surface + 1 accent tokens`, evidence: [...plateFills] });
  if (textSizes.length >= 3) {
    const mx = Math.max(...textSizes), mn = Math.min(...textSizes);
    if (mn > 0 && mx / mn < 1.35 && !restrained) add({ code: 'flat-hierarchy', class: 'advisory', msg: `text size range is narrow (${mn}–${mx}px, ratio ${r2(mx / mn)} < 1.35): confirm typographic hierarchy visually`, evidence: [`sizes ${mn}..${mx}px`], detail: { reviewRequired: true } });
  }
  if (!lockedBrandDesign && !restrained) {
    for (let i = 0; i + 3 < signatures.length; i++) {
      if (signatures[i] === signatures[i + 1] && signatures[i] === signatures[i + 2] && signatures[i] === signatures[i + 3]) {
        add({ code: 'template-repetition', class: 'advisory', msg: `4+ consecutive scenes reuse identical layout/palette (${signatures[i]!.split(':')[0]}); review whether continuity or a different visual mechanism serves the intent`, evidence: [signatures[i]!], detail: { reviewRequired: true } });
        break;
      }
    }
  }
  return out;
}

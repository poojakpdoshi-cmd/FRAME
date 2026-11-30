/** Evidence inventory, not an aesthetic score. Unmeasured judgements remain explicitly open. */
import { layout, resolveRef, type Timeline, type TlWord } from '../../core/src/index.ts';
import { sceneRange } from '../../motion/src/scene.ts';
import type { EditorialFinding, EditorialOptions } from './editorial-qa.ts';

const CRITERIA: [string, RegExp, string][] = [
  ['narrative coherence', /clipped-word|unfulfilled|narrative/, 'word boundaries and explicit requirements; causal meaning and emotional arc need review'],
  ['visual storytelling', /supporting-visual|unmotivated|preserve/, 'source-scoped visual opportunities; no scene-level event recognition'],
  ['editorial relevance', /unmotivated|irrelevant|supporting/, 'transcript/asset alignment is a heuristic, not proof of relevance'],
  ['audience comprehension', /caption|read|supporting|competing/, 'reading time, captions and missing evidence; audience testing remains open'],
  ['creative composition', /composition|crop|subject|presenter|safe/, 'geometry and obstruction from sampled tracks'],
  ['motion design', /motion|zoom|freeze|transition/, 'movement density, keyframes and encoded freezes'],
  ['typography', /text|typography|caption/, 'measured bounds, reading time and sampled encoded contrast'],
  ['visual hierarchy', /competing|density|obstruction|contrast/, 'competing text and composition density'],
  ['asset relevance', /asset|broll|supporting|screenshot/, 'genuine acquisition and transcript matching; semantic relevance needs review'],
  ['pacing and rhythm', /pacing|static|density|reading|cut/, 'pause structure, duration and reading time; musical/emotional rhythm needs review'],
  ['transition suitability', /transition|abrupt|cut/, 'boundary motion, brightness and repetition'],
  ['audio treatment', /audio|loud|music|speech|cue|silence/, 'decoded levels, masking and synchronization; listening review remains open'],
  ['colour consistency', /colour|color|exposure|abrupt/, 'luma discontinuity and clipping; perceptual shot matching remains open'],
  ['subject visibility', /subject|presenter|speaker|crop/, 'sampled face/subject geometry; unavailable detectors limit coverage'],
  ['image quality', /freeze|black|colour|sharp|resolution/, 'decoded freezes, black frames and clipping; restoration is not automatic'],
  ['instruction compliance', /unfulfilled|unauthorized|requirement/, 'explicit structured constraints; free-form intent needs review'],
  ['missed creative opportunities', /missing|opportunity/, 'supported figure/interface opportunities; subtle opportunities need review'],
];

export function creativeOpportunities(tl: Timeline, words: TlWord[], opts: EditorialOptions): EditorialFinding[] {
  const placed = layout(tl), findings: EditorialFinding[] = [];
  const scenes = (tl.scenes ?? []).flatMap((e) => { try { return [{ id: e.id, at: sceneRange(tl, words, e.spec) }]; } catch { return []; } });
  const graphics = [...tl.gfx.flatMap((g) => { const t = resolveRef(placed, g.ref); return t === undefined ? [] : [{ id: g.id, at: [t, t + g.d] as [number, number] }]; }), ...scenes];
  for (const o of opts.opportunities ?? []) {
    const windows = placed.filter((p) => !o.source || p.clip.src === o.source).flatMap((p) => {
      const a = Math.max(o.at[0], p.clip.in), b = Math.min(o.at[1], p.clip.out);
      return b > a ? [[p.start + (a - p.clip.in) / p.clip.speed, p.start + (b - p.clip.in) / p.clip.speed] as [number, number]] : [];
    });
    for (const at of windows.filter(([a, b]) => b - a >= 1)) {
      const over = graphics.filter((g) => g.at[0] < at[1] && g.at[1] > at[0]);
      if (o.kind === 'motion-graphic' && !over.length) findings.push({ code: 'missing-graphic-opportunity', class: opts.constraints?.graphics === false ? 'preference' : 'advisory', severity: 'advisory', msg: `${o.purpose}; compare a readable graphic against the current restrained edit`, evidence: [`opportunity ${o.id}`, 'no graphic intersects this retained source span', 'adding a graphic is a subjective alternative, not mandatory'], at, detail: { source: o.source, opportunity: o.id } });
      if (o.kind === 'preserve') for (const g of over) findings.push({ code: 'unnecessary-intervention', class: 'advisory', severity: 'advisory', msg: `${g.id} covers a region intended to preserve the source: ${o.purpose}`, evidence: [`opportunity ${o.id}`, `overlay ${g.at[0]}–${g.at[1]} s`], at, fixOps: [{ op: 'remove', id: g.id }], detail: { scene: g.id, opportunity: o.id } });
    }
  }
  return findings;
}

export function creativeCritique(findings: { code: string; msg: string; evidence?: string[]; at?: [number, number]; detail?: Record<string, unknown> }[], opts: { rendered: boolean; range?: [number, number]; sources: number; analysed: number; genre?: string; hasPresenter?: boolean }) {
  return { schema: 'frame.critique/1', method: 'deterministic evidence-backed checks + optional multimodal review; no universal aesthetic scoring',
    scope: { encodedOutput: opts.rendered, range: opts.range ?? 'whole production', sources: opts.sources, analysed: opts.analysed, ...(opts.genre && { genre: opts.genre }) },
    criteria: CRITERIA.map(([name, codes, limitation]) => {
      const matched = findings.filter((f) => codes.test(f.code));
      const notMeasured = (!opts.rendered && /audio|colour|image quality|contrast|repetitive-framing/.test(name)) || (opts.hasPresenter === false && /subject visibility/.test(name));
      const status = matched.length ? 'findings' : notMeasured ? 'not-measured' : 'measured';
      return { name, status, findings: matched.map((f) => ({ code: f.code, purpose: f.msg, ...(f.at && { affected: f.at }), evidence: f.evidence ?? f.detail ?? ['existing Inspector measurement'] })), limitation };
    }),
    reviewRequired: ['complete video and audio playback', 'narrative meaning and factual context', 'audience comprehension', 'subjective alternatives and approved choices'],
    note: 'measured means no defect found by current checks (not aesthetic proof); not-measured means required input/preview was absent.' };
}

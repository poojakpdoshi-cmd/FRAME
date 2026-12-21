/** Shared single/multi-source creative planning. Source seconds never become anonymous timeline seconds. */
import { hashOf, layout, type Timeline } from '../../core/src/index.ts';
import type { FootageAnalysis } from '../../media/src/footage.ts';
import type { LibraryEntry } from '../../media/src/library.ts';
import { understand, deriveProductionContext, type Understanding } from '../../story/src/understanding.ts';
import { buildPlan, type EditPlan } from '../../story/src/plan.ts';
import type { Strategy } from '../../story/src/director.ts';

import { storyDecision } from '../../story/src/creative.ts';
import { presenterBox, shotFraming } from '../../story/src/treatments.ts';

export function understandSources(analyses: Map<string, FootageAnalysis>, words: Record<string, { w: string; s: number; e: number }[]>, lib: LibraryEntry[], opts: { product?: string; captions?: boolean; genre?: string; glossary?: string[]; goal?: Understanding['goal'] }): Record<string, Understanding> {
  return Object.fromEntries([...analyses].map(([id, a]) => {
    const u = understand(words[id] ?? [], a, lib, opts);
    return [id, { ...u, segments: u.segments.map((s) => ({ ...s, id: `${id}:${s.id}`, source: id })), opportunities: u.opportunities.map((o) => ({ ...o, id: `${id}:${o.id}`, segment: `${id}:${o.segment}`, source: id })) }];
  }));
}

export function combinedUnderstanding(us: Record<string, Understanding>): Understanding {
  const values = Object.values(us), segments = values.flatMap((u) => u.segments), opportunities = values.flatMap((u) => u.opportunities);
  const purposes: Understanding['summary']['purposes'] = {};
  for (const s of segments) purposes[s.purpose.label] = (purposes[s.purpose.label] ?? 0) + 1;
  const firstWithGoal = values.find((u) => u.goal)?.goal;
  const evidence = Object.assign({}, ...values.map((u) => u.evidence ?? {}));
  const production = deriveProductionContext(segments, opportunities, [], undefined, firstWithGoal);
  return {
    segments,
    opportunities,
    evidence,
    production,
    ...(firstWithGoal && { goal: firstWithGoal }),
    captions: { needed: values.some((u) => u.captions.needed), reason: 'caption needs evaluated across every source' },
    products: [...new Set(values.flatMap((u) => u.products))],
    summary: { segments: segments.length, purposes, essential: opportunities.filter((o) => o.priority === 'essential').length, unresolvedAssets: opportunities.filter((o) => o.need && !o.need.found).length },
  };
}

export function creativeSourcePlan(tl: Timeline, analyses: Map<string, FootageAnalysis>, words: Record<string, { w: string; s: number; e: number }[]>, understanding: Record<string, Understanding>, s: Strategy, lib: LibraryEntry[], baseRev: number, task: string): EditPlan {
  const placed = layout(tl), total = placed.reduce((m, p) => Math.max(m, p.start + p.dur), 0);
  const ids = [...new Set(tl.clips.map((c) => c.src))];
  const plans = ids.flatMap((id) => {
    const a = analyses.get(id);
    if (!a) return [];
    return [buildPlan({
      asset: id, analysis: a, dur: a.asset.dur, words: words[id] ?? [], library: lib, ratio: s.ratio, task, baseRev,
      retained: placed.filter((p) => p.clip.src === id).map((p) => [p.clip.in, p.clip.out]),
      pause: s.pacing.removePausesOver, pad: s.pacing.padding,
      opportunities: understanding[id]?.opportunities,
      ...(understanding[id]?.segments && { segments: understanding[id].segments }),
      framing: s.framing,
      zooms: s.zooms.allowed,
      design: s.design, ...(s.graphics.perMinute !== undefined && { graphicsPerMinute: s.graphics.perMinute }),
    })];
  });
  // Virtual second-camera shot-ladder alternation across consecutive same-scale clips so joined clips never repeat one medium shot.
  const shotLadderItems: EditPlan['items'] = [];
  if (s.zooms.allowed && placed.length >= 2) {
    let lastScale = 1;
    let lastCentre = '';
    for (const q of placed) {
      const a = analyses.get(q.clip.src);
      const p = a ? presenterBox(a, s.ratio) : undefined;
      const sig = p ? `${Math.round(p.w * 5)}:${Math.round(p.x * 5)}` : 'unknown';
      const wantStep = sig === lastCentre && lastScale === 1;
      const sf = wantStep && p ? shotFraming(p, 'medium', a?.asset.w, s.framing.eyeline) : undefined;
      const targetScale = sf ? sf.base : 1;
      lastScale = targetScale;
      lastCentre = sig;
      if (targetScale > 1 && p && sf) {
        shotLadderItems.push({
          id: `shot-ladder:${q.clip.id}`,
          kind: 'reframe',
          source: q.clip.src,
          at: [Math.round(q.start * 100) / 100, Math.round((q.start + q.dur) * 100) / 100],
          status: 'accepted',
          ops: [{ op: 'frame', clip: q.clip.id, base: targetScale, focus: sf.focus }],
          reason: `virtual second camera (${targetScale}×${sf.clamped ? ', resolution-capped' : ''}) avoids repetitive framing across adjacent clips`,
          evidence: [`adjacent clip framing signature ${sig}`],
          confidence: 0.72,
          deps: ['footage'],
        });
      }
    }
  }
  const tlWords = placed.flatMap((q) => (words[q.clip.src] ?? []).filter((w) => w.e > q.clip.in && w.s < q.clip.out).map((w) => ({ w: w.w, s: q.start + Math.max(0, w.s - q.clip.in) / q.clip.speed, e: q.start + Math.min(q.clip.out - q.clip.in, w.e - q.clip.in) / q.clip.speed })));
  const combinedStory = tlWords.length ? storyDecision({ words: tlWords, dur: total, genre: task }) : undefined;
  return {
    schema: 'frame.plan/1', asset: ids[0]!, task, ratio: s.ratio, baseRev,
    inputs: Object.fromEntries(['footage', 'transcript', 'library', 'format'].map((k) => [k, hashOf(plans.map((p) => p.inputs[k as keyof typeof p.inputs]))])) as EditPlan['inputs'],
    items: [
      { id: 'retain', kind: 'retain', status: 'accepted', ops: [{ op: 'keep', ranges: [[0, total]] }], reason: 'selected long-form chapters and takes already applied', evidence: ids, confidence: 0.8, deps: ['footage', 'transcript'] },
      ...plans.flatMap((p) => p.items.filter((i) => i.kind !== 'retain' && i.kind !== 'captions').map((i) => ({ ...i, id: `${p.asset}:${i.id}`, source: p.asset }))),
      ...shotLadderItems,
    ],
    requests: plans.flatMap((p) => p.requests),
    notes: [
      'shared creative planner for each retained source; source-scoped placement, audio, colour and framing; one production design system',
      ...(combinedStory ? [`concatenated multi-source story structure: ${combinedStory.chosen.id} (${combinedStory.chosen.seconds} s)`] : []),
    ],
  };
}

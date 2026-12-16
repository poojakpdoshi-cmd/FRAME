import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDirection, type EffectGrammar, type DirectClip } from '../src/direct.ts';
import type { Moment } from '../src/moments.ts';

const mo = (kind: Moment['kind'], t: number, word: string, strength = 0.8, end = t + 0.3): Moment => ({ kind, t, end, word, strength, why: `${kind} "${word}"` });
// Four shots: 0-4, 4-8.5, 8.5-9 (a flick), 9-14. A 0.1 s gap between words at the 4 s cut, 0.8 s at the 9 s cut.
const clips: DirectClip[] = [{ id: 'c1', start: 0, dur: 4, src: 'a' }, { id: 'c2', start: 4, dur: 4.5, src: 'a' }, { id: 'c3', start: 8.5, dur: 0.5, src: 'a' }, { id: 'c4', start: 9, dur: 5, src: 'b' }];
const words = [
  { w: 'People', s: 0.05, e: 0.5 }, { w: 'edit', s: 0.6, e: 3.95 },
  { w: 'The', s: 4.05, e: 4.3 }, { w: 'second', s: 4.35, e: 8.3 },
  { w: 'It', s: 9.1, e: 9.3 }, { w: 'saves', s: 9.4, e: 13.9 },
];
const grammar: EffectGrammar = {
  perMin: 30, minGap: 1.5, jumpCuts: 'leave',
  rules: [
    { on: 'hook', do: ['pull'] },
    { on: 'topic', do: ['whip', 'transition:flash-cut'], sfx: 'whoosh' },
    { on: 'number', do: ['punch', 'shake'], sfx: 'pop' },
    { on: 'claim', do: ['punch-hard'] },
  ],
};
const kf = (d: { ops: Record<string, unknown>[] }, clip: string) => d.ops.filter((o) => o.clip === clip && o.kind === 'kf').map((o) => o.keys);

test('each moment gets an effect from its rule, tagged so a re-run replaces it, with the reason', () => {
  const d = planDirection({ clips, words, grammar, moments: [mo('hook', 0.05, 'People', 1), mo('topic', 4.05, 'The', 0.9), mo('number', 10, '36%')] });
  assert.deepEqual(d.placements.map((p) => [p.moment, p.effect]), [['hook', 'pull'], ['topic', 'whip+whoosh'], ['number', 'punch+pop']]);
  assert.match(d.placements[1]!.why, /^topic "The" -> whip-in on the cut at 4s/);
  // The previous direction goes first; everything after it carries the tag.
  assert.deepEqual(d.ops[0], { op: 'strip', tag: 'direct' });
  assert.ok(d.ops.slice(1).every((o) => o.tag === 'direct'));
  // The hook opens close and pulls back; the whip lands on the incoming shot at its start; both motion-blurred.
  assert.deepEqual(kf(d, 'c1'), ['0.05:s=1.18;0.6:s=1,e=out']);
  assert.deepEqual(kf(d, 'c2'), ['0:s=1.2,x=0.09;0.18:s=1,x=0,e=out'], 'x returns to the centre with the scale');
  assert.deepEqual(d.ops.filter((o) => o.kind === 'mblur').map((o) => [o.clip, o.frames]), [['c1', 3], ['c2', 4]]);
  // The punch snaps in, holds and eases back, in clip time.
  assert.deepEqual(kf(d, 'c4'), ['1:s=1;1.12:s=1.1,e=out;1.45:s=1.1,e=linear;1.6:s=1,e=io']);
  assert.deepEqual(d.ops.filter((o) => o.op === 'sfx').map((o) => [o.kind, o.at]), [['whoosh', 4], ['pop', 9.95]]);
});

test('a transition goes only where silent footage covers it, and is applied last', () => {
  const only = (r: EffectGrammar['rules']): EffectGrammar => ({ ...grammar, rules: r });
  // 0.1 s of silence at the 4 s cut: too little.
  const tight = planDirection({ clips, words, grammar: only([{ on: 'topic', do: ['transition:flash-cut'] }]), moments: [mo('topic', 4.05, 'The')] });
  assert.equal(tight.placements.length, 0);
  assert.match(tight.notes.join(' '), /only 0\.08s of silent footage at the cut: a transition would blur words/);
  // The engine knows the source handles: it may allow more than the timeline words show.
  const fits = planDirection({ clips, words, grammar: only([{ on: 'topic', do: ['transition:flash-cut'] }]), moments: [mo('topic', 4.05, 'The')], transitionFits: (id, type, d) => (id === 'c2' && type === 'flash-cut' ? Math.min(d, 0.2) : 0) });
  assert.deepEqual(fits.ops.at(-1), { op: 'transition', clip: 'c2', type: 'flash-cut', d: 0.2, tag: 'direct' });
  // 0.8 s at the 9 s cut: fits, and comes after every other op.
  const ok = planDirection({ clips, words, grammar: only([{ on: 'topic', do: ['transition:flash-cut'] }, { on: 'number', do: ['punch'] }]), moments: [mo('topic', 9.1, 'It'), mo('number', 11.5, 'two')] });
  assert.deepEqual(ok.ops.at(-1), { op: 'transition', clip: 'c4', type: 'flash-cut', d: 0.3, tag: 'direct' });
  assert.equal(ok.ops[1]!.kind, 'kf');
});

test('spacing, budget and variety: the stronger rule wins, nothing repeats back to back', () => {
  const ms = [mo('number', 1, 'two'), mo('claim', 1.5, 'only'), mo('number', 5, 'three'), mo('number', 7, 'four'), mo('number', 11, 'five')];
  const d = planDirection({ clips, words, grammar, moments: ms });
  // The claim is 0.5 s from "two": the number rule is listed first and wins.
  assert.deepEqual(d.placements.map((p) => p.word), ['two', 'three', 'four', 'five']);
  assert.deepEqual(d.placements.map((p) => p.effect.split('+')[0]), ['punch', 'shake', 'punch', 'shake']);
  assert.match(d.notes.join(' '), /claim "only"@1\.5 \(0\.5s from number "two"\)/);
  // 2 per minute over 14 s: one effect, the strongest.
  const few = planDirection({ clips, words, grammar: { ...grammar, perMin: 2 }, moments: [mo('number', 1, 'two', 0.5), mo('number', 11, 'five', 0.9)] });
  assert.deepEqual(few.placements.map((p) => p.word), ['five']);
});

test('jump cuts alternate the framing about the subject, skip a flick too short to read, and effects respect the scale left', () => {
  const d = planDirection({ clips, words, grammar: { ...grammar, jumpCuts: 'alternate', tight: 1.08 }, maxScale: 1.15, focus: { x: 0.5, y: 0.4 }, moments: [mo('number', 5, 'two')] });
  // c2 goes tight (held on the eyeline); c3 (0.5 s) keeps c2's framing; c4 goes back to wide.
  assert.deepEqual(d.ops.filter((o) => o.kind === 'kf' && !String(o.keys).includes(';')).map((o) => [o.clip, o.keys]), [['c2', '0:s=1.08,y=0.008'], ['c3', '0:s=1.08,y=0.008']]);
  assert.match(d.notes[0]!, /alternated wide\/1\.08 framing on 2 of 3 cuts/);
  // A punch on the tight shot only goes to 1.15 / 1.08.
  assert.match(String(kf(d, 'c2').at(-1)), /s=1\.065/);
});

test('no clips: nothing; no moments: only the previous direction is removed', () => {
  assert.deepEqual(planDirection({ clips: [], words: [], grammar, moments: [] }), { ops: [], placements: [], notes: [] });
  assert.deepEqual(planDirection({ clips, words, grammar, moments: [] }).ops, [{ op: 'strip', tag: 'direct' }]);
});

test('a moment no effect fits does not block its neighbours, and a rule falls back to the next effect that fits', () => {
  const g: EffectGrammar = { ...grammar, rules: [{ on: 'topic', do: ['whip', 'push'] }, { on: 'number', do: ['punch'] }] };
  // A topic at 6 s has no cut near it: whip cannot go there, so the push carries it.
  const d = planDirection({ clips, words, grammar: g, moments: [mo('topic', 4.05, 'The'), mo('topic', 6, 'Next', 0.9, 8)] });
  assert.deepEqual(d.placements.map((p) => [p.word, p.effect]), [['The', 'whip'], ['Next', 'push']]);
  // A topic only a whip suits, with no cut near it, leaves the number 1.5 s away free.
  const e = planDirection({ clips, words, grammar: { ...g, rules: [{ on: 'topic', do: ['whip'] }, { on: 'number', do: ['punch'] }] }, moments: [mo('topic', 6, 'Next'), mo('number', 7.5, 'two')] });
  assert.deepEqual(e.placements.map((p) => p.word), ['two']);
  assert.match(e.notes.join(' '), /topic "Next"@6 \(whip: no cut within 0\.35s to whip into\)/);
});

test('accents: RGB split and glitch on the word, flash and focus pull into the cut, stacked entries fit only whole', () => {
  const g: EffectGrammar = { ...grammar, rules: [{ on: 'topic', do: ['flash'] }, { on: 'claim', do: ['punch-hard+rgb'] }, { on: 'number', do: ['focus'] }, { on: 'cta', do: ['glitch'] }] };
  const d = planDirection({ clips, words, grammar: g, moments: [mo('topic', 4.05, 'The'), mo('claim', 6, 'only'), mo('number', 10, 'two'), mo('cta', 12, 'follow')] });
  const fx = d.ops.filter((o) => o.op === 'fx' && o.kind !== 'kf').map((o) => [o.kind, o.clip, o.at, o.d]);
  assert.deepEqual(fx, [['flash', 'c2', 0, 0.2], ['rgb', 'c2', 2, 0.3], ['focus', 'c4', 1, 0.45], ['glitch', 'c4', 3, 0.2]]);
  assert.match(d.placements[0]!.why, /white flash into the cut at 4s \(0\.2s\)/);
  assert.match(d.placements[1]!.why, /hard punch-in 1\.15x for 0\.45s \+ RGB split 0\.3s/);
  assert.match(d.placements[2]!.why, /focus pull on the word/);
  // A stack fits only if every part does: an RGB split cannot start 0.1 s before the shot ends.
  const end = planDirection({ clips, words, grammar: g, moments: [mo('claim', 3.9, 'only')] });
  assert.match(end.notes.join(' '), /claim "only"@3\.9 \(punch-hard\+rgb: rgb: shot ends too soon\)/);
});

test('a stretch with no cut and no effect longer than the style allows gets a slow push across its middle', () => {
  // c4 runs 9-14 with nothing on it: 5 s against a 4 s limit.
  const d = planDirection({ clips, words, grammar, maxStatic: 4, moments: [mo('number', 1, 'two'), mo('number', 5, 'three')] });
  const p = d.placements.find((x) => x.moment === 'static')!;
  assert.equal(p.t, 11.3);
  assert.match(p.why, /^5s with no visual change \(the style wants one every 4s\) -> slow push to 1\.06x over 2\.5s$/);
  assert.deepEqual(kf(d, 'c4'), ['2.3:s=1;4.8:s=1.06,e=smooth']);
  // Within the limit: nothing added.
  assert.equal(planDirection({ clips, words, grammar, maxStatic: 6, moments: [] }).placements.length, 0);
});

test('an effect longer than its shot carries on into the next shots instead of snapping back at the cut', async () => {
  const { parseKeys, sampleKeys } = await import('../../core/src/index.ts');
  // A 0.24 s opening shot, a 0.15 s held shot, then the take moving on: the hook's pull (0.55 s) spans all three.
  const clips = [{ id: 'c1', start: 0, dur: 0.24, src: 'v1' }, { id: 'c2', start: 0.24, dur: 0.15, src: 'v1' }, { id: 'c3', start: 0.39, dur: 3, src: 'v1' }];
  const d = planDirection({ clips, words: [{ w: 'People', s: 0.05, e: 0.2 }, { w: 'are', s: 0.3, e: 0.5 }], moments: [mo('hook', 0.05, 'People', 1)], grammar: { perMin: 30, minGap: 1, rules: [{ on: 'hook', do: ['pull'] }] } });
  const kfs = d.ops.filter((o) => o.kind === 'kf') as { clip: string; keys: string }[];
  assert.deepEqual(kfs.map((o) => o.clip), ['c1', 'c2', 'c3']);
  const val = (clip: string, t: number) => sampleKeys(parseKeys(kfs.find((o) => o.clip === clip)!.keys), 's', t);
  // Continuous across both cuts (timeline 0.24 and 0.39), and back to 1 when the pull ends (0.6).
  assert.ok(Math.abs(val('c1', 0.24) - val('c2', 0)) < 0.002, `${val('c1', 0.24)} vs ${val('c2', 0)}`);
  assert.ok(Math.abs(val('c2', 0.15) - val('c3', 0)) < 0.002, `${val('c2', 0.15)} vs ${val('c3', 0)}`);
  assert.ok(val('c1', 0.24) > 1.03, 'still pulling at the first cut');
  assert.equal(val('c3', 0.21), 1);
  assert.equal(val('c3', 2), 1);
  // The motion blur goes with the move.
  assert.deepEqual(d.ops.filter((o) => o.kind === 'mblur').map((o) => o.clip).sort(), ['c1', 'c2', 'c3']);
});

test('a measured movement is a moment: a punch-in lands on it even when the style has no rule for movements', () => {
  const d = planDirection({ clips, words, grammar, moments: [mo('action', 10.5, 'impact ball', 0.9)] });
  assert.deepEqual(d.placements.map((p) => [p.moment, p.effect]), [['action', 'punch']]);
  assert.equal(d.placements[0]!.t, 10.5);
  // A style's own rule for movements wins.
  const own = planDirection({ clips, words, grammar: { ...grammar, rules: [{ on: 'action', do: ['shake'] }, ...grammar.rules] }, moments: [mo('action', 10.5, 'impact ball', 0.9)] });
  assert.deepEqual(own.placements.map((p) => p.effect), ['shake']);
});

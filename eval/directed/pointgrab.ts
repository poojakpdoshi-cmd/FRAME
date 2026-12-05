/**
 * Agent-directed edit through FRAME's public API: a creator's phone-shot promo for "PointGrab" (a tool that turns a click
 * on a broken page element into context for a coding agent). Usage: node eval/directed/pointgrab.ts <project> edit|preview|final|review
 *
 * This edit tests expressive motion graphics, not restraint: the speaker is plain, so the picture's story is told in the
 * empty wall above the head by an animated diagram (broken page -> click -> context -> agent) timed to the spoken words.
 *
 *  - Concept: problem (red, cracks) -> solution (blue, flows). One ink, two story colours: red means "broken", blue means
 *    "PointGrab". The colour change is the narrative device.
 *  - The diagram is an explanation, not a product demo: it never pretends to be the app's UI.
 *  - Every motion lands on a spoken word (see the W() table of word times in source seconds).
 *  - Captions sit low over the dark shirt (white with stroke): the wall above is the diagram's stage.
 *  - Accuracy: "point grab" -> PointGrab and "cloud code" -> Claude Code are recognition fixes (flagged in notes).
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import * as frame from '../../packages/engine/src/api.ts';

const project = path.resolve(process.argv[2] ?? '.');
const mode = process.argv[3] ?? 'edit';
const ctx: frame.Ctx = { project, actor: 'agent', detail: 'standard' };

// ---- cut: [asset, from, to] in source seconds, on word boundaries
const CUT: [string, number, number][] = [
  ['v3', 0.0, 7.1],    // "Are you still telling your AI agent just to fix your broken navigation or broken buttons in your website or in your app?"
  ['v4', 0.0, 2.79],   // "You can use these useful tools."
  ['v2', 0.0, 13.95],  // "Tool name is PointGrab and you just have to open your website and click on the button ..."
  ['v1', 0.1, 4.3],    // "Save this tool for the next project and follow for more such tools."
];
const FPS = 30, q = (t: number) => Math.round(t * FPS) / FPS;
for (const c of CUT) { c[1] = +q(c[1]).toFixed(4); c[2] = +q(c[2]).toFixed(4); }
const starts: number[] = [];
let acc = 0;
for (const [, a, b] of CUT) { starts.push(+acc.toFixed(4)); acc = q(acc + b - a); }
const T = (i: number, srcT: number) => +(starts[i]! + srcT - CUT[i]![1]).toFixed(3); // source time of clip i -> timeline
const total = +acc.toFixed(3);

// ---- design system
const INK = '#14161C', BLUE = '#2B59FF', RED = '#E5391F', PAPER = '#F4F6FA', GREY = '#D5DAE4';
const styles = [
  { id: 'label', font: 'semibold', size: 44, color: INK, tracking: 0.04 },
  { id: 'btn', font: 'semibold', size: 40, color: '#FFFFFF' },
  { id: 'mark', font: 'news-condensed', size: 150, color: BLUE },
  { id: 'cta', font: 'semibold', size: 54, color: '#FFFFFF', tracking: 0.06, upper: true },
];

// timeline moments, from the transcript (source seconds -> timeline)
const hook = { broken: T(0, 3.07), nav: T(0, 3.47), buttons: T(0, 4.69), app: T(0, 6.71) };
const markAt = T(2, 0.94);                 // "point"
const openAt = T(2, 3.27), clickAt = T(2, 4.87), btnAt = T(2, 5.81);
const fixAt = T(2, 7.08), pgAt = T(2, 7.78), ctxAt = T(2, 9.37), sendAt = T(2, 10.58), ccAt = T(2, 11.08), doneAt = T(2, 12.73);
const saveAt = T(3, 0.68), followAt = T(3, 2.75);
const sceneEnd = (i: number) => (i + 1 < starts.length ? starts[i + 1]! : total);

const out3 = (n: number) => +n.toFixed(3);
const pop = (at: number, d = 0.35) => [{ t: out3(at), o: 0, s: 0.88 }, { t: out3(at + d), o: 1, s: 1, e: 'out' }];
const fadeIn = (at: number, d = 0.25) => [{ t: out3(at), o: 0 }, { t: out3(at + d), o: 1, e: 'out' }];
const fadeOut = (at: number, d = 0.25) => [{ t: out3(at), o: 1 }, { t: out3(at + d), o: 0, e: 'in' }];
const shake = (at: number, amp = 0.012) => [1, 2, 3, 4, 5, 6].map((i) => ({ t: out3(at + i * 0.05), x: i % 2 ? amp : -amp, r: i % 2 ? 3 : -3 }));

const layers = (s: number, e: number, list: Record<string, unknown>[]) => list; // (documentation: times below are timeline seconds, converted per scene)

// A scene factory: every key time is given on the timeline and converted to scene-local time.
function scene(id: string, at: number, to: number, build: (L: (t: number) => number) => Record<string, unknown>[]) {
  const d = out3(to - at);
  const L = (t: number) => out3(Math.min(Math.max(t - at, 0), d - 0.034));
  return { op: 'scene', id, spec: { v: 1, at: out3(at), duration: d, ratio: '9:16', styles, layers: build(L).map((l) => ({ overlap: true, ...l })) } };
}
// keys carry absolute timeline times; convert them to local time
const local = (L: (t: number) => number, keys: Record<string, unknown>[]) => keys.map((k) => ({ ...k, t: L(k.t as number) }));

const CARD = { x: 0.5, y: 0.155, w: 0.88, h: 0.235 };

const hookScene = scene('hook', 0, starts[1]!, (L) => {
  const K = (keys: Record<string, unknown>[]) => local(L, keys);
  const end = starts[1]!;
  const gone = K([...pop(0.1), ...fadeOut(end - 0.45, 0.4).slice(0)]);
  return [
    { id: 'card', kind: 'rrect', ...CARD, radius: 30, fill: PAPER, strokeColor: INK, strokeWidth: 4, keys: gone },
    ...[0.1, 0.135, 0.17].map((x, i) => ({ id: `dot${i}`, kind: 'ellipse', x, y: 0.062, w: 0.022, h: 0.0125, fill: INK, keys: K([...fadeIn(0.3 + i * 0.05, 0.2), ...fadeOut(end - 0.45, 0.4)]) })),
    ...[0.42, 0.56, 0.7].map((x, i) => ({ id: `nav${i}`, kind: 'rrect', x, y: 0.062, w: 0.11, h: 0.02, radius: 18, fill: GREY, keys: K([...fadeIn(0.4 + i * 0.08, 0.25), ...fadeOut(end - 0.45, 0.4)]) })),
    { id: 'bar1', kind: 'rrect', x: 0.3, y: 0.115, w: 0.4, h: 0.016, radius: 10, fill: INK, keys: K([...fadeIn(0.6, 0.3), ...fadeOut(end - 0.45, 0.4)]) },
    { id: 'bar2', kind: 'rrect', x: 0.245, y: 0.145, w: 0.29, h: 0.012, radius: 8, fill: GREY, keys: K([...fadeIn(0.7, 0.3), ...fadeOut(end - 0.45, 0.4)]) },
    { id: 'btn', kind: 'rrect', x: 0.5, y: 0.208, w: 0.3, h: 0.05, radius: 46, fill: INK, keys: K([...fadeIn(0.85, 0.3), ...fadeOut(end - 0.45, 0.4)]) },
    { id: 'btnT', kind: 'text', render: 'canvas', style: 'btn', text: 'Sign up', x: 0.5, y: 0.208, w: 0.28, h: 0.04, keys: K([...fadeIn(0.95, 0.3), ...fadeOut(end - 0.45, 0.4)]) },
    // "broken navigation": the middle nav pill jolts and turns red
    { id: 'navRed', kind: 'rrect', x: 0.56, y: 0.062, w: 0.11, h: 0.02, radius: 18, fill: RED, keys: K([{ t: hook.broken - 0.01, o: 0 }, { t: hook.nav, o: 1 }, ...shake(hook.nav, 0.006), ...fadeOut(end - 0.45, 0.4)]) },
    // "broken buttons": the button jolts red, then a crack runs across the whole page
    { id: 'btnRed', kind: 'rrect', x: 0.5, y: 0.208, w: 0.3, h: 0.05, radius: 46, fill: RED, keys: K([{ t: hook.buttons - 0.01, o: 0 }, { t: hook.buttons + 0.05, o: 1 }, ...shake(hook.buttons + 0.05), ...fadeOut(end - 0.45, 0.4)]) },
    { id: 'btnRedT', kind: 'text', render: 'canvas', style: 'btn', text: 'Sign up', x: 0.5, y: 0.208, w: 0.28, h: 0.04, keys: K([{ t: hook.buttons - 0.01, o: 0 }, { t: hook.buttons + 0.05, o: 1 }, ...fadeOut(end - 0.45, 0.4)]) },
    { id: 'crack', kind: 'path', d: 'M 78 4 L 60 22 L 70 36 L 44 58 L 54 74 L 30 100', view: { w: 100, h: 104 }, x: 0.72, y: 0.155, w: 0.14, h: 0.2, stroke: 9, cap: 'round', color: RED,
      keys: K([{ t: hook.buttons + 0.2, o: 1 }, ...fadeOut(end - 0.45, 0.4)]),
      draw: K([{ t: hook.buttons + 0.2, from: 0, to: 0 }, { t: hook.buttons + 0.6, from: 0, to: 1, e: 'out' }]) },
  ];
});

// the wordmark lands as "PointGrab" is spoken
const markScene = scene('mark', starts[1]!, openAt - 0.2, (L) => {
  const K = (keys: Record<string, unknown>[]) => local(L, keys);
  const end = openAt - 0.2;
  return [
    { id: 'tgt', kind: 'icon', name: 'target', x: 0.23, y: 0.15, w: 0.16, h: 0.09, stroke: 10, color: BLUE, keys: K([...pop(markAt, 0.4), ...fadeOut(end - 0.3, 0.28)]),
      draw: K([{ t: markAt, from: 0, to: 0 }, { t: markAt + 0.5, from: 0, to: 1, e: 'out' }]) },
    { id: 'wm', kind: 'text', render: 'canvas', style: 'mark', text: 'PointGrab', x: 0.6, y: 0.15, w: 0.62, h: 0.1,
      anim: { by: 'char', at: L(markAt + 0.1), stagger: 0.035, d: 0.35, from: { o: 0, y: 0.5 } }, keys: K([{ t: markAt, o: 1 }, ...fadeOut(end - 0.3, 0.28)]) },
  ];
});

// click -> context -> agent, timed to the words
const flowScene = scene('flow', openAt - 0.2, starts[3]!, (L) => {
  const K = (keys: Record<string, unknown>[]) => local(L, keys);
  const end = starts[3]!;
  const out = fadeOut(end - 0.3, 0.28);
  const X = [0.18, 0.5, 0.82], Y = 0.15;
  return [
    // node 1: a page with a button
    { id: 'n1', kind: 'rrect', x: X[0], y: Y, w: 0.28, h: 0.17, radius: 24, fill: PAPER, strokeColor: INK, strokeWidth: 4, keys: K([...pop(openAt), ...out]) },
    { id: 'n1b', kind: 'rrect', x: X[0], y: 0.178, w: 0.17, h: 0.036, radius: 30, fill: INK, keys: K([...fadeIn(openAt + 0.2), ...out]) },
    { id: 'n1l1', kind: 'rrect', x: 0.145, y: 0.118, w: 0.17, h: 0.012, radius: 8, fill: GREY, keys: K([...fadeIn(openAt + 0.15), ...out]) },
    { id: 'n1l2', kind: 'rrect', x: 0.125, y: 0.143, w: 0.12, h: 0.012, radius: 8, fill: GREY, keys: K([...fadeIn(openAt + 0.25), ...out]) },
    { id: 'n1sel', kind: 'rrect', x: X[0], y: 0.178, w: 0.19, h: 0.046, radius: 34, strokeColor: BLUE, strokeWidth: 6, keys: K([{ t: clickAt + 0.45, o: 0 }, { t: clickAt + 0.65, o: 1 }, ...out]) },
    { id: 'ring', kind: 'ellipse', x: X[0], y: 0.178, w: 0.09, h: 0.05, strokeColor: BLUE, strokeWidth: 5,
      keys: K([{ t: openAt, o: 0 }, { t: clickAt + 0.45, o: 0.9, s: 0.4 }, { t: clickAt + 0.95, o: 0, s: 1.9, e: 'out' }]) },
    // the pointer travels to the button on "click on the button"
    { id: 'ptr', kind: 'polygon', points: [{ x: 0, y: 0 }, { x: 0, y: 0.85 }, { x: 0.22, y: 0.65 }, { x: 0.38, y: 1 }, { x: 0.52, y: 0.93 }, { x: 0.36, y: 0.58 }, { x: 0.65, y: 0.58 }],
      x: 0.2, y: 0.2, w: 0.045, h: 0.04, fill: BLUE, strokeColor: '#FFFFFF', strokeWidth: 3,
      motionPath: { d: 'M 0.36 0.1 C 0.30 0.14 0.24 0.18 0.2 0.19', keys: [{ t: L(clickAt), p: 0 }, { t: L(clickAt + 0.45), p: 1, e: 'io' }] },
      keys: K([{ t: clickAt, o: 0 }, { t: clickAt + 0.15, o: 1 }, ...out]) },
    { id: 'l1', kind: 'text', render: 'canvas', style: 'label', text: 'Click', x: X[0], y: 0.258, w: 0.26, h: 0.04, keys: K([...fadeIn(clickAt + 0.5), ...out]) },
    // arrow 1 and node 2: PointGrab
    { id: 'a1', kind: 'path', d: 'M 4 20 L 86 20 M 66 4 L 88 20 L 66 36', view: { w: 100, h: 40 }, x: 0.34, y: Y, w: 0.1, h: 0.03, stroke: 7, color: INK, keys: K([{ t: pgAt - 0.2, o: 1 }, ...out]),
      draw: K([{ t: pgAt - 0.2, from: 0, to: 0 }, { t: pgAt + 0.25, from: 0, to: 1, e: 'out' }]) },
    { id: 'n2', kind: 'rrect', x: X[1], y: Y, w: 0.28, h: 0.17, radius: 24, fill: BLUE, keys: K([...pop(pgAt), ...out]) },
    { id: 'n2i', kind: 'icon', name: 'target', x: X[1], y: 0.15, w: 0.12, h: 0.067, stroke: 8, color: '#FFFFFF', keys: K([...fadeIn(pgAt + 0.15), ...out]),
      draw: K([{ t: pgAt + 0.15, from: 0, to: 0 }, { t: pgAt + 0.65, from: 0, to: 1, e: 'out' }]) },
    { id: 'l2', kind: 'text', render: 'canvas', style: 'label', text: 'Context', x: X[1], y: 0.258, w: 0.26, h: 0.04, keys: K([...fadeIn(ctxAt), ...out]) },
    // the context packet flies to the agent on "send to your Claude Code"
    { id: 'pkt', kind: 'rrect', x: 0.5, y: Y, w: 0.1, h: 0.05, radius: 14, fill: '#FFFFFF', strokeColor: INK, strokeWidth: 4,
      motionPath: { d: 'M 0.5 0.15 L 0.82 0.15', keys: [{ t: L(sendAt), p: 0 }, { t: L(sendAt + 0.55), p: 1, e: 'io' }] },
      keys: K([{ t: sendAt - 0.01, o: 0 }, { t: sendAt + 0.05, o: 1 }, { t: sendAt + 0.6, o: 0 }]) },
    ...[0.135, 0.15, 0.165].map((dy, i) => ({ id: `pl${i}`, kind: 'rrect', x: 0.5, y: dy, w: 0.06 - i * 0.012, h: 0.006, radius: 4, fill: i === 0 ? BLUE : INK,
      motionPath: { d: `M 0.5 ${dy} L 0.82 ${dy}`, keys: [{ t: L(sendAt), p: 0 }, { t: L(sendAt + 0.55), p: 1, e: 'io' }] },
      keys: K([{ t: sendAt - 0.01, o: 0 }, { t: sendAt + 0.05, o: 1 }, { t: sendAt + 0.6, o: 0 }]) })),
    { id: 'a2', kind: 'path', d: 'M 4 20 L 86 20 M 66 4 L 88 20 L 66 36', view: { w: 100, h: 40 }, x: 0.66, y: Y, w: 0.1, h: 0.03, stroke: 7, color: INK, keys: K([{ t: sendAt - 0.2, o: 1 }, ...out]),
      draw: K([{ t: sendAt - 0.2, from: 0, to: 0 }, { t: sendAt + 0.25, from: 0, to: 1, e: 'out' }]) },
    // node 3: the coding agent
    { id: 'n3', kind: 'rrect', x: X[2], y: Y, w: 0.28, h: 0.17, radius: 24, fill: INK, keys: K([...pop(ccAt), ...out]) },
    { id: 'n3p', kind: 'path', d: 'M 6 6 L 34 30 L 6 54 M 44 56 L 86 56', view: { w: 100, h: 64 }, x: X[2], y: 0.145, w: 0.14, h: 0.06, stroke: 9, color: '#FFFFFF', keys: K([...fadeIn(ccAt + 0.1), ...out]),
      draw: K([{ t: ccAt + 0.1, from: 0, to: 0 }, { t: ccAt + 0.6, from: 0, to: 1, e: 'out' }]) },
    { id: 'l3', kind: 'text', render: 'canvas', style: 'label', text: 'Claude Code', x: X[2], y: 0.258, w: 0.3, h: 0.04, keys: K([...fadeIn(ccAt + 0.1), ...out]) },
    // "...and you can fix that": the agent's node gets a check
    { id: 'ok', kind: 'icon', name: 'check', x: 0.9, y: 0.07, w: 0.1, h: 0.056, color: BLUE, keys: K([...pop(doneAt, 0.4), ...out]) },
  ];
});

const ctaScene = scene('cta', starts[3]!, total, (L) => {
  const K = (keys: Record<string, unknown>[]) => local(L, keys);
  return [
    { id: 'save', kind: 'rrect', x: 0.27, y: 0.15, w: 0.4, h: 0.09, radius: 60, fill: BLUE, keys: K(pop(saveAt - 0.2)) },
    { id: 'saveI', kind: 'icon', name: 'star', x: 0.14, y: 0.15, w: 0.09, h: 0.05, color: '#FFFFFF', keys: K(fadeIn(saveAt - 0.1)) },
    { id: 'saveT', kind: 'text', render: 'canvas', style: 'cta', text: 'Save', x: 0.33, y: 0.15, w: 0.2, h: 0.05, keys: K(fadeIn(saveAt - 0.1)) },
    { id: 'fol', kind: 'rrect', x: 0.73, y: 0.15, w: 0.4, h: 0.09, radius: 60, fill: INK, keys: K(pop(followAt - 0.2)) },
    { id: 'folI', kind: 'icon', name: 'sparkle', x: 0.6, y: 0.15, w: 0.09, h: 0.05, color: '#FFFFFF', keys: K(fadeIn(followAt - 0.1)) },
    { id: 'folT', kind: 'text', render: 'canvas', style: 'cta', text: 'Follow', x: 0.79, y: 0.15, w: 0.22, h: 0.05, keys: K(fadeIn(followAt - 0.1)) },
  ];
});

// Depth: a pale disc BEHIND the speaker (person matte) for the call to action, so he sits in front of it. A word behind him was tried first
// ("TOOLS") and failed: his head hid the middle letters ("TO S"). Behind-the-subject graphics must be shapes, not words.
const behindScene = { op: 'scene', id: 'behind', spec: { v: 1, at: out3(saveAt - 0.2), duration: out3(total - saveAt + 0.2), ratio: '9:16', behind: true,
  layers: [{ id: 'halo', kind: 'ellipse', x: 0.5, y: 0.5, w: 1.0, h: 0.56, fill: '#DDE6FF', overlap: true, bleed: true, keys: [{ t: 0, o: 0, s: 0.6 }, { t: 0.5, o: 1, s: 1, e: 'out' }, { t: out3(total - saveAt + 0.1), o: 1 }] }] } };

const ops: Record<string, unknown>[] = [
  { op: 'format', ratio: '9:16', fps: 30 },
  ...CUT.map(([src, a, b], i) => ({ op: 'keep', src, ranges: [[a, b]], append: i > 0 })),
  { op: 'frame', fit: 'cover', base: 1 },
  { op: 'fix', find: 'point grab', replace: 'PointGrab' },
  { op: 'fix', find: 'cloud code', replace: 'Claude Code' },
  { op: 'captions', engine: 'canvas', style: 'clean', motion: 'phrase', highlight: 'none', font: 'grotesk', size: 0.8,
    color: '#FFFFFF', accent: '#FFFFFF', emphasis: true, emphasisWords: ['PointGrab', 'Claude Code'], stroke: 0.12, upper: false, maxWords: 6, y: 0.84 },
  hookScene, markScene, flowScene, ctaScene, behindScene,
  { op: 'audio', hp: 80, comp: 'light', fadeIn: 0.012, fadeOut: 0.04 },
  { op: 'loudness', lufs: -15 },
];

const out = (n: string) => path.join(project, 'renders', n);
if (mode === 'edit') {
  const r = await frame.edit(ctx, { ops });
  console.log(JSON.stringify({ rev: (r as { rev?: number }).rev, total, starts: starts.map((s) => +s.toFixed(2)) }, null, 1));
} else if (mode === 'preview' || mode === 'final') {
  const r = await frame.render(ctx, { preview: mode === 'preview', out: `renders/pointgrab-${mode}.mp4`, parallel: 1, wait: 1000 } as never);
  console.log(JSON.stringify(r).slice(0, 600));
} else if (mode === 'review') {
  const file = process.argv[4] ?? `renders/pointgrab-preview.mp4`;
  const at = process.argv[5] ? process.argv[5].split(',').map(Number) : undefined;
  const r = await frame.inspect(ctx, { what: 'review', file, maxFrames: 12, width: 540, ...(at && { at }) } as never);
  await fs.writeFile(out('pointgrab-review.json'), JSON.stringify(r, null, 1));
  console.log(JSON.stringify(r).slice(0, 1500));
}
void layers;

/**
 * PointGrab, second attempt, after studying the approved reels (see docs/SUCCESSFUL_SESSIONS_VS_FRAME.md).
 * Usage: node eval/directed/pointgrab2.ts <project> edit|preview|final|review|speech
 *
 * What changed versus eval/directed/pointgrab.ts, each traced to evidence in the comparison report:
 *  1. Sources are RESTORED clips (frame restore --height 1920), not the 478x850 chat-app originals.
 *  2. Cuts and word times come from MEASURED speech (frame inspect speech): the old edit opened on ~1.6 s of dead air with captions
 *     running ahead of the voice. Every cut starts ~0.15 s before the first word.
 *  3. The story is CONCRETE: a believable store page (404, "Submit Order" that does nothing), the real GitHub page, the captured
 *     component (<SubmitButton /> src/components/SubmitButton.tsx:24) handed to Claude Code, then "Fixed". No grey wireframes.
 *  4. One card at a time, one idea per beat, each landing on its spoken word. Red = broken, blue = PointGrab (the colour change
 *     is the narrative device); the dark card is "the machine's view".
 *  5. Captions: short phrases with the product words accented. Sound: a few low UI sounds under the voice.
 * The look (light paper cards over the user's white wall, blue/red/ink) is this creator's identity, not a FRAME default: all of it
 * is the THEME constant below.
 *
 * Source assets in the project: v6 (Save this tool...), v7 (Tool name is PointGrab...), v8 (Are you still telling...),
 * v9 (You can use these useful tools), i1 (real GitHub page screenshot).
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import * as frame from '../../packages/engine/src/api.ts';
import { kitStyles, uiWindow, uiButton, uiText, uiCursor, uiBadge, contentBox, seq, pop, fadeIn, fadeOut, shake, rise, type KitTheme, type KitKey, type KitLayer } from '../../packages/motion/src/kit.ts';

const project = path.resolve(process.argv[2] ?? '.');
const mode = process.argv[3] ?? 'edit';
const ctx: frame.Ctx = { project, actor: 'agent', detail: 'standard' };

// ---- cut: [asset, from, to] in source seconds of the restored clips; each starts ~0.15 s before the first word (inspect speech)
const FPS = 30, q = (t: number) => Math.round(t * FPS) / FPS;
const CUT: [string, number, number][] = [
  ['v8', 1.45, 7.5],   // "Are you still telling your AI agent just to fix your broken navigation or broken buttons in your website or in your app?"
  ['v9', 1.2, 2.95],   // "You can use these useful tools."
  ['v7', 1.25, 14.3],  // "Tool name is PointGrab and you just have to open your website and click on the button ... and you can fix that in easy way."
  ['v6', 0.9, 4.75],   // "Save this tool for the next project and follow for more such tools."
].map(([a, f, t]) => [a as string, q(f as number), q(t as number)]);
const starts: number[] = [];
let acc = 0;
for (const [, a, b] of CUT) { starts.push(+acc.toFixed(4)); acc = q(acc + b - a); }
const T = (i: number, srcT: number) => +(starts[i]! + srcT - CUT[i]![1]).toFixed(3);
const total = +acc.toFixed(3);
const r3 = (n: number) => +n.toFixed(3);

// ---- THEME: this creator's identity. Replace for a different look; nothing below hard-codes colour or type.
const THEME: KitTheme = {
  surface: '#FFFFFF', ink: '#14161C', muted: '#5A6272', line: '#D7DCE6', accent: '#2B59FF', danger: '#E5391F', ok: '#34D399',
  fonts: { ui: 'regular', strong: 'semibold', mono: 'mono' }, radius: 34, shadow: { color: '#14161C40', blur: 46, y: 16 },
};
const styles = [
  ...kitStyles(THEME),
  { id: 'big404', font: 'bold', size: 110, color: THEME.danger },
  { id: 'mark', font: 'news-condensed', size: 100, color: THEME.accent },
  { id: 'dk-label', font: 'mono', size: 26, color: '#8DB1FF', tracking: 0.12 },
  { id: 'dk-mono', font: 'mono', size: 34, color: '#FFFFFF' },
  { id: 'dk-dim', font: 'mono', size: 30, color: '#9AA3B5' },
  { id: 'cta', font: 'semibold', size: 54, color: '#FFFFFF', tracking: 0.06, upper: true },
  { id: 'tab', font: 'semibold', size: 34, color: THEME.ink },
  { id: 'tabDim', font: 'regular', size: 34, color: THEME.muted },
];

// ---- moments on the timeline (source seconds -> timeline), from speech-verified word times (pointgrab-v2/transcripts/retime.mjs)
const at = {
  navigation: T(0, 4.5), buttons: T(0, 5.55), app: T(0, 7.0),
  mark: T(2, 2.1), open: T(2, 3.95), click: T(2, 5.85), button: T(2, 6.4),
  auto: T(2, 8.7), context: T(2, 9.95), send: T(2, 10.85), cc: T(2, 11.4), fix: T(2, 12.95),
  save: T(3, 1.05), follow: T(3, 3.25),
};
const navStart = T(0, 4.1), btnStart = T(0, 5.1); // "broken" (navigation) and "broken" (buttons) begin
const markIn = r3(at.mark - 0.15), flowIn = r3(at.open - 0.25);

function scene(id: string, from: number, to: number, build: (L: (t: number) => number) => KitLayer[]) {
  const d = r3(to - from);
  const L = (t: number) => r3(Math.min(Math.max(t - from, 0), d - 0.034));
  return { op: 'scene', id, spec: { v: 1, at: r3(from), duration: d, ratio: '9:16', styles, layers: build(L) } };
}
const withOut = (layers: KitLayer[], t: number, d = 0.2): KitLayer[] => layers.map((l) => ({ ...l, keys: seq((l.keys as KitKey[]) ?? [], fadeOut(t, d)) }));
const WIN = { x: 0.5, y: 0.155, w: 0.9, h: 0.235 };
const lay = (o: KitLayer): KitLayer => ({ overlap: true, ...o });
const left = (edge: number, w: number, y: number, h: number) => ({ x: r3(edge + w / 2), y, w, h });

// 1. the request: an agent that has to guess which element
const promptEnd = navStart;
const promptScene = scene('prompt', 0, promptEnd, (Lc) => {
  // The very first frame must already be composed: the card and its question are fully visible at t=0 (a slight settle, no fade-in).
  const k = [{ t: 0, o: 1, s: 0.96 }, { t: 0.3, o: 1, s: 1, e: 'out' }];
  return withOut([
    ...uiWindow('p', WIN, THEME, { chrome: false, keys: k }),
    uiText('p-lab', left(0.1, 0.5, 0.075, 0.03), 'AI CODING AGENT', 'kit-accent', { keys: k }),
    uiText('p-q', left(0.1, 0.78, 0.135, 0.06), '“Fix the navigation.”', 'kit-title', { keys: k }),
    uiText('p-r', left(0.1, 0.78, 0.205, 0.04), 'Which element do you mean?', 'kit-body', { keys: fadeIn(Lc(at.navigation - 1.6), 0.3) }),
  ], Lc(promptEnd) - 0.25);
});

// 2. "broken navigation": a store page whose Orders tab leads to a 404
const navScene = scene('nav', promptEnd, btnStart, (Lc) => {
  const k = pop(0.02, 0.28);
  const endT = Lc(btnStart) - 0.25;
  return withOut([
    ...uiWindow('n', WIN, THEME, { address: 'store.example / orders', keys: k }),
    ...[['Overview', 0.2], ['Orders', 0.38], ['Settings', 0.56]].map(([t, x], i) => uiText(`n-t${i}`, { x: x as number, y: 0.105, w: 0.16, h: 0.035 }, t as string, i === 1 ? 'tab' : 'tabDim', { keys: fadeIn(0.15 + i * 0.05), align: 'center' })),
    lay({ id: 'n-ul', kind: 'rrect', x: 0.38, y: 0.127, w: 0.12, h: 0.005, radius: 4, fill: THEME.accent, keys: fadeIn(0.25) }),
    uiText('n-404', left(0.1, 0.3, 0.195, 0.1), '404', 'big404', { keys: seq([{ t: Lc(at.navigation), o: 0, s: 0.9 }, { t: Lc(at.navigation) + 0.25, o: 1, s: 1, e: 'out' }]) }),
    uiText('n-un', left(0.42, 0.5, 0.2, 0.04), 'Page unavailable', 'kit-body', { keys: fadeIn(Lc(at.navigation) + 0.2) }),
    ...uiCursor('n-c', [0.8, 0.22], [0.42, 0.145], 0.08, Lc(at.navigation - 0.05), THEME),
  ], endT);
});

// 3. "broken buttons": checkout whose button does nothing. It stays up until the product is named.
const buttonScene = scene('button', btnStart, markIn, (Lc) => {
  const c = contentBox(WIN); void c;
  const endT = Lc(markIn) - 0.25;
  return withOut([
    ...uiWindow('b', WIN, THEME, { address: 'store.example / checkout', keys: pop(0.02, 0.28) }),
    uiText('b-h', left(0.1, 0.4, 0.13, 0.05), 'Checkout', 'kit-title', { keys: fadeIn(0.15) }),
    uiText('b-o', left(0.1, 0.4, 0.19, 0.035), 'Order total   $48.00', 'kit-body', { keys: fadeIn(0.22) }),
    ...uiButton('b-btn', { x: 0.72, y: 0.15, w: 0.3, h: 0.055 }, 'Submit Order', THEME, { keys: fadeIn(0.25) }),
    ...uiCursor('b-c', [0.93, 0.25], [0.86, 0.178], 0.1, 0.42, THEME, { out: endT - 0.2 }),
    ...uiBadge('b-bad', { x: 0.72, y: 0.218, w: 0.28, h: 0.037 }, 'No response', 'danger', THEME, seq([{ t: Lc(at.buttons), o: 0, s: 0.9 }, { t: Lc(at.buttons) + 0.25, o: 1, s: 1, e: 'out' }, ...shake(Lc(at.buttons) + 0.25, 0.006).map((s) => ({ ...s, o: 1 }))])),
  ], endT);
});

// 4. the tool is named: the real GitHub page and the wordmark
const flowStart = flowIn;
const markScene = scene('mark', markIn, flowStart, (Lc) => {
  const endT = Lc(flowStart) - 0.28;
  return withOut([
    lay({ id: 'm-img', kind: 'image', asset: 'i1', fit: 'cover', x: 0.27, y: 0.155, w: 0.44, h: 0.225, radius: 26, crop: { x: 0, y: 0, w: 1, h: 0.62 },
      shadow: { color: '#14161C40', blur: 40, x: 0, y: 14 }, keys: pop(0.02, 0.34) }),
    lay({ id: 'm-t', kind: 'icon', name: 'target', x: 0.565, y: 0.125, w: 0.07, h: 0.04, stroke: 9, color: THEME.accent, keys: pop(0.12, 0.3), draw: [{ t: 0.12, from: 0, to: 0 }, { t: 0.62, from: 0, to: 1, e: 'out' }] }),
    lay({ id: 'm-w', kind: 'text', render: 'canvas', style: 'mark', text: 'PointGrab', x: 0.785, y: 0.125, w: 0.37, h: 0.07, keys: fadeIn(0.18, 0.3), anim: { by: 'char', at: 0.18, stagger: 0.035, d: 0.35, from: { o: 0, y: 0.5 } } }),
    uiText('m-s', { x: 0.725, y: 0.2, w: 0.4, h: 0.03 }, 'GitHub  ·  point-grab', 'kit-small', { keys: fadeIn(0.6), align: 'center' }),
  ], endT);
});

// 5. open the page, click the element
const clickScene = scene('click', flowStart, r3(at.context - 0.1), (Lc) => {
  const endT = Lc(at.context - 0.1) - 0.25;
  const tClick = Lc(at.click), tHit = Lc(at.button);
  return withOut([
    ...uiWindow('c', WIN, THEME, { address: 'store.example / checkout', keys: pop(0.02, 0.3) }),
    uiText('c-h', left(0.1, 0.4, 0.13, 0.05), 'Checkout', 'kit-title', { keys: fadeIn(0.18) }),
    uiText('c-o', left(0.1, 0.4, 0.19, 0.035), 'Order total   $48.00', 'kit-body', { keys: fadeIn(0.25) }),
    ...uiButton('c-btn', { x: 0.72, y: 0.15, w: 0.3, h: 0.055 }, 'Submit Order', THEME, { keys: fadeIn(0.22) }),
    lay({ id: 'c-ring', kind: 'rrect', x: 0.72, y: 0.15, w: 0.33, h: 0.07, radius: 44, strokeColor: THEME.accent, strokeWidth: 6, keys: [{ t: tHit - 0.01, o: 0 }, { t: tHit + 0.2, o: 1 }] }),
    uiText('c-chip', { x: 0.72, y: 0.215, w: 0.3, h: 0.032 }, 'SubmitButton', 'kit-accent', { keys: fadeIn(tHit + 0.15), align: 'center' }),
    ...uiCursor('c-cur', [0.96, 0.25], [0.86, 0.178], tClick - 0.3, tHit, THEME),
  ], endT);
});

// 6. the captured context, then Claude Code receives it, then "fixed"
const ctxScene = scene('context', r3(at.context - 0.1), r3(at.cc - 0.05), (Lc) => {
  const endT = Lc(at.cc - 0.05) - 0.25, tSend = Lc(at.send);
  return withOut([
    ...uiWindow('x', WIN, THEME, { chrome: false, dark: true, keys: seq(rise(0.02, 0.35)) }),
    uiText('x-l', left(0.1, 0.6, 0.08, 0.03), 'CAPTURED CONTEXT', 'dk-label', { keys: fadeIn(0.2) }),
    uiText('x-a', left(0.1, 0.8, 0.14, 0.05), '<SubmitButton />', 'dk-mono', { keys: fadeIn(0.3) }),
    uiText('x-b', left(0.1, 0.8, 0.195, 0.04), 'src/components/SubmitButton.tsx:24', 'dk-dim', { keys: fadeIn(0.42) }),
    lay({ id: 'x-bar', kind: 'rrect', x: 0.5, y: 0.248, w: 0.8, h: 0.004, radius: 3, fill: THEME.accent, keys: [{ t: tSend - 0.05, o: 0 }, { t: tSend + 0.05, o: 1 }] }),
  ], endT);
});
const agentScene = scene('agent', r3(at.cc - 0.05), r3(starts[3]! - 0.1), (Lc) => {
  const tFix = Lc(at.fix), endT = Lc(starts[3]! - 0.1) - 0.25;
  return withOut([
    ...uiWindow('a', WIN, THEME, { chrome: false, dark: true, keys: pop(0.02, 0.3) }),
    uiText('a-l', left(0.1, 0.7, 0.08, 0.03), 'CLAUDE CODE   /   PASTED CONTEXT', 'dk-label', { keys: fadeIn(0.15) }),
    uiText('a-a', left(0.1, 0.8, 0.14, 0.05), '<SubmitButton />', 'dk-mono', { keys: fadeIn(0.25) }),
    uiText('a-b', left(0.1, 0.8, 0.195, 0.04), 'src/components/SubmitButton.tsx:24', 'dk-dim', { keys: fadeIn(0.35) }),
    ...uiBadge('a-ok', { x: 0.78, y: 0.085, w: 0.24, h: 0.04 }, 'Fixed', 'ok', THEME, pop(tFix, 0.3)),
  ], endT);
});

// 7. call to action; a pale disc BEHIND the speaker (shapes only: a word behind a head loses letters)
const ctaScene = scene('cta', r3(starts[3]! - 0.1), total, (Lc) => {
  const a = Lc(at.save), b = Lc(at.follow);
  return [
    ...uiButton('save', { x: 0.27, y: 0.15, w: 0.4, h: 0.09 }, 'SAVE', THEME, { keys: pop(a - 0.15) }),
    ...uiButton('fol', { x: 0.73, y: 0.15, w: 0.4, h: 0.09 }, 'FOLLOW', THEME, { fill: THEME.ink, keys: pop(b - 0.15) }),
  ];
});
const behindScene = { op: 'scene', id: 'behind', spec: { v: 1, at: r3(at.save - 0.15), duration: r3(total - at.save + 0.15), ratio: '9:16', behind: true,
  layers: [{ id: 'halo', kind: 'ellipse', x: 0.5, y: 0.5, w: 1.0, h: 0.56, fill: '#DDE6FF', overlap: true, bleed: true, keys: [{ t: 0, o: 0, s: 0.6 }, { t: 0.5, o: 1, s: 1, e: 'out' }, { t: r3(total - at.save + 0.1), o: 1 }] }] } };

// quiet UI sounds under the voice (about 20 dB below it): arrival of a card, each click, the fix, the end
const sfx = [
  ['pop', 0.05, -26], ['whoosh', navStart - 0.1, -28], ['ui-click', at.navigation, -26], ['whoosh', btnStart - 0.1, -28], ['ui-click', at.buttons - 0.05, -26],
  ['pop', markIn + 0.05, -26], ['ui-click', at.button, -24], ['whoosh', at.context - 0.12, -28], ['whoosh', at.send, -28],
  ['ding', at.fix + 0.1, -26], ['chime', at.save, -28],
].map(([kind, t, vol]) => ({ op: 'sfx', kind, at: r3(t as number), vol }));

const ops: Record<string, unknown>[] = [
  { op: 'format', ratio: '9:16', fps: 30 },
  ...CUT.map(([src, a, b], i) => ({ op: 'keep', src, ranges: [[a, b]], append: i > 0 })),
  { op: 'frame', fit: 'cover', base: 1 },
  { op: 'captions', engine: 'canvas', style: 'clean', motion: 'phrase', highlight: 'color', font: 'grotesk', size: 0.8,
    color: '#FFFFFF', accent: '#7FA6FF', emphasis: true, emphasisWords: ['PointGrab', 'Claude Code', 'broken', 'context', 'fix'],
    stroke: 0.12, upper: false, maxWords: 4, y: 0.84 },
  promptScene, navScene, buttonScene, markScene, clickScene, ctxScene, agentScene, ctaScene, behindScene,
  ...sfx,
  { op: 'audio', hp: 80, comp: 'light', fadeIn: 0.012, fadeOut: 0.04 },
  { op: 'loudness', lufs: -14 },
];

const out = (n: string) => path.join(project, 'renders', n);
if (mode === 'edit') {
  const r = await frame.edit(ctx, { ops });
  console.log(JSON.stringify({ rev: (r as { rev?: number }).rev, total, starts: starts.map((s) => +s.toFixed(2)), at }, null, 1));
} else if (mode === 'preview' || mode === 'final') {
  const r = await frame.render(ctx, { preview: mode === 'preview', out: `renders/pointgrab2-${mode}.mp4`, parallel: 1, wait: 1000 } as never);
  console.log(JSON.stringify(r).slice(0, 600));
} else if (mode === 'review') {
  const file = process.argv[4] ?? 'renders/pointgrab2-preview.mp4';
  const atList = process.argv[5] ? process.argv[5].split(',').map(Number) : undefined;
  const r = await frame.inspect(ctx, { what: 'review', file, maxFrames: 12, width: 540, ...(atList && { at: atList }) } as never);
  await fs.writeFile(out('pointgrab2-review.json'), JSON.stringify(r, null, 1));
  console.log(JSON.stringify(r).slice(0, 1500));
}

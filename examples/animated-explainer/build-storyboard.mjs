// Writes storyboard.json for the "Why is the sky blue?" animated explainer. Read DIRECTING.md first: it explains every choice.
// Usage: node examples/animated-explainer/build-storyboard.mjs [out.json]
// Every path layer covers the whole frame with a 1080x1920 view, so path coordinates are plain pixels on a 9:16 frame.
import { writeFileSync } from 'node:fs';
const out = process.argv[2] ?? new URL('./storyboard.json', import.meta.url);
const C = { navy: '#0B1630', ink: '#F4F6FB', muted: '#8FA3C7', sun: '#FFC857', blue: '#5AB0FF', sky: '#2F6FD6',
  red: '#FF5A5A', orange: '#FFA24C', yellow: '#FFE066', green: '#5DDC8C' };
const styles = [
  { id: 'navy', color: C.navy }, { id: 'sun', color: C.sun }, { id: 'ink', color: C.ink }, { id: 'muted', color: C.muted },
  { id: 'blue', color: C.blue }, { id: 'sky', color: C.sky }, { id: 'red', color: C.red }, { id: 'orange', color: C.orange },
  { id: 'yellow', color: C.yellow }, { id: 'green', color: C.green },
  { id: 'head', color: C.ink, font: 'heavy', size: 132 },
  { id: 'body', color: C.ink, font: 'bold', size: 74 },
  { id: 'note', color: '#DDE8FF', font: 'bold', size: 62 },
];
const safe = { left: 0.06, right: 0.06, top: 0.06, bottom: 0.12 };
const full = { x: 0.5, y: 0.5, w: 1, h: 1, view: { w: 1080, h: 1920 }, bleed: true, overlap: true };
const enter = (d = 0.4) => [{ t: 0, o: 0, y: 0.015 }, { t: d, o: 1, y: 0, e: 'out' }];
const draw = (d, e = 'out') => [{ t: 0, to: 0 }, { t: d, to: 1, e }];
// A short bright segment that travels along the path and is gone at the end: reads as light moving, not a drawn line.
const travel = (d) => [{ t: 0, from: 0, to: 0 }, { t: d * 0.55, from: 0.2, to: 0.75, e: 'io' }, { t: d, from: 1, to: 1, e: 'in' }];
const line = (a, b) => `M${a[0]} ${a[1]} L${b[0]} ${b[1]}`;
const dot = ([x, y], r = 9) => `M${x - r} ${y} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0`;

const bg = { id: 'bg', kind: 'rect', style: 'navy', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, overlap: true };
const SUN = [540, 557];
const sunDisc = (keys) => ({ id: 'sun', kind: 'path', style: 'sun', ...full, stroke: 0, glow: 28, fill: C.sun,
  d: `M${SUN[0] - 146} ${SUN[1]} a146 146 0 1 0 292 0 a146 146 0 1 0 -292 0`, ...(keys ? { keys } : {}) });
const rayPath = Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 4, c = Math.cos(a), s = Math.sin(a), r = (v) => Math.round(v * 10) / 10;
  return `M${r(SUN[0] + 172 * c)} ${r(SUN[1] + 172 * s)} L${r(SUN[0] + 226 * c)} ${r(SUN[1] + 226 * s)}`;
}).join(' ');
const sunRays = (animate) => ({ id: 'rays', kind: 'path', style: 'sun', ...full, stroke: 12, d: rayPath,
  ...(animate ? { start: 0.25, draw: draw(0.6) } : {}) });

// 1. Hook — the question first, the sun as the subject. 3 s.
const s1 = { template: 'custom', frames: 90, visual: { safe, styles, layers: [
  bg,
  sunDisc([{ t: 0, s: 0.6, o: 0 }, { t: 0.35, s: 1.06, o: 1, e: 'out' }, { t: 0.55, s: 1, e: 'io' }]),
  sunRays(true),
  { id: 'title', kind: 'text', style: 'head', text: 'Why is the\nsky blue?', start: 0.45, x: 0.5, y: 0.68, w: 0.88, h: 0.19, keys: enter(0.45) },
] } };

// 2. Sunlight is a mix — the white beam splits into a spectrum. 4 s.
const split = [540, 1010];
const spectrum = ['red', 'orange', 'yellow', 'green', 'blue'].map((st, i) => ({
  id: `c-${st}`, kind: 'path', style: st, ...full, stroke: 14, start: 0.75 + 0.09 * i,
  d: `M${split[0]} ${split[1]} Q${540 + (i - 2) * 60} 1180 ${300 + 120 * i} 1330`, draw: draw(0.5) }));
const s2 = { template: 'custom', frames: 120, visual: { safe, styles, layers: [
  bg, sunDisc(), sunRays(false),
  { id: 'beam', kind: 'path', style: 'ink', ...full, stroke: 16, glow: 18, start: 0.15, d: line([540, 800], split), draw: draw(0.55) },
  ...spectrum,
  { id: 'say', kind: 'text', style: 'body', text: 'Sunlight is every colour\nmixed together.', start: 0.35, x: 0.5, y: 0.8, w: 0.88, h: 0.11, keys: enter() },
] } };

// 3. Air scatters blue — white light comes down; at the air molecules blue sprays off in every direction
//    as short travelling pulses, while red carries straight on. The words say "than red", so red must be seen. 5.5 s.
const hits = [[540, 1000], [540, 1110], [540, 1220]];
const decor = [[380, 1050], [700, 1060], [330, 1190], [760, 1180], [450, 1300], [640, 1310], [250, 970], [840, 980]];
const sprays = [
  [hits[0], [200, 860], 1.0], [hits[0], [880, 840], 1.15], [hits[1], [150, 1110], 1.45], [hits[1], [930, 1180], 1.6],
  [hits[2], [230, 1400], 1.9], [hits[2], [860, 1420], 2.05], [hits[0], [620, 830], 2.4], [hits[1], [420, 900], 2.7],
];
const s3 = { template: 'custom', frames: 130, visual: { safe, styles, layers: [
  bg, sunDisc(), sunRays(false),
  { id: 'air', kind: 'path', style: 'muted', ...full, stroke: 0, fill: C.muted, d: [...hits, ...decor].map((p) => dot(p)).join(' '),
    keys: [{ t: 0, o: 0 }, { t: 0.35, o: 1, e: 'out' }] },
  { id: 'white', kind: 'path', style: 'ink', ...full, stroke: 14, glow: 16, start: 0.3, d: line([540, 800], hits[0]), draw: draw(0.6) },
  { id: 'red', kind: 'path', style: 'red', ...full, stroke: 14, glow: 16, start: 0.9, d: line(hits[0], [540, 1440]), draw: draw(1.0, 'io') },
  ...sprays.map(([a, b, t], i) => ({ id: `blue${i}`, kind: 'path', style: 'blue', ...full, stroke: 12, glow: 22, start: t,
    d: line(a, b), draw: travel(0.75) })),
  { id: 'say', kind: 'text', style: 'body', text: 'Air scatters blue light\nfar more than red.', start: 1.1, x: 0.5, y: 0.8, w: 0.88, h: 0.11, keys: enter() },
] } };

// 4. To your eye — blue pulses arrive from every direction and the sky fills with blue. 4 s.
const EYE = [540, 1450];
const from = [[110, 880], [300, 760], [780, 760], [970, 880], [1000, 1150], [80, 1150], [200, 1000], [880, 1000]];
const s4 = { template: 'custom', frames: 135, visual: { safe, styles, layers: [
  bg,
  { id: 'skyfill', kind: 'rect', style: 'sky', x: 0.5, y: 0.5, w: 1, h: 1, bleed: true, overlap: true, start: 1.3,
    keys: [{ t: 0, o: 0 }, { t: 1.4, o: 1, e: 'io' }] },
  sunDisc(), sunRays(false),
  ...from.map((p, i) => ({ id: `in${i}`, kind: 'path', style: 'blue', ...full, stroke: 12, glow: 20, start: 0.3 + 0.22 * i,
    d: `M${p[0]} ${p[1]} L${EYE[0] + (p[0] - EYE[0]) * 0.2} ${EYE[1] + (p[1] - EYE[1]) * 0.2}`, draw: travel(0.8) })),
  { id: 'eyeline', kind: 'path', style: 'ink', ...full, stroke: 10, d: 'M380 1450 Q540 1330 700 1450 Q540 1570 380 1450 Z', draw: draw(0.5) },
  { id: 'pupil', kind: 'path', style: 'ink', ...full, stroke: 0, fill: C.ink, start: 0.3, d: dot(EYE, 34),
    keys: [{ t: 0, o: 0, s: 0.5 }, { t: 0.3, o: 1, s: 1, e: 'out' }] },
  { id: 'say', kind: 'text', style: 'body', text: 'So blue reaches your eye\nfrom all over the sky.', start: 0.2, x: 0.5, y: 0.125, w: 0.88, h: 0.11, keys: enter() },
] } };

// 5. Payoff — the answer, then the name of the idea. 3.5 s.
const s5 = { template: 'custom', frames: 105, visual: { safe, styles, layers: [
  { ...bg, style: 'sky' }, sunDisc(), sunRays(false),
  { id: 'answer', kind: 'text', style: 'head', text: "That's why\nthe sky\nis blue.", start: 0.1, x: 0.5, y: 0.635, w: 0.88, h: 0.28, keys: enter(0.4) },
  { id: 'name', kind: 'text', style: 'note', text: "It's called Rayleigh scattering.", start: 0.9, x: 0.5, y: 0.825, w: 0.88, h: 0.05, keys: enter(0.4) },
] } };

const board = { v: 1,
  script: 'Why is the sky blue? Sunlight is every colour mixed together. Air scatters blue light far more than red. So blue reaches your eye from all over the sky. That is why the sky is blue. It is called Rayleigh scattering.',
  scenes: [s1, s2, s3, s4, s5] };
writeFileSync(out, JSON.stringify(board, null, 1) + '\n');
console.log('scenes', board.scenes.length, 'frames', board.scenes.reduce((a, s) => a + s.frames, 0));

/**
 * Character rig for faceless explainers: a flat, front-facing person drawn as filled path layers that share one box,
 * animated by morphing each part between poses. Poses are hand and foot targets solved with two-bone IK, so a
 * gesture is described the way an animator thinks ("hand to chin", "both hands up") and every in-between frame keeps
 * the limbs their true length. Transitions are sampled with their easing baked in (morph keys run linearly between
 * samples), blinks and expression changes are layered on the face, and the whole figure breathes, enters and exits
 * through shared layer keys. Coordinates are a 300 x 400 view (figure centred at x 150), y down, feet on the ground at y ~ 392.
 */
import { ease as easeAt, FrameError, type Ease } from '../../core/src/index.ts';

// ---------------------------------------------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------------------------------------------

export type CharacterAction = 'idle' | 'wave' | 'point' | 'present' | 'think' | 'shrug' | 'celebrate' | 'stressed' | 'explain' | 'hold';
export type Expression = 'neutral' | 'happy' | 'surprised' | 'worried' | 'focused';
export type HairStyle = 'short' | 'bun' | 'long' | 'curly' | 'bald' | 'cap';
export interface CharacterLook { skin: string; hair: string; hairStyle: HairStyle; top: string; pants: string; shoes: string }
export interface CharacterSpec {
  action: CharacterAction; expression?: Expression;
  /** a LOOKS index, or explicit colours over the seeded look */
  look?: number | Partial<CharacterLook>;
  /** the side of the frame the content is on: the gesturing arm reaches that way and the face turns to it */
  side?: 'left' | 'right';
}
export interface CharacterTheme { accent: string; accent2: string; bg: [string, string]; text: string }
export interface CharacterOptions {
  /** horizontal centre, ground line (feet) and full height of the figure, px of a W x H frame */
  cx: number; bottom: number; height: number; W: number; H: number;
  /** entrance time and scene duration, seconds */
  tIn: number; D: number;
  theme: CharacterTheme; seed?: string; idPrefix?: string; enter?: 'pop' | 'slide' | 'fade';
}
export interface CharacterResult {
  layers: Record<string, unknown>[];
  /** px: the gesturing hand in the held pose (place a held prop or a pointer target here) */
  hand: { x: number; y: number };
  /** px: head centre and radius (place a speech or thought bubble beside it) */
  head: { x: number; y: number; r: number };
  /** px: the figure's bounding box over the whole animation */
  bounds: { x0: number; y0: number; x1: number; y1: number };
  notes: string[];
}

export const CHARACTER_ACTIONS: readonly CharacterAction[] = ['idle', 'wave', 'point', 'present', 'think', 'shrug', 'celebrate', 'stressed', 'explain', 'hold'];
export const EXPRESSIONS: readonly Expression[] = ['neutral', 'happy', 'surprised', 'worried', 'focused'];
export const DEFAULT_EXPRESSION: Record<CharacterAction, Expression> = {
  idle: 'happy', wave: 'happy', point: 'happy', present: 'happy', think: 'focused', shrug: 'worried',
  celebrate: 'happy', stressed: 'worried', explain: 'happy', hold: 'neutral',
};

/** Six looks with a range of skin tones and hair; clothes come from the theme unless given. */
export const LOOKS: readonly Pick<CharacterLook, 'skin' | 'hair' | 'hairStyle'>[] = [
  { skin: '#F2C9A5', hair: '#3A2418', hairStyle: 'short' },
  { skin: '#8D5A3B', hair: '#1C1412', hairStyle: 'curly' },
  { skin: '#E0AC85', hair: '#5A3A22', hairStyle: 'long' },
  { skin: '#C48A62', hair: '#1C1C1C', hairStyle: 'bun' },
  { skin: '#F6D7BD', hair: '#B98A4A', hairStyle: 'short' },
  { skin: '#6B4128', hair: '#1C1412', hairStyle: 'cap' },
];

// ---------------------------------------------------------------------------------------------------------------
// Words -> action
// ---------------------------------------------------------------------------------------------------------------

const ACTION_WORDS: [CharacterAction, string][] = [
  ['wave', 'hi hello hey welcome follow subscribe bye goodbye greetings'],
  ['celebrate', 'win won wins success successful finally done results doubled tripled viral million celebrate achieve achieved record grew growth boom nailed'],
  ['stressed', 'struggle struggling stress stressed tired overwhelmed burnout burnt hard stuck waste wasting frustrated frustrating problem mistake mistakes fail failed failing lost broke confused busy exhausted hate painful'],
  ['think', 'imagine think thinking wonder wondering idea consider why question curious guess remember suppose'],
  ['shrug', 'maybe nobody unsure actually myth wrong random honestly whatever'],
  ['present', 'introducing meet presenting solution answer tool app offer product template system'],
  ['point', 'here look this secret tip trick check notice key watch see'],
  ['explain', 'because means works how learn explain reason simple basically'],
];
const ACTION_OF = new Map<string, CharacterAction>();
for (const [a, ws] of ACTION_WORDS) for (const w of ws.split(' ')) if (!ACTION_OF.has(w)) ACTION_OF.set(w, a);

/** The gesture a sentence suggests, by its strongest word (earlier ACTION_WORDS rows win ties), or undefined. */
export function actionForText(text: string): CharacterAction | undefined {
  const words = text.toLowerCase().replace(/[’']/g, '').match(/[a-z]+/g) ?? [];
  const rank = (a: CharacterAction) => ACTION_WORDS.findIndex(([x]) => x === a);
  let best: CharacterAction | undefined;
  for (const w of words) {
    const a = ACTION_OF.get(w) ?? ACTION_OF.get(w.replace(/(ing|ed|es|s)$/, ''));
    if (a && (best === undefined || rank(a) < rank(best))) best = a;
  }
  if (!best && /\?\s*$/.test(text.trim())) best = 'think';
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------------------------

type P = [number, number];
const CX = 150, VW = 300, HIP_Y = 244, TORSO = 98, SHOULDER_UP = 88, SHOULDER_X = 37, HIP_X = 17, ANKLE_Y = 380;
const L1 = 50, L2 = 48, LT = 72, LS = 68, HEAD_R = 37, HEAD_UP = 40;
const f1 = (v: number) => (Math.round(v * 10) / 10).toString();
const pt = (p: P) => `${f1(p[0])} ${f1(p[1])}`;
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]];
const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]];
const mul = (a: P, k: number): P => [a[0] * k, a[1] * k];
const len = (a: P) => Math.hypot(a[0], a[1]);
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
const rad = (d: number) => (d * Math.PI) / 180;
/** Rotate p about c by deg (clockwise on screen, y down). */
const rot = (p: P, c: P, deg: number): P => {
  const a = rad(deg), dx = p[0] - c[0], dy = p[1] - c[1];
  return [c[0] + dx * Math.cos(a) - dy * Math.sin(a), c[1] + dx * Math.sin(a) + dy * Math.cos(a)];
};

/** Capsule from a to b with radius r; always wound the same way so morphs never flip. */
function capsule(a: P, b: P, r: number): string {
  let v = sub(b, a);
  const l = len(v);
  if (l < 0.01) v = [0, 1]; else v = mul(v, 1 / l);
  const n: P = [-v[1] * r, v[0] * r];
  const R = f1(r);
  return `M${pt(add(a, n))}L${pt(add(b, n))}A${R} ${R} 0 0 0 ${pt(sub(b, n))}L${pt(sub(a, n))}A${R} ${R} 0 0 0 ${pt(add(a, n))}Z`;
}
function ellipse(c: P, rx: number, ry: number, deg = 0, cw = 0): string {
  const e = rot([c[0] + rx, c[1]], c, deg), w = rot([c[0] - rx, c[1]], c, deg);
  return `M${pt(e)}A${f1(rx)} ${f1(Math.max(0.3, ry))} ${f1(deg)} 1 ${cw} ${pt(w)}A${f1(rx)} ${f1(Math.max(0.3, ry))} ${f1(deg)} 1 ${cw} ${pt(e)}Z`;
}
const circle = (c: P, r: number) => ellipse(c, r, r);
/** Clockwise circle: unions with the clockwise hair caps instead of punching holes in them. */
const circleCW = (c: P, r: number) => ellipse(c, r, r, 0, 1);

/** Two-bone IK: elbow/knee for a root, target and bone lengths; `out` is the outward x sign, bend picks the side. */
function ik(root: P, target: P, a: number, b: number, out: number, bend: number): { mid: P; end: P } {
  let d = sub(target, root);
  let dist = len(d);
  if (dist < 1e-6) { d = [0, 1]; dist = 1e-6; }
  const dir = mul(d, 1 / dist);
  const dc = clamp(dist, Math.abs(a - b) + 1, a + b - 0.5);
  const end = add(root, mul(dir, dc));
  const cosA = clamp((a * a + dc * dc - b * b) / (2 * a * dc), -1, 1);
  const al = Math.acos(cosA), base = Math.atan2(dir[1], dir[0]);
  const c1: P = add(root, [a * Math.cos(base + al), a * Math.sin(base + al)]);
  const c2: P = add(root, [a * Math.cos(base - al), a * Math.sin(base - al)]);
  const score = (m: P) => (m[0] - root[0]) * out + 0.5 * (m[1] - root[1]);
  const mid = (score(c1) >= score(c2)) === (bend >= 0) ? c1 : c2;
  return { mid, end };
}

// ---------------------------------------------------------------------------------------------------------------
// Poses
// ---------------------------------------------------------------------------------------------------------------

/** Hand target from its shoulder (x outward, y down), elbow side; foot target from its hip. */
interface Limb { x: number; y: number; b?: number }
interface Pose {
  /** torso lean toward the content, degrees; head tilt toward the content, degrees; body drop (+ down, - up) */
  lean: number; tilt: number; bob: number;
  near: Limb; far: Limb;
  /** feet: outward offset; air lifts the feet with the body (a jump) */
  feet: number; air: number;
}
const REST: Pose = { lean: 0, tilt: 0, bob: 0, near: { x: 9, y: 96 }, far: { x: 9, y: 96 }, feet: 5, air: 0 };
const pose = (o: Partial<Pose>): Pose => ({ ...REST, ...o });
const POSES = {
  rest: REST,
  hip: pose({ far: { x: -4, y: 84 } }),
  waveUp: pose({ near: { x: 36, y: -88 }, tilt: 5, far: { x: 9, y: 96 } }),
  waveOut: pose({ near: { x: 64, y: -66 }, tilt: 6 }),
  point: pose({ near: { x: 100, y: -12 }, lean: 4, tilt: 5, far: { x: -4, y: 84 } }),
  present: pose({ near: { x: 74, y: 30 }, lean: 3, tilt: 4 }),
  present2: pose({ near: { x: 80, y: 20 }, lean: 4, tilt: 6 }),
  think: pose({ near: { x: -34, y: -26 }, far: { x: -28, y: 44, b: 1 }, tilt: -7 }),
  think2: pose({ near: { x: -34, y: -24 }, far: { x: -28, y: 44, b: 1 }, tilt: -11 }),
  shrug: pose({ near: { x: 46, y: -2 }, far: { x: 46, y: -2 }, tilt: 8, bob: 2 }),
  crouch: pose({ near: { x: 16, y: 74 }, far: { x: 16, y: 74 }, bob: 12 }),
  jump: pose({ near: { x: 36, y: -94 }, far: { x: 36, y: -94 }, bob: -36, air: 22 }),
  land: pose({ near: { x: 40, y: -88 }, far: { x: 40, y: -88 }, bob: 7 }),
  cheer: pose({ near: { x: 38, y: -92 }, far: { x: 38, y: -92 } }),
  stressed: pose({ near: { x: -3, y: -52 }, far: { x: -3, y: -52 } }),
  stressedL: pose({ near: { x: -3, y: -52 }, far: { x: -3, y: -52 }, tilt: -5 }),
  stressedR: pose({ near: { x: -3, y: -52 }, far: { x: -3, y: -52 }, tilt: 5 }),
  explainA: pose({ near: { x: 54, y: 28 }, lean: 2, tilt: 3, far: { x: -4, y: 84 } }),
  explainB: pose({ near: { x: 66, y: 4 }, lean: 3, tilt: -2, far: { x: -4, y: 84 } }),
  hold: pose({ near: { x: 30, y: 20 }, tilt: 3 }),
  idleTilt: pose({ tilt: 4 }),
} satisfies Record<string, Pose>;

interface PKey { t: number; pose: Pose; e: Ease }
/** The action as pose keys in scene time, from the action start a0 to the scene end tEnd. */
function timeline(action: CharacterAction, a0: number, tEnd: number): PKey[] {
  const ks: PKey[] = [{ t: a0, pose: POSES.rest, e: 'io' }];
  let t = a0;
  const to = (dt: number, p: Pose, e: Ease = 'io') => { if (t + dt <= tEnd - 0.05) { t += dt; ks.push({ t, pose: p, e }); } };
  const hold = (dt: number) => { t += dt; };
  switch (action) {
    case 'wave':
      to(0.4, POSES.waveUp, 'back');
      for (let i = 0; i < 2; i++) { to(0.28, POSES.waveOut); to(0.28, POSES.waveUp); }
      hold(0.6); to(0.45, POSES.hip);
      break;
    case 'point': to(0.45, POSES.point, 'back'); hold(1.4); to(0.35, { ...POSES.point, tilt: 1 }); to(0.35, POSES.point); break;
    case 'present': to(0.45, POSES.present, 'back'); hold(1.1); to(0.6, POSES.present2); hold(0.8); to(0.6, POSES.present); break;
    case 'think': to(0.5, POSES.think, 'back'); hold(0.9); to(0.7, POSES.think2); hold(0.6); to(0.7, POSES.think); break;
    case 'shrug': to(0.35, POSES.shrug, 'back'); hold(0.9); to(0.4, POSES.rest); hold(0.5); to(0.35, POSES.shrug, 'back'); break;
    case 'celebrate': to(0.25, POSES.crouch); to(0.24, POSES.jump, 'out'); to(0.24, POSES.land, 'in'); to(0.3, POSES.cheer, 'back'); hold(0.5); to(0.2, POSES.crouch); to(0.24, POSES.jump, 'out'); to(0.24, POSES.land, 'in'); to(0.3, POSES.cheer, 'back'); break;
    case 'stressed': to(0.4, POSES.stressed, 'back'); for (let i = 0; i < 2; i++) { to(0.22, POSES.stressedL); to(0.22, POSES.stressedR); } to(0.22, POSES.stressed); break;
    case 'explain': to(0.4, POSES.explainA, 'back'); for (let i = 0; i < 6; i++) to(0.45, i % 2 ? POSES.explainA : POSES.explainB); break;
    case 'hold': to(0.45, POSES.hold, 'back'); hold(1.5); to(0.5, { ...POSES.hold, tilt: -2 }); hold(0.6); to(0.5, POSES.hold); break;
    case 'idle': hold(1.0); to(0.6, POSES.idleTilt); hold(0.8); to(0.6, POSES.rest); break;
  }
  return ks;
}

function lerpLimb(a: Limb, b: Limb, p: number): Limb { return { x: lerp(a.x, b.x, p), y: lerp(a.y, b.y, p), b: (p < 0.5 ? a.b : b.b) ?? 1 }; }
function lerpPose(a: Pose, b: Pose, p: number): Pose {
  return {
    lean: lerp(a.lean, b.lean, p), tilt: lerp(a.tilt, b.tilt, p), bob: lerp(a.bob, b.bob, p),
    near: lerpLimb(a.near, b.near, p), far: lerpLimb(a.far, b.far, p), feet: lerp(a.feet, b.feet, p), air: lerp(a.air, b.air, p),
  };
}
function poseAt(ks: PKey[], t: number): Pose {
  if (t <= ks[0]!.t) return ks[0]!.pose;
  for (let i = 1; i < ks.length; i++) {
    const a = ks[i - 1]!, b = ks[i]!;
    if (t < b.t) return lerpPose(a.pose, b.pose, easeAt(b.e, (t - a.t) / Math.max(1e-6, b.t - a.t)));
  }
  return ks[ks.length - 1]!.pose;
}

// --- Faces -----------------------------------------------------------------------------------------------------

interface Face { mw: number; my: number; mt: number; mb: number; browY: number; browTilt: number; eye: number }
const FACES: Record<Expression, Face> = {
  neutral: { mw: 7, my: 19, mt: 1.5, mb: 3.2, browY: -13, browTilt: 0, eye: 1 },
  happy: { mw: 11, my: 15, mt: 3, mb: 15, browY: -15, browTilt: 4, eye: 1 },
  surprised: { mw: 6, my: 21, mt: -8, mb: 8, browY: -19, browTilt: 6, eye: 1.2 },
  worried: { mw: 9, my: 23, mt: -7, mb: -2.5, browY: -14, browTilt: 14, eye: 1 },
  focused: { mw: 6, my: 20, mt: 1, mb: 2.6, browY: -11, browTilt: -10, eye: 0.85 },
};
const lerpFace = (a: Face, b: Face, p: number): Face =>
  Object.fromEntries(Object.keys(a).map((k) => [k, lerp(a[k as keyof Face], b[k as keyof Face], p)])) as unknown as Face;

// ---------------------------------------------------------------------------------------------------------------
// Body shapes for one pose
// ---------------------------------------------------------------------------------------------------------------

interface Rig { sN: number; look: CharacterLook }
interface Built { parts: Record<string, string>; hand: P; head: P; pts: P[] }

function build(rig: Rig, ps: Pose, face: Face, blink: number): Built {
  const { sN } = rig;
  const hip: P = [CX, HIP_Y + ps.bob];
  const th = ps.lean * sN;
  const T = (lx: number, ly: number): P => rot([hip[0] + lx, hip[1] + ly], hip, th);
  const neck = T(0, -TORSO);
  // torso: rounded trapezoid, shoulders 40 wide each side, hips 31
  const tl = T(-40, -96), tr = T(40, -96), br = T(31, 10), bl = T(-31, 10);
  const q = (a: P, c: P, b: P) => `Q${pt(c)} ${pt(b)}`;
  const towards = (a: P, b: P, d: number): P => add(a, mul(sub(b, a), d / len(sub(b, a))));
  const torso = `M${pt(towards(tl, tr, 22))}L${pt(towards(tr, tl, 22))}${q(tr, tr, towards(tr, br, 24))}L${pt(towards(br, tr, 10))}${q(br, br, towards(br, bl, 10))}L${pt(towards(bl, br, 10))}${q(bl, bl, towards(bl, tl, 10))}L${pt(towards(tl, bl, 24))}${q(tl, tl, towards(tl, tr, 22))}Z`;
  // arms (solved in torso-local space, then turned with the torso)
  const arm = (side: number, limb: Limb) => {
    const out = side;
    const sh: P = [SHOULDER_X * side, -SHOULDER_UP];
    const tgt: P = [sh[0] + limb.x * out, sh[1] + limb.y];
    const { mid, end } = ik(sh, tgt, L1, L2, out, limb.b ?? 1);
    const w = T(...sh), m = T(...mid), e = T(...end);
    const fdir = sub(e, m), fl = len(fdir) || 1;
    const hand = add(e, mul(fdir, 4 / fl));
    return { upper: capsule(w, m, 12.5), fore: capsule(m, e, 10) + circle(hand, 12.5), hand, pts: [w, m, e, hand] };
  };
  const nearA = arm(sN, ps.near), farA = arm(-sN, ps.far);
  // legs (world space; planted feet stay on the ground unless the pose is in the air)
  const leg = (side: number) => {
    const h: P = [CX + HIP_X * side, hip[1]];
    const ank: P = [h[0] + ps.feet * side, ps.air > 0 ? hip[1] + (ANKLE_Y - HIP_Y) - ps.air : ANKLE_Y];
    const { mid, end } = ik(h, ank, LT, LS, side, 1);
    return { pants: capsule(h, mid, 17) + capsule(mid, end, 14.5), shoe: capsule(add(end, [-3 * side, 3]), add(end, [13 * side, 6]), 10), pts: [h, mid, end] };
  };
  const lN = leg(sN), lF = leg(-sN);
  // head frame: turns with the torso plus the tilt, about the neck
  const hang = th + ps.tilt * sN;
  const headC = rot([neck[0], neck[1] - HEAD_UP], neck, hang);
  const Hf = (lx: number, ly: number): P => rot([headC[0] + lx, headC[1] + ly], headC, hang);
  const R = HEAD_R;
  const head = capsule(add(neck, rot([0, 8], [0, 0], th)), Hf(0, R * 0.3), 10.5) + circle(headC, R);
  // face, turned a little toward the content
  const fx = 4 * sN;
  const eyeRy = 5.6 * face.eye * blink;
  const eyes = ellipse(Hf(-12 + fx, 1), 4.3, eyeRy, hang) + ellipse(Hf(12 + fx, 1), 4.3, eyeRy, hang);
  const brow = (side: number) => {
    const inner = Hf(side * 6 + fx, face.browY - face.browTilt * 0.35);
    const outer = Hf(side * 18 + fx, face.browY + face.browTilt * 0.35);
    return capsule(inner, outer, 2.3);
  };
  const m0 = Hf(-face.mw + fx, face.my), m1 = Hf(face.mw + fx, face.my);
  const mt = Hf(fx, face.my + face.mt), mb = Hf(fx, face.my + face.mb);
  const mouth = `M${pt(m0)}Q${pt(mt)} ${pt(m1)}Q${pt(mb)} ${pt(m0)}Z`;
  // hair
  const hairParts: string[] = [];
  let hairBack = '';
  const st = rig.look.hairStyle;
  const cap = (rr: number) => `M${pt(Hf(-rr, 6))}A${f1(rr)} ${f1(rr)} 0 0 1 ${pt(Hf(rr, 6))}`;
  if (st === 'short' || st === 'bun' || st === 'long') {
    const rr = R + 3;
    hairParts.push(`${cap(rr)}L${pt(Hf(R - 1, -4))}Q${pt(Hf(R - 10, -26))} ${pt(Hf(6 * sN, -25))}Q${pt(Hf(-14 * sN, -24))} ${pt(Hf(-R + 1, -4))}Z`);
    if (st === 'bun') hairParts.push(circleCW(Hf(0, -R - 9), 15));
    if (st === 'long') {
      const a = Hf(-R - 5, -10), b = Hf(R + 5, -10), c = Hf(R + 4, R + 22), d = Hf(-R - 4, R + 22);
      hairBack = `M${pt(a)}L${pt(b)}Q${pt(Hf(R + 9, R + 8))} ${pt(c)}Q${pt(Hf(0, R + 28))} ${pt(d)}Q${pt(Hf(-R - 9, R + 8))} ${pt(a)}Z`;
    }
  } else if (st === 'curly') {
    hairParts.push(`${cap(R + 2)}L${pt(Hf(R - 2, -8))}Q${pt(Hf(0, -20))} ${pt(Hf(-R + 2, -8))}Z`);
    for (let i = 0; i < 7; i++) {
      const a = rad(-180 + (i * 180) / 6);
      hairParts.push(circleCW(Hf(Math.cos(a) * (R - 1), Math.sin(a) * (R - 1) - 2), 12.5));
    }
  } else if (st === 'cap') {
    hairParts.push(`${cap(R + 2)}Q${pt(Hf(0, -8))} ${pt(Hf(-R - 2, 6))}Z`);
    hairParts.push(capsule(Hf(-4 * sN, -6), Hf((R + 20) * sN, -4), 5.5));
  }
  const pelvis = capsule(T(-15, 2), T(15, 2), 20);
  const pants = pelvis + lN.pants + lF.pants;
  const shoes = lN.shoe + lF.shoe;
  const pts = [...nearA.pts, ...farA.pts, ...lN.pts, ...lF.pts, Hf(0, -R - 10), Hf(-R, 0), Hf(R, 0), tl, tr];
  return {
    parts: {
      ...(hairBack && { hairBack }), legs: pants, shoes, torso,
      farUpper: farA.upper, farFore: farA.fore, head, ...(hairParts.length && { hair: hairParts.join('') }),
      face: eyes + brow(-1) + brow(1) + mouth, nearUpper: nearA.upper, nearFore: nearA.fore,
    },
    hand: nearA.hand, head: headC, pts,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------------------------------------------

const rgb = (c: string): [number, number, number] => { const n = parseInt(c.slice(1, 7), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const hx = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return `#${hx(lerp(x[0], y[0], t))}${hx(lerp(x[1], y[1], t))}${hx(lerp(x[2], y[2], t))}`.toUpperCase(); };
const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (c: string) => { const [r, g, b] = rgb(c); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
function hashOf(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rngOf(seed: string): () => number { let a = hashOf(seed) || 1; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** The look for a spec: a LOOKS entry (seeded unless chosen) dressed in the theme's colours. */
export function lookFor(spec: CharacterSpec, theme: CharacterTheme, seed = ''): CharacterLook {
  const dark = lum(theme.bg[0]) < 0.2;
  const idx = typeof spec.look === 'number' ? ((spec.look % LOOKS.length) + LOOKS.length) % LOOKS.length : hashOf(seed) % LOOKS.length;
  const base = LOOKS[idx]!;
  const dressed: CharacterLook = {
    ...base,
    top: theme.accent,
    pants: dark ? mix(theme.accent2, '#0B1020', 0.5) : '#2C3550',
    shoes: dark ? '#EEF1F8' : '#1B1F2E',
  };
  if (base.hairStyle === 'cap') dressed.hair = theme.accent2;
  return typeof spec.look === 'object' ? { ...dressed, ...spec.look } : dressed;
}

// ---------------------------------------------------------------------------------------------------------------
// Compile
// ---------------------------------------------------------------------------------------------------------------

const MORPH_CAP = 32;

/** Sample times for the pose keys: every transition gets n eased in-betweens (start and end included). */
function sampleTimes(ks: PKey[], per: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < ks.length; i++) {
    const a = ks[i - 1]!, b = ks[i]!, d = b.t - a.t;
    const n = clamp(Math.round(d / 0.1), 1, per);
    for (let j = 0; j <= n; j++) out.push(r3(a.t + (d * j) / n));
  }
  return [...new Set(out)].sort((x, y) => x - y);
}

export function compileCharacter(spec: CharacterSpec, o: CharacterOptions): CharacterResult {
  if (!CHARACTER_ACTIONS.includes(spec.action)) throw new FrameError('E_INPUT', `character: unknown action "${spec.action}"; one of ${CHARACTER_ACTIONS.join(', ')}`);
  if (spec.expression && !EXPRESSIONS.includes(spec.expression)) throw new FrameError('E_INPUT', `character: unknown expression "${spec.expression}"; one of ${EXPRESSIONS.join(', ')}`);
  if (!(o.height > 10) || !(o.D > 0.5)) throw new FrameError('E_INPUT', 'character: height must exceed 10 px and the scene 0.5 s');
  const seed = o.seed ?? `${spec.action}|${o.cx}`;
  const rand = rngOf(seed);
  const sN = (spec.side ?? 'right') === 'right' ? 1 : -1;
  const look = lookFor(spec, o.theme, seed);
  const rig: Rig = { sN, look };
  const expr = spec.expression ?? DEFAULT_EXPRESSION[spec.action];
  const tIn = clamp(o.tIn, 0, Math.max(0, o.D - 0.6));
  const a0 = r3(tIn + 0.3), tEnd = r3(o.D - 0.3);
  const ks = timeline(spec.action, a0, tEnd);
  // expression: neutral on entrance, the action's face as the action starts
  const faceAt = (t: number) => {
    const p = clamp((t - a0) / 0.25, 0, 1);
    return lerpFace(FACES.neutral, FACES[expr], easeAt('io', p));
  };
  // blinks: every 2.2-3.6 s, never in the first 0.6 s
  const blinks: number[] = [];
  for (let t = tIn + 0.8 + rand() * 1.2; t < tEnd - 0.3; t += 2.2 + rand() * 1.4) blinks.push(r3(t));
  const blinkAt = (t: number) => {
    for (const b of blinks) { const d = Math.abs(t - (b + 0.07)); if (d < 0.07) return 0.12 + 0.88 * (d / 0.07); }
    return 1;
  };
  let per = 5;
  let times = sampleTimes(ks, per);
  while (times.length > MORPH_CAP - 1 && per > 1) times = sampleTimes(ks, --per);
  if (times.length > MORPH_CAP - 1) times = times.filter((_, i) => i % 2 === 0 || i === times.length - 1);
  const faceExtra = [a0, r3(a0 + 0.12), r3(a0 + 0.25), ...blinks.flatMap((b) => [b, r3(b + 0.07), r3(b + 0.14)])];
  let faceTimes = [...new Set([...times, ...faceExtra])].sort((x, y) => x - y);
  if (faceTimes.length > MORPH_CAP - 1) faceTimes = [...new Set([...times, a0, r3(a0 + 0.25)])].sort((x, y) => x - y).slice(0, MORPH_CAP - 1);
  const at = (t: number) => build(rig, poseAt(ks, t), faceAt(t), blinkAt(t));
  const base = at(0);
  // bounds over all samples, for layout
  const all: P[] = [];
  for (const t of times) all.push(...at(t).pts);
  all.push(...base.pts);
  const vb = { x0: Math.min(...all.map((p) => p[0])) - 14, x1: Math.max(...all.map((p) => p[0])) + 14, y0: Math.min(...all.map((p) => p[1])) - 14, y1: 396 };
  // placement: view 300 x 400 into a box `height` tall with its bottom on the ground line
  const k = o.height / 400;
  const box = { x: r5(o.cx / o.W), y: r5((o.bottom - o.height / 2) / o.H), w: r5((VW * k) / o.W), h: r5(o.height / o.H) };
  const toPx = (p: P) => ({ x: o.cx + (p[0] - CX) * k, y: o.bottom - (400 - p[1]) * k });
  // shared layer keys: entrance, breathing, exit
  const keys: Record<string, unknown>[] = [];
  const enter = o.enter ?? 'pop';
  const dx = r5((-sN * 0.14 * o.W) / o.W);
  if (enter === 'slide') {
    if (tIn > 0) keys.push({ t: 0, o: 0, x: dx });
    keys.push({ t: r3(tIn), o: 0, x: dx }, { t: r3(tIn + 0.45), o: 1, x: 0, e: 'out' });
  } else if (enter === 'fade') {
    if (tIn > 0) keys.push({ t: 0, o: 0 });
    keys.push({ t: r3(tIn), o: 0 }, { t: r3(tIn + 0.35), o: 1, e: 'io' });
  } else {
    if (tIn > 0) keys.push({ t: 0, o: 0, s: 0.86 });
    keys.push({ t: r3(tIn), o: 0, s: 0.86 }, { t: r3(tIn + 0.4), o: 1, s: 1, e: 'back' });
  }
  for (let t = tIn + 1.0, i = 0; t < o.D - 0.4 && keys.length < 13; t += 0.8, i++) keys.push({ t: r3(t), s: i % 2 ? 1 : 1.012, e: 'io' });
  keys.push({ t: r3(Math.max(tIn + 0.45, o.D - 0.3)), o: 1 }, { t: r3(o.D - 0.04), o: 0, e: 'in' });
  const dedup = (ts: number[]) => ts.filter((t) => t > 0 && t <= o.D);
  const colour: Record<string, string> = {
    hairBack: look.hair, legs: look.pants, shoes: look.shoes, torso: look.top, farUpper: mix(look.top, '#000000', 0.1),
    farFore: mix(look.skin, '#000000', 0.08), head: look.skin, hair: look.hair, face: '#1E1B2E', nearUpper: mix(look.top, '#FFFFFF', 0.06), nearFore: look.skin,
  };
  const prefix = o.idPrefix ?? 'char';
  const layers: Record<string, unknown>[] = [];
  layers.push({
    render: 'canvas', overlap: true, id: `${prefix}-shadow`, kind: 'path', ...box, view: { w: VW, h: 400 }, stroke: 0,
    d: ellipse([CX, 391], 66, 6), fill: '#000000', opacity: 0.22, keys,
  });
  for (const name of Object.keys(base.parts)) {
    const ts = dedup(name === 'face' ? faceTimes : times);
    const morph: { t: number; d: string; e: Ease }[] = [];
    let last = base.parts[name]!;
    const shapes = ts.map((t) => at(t).parts[name]!);
    shapes.forEach((d, i) => {
      const next = shapes[i + 1];
      // drop a key whose shape equals both neighbours (a hold): the morph already rests there
      if (d === last && (next === undefined || next === d)) return;
      morph.push({ t: ts[i]!, d, e: 'linear' });
      last = d;
    });
    layers.push({
      render: 'canvas', overlap: true, id: `${prefix}-${name}`, kind: 'path', ...box, view: { w: VW, h: 400 }, stroke: 0,
      d: base.parts[name], fill: colour[name], keys, ...(morph.length && { morph: morph.slice(0, MORPH_CAP) }),
    });
  }
  const held = at(tEnd - 0.01);
  const hp = toPx(held.hand), hd = toPx(held.head);
  const tl = toPx([vb.x0, vb.y0]), brp = toPx([vb.x1, vb.y1]);
  return {
    layers, hand: { x: hp.x, y: hp.y }, head: { x: hd.x, y: hd.y, r: HEAD_R * k },
    bounds: { x0: tl.x, y0: tl.y, x1: brp.x, y1: brp.y },
    notes: [`character: ${spec.action}, ${expr}, ${look.hairStyle} hair, gesturing ${sN > 0 ? 'right' : 'left'}`],
  };
}

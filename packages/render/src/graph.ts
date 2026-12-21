/**
 * FFmpeg filter-graph builders. The agent never sees or writes these: they are derived
 * deterministically from the timeline.
 *
 * Video is rendered per "unit" (a run of clips joined by transitions; units split at
 * hard cuts). Each unit is an independent, content-hashed H.264 segment, so edits only
 * re-encode the units they touch, previews can render a subset, and interrupted renders
 * resume. Audio is built separately, in bounded stages, and muxed in at the end (audio.ts).
 */
import path from 'node:path';
import { type Timeline, type Placed, type Clip, type BRoll, type Effect, type FxMask, type FxBlend, resolveRef, genTransitionExpr, speedRampSegments } from '../../core/src/index.ts';
import { compileFx, compileOverlayFx, transformFilter } from './effects.ts';
import { colorFilterChain, inputConversion } from './color.ts';

export interface MediaRef {
  path: string;
  kind: 'video' | 'audio' | 'image';
  hash: string;
  audio: boolean;
  dur: number;
  colorSpace?: string;
}

export interface EncParams {
  vcodec: string;
  preset: string;
  crf: number;
  scale: number;
  /** Optional deterministic encoder thread limit to bound per-process memory commit on high-core hosts. */
  threads?: number;
  /** FFmpeg has zscale (zimg): exact colour-space conversion and HDR tone mapping. */
  zscale?: boolean;
  /** Optional relative .trf filenames in `work` for two-pass vidstab stabilization per clip id. */
  vidstab?: Map<string, string>;
  /** Subject mattes (grey video in source time, starting at the clip's in-point) per clip id: behind-subject layers. */
  mattes?: Map<string, string>;
}

export interface Unit {
  idx: number;
  clips: Placed[];
  startFrame: number;
  frames: number;
}

/** Compiled standalone ASS preset with independent compositing effects. */
export interface GfxOverlay {
  file: string;
  at: number;
  d: number;
  fx: Effect[];
  /** Explicit compositing order. Defaults to 10 for graphics. */
  z?: number;
  camera?: Effect[];
  /** Directory of a pre-rasterized transparent PNG sequence (00000.png…) starting at `at`, used instead of `file`. */
  seq?: string;
  /** Drawn behind the on-screen subject: the original subject pixels (matte) are composited back on top. */
  behind?: boolean;
  /** Material (#130): blur the composite beneath this overlay, masked by its alpha × gain, before drawing it. */
  backdrop?: { blur: number; saturate: number; brighten: number; gain: number };
}

const n3 = (x: number) => String(Math.round(x * 1000) / 1000);
const even = (x: number) => Math.max(2, Math.round(x / 2) * 2);

export function planUnits(placed: Placed[]): Unit[] {
  const units: Unit[] = [];
  for (const p of placed) {
    const last = units[units.length - 1];
    if (last && p.transFrames > 0) {
      last.clips.push(p);
      last.frames = p.startFrame + p.frames - last.startFrame;
    } else units.push({ idx: units.length, clips: [p], startFrame: p.startFrame, frames: p.frames });
  }
  return units;
}

export function outSize(tl: Timeline, scale: number): { W: number; H: number } {
  return { W: even(tl.settings.w * scale), H: even(tl.settings.h * scale) };
}

/** Fit any source into W x H. */
/** Piecewise-linear expression over source time `T` through follow keys (clamped at both ends). */
export function followExpr(keys: { t: number; v: number }[], T: string): string {
  if (keys.length === 1) return n3(keys[0]!.v);
  let e = n3(keys.at(-1)!.v);
  for (let i = keys.length - 2; i >= 0; i--) {
    const a = keys[i]!, b = keys[i + 1]!;
    e = `if(lt(${T},${n3(b.t)}),${n3(a.v)}+(${n3(b.v - a.v)})*(${T}-${n3(a.t)})/${n3(Math.max(1e-3, b.t - a.t))},${e})`;
  }
  return `if(lt(${T},${n3(keys[0]!.t)}),${n3(keys[0]!.v)},${e})`;
}

function fitChain(fit: Clip['fit'], W: number, H: number, cx: number, cy: number, bg: string, id: string, follow?: { c: Clip; staticOpticalZoom?: boolean }): string {
  if (fit === 'contain') return `scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${bg.replace('#', '0x')},setsar=1`;
  if (fit === 'blur') {
    const bw = even(W / 4);
    const bh = even(H / 4);
    return `split=2[bg0${id}][fg0${id}];[bg0${id}]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},boxblur=8:2,eq=brightness=-0.06:saturation=1.1,scale=${W}:${H}[bg1${id}];[fg0${id}]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[fg1${id}];[bg1${id}][fg1${id}]overlay=(W-w)/2:(H-h)/2,setsar=1`;
  }
  const f = follow?.c.follow?.filter((k) => k.t >= follow.c.in - 2 && k.t <= follow.c.out + 2);
  if (f?.length) {
    // Source time of the frame: clip in-point + output time × speed (ramps use their mean speed).
    const T = `(${n3(follow!.c.in)}+t*${n3(follow!.c.speed)})`;
    const ex = followExpr(f.map((k) => ({ t: k.t, v: k.cx })), T), ey = followExpr(f.map((k) => ({ t: k.t, v: k.cy })), T);
    return `scale=${W}:${H}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos,crop=${W}:${H}:'(iw-${W})*(${ex})':'(ih-${H})*(${ey})',setsar=1`;
  }
  if (follow?.staticOpticalZoom && follow.c.base > 1) {
    // Crop directly inside full-res source pixels around focus point before final Lanczos scale.
    const B = n3(follow.c.base);
    const fx = n3(follow.c.focus?.x ?? 0.5);
    const fy = n3(follow.c.focus?.y ?? 0.45);
    const ar = n3(W / H);
    const bw = `if(gt(iw/ih,${ar}),ih*${ar},iw)`;
    const bh = `if(gt(iw/ih,${ar}),ih,iw/${ar})`;
    const x0 = `(iw-(${bw}))*${n3(cx)}`;
    const y0 = `(ih-(${bh}))*${n3(cy)}`;
    const x = `(${x0})+${fx}*(${bw})*(1-1/${B})`;
    const y = `(${y0})+${fy}*(${bh})*(1-1/${B})`;
    return `crop=w='max(2,trunc((${bw})/${B}/2)*2)':h='max(2,trunc((${bh})/${B}/2)*2)':x='max(0,min(iw-ow,${x}))':y='max(0,min(ih-oh,${y}))',scale=${W}:${H}:flags=lanczos,setsar=1`;
  }
  return `scale=${W}:${H}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos,crop=${W}:${H}:(iw-${W})*${n3(cx)}:(ih-${H})*${n3(cy)},setsar=1`;
}

/**
 * Per-frame zoom factor expression (variable `in` = frame index within the clip).
 * Combines static base scale, slow push-in and anchored zoom envelopes (max-combined).
 */
export function zoomExpr(c: Clip, frames: number, fps: number): string | undefined {
  const parts: string[] = [];
  // perspective counts frames from 1 (`in` is 1 on the first frame).
  const ts = `(${n3(c.in)}+(in-1)*${n3(c.speed)}/${fps})`;
  for (const z of c.zoom) {
    const amt = z.to - 1;
    if (amt <= 0) continue;
    if (z.mode === 'smooth') {
      const x = `clip((${ts}-${n3(z.s)})/${n3(Math.max(0.1, z.d))},0,1)`;
      parts.push(`${n3(amt)}*(${x})*(${x})*(3-2*(${x}))`);
    } else {
      const up = `clip((${ts}-${n3(z.s)})/0.12,0,1)`;
      const down = `clip((${n3(z.s + z.d + 0.28)}-${ts})/0.28,0,1)`;
      parts.push(`${n3(amt)}*min(${up},${down})`);
    }
  }
  let env = '';
  if (parts.length) env = parts.reduce((a, b) => `max(${a},${b})`);
  const base = c.base !== 1 ? n3(c.base) : '';
  const push = c.push > 0 ? `(1+${n3(c.push)}*(in-1)/${Math.max(1, frames)})` : '';
  if (!env && !base && !push) return undefined;
  return [base, push, env ? `(1+${env})` : ''].filter(Boolean).join('*');
}

function perspective(z: string, fy = 0.45, fx = 0.5): string {
  const Z = `(${z})`;
  const x0 = `W*${n3(fx)}*(1-1/${Z})`;
  const y0 = `H*${fy}*(1-1/${Z})`;
  const x1 = `${x0}+W/${Z}`;
  const y1 = `${y0}+H/${Z}`;
  return `perspective=x0='${x0}':y0='${y0}':x1='${x1}':y1='${y0}':x2='${x0}':y2='${y1}':x3='${x1}':y3='${y1}':interpolation=linear:eval=frame`;
}

export interface UnitArgs {
  args: string[];
  graph: string;
}

/** Piecewise setpts expression for a variable speed ramp (the shared map from speedRampSegments). */
export function speedRampPtsExpr(c: Clip): string {
  const segs = speedRampSegments(c.speedRamp!, Math.max(0.01, c.out - c.in));
  const n6 = (x: number) => String(Math.round(x * 1e6) / 1e6);
  // After the last segment, hold the end time; every earlier segment wraps the rest in if(lt(T,end),...).
  let expr = `${n6(segs[segs.length - 1]!.outEnd)}/TB`;
  for (let i = segs.length - 1; i >= 0; i--) {
    const sg = segs[i]!;
    const segExpr = `(${n6(sg.outStart)}+(T-${n6(sg.srcStart)})/${n6(sg.speed)})/TB`;
    expr = `if(lt(T,${n6(sg.srcEnd)}),${segExpr},${expr})`;
  }
  return `setpts='${expr}'`;
}

/** Build ffmpeg args for one video unit. `assName` is relative to cwd (job dir). */
export function unitArgs(tl: Timeline, unit: Unit, media: Record<string, MediaRef>, enc: EncParams, placed: Placed[], out: string, assName: string | undefined, fontsDir: string | undefined, gfxOverlays: GfxOverlay[] = [], maskFiles?: Map<FxMask, string>): UnitArgs {
  const fps = tl.settings.fps;
  const { W, H } = outSize(tl, enc.scale);
  const inputs: string[] = [];
  const useMattes = !!enc.mattes?.size && gfxOverlays.some((o) => o.behind) && unit.clips.some((p) => enc.mattes!.has(p.clip.id));
  const g: string[] = [];
  let k = 0;
  const U0 = unit.startFrame / fps;
  const U1 = (unit.startFrame + unit.frames) / fps;
  unit.clips.forEach((p, j) => {
    const c = p.clip;
    const m = media[c.src]!;
    const isFreeze = c.freeze !== undefined && c.freeze > 0;
    // A held picture: one frame (at `hold`) fills the clip while its sound plays normally.
    const isHold = !isFreeze && c.hold !== undefined && m.kind === 'video';
    const srcDur = isFreeze ? (2 / fps) : (c.speedRamp?.length ? Math.max(0.1, c.out - c.in) : (p.frames / fps) * c.speed);
    if (m.kind === 'image') inputs.push('-loop', '1', '-framerate', String(fps), '-t', n3(srcDur + 0.5), '-i', m.path);
    else if (m.kind === 'audio') inputs.push('-f', 'lavfi', '-t', n3(srcDur + 0.5), '-i', `color=c=${tl.settings.bg.replace('#', '0x')}:s=${W}x${H}:r=${fps}`);
    // A single held frame is read from inside the stream: a container can outlast its video by a frame or two, and a
    // seek past the last frame start decodes nothing (the unit would come out empty).
    else inputs.push('-ss', n3(isFreeze || isHold ? Math.max(0, Math.min(isHold ? c.hold! : c.in, (m.dur ?? Infinity) - 0.1)) : c.in), '-t', n3(isFreeze || isHold ? Math.max(0.2, 2 / fps) : srcDur + 0.5), '-i', m.path);
    const chain: string[] = ['setpts=PTS-STARTPTS'];
    if (isFreeze || isHold) {
      chain.push(`trim=end_frame=1`, 'loop=loop=-1:size=1', `setpts=N/(${fps}*TB)`);
    } else {
      if (c.reverse && m.kind === 'video') {
        chain.push(`trim=duration=${n3(srcDur)}`, 'reverse', 'setpts=PTS-STARTPTS');
      }
      if (c.speedRamp?.length) chain.push(speedRampPtsExpr(c));
      else if (c.speed !== 1) chain.push(`setpts=PTS/${n3(c.speed)}`);
      chain.push(`fps=${fps}`);
    }
    if (c.stabilize && m.kind === 'video' && !isFreeze && !isHold) {
      const trf = enc.vidstab?.get(c.id);
      if (trf) {
        const sm = Math.min(40, Math.max(2, Math.round(c.stabilize.smoothing ?? 10)));
        chain.push(`vidstabtransform=input=${trf}:smoothing=${sm}:optzoom=1`);
      } else {
        const rx = Math.min(64, Math.max(16, Math.round(((c.stabilize.shakiness ?? 5) * 4) / 16) * 16));
        chain.push(`deshake=rx=${rx}:ry=${rx}:edge=clamp`);
      }
    }
    const opticalStatic = c.fit === 'cover' && c.base > 1 && !c.follow?.length && !c.zoom.length && c.push === 0;
    if (c.flip) chain.push('hflip');
    chain.push(fitChain(c.fit, W, H, c.cx, c.cy, tl.settings.bg, `c${j}`, { c, ...(opticalStatic && { staticOpticalZoom: true }) }));
    const z = opticalStatic ? undefined : zoomExpr(c, p.frames, fps);
    if (z) chain.push(perspective(z, c.focus?.y ?? 0.45, c.focus?.x ?? 0.5));
    if (c.fit === 'cover' && (c.base >= 1.28 || c.zoom.some((zm) => zm.to >= 1.28))) {
      chain.push('unsharp=3:3:0.45:3:3:0.0');
    }
    const fx = compileFx(c, W, H, fps, tl.settings.bg, p.frames, `c${j}`, maskFiles);
    if (fx) chain.push(fx);
    const detectedCS = m.colorSpace && m.colorSpace !== 'bt709' ? m.colorSpace : undefined;
    const clipCol = colorFilterChain(c.color ?? (detectedCS ? {} : undefined), detectedCS, enc.zscale);
    if (clipCol) chain.push(clipCol);
    const globalCol = colorFilterChain(tl.color, undefined, enc.zscale);
    if (globalCol) chain.push(globalCol);
    // Some effects (notably masked blends) clear the link frame-rate in FFmpeg 7.
    // Reassert CFR after compositing, before xfade validates its inputs.
    chain.push('format=yuv420p', 'tpad=stop_mode=clone:stop_duration=1', `trim=end_frame=${p.frames}`, 'setpts=PTS-STARTPTS', `fps=${fps}`, 'settb=AVTB');
    const body = chain.join(',');
    g.push(`[${k}:v]${body}[v${j}]`);
    k++;
    // Subject matte for behind-subject layers: the clip's own timing and geometry (reverse, speed, fit, crop, zoom,
    // keyframed camera/transform fx) are applied to the matte so it lines up with the presenter pixel for pixel.
    if (useMattes) {
      const mp = enc.mattes!.get(c.id);
      if (mp && !isFreeze && !isHold && m.kind === 'video') {
        inputs.push('-t', n3(srcDur + 0.5), '-i', mp);
        const mc: string[] = ['setpts=PTS-STARTPTS'];
        if (c.reverse) mc.push(`trim=duration=${n3(srcDur)}`, 'reverse', 'setpts=PTS-STARTPTS');
        if (c.speedRamp?.length) mc.push(speedRampPtsExpr(c)); else if (c.speed !== 1) mc.push(`setpts=PTS/${n3(c.speed)}`);
        if (c.flip) mc.push('hflip');
        mc.push(`fps=${fps}`, fitChain(c.fit, W, H, c.cx, c.cy, '#000000', `m${j}`, { c, ...(opticalStatic && { staticOpticalZoom: true }) }));
        if (z) mc.push(perspective(z, c.focus?.y ?? 0.45, c.focus?.x ?? 0.5));
        const matteTf = c.fx?.length ? transformFilter(c.fx, W, H, fps, '#000000') : undefined;
        if (matteTf) mc.push(matteTf);
        mc.push('format=gray', 'tpad=stop_mode=clone:stop_duration=1', `trim=end_frame=${p.frames}`, 'setpts=PTS-STARTPTS', `fps=${fps}`, 'settb=AVTB');
        g.push(`[${k}:v]${mc.join(',')}[mv${j}]`);
        k++;
      } else g.push(`color=c=black:s=${W}x${H}:r=${fps}:d=${n3(p.frames / fps + 0.2)},format=gray,trim=end_frame=${p.frames},setpts=PTS-STARTPTS,settb=AVTB[mv${j}]`);
    }
  });
  let cur = 'v0';
  for (let j = 1; j < unit.clips.length; j++) {
    const p = unit.clips[j]!;
    const off = (p.startFrame - unit.startFrame) / fps;
    const d = p.transFrames / fps;
    const rawTr = p.clip.trans?.type ?? 'fade';
    const trEase = p.clip.trans?.ease ?? 'linear';
    const Pe = trEase === 'io' ? '(if(lt(P,0.5),4*pow(P,3),1-pow(2-2*P,3)/2))' : trEase === 'out' ? '(1-pow(1-P,3))' : 'P';
    const feather = Math.max(0, Math.min(0.3, p.clip.trans?.feather ?? 0));
    const softMix = (normExpr: string) => {
      const f = Math.max(0.015, feather);
      const m = `clip((${Pe}*(1+${n3(f)})-(${normExpr}))/${n3(f)},0,1)`;
      return `A*(1-${m})+B*${m}`;
    };
    if (rawTr === 'gen' && p.clip.trans?.gen) {
      const gs = p.clip.trans.gen;
      const expr = genTransitionExpr(gs.feather === undefined && feather > 0 ? { ...gs, feather } : gs, Pe);
      g.push(`[${cur}][v${j}]xfade=transition=custom:expr='${expr}':duration=${n3(d)}:offset=${n3(off)}[x${j}]`);
    } else if (rawTr === 'wipe-circle') {
      const expr = feather > 0.001
        ? softMix('hypot(X-W/2,Y-H/2)/hypot(W/2,H/2)')
        : `if(lt(hypot(X-W/2,Y-H/2),${Pe}*hypot(W/2,H/2)),B,A)`;
      g.push(`[${cur}][v${j}]xfade=transition=custom:expr='${expr}':duration=${n3(d)}:offset=${n3(off)}[x${j}]`);
    } else if (rawTr === 'wipe-diagonal') {
      const expr = feather > 0.001
        ? softMix('(X/W+Y/H)/2')
        : `if(lt(X/W+Y/H,2*${Pe}),B,A)`;
      g.push(`[${cur}][v${j}]xfade=transition=custom:expr='${expr}':duration=${n3(d)}:offset=${n3(off)}[x${j}]`);
    } else if (rawTr === 'wipe-radial') {
      const expr = softMix('(atan2(Y-H/2,X-W/2)+PI)/(2*PI)');
      g.push(`[${cur}][v${j}]xfade=transition=custom:expr='${expr}':duration=${n3(d)}:offset=${n3(off)}[x${j}]`);
    } else if (rawTr === 'wipe-split') {
      const expr = softMix('abs(X-W/2)/(W/2)');
      g.push(`[${cur}][v${j}]xfade=transition=custom:expr='${expr}':duration=${n3(d)}:offset=${n3(off)}[x${j}]`);
    } else if (rawTr === 'wipe-band') {
      const expr = softMix('abs(Y-H/2)/(H/2)');
      g.push(`[${cur}][v${j}]xfade=transition=custom:expr='${expr}':duration=${n3(d)}:offset=${n3(off)}[x${j}]`);
    } else if (rawTr === 'bumper-flash') {
      if (p.clip.trans?.bumperColor) {
        const bCol = p.clip.trans.bumperColor.replace('#', '0x');
        g.push(`[${cur}][v${j}]xfade=transition=fade:duration=${n3(d)}:offset=${n3(off)}[xb${j}]`);
        g.push(`color=c=${bCol}@0.75:s=${W}x${H}:r=${fps}:d=${n3(d)},format=yuva420p,fade=t=in:st=0:d=${n3(d / 2)}:alpha=1,fade=t=out:st=${n3(d / 2)}:d=${n3(d / 2)}:alpha=1,setpts=PTS-STARTPTS+${n3(off)}/TB[bm${j}]`);
        g.push(`[xb${j}][bm${j}]overlay=eof_action=pass:enable='between(t,${n3(off)},${n3(off + d)})'[x${j}]`);
      } else {
        g.push(`[${cur}][v${j}]xfade=transition=fadewhite:duration=${n3(d)}:offset=${n3(off)}[x${j}]`);
      }
    } else {
      const tr = rawTr === 'luma' ? 'fadegrays' : rawTr;
      g.push(`[${cur}][v${j}]xfade=transition=${tr}:duration=${n3(d)}:offset=${n3(off)}[x${j}]`);
    }
    cur = `x${j}`;
    const blurDir = p.clip.trans?.blur;
    if (blurDir) {
      // Directional motion blur only while the join is on screen.
      const sz = blurDir === 'h' ? `sizeX=${Math.max(2, Math.round(W / 40))}:sizeY=1` : `sizeX=1:sizeY=${Math.max(2, Math.round(H / 40))}`;
      g.push(`[${cur}]avgblur=${sz}:enable='between(t,${n3(off)},${n3(off + d)})'[xw${j}]`);
      cur = `xw${j}`;
    }
  }
  // Behind-subject compositing: the subject (original pixels × matte) is drawn again after the behind layers.
  let fg: string | undefined;
  if (useMattes) {
    let mcur = 'mv0';
    for (let j = 1; j < unit.clips.length; j++) {
      const p = unit.clips[j]!;
      g.push(`[${mcur}][mv${j}]xfade=transition=fade:duration=${n3(p.transFrames / fps)}:offset=${n3((p.startFrame - unit.startFrame) / fps)}[mx${j}]`);
      mcur = `mx${j}`;
    }
    g.push(`[${cur}]split[base_a][base_b]`, `[base_b]format=yuva420p[base_c]`, `[base_c][${mcur}]alphamerge[fgsub]`);
    cur = 'base_a'; fg = 'fgsub';
  }
  // Render in explicit z-order (low to high). Legacy defaults: b-roll 0,
  // independent graphics 10, then shared ASS captions and plain graphics above all.
  const drawBroll = (b: BRoll, bi: number) => {
    const T = resolveRef(placed, b.ref);
    if (T === undefined) return;
    const s = Math.max(T, U0);
    const e = Math.min(T + b.d, U1);
    if (e - s < 1 / fps) return;
    const m = media[b.src];
    if (!m) return;
    const ls = s - U0;
    const len = e - s;
    const frames = Math.round(len * fps);
    if (m.kind === 'image') inputs.push('-loop', '1', '-framerate', String(fps), '-t', n3(len + 0.5), '-i', m.path);
    else inputs.push('-ss', n3(b.in + (s - T)), '-t', n3(len + 0.5), '-i', m.path);
    const motionD = Math.min(0.28, b.d * 0.25);
    const enterStyle = b.enter ?? 'fade';
    const exitStyle = b.exit ?? 'fade';
    const extraFx: Effect[] = [];
    if (!b.scene && (enterStyle !== 'fade' || exitStyle !== 'fade')) {
      const kfKeys: { t: number; s?: number; x?: number; y?: number; o?: number; e?: 'out' | 'in' }[] = [];
      if (enterStyle === 'scale') kfKeys.push({ t: 0, s: 0.9, o: 0 }, { t: motionD, s: 1, o: 1, e: 'out' });
      else if (enterStyle === 'slide-up') kfKeys.push({ t: 0, y: 0.08, o: 0 }, { t: motionD, y: 0, o: 1, e: 'out' });
      else if (enterStyle === 'slide-left') kfKeys.push({ t: 0, x: 0.08, o: 0 }, { t: motionD, x: 0, o: 1, e: 'out' });
      if (exitStyle === 'scale' || exitStyle === 'slide-down' || exitStyle === 'slide-right') {
        const tEx = Math.max(motionD + 0.01, b.d - motionD);
        if (!kfKeys.length) kfKeys.push({ t: 0, s: 1, x: 0, y: 0, o: 1 });
        kfKeys.push({ t: tEx, s: 1, x: 0, y: 0, o: 1 });
        if (exitStyle === 'scale') kfKeys.push({ t: b.d, s: 0.94, o: 0, e: 'in' });
        else if (exitStyle === 'slide-down') kfKeys.push({ t: b.d, y: 0.08, o: 0, e: 'in' });
        else if (exitStyle === 'slide-right') kfKeys.push({ t: b.d, x: 0.08, o: 0, e: 'in' });
      }
      if (kfKeys.length) extraFx.push({ type: 'kf', keys: kfKeys });
      if (enterStyle === 'wipe') {
        extraFx.push({ type: 'mask', shape: 'rect', x: 0.5, y: 0.5, w: 1, h: 1, feather: 0.01, invert: false, reveal: { at: 0, d: motionD, e: 'out', from: 'left' } });
      }
    }
    const mergedFx = extraFx.length ? [...(b.fx ?? []), ...extraFx] : b.fx;
    const fades: string[] = [];
    if (!b.scene && enterStyle === 'fade' && T >= U0 - 1e-6) fades.push(`fade=t=in:st=0:d=0.12:alpha=1`);
    if (!b.scene && exitStyle === 'fade' && T + b.d <= U1 + 1e-6) fades.push(`fade=t=out:st=${n3(Math.max(0, len - 0.12))}:d=0.12:alpha=1`);
    const overlayFx = compileOverlayFx(mergedFx, W, H, fps, frames, `b${bi}`, s - T, maskFiles);
    const sw = b.scene && even(W * b.scene.w), sh = b.scene && even(H * b.scene.h);
    const rad = b.scene?.radius && sw && sh ? Math.min(Math.round(b.scene.radius), Math.floor(Math.min(sw, sh) / 2)) : 0;
    const sc = b.scene?.crop;
    const cropF = sc ? `crop=w='max(2,trunc(iw*${n3(sc.w)}/2)*2)':h='max(2,trunc(ih*${n3(sc.h)}/2)*2)':x='max(0,min(iw-ow,trunc(iw*${n3(sc.x)}-ow/2)))':y='max(0,min(ih-oh,trunc(ih*${n3(sc.y)}-oh/2)))'` : undefined;
    const sceneFit = sw && sh ? [
      ...(cropF ? [cropF] : []),
      b.scene?.fit === 'cover'
        ? `scale=${sw}:${sh}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos,crop=${sw}:${sh}`
        : `scale=${sw}:${sh}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`,
      ...(rad > 0 ? [`format=yuva420p,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip(${rad}+0.5-hypot(max(${rad}-min(X,W-1-X),0),max(${rad}-min(Y,H-1-Y),0)),0,1)'`] : []),
      `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
      'setsar=1',
    ] : undefined;
    const camera = b.scene?.camera && transformFilter(b.scene.camera, W, H, fps, 'black', s - T, true);
    // B-roll video is converted to BT.709 like main clips (it was composited unconverted before).
    const brollConv = m.kind === 'video' && m.colorSpace && m.colorSpace !== 'bt709' ? inputConversion(m.colorSpace, !!enc.zscale) : undefined;
    const chain = [
      'setpts=PTS-STARTPTS',
      `fps=${fps}`,
      ...(brollConv ? [brollConv.filter] : []),
      // Preserve original PNG alpha and transparent letterboxing for effected overlays.
      ...(b.scene || b.fx?.length ? ['format=yuva420p'] : []),
      ...(sceneFit ?? [fitChain(b.fit, W, H, 0.5, 0.5, b.fx?.length ? 'black@0' : tl.settings.bg, `b${bi}`)]),
      ...(overlayFx ? [overlayFx] : []),
      ...(camera ? [camera] : []),
      'format=yuva420p',
      'tpad=stop_mode=clone:stop_duration=1',
      `trim=end_frame=${frames}`,
      ...fades,
      `setpts=PTS-STARTPTS+${n3(ls)}/TB`,
    ].join(',');
    g.push(`[${k}:v]${chain}[b${bi}]`);
    const blendFx = b.fx?.find((f): f is FxBlend => f.type === 'blend');
    if (blendFx && blendFx.mode !== 'normal') {
      const opVal = blendFx.opacity !== undefined ? `:all_opacity=${n3(blendFx.opacity)}` : '';
      g.push(`[${cur}]format=yuva420p[bg${bi}];[bg${bi}][b${bi}]blend=all_mode=${blendFx.mode}${opVal}:enable='between(t,${n3(ls)},${n3(ls + len)})'[o${bi}]`);
    } else {
      g.push(`[${cur}][b${bi}]overlay=eof_action=pass:enable='between(t,${n3(ls)},${n3(ls + len)})'[o${bi}]`);
    }
    cur = `o${bi}`;
    k++;
  };
  // Independent ASS graphics preserve their own local animation time.
  // Each preset has local ASS timestamps, so a graphic spanning multiple video units
  // starts the next unit partway into its original animation instead of restarting.
  const drawGfx = (layer: GfxOverlay, gi: number) => {
    if (layer.seq) {
      // Frame-exact in integer frames: the sequence frame is selected by index, placed with an
      // integer PTS offset (its time base is 1/fps) and gated half a frame wide of its edges.
      const first = Math.round(layer.at * fps), sF = Math.max(first, unit.startFrame);
      const n = Math.min(first + Math.round(layer.d * fps), unit.startFrame + unit.frames) - sF;
      if (n < 1) return;
      const lsF = sF - unit.startFrame;
      inputs.push('-framerate', String(fps), '-start_number', String(sF - first), '-i', path.join(layer.seq.replace(/%/g, '%%'), '%05d.png'));
      g.push(`[${k}:v]setpts=PTS-STARTPTS,format=yuva420p,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${n},setpts=PTS-STARTPTS+${lsF}[gfx${gi}]`);
      const on = `enable='between(t,${n3((lsF - .5) / fps)},${n3((lsF + n - .5) / fps)})'`;
      if (layer.backdrop) {
        // True backdrop blur: blur what is composited so far, keep it only where this layer has coverage (its own
        // animated alpha, gain-corrected for translucent fills), lay it down, then draw the layer over it.
        const b = layer.backdrop, sigma = n3(b.blur * (W / 1080));
        g.push(`[gfx${gi}]split[gfa${gi}][gfm${gi}]`, `[gfm${gi}]alphaextract,lut=y='min(255,val*${n3(b.gain)})'[msk${gi}]`);
        g.push(`[${cur}]split[bb${gi}][bs${gi}]`, `[bs${gi}]gblur=sigma=${sigma}:steps=2,eq=saturation=${n3(b.saturate)}:brightness=${n3(b.brighten)},format=yuva420p[bl${gi}]`);
        g.push(`[bl${gi}][msk${gi}]alphamerge[bm${gi}]`, `[bb${gi}][bm${gi}]overlay=eof_action=pass:${on}[bo${gi}]`);
        g.push(`[bo${gi}][gfa${gi}]overlay=eof_action=pass:${on}[gc${gi}]`);
      } else g.push(`[${cur}][gfx${gi}]overlay=eof_action=pass:${on}[gc${gi}]`);
      cur = `gc${gi}`;
      k++;
      return;
    }
    const s = Math.max(layer.at, U0);
    const e = Math.min(layer.at + layer.d, U1);
    if (e - s < 1 / fps) return;
    const ls = s - U0;
    const len = e - s;
    const frames = Math.round(len * fps);
    const offset = s - layer.at;
    const fd = fontsDir ? `:fontsdir=${fontsDir}` : '';
    const fx = compileOverlayFx(layer.fx, W, H, fps, frames, `g${gi}`, offset, maskFiles);
    const camera = layer.camera && transformFilter(layer.camera, W, H, fps, 'black', offset, true);
    const chain = [
      `color=c=black@0.0:s=${W}x${H}:r=${fps}:d=${n3(len + 0.5)}`,
      'format=rgba',
      `setpts=PTS-STARTPTS+${n3(offset)}/TB`,
      `subtitles=filename=${layer.file}${fd}:alpha=1`,
      'setpts=PTS-STARTPTS',
      ...(fx ? [fx] : []),
      ...(camera ? [camera] : []),
      'format=yuva420p',
      'tpad=stop_mode=clone:stop_duration=1',
      `trim=end_frame=${frames}`,
      `setpts=PTS-STARTPTS+${n3(ls)}/TB`,
    ].join(',');
    g.push(`${chain}[gfx${gi}]`);
    g.push(`[${cur}][gfx${gi}]overlay=eof_action=pass:enable='between(t,${n3(ls)},${n3(ls + len)})'[gc${gi}]`);
    cur = `gc${gi}`;
  };
  const layers = [
    ...tl.broll.map((b, bi) => ({ kind: 'broll' as const, z: b.z ?? 0, order: bi, b, bi, behind: false })),
    ...gfxOverlays.map((layer, gi) => ({ kind: 'gfx' as const, z: layer.z ?? 10, order: tl.broll.length + gi, layer, gi, behind: !!(fg && layer.behind) })),
  ].sort((a, b) => Number(b.behind) - Number(a.behind) || a.z - b.z || a.order - b.order);
  let fgDrawn = !fg;
  for (const layer of layers) {
    if (!fgDrawn && !layer.behind) { g.push(`[${cur}][${fg}]overlay=eof_action=pass[fgo]`); cur = 'fgo'; fgDrawn = true; }
    if (layer.kind === 'broll') drawBroll(layer.b, layer.bi);
    else drawGfx(layer.layer, layer.gi);
  }
  if (!fgDrawn) { g.push(`[${cur}][${fg}]overlay=eof_action=pass[fgo]`); cur = 'fgo'; }
  if (assName) {
    const fd = fontsDir ? `:fontsdir=${fontsDir}` : '';
    g.push(`[${cur}]setpts=PTS-STARTPTS+${n3(U0)}/TB,subtitles=filename=${assName}${fd},setpts=PTS-STARTPTS,format=yuv420p[vout]`);
  } else g.push(`[${cur}]format=yuv420p[vout]`);
  const graph = g.join(';');
  const args = [
    ...inputs,
    '-filter_complex',
    graph,
    '-map',
    '[vout]',
    '-frames:v',
    String(unit.frames),
    '-r',
    String(fps),
    ...encoderArgs(enc, fps),
    '-an',
    out,
  ];
  return { args, graph };
}

export function encoderArgs(enc: EncParams, fps: number): string[] {
  const common = ['-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-video_track_timescale', String(fps * 1000)];
  const threads = enc.threads !== undefined && enc.threads > 0 ? ['-threads', String(Math.round(enc.threads))] : [];
  if (enc.vcodec === 'libx264') return ['-c:v', 'libx264', ...threads, '-preset', enc.preset, '-crf', String(enc.crf), '-profile:v', 'high', '-g', String(fps * 2), '-bf', '2', ...common];
  // hardware encoders: constant-quality where supported
  if (enc.vcodec === 'h264_nvenc') return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String(enc.crf + 2), '-b:v', '0', '-g', String(fps * 2), ...common];
  if (enc.vcodec === 'h264_qsv') return ['-c:v', 'h264_qsv', '-global_quality', String(enc.crf + 2), '-g', String(fps * 2), ...common];
  if (enc.vcodec === 'h264_videotoolbox') return ['-c:v', 'h264_videotoolbox', '-q:v', '60', '-g', String(fps * 2), ...common];
  return ['-c:v', enc.vcodec, ...common];
}

export interface AlphaOverlayOptions {
  tl: Timeline;
  placed: Placed[];
  media: Record<string, MediaRef>;
  frames: number;
  W: number;
  H: number;
  gfxOverlays: GfxOverlay[];
  sceneMedia: BRoll[];
  hasAssEvents: boolean;
  fontsDir?: string;
  maskFiles?: Map<FxMask, string>;
  prores: boolean;
  out: string;
}

/** Alpha-only overlay export: captions, plain graphics, ASS layers, vector sequences and scene media on RGBA. */
export function alphaOverlayArgs(o: AlphaOverlayOptions): { args: string[]; graph?: string } {
  const { tl, placed, media, frames, W, H, gfxOverlays, sceneMedia, hasAssEvents, fontsDir, maskFiles, prores, out } = o;
  const fps = tl.settings.fps;
  const dur = frames / fps;
  const codec = prores
    ? ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le']
    : ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '30'];
  const fd = fontsDir ? `:fontsdir=${fontsDir}` : '';

  const ordered = [
    ...sceneMedia.map((b, bi) => ({ kind: 'media' as const, z: b.z ?? 0, order: bi, b, bi })),
    ...gfxOverlays.map((layer, gi) => ({ kind: 'gfx' as const, z: layer.z ?? 10, order: sceneMedia.length + gi, layer, gi })),
  ].sort((a, b) => a.z - b.z || a.order - b.order);

  if (!ordered.length) {
    return {
      args: [
        '-f', 'lavfi', '-i', `color=c=black@0.0:s=${W}x${H}:r=${fps}:d=${n3(dur + 0.1)},format=rgba`,
        ...(hasAssEvents ? ['-vf', `subtitles=filename=gfx.ass${fd}:alpha=1`] : []),
        '-frames:v', String(frames), '-r', String(fps), ...codec, out,
      ],
    };
  }

  const inputs: string[] = [];
  const g: string[] = [`color=c=black@0.0:s=${W}x${H}:r=${fps}:d=${n3(dur + 0.5)},format=rgba[base]`];
  let cur = 'base';
  let k = 0;

  for (const item of ordered) {
    if (item.kind === 'media') {
      const { b, bi } = item;
      const T = resolveRef(placed, b.ref);
      if (T === undefined) continue;
      const s = Math.max(T, 0);
      const e = Math.min(T + b.d, dur);
      if (e - s < 1 / fps) continue;
      const m = media[b.src];
      if (!m) continue;
      const len = e - s;
      const lFrames = Math.round(len * fps);
      if (m.kind === 'image') inputs.push('-loop', '1', '-framerate', String(fps), '-t', n3(len + 0.5), '-i', m.path);
      else inputs.push('-ss', n3(b.in + (s - T)), '-t', n3(len + 0.5), '-i', m.path);
      const overlayFx = compileOverlayFx(b.fx, W, H, fps, lFrames, `ab${bi}`, s - T, maskFiles);
      const sw = b.scene && even(W * b.scene.w), sh = b.scene && even(H * b.scene.h);
      const rad = b.scene?.radius && sw && sh ? Math.min(Math.round(b.scene.radius), Math.floor(Math.min(sw, sh) / 2)) : 0;
      const sc = b.scene?.crop;
      const cropF = sc ? `crop=w='max(2,trunc(iw*${n3(sc.w)}/2)*2)':h='max(2,trunc(ih*${n3(sc.h)}/2)*2)':x='max(0,min(iw-ow,trunc(iw*${n3(sc.x)}-ow/2)))':y='max(0,min(ih-oh,trunc(ih*${n3(sc.y)}-oh/2)))'` : undefined;
      const sceneFit = sw && sh ? [
        ...(cropF ? [cropF] : []),
        b.scene?.fit === 'cover'
          ? `scale=${sw}:${sh}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos,crop=${sw}:${sh}`
          : `scale=${sw}:${sh}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`,
        ...(rad > 0 ? [`format=yuva420p,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip(${rad}+0.5-hypot(max(${rad}-min(X,W-1-X),0),max(${rad}-min(Y,H-1-Y),0)),0,1)'`] : []),
        `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black@0`,
        'setsar=1',
      ] : undefined;
      const camera = b.scene?.camera && transformFilter(b.scene.camera, W, H, fps, 'black', s - T, true);
      const chain = [
        'setpts=PTS-STARTPTS',
        `fps=${fps}`,
        'format=yuva420p',
        ...(sceneFit ?? [fitChain(b.fit, W, H, 0.5, 0.5, 'black@0', `ab${bi}`)]),
        ...(overlayFx ? [overlayFx] : []),
        ...(camera ? [camera] : []),
        'format=rgba',
        'tpad=stop_mode=clone:stop_duration=1',
        `trim=end_frame=${lFrames}`,
        `setpts=PTS-STARTPTS+${n3(s)}/TB`,
      ].join(',');
      g.push(`[${k}:v]${chain}[ab${bi}]`);
      g.push(`[${cur}][ab${bi}]overlay=eof_action=pass:format=rgb:enable='between(t,${n3(s)},${n3(s + len)})'[ao${bi}]`);
      cur = `ao${bi}`;
      k++;
    } else {
      const { layer, gi } = item;
      if (layer.seq) {
        const first = Math.round(layer.at * fps);
        const sF = Math.max(first, 0);
        const nF = Math.min(first + Math.round(layer.d * fps), frames) - sF;
        if (nF < 1) continue;
        inputs.push('-framerate', String(fps), '-start_number', String(sF - first), '-i', path.join(layer.seq.replace(/%/g, '%%'), '%05d.png'));
        g.push(`[${k}:v]setpts=PTS-STARTPTS,format=rgba,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${nF},setpts=PTS-STARTPTS+${n3(sF / fps)}/TB[agfx${gi}]`);
        const on = `enable='between(t,${n3((sF - 0.5) / fps)},${n3((sF + nF - 0.5) / fps)})'`;
        g.push(`[${cur}][agfx${gi}]overlay=eof_action=pass:format=rgb:${on}[agc${gi}]`);
        cur = `agc${gi}`;
        k++;
        continue;
      }
      const s = Math.max(layer.at, 0);
      const e = Math.min(layer.at + layer.d, dur);
      if (e - s < 1 / fps) continue;
      const len = e - s;
      const lFrames = Math.round(len * fps);
      const offset = s - layer.at;
      const fx = compileOverlayFx(layer.fx, W, H, fps, lFrames, `ag${gi}`, offset, maskFiles);
      const camera = layer.camera && transformFilter(layer.camera, W, H, fps, 'black', offset, true);
      const chain = [
        `color=c=black@0.0:s=${W}x${H}:r=${fps}:d=${n3(len + 0.5)}`,
        'format=rgba',
        `setpts=PTS-STARTPTS+${n3(offset)}/TB`,
        `subtitles=filename=${layer.file}${fd}:alpha=1`,
        'setpts=PTS-STARTPTS',
        ...(fx ? [fx] : []),
        ...(camera ? [camera] : []),
        'format=rgba',
        'tpad=stop_mode=clone:stop_duration=1',
        `trim=end_frame=${lFrames}`,
        `setpts=PTS-STARTPTS+${n3(s)}/TB`,
      ].join(',');
      g.push(`${chain}[agfx${gi}]`);
      g.push(`[${cur}][agfx${gi}]overlay=eof_action=pass:format=rgb:enable='between(t,${n3(s)},${n3(s + len)})'[agc${gi}]`);
      cur = `agc${gi}`;
    }
  }

  if (hasAssEvents) {
    g.push(`color=c=black@0.0:s=${W}x${H}:r=${fps}:d=${n3(dur + 0.5)},format=rgba,subtitles=filename=gfx.ass${fd}:alpha=1[ass_top]`);
    g.push(`[${cur}][ass_top]overlay=eof_action=pass:format=rgb[vout]`);
  } else {
    g.push(`[${cur}]null[vout]`);
  }
  const graph = g.join(';');
  return {
    graph,
    args: [...inputs, '-filter_complex', graph, '-map', '[vout]', '-frames:v', String(frames), '-r', String(fps), ...codec, out],
  };
}

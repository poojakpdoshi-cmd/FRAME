/**
 * Phase 18 Closure (10A): alpha-only overlay export of modern VisualScene compositions.
 * Verifies:
 *  - Modern VisualScene vector shapes/paths, ASS text layers, scene media layers, legacy gfx fx, and canvas
 *    captions composite into a true transparent RGBA/YUVA overlay (transparent background + crisp opaque alpha).
 *  - Footage-dependent effects (backdrop blur, non-normal blend modes, behind-subject mattes, cameraTarget:"all")
 *    are refused explicitly by scene/layer/reason instead of falling back silently or downgrading to legacy graphics.
 *  - Cutaway B-roll (not part of a VisualScene) is omitted cleanly with an explicit note.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { ffmpeg, ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';
import { canvasModule } from '../packages/motion/src/vector.ts';

const W = 270, H = 480;
async function rgba(file: string, t: number) {
  const b = await runBinary((await ffmpegInfo()).ffmpeg, [
    '-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1',
    '-vf', `scale=${W}:${H}:flags=neighbor`, '-pix_fmt', 'rgba', '-f', 'rawvideo', '-',
  ], { maxBytes: W * H * 4 + 16 });
  return new Uint8Array(b.buffer, b.byteOffset, W * H * 4);
}
function boxStats(px: Uint8Array, x0: number, x1: number, y0: number, y1: number) {
  let n = 0, sumA = 0, maxA = 0, lit = 0, red = 0, blue = 0;
  for (let y = Math.floor(y0 * H); y < Math.floor(y1 * H); y++) {
    for (let x = Math.floor(x0 * W); x < Math.floor(x1 * W); x++) {
      const i = (y * W + x) * 4;
      const r = px[i]!, g = px[i + 1]!, b = px[i + 2]!, a = px[i + 3]!;
      n++; sumA += a;
      if (a > maxA) maxA = a;
      if (a > 180) {
        lit++;
        if (r > 180 && g < 80 && b < 80) red++;
        if (b > 180 && r < 80 && g < 90) blue++;
      }
    }
  }
  return { meanA: sumA / Math.max(1, n), maxA, litFrac: lit / Math.max(1, n), redFrac: red / Math.max(1, n), blueFrac: blue / Math.max(1, n) };
}

test('alpha export: modern VisualScene (paths, ASS text, media overlay, canvas captions) preserves RGBA and transparency', { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-alpha-scene-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal', mediaRoots: [dir] };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x101820:s=540x960:r=30:d=3', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    const badge = path.join(dir, 'badge.png');
    const { createCanvas } = canvasModule();
    const cv = createCanvas(200, 200);
    const c2d = cv.getContext('2d');
    c2d.fillStyle = '#0044FF';
    c2d.fillRect(0, 0, 200, 200);
    await writeFile(badge, cv.encodeSync('png'));
    await api.importMedia(ctx, { paths: [src, badge] });

    const tf = path.join(dir, 'w.json');
    await writeFile(tf, JSON.stringify({ words: [{ w: 'ALPHA', s: 0.4, e: 1.4 }, { w: 'WORKS', s: 1.5, e: 2.5 }] }));
    await api.transcribe(ctx, { asset: 'v1', file: tf });

    // Scene with vector path card, scene image overlay, and ASS text layer, plus canvas captions and legacy gfx fx.
    const sceneSpec = {
      v: 1, at: 0.2, duration: 2.4, ratio: '9:16',
      styles: [{ id: 'hd', color: '#FFFFFF', font: 'bold', size: 54 }],
      layers: [
        { id: 'card', kind: 'rrect', x: 0.28, y: 0.22, w: 0.28, h: 0.14, fill: '#FF2020', radius: 14 },
        { id: 'pic', kind: 'image', asset: 'i1', x: 0.72, y: 0.22, w: 0.24, h: 0.135, fit: 'cover' },
        { id: 'lbl', kind: 'text', text: 'LIVE', style: 'hd', x: 0.5, y: 0.42, w: 0.5, h: 0.1, overlap: true },
      ],
    };
    const gEdit = await api.edit(ctx, {
      ratio: '9:16',
      ops: [
        { op: 'add', src: 'v1', in: 0, out: 3 },
        { op: 'captions', style: 'boxed', engine: 'canvas', motion: 'pop' },
        { op: 'gfx', preset: 'badge', at: 0.2, d: 1.8, props: { text: 'NEW' } },
        { op: 'scene', spec: sceneSpec },
      ],
    } as never) as { ids: string[] };
    const gfxId = gEdit.ids.find((x) => x.startsWith('g'))!;
    await api.edit(ctx, { ops: [{ op: 'fx', kind: 'kf', clip: gfxId, keys: [{ t: 0, o: 0.9 }, { t: 1.5, o: 0.9 }] }] });

    const ov = await api.render(ctx, { preview: true, alpha: true, wait: 300 }) as any;
    assert.equal(ov.state, 'done', JSON.stringify(ov));
    assert.ok(!ov.notes?.some((n: string) => /legacy graphics/.test(n)), `no legacy fallback: ${JSON.stringify(ov.notes)}`);

    const outFile = path.join(dir, String(ov.out));
    const px = await rgba(outFile, 1.0);
    // Untouched corner must stay transparent (alpha ~ 0).
    const corner = boxStats(px, 0.02, 0.10, 0.02, 0.08);
    assert.ok(corner.maxA < 8, `transparent corner stayed transparent: ${JSON.stringify(corner)}`);
    // Red vector path card (center x=0.28, y=0.22) is opaque and red.
    const card = boxStats(px, 0.20, 0.36, 0.17, 0.27);
    assert.ok(card.redFrac > 0.7 && card.meanA > 200, `vector card opaque red: ${JSON.stringify(card)}`);
    // Blue image overlay (center x=0.72, y=0.22) is opaque and blue.
    const pic = boxStats(px, 0.65, 0.79, 0.18, 0.26);
    assert.ok(pic.blueFrac > 0.7 && pic.meanA > 200, `scene media overlay opaque blue: ${JSON.stringify(pic)}`);
    // ASS text layer ("LIVE" around y=0.42) and canvas captions (lower region y=0.62..0.82) present in alpha.
    const lbl = boxStats(px, 0.35, 0.65, 0.38, 0.46);
    assert.ok(lbl.litFrac > 0.02, `ASS scene text lit in alpha: ${JSON.stringify(lbl)}`);
    const cap = boxStats(px, 0.25, 0.75, 0.62, 0.84);
    assert.ok(cap.litFrac > 0.02, `canvas captions lit in alpha: ${JSON.stringify(cap)}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('alpha export: rejects footage-dependent effects explicitly (backdrop, behind, blend, cameraTarget:"all") and notes omitted cutaway B-roll', { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-alpha-refuse-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal', mediaRoots: [dir] };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x222222:s=360x640:r=30:d=3', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });

    const expectAlphaError = async (pattern: RegExp) => {
      const r = await api.render(ctx, { alpha: true, wait: 120 }) as { state: string; err?: { code: string; msg: string } };
      assert.equal(r.state, 'error', JSON.stringify(r));
      assert.equal(r.err?.code, 'E_INPUT', JSON.stringify(r));
      assert.match(r.err?.msg ?? '', pattern);
    };

    await api.edit(ctx, { ratio: '9:16', ops: [{ op: 'add', src: 'v1', in: 0, out: 2 }] });

    // 1. backdrop blur refused with scene and layer name
    await api.edit(ctx, { ops: [{ op: 'scene', spec: { v: 1, at: 0.1, duration: 1.5, layers: [{ id: 'glass', kind: 'rrect', x: 0.5, y: 0.5, w: 0.6, h: 0.2, fill: '#ffffff44', backdrop: { blur: 16 } }] } }] } as never);
    await expectAlphaError(/backdrop blur/i);

    // 2. behind:true refused
    await api.edit(ctx, { undo: 1 });
    await api.edit(ctx, { ops: [{ op: 'scene', spec: { v: 1, at: 0.1, duration: 1.5, behind: true, layers: [{ id: 'fg', kind: 'text', text: 'HI', x: 0.5, y: 0.5, w: 0.6, h: 0.2 }] } }] } as never);
    await expectAlphaError(/behind:true/i);

    // 3. blend mode against footage refused
    await api.edit(ctx, { undo: 1 });
    await api.edit(ctx, { ops: [{ op: 'scene', spec: { v: 1, at: 0.1, duration: 1.5, layers: [{ id: 'scr', kind: 'rect', x: 0.5, y: 0.5, w: 0.4, h: 0.2, fill: '#ffffff', blend: 'screen' }] } }] } as never);
    await expectAlphaError(/blend mode "screen"/i);

    // 4. cameraTarget:"all" refused
    await api.edit(ctx, { undo: 1 });
    await api.edit(ctx, { ops: [{ op: 'scene', spec: { v: 1, at: 0.1, duration: 1.5, cameraTarget: 'all', camera: [{ t: 0, s: 1 }, { t: 1, s: 1.1 }], layers: [{ id: 't', kind: 'text', text: 'CAM', x: 0.5, y: 0.5, w: 0.5, h: 0.2 }] } }] } as never);
    await expectAlphaError(/cameraTarget:"all"/i);

    // 5. Cutaway B-roll omitted explicitly in notes
    await api.edit(ctx, { undo: 1 });
    await api.edit(ctx, { ops: [{ op: 'broll', src: 'v1', at: 0, in: 0, d: 1 }, { op: 'gfx', preset: 'title', at: 0.2, d: 1, props: { text: 'TITLE' } }] } as never);
    const ok = await api.render(ctx, { preview: true, alpha: true, wait: 120 }) as any;
    assert.equal(ok.state, 'done', JSON.stringify(ok));
    assert.ok(ok.notes?.some((n: string) => /cutaway B-roll/i.test(n)), JSON.stringify(ok.notes));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

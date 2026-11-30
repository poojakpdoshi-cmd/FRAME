/**
 * Phase 16 unit and integration tests for media subsystem:
 * beatGrid BPM detection, CDP browser capture (regions/highlightBox/redact/sign-in gate),
 * fuzzy library search & locateInLibrary, orientation-aware acquire verification, and reference palette extraction.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beatGrid } from '../src/sync.ts';
import { browserCapability, captureUrl } from '../src/capture.ts';
import { describeAsset, locateInLibrary, search, type LibraryEntry } from '../src/library.ts';
import { extractReferencePalette } from '../src/style.ts';
import { ffmpeg, ffmpegInfo } from '../src/ffmpeg.ts';
import { verifyAcquired } from '../../engine/src/acquire.ts';

test('beatGrid detects tempo (~120 BPM) and periodic beats on synthetic click track', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-beat-'));
  try {
    const ff = (await ffmpegInfo()).ffmpeg;
    const wav = path.join(dir, 'click120.wav');
    // Generate crisp 0.04s click pulses every 0.5s (120 BPM) for 8s
    await ffmpeg({ args: ['-f', 'lavfi', '-i', "aevalsrc=if(lt(mod(t\\,0.5)\\,0.04)\\,0.8*sin(2*PI*900*t)\\,0):s=16000:d=8", wav] });
    const grid = await beatGrid(ff, wav, 8);
    assert.ok(Math.abs(grid.bpm - 120) <= 4, `expected ~120 BPM, got ${grid.bpm}`);
    assert.ok(grid.beats.length >= 12);
    assert.ok(grid.downbeats.length >= 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('library search supports Damerau-Levenshtein<=1 fuzzy matching and locateInLibrary returns regions/markers', () => {
  const entries: LibraryEntry[] = [
    {
      id: 'L1',
      kind: 'image',
      file: '/tmp/stitch-dashboard.png',
      sha256: 'abc',
      bytes: 12345,
      provenance: 'screen-capture',
      added: '2026-11-30T00:00:00Z',
      title: 'Stitch Dashboard Overview',
      tags: ['stitch', 'analytics', 'dashboard'],
      licence: { id: 'screen-capture', source: 'local', verified: false, status: 'declared' },
      genuine: true,
      regions: [{ text: 'Deployment Pipeline Panel', role: 'section', box: { x: 0.4, y: 0.3, w: 0.5, h: 0.25 } }],
      markers: [{ t: 2.5, label: 'Export Trigger' }],
    },
  ];
  const fuzzyHits = search(entries, 'dashborad'); // transposition of "dashboard"
  assert.equal(fuzzyHits.length, 1);
  assert.equal(fuzzyHits[0]!.id, 'L1');
  const loc = locateInLibrary(entries, 'deployment pipeline');
  assert.equal(loc.length, 1);
  assert.equal(loc[0]!.kind, 'region');
  assert.deepEqual(loc[0]!.box, { x: 0.4, y: 0.3, w: 0.5, h: 0.25 });
});

test('verifyAcquired uses orientation-aware resolution floor and rejects portrait captures only below 270x480', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-orient-'));
  try {
    const ff = (await ffmpegInfo()).ffmpeg;
    const mobileOk = path.join(dir, 'mobile.png');
    const tinyBad = path.join(dir, 'tiny.png');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc=s=390x844:d=1', '-frames:v', '1', mobileOk] });
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc=s=200x400:d=1', '-frames:v', '1', tinyBad] });
    const okMeta = await describeAsset(mobileOk, {}, 'mobile');
    const badMeta = await describeAsset(tinyBad, {}, 'tiny');
    const rejOk = await verifyAcquired(ff, mobileOk, [], okMeta);
    assert.deepEqual(rejOk, [], '390x844 mobile viewport passes orientation-aware LIMITS');
    const rejBad = await verifyAcquired(ff, tinyBad, [], badMeta);
    assert.ok(rejBad.some((w) => /too small/.test(w)), JSON.stringify(rejBad));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('extractReferencePalette extracts dominant colours and accent swatch from synthetic video', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-pal-'));
  try {
    const mp4 = path.join(dir, 'ref.mp4');
    // Dark navy base with vivid orange rectangle so k-means extracts distinct dark & accent tones
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=#0F172A:s=160x90:r=10:d=2', '-vf', 'drawbox=x=40:y=20:w=80:h=50:color=#F97316:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', mp4] });
    const pal = await extractReferencePalette(mp4, 4);
    assert.ok(pal && pal.colors.length >= 2, JSON.stringify(pal));
    assert.ok(pal.accent && /^#[0-9a-f]{6}$/i.test(pal.accent));
    assert.ok(pal.dark && /^#[0-9a-f]{6}$/i.test(pal.dark));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('captureUrl (CDP/Playwright) captures regions, unbaked highlightBox, redact, and blocks sign-in gates', async (t) => {
  const cap = await browserCapability();
  if (!cap.available) { t.skip(cap.why); return; }

  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    if (req.url === '/login') {
      res.end('<!doctype html><title>Sign in</title><form><input type="email"/><input type="password"/><button>Sign in</button></form>');
      return;
    }
    res.end(`<!doctype html><html><head><title>Stitch Studio</title></head><body style="margin:0;padding:24px;background:#101828;color:#f8fafc;font-family:sans-serif">
      <h1>Stitch Workspace</h1>
      <div id="secret" style="margin:8px 0">tok_secret_12345</div>
      <section id="hero" aria-label="Skill Editor"><h2>Build reusable workflow skills</h2><button id="runBtn">Deploy Skill</button></section>
    </body></html>`);
  });
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', () => res()));
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-cap-'));
  try {
    const port = (srv.address() as { port: number }).port;
    const outPng = path.join(dir, 'shot.png');
    const c = await captureUrl(`http://127.0.0.1:${port}/`, outPng, {
      hosts: ['127.0.0.1'],
      highlight: '#runBtn',
      redact: ['#secret'],
    });
    assert.ok((await stat(outPng)).size > 1000);
    assert.equal(c.annotated, false, 'clean screenshot has annotated:false unless bakeHighlight is requested');
    assert.ok(c.highlightBox && c.highlightBox.w > 0 && c.highlightBox.h > 0);
    assert.ok((c.regions?.length ?? 0) >= 1, 'DOM regions captured');
    assert.ok(!c.text.includes('tok_secret_12345'), 'redacted content removed from extracted page text');

    await assert.rejects(
      () => captureUrl(`http://127.0.0.1:${port}/login`, path.join(dir, 'login.png'), { hosts: ['127.0.0.1'] }),
      /sign-in|password/i,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
    await new Promise<void>((res) => srv.close(() => res()));
  }
});

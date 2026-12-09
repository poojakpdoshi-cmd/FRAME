/**
 * Semantic demonstration briefs (audit #3/#24) end to end on a loopback page: semantic targets (role + accessible
 * name, visible text), verified states, a capture choreographed to the speech, the presentation beat with clicks at
 * the measured element centres, redaction in EVERY recorded frame, provenance, and refusal of unverified or
 * unauthorized briefs. The banner the click produces must appear in the ENCODED preview only after its spoken step.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { produce } from '../packages/engine/src/production.ts';
import { ffmpeg, ffmpegInfo } from '../packages/media/src/ffmpeg.ts';
import { runBinary } from '../packages/media/src/exec.ts';
import { browserCapability } from '../packages/media/src/capture.ts';
import { timelineWords } from '../packages/core/src/index.ts';

const PAGE = `<!doctype html><html><body style="margin:0;font:24px sans-serif;background:#f8fafc">
<div style="padding:40px"><h1>Reports</h1>
<div class="acct" style="background:#ff0000;color:#fff;width:400px;height:80px">ACCT-998877</div>
<label for="email">Email</label><br><input id="email" type="email" required style="font-size:24px;width:400px"><br><br>
<button id="go" style="font-size:28px;padding:16px 32px">Export report</button>
<div id="out" style="display:none;margin-top:30px;background:#00c853;color:#fff;width:600px;height:160px">Report ready</div></div>
<script>document.getElementById('go').onclick=()=>{ if(document.getElementById('email').checkValidity()) document.getElementById('out').style.display='block'; };</script>
</body></html>`;

const W = 270, H = 480;
async function rgb(file: string, t: number) {
  const b = await runBinary((await ffmpegInfo()).ffmpeg, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${W}:${H}:flags=neighbor,format=rgb24`, '-f', 'rawvideo', '-'], { maxBytes: W * H * 3 + 16 });
  return new Uint8Array(b.buffer, b.byteOffset, W * H * 3);
}
const share = (px: Uint8Array, f: (r: number, g: number, b: number) => boolean) => { let n = 0; for (let i = 0; i < px.length / 3; i++) if (f(px[i * 3]!, px[i * 3 + 1]!, px[i * 3 + 2]!)) n++; return n / (px.length / 3); };
const green = (r: number, g: number, b: number) => g > 160 && r < 90 && b < 140;
const red = (r: number, g: number, b: number) => r > 200 && g < 70 && b < 70;

const t = (s: string, t0: number) => s.split(' ').map((w, i) => ({ w, s: t0 + i * 0.35, e: t0 + i * 0.35 + 0.3 }));
const words = [...t('Here is how exporting works.', 0.3), ...t('First type your email in the box.', 2.5), ...t('Then press export and wait.', 5.6), ...t('That is all it takes.', 8.6)];

test('demo brief: verified, speech-choreographed capture presented as a ui beat', { timeout: 900_000 }, async (tt) => {
  const browser = await browserCapability();
  if (process.env.FRAME_REQUIRE_BROWSER === '1') assert.ok(browser.available, browser.why);
  if (!browser.available) { tt.skip(browser.why); return; }
  const srv = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`;
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-demo-'));
  const prev = process.env.FRAME_MODELS; process.env.FRAME_MODELS = path.join(dir, 'none');
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const src = path.join(dir, 'v.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'color=c=0x202020:s=720x1280:r=30:d=11', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=11', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src] });
    await api.importMedia(ctx, { paths: [src] });
    const tf = path.join(dir, 'w.json'); await writeFile(tf, JSON.stringify({ words })); await api.transcribe(ctx, { asset: 'v1', file: tf });
    await produce(ctx, { action: 'start', id: 'p', asset: 'v1', genre: 'product', constraints: { ratio: '9:16', captions: false, graphics: false, capture: { hosts: ['127.0.0.1'], redact: ['.acct'] } } as never, until: 'roughcut' });

    const brief = { schema: 'frame.demo/1', url, title: 'Export a report', focus: 'none', steps: [
      { do: 'type', target: { role: 'textbox', text: 'Email' }, value: 'me@example.com', expect: { selector: '#email:valid' }, say: '@type your email', callout: 'Your email' },
      { do: 'click', target: { text: 'Export report' }, expect: { text: 'Report ready' }, say: '@press export', callout: 'Export' },
    ] };
    // Unauthorized host and an unreachable state are refused; nothing enters the library.
    await assert.rejects(produce(ctx, { action: 'demo', id: 'p', demo: { ...brief, url: 'https://example.com/' } } as never), /not authorized|E_SECURITY|host/i);
    const bad = await produce(ctx, { action: 'demo', id: 'p', demo: { ...brief, steps: [brief.steps[0], { ...brief.steps[1], expect: { text: 'Never shown' } }] } } as never) as any;
    assert.equal(bad.ok, 0); assert.match(bad.rejected.join(' '), /did not reach .*Never shown/);
    assert.equal((await api.readLibrary(await api.openProject(dir, false))).entries.length, 0);

    const r = await produce(ctx, { action: 'demo', id: 'p', demo: brief, until: 'preview' } as never) as any;
    assert.notEqual(r.ok, 0, JSON.stringify(r).slice(0, 400));
    const lib = (await api.readLibrary(await api.openProject(dir, false))).entries;
    assert.equal(lib.length, 1);
    const e = lib[0] as any;
    assert.equal(e.provenance, 'screen-capture'); assert.equal(e.genuine, true); assert.equal(e.acquisition.source, url);
    assert.ok(e.acquisition.steps.slice(1).every((x: any) => x.found && x.verified), JSON.stringify(e.acquisition.steps));
    // Redaction in every recorded frame: the red account box never appears.
    for (const ft of [0.1, 1.5, 3.5]) assert.equal(share(await rgb(e.file, ft), red), 0, `redacted at ${ft} s`);

    const dirn = (await produce(ctx, { action: 'status', id: 'p', section: 'direction' }) as any);
    const res = dirn.results.find((x: any) => String(x.id).startsWith('demo-'));
    assert.ok(res?.ok, JSON.stringify(dirn.results));
    const tl = await (await api.openProject(dir, false)).timeline();
    const sc = (tl.scenes ?? []).find((s) => s.spec.layers.some((l) => l.id === 'cursor'));
    assert.ok(sc, 'a ui_demo composition with a cursor');
    // Spoken times on the EDITED timeline (pauses were removed by the rough cut).
    const tw = timelineWords(tl, { v1: words });
    const tType = tw.find((w) => w.w === 'type')!.s, tExport = tw.find((w) => w.w === 'press')!.s;
    const at = sc!.spec.at as number;
    assert.ok(Math.abs(at - (tType - 0.8)) < 0.06, `scene starts lead before the first spoken step: ${at}`);
    const prevFile = path.join(dir, 'renders', 'p-preview.mp4');
    const before = share(await rgb(prevFile, tExport - 0.4), green), after = share(await rgb(prevFile, tExport + 0.7), green);
    assert.ok(before < 0.002, `the banner is not shown before "press export" is spoken: ${before}`);
    assert.ok(after > 0.01, `the banner the click produced is shown after it: ${after}`);
  } finally {
    srv.close();
    if (prev === undefined) delete process.env.FRAME_MODELS; else process.env.FRAME_MODELS = prev;
    if (process.env.FRAME_KEEP_TEST_DIR) console.log('DIR', dir); else await rm(dir, { recursive: true, force: true });
  }
});

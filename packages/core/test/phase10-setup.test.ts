import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
/** A fake fetch that honours Range and can drop the connection after `cut` bytes once. */
function fakeFetch(body: Buffer, opts: { cut?: number; status?: number } = {}) {
  let cutOnce = opts.cut;
  return (async (_url: string, init?: { headers?: Record<string, string> }) => {
    if (opts.status) return new Response('nope', { status: opts.status });
    const m = /bytes=(\d+)-/.exec(init?.headers?.Range ?? '');
    const from = m ? Number(m[1]) : 0;
    let chunk = body.subarray(from);
    if (cutOnce !== undefined) { chunk = chunk.subarray(0, cutOnce); cutOnce = undefined; }
    return new Response(chunk, { status: m ? 206 : 200 });
  }) as unknown as typeof fetch;
}

test('downloads resume, verify and place atomically; bad checksums are discarded', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'frame-home-'));
  const prev = process.env.FRAME_HOME; process.env.FRAME_HOME = home;
  try {
    const { download } = await import('../../engine/src/setup.ts');
    const body = Buffer.from('x'.repeat(5000) + 'y'.repeat(5000));
    const d = { url: 'https://example.invalid/files/model.bin', bytes: body.length, sha256: sha(body), licence: 'MIT', source: 'test', dest: 'speech' };
    // First attempt is cut after 4000 bytes: incomplete, kept as .part, reported as resumable.
    await assert.rejects(download(d, { fetchImpl: fakeFetch(body, { cut: 4000 }) }), /incomplete; run again to resume/);
    assert.ok(existsSync(path.join(home, 'speech', 'model.bin.part')));
    // Second attempt resumes with a Range request and verifies the whole file.
    const f = await download(d, { fetchImpl: fakeFetch(body) });
    assert.equal(sha(readFileSync(f)), d.sha256);
    assert.ok(!existsSync(`${f}.part`));
    // Already present and verified: no network at all.
    assert.equal(await download(d, { fetchImpl: (() => { throw new Error('network used'); }) as never }), f);
    // Wrong checksum: discarded, nothing placed.
    const bad = { ...d, url: 'https://example.invalid/files/other.bin', sha256: '0'.repeat(64) };
    await assert.rejects(download(bad, { fetchImpl: fakeFetch(body) }), /does not match the pinned/);
    assert.ok(!existsSync(path.join(home, 'speech', 'other.bin')) && !existsSync(path.join(home, 'speech', 'other.bin.part')));
    await assert.rejects(download({ ...d, url: 'https://example.invalid/files/x.bin' }, { fetchImpl: fakeFetch(body, { status: 404 }) }), /HTTP 404/);
  } finally { if (prev === undefined) delete process.env.FRAME_HOME; else process.env.FRAME_HOME = prev; rmSync(home, { recursive: true, force: true }); }
});

test('archives are extracted and every expected file is verified', { skip: spawnSync('tar', ['--version']).status !== 0 ? 'tar not available' : false }, async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'frame-home-')), src = mkdtempSync(path.join(tmpdir(), 'frame-src-'));
  const prev = process.env.FRAME_HOME; process.env.FRAME_HOME = home;
  try {
    mkdirSync(path.join(src, 'pkg')); const content = Buffer.from('model weights');
    writeFileSync(path.join(src, 'pkg', 'w.onnx'), content);
    const arch = path.join(src, 'pkg.tar.bz2');
    if (spawnSync('tar', ['-cjf', arch, '-C', src, 'pkg']).status !== 0) return; // no bzip2 support here
    const body = readFileSync(arch);
    const setup = await import('../../engine/src/setup.ts');
    const d = { url: 'https://example.invalid/pkg.tar.bz2', bytes: body.length, licence: 'MIT', source: 'test', dest: 'speech', extract: 'tar.bz2' as const, files: [{ path: 'pkg/w.onnx', bytes: content.length, sha256: sha(content) }] };
    const f = await setup.download(d, { fetchImpl: fakeFetch(body) });
    await setup.extract(f, d);
    assert.ok(existsSync(path.join(home, 'speech', 'pkg', 'w.onnx')) && !existsSync(f), 'extracted, verified, archive removed');
    // A tampered file inside the archive is rejected.
    const f2 = await setup.download({ ...d, url: 'https://example.invalid/pkg2.tar.bz2' }, { fetchImpl: fakeFetch(body) });
    await assert.rejects(setup.extract(f2, { ...d, files: [{ path: 'pkg/w.onnx', bytes: 1, sha256: '1'.repeat(64) }] }), /checksum mismatch after extraction/);
    assert.ok(!readdirSync(path.join(home, 'speech')).some((n: string) => n.startsWith('.staging')), 'staging removed');
  } finally { if (prev === undefined) delete process.env.FRAME_HOME; else process.env.FRAME_HOME = prev; rmSync(home, { recursive: true, force: true }); rmSync(src, { recursive: true, force: true }); }
});

test('readiness: detection needs no network; missing speech degrades only speech; FRAME-home engines are found', async () => {
  const home = mkdtempSync(path.join(tmpdir(), 'frame-home-'));
  const saved = { FRAME_HOME: process.env.FRAME_HOME, FRAME_WHISPER_CPP: process.env.FRAME_WHISPER_CPP, TMEP_WHISPER_CPP: process.env.TMEP_WHISPER_CPP, FRAME_SHERPA_MODEL: process.env.FRAME_SHERPA_MODEL, FRAME_MODELS: process.env.FRAME_MODELS };
  process.env.FRAME_HOME = home; delete process.env.FRAME_WHISPER_CPP; delete process.env.TMEP_WHISPER_CPP; delete process.env.FRAME_SHERPA_MODEL; delete process.env.FRAME_MODELS;
  const realFetch = globalThis.fetch; globalThis.fetch = (() => { throw new Error('detection must not use the network'); }) as never;
  try {
    const { plan } = await import('../../engine/src/setup.ts');
    const p = await plan();
    const c = (id: string) => p.components.find((x) => x.id === id)!;
    assert.equal(c('vision-models').installed, false);
    assert.ok(c('vision-models').downloads!.every((d) => d.sha256 && d.bytes > 0), 'vision downloads are pinned');
    assert.ok(p.components.filter((x) => x.group === 'speech').every((x) => x.required === false), 'speech is optional');
    if (!p.ready.speech) assert.ok(p.next.some((n) => /setup --only|subtitles/.test(n)) && p.degraded.some((d) => /speech|cuts, captions/.test(d)));
    for (const x of p.components) assert.ok(x.installed || x.downloads?.length || x.manual?.length || x.group === 'acceleration', `${x.id} has a remedy`);
    // An engine placed in FRAME's home by setup is discovered without PATH changes.
    const bin = path.join(home, 'bin', 'whisper', 'Release'); mkdirSync(bin, { recursive: true });
    const exe = path.join(bin, process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'); writeFileSync(exe, '');
    mkdirSync(path.join(home, 'speech'), { recursive: true }); writeFileSync(path.join(home, 'speech', 'ggml-small.bin'), 'lmgg');
    const { findWhisperCpp, resolveGgmlModel } = await import('../../speech/src/engines.ts');
    assert.equal(await findWhisperCpp(), exe);
    assert.equal(await resolveGgmlModel(), path.join(home, 'speech', 'ggml-small.bin'), 'default model falls back to the installed small model');
    const p2 = await plan(['speech']);
    assert.ok(p2.components.find((x) => x.id === 'whisper.cpp')!.installed && p2.ready.speech === true);
  } finally {
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(home, { recursive: true, force: true });
  }
});

test('Python workers avoid Unix-only modules without a guard (they must start on Windows)', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['packages/speech/py/sherpa_asr.py', 'packages/media/py/semantic.py']) {
    const src = readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8');
    for (const mod of ['resource', 'fcntl', 'pwd', 'grp', 'termios']) {
      const bare = new RegExp(`^import ${mod}\\b`, 'm');
      assert.ok(!bare.test(src), `${f}: unguarded "import ${mod}" breaks Windows`);
    }
  }
});

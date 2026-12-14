#!/usr/bin/env node
/**
 * Runs `node --test` with the temp folder (TEMP, TMP, TMPDIR) pointed at a folder of this run's own, and removes that
 * folder when the run ends. Tests and the browsers, ffmpeg and child processes they start all write their scratch there,
 * so a test that forgets to clean up can no longer fill the disk: 488 frame-* folders (3.8 GB) had piled up in the
 * system temp folder over many runs, and a run left about 78 more.
 *
 * Usage: node tests/run.mjs <test globs...>
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const base = os.tmpdir();
const PREFIX = 'frame-testrun-';

// A run that was killed (Ctrl+C twice, a closed terminal) cannot clean up after itself: remove such folders once they
// are 6 hours old, which no test run lasts.
for (const name of readdirSync(base)) {
  if (!name.startsWith(PREFIX)) continue;
  const dir = path.join(base, name);
  try {
    if (Date.now() - statSync(dir).mtimeMs > 6 * 3600_000) rmSync(dir, { recursive: true, force: true });
  } catch {
    /* in use, or already gone */
  }
}

const root = mkdtempSync(path.join(base, PREFIX));
const env = { ...process.env, TEMP: root, TMP: root, TMPDIR: root };
const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...process.argv.slice(2)], { stdio: 'inherit', env });

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));

child.on('exit', (code, signal) => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    console.error(`tests/run.mjs: could not remove ${root} (${error.code ?? error.message}); the next run removes it`);
  }
  process.exit(code ?? (signal ? 1 : 0));
});

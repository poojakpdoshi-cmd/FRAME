/**
 * Minimal Chromium driver over the DevTools Protocol (CDP), no dependencies.
 * Uses Node's built-in WebSocket (Node >= 22). Works with Google Chrome, Chromium and
 * Microsoft Edge (preinstalled on Windows). Set FRAME_CHROME to choose a binary.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FrameError } from '../../core/src/errors.ts';

export function chromeCandidates(): string[] {
  const chrome = process.env.FRAME_CHROME;
  const env = chrome ? [chrome] : [];
  if (process.platform === 'win32') {
    const roots = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean) as string[];
    return [
      ...env,
      ...roots.flatMap((r) => [path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(r, 'Chromium', 'Application', 'chrome.exe'), path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]),
    ];
  }
  if (process.platform === 'darwin') {
    return [...env, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
  }
  const dirs = (process.env.PATH ?? '').split(path.delimiter);
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'chrome'];
  return [...env, ...names.flatMap((n) => dirs.map((d) => path.join(d, n)))];
}

export function findChrome(): string | undefined {
  return chromeCandidates().find((p) => {
    try {
      return existsSync(p);
    } catch {
      return false;
    }
  });
}

type Pending = { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void };

export class ChromePage {
  private ws!: WebSocket;
  private proc!: ChildProcess;
  private userDir!: string;
  private seq = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Map<string, Set<(params: unknown) => void>>();
  readonly events: { method: string; params: unknown }[] = [];

  on(method: string, fn: (params: unknown) => void): () => void {
    let set = this.listeners.get(method);
    if (!set) { set = new Set(); this.listeners.set(method, set); }
    set.add(fn);
    return () => { set?.delete(fn); };
  }

  static async launch(opts: { signal?: AbortSignal; allowFileAccess?: boolean } = {}): Promise<ChromePage> {
    if (opts.signal?.aborted) throw new FrameError('E_CANCELLED', 'browser launch cancelled');
    const bin = findChrome();
    if (!bin) throw new FrameError('E_ENGINE_MISSING', 'no Chromium-based browser found for the web compositor', 'install Chrome/Edge or set FRAME_CHROME; or use captions engine "ass"');
    sweepStaleProfiles();
    const p = new ChromePage();
    p.userDir = mkdtempSync(path.join(os.tmpdir(), 'frame-chrome-'));
    const args = [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${p.userDir}`,
      '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio',
      '--disable-gpu', '--disable-extensions', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--disable-default-apps', '--no-pings',
      '--metrics-recording-only', '--disable-domain-reliability', '--disable-background-timer-throttling',
      '--font-render-hinting=none',
      ...(opts.allowFileAccess !== false ? ['--allow-file-access-from-files'] : []),
      'about:blank',
    ];
    p.proc = spawn(bin, args, { stdio: 'ignore', windowsHide: true });
    try {
      let port = 0;
      // A cold start (first run, antivirus scan, busy CI runner) can take well over 10 s on Windows; wait up to 30 s of
      // wall time for the debugging port, and stop at once if the browser exits.
      const deadline = Date.now() + 30_000;
      while (!port && Date.now() < deadline) {
        if (opts.signal?.aborted) throw new FrameError('E_CANCELLED', 'browser launch cancelled');
        await new Promise((r) => setTimeout(r, 50));
        const f = path.join(p.userDir, 'DevToolsActivePort');
        try {
          port = Number(readFileSync(f, 'utf8').split('\n')[0]);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== 'ENOENT' && code !== 'EBUSY') throw error;
        }
        if (p.proc.exitCode !== null) break;
      }
      if (!port) throw new FrameError('E_ENGINE_FAILED', `browser did not start (${bin})`);
      const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: opts.signal })).json()) as { type: string; webSocketDebuggerUrl: string }[];
      const page = targets.find((t) => t.type === 'page');
      if (!page) throw new FrameError('E_ENGINE_FAILED', 'no page target');
      p.ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise<void>((res, rej) => {
        p.ws.onopen = () => res();
        p.ws.onerror = () => rej(new FrameError('E_ENGINE_FAILED', 'CDP websocket failed'));
      });
      const failPending = (reason: string) => {
        for (const [id, pd] of p.pending) {
          p.pending.delete(id);
          pd.reject(new FrameError('E_ENGINE_FAILED', reason));
        }
      };
      p.ws.onclose = () => failPending('CDP websocket closed unexpectedly');
      p.ws.onerror = () => failPending('CDP websocket error');
      p.ws.onmessage = (m) => {
        const d = JSON.parse(String(m.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: unknown };
        if (d.id !== undefined) {
          const pd = p.pending.get(d.id);
          if (!pd) return;
          p.pending.delete(d.id);
          if (d.error) pd.reject(new FrameError('E_ENGINE_FAILED', `CDP: ${d.error.message}`));
          else pd.resolve(d.result ?? {});
        } else if (d.method) {
          if (p.events.length >= 200) p.events.shift();
          p.events.push({ method: d.method, params: d.params });
          for (const fn of p.listeners.get(d.method) ?? []) {
            try { fn(d.params); } catch { /* ignore listener errors */ }
          }
        }
      };
      return p;
    } catch (e) {
      await p.close();
      throw e;
    }
  }

  send(method: string, params: Record<string, unknown> = {}, opts: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Record<string, unknown>> {
    const timeoutMs = opts.timeoutMs ?? 15_000;
    if (opts.signal?.aborted) return Promise.reject(new FrameError('E_CANCELLED', 'CDP command cancelled'));
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      const cleanup = () => {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
      };
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        cleanup();
        reject(new FrameError('E_ENGINE_FAILED', `CDP timeout after ${timeoutMs}ms (${method})`));
      }, timeoutMs);
      const onAbort = () => {
        if (!this.pending.delete(id)) return;
        cleanup();
        reject(new FrameError('E_CANCELLED', `CDP command cancelled (${method})`));
      };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => { cleanup(); resolve(v); },
        reject: (e) => { cleanup(); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const r = (await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as { result?: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } };
    if (r.exceptionDetails) throw new FrameError('E_ENGINE_FAILED', `page error: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result?.value as T;
  }

  async open(url: string, w: number, h: number): Promise<void> {
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await this.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    await this.send('Page.navigate', { url });
    for (let i = 0; i < 200; i++) {
      if (await this.eval<boolean>('!!((window.FRAME && window.FRAME.ready) || (window.TMEP && window.TMEP.ready))').catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    const errs = this.events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => JSON.stringify(e.params).slice(0, 400));
    throw new FrameError('E_ENGINE_FAILED', 'compositor page did not become ready', errs.join(' | ') || undefined);
  }

  async screenshot(w: number, h: number, scale = 1, format: 'png' | 'jpeg' = 'png'): Promise<Buffer> {
    const r = (await this.send('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 94 } : {}), optimizeForSpeed: true, captureBeyondViewport: false, clip: { x: 0, y: 0, width: w, height: h, scale } })) as { data: string };
    return Buffer.from(r.data, 'base64');
  }

  /**
   * Stop the browser and remove its profile folder. The browser holds files in that folder for a moment after it is
   * killed (on Windows, removing it at once failed and left a frame-chrome-* folder behind after every capture), so the
   * folder is removed once the process has exited, retrying while files are still locked. Resolves when it is gone.
   */
  close(): Promise<void> {
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    const proc = this.proc, dir = this.userDir;
    try {
      proc?.kill('SIGKILL');
    } catch {
      /* ignore */
    }
    if (!dir) return Promise.resolve();
    this.userDir = '';
    const exited = !proc || proc.exitCode !== null || proc.signalCode !== null
      ? Promise.resolve()
      : new Promise<void>((r) => { proc.once('exit', () => r()); proc.once('error', () => r()); setTimeout(r, 5000).unref(); });
    // Chrome's helper processes (crash handler, zygote) can outlive the main one by a moment and write the folder
    // again after it was removed: remove it, then check it stays gone, a few times.
    const removeForGood = async () => {
      for (let i = 0; i < 6; i++) {
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        await new Promise((r) => setTimeout(r, 150));
        if (!existsSync(dir)) return;
      }
    };
    return exited.then(removeForGood).catch(() => undefined);
  }
}

let swept = false;
/** Remove profile folders that earlier runs left behind (a crash, or a kill before close). Once per process, a day old or more. */
function sweepStaleProfiles(): void {
  if (swept) return;
  swept = true;
  void (async () => {
    const base = os.tmpdir();
    for (const n of await readdir(base).catch(() => [] as string[])) {
      if (!n.startsWith('frame-chrome-')) continue;
      const p = path.join(base, n);
      const st = await stat(p).catch(() => undefined);
      if (st?.isDirectory() && Date.now() - st.mtimeMs > 86_400_000) await rm(p, { recursive: true, force: true }).catch(() => undefined);
    }
  })();
}

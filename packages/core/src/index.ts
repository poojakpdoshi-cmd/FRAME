import { readFileSync } from 'node:fs';
export * from './schema.ts';
export * from './errors.ts';
export * from './util.ts';
export * from './timeline.ts';
export * from './project.ts';
export * from './ops.ts';
export * from './effects.ts';
export * from './scene.ts';
export * from './security.ts';
export * from './pace.ts';
export * from './edges.ts';
export * from './motion.ts';

export type Detail = 'minimal' | 'standard' | 'debug';

/**
 * Adaptive response detail. `minimal` carries only status, IDs and errors;
 * `standard` adds concise operational facts; `debug` adds diagnostics.
 * Large payloads (transcripts, logs) are never inlined: they are written to
 * project files and returned as paths.
 */
export function shape(detail: Detail, core: Record<string, unknown>, std?: Record<string, unknown>, dbg?: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...core };
  if (detail !== 'minimal' && std) Object.assign(out, std);
  if (detail === 'debug' && dbg) Object.assign(out, dbg);
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Release version, read from the root package.json (falls back when run from an unusual layout). */
export const VERSION: string = (() => { try { return (JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }).version; } catch { return '0.0.0-unknown'; } })();
export const PROTOCOL = 'tmep/1';
export * from './transgen.ts';

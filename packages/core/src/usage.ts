/**
 * FRAME Phase 9 — provider-neutral usage recorder. Opt-in (`FRAME_USAGE_LOG=<file.jsonl>`, alias
 * `TMEP_USAGE_LOG`). Two kinds of records, never mixed:
 *  - `tool`: what an agent sent to and received from FRAME (characters, wall time) — measured by FRAME;
 *  - `provider`: tokens reported by a model provider, appended by an integration that has them. FRAME makes
 *    no model calls and never invents provider numbers.
 * Records hold sizes and counts only — no prompt or media content.
 */
import { appendFileSync, readFileSync } from 'node:fs';

export interface ToolUsage { kind: 'tool'; at: string; tool: string; mode?: string; reqChars: number; resChars: number; ms: number; error?: boolean }
export interface ProviderUsage { kind: 'provider'; at: string; provider: string; model: string; task?: string; input: number; output: number; cacheRead?: number; cacheWrite?: number; reasoning?: number }
export type UsageRecord = ToolUsage | ProviderUsage;

export const usageLog = (): string | undefined => process.env.FRAME_USAGE_LOG ?? process.env.TMEP_USAGE_LOG;

export function recordUsage(r: Omit<ToolUsage, 'at'> | Omit<ProviderUsage, 'at'>, file = usageLog()): void {
  if (!file) return;
  try { appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...r }) + '\n'); } catch { /* recording must never break editing */ }
}

export function summarizeUsage(file: string): { tool: { calls: number; reqChars: number; resChars: number; ms: number; byTool: Record<string, number> }; provider: { records: number; input: number; output: number; cacheRead: number; cacheWrite: number; reasoning: number } | 'unavailable' } {
  const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as UsageRecord);
  const t = rows.filter((x): x is ToolUsage => x.kind === 'tool'), p = rows.filter((x): x is ProviderUsage => x.kind === 'provider');
  const byTool: Record<string, number> = {};
  for (const x of t) byTool[x.tool] = (byTool[x.tool] ?? 0) + 1;
  const sum = (k: keyof ProviderUsage) => p.reduce((s, x) => s + (Number(x[k]) || 0), 0);
  return {
    tool: { calls: t.length, reqChars: t.reduce((s, x) => s + x.reqChars, 0), resChars: t.reduce((s, x) => s + x.resChars, 0), ms: t.reduce((s, x) => s + x.ms, 0), byTool },
    provider: p.length ? { records: p.length, input: sum('input'), output: sum('output'), cacheRead: sum('cacheRead'), cacheWrite: sum('cacheWrite'), reasoning: sum('reasoning') } : 'unavailable',
  };
}

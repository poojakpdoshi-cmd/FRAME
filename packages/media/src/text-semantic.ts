/** Optional local embedding research adapter. Configuration never downloads or uploads anything. */
import { fileURLToPath } from 'node:url';
import { run } from './exec.ts';

export const TEXT_MODEL = { name: 'Xenova/all-MiniLM-L6-v2', revision: '751bff37182d3f1213fa05d7196b954e230abad9', quantization: 'int8', bytes: 23684031, licence: 'Apache-2.0', method: 'normalized mean-pooled MiniLM embeddings + independent semantic prototypes' };
export type TextLabel = 'interface' | 'figure' | 'none' | 'abstain';
// Independent class descriptions, fixed before held-out evaluation. These are not training/test sentences.
export const PROTOTYPES: Record<Exclude<TextLabel, 'abstain'>, string[]> = {
  interface: [
    'A software tutorial shows how to use a control in the application interface.',
    'The viewer needs to see a real screenshot or screen recording to follow these instructions.',
    'A demonstration points to a visible button, dialog, toolbar or dropdown in computer software.',
    'This instruction manipulates an editor timeline, menu, slider or application panel on the screen.',
  ],
  figure: [
    'A numerical comparison of measured results should be made readable with a chart.',
    'A before and after statistic describes a change in performance, amount, cost or percentage.',
    'Two measured quantities are compared to explain the scale of an improvement or decline.',
    'An important quantitative result is being communicated with figures, rates or percentages.',
  ],
  none: [
    'A personal story, emotion or memory needs no extra graphic or software screenshot.',
    'A physical object in the real world is described, with no software being demonstrated.',
    'A passing mention of a number is incidental to a story and does not need a chart.',
    'An atmosphere, landscape, reflection or goodbye should remain visually restrained.',
  ],
};

export async function textDecisions(texts: string[]): Promise<{ available: boolean; why?: string; model: typeof TEXT_MODEL; decisions: { label: TextLabel; score: number; margin: number }[]; ms?: number; peakMB?: number; runtime?: string }> {
  const dir = process.env.FRAME_TEXT_MODEL;
  if (!dir) return { available: false, why: 'FRAME_TEXT_MODEL is not configured; heuristics remain in use', model: TEXT_MODEL, decisions: [] };
  if (texts.length > 240 || texts.some((t) => t.length > 2000)) throw new Error('text semantic batch exceeds 240 texts / 2000 characters each');
  const entries = Object.entries(PROTOTYPES).flatMap(([label, ts]) => ts.map((text) => ({ label: label as TextLabel, text })));
  const env = { ...process.env, ...(process.env.FRAME_TEXT_PYTHONPATH && { PYTHONPATH: process.env.FRAME_TEXT_PYTHONPATH }) };
  const r = await run(process.env.FRAME_TEXT_PYTHON ?? 'python3', [fileURLToPath(new URL('../py/text_semantic.py', import.meta.url)), dir], { env, input: JSON.stringify({ texts: [...entries.map((e) => e.text), ...texts] }), timeoutMs: 120_000, maxBuffer: 3 << 20 });
  if (r.code) return { available: false, why: r.stderr.slice(-500), model: TEXT_MODEL, decisions: [] };
  const result = JSON.parse(r.stdout) as { embeddings: number[][]; ms: number; peakMB: number; runtime: string };
  const { embeddings: em } = result;
  if (em.length !== texts.length + entries.length || em.some((e) => e.length !== 384 || e.some((x) => !Number.isFinite(x)))) throw new Error('invalid local embedding output');
  const decisions = em.slice(entries.length).map((v) => {
    const scores = Object.keys(PROTOTYPES).map((label) => ({ label: label as TextLabel, score: Math.max(...entries.flatMap((e, j) => e.label === label ? [v.reduce((sum, x, k) => sum + x * em[j]![k]!, 0)] : [])) })).sort((a, b) => b.score - a.score);
    const best = scores[0]!, margin = best.score - scores[1]!.score;
    return { label: best.score < 0.30 || margin < 0.05 ? 'abstain' as const : best.label, score: Math.round(best.score * 1000) / 1000, margin: Math.round(margin * 1000) / 1000 };
  });
  return { available: true, model: TEXT_MODEL, decisions, ms: result.ms, peakMB: result.peakMB, runtime: result.runtime };
}

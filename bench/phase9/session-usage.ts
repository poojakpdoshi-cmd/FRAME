/**
 * Phase 9.6: provider-reported token usage per workflow from a Claude Code session transcript (JSONL).
 * Only the given transcript is read; only usage counters are extracted (no content is printed).
 * Workflows are delimited by marker strings that appear in the tool calls starting each workflow, e.g.
 *   node bench/phase9/session-usage.ts <transcript.jsonl> A=A.start B=B.start C=C.start END=C.end
 * A message belongs to the workflow whose start marker it or an earlier message issued; the END marker closes the last.
 */
import { readFileSync } from 'node:fs';
const [file, ...marks] = process.argv.slice(2);
const markers = marks.map((m) => m.split('=') as [string, string]);
type U = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
const msgs: { id: string; usage: U; text: string }[] = [];
for (const line of readFileSync(file!, 'utf8').split('\n')) {
  if (!line.includes('"assistant"')) continue;
  let d: { type?: string; message?: { id?: string; usage?: U; content?: unknown } };
  try { d = JSON.parse(line); } catch { continue; }
  if (d.type !== 'assistant' || !d.message?.id || !d.message.usage) continue;
  const text = JSON.stringify(d.message.content ?? '');
  const last = msgs.at(-1);
  if (last && last.id === d.message.id) { last.text += text; continue; }
  msgs.push({ id: d.message.id, usage: d.message.usage, text });
}
const out: Record<string, { invocations: number; input: number; cacheWrite: number; cacheRead: number; output: number }> = {};
// New context written by a call is mostly the previous call's tool result, so cache writes (and uncached input)
// are attributed to the workflow of the previous message; output and cache reads to the message's own workflow.
let cur: string | undefined, prev: string | undefined;
const get = (k: string) => (out[k] ??= { invocations: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
for (const m of msgs) {
  for (const [name, mk] of markers) if (m.text.includes(mk)) cur = name === 'END' ? undefined : name;
  if (prev) { get(prev).input += m.usage.input_tokens ?? 0; get(prev).cacheWrite += m.usage.cache_creation_input_tokens ?? 0; }
  if (cur) { const o = get(cur); o.invocations++; o.cacheRead += m.usage.cache_read_input_tokens ?? 0; o.output += m.usage.output_tokens ?? 0; }
  prev = cur;
}
console.log(JSON.stringify(out, null, 1));

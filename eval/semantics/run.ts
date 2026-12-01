/**
 * Blind semantic evaluation (#50).
 *   node eval/semantics/run.ts                      heuristic baseline and the semantics→decisions (oracle) check
 *   node eval/semantics/run.ts --packets <dir>      write one gold-free request packet per example for an agent
 *   node eval/semantics/run.ts --docs <dir>         score the agent's answers (<dir>/<example-id>.json, frame.understanding/1)
 * The agent must answer from the packets only; the gold labels in heldout.json must not be shown to it.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { scoreSemantics, oracleDocument, heldoutWords, blankAnalysis, type HeldoutExample } from '../../packages/story/src/semantic-eval.ts';
import { understand, semanticRequest, validateUnderstanding } from '../../packages/story/src/understanding.ts';

const examples = (JSON.parse(readFileSync(new URL('./heldout.json', import.meta.url), 'utf8')) as { examples: HeldoutExample[] }).examples;
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const brief = (x: ReturnType<typeof scoreSemantics>) => ({ ...x, byCategory: Object.fromEntries(Object.entries(x.byCategory).map(([k, v]) => [k, `${v.decisions}/${v.n}`])), errors: x.errors });
const packets = arg('--packets'), docs = arg('--docs');
if (packets) {
  mkdirSync(packets, { recursive: true });
  for (const ex of examples) {
    const { words, spans } = heldoutWords(ex);
    const u = understand(words, blankAnalysis(spans.at(-1)![1] + 1), [], { ...(ex.product && { product: ex.product }) });
    writeFileSync(path.join(packets, `${ex.id}.json`), JSON.stringify({ ...semanticRequest(u, { id: ex.id }), ...(ex.audience && { audienceNote: `intended audience: ${ex.audience}` }) }, null, 2));
  }
  console.log(`wrote ${examples.length} packets to ${packets}`);
} else if (docs) {
  const s = scoreSemantics(examples, (ex) => { const f = path.join(docs, `${ex.id}.json`); return existsSync(f) ? validateUnderstanding(JSON.parse(readFileSync(f, 'utf8'))) : undefined; });
  console.log(JSON.stringify({ agent: brief(s), heuristic: brief(scoreSemantics(examples)) }, null, 2));
} else {
  console.log(JSON.stringify({ heuristic: brief(scoreSemantics(examples)), semanticsToDecisions: brief(scoreSemantics(examples, (ex, b, sp) => oracleDocument(ex, b, sp))) }, null, 2));
}

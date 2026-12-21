/**
 * Self-check evaluation: `node bench/self-check/eval.ts [--json]`.
 * Prints how many of the faults FRAME's reels shipped with the self-check catches, and how many good edits it
 * wrongly flags. Writes bench/results/self-check.json. Renders nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { score } from './cases.ts';

const s = await score();
const out = path.join(import.meta.dirname, '..', 'results', 'self-check.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ recall: s.recall, caught: s.caught, faults: s.faults, falseAlarms: s.falseAlarms, clean: s.clean, results: s.results }, null, 2) + '\n');

if (process.argv.includes('--json')) console.log(JSON.stringify(s));
else {
  for (const r of s.results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id.padEnd(34)} expect ${String(r.expect ?? 'ready').padEnd(20)} got ${r.verdict}${r.defects.length ? ` [${r.defects.join(', ')}]` : ''}${r.error ? `  ERROR ${r.error}` : ''}`);
  console.log(`\nfaults caught ${s.caught}/${s.faults} (recall ${Math.round(s.recall * 100)} %), good edits wrongly flagged ${s.falseAlarms}/${s.clean}`);
}

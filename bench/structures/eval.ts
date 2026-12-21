/**
 * Structure evaluation: `node bench/structures/eval.ts [--json]`. Renders nothing.
 *
 * Against the frozen gold roles in cases.json it measures:
 *  - the reader: how many sentences it gives a role (coverage), and how many of those are right, per layer;
 *  - the structure pick: from the gold roles (the fitter alone) and from the reader's roles (end to end);
 *  - the structure checks: faults built from each case (a must-have beat taken out, the ask moved up) that should be
 *    reported, and the case as it is, which should not be.
 * Writes bench/results/structures.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readStory } from '../../packages/story/src/story-read.ts';
import { chooseStructure, fitStructure, type RoleUnit } from '../../packages/story/src/structure.ts';
import { loadStructure, loadStructures } from '../../packages/story/src/structures.ts';
import type { StoryRole } from '../../packages/story/src/roles.ts';

interface Case { id: string; lang: string; genre: string; structure: string; sentences: [string, StoryRole][] }
const { cases } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'cases.json'), 'utf8')) as { cases: Case[] };

const STORY_FAULTS = new Set(['missing-beat', 'beat-order', 'cta-not-at-end', 'beat-early', 'late-hook', 'slow-open', 'many-asks']);

function timed(sentences: [string, StoryRole][]): { words: { w: string; s: number; e: number }[]; units: RoleUnit[]; dur: number } {
  const words: { w: string; s: number; e: number }[] = [];
  const units: RoleUnit[] = [];
  let t = 0.2;
  for (const [text, role] of sentences) {
    const t0 = t;
    for (const w of text.trim().split(/\s+/)) { words.push({ w, s: t, e: t + 0.25 }); t += 0.3; }
    units.push({ t0, t1: t - 0.05, role });
    t += 0.7;
  }
  return { words, units, dur: t };
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const byLayer: Record<string, { n: number; correct: number }> = {};
let sentences = 0, labelled = 0, correct = 0, pickGold = 0, pickRead = 0, faults = 0, caught = 0, clean = 0, falseAlarms = 0;
const results: Record<string, unknown>[] = [];

for (const c of cases) {
  const { words, units, dur } = timed(c.sentences);
  const read = readStory({ words, lang: c.lang });
  const rows = read.sentences.map((s, k) => ({ gold: c.sentences[k]?.[1], read: s.role, layer: s.layer }));
  if (read.sentences.length !== c.sentences.length) throw new Error(`${c.id}: read ${read.sentences.length} sentences, gold has ${c.sentences.length}`);
  for (const r of rows) {
    sentences++;
    if (!r.read) continue;
    labelled++;
    const ok = r.read === r.gold;
    if (ok) correct++;
    const l = (byLayer[r.layer] ??= { n: 0, correct: 0 });
    l.n++; if (ok) l.correct++;
  }
  const library = loadStructures(c.genre);
  const fromGold = chooseStructure(units, library, dur).best?.id;
  const fromRead = chooseStructure(read.sentences.map((s) => ({ t0: s.t0, t1: s.t1, role: s.role })), library, dur).best?.id;
  if (fromGold === c.structure) pickGold++;
  if (fromRead === c.structure) pickRead++;

  // The checks: the case as it is should raise no story finding; each fault should raise the one it is built to.
  const s = loadStructure(c.structure);
  const codes = (list: [string, StoryRole][]) => { const x = timed(list); return fitStructure(x.units, s, x.dur).findings.map((f) => f.code); };
  const asIs = codes(c.sentences).filter((x) => STORY_FAULTS.has(x));
  clean++; if (asIs.length) falseAlarms++;
  const checks: Record<string, unknown>[] = [{ variant: 'as is', expect: 'none', got: asIs, pass: !asIs.length }];
  const must = s.beats.filter((b) => b.must && b.role !== 'hook').at(-1);
  if (must) {
    const roles = new Set([must.role, ...(must.alt ?? [])]);
    const got = codes(c.sentences.filter(([, r]) => !roles.has(r)));
    faults++; const pass = got.includes('missing-beat'); if (pass) caught++;
    checks.push({ variant: `no ${must.role}`, expect: 'missing-beat', got, pass });
  }
  const ask = c.sentences.findIndex(([, r]) => r === 'cta');
  if (ask > 1) {
    const moved = [...c.sentences];
    const [x] = moved.splice(ask, 1);
    moved.splice(1, 0, x!);
    const got = codes(moved);
    faults++; const pass = got.some((g) => g === 'cta-not-at-end' || g === 'beat-early' || g === 'beat-order'); if (pass) caught++;
    checks.push({ variant: 'ask after the hook', expect: 'cta-not-at-end|beat-early|beat-order', got, pass });
  }
  results.push({
    id: c.id, lang: c.lang, reading: read.lang, lexicon: read.lexicon,
    roles: rows.map((r) => `${r.gold}${r.read === r.gold ? '' : ` -> ${r.read ?? '-'}`}`),
    pick: { gold: c.structure, fromGoldRoles: fromGold, fromReader: fromRead },
    checks,
  });
}

const summary = {
  reader: { sentences, labelled, correct, coverage: r2(labelled / sentences), accuracy: r2(correct / Math.max(1, labelled)), byLayer },
  pick: { cases: cases.length, fromGoldRoles: pickGold, fromReader: pickRead },
  checks: { faults, caught, recall: r2(caught / Math.max(1, faults)), clean, falseAlarms },
};
const out = path.join(import.meta.dirname, '..', 'results', 'structures.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ ...summary, results }, null, 2) + '\n');

if (process.argv.includes('--json')) console.log(JSON.stringify({ ...summary, results }));
else {
  for (const r of results as { id: string; roles: string[]; pick: Record<string, string>; checks: { variant: string; pass: boolean; got: string[] }[] }[]) {
    console.log(`${r.id.padEnd(22)} roles ${r.roles.join(' | ')}`);
    console.log(`${''.padEnd(22)} pick gold:${r.pick.gold} from-gold:${r.pick.fromGoldRoles} from-reader:${r.pick.fromReader}`);
    for (const k of r.checks) console.log(`${''.padEnd(22)} ${k.pass ? 'PASS' : 'FAIL'} ${k.variant}: ${k.got.join(', ') || 'no findings'}`);
  }
  const R = summary.reader;
  console.log(`\nreader: ${R.labelled}/${R.sentences} sentences given a role (coverage ${Math.round(R.coverage * 100)} %), ${R.correct} right (accuracy ${Math.round(R.accuracy * 100)} %)`);
  for (const [k, v] of Object.entries(byLayer)) console.log(`  ${k}: ${v.correct}/${v.n} right`);
  console.log(`structure pick: ${pickGold}/${cases.length} from gold roles, ${pickRead}/${cases.length} from the reader's roles`);
  console.log(`checks: faults caught ${caught}/${faults}, clean cases wrongly flagged ${falseAlarms}/${clean}`);
}

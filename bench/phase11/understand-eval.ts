/**
 * Phase 11 generalization run: content understanding and creative opportunities on real footage that was not used
 * to write the rules (YouTube-UGC excerpts across content types; Tears of Steel dialogue with subtitles).
 * Prints per clip: segment purposes, opportunities by kind/priority, captions decision and timing.
 *
 *   FRAME_MODELS=<dir> FRAME_PYTHONPATH=<site> node bench/phase11/understand-eval.ts --out result.json <clip.mp4[=subs.srt]>...
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzeFootage } from '../../packages/media/src/footage.ts';
import { understand } from '../../packages/story/src/understanding.ts';

const args = process.argv.slice(2), oi = args.indexOf('--out'), out = oi >= 0 ? args.splice(oi, 2)[1] : undefined;
const tc = (x: string) => { const [h, m, s] = x.replace(',', '.').split(':'); return Number(h) * 3600 + Number(m) * 60 + Number(s); };
const rows: Record<string, unknown>[] = [];
for (const spec of args) {
  const [file, srt] = spec.split('=') as [string, string | undefined];
  const words = srt ? [...fs.readFileSync(srt, 'utf8').matchAll(/(\d+:\d+:\d+,\d+) --> (\d+:\d+:\d+,\d+)\n([\s\S]*?)(?:\n\n|$)/g)].flatMap((m) => {
    const s = tc(m[1]!), e = tc(m[2]!), toks = m[3]!.replace(/\n/g, ' ').trim().split(/\s+/);
    return toks.map((w, i) => ({ w, s: s + ((e - s) * i) / toks.length, e: s + ((e - s) * (i + 1)) / toks.length }));
  }) : [];
  const t0 = Date.now();
  const a = await analyzeFootage(file, { semantic: true, temporalText: true, words, maxSeconds: 120 });
  const t1 = Date.now();
  const u = understand(words, a, []);
  const kinds: Record<string, number> = {};
  for (const o of u.opportunities) kinds[`${o.kind}:${o.priority}`] = (kinds[`${o.kind}:${o.priority}`] ?? 0) + 1;
  rows.push({ clip: path.basename(file), seconds: a.asset.dur, speech: words.length > 0, analysisMs: t1 - t0, understandMs: Date.now() - t1, purposes: u.summary.purposes, opportunities: kinds, captions: u.captions, scenes: [...new Set((a.inferred.sceneTypes ?? []).map((s) => s.label))], ocrSamples: (a.observed.text ?? []).length, examples: u.opportunities.slice(0, 3).map((o) => `${o.kind}/${o.priority} ${o.at[0]}–${o.at[1]}: ${o.purpose}`) });
  console.error(path.basename(file), 'done');
}
if (out) fs.writeFileSync(out, JSON.stringify(rows, null, 1));
for (const r of rows) console.log(`${r.clip}\t${JSON.stringify(r.purposes)}\t${JSON.stringify(r.opportunities)}\tcaptions=${(r.captions as { needed: boolean }).needed}\tscenes=${(r.scenes as string[]).join(',')}\tocr=${r.ocrSamples}`);

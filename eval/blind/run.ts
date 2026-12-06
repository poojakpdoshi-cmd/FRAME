/**
 * Blind evaluation runner. Everything goes through FRAME's public CLI, so any checkout of FRAME can be measured.
 *
 *   node eval/blind/run.ts setup    <task> --as <name>   [--frame <repo>] [--out <dir>] [--footage <json>]
 *   node eval/blind/run.ts baseline <task> --as <name>   [--frame <repo>]   FRAME's automatic pipeline, no agent
 *   node eval/blind/run.ts judge    <task> [--entries a,b] [--frame <repo>]  measure the entries (default all), blind them, make sheets
 *   node eval/blind/run.ts unseal   <task>                                  show which letter was which (after review)
 *
 * Layout under --out (default eval/blind/out):
 *   <task>/<name>/            a FRAME project per entry: TASK.md, setup.json, renders/final.mp4 (or the baseline's)
 *   <task>/review/            what a reviewer sees: A.mp4, B.mp4…, sheets, REVIEW.md, objective.json
 *   <task>/sealed/key.json    which letter is which entry. Reviewers must not open it.
 * The kit holds no expected results: what "good" means is in the brief and REVIEW.md, judged by someone else.
 */
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, promises as fsp } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');

interface Task { id: string; title: string; brief: string; deliverable: { ratio: string; seconds: [number, number] }; footage: string[]; stills?: string[]; speech: boolean; autoGenre: string; tests: string }

function args(argv: string[]) {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) { const k = a.slice(2); const v = argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[++i]! : 'true'; opt[k] = v; } else pos.push(a);
  }
  return { pos, opt };
}

function frameCli(repo: string, cmd: string[], project: string, timeoutMs = 3_600_000): Record<string, unknown> {
  const r = spawnSync(process.execPath, [path.join(repo, 'bin', 'frame.js'), ...cmd, '-p', project], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: timeoutMs, windowsHide: true });
  const out = (r.stdout ?? '').trim();
  const start = out.indexOf('{');
  let json: Record<string, unknown> | undefined;
  try { json = start >= 0 ? JSON.parse(out.slice(start)) : undefined; } catch { json = undefined; }
  if (r.status !== 0 || !json) throw new Error(`frame ${cmd.join(' ')} failed (exit ${r.status}): ${(r.stderr || out).slice(-1500)}`);
  return json;
}

function gitHead(repo: string): string {
  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
  const dirty = spawnSync('git', ['-C', repo, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).stdout.trim() ? '+dirty' : '';
  return (r.stdout.trim() || 'unknown') + dirty;
}

async function loadTask(id: string): Promise<Task> {
  const f = path.join(HERE, 'tasks', `${id}.json`);
  if (!existsSync(f)) throw new Error(`unknown task "${id}": ${(await fsp.readdir(path.join(HERE, 'tasks'))).map((x) => x.replace('.json', '')).join(', ')}`);
  return JSON.parse(await fsp.readFile(f, 'utf8'));
}

async function footageMap(file: string): Promise<Record<string, string>> {
  if (!existsSync(file)) throw new Error(`no footage map at ${file}: copy eval/blind/footage.example.json to footage.local.json and fill in the paths`);
  return JSON.parse(await fsp.readFile(file, 'utf8'));
}

const taskMd = (t: Task, name: string) => `# Task: ${t.title}

## The brief (the client's words)

${t.brief}

## Deliverable

- Vertical ${t.deliverable.ratio}, 1080×1920, ${t.deliverable.seconds[0]}–${t.deliverable.seconds[1]} seconds.
- Render the finished video to \`renders/final.mp4\` in this folder: \`node <frame>/bin/frame.js render --quality high --out renders/final.mp4 -p .\`
- Write \`NOTES.md\` here: what you understood, the approaches you considered, what you chose and why, what you revised after looking at your render, and what you would still improve.

## Rules

- This folder is a FRAME project; its footage is already imported${t.speech ? ' and transcribed' : ''}. Start with \`node <frame>/bin/frame.js inspect assets -p .\`.
- Work only through FRAME's public interfaces (CLI \`bin/frame.js\` or the MCP tools). No hand-made video in other tools.
- Read the repository's AGENTS.md first. It points to the method (\`skills/directing-an-edit\`).
- Do not open other entries in the parent folder, the \`review/\` or \`sealed/\` folders, or any results document.
- No paid services. Do not invent facts, prices or claims.

(entry: ${name})
`;

async function setup(t: Task, name: string, out: string, frame: string, footageFile: string): Promise<string> {
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/i.test(name)) throw new Error('--as needs a short name: letters, digits, dashes');
  const dir = path.join(out, t.id, name);
  if (existsSync(path.join(dir, 'setup.json'))) throw new Error(`${dir} already exists; pick another --as name`);
  const map = await footageMap(footageFile);
  const files = [...t.footage, ...(t.stills ?? [])].map((k) => { const f = map[k]; if (!f || !existsSync(f)) throw new Error(`footage "${k}" is missing in ${footageFile}`); return path.resolve(f); });
  await fsp.mkdir(dir, { recursive: true });
  frameCli(frame, ['init', dir], dir);
  const imp = frameCli(frame, ['import', ...files], dir) as { assets?: { id: string; kind?: string }[]; ids?: string[] };
  const ids = (imp.assets?.map((a) => a.id) ?? imp.ids ?? []) as string[];
  const videos = ids.filter((x) => x.startsWith('v'));
  // One clip at a time: single-asset transcribe escalates non-English speech (cleaned audio, Hindi mode, phrase by phrase)
  // and returns a content verdict. Older FRAME checkouts simply ignore what they lack.
  if (t.speech) for (const v of videos) frameCli(frame, ['transcribe', v], dir);
  await fsp.writeFile(path.join(dir, 'TASK.md'), taskMd(t, name));
  await fsp.writeFile(path.join(dir, 'setup.json'), JSON.stringify({ task: t.id, entry: name, frame: gitHead(frame), frameDir: frame, assets: ids, videos, at: new Date().toISOString() }, null, 2));
  return dir;
}

async function baseline(t: Task, name: string, out: string, frame: string, footageFile: string) {
  const dir = await setup(t, name, out, frame, footageFile);
  const s = JSON.parse(await fsp.readFile(path.join(dir, 'setup.json'), 'utf8')) as { videos: string[]; assets: string[] };
  const t0 = Date.now();
  // The pipeline gets the same inputs as an agent: the footage, the brief, and the client's logo when one is supplied.
  const logo = t.stills?.length ? s.assets.find((x) => x.startsWith('i')) : undefined;
  let r: Record<string, unknown>;
  try {
    r = frameCli(frame, ['produce', 'start', '--id', 'auto', '--assets', s.videos.join(','), '--genre', t.autoGenre, '--goal', t.brief, '--ratio', t.deliverable.ratio, '--target', String(Math.round((t.deliverable.seconds[0] + t.deliverable.seconds[1]) / 2)), '--until', 'final', ...(logo ? ['--brand', JSON.stringify({ logo })] : [])], dir, 7_200_000);
  } catch (err) {
    // Keep the failure as evidence: a pipeline that cannot finish a task is a result.
    await fsp.writeFile(path.join(dir, 'produce.failed.json'), JSON.stringify({ error: String((err as Error).message), seconds: Math.round((Date.now() - t0) / 1000) }, null, 2));
    throw err;
  }
  await fsp.writeFile(path.join(dir, 'produce.json'), JSON.stringify(r, null, 2));
  const rendered = path.join(dir, 'renders', 'auto.mp4');
  if (!existsSync(rendered)) throw new Error(`the automatic pipeline produced no renders/auto.mp4 (see ${path.join(dir, 'produce.json')})`);
  await fsp.copyFile(rendered, path.join(dir, 'renders', 'final.mp4'));
  await fsp.rm(rendered, { force: true });
  console.log(JSON.stringify({ ok: 1, entry: name, dir, seconds: Math.round((Date.now() - t0) / 1000) }));
}

// ---------------------------------------------------------------- judge
function ffmpegText(args: string[]): string {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  return `${r.stdout}\n${r.stderr}`;
}

function measure(file: string) {
  const pr = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height,r_frame_rate', '-of', 'json', file], { encoding: 'utf8' });
  const j = JSON.parse(pr.stdout || '{}') as { format?: { duration?: string }; streams?: { codec_type: string; width?: number; height?: number; r_frame_rate?: string }[] };
  const v = j.streams?.find((s) => s.codec_type === 'video');
  const loud = ffmpegText(['-i', file, '-map', '0:a:0?', '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const I = Number(/Integrated loudness:[\s\S]*?I:\s*(-?[\d.]+) LUFS/.exec(loud)?.[1]);
  const TP = Number(/True peak:[\s\S]*?Peak:\s*(-?[\d.]+) dBFS/.exec(loud)?.[1]);
  const black = ffmpegText(['-i', file, '-vf', 'blackdetect=d=0.25:pix_th=0.08', '-an', '-f', 'null', '-']);
  const blackS = [...black.matchAll(/black_duration:([\d.]+)/g)].reduce((s, m) => s + Number(m[1]), 0);
  return { seconds: Math.round(Number(j.format?.duration ?? 0) * 100) / 100, size: v ? `${v.width}x${v.height}` : 'no video', fps: v?.r_frame_rate, audio: !!j.streams?.some((s) => s.codec_type === 'audio'), lufs: Number.isFinite(I) ? I : null, truePeak: Number.isFinite(TP) ? TP : null, blackSeconds: Math.round(blackS * 100) / 100 };
}

async function linkOrCopy(src: string, dst: string) {
  await fsp.rm(dst, { force: true });
  try { await fsp.link(src, dst); } catch { await fsp.copyFile(src, dst); }
}

async function judge(t: Task, out: string, frame: string, only?: string[]) {
  const root = path.join(out, t.id);
  const entries: { name: string; dir: string; file: string }[] = [];
  for (const name of (await fsp.readdir(root).catch(() => [] as string[])).sort()) {
    if (only && !only.includes(name)) continue;
    const dir = path.join(root, name);
    if (!existsSync(path.join(dir, 'setup.json'))) continue;
    const file = path.join(dir, 'renders', 'final.mp4');
    if (existsSync(file)) entries.push({ name, dir, file }); else console.error(`skipping ${name}: no renders/final.mp4`);
  }
  if (entries.length < 2) throw new Error(`judge needs at least two finished entries in ${root} (found ${entries.length})`);
  if (entries.length > 4) throw new Error('at most four entries per review');
  // Blind: shuffle, letter, and keep the key apart from what the reviewer sees.
  for (let i = entries.length - 1; i > 0; i--) { const j = randomInt(i + 1); [entries[i], entries[j]] = [entries[j]!, entries[i]!]; }
  const letters = entries.map((_, i) => String.fromCharCode(65 + i));
  const review = path.join(root, 'review'), sealed = path.join(root, 'sealed');
  await fsp.rm(review, { recursive: true, force: true });
  await fsp.mkdir(review, { recursive: true }); await fsp.mkdir(sealed, { recursive: true });
  const key: Record<string, unknown> = {};
  for (const [i, e] of entries.entries()) key[letters[i]!] = { entry: e.name, setup: JSON.parse(await fsp.readFile(path.join(e.dir, 'setup.json'), 'utf8')) };
  await fsp.writeFile(path.join(sealed, 'key.json'), JSON.stringify(key, null, 2));
  const sheets = await import(pathToFileURL(path.join(REPO, 'packages', 'render', 'src', 'review-sheet.ts')).href) as typeof import('../../packages/render/src/review-sheet.ts');
  const objective: Record<string, unknown> = {};
  for (const [i, e] of entries.entries()) {
    const L = letters[i]!;
    await linkOrCopy(e.file, path.join(review, `${L}.mp4`));
    const m = measure(e.file);
    let qa: Record<string, unknown> = { note: 'not run' };
    try {
      const q = frameCli(frame, ['inspect', 'qa', '--file', 'renders/final.mp4'], e.dir) as { defects?: number; advisories?: number; findings?: { code: string; class?: string; severity?: string }[] };
      const obj = (q.findings ?? []).filter((f) => f.class === 'objective');
      qa = { objectiveDefects: q.defects ?? obj.length, objectiveCodes: [...new Set(obj.map((f) => f.code))], advisories: q.advisories ?? 0, advisoryCodes: [...new Set((q.findings ?? []).filter((f) => f.class !== 'objective').map((f) => f.code))].slice(0, 20) };
    } catch (err) { qa = { error: String((err as Error).message).slice(0, 300) }; }
    const [lo, hi] = t.deliverable.seconds;
    objective[L] = { ...m, inWindow: m.seconds >= lo - 0.5 && m.seconds <= hi + 0.5, sizeOk: m.size === '1080x1920', qa };
    const fr = sheets.fractionTimes([m.seconds], 12)[0]!;
    await sheets.phoneSheet(e.file, path.join(review, `${L}-phone.png`), fr.map((x) => ({ t: x })), { perSheet: 12 });
  }
  const durs = entries.map((e) => (objective[letters[entries.indexOf(e)]!] as { seconds: number }).seconds);
  await sheets.lineupSheet(entries.map((e) => path.join(review, `${letters[entries.indexOf(e)]}.mp4`)), path.join(review, 'lineup.png'), sheets.fractionTimes(durs, 8), { labels: letters });
  await fsp.writeFile(path.join(review, 'objective.json'), JSON.stringify(objective, null, 2));
  await fsp.writeFile(path.join(review, 'REVIEW.md'), reviewForm(t, letters, objective, sheets.CRITIQUE_QUESTIONS));
  console.log(JSON.stringify({ ok: 1, review, entries: letters.length, files: (await fsp.readdir(review)).sort() }));
}

function reviewForm(t: Task, letters: string[], objective: Record<string, unknown>, questions: readonly string[]): string {
  const row = (L: string) => { const o = objective[L] as { seconds: number; inWindow: boolean; size: string; lufs: number | null; truePeak: number | null; blackSeconds: number; qa: { objectiveDefects?: number; objectiveCodes?: string[]; error?: string } }; return `| ${L} | ${o.seconds}${o.inWindow ? '' : ' (outside window)'} | ${o.size} | ${o.lufs ?? '–'} | ${o.truePeak ?? '–'} | ${o.blackSeconds} | ${o.qa.error ? 'QA failed' : `${o.qa.objectiveDefects}${o.qa.objectiveCodes?.length ? ` (${o.qa.objectiveCodes.join(', ')})` : ''}`} |`; };
  return `# Review: ${t.title}

You are reviewing ${letters.length} edits of the same footage for the same brief. You do not know who or what made them,
and it does not matter. Judge only what is on screen and in the sound.

## The brief

${t.brief}

Deliverable: ${t.deliverable.ratio}, ${t.deliverable.seconds[0]}–${t.deliverable.seconds[1]} s.

## Material

- The videos: ${letters.map((L) => `\`${L}.mp4\``).join(', ')}. Watch each one fully, with sound, at phone size if you can.
- \`lineup.png\`: the edits side by side at the same fractions of their length.
- \`<letter>-phone.png\`: twelve frames of each, drawn at about 3/4 of phone size. Type you cannot read there is too small.
- Do not open \`../sealed/\` until your review is written.

## Measured (objective; necessary, not sufficient)

| Edit | Seconds | Size | Loudness LUFS | True peak dBFS | Black s | FRAME objective defects |
|---|---|---|---|---|---|---|
${letters.map(row).join('\n')}

Passing these says the file is technically sound. It says nothing about whether the edit is good.

## Your judgment (subjective)

For each question, rank the edits (best first) and give one concrete reason you can point to in a frame or a moment.

${questions.map((q, i) => `${i + 1}. ${q}\n   - Ranking:\n   - Why:`).join('\n')}
${questions.length + 1}. Brief: which edit best does what the client asked, for the audience they named?
   - Ranking:
   - Why:

## Verdict

- Overall ranking:
- Would you post it as is? (${letters.map((L) => `${L}: yes/no`).join(', ')})
- The single biggest weakness of each:
${letters.map((L) => `  - ${L}:`).join('\n')}
- Reviewer (agent/model or person), date:
`;
}

async function unseal(t: Task, out: string) {
  console.log(await fsp.readFile(path.join(out, t.id, 'sealed', 'key.json'), 'utf8'));
}

async function main() {
  const { pos, opt } = args(process.argv.slice(2));
  const [cmd, taskId] = pos;
  if (!cmd || !taskId || !['setup', 'baseline', 'judge', 'unseal'].includes(cmd)) {
    console.log('usage: node eval/blind/run.ts setup|baseline|judge|unseal <task> [--as name] [--frame repo] [--out dir] [--footage json] [--entries a,b,c]');
    process.exit(cmd ? 1 : 0);
  }
  const t = await loadTask(taskId);
  const out = path.resolve(opt.out ?? path.join(HERE, 'out'));
  const frame = path.resolve(opt.frame ?? REPO);
  const footage = path.resolve(opt.footage ?? path.join(HERE, 'footage.local.json'));
  if (cmd === 'setup') { if (!opt.as) throw new Error('--as <name> is required'); const dir = await setup(t, opt.as, out, frame, footage); console.log(JSON.stringify({ ok: 1, dir, next: `give the agent ${path.join(dir, 'TASK.md')} and nothing else` })); }
  else if (cmd === 'baseline') { if (!opt.as) throw new Error('--as <name> is required'); await baseline(t, opt.as, out, frame, footage); }
  else if (cmd === 'judge') await judge(t, out, frame, opt.entries ? opt.entries.split(',').filter(Boolean) : undefined);
  else await unseal(t, out);
}

main().catch((e) => { console.error(String(e?.stack ?? e)); process.exit(1); });

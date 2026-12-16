/**
 * Structure library: how professionals build each kind of video, as data. One JSON file per structure under
 * `packages/story/structures/<genre>/<id>.json` (schema `frame.structure/1`): its beats in order (the role each plays,
 * whether it must be there, when and how long, what to show), the hook and call-to-action timing, the rhythm, and the
 * sources its numbers come from. A number no source backs is marked `house`: FRAME's own default, from the reels the
 * user approved, and labelled so.
 *
 * The fitter (structure.ts) lines a labelled transcript up against a structure; the self-check reports what is missing,
 * misplaced or too long.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arr, bool, num, obj, oneOf, str, formatIssues, FrameError, type Infer } from '../../core/src/index.ts';
import { ROLES } from './roles.ts';

export const STRUCTURE_SCHEMA = 'frame.structure/1';
export const GENRES = ['talking-head', 'product', 'tutorial', 'youtube'] as const;
export type StructureGenre = (typeof GENRES)[number];

const pair = arr(num({ min: 0 }), { min: 2, max: 2 });
const role = oneOf(ROLES);

const beatSchema = obj({
  role,
  /** Other roles that fill this beat ("proof" can be a demo, a result or an example). */
  alt: arr(role).optional(),
  must: bool(),
  /** How many stretches of speech this beat may hold [min, max] (a list has several steps). */
  repeat: pair.optional(),
  /** Seconds the beat should run, in all [min, max]. */
  len: pair.optional(),
  /** Where the beat should start, as a share of the video [from, to] (0 = start, 1 = end). */
  at: pair.optional(),
  /** What to show while it plays. */
  show: str({ min: 1 }).optional(),
  why: str({ min: 1 }),
});

const sourceSchema = obj({ title: str({ min: 1 }), url: str({ min: 1 }).optional(), claim: str({ min: 1 }) });

const structureSchema = obj({
  schema: str(),
  id: str({ min: 1, pattern: /^[a-z0-9-]+$/ }),
  genre: oneOf(GENRES),
  name: str({ min: 1 }),
  use: str({ min: 1 }),
  /** Typical length in seconds [min, max]. */
  length: pair,
  ratio: oneOf(['9:16', '16:9', '1:1', '4:5'] as const),
  beats: arr(beatSchema, { min: 2 }),
  hook: obj({ firstWordBy: num({ min: 0 }), landsBy: num({ min: 0 }), source: str({ min: 1 }) }),
  cta: obj({ from: num({ min: 0, max: 1 }), maxAsks: num({ int: true, min: 0, max: 5 }), source: str({ min: 1 }) }).optional(),
  rhythm: obj({
    /** Average seconds a shot or layout holds [min, max]. */
    shot: pair,
    /** Longest the picture may hold without a change (s). */
    maxStatic: num({ min: 0.5 }),
    /** Least spread of shot lengths (coefficient of variation): below it the cutting is metronomic. */
    minSpread: num({ min: 0, max: 2 }).optional(),
    source: str({ min: 1 }),
  }),
  longform: obj({
    chapterLen: pair, rehookEvery: num({ min: 10 }), endScreen: pair, source: str({ min: 1 }),
  }).optional(),
  sources: arr(sourceSchema, { min: 1 }),
});

export type Structure = Infer<typeof structureSchema>;
export type StructureBeat = Structure['beats'][number];

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'structures');

function files(root: string): { genre: string; id: string; file: string }[] {
  if (!existsSync(root)) return [];
  const out: { genre: string; id: string; file: string }[] = [];
  for (const g of readdirSync(root, { withFileTypes: true })) {
    if (!g.isDirectory()) continue;
    for (const f of readdirSync(join(root, g.name))) if (f.endsWith('.json')) out.push({ genre: g.name, id: f.slice(0, -5), file: join(root, g.name, f) });
  }
  return out.sort((a, b) => a.genre.localeCompare(b.genre) || a.id.localeCompare(b.id));
}

function read(f: { genre: string; id: string; file: string }): Structure {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(f.file, 'utf8')); }
  catch (e) { throw new FrameError('E_INPUT', `structure '${f.id}' is not readable JSON: ${(e as Error).message}`); }
  const r = structureSchema.parse(raw);
  if (!r.ok) throw new FrameError('E_INPUT', `structure '${f.id}' is invalid: ${formatIssues(r.issues)}`);
  const s = r.value;
  if (s.schema !== STRUCTURE_SCHEMA) throw new FrameError('E_INPUT', `structure '${f.id}' is not ${STRUCTURE_SCHEMA}`);
  if (s.id !== f.id || s.genre !== f.genre) throw new FrameError('E_INPUT', `structure file ${f.genre}/${f.id} declares ${s.genre}/${s.id}`);
  for (const b of s.beats) for (const p of [b.repeat, b.len, b.at]) if (p && p[0]! > p[1]!) throw new FrameError('E_INPUT', `structure '${s.id}': beat '${b.role}' has a range whose min is above its max`);
  if (!s.beats.some((b) => b.must)) throw new FrameError('E_INPUT', `structure '${s.id}' has no must-have beat`);
  return s;
}

export function listStructures(root = ROOT): { id: string; genre: string; name: string; use: string }[] {
  return files(root).map((f) => { const s = read(f); return { id: s.id, genre: s.genre, name: s.name, use: s.use }; });
}

export function loadStructures(genre?: string, root = ROOT): Structure[] {
  return files(root).filter((f) => !genre || f.genre === genre).map(read);
}

export function loadStructure(id: string, root = ROOT): Structure {
  const all = files(root);
  const f = all.find((x) => x.id === id || `${x.genre}/${x.id}` === id);
  if (!f) throw new FrameError('E_INPUT', `unknown structure '${id}'. Available: ${all.map((x) => x.id).join(', ') || '(none)'}`);
  return read(f);
}

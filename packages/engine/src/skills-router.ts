/**
 * Selective professional skill discovery and routing (Phase 16).
 * Reads `skills/manifest.json` so AI controllers retrieve the top 2–4 relevant craft/playbook skills
 * for an unfamiliar creative task instead of loading all 37 skill files into context.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface SkillEntry {
  slug: string;
  category: 'craft' | 'playbook' | 'pipeline';
  title: string;
  summary: string;
  triggers: string[];
  genres: string[];
  stages: string[];
  beats: string[];
  tools: string[];
  guidance?: string;
  guidanceTruncated?: boolean;
  guidanceScope?: string;
}

export interface RankedSkill {
  slug: string;
  uri: string;
  category: 'craft' | 'playbook' | 'pipeline';
  title: string;
  summary: string;
  score: number;
  why: string[];
  tools: string[];
  guidance?: string;
  guidanceTruncated?: boolean;
  guidanceScope?: string;
}

const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'skills');
let cachedManifest: SkillEntry[] | undefined;

const normTokens = (s: string): string[] =>
  s.toLowerCase().normalize('NFKC').replace(/[^a-z0-9-]+/g, ' ').trim().split(/\s+/).filter((t) => t.length >= 2);

const editDist1 = (a: string, b: string): boolean => {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
};

/** Load and cache the structured skill manifest from `skills/manifest.json`. */
export function loadSkillManifest(): SkillEntry[] {
  if (cachedManifest) return cachedManifest;
  const raw = fs.readFileSync(path.join(SKILLS_DIR, 'manifest.json'), 'utf8');
  cachedManifest = JSON.parse(raw) as SkillEntry[];
  return cachedManifest;
}

/**
 * Route an unfamiliar creative need, genre, pipeline stage, or beat kind to the top matching skills.
 * Capped strictly at `max` entries (default 3, max 6) so agents load only pertinent craft knowledge.
 */
export function recommendSkills(opts: {
  need?: string;
  genre?: string;
  stage?: string;
  beat?: string;
  max?: number;
  read?: boolean;
} = {}): {
  query: Record<string, unknown>;
  recommended: RankedSkill[];
  totalAvailable: number;
  applyWorkflow: string;
  hint: string;
} {
  const entries = loadSkillManifest();
  const limit = Math.min(6, Math.max(1, opts.max ?? 3));
  const qRaw = (opts.need ?? '').toLowerCase();
  const qTokens = normTokens(opts.need ?? '');
  const genre = opts.genre?.toLowerCase().trim();
  const stage = opts.stage?.toLowerCase().trim();
  const beat = opts.beat?.toLowerCase().trim();

  const scored: RankedSkill[] = [];
  for (const e of entries) {
    let score = 0;
    const why: string[] = [];
    const trigLower = e.triggers.map((t) => t.toLowerCase());
    const hayTokens = normTokens(`${e.slug} ${e.title} ${e.summary} ${e.triggers.join(' ')} ${e.beats.join(' ')}`);

    // Multi-word trigger phrase match
    for (const phrase of trigLower) {
      if (phrase.includes(' ') && qRaw.includes(phrase)) {
        score += 4.5;
        why.push(`trigger "${phrase}"`);
      }
    }
    // Single-token matches + prefix/fuzzy tolerance
    for (const qt of qTokens) {
      if (e.slug.includes(qt)) {
        score += 3;
        why.push(`slug matches "${qt}"`);
      } else if (trigLower.includes(qt)) {
        score += 2.6;
        why.push(`topic "${qt}"`);
      } else if (hayTokens.some((ht) => ht.startsWith(qt) || qt.startsWith(ht) || editDist1(qt, ht))) {
        score += 1.4;
        if (why.length < 3) why.push(`related "${qt}"`);
      }
    }
    if (genre && e.genres.includes(genre)) {
      score += e.slug === genre || e.category === 'playbook' ? 3.5 : 1.0;
      why.push(`genre:${genre}`);
    }
    if (stage && e.stages.includes(stage)) {
      score += 1.5;
      why.push(`stage:${stage}`);
    }
    if (beat && e.beats.includes(beat)) {
      score += 3.0;
      why.push(`beat:${beat}`);
    }

    // Prefer dedicated craft skills slightly on ties unless explicit genre playbook requested
    if (score > 0 && e.category === 'craft') score += 0.25;
    if (score > 0) {
      scored.push({
        slug: e.slug,
        uri: `frame://skills/${e.slug}`,
        category: e.category,
        title: e.title,
        summary: e.summary,
        score: Math.round(score * 100) / 100,
        why: [...new Set(why)].slice(0, 4),
        tools: e.tools,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug));
  const top = scored.slice(0, limit);
  if (!top.length) {
    // Minimal safe defaults without loading entire catalog
    for (const fallbackSlug of ['creative-direction', 'creative-criticism', 'frame-production'].slice(0, limit)) {
      const e = entries.find((x) => x.slug === fallbackSlug);
      if (e) top.push({ slug: e.slug, uri: `frame://skills/${e.slug}`, category: e.category, title: e.title, summary: e.summary, score: 0.5, why: ['general workflow default'], tools: e.tools });
    }
  }

  return {
    query: {
      ...(opts.need && { need: opts.need }),
      ...(genre && { genre }),
      ...(stage && { stage }),
      ...(beat && { beat }),
      max: limit,
    },
    recommended: top.map((entry) => {
      if (!opts.read) return entry;
      const content = fs.readFileSync(path.join(SKILLS_DIR, entry.slug, 'SKILL.md'), 'utf8');
      return { ...entry, guidance: content.slice(0, 8000), guidanceTruncated: content.length > 8000,
        guidanceScope: 'Selected professional knowledge; apply to the evidence and intention, not as a mandatory aesthetic.' };
    }),
    totalAvailable: entries.length,
    applyWorkflow: 'Interpret intent and observed footage; form a concept and a restraint alternative before choosing operations. Explain what the knowledge changes in the edit, then inspect encoded output. Keep coherent surfaces unless a change serves meaning.',
    hint: `Read selected URIs via MCP resources/read (${top.map((x) => x.uri).join(', ')}); pass schema:true on topic="skills" only to view category index without full docs.`,
  };
}

/** Research guide I/O: plan the web research, save the guide with sources, show it. */
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { FrameError, readJsonOr, writeJson } from '../../core/src/index.ts';
import { builtinGuide, GUIDE_GENRES, guideMarkdown, guideSettings, researchQueries, validateGuide, type ResearchGuide } from '../../story/src/research.ts';
import { openProject, type Ctx } from './api.ts';

export async function readGuide(root: string): Promise<ResearchGuide | undefined> {
  const g = await readJsonOr<unknown>(path.join(root, 'research', 'guide.json'), undefined);
  if (!g) return undefined;
  const v = validateGuide(g);
  return v.ok ? v.guide : undefined;
}

export async function research(ctx: Ctx, inp: { action?: 'plan' | 'save' | 'show'; genre?: string; topic?: string; platform?: string; audience?: string; guide?: unknown; offline?: boolean; project?: string }): Promise<Record<string, unknown>> {
  const p = await openProject(inp.project ?? ctx.project, true, ctx.projectRoots);
  const action = inp.action ?? 'plan';
  const existing = await readGuide(p.root);
  if (action === 'plan') {
    const genre = inp.genre ?? 'generic';
    const topic = inp.topic ?? '';
    const platform = inp.platform ?? 'instagram';
    return {
      queries: researchQueries({ genre, topic, platform }),
      steps: [
        'Run each query with your web search tool; open the strongest 3-8 results (viral examples, editor breakdowns, platform guidance).',
        'Write rules per area (hook, structure, pacing, captions, typography, motion, transitions, sfx, music) as one sentence each, each citing source ids.',
        'Put the numbers you decided in settings.',
        'Call video_research {action:"save", guide}.',
        'No web access? Call video_research {action:"save", offline:true} and tell the user the guide is FRAME built-in rules, not research.',
      ],
      template: { kind: 'frame.research/1', genre, topic, platform, ...(inp.audience ? { audience: inp.audience } : {}), mode: 'live', queries: [], sources: [], rules: [], settings: {} },
      genres: GUIDE_GENRES,
      existing: existing ? { genre: existing.genre, topic: existing.topic, mode: existing.mode, createdAt: existing.createdAt, sources: existing.sources.length, rules: existing.rules.length } : undefined,
    };
  }
  if (action === 'show') {
    if (!existing) return { guide: null, next: 'video_research {action:"plan", genre, topic}' };
    return { guide: existing, settings: guideSettings(existing) };
  }
  if (action !== 'save') throw new FrameError('E_INPUT', `unknown research action: ${String(action)}`);
  let g: ResearchGuide;
  if (inp.offline) {
    g = builtinGuide(inp.genre ?? 'generic', inp.topic ?? '', inp.platform ?? 'instagram');
    if (inp.audience) g.audience = inp.audience;
  } else {
    const v = validateGuide(inp.guide);
    if (!v.ok || !v.guide) throw new FrameError('E_INPUT', v.errors.join('; '));
    g = v.guide;
  }
  const dir = path.join(p.root, 'research');
  await fsp.mkdir(dir, { recursive: true });
  await writeJson(path.join(dir, 'guide.json'), g);
  await fsp.writeFile(path.join(dir, 'guide.md'), guideMarkdown(g), 'utf8');
  return {
    saved: 'research/guide.json', markdown: 'research/guide.md', mode: g.mode, sources: g.sources.length, rules: g.rules.length, settings: guideSettings(g),
    say: g.mode === 'builtin' ? 'Tell the user: no live research was possible; FRAME used its built-in rules.' : undefined,
  };
}

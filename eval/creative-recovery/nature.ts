/** Different footage and purpose: observational natural action, no imposed graphics or soundtrack. */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import * as frame from '../../packages/engine/src/api.ts';
import { produce } from '../../packages/engine/src/production.ts';
const base = path.resolve('renders/creative-recovery');
const project = path.join(base, 'nature');
const ctx: frame.Ctx = { project, detail: 'standard', actor: 'agent', mediaRoots: [base] };
await frame.openProject(project, true);
await frame.importMedia(ctx, { paths: [path.join(base, 'mallards.webm')] });
const brief = await frame.inspect(ctx, { what: 'brief', asset: 'v1', task: 'generic' });
await fs.writeFile(path.join(base, 'nature-brief.json'), JSON.stringify(brief, null, 2));
await produce(ctx, {
  action: 'start', id: 'approach', asset: 'v1', genre: 'documentary',
  goal: 'Observe the three birds approaching the camera in one continuous shot. Their changing distances and small steps carry attention. Preserve the source field of view and natural sound. No captions, graphics, cuts, zooms, colour look or added music.',
  constraints: { ratio: '16:9', target: 5.067, captions: false, zooms: false, graphics: false, transitions: false, music: false, sfx: false, minimal: true, camera: 'fixed' },
  direction: { schema: 'frame.direction/2', mode: 'replace', camera: 'fixed', transitions: 'director', captions: { style: 'none' }, beats: [{ kind: 'preserve', at: 0, d: 5.067, why: 'The animals moving within a fixed frame are the subject; decoration would compete with this action.' }] },
  until: 'strategy',
});
await fs.writeFile(path.join(base, 'nature-director-brief.json'), JSON.stringify(await produce(ctx, { action: 'status', id: 'approach', section: 'creative-brief' }), null, 2));
// Explicit edit preserves the observed event rather than adopting heuristic story/template candidates.
await frame.edit(ctx, { ops: [{ op: 'format', ratio: '16:9', fps: 30 }, { op: 'keep', src: 'v1', ranges: [[0, 5.067]] }, { op: 'captions', style: 'none' }, { op: 'frame', base: 1, push: 0 }] });
const preview = await frame.render(ctx, { preview: true, out: 'renders/approach-preview.mp4', parallel: 1, frames: 5, wait: 120 });
const final = await frame.render(ctx, { out: 'renders/approach.mp4', parallel: 1, frames: 5, wait: 120 });
const qa = await frame.inspect(ctx, { what: 'qa', file: 'renders/approach.mp4', constraints: { minimal: true, graphics: false }, genre: 'documentary' });
const review = await frame.inspect(ctx, { what: 'review', file: 'renders/approach.mp4', maxFrames: 5 });
await fs.writeFile(path.join(base, 'nature-results.json'), JSON.stringify({ preview, final, qa, review }, null, 2));
await fs.writeFile(path.join(project, 'ATTRIBUTION.md'), '“Mallards walking” by Spidermine, 31 March 2021. Source: https://commons.wikimedia.org/wiki/File:Mallards_walking.webm\nLicense: CC BY-SA 4.0 https://creativecommons.org/licenses/by-sa/4.0/\nChanges: FRAME frame-rate conversion, duration quantization and MP4 encoding; no added graphics, music or narration. This derivative is provided under CC BY-SA 4.0.\n');
console.log(JSON.stringify({ final, defects: qa.defects }));

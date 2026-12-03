/** Record only review actually performed. Still observations do not assert playback or independence. */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import * as frame from '../../packages/engine/src/api.ts';
const base = path.resolve('renders/creative-recovery');
const project = path.join(base, 'checkpoint');
const review = JSON.parse(await fs.readFile(path.join(base, 'checkpoint-review.json'), 'utf8'));
const observations: Record<string, string> = {
  '0': 'The title and schematic label fit above the presenter. Grid and compute nodes are separated. The source remains visibly soft; no caption or punch zoom covers the speaker.',
  '18.4': 'The concluding image preserves the same visual system and presenter framing. The heat-rejection caveat is legible. Source compression and bright wall highlights remain; the diagram does not hide the speaker.',
};
const qa = await frame.inspect({ project, actor: 'agent', detail: 'standard', outRoots: [base] }, {
  what: 'qa', file: path.join(project, 'renders/after.mp4'), constraints: { minimal: true }, genre: 'educational',
  reviewEvidence: { reviewerKind: 'agent-self-review', inspectedFrames: [
    ...review.frames.filter((f: any) => observations[String(f.t)]).map((f: any) => ({ path: f.file, time: f.t, observation: observations[String(f.t)]! })),
    { path: path.join(base, 'inspection/pulse-after-4s.png'), time: 4, observation: 'The amber pulse now sits on the horizontal supply arrow, left of compute. The earlier authoring error placed it beyond the compute node.' },
    { path: path.join(base, 'inspection/pulse-after-12s.png'), time: 12.5, observation: 'The second amber pulse stays on the supply arrow as solar replaces grid; it no longer crosses the heat cue at the right.' },
  ], summary: 'Provisional review of sampled encoded frames only. Complete motion playback, auditory judgment, audience comprehension and independent acceptance remain open.' },
});
await fs.writeFile(path.join(base, 'checkpoint-qa-self-review.json'), JSON.stringify(qa, null, 2));
const natureProject = path.join(base, 'nature');
const nature = await frame.inspect({ project: natureProject, actor: 'agent', detail: 'standard' }, {
  what: 'qa', file: 'renders/approach.mp4', genre: 'documentary', constraints: { minimal: true, graphics: false },
  reviewEvidence: { reviewerKind: 'agent-self-review', inspectedFrames: [{ path: path.join(natureProject, 'renders/approach-sheet.jpg'), observation: 'Five encoded contact-sheet frames retain all three birds and the ground texture within a fixed wide view. Their sampled positions change without any added typography or graphic overlays.' }], summary: 'A five-second source-preserving observation; this is limited cross-footage evidence, not broad documentary or auditory acceptance.' },
});
await fs.writeFile(path.join(base, 'nature-qa-self-review.json'), JSON.stringify(nature, null, 2));
const hash = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const files = ['checkpoint/renders/before.mp4', 'checkpoint/renders/first-treatment-preview.mp4', 'checkpoint/renders/before-current.mp4', 'checkpoint/renders/before-motion-fix.mp4', 'checkpoint/renders/after.mp4', 'nature/renders/approach.mp4'];
const manifest = await Promise.all(files.map(async (file) => ({ file, bytes: (await fs.stat(path.join(base, file))).size, sha256: await hash(path.join(base, file)) })));
const quarantineFile = 'C:/Users/Poojak Doshi/.gemini/antigravity/scratch/agentproof-production/.tmep/preferences/default.json';
const quarantine = JSON.parse(await fs.readFile(path.join(base, 'quarantine-baseline.json'), 'utf8'));
await fs.writeFile(path.join(base, 'evidence.json'), JSON.stringify({ evidenceTier: 'real-footage-controller-authored-sampled-output-review', artifacts: manifest, technical: { explanatoryDefects: qa.defects, observationalDefects: nature.defects }, artistic: { status: 'provisional-agent-self-review', independentReview: false, humanAcceptance: false, completeAudioVideoPlaybackVerified: false }, quarantine: { count: quarantine.quarantined, active: quarantine.active, unchanged: quarantine.sha256 === await hash(quarantineFile) } }, null, 2));
console.log(JSON.stringify({ explanatoryDefects: qa.defects, observationalDefects: nature.defects, review: (qa.critique as any).evaluationLayers.visualReview.status }));

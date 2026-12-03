/** Reproducible independent checkpoint. Public engine facade only; no timeline mutation. */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import * as frame from '../../packages/engine/src/api.ts';

const project = path.resolve('renders/creative-recovery/checkpoint');
const ctx: frame.Ctx = { project, actor: 'agent', detail: 'standard' };
const mode = process.argv[2] ?? 'before';
const write = async (name: string, value: unknown) => fs.writeFile(path.join(project, '..', name), JSON.stringify(value, null, 2));
const text = (id: string, label: string, x: number, y: number, w: number, size: string, extra = {}) =>
  ({ id, kind: 'text', render: 'canvas', text: label, x, y, w, h: size === 'head' ? .05 : .025, pad: 0, style: size, ...extra });
const ink = '#18383C', gold = '#A46316';
const appear = (at: number) => [{ t: 0, o: 0 }, { t: at, o: 0 }, { t: at + .45, o: 1, e: 'out' }];

if (mode === 'before') {
  await frame.edit(ctx, { ops: [
    { op: 'format', ratio: '9:16', fps: 30 },
    { op: 'keep', src: 'v5', ranges: [[.20, 8.60]] },
    { op: 'keep', src: 'v6', ranges: [[.10, 5.90]], append: true },
    { op: 'keep', src: 'v7', ranges: [[.10, 4.40]], append: true },
    { op: 'captions', style: 'none' },
    { op: 'frame', base: 1, push: 0 },
  ] });
} else if (mode === 'after') {
  // One persistent mechanism: incoming power changes, computation and heat remain.
  const beforeSolar = [{ t: 0, o: 1 }, { t: 8.40, o: 1 }, { t: 8.85, o: 0, e: 'io' }];
  const solar = appear(8.55);
  await frame.edit(ctx, { ops: [
    { op: 'scene', id: 'powerLedger', spec: {
      v: 1, at: 0, duration: 18.5, ratio: '9:16',
      styles: [
        { id: 'head', font: 'bold', size: 70, color: ink },
        { id: 'label', font: 'bold', size: 34, color: ink },
        { id: 'note', font: 'regular', size: 36, color: '#405B5E' },
      ],
      layers: [
        text('heading', 'A power question.', .44, .115, .69, 'head'),
        text('schematic', 'ENERGY FLOW / SCHEMATIC', .44, .16, .68, 'note'),
        { id: 'grid', kind: 'path', d: 'M 8 90 L 34 10 L 60 90 M 20 55 L 48 55 M 26 36 L 42 36 M 6 26 L 62 26 M 2 43 L 66 43 M 8 90 L 48 55 M 60 90 L 20 55', view: { w: 68, h: 100 }, x: .21, y: .22, w: .10, h: .065, stroke: 3, style: 'label', keys: beforeSolar, overlap: true },
        text('gridLabel', 'GRID', .21, .267, .20, 'label', { keys: [{ t: 0, o: 1 }, { t: 8.35, o: 1 }, { t: 8.55, o: 0, e: 'io' }] }),
        { id: 'sun', kind: 'ellipse', x: .21, y: .219, w: .065, h: .037, fill: '#E2A64A', keys: solar },
        { id: 'rays', kind: 'path', d: 'M 50 0 L 50 12 M 50 88 L 50 100 M 0 50 L 12 50 M 88 50 L 100 50 M 15 15 L 24 24 M 76 76 L 85 85 M 15 85 L 24 76 M 76 24 L 85 15', view: { w: 100, h: 100 }, x: .21, y: .219, w: .12, h: .068, stroke: 3, style: 'label', keys: solar, overlap: true },
        text('solarLabel', 'SOLAR', .21, .267, .20, 'label', { keys: appear(8.6) }),
        { id: 'power', kind: 'path', d: 'M 0 10 L 100 10 L 89 0 M 100 10 L 89 20', view: { w: 100, h: 20 }, x: .435, y: .22, w: .26, h: .022, stroke: 3, style: 'label', draw: [{ t: 0, to: 0 }, { t: 2.0, to: 0 }, { t: 3.0, to: 1, e: 'io' }] },
        { id: 'packet', kind: 'ellipse', x: .31, y: .22, w: .014, h: .008, fill: gold, keys: [{ t: 0, o: 0 }, { t: 3.1, x: 0, o: 0 }, { t: 3.2, o: 1 }, { t: 4.5, x: .25, o: 1, e: 'io' }, { t: 4.7, o: 0 }, { t: 11.6, x: 0, o: 0 }, { t: 11.8, o: 1 }, { t: 13.2, x: .25, o: 1, e: 'io' }, { t: 13.4, o: 0 }], overlap: true },
        { id: 'chip', kind: 'path', d: 'M 24 24 L 76 24 L 76 76 L 24 76 Z M 36 36 L 64 36 L 64 64 L 36 64 Z M 34 10 L 34 24 M 50 10 L 50 24 M 66 10 L 66 24 M 34 76 L 34 90 M 50 76 L 50 90 M 66 76 L 66 90 M 10 34 L 24 34 M 10 50 L 24 50 M 10 66 L 24 66 M 76 34 L 90 34 M 76 50 L 90 50 M 76 66 L 90 66', view: { w: 100, h: 100 }, x: .68, y: .22, w: .16, h: .09, stroke: 3, style: 'label' },
        text('computeLabel', 'COMPUTE', .68, .282, .23, 'label'),
        { id: 'heat', kind: 'path', d: 'M 5 60 C 45 40 -25 20 15 0 M 35 60 C 75 40 5 20 45 0 M 65 60 C 105 40 35 20 75 0', view: { w: 90, h: 60 }, x: .80, y: .204, w: .07, h: .033, stroke: 2, style: 'note', keys: appear(6.65) },
        text('caveat', 'Solar power still needs heat rejection.', .44, .325, .72, 'note', { keys: appear(12.8) }),
      ],
    } },
    { op: 'audio', hp: 75, comp: 'light', fadeIn: .012, fadeOut: .02 },
    { op: 'loudness', lufs: -16 },
  ] });
}
if (mode === 'qa') {
  await write('checkpoint-qa.json', await frame.inspect(ctx, { what: 'qa', file: 'renders/after.mp4', constraints: { minimal: true }, genre: 'educational' }));
  await write('checkpoint-review.json', await frame.inspect(ctx, { what: 'review', file: 'renders/after.mp4', maxFrames: 8, width: 640 }));
} else {
  const baseline = mode === 'baseline';
  const r = await frame.render(ctx, { preview: mode !== 'final' && !baseline, ...(baseline && { rev: 1 }), out: `renders/${baseline ? 'before-current' : mode === 'final' ? 'after' : mode}.mp4`, frames: 6, parallel: 1, wait: 1000 });
  await write(`${mode}-render.json`, r);
  console.log(JSON.stringify(r));
}

/**
 * The paper edit through the public interface: `inspect sentences` numbers the cut's sentences and reads their roles;
 * the `story` op labels them (here as the driving agent would, for a language FRAME has no lexicon for), cuts one, and
 * the labels survive the cut and a later cut; the fit to the structure follows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as api from '../packages/engine/src/api.ts';
import { research } from '../packages/engine/src/research.ts';
import { ffmpeg } from '../packages/media/src/ffmpeg.ts';

const w = (t: string, s0: number) => t.split(' ').map((x, i) => ({ w: x, s: s0 + i * 0.33, e: s0 + i * 0.33 + 0.25 }));
const SCRIPT = [
  ['¿Por qué tu agente lo olvida todo?', 0.3],
  ['Gasta demasiados tokens cada día.', 3.2],
  ['Esto no importa nada aquí.', 6.0],
  ['Te presento Recall, la memoria de tu agente.', 8.6],
  ['Sígueme para más.', 12.4],
] as const;

test('story: label sentences in any language, cut one, keep the labels through later cuts', { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-story-'));
  try {
    const ctx: api.Ctx = { project: dir, detail: 'minimal' };
    const talk = path.join(dir, 'talk.mp4');
    await ffmpeg({ args: ['-f', 'lavfi', '-i', 'testsrc2=s=320x568:r=30:d=14', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=14', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', talk] });
    await api.importMedia(ctx, { paths: [talk] });
    const tf = path.join(dir, 'w.json');
    await writeFile(tf, JSON.stringify({ language: 'es', words: SCRIPT.flatMap(([t, s]) => w(t, s)) }));
    await api.transcribe(ctx, { asset: 'v1', file: tf });
    await api.edit(ctx, { ops: [{ op: 'format', ratio: '9:16' }, { op: 'keep', src: 'v1', ranges: [[0, 14]] }] });

    // research comes before the paper edit; with no web, the built-in guide stands in (said aloud)
    assert.match((await api.inspect(ctx, { what: 'next' }) as any).next, /video_research/);
    await research(ctx, { action: 'save', offline: true, genre: 'generic' });
    const gates = await api.inspect(ctx, { what: 'next' }) as any;
    assert.match(gates.stages.join('\n'), /done footage[\s\S]*done research[\s\S]*done words: transcribed \(es\)[\s\S]*done cut[\s\S]*todo paper edit/);
    assert.match(gates.next, /sentences/);

    const before = await api.inspect(ctx, { what: 'sentences' }) as any;
    assert.equal(before.lang, 'es');
    assert.match(before.lexicon, /none/);
    assert.equal(before.sentences.length, 5);
    assert.match(before.sentences[0], /^1 0\.3-\S+ hook~/);

    const ed = await api.edit({ ...ctx, detail: 'debug' }, { ops: ['story problem-solution 2=problem 3=cut 4=reveal 5=cta'] }) as any;
    assert.ok(JSON.stringify(ed).includes('story problem-solution: 3 sentences labelled, 1 cut (3)'), JSON.stringify(ed.notes ?? ed));
    const after = await api.inspect(ctx, { what: 'sentences' }) as any;
    assert.equal(after.sentences.length, 4, after.sentences.join('\n'));
    assert.deepEqual(after.sentences.map((l: string) => l.split(' ')[2]), ['hook~0.8', 'problem', 'reveal', 'cta']);
    assert.equal(after.structure.id, 'problem-solution');
    assert.deepEqual(after.structure.missing, []);
    assert.match((await api.inspect(ctx, { what: 'next' }) as any).stages.join('\n'), /done paper edit: problem-solution/);

    // A later cut (the first two words) moves every time; the labels follow their words.
    await api.edit(ctx, { ops: [{ op: 'cut', from: 0, to: 0.9 }] });
    const later = await api.inspect(ctx, { what: 'sentences' }) as any;
    assert.deepEqual(later.sentences.map((l: string) => l.split(' ')[2]), ['hook~0.8', 'problem', 'reveal', 'cta'], later.sentences.join('\n'));

    // The self-check holds the cut to the chosen structure: relabelling the reveal leaves a must-have beat missing.
    const fine = await api.inspect(ctx, { what: 'check' }) as any;
    assert.ok(!JSON.stringify(fine).includes('missing-beat'), JSON.stringify(fine));
    await api.edit(ctx, { ops: ['story 3=example'] });
    const short = await api.inspect(ctx, { what: 'check' }) as any;
    assert.ok(JSON.stringify(short).includes('missing-beat'), JSON.stringify(short));

    // A sentence that is not there, or a role that is not one, is refused.
    await assert.rejects(api.edit(ctx, { ops: ['story problem-solution 9=hook'] }), /not in 1-4/);
    await assert.rejects(api.edit(ctx, { ops: ['story problem-solution 1=villain'] }), /unknown role/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

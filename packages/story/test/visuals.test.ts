import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planVisuals, type VWord } from '../src/visuals.ts';
import { loadStylePack } from '../src/style-pack.ts';
import { canvasModule } from '../../motion/src/vector.ts';

const pack = loadStylePack('story-explainer');
const T = pack.look.theme;

/** The owner's reel, as said (caption fixes applied), each sentence spread evenly over its span. */
const SENTENCES: [number, string][] = [
  [0.1, 'People are editing professional style videos using Claude Code, but I see two major problems in it.'],
  [6.0, 'The first problem is that it is taking too much token usage in just editing of one video.'],
  [10.9, 'The second problem is that only Claude have the better intelligence of editing videos than any other agent.'],
  [16.6, 'I also tried to edit videos using Antigravity or Codex.'],
  [20.1, 'The outputs were very interesting Antigravity and Codex both have made my video trash just zoom in and zoom out'],
  [27.9, 'Just to challenge this problem, I developed FRAME, a free open source intelligence for your AI agent to edit your videos professionally.'],
  [36.6, 'It will decrease your token usage by up to 36% and it has 39 total skills so Codex or Antigravity can also edit videos professionally like Claude do.'],
  [46.9, 'So it is not necessary to have Claude just to edit videos you can now use Antigravity or Codex with FRAME just follow me and comment FRAME.'],
  [55.5, "I will share you its link and don't forget to save this video."],
];
const DUR = 59;
function reel(): { words: VWord[]; pages: number[] } {
  const words: VWord[] = [], pages: number[] = [];
  SENTENCES.forEach(([t0, s], i) => {
    const toks = s.split(' '), end = (SENTENCES[i + 1]?.[0] ?? DUR) - 0.1, d = (end - t0) / toks.length;
    toks.forEach((w, k) => { words.push({ w, s: +(t0 + k * d).toFixed(3), e: +(t0 + (k + 0.85) * d).toFixed(3) }); if (k % 3 === 0) pages.push(words.at(-1)!.s); });
  });
  // Pages of three words that start again with each sentence, like the pack's captions.
  return { words, pages };
}
const plan = () => {
  const { words, pages } = reel();
  return planVisuals({ words, dur: DUR, theme: T, pageStarts: pages, hookFull: pack.layout.hookFull[0], maxSplitRun: pack.layout.maxSplitRun, captionFont: 'semibold' });
};
const scenes = (p: ReturnType<typeof plan>) => p.ops.filter((o) => o.op === 'scene') as { id: string; spec: { at: number; duration: number; layers: Record<string, unknown>[] } }[];
const texts = (s: { spec: { layers: Record<string, unknown>[] } }) => s.spec.layers.filter((l) => l.kind === 'text').map((l) => String(l.text));

test('each beat of the reel gets the kind its words call for', () => {
  const p = plan();
  assert.deepEqual(p.beats.map((b) => b.kind), ['hook', 'problem', 'lockin', 'names', 'verdict', 'reveal', 'change', 'count', 'swap', 'cta']);
  assert.equal(p.brand, 'FRAME');
  assert.ok(p.names.includes('Antigravity') && p.names.includes('Codex'));
  // One sentence with two figures splits into two beats; the names it then credits are the count's details.
  // "Antigravity and Codex" is never cut apart.
  assert.match(p.beats[6]!.text, /36%$/);
  assert.match(p.beats[7]!.text, /^and it has 39 total skills so Codex or Antigravity can also edit videos professionally like Claude do\.$/);
  assert.match(p.beats[4]!.text, /Antigravity and Codex both/);
  // The call to action starts its own beat, with the "just" before it, and runs on into "save this video".
  assert.match(p.beats[9]!.text, /^just follow me .* save this video\.$/);
  assert.deepEqual(p.beats[1]!.chapter, { n: 1, label: 'TOKEN USAGE' });
  assert.deepEqual(p.beats[2]!.chapter, { n: 2, label: 'ONLY CLAUDE' });
});

test('splits for the panels, full face for the hook, the reveal and a weak list when a split runs long', () => {
  const p = plan();
  assert.equal(p.windows.length, 3);
  const [w1, w2, w3] = p.windows;
  assert.ok(w1!.at > 5.5 && w1!.at <= 6.0, `first split starts on the first problem, not in the hook (${w1!.at})`);
  // The run limit holds unless strong panels follow each other (change, count, swap, call to action): then up to 1.8×.
  assert.ok(Math.min(w1!.until, DUR) - w1!.at <= pack.layout.maxSplitRun + 0.5 && Math.min(w2!.until, DUR) - w2!.at <= pack.layout.maxSplitRun + 0.5);
  assert.ok(Math.min(w3!.until, DUR) - w3!.at <= pack.layout.maxSplitRun * 1.8 + 0.5);
  assert.ok(w2!.at >= 20 && w3!.at >= 36.5, 'the reveal (27.9-36.6) stays full face');
  assert.ok(p.beats[3]!.full, 'the weak name list gives the face back');
  assert.deepEqual(w3!.beats.map((k) => p.beats[k]!.kind), ['change', 'count', 'swap', 'cta']);
  const layout = p.ops.filter((o) => o.op === 'layout');
  assert.deepEqual(layout[0], { op: 'layout', kind: 'full', at: 0, until: DUR + 1 });
  assert.equal(layout.filter((o) => o.kind === 'split').length, 3);
  // Switches land a frame before a caption page, never inside one.
  const { pages } = reel();
  for (const w of p.windows) assert.ok(pages.some((s) => s >= w.at && s - w.at < 0.04), `${w.at} sits just before a page`);
});

test('panels act the claim out and never invent a figure', () => {
  const p = plan(), sc = scenes(p);
  const by = (kind: string) => sc.find((s) => s.id.endsWith(`-${kind}`))!;
  for (const k of ['problem', 'lockin', 'verdict', 'swap']) for (const t of texts(by(k)).filter((x) => !/^0\d  /.test(x))) assert.doesNotMatch(t, /\d/, `${k}: "${t}" shows no number the speaker did not say`);
  assert.ok(texts(by('problem')).includes('Too much'));
  assert.ok(texts(by('lockin')).some((t) => t === 'Claude') && texts(by('lockin')).some((t) => t === 'Antigravity'));
  assert.ok(!texts(by('lockin')).includes('Claude Code'), 'Claude is not compared with Claude Code');
  assert.ok(texts(by('change')).includes('−36%') && texts(by('change')).includes('With FRAME'));
  assert.ok(texts(by('count')).includes('39') && texts(by('count')).includes('total skills'));
  assert.ok(texts(by('swap')).includes('Claude only') && texts(by('swap')).includes('Antigravity or Codex + FRAME'));
  assert.ok(texts(by('cta')).includes('FRAME') && texts(by('cta')).includes('Free · Open source'));
  // The hook's title and the reveal's card are full-face scenes: the title is gone before the first split.
  const title = sc.find((s) => s.id.endsWith('hook-title'))!;
  assert.deepEqual(texts(title), ['Two major problems.']);
  assert.ok(title.spec.at + title.spec.duration <= p.windows[0]!.at + 1e-6);
  assert.deepEqual(texts(sc.find((s) => s.id.endsWith('reveal'))!).sort(), ['FRAME', 'Free', 'Open source']);
});

test('panels sit in an app window with a verdict badge; the verdict strikes each name off as it is said', () => {
  const p = plan(), sc = scenes(p), by = (kind: string) => sc.find((s) => s.id.endsWith(`-${kind}`))!;
  for (const k of ['problem', 'lockin', 'verdict', 'change', 'count', 'swap']) assert.ok(by(k).spec.layers.some((l) => l.id === 'win'), `${k} has its window`);
  assert.ok(!by('cta').spec.layers.some((l) => l.id === 'win'), 'the call to action is its own card');
  assert.ok(texts(by('problem')).includes('TOO MUCH'));
  assert.ok(texts(by('change')).includes('UP TO −36%'));
  assert.ok(texts(by('count')).includes('39 SKILLS'));
  const vd = by('verdict');
  assert.ok(texts(vd).includes('RESULT') && texts(vd).includes('TRASH'));
  const { words } = reel();
  const said = (w: string) => words.find((x) => x.s > vd.spec.at && x.w.replace(/[.,]$/, '') === w)!.s;
  const shown = (id: string) => vd.spec.at + (vd.spec.layers.find((l) => l.id === id)!.keys as { t: number; o?: number }[]).find((k) => (k.o ?? 0) > 0)!.t;
  assert.ok(Math.abs(shown('vd-mark0') - said('Antigravity')) < 0.4, 'Antigravity is struck off when it is said');
  assert.ok(Math.abs(shown('vd-mark1') - said('Codex')) < 0.4, 'Codex is struck off when it is said');
  assert.ok(Math.abs(shown('vd-stamp') - said('trash')) < 0.4, 'the stamp lands on "trash"');
  // Inside a window a panel changes on its beat's first word, so the change panel is still up when "36%" is said.
  const count = by('count'), change = by('change'), countBeat = p.beats.find((x) => x.kind === 'count')!;
  assert.ok(countBeat.t0 - count.spec.at >= 0 && countBeat.t0 - count.spec.at < 0.04, `count starts on "and" (${count.spec.at} vs ${countBeat.t0})`);
  assert.ok(change.spec.at + change.spec.duration > said('36%'), 'the change panel is on screen when its number is said');
  // A window's first panel waits for the picture to finish sliding down (0.3 s) before anything lands on it.
  for (const k of ['problem', 'verdict', 'change']) {
    const win = by(k).spec.layers.find((l) => l.id === 'win')!;
    assert.ok((win.keys as { t: number }[])[0]!.t >= 0.3, `${k}: the window waits for the slide`);
  }
});

test('every key sits inside its layer, and the window ends with the panel sliding away', () => {
  for (const s of scenes(plan())) {
    for (const l of s.spec.layers) {
      const span = (typeof l.end === 'number' ? Math.min(l.end, s.spec.duration) : s.spec.duration) - (typeof l.start === 'number' ? l.start : 0);
      for (const k of (l.keys as { t: number }[] | undefined) ?? []) assert.ok(k.t <= span + 1e-6, `${s.id}/${String(l.id)} key ${k.t} > span ${span}`);
    }
  }
  const lastOfW1 = scenes(plan()).find((s) => s.id.endsWith('-lockin'))!;
  const bd = lastOfW1.spec.layers.find((l) => l.id === 'bd')!;
  assert.ok((bd.keys as { y?: number }[]).at(-1)!.y! < 0, 'the backdrop slides up with the picture');
});

test('captions carry meaning: names blue, problems red, gains green, on a box; seam in splits, chin in full face', () => {
  const p = plan(), cap = p.ops.find((o) => o.op === 'captions') as { emphasisBox: boolean; emphasisWords: string[]; emphasisFont: string; ranges: { from: number; to: number; y: number; accent: string }[] };
  assert.equal(cap.emphasisBox, true);
  assert.equal(cap.emphasisFont, 'semibold', 'key words keep the caption face (no thin serif italic)');
  for (const w of ['Claude', 'Antigravity', 'Codex', 'FRAME', 'trash', '36%', '39', 'decrease', 'two', 'major', 'problems']) assert.ok(cap.emphasisWords.includes(w), w);
  const at = (t: number) => cap.ranges.find((r) => t >= r.from && t < r.to)!;
  const { words } = reel();
  const when = (w: string) => words.find((x) => x.w.replace(/[.,]$/, '') === w)!.s;
  assert.equal(at(when('trash')).accent, T.danger);
  assert.equal(at(when('36%')).accent, T.ok);
  assert.equal(at(when('Code')).accent, T.accent);
  assert.equal(at(when('trash')).y, 0.475, 'on the seam in a split');
  assert.equal(at(when('developed')).y, 0.66, 'under the chin in full face');
  assert.ok(cap.ranges.length <= 32);
  // Each page keeps its own range even when the renderer's start is a millisecond off the planned one.
  const { pages } = reel();
  const idx = (t: number) => cap.ranges.findIndex((r) => t >= r.from && t < r.to);
  for (const pg of pages) assert.ok(idx(pg - 0.001) === idx(pg) && idx(pg + 0.001) === idx(pg) && idx(pg) >= 0, `page at ${pg}`);
  for (const r of cap.ranges.slice(1)) assert.ok(r.from >= cap.ranges[cap.ranges.indexOf(r) - 1]!.to, 'ranges never overlap');
});

test('the face sits in a rounded card while split; the hook names its tool on an app card; credited names join the count', () => {
  const p = plan(), sc = scenes(p), by = (kind: string) => sc.find((s) => s.id.endsWith(`-${kind}`))!;
  const { words } = reel();
  const said = (w: string, after = 0) => words.find((x) => x.s > after && x.w.replace(/[.,]$/, '') === w)!.s;
  // Every split scene frames the bottom half with a hole for the face: dark at the edges, open in the middle.
  const ctx = canvasModule().createCanvas(1, 1).getContext('2d');
  for (const s of sc.filter((x) => /^vs-\d/.test(x.id))) {
    const face = s.spec.layers.find((l) => l.id === 'face')!;
    assert.ok(face && face.fill && face.stroke === 0, `${s.id} has the face frame`);
    const path = new (canvasModule().Path2D)(String(face.d));
    assert.ok(ctx.isPointInPath(path, 10, 480) && ctx.isPointInPath(path, 540, 950), `${s.id}: frame at the edges`);
    assert.ok(!ctx.isPointInPath(path, 540, 480) && !ctx.isPointInPath(path, 70, 480), `${s.id}: the face shows through`);
  }
  // The opening line's tool: what is being done, then its name when said; gone before the hook title.
  const card = sc.find((s) => s.id.endsWith('hook-card'))!, title = sc.find((s) => s.id.endsWith('hook-title'))!;
  assert.ok(texts(card).includes('EDITING PROFESSIONAL STYLE VIDEOS') && texts(card).includes('Claude Code'));
  const nameAt = card.spec.at + (card.spec.layers.find((l) => l.id === 'hc-t')!.keys as { t: number; o?: number }[]).find((k) => (k.o ?? 0) > 0)!.t;
  assert.ok(Math.abs(nameAt - said('Claude')) < 0.4, `the tool's name lands when said (${nameAt})`);
  assert.ok(card.spec.at + card.spec.duration <= title.spec.at + 1e-6, 'the card leaves before the title');
  // "…39 total skills so Codex or Antigravity can also edit videos professionally": ✓ rows with the brand chip.
  const count = by('count');
  assert.ok(['39', 'total skills', 'EDIT VIDEOS PROFESSIONALLY', 'Codex', 'Antigravity'].every((x) => texts(count).includes(x)), texts(count).join('|'));
  assert.equal(texts(count).filter((x) => x === '+ FRAME').length, 2);
  const rowAt = (id: string) => count.spec.at + (count.spec.layers.find((l) => l.id === id)!.keys as { t: number; o?: number }[]).find((k) => (k.o ?? 0) > 0)!.t;
  assert.ok(Math.abs(rowAt('ct-ok-mark0') - said('Codex', 40)) < 0.4 && Math.abs(rowAt('ct-ok-mark1') - said('Antigravity', 40)) < 0.4, 'each row lands when its name is said');
  for (const s of sc) assert.ok(s.spec.layers.length <= 32, `${s.id}: ${s.spec.layers.length} layers`);
});

test('wider faces (another machine) keep every panel and nothing clips', async () => {
  const { diagnoseScenes } = await import('../../motion/src/scene.ts');
  const { emptyTimeline, newClip, visualSceneSchema } = await import('../../core/src/index.ts');
  const { words, pages } = reel();
  for (const fonts of [T.fonts, { ...T.fonts, ui: 'Verdana', strong: 'Arial Black', mono: 'Courier New' }]) {
    const p = planVisuals({ words, dur: DUR, theme: { ...T, fonts }, pageStarts: pages, hookFull: pack.layout.hookFull[0], maxSplitRun: pack.layout.maxSplitRun, captionFont: 'semibold' });
    assert.ok(!p.notes.some((n) => /no panel/.test(n)), `${fonts.mono}: ${p.notes.filter((n) => /no panel/.test(n)).join(' | ')}`);
    const tl = emptyTimeline('9:16', 30);
    tl.clips.push(newClip(tl, 'v1', 0, DUR));
    tl.scenes = scenes(p).map((o) => { const r = visualSceneSchema.parse(o.spec); assert.ok(r.ok, o.id); return { id: o.id, spec: r.value }; });
    const errors = diagnoseScenes(tl, [], {} as never).issues.filter((x) => x.severity === 'error');
    assert.deepEqual(errors.map((x) => x.msg), [], fonts.mono);
  }
});

test('no words, or words with nothing to show, give a full-face reel', () => {
  assert.deepEqual(planVisuals({ words: [], dur: 5, theme: T }).ops, []);
  const words = 'Hello there this is a quiet little update about my week'.split(' ').map((w, k) => ({ w, s: k * 0.4, e: k * 0.4 + 0.3 }));
  const p = planVisuals({ words, dur: 5, theme: T });
  assert.equal(p.windows.length, 0);
  assert.deepEqual(p.ops.filter((o) => o.op === 'layout'), [{ op: 'layout', kind: 'full', at: 0, until: 6 }]);
});

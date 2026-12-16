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

// ---------------------------------------------------------------- a product reel: the product itself on screen
const PRODUCT: [number, string][] = [
  [0.0, 'Open AI has a new model and sometimes Anthropic has a new model or Google has a new tool or some project comes up on GitHub.'],
  [9.6, 'But who tracks them?'],
  [11.3, "That's why I have made AI Multiverse."],
  [14.4, 'You will get AI all over the world.'],
  [18.3, "There are new articles and even one more interesting thing, you can't just see the AI news here, but you can also listen to it and ask questions to agents."],
  [29.3, 'This is my website, you can search on Google, AI Multiverse, AI news, you will get it from there.'],
  [36.1, 'Thank you.'],
  [37.2, 'Use it once and tell me in the comments what else you can add in it.'],
];
const PDUR = 41.8;
function productReel(o: Partial<Parameters<typeof planVisuals>[0]> = {}) {
  const words: VWord[] = [], pages: number[] = [];
  PRODUCT.forEach(([t0, s], i) => {
    const toks = s.split(' '), end = (PRODUCT[i + 1]?.[0] ?? PDUR) - 0.1, d = (end - t0) / toks.length;
    toks.forEach((w, k) => { words.push({ w, s: +(t0 + k * d).toFixed(3), e: +(t0 + (k + 0.85) * d).toFixed(3) }); if (k % 3 === 0) pages.push(words.at(-1)!.s); });
  });
  return planVisuals({ words, dur: PDUR, theme: T, pageStarts: pages, hookFull: pack.layout.hookFull[0], maxSplitRun: pack.layout.maxSplitRun, captionFont: 'semibold',
    names: ['OpenAI', 'Anthropic', 'Google', 'GitHub'], brand: 'AI Multiverse', ...o });
}
const SCREENS = [
  { asset: 'i1', cue: ['made', 'world', 'website'], page: 390 },
  { asset: 'i2', cue: ['articles', 'news'], crop: { x: 0.52, y: 0.26, w: 0.34, h: 0.36 } },
  { asset: 'i3', cue: ['listen', 'ask', 'questions', 'agents'], crop: { x: 0.5, y: 0.345, w: 0.62, h: 0.56 }, point: [0.627, 0.13] as [number, number], aspect: 1.6 },
];

test('a product reel shows the product: its pictures on the reveal and the talk about it, each where its words call for it', () => {
  const p = productReel({ screens: SCREENS, site: { domain: 'aimultiverse.co.in', title: 'The AI Multiverse – Latest AI News, Research & Tools' } });
  const prod = p.beats.filter((b) => b.kind === 'product');
  // The reveal, the articles, the assistant, the search: four pictures in the order the speaker gets to them.
  assert.deepEqual(prod.slice(0, 4).map((b) => b.screen), [0, 1, 2, 0]);
  assert.ok(prod[0]!.text.startsWith("That's why"), 'the reveal itself shows the product');
  assert.ok(/listen/.test(prod[2]!.text) && /website/.test(prod[3]!.text) && prod[3]!.search);
  // No drawn panel stands in for the product: each product scene holds its picture.
  const sc = scenes(p).filter((s) => /-product$/.test(s.id));
  assert.ok(sc.length >= 4);
  for (const s of sc) assert.ok(s.spec.layers.some((l) => l.kind === 'image' && /^i\d$/.test(String(l.asset))), s.id);
  assert.equal((sc[1]!.spec.layers.find((l) => l.id === 'pr-img')!.crop as { x: number }).x, 0.52, 'the crop is passed on');
  // The assistant's picture gets a cursor that clicks when "listen" is said; the search types the product's name.
  const ask = sc[2]!;
  const cur = ask.spec.layers.find((l) => l.id === 'pr-cur-ring')!;
  assert.ok(cur, 'a cursor on the assistant');
  const search = sc[3]!;
  assert.ok(texts(search).includes('AI Multiverse') && texts(search).includes('aimultiverse.co.in'));
  assert.ok(search.spec.layers.some((l) => l.id === 'sr-q' && l.reveal), 'the name is typed');
  // The capture's page width goes with its picture; the result's thumbnail is a glance, not read.
  assert.equal(sc[0]!.spec.layers.find((l) => l.id === 'pr-img')!.page, 390);
  assert.equal(search.spec.layers.find((l) => l.id === 'sr-th')!.glance, true);
  // The aside between two pictures stays in the split; the call to action asks what the speaker asked.
  assert.ok(!p.beats.some((b) => b.text === 'Thank you.'), 'no full-face second between two panels');
  assert.ok(p.beats.find((b) => b.search)!.text.endsWith('Thank you.'));
  const cta = scenes(p).find((s) => /-cta$/.test(s.id))!;
  assert.ok(texts(cta).includes('What else you can add?'), texts(cta).join(' | '));
});

test('without pictures of the product nothing changes: no product beats', () => {
  const p = productReel();
  assert.ok(!p.beats.some((b) => b.kind === 'product'));
  assert.ok(p.beats.some((b) => b.kind === 'reveal'));
});

test('a hook that names several tools gets an alert card for each, when it is said, under a "?" on the question', () => {
  const p = productReel({ screens: SCREENS });
  const st = scenes(p).find((s) => s.id === 'vs-hook-stack')!;
  assert.ok(st, p.notes.join('\n'));
  // "Open AI" said as two words is still OpenAI.
  assert.deepEqual(texts(st).filter((t) => ['OpenAI', 'Anthropic', 'Google', 'GitHub'].includes(t)), ['OpenAI', 'Anthropic', 'Google', 'GitHub']);
  assert.ok(texts(st).includes('NEW MODEL') && texts(st).includes('NEW TOOL') && texts(st).includes('PROJECT'));
  assert.ok(texts(st).includes('?'));
  // Each card lands on its name.
  const at = st.spec.at, card = (j: number) => st.spec.layers.find((l) => l.id === `hs${j}`)!;
  const gh = p.beats[0]!.text.split(' ').indexOf('GitHub.');
  assert.ok(gh > 0);
  for (let j = 0; j < 4; j++) assert.equal((card(j).keys as { o?: number }[])[0]!.o, 0);
  assert.ok(((card(3).keys as { t: number }[])[0]!.t + at) > ((card(0).keys as { t: number }[])[0]!.t + at) + 5);
  assert.ok(!scenes(p).some((s) => s.id === 'vs-hook-card'), 'one tool card would name only the first of them');
});

test('full-face captions sit where the face is not', () => {
  const p = productReel({ captionY: 0.74 });
  const cap = p.ops.find((o) => o.op === 'captions') as { y: number; ranges: { y: number }[] };
  assert.equal(cap.y, 0.74);
  assert.ok(cap.ranges.some((r) => r.y === 0.74));
});

test('inside a window the app window stays up and each picture crosses from the one before: no empty frame', () => {
  const p = productReel({ screens: SCREENS, site: { domain: 'aimultiverse.co.in' } });
  const sc = scenes(p).filter((s) => /-(product|cta)$/.test(s.id));
  const opacity0 = (l: Record<string, unknown>) => ((l.keys as { t: number; o?: number }[] | undefined) ?? [{ t: 0, o: 1 }]).find((k) => k.o !== undefined)!;
  for (const s of sc.slice(1)) {
    const win = s.spec.layers.find((l) => l.id === 'win')!;
    assert.deepEqual(win.keys, [{ t: 0, o: 1 }], `${s.id}: the window is already up`);
    const prev = s.spec.layers.find((l) => l.id === 'prev-img');
    assert.ok(prev && opacity0(prev).o === 1 && opacity0(prev).t === 0, `${s.id}: the last picture is there on its first frame`);
  }
  // The first scene of the window brings its window in.
  assert.notDeepEqual(sc[0]!.spec.layers.find((l) => l.id === 'win')!.keys, [{ t: 0, o: 1 }]);
});

test('a long beat on a tall page scrolls it; a click outside the crop scrolls to it first; a search clicks through to the site', () => {
  const tall = [
    { asset: 'i1', cue: ['made', 'world', 'website'], crop: { x: 0.5, y: 0.16, w: 1, h: 0.275 }, aspect: 0.46 },
    { asset: 'i2', cue: ['articles', 'news'], crop: { x: 0.5, y: 0.24, w: 1, h: 0.275 }, aspect: 0.46 },
    { asset: 'i3', cue: ['ask', 'questions', 'agents', 'listen'], crop: { x: 0.5, y: 0.314, w: 0.72, h: 0.487 }, point: [0.36, 0.858] as [number, number], aspect: 1.14 },
  ];
  const p = productReel({ screens: tall, site: { domain: 'aimultiverse.co.in' } });
  const sc = scenes(p);
  const pan = (id: string) => sc.flatMap((s) => s.spec.layers.filter((l) => l.id === id).map((l) => ({ s, l, pan: l.pan as { y: number; at: number; d: number } | undefined })));
  const scrolled = pan('pr-img').filter((x) => x.pan && x.l.asset === 'i2');
  assert.ok(scrolled.length, 'the articles page scrolls while it is talked over');
  for (const x of scrolled) {
    assert.ok(x.pan!.y > 0.24 && x.pan!.y <= 1 - 0.275 / 2 + 1e-9, 'down the page, never past its end');
    assert.ok(x.pan!.at + x.pan!.d <= x.s.spec.duration + 1e-6, 'and it stops before the beat ends');
  }
  // The question box is below the crop: the page scrolls to it, then the cursor clicks it.
  const ask = pan('pr-img').find((x) => x.l.asset === 'i3')!;
  assert.ok(ask.pan && ask.pan.y > 0.314, 'scrolled down to the box');
  const ring = ask.s.spec.layers.find((l) => l.id === 'pr-cur-ring')!;
  assert.ok((ring.keys as { t: number }[])[0]!.t >= ask.pan!.at + ask.pan!.d, 'the click comes once the box is in view');
  // After the cursor clicks the result, the site comes up.
  const search = sc.find((s) => s.spec.layers.some((l) => l.id === 'sr-q'))!;
  const home = search.spec.layers.find((l) => l.id === 'sr-home')!;
  const click = (search.spec.layers.find((l) => l.id === 'sr-cur-ring')!.keys as { t: number }[])[0]!.t;
  assert.ok(home && (home.keys as { t: number }[])[0]!.t > click, 'the click goes through to the site');
});

test('with pictures of the product the call to action is a comment under the product, up from its first frame', () => {
  const p = productReel({ screens: SCREENS, site: { domain: 'aimultiverse.co.in' } });
  const cta = scenes(p).find((s) => /-cta$/.test(s.id))!;
  assert.ok(cta.spec.layers.some((l) => l.id === 'cta-img' && /^i\d$/.test(String(l.asset))), 'the product is on the card');
  assert.ok(texts(cta).includes('aimultiverse.co.in') && texts(cta).includes('Post') && texts(cta).includes('Posted'));
  const typed = cta.spec.layers.find((l) => l.id === 'cta-c')!;
  assert.equal(typed.text, 'What else you can add?');
  assert.ok(typed.reveal, 'the comment is typed');
  assert.ok(!texts(cta).includes('Follow for more'), 'no generic follow card');
});

test('captions under panels are whole phrases, each page shown at once', () => {
  const cap = productReel({ screens: SCREENS }).ops.find((o) => o.op === 'captions')!;
  assert.equal(cap.motion, 'phrase');
  assert.equal(cap.maxWords, 4);
  assert.equal((productReel({ screens: SCREENS, captionWords: 6 }).ops.find((o) => o.op === 'captions')!).maxWords, 6, 'a larger page is kept');
});

test('a face in the split is framed from the measured head: its height set, its chin clear of the card edge', () => {
  const p = productReel({ screens: SCREENS, head: { x: 0.5, y: 0.557, h: 0.238 } });
  const lay = p.ops.filter((o) => o.op === 'layout' && o.kind === 'split') as { shift: number; zoom?: number }[];
  assert.ok(lay.length);
  for (const l of lay) {
    const z = l.zoom ?? 1;
    assert.ok(Math.abs(0.238 * z - 0.3) < 0.01, 'the head fills 30% of the frame height');
    const y = 0.5 + z * (0.557 - 0.5) + l.shift;
    assert.ok(Math.abs(y - 0.72) < 0.01, 'centred in the lower card');
    assert.ok(y + (0.238 * z) / 2 < 0.97, 'the chin above the frame edge');
  }
});

test('the visuals are heard: one sound per moment, none closer than 0.18 s, each at its own level', () => {
  const p = plan();
  const sfx = p.ops.filter((o) => o.op === 'sfx') as { kind: string; at: number; vol: number }[];
  assert.ok(sfx.length >= 8, `sounds on the panels, cards and clicks (${sfx.length})`);
  for (let k = 1; k < sfx.length; k++) assert.ok(sfx[k]!.at - sfx[k - 1]!.at >= 0.18 - 1e-9, `${sfx[k - 1]!.at} then ${sfx[k]!.at}`);
  const kinds = new Set(sfx.map((s) => s.kind));
  for (const k of ['whoosh', 'swoosh', 'pop']) assert.ok(kinds.has(k), `a ${k}: ${[...kinds].join(', ')}`);
  assert.ok(sfx.every((s) => s.vol <= -12), 'under the voice');
});

test('named tools show their own colour, and a brand kit, end card and progress line come when asked', () => {
  const { words, pages } = reel();
  const p = planVisuals({ words, dur: DUR, theme: { ...T, accent: '#FF5A1F' }, pageStarts: pages, hookFull: pack.layout.hookFull[0], maxSplitRun: pack.layout.maxSplitRun,
    names: ['Claude', 'Codex', 'Antigravity'], site: { domain: 'frame.dev' }, end: { d: 2.5, follow: 'Follow for daily AI news' }, progress: true });
  const sc = scenes(p);
  const hook = sc.find((s) => s.spec.layers.some((l) => String(l.id).startsWith('hs0')));
  if (hook) {
    const fills = hook.spec.layers.filter((l) => /^hs\d-ic$/.test(String(l.id))).map((l) => l.fill);
    assert.ok(fills.includes('#D97757'), `Claude in its clay colour (${fills.join(', ')})`);
  }
  const end = sc.find((s) => s.id.endsWith('end'))!;
  assert.ok(end, 'an end card');
  assert.equal(end.spec.at, DUR);
  assert.equal(end.spec.duration, 2.5);
  assert.ok(texts(end).includes('frame.dev') && texts(end).includes('Follow for daily AI news'));
  assert.ok(end.spec.layers.some((l) => String(l.id).startsWith('end-following')), 'the follow button is clicked');
  const prog = sc.find((s) => s.id.endsWith('progress'))!;
  assert.equal(prog.spec.duration, DUR + 2.5);
  const bar = prog.spec.layers.find((l) => l.id === 'pg-bar')!;
  assert.equal(bar.fill, '#FF5A1F', 'the brand colour');
  const sfx = p.ops.filter((o) => o.op === 'sfx') as { kind: string; at: number }[];
  assert.ok(sfx.some((s) => s.kind === 'chime' && s.at >= DUR), 'the end card is heard');
  // Without them, none.
  assert.ok(!scenes(plan()).some((s) => s.id.endsWith('end') || s.id.endsWith('progress')));
});

test('a short question in full face is a punch line: bigger, its words landing one by one', () => {
  const words: VWord[] = [];
  const say = (t0: number, s: string) => s.split(' ').forEach((w, k) => words.push({ w, s: +(t0 + k * 0.3).toFixed(3), e: +(t0 + k * 0.3 + 0.25).toFixed(3) }));
  say(0.2, 'Want to know the secret?');
  say(2.0, 'It is a free open source tool that you can use today for every video you make');
  const pages = [0.2, 2.0, 2.9, 3.8, 4.7, 5.6];
  const p = planVisuals({ words, dur: 7.5, theme: T, pageStarts: pages, hookFull: pack.layout.hookFull[0], maxSplitRun: pack.layout.maxSplitRun });
  const cap = p.ops.find((o) => o.op === 'captions') as { ranges: { from: number; to: number; scale?: number; motion?: string }[] };
  const r0 = cap.ranges.find((r) => r.from <= 0.2 && r.to > 0.2)!;
  assert.equal(r0.motion, 'pop');
  assert.ok((r0.scale ?? 1) > 1.2);
  assert.ok(cap.ranges.filter((r) => r.scale).every((r) => r.to <= 2.0), 'only the question');
});

test('a screen recording plays in the window, cut so its click lands on the cue word, and is heard clicking', () => {
  const rec = { asset: 'v9', cue: ['listen', 'ask', 'questions', 'agents'], video: 8, clicks: [3], aspect: 1.684 };
  const p = productReel({ screens: [SCREENS[0]!, SCREENS[1]!, rec], site: { domain: 'aimultiverse.co.in' } });
  const sc = scenes(p).filter((s) => /-product$/.test(s.id));
  const withRec = sc.find((s) => s.spec.layers.some((l) => l.kind === 'video' && l.asset === 'v9'))!;
  assert.ok(withRec, 'the recording is shown');
  const v = withRec.spec.layers.find((l) => l.kind === 'video') as unknown as { in: number; start: number; end: number };
  assert.ok(v.in >= 0 && v.in + (v.end - v.start) <= 8 + 1e-9, `within the recording (in ${v.in}, ${v.start}-${v.end})`);
  assert.ok(!withRec.spec.layers.some((l) => String(l.id).startsWith('pr-cur')), 'its own cursor, no drawn one');
  // Its click, at 3 s into it, falls on "listen".
  const listen = p.beats.find((b) => /listen/.test(b.text))!;
  const w = productWords().find((x) => x.w.toLowerCase().startsWith('listen'))!;
  const clickAt = withRec.spec.at as number + v.start + (3 - v.in);
  assert.ok(Math.abs(clickAt - w.s) < 0.15, `click ${clickAt} vs "listen" ${w.s} (beat from ${listen.t0})`);
  const sfx = p.ops.filter((o) => o.op === 'sfx') as { kind: string; at: number }[];
  assert.ok(sfx.some((s) => s.kind === 'ui-click' && Math.abs(s.at - clickAt) < 0.2), `a click sound at ${clickAt}`);
  // A search after it still shows a still picture as its thumbnail.
  for (const s of scenes(p)) for (const l of s.spec.layers) if (l.id === 'sr-th') assert.notEqual(l.asset, 'v9');
});

function productWords(): VWord[] {
  const words: VWord[] = [];
  PRODUCT.forEach(([t0, s], i) => {
    const toks = s.split(' '), end = (PRODUCT[i + 1]?.[0] ?? PDUR) - 0.1, d = (end - t0) / toks.length;
    toks.forEach((w, k) => words.push({ w, s: +(t0 + k * d).toFixed(3), e: +(t0 + (k + 0.85) * d).toFixed(3) }));
  });
  return words;
}

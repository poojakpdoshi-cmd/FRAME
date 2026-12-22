import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, emptyTimeline, newClip, visualSceneSchema } from '../../core/src/index.ts';
import { diagnoseScenes } from '../../motion/src/scene.ts';
import { compileDiagram, contrast, DIAGRAM_KINDS, DIAGRAM_LIMITS, ICON_KEYWORDS, iconForLabel, THEMES, validateDiagram, type DiagramKind, type DiagramRatio, type DiagramSpec } from '../src/diagrams.ts';

const LABELS = ['Collect the raw footage', 'Sort clips by scene', 'Trim the dead air', 'Add motion graphics', 'Mix the final audio', 'Export and publish'];
const DATES = ['1991', '1998', '2007', '2015', '2024'];
const itemsOf = (n: number, kind: DiagramKind) => Array.from({ length: n }, (_, i) => ({
  label: LABELS[i % LABELS.length]!, ...(kind === 'timeline' && { note: DATES[i] }), ...(kind === 'compare' && { good: i % 2 === 1 }),
  ...(kind === 'tree' && i < 3 && { note: 'First|Second' }),
}));
function specFor(kind: DiagramKind, n: number): DiagramSpec {
  const base: DiagramSpec = { kind, title: kind === 'headline' ? 'Stop editing *by hand*' : 'A title that is quite long indeed', items: itemsOf(n, kind) };
  if (kind === 'hub' || kind === 'tree') base.center = { label: 'The centre' };
  if (kind === 'venn') base.center = { label: 'Overlap' };
  if (kind === 'stat') { base.items = [{ label: 'faster edits', value: 85 }]; base.unit = '%'; }
  if (kind === 'compare') base.columnTitles = ['Old', 'New'];
  if (kind === 'scene') { base.character = { action: n ? 'present' : 'wave' }; if (n) base.prop = 'rocket'; }
  return base;
}
const sizes = (kind: DiagramKind) => [DIAGRAM_LIMITS[kind].min, DIAGRAM_LIMITS[kind].max];
const wrap = (content: object, ratio: DiagramRatio, duration = 6) => ({ v: 1, at: 0, duration, ratio, ...content });
type L = { id: string; kind: string; x: number; y: number; w: number; h: number; bleed?: boolean; keys?: { t: number; o?: number }[] };
const entranceOf = (keys: { t: number; o?: number }[]) => keys[keys.findIndex((k) => (k.o ?? 0) > 0) - 1]!.t;

for (const ratio of ['9:16', '1:1', '16:9'] as const) {
  for (const kind of DIAGRAM_KINDS) {
    for (const n of sizes(kind)) {
      test(`${kind} x${n} (${ratio}): parses, stays in the safe area, cards clear, type >= 40, ordered entrances`, () => {
        const { content, cues } = compileDiagram(specFor(kind, n), { duration: 6, ratio, theme: 'midnight' });
        const parsed = visualSceneSchema.parse(wrap(content, ratio));
        assert.ok(parsed.ok, JSON.stringify((parsed as { issues?: unknown }).issues));
        const layers = content.layers as unknown as L[];
        assert.ok(layers.length <= 32);
        // the background comes first
        assert.deepEqual(layers.slice(0, 2).map((l) => l.id), ['bg', 'glow0']); // later glows/grid may be dropped to stay under 32 layers
        const bgCount = layers.findIndex((l) => !['bg', 'grid'].includes(l.id) && !l.id.startsWith('glow'));
        assert.ok(layers.slice(0, bgCount).every((l) => l.bleed), 'background layers are first and bleed');
        assert.ok(layers.slice(bgCount).every((l) => !(l.id === 'bg' || l.id === 'grid' || l.id.startsWith('glow'))));
        // every non-bleed layer sits inside the safe area; on 9:16 the bottom 22% is clear
        const yTop = ratio === '9:16' ? 0.1 : 0.08, yBot = ratio === '9:16' ? 0.78 : 0.92;
        for (const l of layers.filter((x) => !x.bleed && x.id !== 'ring')) {
          assert.ok(l.x - l.w / 2 >= 0.06 - 1e-3 && l.x + l.w / 2 <= 0.94 + 1e-3, `${l.id} x ${l.x - l.w / 2}..${l.x + l.w / 2}`);
          assert.ok(l.y - l.h / 2 >= yTop - 1e-3 && l.y + l.h / 2 <= yBot + 1e-3, `${l.id} y ${l.y - l.h / 2}..${l.y + l.h / 2}`);
        }
        // no two cards overlap
        const cards = layers.filter((l) => l.kind === 'rrect' && /^card/.test(l.id));
        for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
          const a = cards[i]!, b = cards[j]!;
          const hit = Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;
          assert.ok(!hit, `${a.id} overlaps ${b.id}`);
        }
        assert.ok(content.styles.every((s) => s.size >= 40), 'font sizes');
        assert.ok(cues.every((t, i) => !i || t > cues[i - 1]!), `cues ascend: ${cues}`);
        const entrances = layers.filter((l) => /^card\d+$/.test(l.id) && l.keys).sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4))).map((l) => entranceOf(l.keys!));
        assert.ok(entrances.every((t, i) => !i || t > entrances[i - 1]!), `card entrances ascend: ${entrances}`);
        assert.ok(content.camera && content.camera.length >= 2);
      });
    }
  }
}

test('every kind passes the scene diagnostics (clipping, collisions, safe area) at its largest size on 9:16', () => {
  for (const kind of DIAGRAM_KINDS) {
    const { content } = compileDiagram(specFor(kind, DIAGRAM_LIMITS[kind].max), { duration: 6 });
    const spec = wrap(content, '9:16');
    const tl = emptyTimeline();
    tl.clips = [newClip(tl, 'v1', 0, 8)];
    const assets = { v1: { kind: 'video', dur: 8 } };
    const withScene = applyOps(tl, [{ op: 'scene', spec }], { assets, transcripts: {} }).tl;
    assert.deepEqual(diagnoseScenes(withScene, [], new Map(Object.entries(assets))).issues, [], kind);
  }
});

test('items appear at their cue and otherwise spread over 15%-75% of the scene', () => {
  const spec: DiagramSpec = { kind: 'flow', items: [{ label: 'One' }, { label: 'Two' }, { label: 'Three' }] };
  assert.deepEqual(compileDiagram(spec, { duration: 10 }).cues, [1.5, 4.5, 7.5]);
  const cued = compileDiagram({ ...spec, items: spec.items.map((it, i) => ({ ...it, cue: 1 + i * 2 })) }, { duration: 10 });
  assert.deepEqual(cued.cues, [1, 3, 5]);
});

test('sequential focus: a ring follows the newest card and earlier cards dim to 0.6', () => {
  const { content } = compileDiagram(specFor('flow', 4), { duration: 6 });
  const layers = content.layers as unknown as L[];
  assert.ok(layers.some((l) => l.id === 'ring'));
  const first = layers.find((l) => l.id === 'card0')!;
  assert.ok(first.keys!.some((k) => k.o === 0.6));
  assert.ok(layers.find((l) => l.id === 'card3')!.keys!.every((k) => k.o !== 0.55), 'the last card stays active');
  const none = compileDiagram({ ...specFor('flow', 4), focus: 'none' }, { duration: 6 }).content.layers as unknown as L[];
  assert.ok(!none.some((l) => l.id === 'ring'));
});

test('connectors draw on with arrowheads; everything but the background fades out at the end', () => {
  const { content } = compileDiagram(specFor('flow', 4), { duration: 6 });
  const links = content.layers.find((l) => l.id === 'links') as { kind: string; d: string; draw: { t: number; to: number }[]; stroke: number };
  assert.equal(links.kind, 'path');
  assert.ok(links.stroke >= 5 && links.stroke <= 7);
  assert.ok(links.d.split('M').length > 6, 'a line and a chevron per connector');
  assert.equal(links.draw.at(-1)!.to, 1);
  for (const l of content.layers as unknown as L[]) {
    if (/^(bg|glow\d|grid)$/.test(l.id)) continue;
    assert.equal(l.keys!.at(-1)!.o, 0, l.id);
    assert.ok(l.keys!.at(-1)!.t >= 5.9, l.id);
  }
});

test('over-long labels are rejected, and tight ones shrink to the 40 px floor and are noted when truncated', () => {
  const long = 'An extraordinarily long label that cannot possibly fit inside one small card';
  assert.ok(!validateDiagram({ kind: 'cycle', items: [{ label: long }, { label: 'Two' }, { label: 'Three' }] }).ok, 'beyond labelChars');
  const r = compileDiagram({ kind: 'cycle', items: [{ label: 'Extraordinarily complicated work' }, { label: 'Two' }, { label: 'Three' }] }, { duration: 6 });
  assert.ok(r.content.styles.every((s) => s.size >= 40));
  assert.ok(Array.isArray(r.notes));
});

test('validateDiagram rejects a count over the limit, an unknown kind and bad fields', () => {
  const six = Array.from({ length: 7 }, (_, i) => ({ label: `Item ${i}` }));
  const over = validateDiagram({ kind: 'flow', items: six });
  assert.ok(!over.ok && /at most 6/.test(over.errors.join()));
  const few = validateDiagram({ kind: 'cycle', items: [{ label: 'a' }] });
  assert.ok(!few.ok && /at least 3/.test(few.errors.join()));
  const unknown = validateDiagram({ kind: 'spiral', items: [] });
  assert.ok(!unknown.ok && /unknown kind/.test(unknown.errors.join()));
  const typo = validateDiagram({ kind: 'flow', items: [{ label: 'a' }, { label: 'b' }], colour: 'red' });
  assert.ok(!typo.ok && /colour/.test(typo.errors.join()));
  assert.ok(validateDiagram({ kind: 'flow', items: [{ label: 'a' }, { label: 'b' }] }).ok);
  assert.throws(() => compileDiagram({ kind: 'flow', items: six }, { duration: 6 }), /at most 6/);
});

test('themes: every text/background pair reaches WCAG 4.5', () => {
  assert.ok(['midnight', 'paper', 'neon', 'clean'].every((n) => THEMES[n]));
  for (const [name, t] of Object.entries(THEMES)) {
    for (const bg of [t.bg[0], t.bg[1], t.card]) for (const fg of [t.text, t.muted, t.accent]) {
      assert.ok(contrast(fg, bg) >= 4.5, `${name}: ${fg} on ${bg} = ${contrast(fg, bg).toFixed(2)}`);
    }
    assert.ok(contrast(t.good, t.card) >= 4.5 && contrast(t.bad, t.card) >= 4.5, `${name}: good/bad on card`);
  }
});

test('icon keywords: a dictionary of explainer words, with a numbered-circle fallback', () => {
  assert.ok(Object.keys(ICON_KEYWORDS).length >= 80);
  assert.equal(iconForLabel('Send the request'), 'arrow');
  assert.equal(iconForLabel('Pay the invoice'), 'money');
  assert.equal(iconForLabel('Qwerty zxcv'), undefined);
  const { content } = compileDiagram({ kind: 'list', items: [{ label: 'Qwerty zxcv' }, { label: 'Fast things' }] }, { duration: 6 });
  const ids = (content.layers as unknown as L[]).map((l) => l.id);
  assert.ok(ids.includes('icon0') && ids.includes('icon1'));
  assert.equal((content.layers as unknown as { id: string; kind: string }[]).find((l) => l.id === 'icon0')!.kind, 'text');
  assert.equal((content.layers as unknown as { id: string; kind: string }[]).find((l) => l.id === 'icon1')!.kind, 'icon');
});

test('every theme compiles every kind', () => {
  for (const theme of Object.keys(THEMES)) for (const kind of DIAGRAM_KINDS) {
    const { content } = compileDiagram(specFor(kind, DIAGRAM_LIMITS[kind].min), { duration: 5, theme });
    assert.ok(visualSceneSchema.parse(wrap(content, '9:16', 5)).ok, `${theme}/${kind}`);
  }
});

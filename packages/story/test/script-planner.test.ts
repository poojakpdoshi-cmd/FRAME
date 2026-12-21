import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DIAGRAM_LIMITS, validateDiagram, type DiagramSpec } from '../src/diagrams.ts';
import { planScript } from '../src/script.ts';
import { compileStoryboard } from '../src/storyboard.ts';

type Plan = ReturnType<typeof planScript>;
const diagramOf = (plan: Plan, n: number) => {
  const scene = plan.storyboard.scenes[n]!;
  assert.equal(scene.template, 'diagram');
  return (scene as { diagram: DiagramSpec }).diagram;
};
const kindsOf = (plan: Plan) => plan.storyboard.scenes.map((_, n) => diagramOf(plan, n).kind);
const sceneOf = (plan: Plan, kind: string) => plan.storyboard.scenes.map((_, n) => diagramOf(plan, n)).find((d) => d.kind === kind);

const SAMPLE = 'Most creators edit every reel by hand. First you cut the silences, then you add captions, and finally you pick music. '
  + 'Back in 2019 this took hours; in 2024 it takes minutes. 85% of viewers decide in the first second. '
  + 'Manual editing vs automated editing: one burns you out, one scales. Every good reel loops back into the next idea. Follow for the template.';

test('a first / then / finally sequence becomes one flow scene whose steps enter in order', () => {
  const plan = planScript('Editing is slow. First, record the clip. Then, cut the silences. Finally, add captions.');
  const flows = plan.storyboard.scenes.map((_, n) => diagramOf(plan, n)).filter((d) => d.kind === 'flow');
  assert.equal(flows.length, 1);
  const flow = flows[0]!;
  assert.equal(flow.items.length, 3);
  assert.deepEqual(flow.items.map((item) => item.label), ['Record the clip', 'Cut the silences', 'Add captions']);
  const cues = flow.items.map((item) => item.cue!);
  assert.ok(cues.every((cue, i) => i === 0 || cue > cues[i - 1]!), `cues rise: ${cues}`);
});

test('years become a timeline, two sentences or a pair of dates', () => {
  const run = planScript('Video editing changed fast. In 1991 the first digital editor shipped. In 2007 phones recorded video. By 2015 everyone streamed.');
  const timeline = sceneOf(run, 'timeline')!;
  assert.ok(timeline, kindsOf(run).join());
  assert.deepEqual(timeline.items.map((item) => item.note), ['1991', '2007', '2015']);
  // two dates are too few for a timeline, so the planner uses its two-card alternative
  assert.ok(planScript(SAMPLE).decisions.some((d) => d.kind === 'before-after' && /2019, 2024/.test(d.why)));
});

test('versus, change, stat, counted lists and loops each pick their own diagram', () => {
  assert.ok(sceneOf(planScript('Which tool should you use? ChatGPT vs Claude.'), 'compare'));
  const manual = sceneOf(planScript('Pick a side. Manual editing vs automated editing: one burns you out, one scales.'), 'compare')!;
  assert.deepEqual(manual.columnTitles, ['Manual editing', 'Automated editing']);
  assert.deepEqual([manual.columns![0][0]!.good, manual.columns![1][0]!.good], [false, true]);
  assert.ok(sceneOf(planScript('Editing is changing. We used to cut every clip by hand. Now we let software do it.'), 'before-after'));
  assert.ok(sceneOf(planScript('Stop cutting by hand, start using templates.'), 'before-after') === undefined, 'the first sentence is the hook');
  assert.ok(sceneOf(planScript('Attention is short. Stop scrolling past captions, start reading them.'), 'before-after'));
  const stat = sceneOf(planScript('Attention is short. 85% of viewers decide in the first second.'), 'stat')!;
  assert.equal(stat.items[0]!.value, 85);
  assert.equal(stat.unit, '%');
  const counted = planScript('Content comes in many forms. 3 types of content: reels, stories and posts.');
  assert.ok(['hub', 'list'].includes(kindsOf(counted)[1]!), kindsOf(counted).join());
  assert.equal(sceneOf(counted, 'hub')?.items.length, 3);
  assert.ok(sceneOf(planScript('Growth compounds. Post, learn, and improve, then the loop repeats.'), 'cycle'));
});

test('the first scene is a headline hook and the last line stays a call to action', () => {
  for (const script of [SAMPLE, 'Attention is short. 85% of viewers decide in the first second.', 'First, record the clip. Then, cut the silences. Finally, add captions. And a long closing explanation sentence here.']) {
    // the hook is big type: a headline, or a character scene that carries the same title
    const first = diagramOf(planScript(script), 0);
    assert.ok(first.kind === 'headline' || (first.kind === 'scene' && first.title), first.kind);
  }
  const plan = planScript(SAMPLE);
  const last = plan.storyboard.scenes.length - 1;
  assert.ok(['headline', 'scene'].includes(diagramOf(plan, last).kind));
  assert.equal(plan.storyboard.scenes[last]!.transition, 'fade');
  assert.ok(plan.storyboard.scenes.slice(0, last).every((scene) => scene.transition === 'cut'));
  assert.match(diagramOf(plan, 0).title!, /\*creators\*/);
});

test('no two consecutive scenes share a kind unless one list was split in two', () => {
  const scripts = [SAMPLE,
    'Reels are hard. 3 mistakes kill your reach. One, you bury the hook. Two, you ignore captions. Three, you forget the call to action. Fix them today.',
    'Why does it work? First, record. Then, cut. Finally, post. 3x more reels get posted that way. First, record again. Then, cut again. Finally, post again.'];
  for (const script of scripts) {
    const plan = planScript(script);
    kindsOf(plan).forEach((kind, n, all) => {
      if (n === 0 || kind !== all[n - 1]) return;
      const here = diagramOf(plan, n), before = diagramOf(plan, n - 1);
      assert.ok(/\(\d\/\d\)$/.test(here.title ?? '') && /\(\d\/\d\)$/.test(before.title ?? ''), `scenes ${n} and ${n + 1} repeat ${kind}`);
    });
  }
});

test('an eight-item list splits into two scenes of the same kind', () => {
  const items = ['hook viewers early', 'keep the pacing tight', 'add clear captions', 'pick fitting music', 'zoom on key points', 'boost the contrast', 'clean the sound', 'end with a question'];
  const plan = planScript(`Better reels are simple. 8 tips: ${items.join(', ')}.`);
  const lists = plan.storyboard.scenes.map((_, n) => diagramOf(plan, n)).filter((d) => d.kind === 'list');
  assert.equal(lists.length, 2);
  assert.deepEqual(lists.map((d) => d.items.length), [4, 4]);
  assert.deepEqual(lists.map((d) => d.title), ['8 tips (1/2)', '8 tips (2/2)']);
  assert.ok(lists.every((d) => d.items.length <= DIAGRAM_LIMITS.list.max));
});

test('scenes last 2 to 9 seconds, every diagram is valid and the whole storyboard compiles', () => {
  for (const script of [SAMPLE, 'Better reels are simple. 8 tips: hook viewers early, keep the pacing tight, add clear captions, pick fitting music, zoom on key points, boost the contrast, clean the sound, end with a question.']) {
    const plan = planScript(script);
    const compiled = compileStoryboard(plan.storyboard);
    assert.equal(compiled.scenes.length, plan.storyboard.scenes.length);
    assert.equal(compiled.frames, plan.frames);
    plan.storyboard.scenes.forEach((scene, n) => {
      assert.ok(scene.frames >= 60 && scene.frames <= 270, `scene ${n + 1} lasts ${scene.frames / 30} s`);
      assert.ok(validateDiagram(diagramOf(plan, n)).ok);
      assert.equal((scene as { theme?: string }).theme, 'midnight');
    });
  }
});

test('decisions explain every scene, the critic result is returned and one theme applies', () => {
  const plan = planScript(SAMPLE, { theme: 'paper' });
  assert.equal(plan.decisions.length, plan.storyboard.scenes.length);
  plan.decisions.forEach((decision, n) => {
    assert.equal(decision.scene, n + 1);
    assert.equal(decision.kind, diagramOf(plan, n).kind);
    assert.match(decision.why, /→/);
  });
  assert.ok(plan.critic.score >= 0 && plan.critic.score <= 100);
  assert.ok(plan.warnings.some((w) => w.startsWith(`Graphics critic: score ${plan.critic.score}/100`)));
  assert.ok(!plan.warnings.some((w) => /stock process/.test(w)));
  assert.ok(plan.storyboard.scenes.every((scene) => (scene as { theme?: string }).theme === 'paper'));
  assert.throws(() => planScript(SAMPLE, { theme: 'sepia' }), /theme/);
  assert.deepEqual(planScript(SAMPLE), planScript(SAMPLE));
});

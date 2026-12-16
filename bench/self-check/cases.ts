/**
 * Self-check evaluation corpus: does FRAME's self-check catch the faults its own reels actually shipped with, and
 * does it leave good edits alone?
 *
 * Each positive case rebuilds, at timeline level, one fault the owner saw in a delivered reel (dates and ratings
 * from the project log). Each negative case is an edit that must stay `ready`: the deliberate technique that looks
 * like the fault (a J-cut, a held frame, a masked blur, a focus pull over a pause, measured word timing).
 *
 * It runs the same checks `check` runs (inspector, footage and editorial QA, take edges, the verdict) without
 * rendering anything. What it proves is limited: these are fault shapes written down by the people who wrote the
 * checks, so it is a regression guard and a recall floor, not independent evidence of editing quality.
 */
import { emptyTimeline, newClip, timelineWords, type Timeline, type Word, type TakeEdge } from '../../packages/core/src/index.ts';
import { runInspector } from '../../packages/render/src/inspector.ts';
import { footageFindings } from '../../packages/render/src/footage-qa.ts';
import { editorialFindings, type EditorialOptions } from '../../packages/render/src/editorial-qa.ts';
import { judge, settleFindings, type CheckFinding, type Verdict } from '../../packages/render/src/self-check.ts';
import type { FootageAnalysis } from '../../packages/media/src/footage.ts';
import { quietAt, type Envelope } from '../../packages/core/src/pace.ts';

export interface Built {
  tl: Timeline;
  sources: Record<string, Word[] | undefined>;
  analyses?: Map<string, FootageAnalysis>;
  edges?: Record<string, TakeEdge | undefined>;
  transcript?: EditorialOptions['transcript'];
  /** Measured audio level per source (10 ms frames), as `clean` reads it; without one only word times are used. */
  env?: Record<string, Envelope>;
}

export interface Case {
  id: string;
  /** Where the fault came from (a delivered reel and its rating), or why a negative case looks like a fault. */
  origin: string;
  /** The defect code the self-check must report; `null` for an edit that must come back `ready`. */
  expect: string | null;
  build: () => Built;
}

/**
 * Measured word timing, the way a word-timestamp recogniser reports it: uneven lengths, uneven gaps.
 * `[word, start, end]` in source seconds.
 */
const measured = (xs: [string, number, number][]): Word[] => xs.map(([w, s, e]) => ({ w, s, e }));

/** A sentence as a segment-only recogniser leaves it once FRAME spreads it by character length (no word times). */
function spread(text: string, s: number, e: number): Word[] {
  const toks = text.split(/\s+/).filter(Boolean);
  const total = toks.reduce((a, t) => a + t.length + 1, 0);
  let cur = s;
  return toks.map((t) => {
    const d = ((e - s) * (t.length + 1)) / total;
    const w = { w: t, s: Math.round(cur * 1000) / 1000, e: Math.round((cur + d * 0.92) * 1000) / 1000 };
    cur += d;
    return w;
  });
}

/** Fifteen seconds of a talking head, measured timing. */
const TALK: [string, number, number][] = [
  ['So', 0.31, 0.44], ['here', 0.47, 0.66], ['is', 0.69, 0.78], ['the', 0.8, 0.88], ['problem', 0.93, 1.41],
  ['with', 1.52, 1.68], ['most', 1.71, 2.02], ['editing', 2.06, 2.49], ['tools.', 2.53, 3.12],
  ['They', 3.71, 3.9], ['make', 3.93, 4.12], ['you', 4.15, 4.24], ['do', 4.27, 4.38], ['every', 4.42, 4.71],
  ['cut', 4.76, 5.05], ['by', 5.09, 5.2], ['hand,', 5.24, 5.66], ['one', 5.9, 6.08], ['frame', 6.12, 6.43],
  ['at', 6.47, 6.55], ['a', 6.58, 6.62], ['time.', 6.66, 7.24],
  ['FRAME', 7.95, 8.42], ['reads', 8.47, 8.76], ['your', 8.8, 8.95], ['footage', 8.99, 9.47], ['first,', 9.52, 10.02],
  ['then', 10.31, 10.5], ['it', 10.53, 10.6], ['cuts', 10.64, 10.98], ['where', 11.02, 11.24], ['an', 11.28, 11.36],
  ['editor', 11.4, 11.83], ['would.', 11.88, 12.41],
];

/** The voice as a level meter hears it: loud (-20 dB) where the words really sound, room tone (-70 dB) elsewhere. */
function voiceEnvelope(sound: [number, number][], dur = 15): Envelope {
  const hop = 0.01;
  return { hop, db: Array.from({ length: Math.round(dur / hop) }, (_, k) => (sound.some(([a, b]) => k * hop >= a && k * hop < b) ? -20 : -70)) };
}
const TALK_SOUND = TALK.map(([, s, e]) => [s, e] as [number, number]);

/** A presenter in the middle of the frame, found with high confidence (what `inspect footage` caches). */
function presenterAnalysis(src: string): FootageAnalysis {
  return {
    asset: { id: src, dur: 30, w: 1080, h: 1920, fps: 30 },
    capabilities: { faces: { status: 'ok', tool: 'eval' } },
    // A talking head moves a little all the time (motion is sampled twice a second).
    observed: { shots: [{ id: 0, t0: 0, t1: 30 }], silences: [], faces: [], motion: Array.from({ length: 60 }, () => 1.4) },
    inferred: {
      presenter: { x: 0.5, y: 0.42, w: 0.46, h: 0.5, confidence: 0.9, basis: 'eval fixture', headBox: { x: 0.5, y: 0.3, w: 0.26, h: 0.18 } },
      scenes: [], moments: [], quietRegions: [], pacing: { label: 'steady' },
    },
  } as unknown as FootageAnalysis;
}

/** One clip of the talking head, 0–13 s. */
function talkingHead(): Built {
  const tl = emptyTimeline('9:16', 30);
  tl.clips.push(newClip(tl, 'v1', 0, 13));
  return { tl, sources: { v1: measured(TALK) } };
}

export const CASES: Case[] = [
  // ---------------- faults FRAME shipped ----------------
  {
    id: 'camera-start-at-take-join',
    origin: 'FRAME-intelligence.mp4, 2026-12-09, rated 2/10: every take join showed the presenter starting the camera',
    expect: 'camera-settling',
    build: () => {
      const tl = emptyTimeline('9:16', 30);
      tl.clips.push(newClip(tl, 'v1', 0.3, 7.3), newClip(tl, 'v2', 0.1, 5));
      const take2 = measured([['FRAME', 0.62, 1.05], ['reads', 1.1, 1.38], ['your', 1.42, 1.57], ['footage', 1.6, 2.1], ['first.', 2.15, 2.7]]);
      return { tl, sources: { v1: measured(TALK), v2: take2 }, edges: { v1: { head: 0, tail: 13, headMove: 0, tailMove: 0 }, v2: { head: 0.95, tail: 9, headMove: 0.3, tailMove: 0 } } };
    },
  },
  {
    id: 'focus-pulse-blurs-face',
    origin: 'FRAME-intelligence-v2.mp4, 2026-12-09, rated 4/10: a focus pulse at 11 s blurred the whole frame, face included, mid-sentence',
    expect: 'blurred-face',
    build: () => {
      const b = talkingHead();
      // The `direct` planner's focus accent on a word: the frame starts out of focus and sharpens over 0.45 s.
      b.tl.clips[0]!.fx = [{ type: 'focus', at: 10.6, d: 0.45, amt: 1, tag: 'direct' }];
      return { ...b, analyses: new Map([['v1', presenterAnalysis('v1')]]) };
    },
  },
  {
    id: 'captions-run-ahead-unflagged',
    origin: 'owner reels before word-timestamp engines: captions ran 0.5–1.1 s ahead of the voice; the words were spread over segments and nothing said so',
    expect: 'interpolated-timing',
    build: () => {
      const tl = emptyTimeline('9:16', 30);
      tl.clips.push(newClip(tl, 'v1', 0, 13));
      const words = [
        ...spread('So here is the problem with most editing tools.', 0.2, 3.3),
        ...spread('They make you do every cut by hand, one frame at a time.', 3.6, 7.4),
        ...spread('FRAME reads your footage first, then it cuts where an editor would.', 7.8, 12.5),
      ];
      return { tl, sources: { v1: words } };
    },
  },
  {
    id: 'captions-run-ahead-flagged',
    origin: 'the same fault when the transcript itself is marked approximate (segment-only engine or SRT import)',
    expect: 'unverified-captions',
    build: () => ({ ...talkingHead(), transcript: { approx: true } }),
  },
  {
    id: 'cut-through-word',
    origin: 'rough cuts that clipped the first syllable of a take (fixed by the J-cut work, 2026-12-09)',
    expect: 'clipped-word',
    build: () => {
      const tl = emptyTimeline('9:16', 30);
      tl.clips.push(newClip(tl, 'v1', 0, 7.3), newClip(tl, 'v1', 9.2, 12.6));
      // The level meter agrees: the voice is sounding at 9.2 s ("footage").
      return { tl, sources: { v1: measured(TALK) }, env: { v1: voiceEnvelope(TALK_SOUND) } };
    },
  },

  // ---------------- good edits that look like a fault ----------------
  {
    id: 'clean-talking-head',
    origin: 'one take, measured timing, no effects',
    expect: null,
    build: () => ({ ...talkingHead(), analyses: new Map([['v1', presenterAnalysis('v1')]]) }),
  },
  {
    id: 'j-cut-over-word',
    origin: 'the next take’s sound starts before its picture, so the word that starts before the in point is heard whole',
    expect: null,
    build: () => {
      const tl = emptyTimeline('9:16', 30);
      tl.clips.push(newClip(tl, 'v1', 0, 7.3), newClip(tl, 'v1', 8.2, 12.6));
      tl.clips[1]!.jcut = 0.35;
      return { tl, sources: { v1: measured(TALK) } };
    },
  },
  {
    id: 'held-first-steady-frame',
    origin: 'a take that starts while the camera settles, covered by holding its first steady frame (clip field `hold`)',
    expect: null,
    build: () => {
      const tl = emptyTimeline('9:16', 30);
      tl.clips.push(newClip(tl, 'v1', 0.3, 7.3), newClip(tl, 'v2', 0.1, 5));
      (tl.clips[1] as { hold?: number }).hold = 0.95;
      const take2 = measured([['FRAME', 0.62, 1.05], ['reads', 1.1, 1.38], ['your', 1.42, 1.57], ['footage', 1.6, 2.1], ['first.', 2.15, 2.7]]);
      return { tl, sources: { v1: measured(TALK), v2: take2 }, edges: { v1: { head: 0, tail: 13, headMove: 0, tailMove: 0 }, v2: { head: 0.95, tail: 9, headMove: 0.3, tailMove: 0 } } };
    },
  },
  {
    id: 'focus-pull-over-a-pause',
    origin: 'a focus pull placed in the breath between sentences: nobody is talking while the face is soft',
    expect: null,
    build: () => {
      const b = talkingHead();
      b.tl.clips[0]!.fx = [{ type: 'focus', at: 7.3, d: 0.45, amt: 1 }];
      return { ...b, analyses: new Map([['v1', presenterAnalysis('v1')]]) };
    },
  },
  {
    id: 'masked-privacy-blur',
    origin: 'a blur limited to a masked region (a licence plate, a screen): the face stays sharp',
    expect: null,
    build: () => {
      const b = talkingHead();
      b.tl.clips[0]!.fx = [{ type: 'mask', shape: 'rect', x: 0.8, y: 0.85, w: 0.2, h: 0.1, feather: 0, invert: false }, { type: 'blur', mode: 'gaussian', sigma: 12 }] as never;
      return { ...b, analyses: new Map([['v1', presenterAnalysis('v1')]]) };
    },
  },
  {
    id: 'cut-in-silence-after-a-stretched-word',
    origin: 'blind test 2026-12-13: whisper.cpp stretched "Multiverse." to the next word (14.05–15.19 s) while the voice stopped at 14.86 s; clean cut in the silence and the check called it clipped',
    expect: null,
    build: () => {
      const tl = emptyTimeline('9:16', 30);
      // The recogniser ran "tools." on to the next word's start; the voice stops at 3.12 s. Clean cuts the pause at 3.40 s.
      const words = measured(TALK);
      words[8]!.e = 3.7;
      tl.clips.push(newClip(tl, 'v1', 0, 3.4), newClip(tl, 'v1', 3.62, 12.6));
      return { tl, sources: { v1: words }, env: { v1: voiceEnvelope(TALK_SOUND) } };
    },
  },
  {
    id: 'measured-timing-with-even-words',
    origin: 'a word-timestamp recogniser that happens to give a few words the same length must not read as spread timing',
    expect: null,
    build: () => {
      const b = talkingHead();
      const w = measured(TALK);
      for (const i of [1, 2, 3]) { w[i]!.s = 0.47 + (i - 1) * 0.12; w[i]!.e = w[i]!.s + 0.1; }
      return { ...b, sources: { v1: w } };
    },
  },
];

export interface CaseResult { id: string; expect: string | null; verdict: Verdict['verdict']; defects: string[]; pass: boolean; error?: string }

/** Run one case through the checks `check` runs, in the same order, and say whether the verdict is the right one. */
export async function runCase(c: Case): Promise<CaseResult> {
  try {
    const b = c.build();
    const analyses = b.analyses ?? new Map<string, FootageAnalysis>();
    const words = timelineWords(b.tl, b.sources);
    const report = await runInspector(b.tl, words, {});
    const extra = footageFindings(b.tl, analyses, {});
    const env = b.env;
    const ed = await editorialFindings(b.tl, words, analyses, { sources: b.sources, ...(b.transcript && { transcript: b.transcript }), ...(env && { quietAt: (src: string, t: number, edge: 'in' | 'out') => !!env[src] && quietAt(env[src]!, t, edge === 'out' ? 0.02 : 0.05, edge === 'out' ? 0.05 : 0.02) }) });
    const findings = [...report.findings, ...extra, ...ed.findings, ...settleFindings(b.tl, b.edges ?? {})] as CheckFinding[];
    const v = judge(findings, b.tl);
    const defects = v.defects.map((d) => d.code);
    const pass = c.expect === null ? v.verdict === 'ready' : defects.includes(c.expect);
    return { id: c.id, expect: c.expect, verdict: v.verdict, defects, pass };
  } catch (e) {
    return { id: c.id, expect: c.expect, verdict: 'fix', defects: [], pass: false, error: (e as Error).message };
  }
}

export interface Score { recall: number; caught: number; faults: number; falseAlarms: number; clean: number; results: CaseResult[] }

export async function score(cases: Case[] = CASES): Promise<Score> {
  const results: CaseResult[] = [];
  for (const c of cases) results.push(await runCase(c));
  const pos = results.filter((r) => r.expect !== null), neg = results.filter((r) => r.expect === null);
  const caught = pos.filter((r) => r.pass).length;
  return { recall: pos.length ? caught / pos.length : 1, caught, faults: pos.length, falseAlarms: neg.filter((r) => !r.pass).length, clean: neg.length, results };
}

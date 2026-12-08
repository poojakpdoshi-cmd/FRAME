# Editing intelligence: FRAME decides where to cut and which effect goes where

Date: 2026-12-09 · Status: draft for owner approval · Follows: style packs milestone 1 (`2026-12-08-style-packs-design.md`)

## Why

The owner rated the story-explainer edit of their reel 6.5/10. A second edit of the same footage, which the owner has, rates about 8/10. The owner's diagnosis: the fault is in FRAME. FRAME did not know where to cut, and it used no effects. The owner also said: **"only effects won't make FRAME better; intelligence with effects will help."**

Measured evidence (the owner's reel, 7 phone clips, same 124 words in both edits):

- **Cuts.**
  - Our edit is 62.5 s; the 8/10 edit is 59.05 s.
  - Aligning the audio envelopes shows the 8/10 edit plays at **1.0× speed with micro jump cuts**: in the first 5 s it removes about 0.7 s after "People", about 0.26 s before "but" and about 0.36 s before "in it". Our edit used every clip almost whole; its only cut is 0.34 s.
  - FRAME already has `tighten` and `delete fillers`, and retake/stutter detection exists in `story/creative.ts`. The style-pack path never calls any of them, and no check measured pacing, so the slow cut passed every check.
  - Whisper glues words together (for example "professional" 1.33–2.33 s), so pauses hide inside stretched words. Transcript gaps alone miss them.
- **Effects.**
  - FRAME has about 40 of the 104 effects in the owner's list, including 7 of their top 10: punch in, speed ramp, whip pan, motion blur, kinetic type, match cut and parallax. The edit used almost none.
  - Opportunity discovery (`story/understanding.ts`) works per segment. On this footage it found 0 opportunities: nothing works at the level of a word or moment, nothing creates a hook pattern-interrupt, and nothing picks a transition when the topic changes.

## Goal

Every cut and every effect is a **decision FRAME makes from evidence**, carries a **reason**, and is **checked** afterwards. Effects are the vocabulary and intelligence is the grammar. The agent calls high-level commands and reviews FRAME's reasons; it does not hand-place times.

Anti-goals:
- No effect without a motivating moment.
- No paid APIs or new models.
- No change to what FRAME does when a style pack is not used.

## Design

### 1. Pace intelligence: where to cut

- **Pause finder** (new, `packages/speech/src/pace.ts`, pure functions). It combines:
  - transcript word gaps;
  - an **adaptive speech-energy envelope**: 10 ms RMS, with the threshold set relative to the clip's own speech level rather than a fixed −35 dB, because phone noise floors vary. This finds pauses hidden inside stretched words.

  A candidate pause must:
  - be low energy for at least `minPause`;
  - not overlap any word onset (onset − 0.04 s … onset + 0.10 s);
  - keep a `breath` pad on each side.
- **Speech cleanup**, sharing `creative.ts` logic and moving it to `speech/`:
  - retakes: keep the last take;
  - stutters;
  - fillers;
  - clip heads and tails: trim to the first and last word ± breath.
- **`clean` op**: one op runs all of the above across the whole timeline. Its result lists every cut with the words on either side and the reason, for example `cut 0.57s pause after "People" (low energy 0.18–0.75)`. `--dry` lists the cuts without applying them. The engine passes the per-source energy envelopes in through `OpContext`, computed once and cached by asset hash; `applyOps` stays pure.
- **Style pack `pace`** fields:
  - `maxPause`: reels 0.25 s, vlog 0.45 s, podcast 0.7 s;
  - `breath`;
  - `retakes`, `fillers`, `stutters`;
  - an optional words-per-minute target.

  `stylePackOps` emits `clean` first.
- **Style check `pace` rule**: flags pauses still longer than `maxPause` (count, total and the worst one), retakes/stutters/fillers left in, and delivery slower than the target. The fix is `clean`.

### 2. Effect intelligence: which effect, where and why

- **Moment finder** (new, `packages/story/src/moments.ts`). It labels timeline moments with evidence:
  - the hook (first 2 s);
  - stressed words (from `computeWordProsody` plus the style's key terms);
  - numbers and claims;
  - contrast words ("but", "instead");
  - topic changes (sentence or beat boundaries with a change of subject);
  - list items;
  - the punchline;
  - the CTA;
  - music beats (`beatGrid`) when there is music;
  - **visual dead stretches** (no visual change for more than the style's `maxStatic`).
- **Effect grammar per style** (`effects` in the style pack): a moment kind maps to an ordered list of effect choices, with:
  - density caps (per minute);
  - a minimum spacing;
  - no repeating the same effect back-to-back;
  - snapping to syllable onsets or beats.

  Example for story-explainer:

  | Moment | Effect choices |
  |---|---|
  | hook | focus pull or zoom-blur in, in the first 0.5 s |
  | stressed key term | punch-in, alternating in and out |
  | strong claim | impact shake |
  | topic change | blur or whip transition |
  | number | panel |
  | CTA | end card |
- **`direct` op**: it places the effects from the moments and the grammar. Each placement carries its reason, for example `2.10 "professional" → punch 1.12 (stressed key term)`. `--dry` lists the placements. It stays deterministic.
- **Style check rules**:
  - `motivation`: every effect sits on a moment;
  - `variety`;
  - `density` (minimum and maximum);
  - `static`, which already exists and now has a fix the agent can run.

### 3. Effects vocabulary the grammar needs

FFmpeg- or scene-native, local and cheap:
- RGB split / chromatic aberration (effect and transition);
- camera shake / impact (decaying);
- blur transition;
- focus pull (animated `gblur` sigma);
- glitch transition;
- film grain;
- light leak (scene layer, screen blend);
- text masking (mask reveal plus text-behind-subject when segmentation exists).

Beat sync is part of `direct`. The rest of the owner's list comes in later phases. Not feasible locally with today's tools: rotoscoping, morph, 3D or liquid text, smoke. Particles and hologram are approximations at best.

### 4. Engine fixes found during milestone 1

- Layout slide-in: the picture moves about 0.18 of the frame one frame into a 0.3 s ease while the backdrop barely moves.
- Layout keys are written out of order when a slide crosses a clip boundary (c5: 49.633, 49.933, 49.667).

### 5. Proof

FRAME edits the owner's reel from the clip list using only `clean` + the style pack + `direct`, with no hand-timed cuts. Pass criteria:
- the `clean` cuts include the three jump cuts found in the 8/10 edit (±0.1 s);
- length ≤ 59.5 s with every word kept;
- no pause over 0.25 s;
- every effect has a reason;
- the style check is clean.

Then the owner rates it.

## Order of work

1 → 2 → 3 → 4 → 5. Each part lands with tests: unit tests for the pure functions, and e2e tests only for render changes. The tool-description budget is held: the new ops add one line each to the agent surface.

## Open

- Whether `direct` should also choose panel/scene content (today `build.ts` does it by hand). Proposed: not in this milestone. `direct` places effects and transitions; panels stay agent-authored.

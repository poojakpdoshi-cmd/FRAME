# Story visuals: FRAME decides the panels (2026-12-09)

**Why.** The owner rated FRAME's own cut 4/10. The camera-start fix worked, but next to their 8/10 reference the reel was the same full-face shot for 59 s. The reference's panels in the 6.5/10 reel were hand-placed by Claude (`examples/story-explainer/build.ts`, times hard-coded), so FRAME made none of those decisions. This milestone moves those decisions into FRAME.

**One op.** `visuals <style>` (engine-expanded like `direct`, re-runnable: it removes its own scenes, layout windows and sfx first). Optional `names` (the tools and products in the talk) and `brand` (the product being promoted). Both are found automatically when left out.

## What it reads
- Timeline words after the caption fixes (`applyCaptionFixes`), so "cloud" → "Claude" and "increase" → "decrease" are already corrected. The agent provides the fixes.
- Caption page starts: a layout switch lands just before a page, never on it.
- The style pack: theme, `layout.hookFull / maxSplitRun`, `pacing.maxStatic`, and its sound list.

## Beats
Sentences are split at end punctuation, a 0.6 s gap, or a capitalised word that is not a name (ASR run-ons). Each sentence gets one kind; the first rule that matches wins:

| Kind | Cue | What shows |
|---|---|---|
| hook | first sentence | full face; a serif title of its "number + noun" phrase ("Two major problems.") |
| cta | follow / comment / save / subscribe | split: social card (brand, comment word typed, Save → Saved on "save") |
| reveal | "I developed / built / made / created X" | full face; brand card above the head with badges from free / open source / local |
| change | a % with increase / decrease / reduce / cut / save | split: Without / With bars and the big −N% (green when it is a gain) |
| count | a whole number + noun ("39 total skills") | split: count-up and its label |
| swap | "not necessary / no need / instead of / not only" with names | split: before (struck) → after |
| lock-in | "only X" with names | split: bars, X high (accent), the other names low |
| names | two or more names | split: name rows popping in when spoken |
| problem | "first / second problem", too much / trash / worse | split: chapter strip "01 <subject>"; a level bar into red labelled with the subject |
| plain | anything else | full face |

Panels never invent figures. Where the speaker gives no number, a panel shows a level or a contrast with no digits on it.

## Layout
- Consecutive panel beats form one split window. Full face for the hook (at least `hookFull[0]` s), the reveal, and plain beats.
- A window shorter than 2 s is dropped. A beat over `maxStatic` gets an invisible seam (the style check counts scene starts).
- Switches snap to the caption page start at or before the beat.

## Captions
- Colour means something: blue box = names, red box = the problem words, green box = gains and numbers.
- Key words sit on a coloured rounded box with white text, as in the reference (new caption option `emphasisBox`). The rest is bold white with a shadow, with no serif italic.
- Position: on the seam in split windows (y 0.475); under the chin with a thin outline in full face (y 0.66).

## Also fixed
- The `focus` accent blurred the whole frame, the face included. It is removed from the talking-head pack's topic rule (replaced by `punch`).

## Done when
- Tests cover beat kinds on the reel's own words, windows and switches, the emphasis box, and the op's re-run.
- FRAME alone re-edits the reel (clean → direct → look → visuals). It is rendered once, and the picture is checked frame by frame against the reference.

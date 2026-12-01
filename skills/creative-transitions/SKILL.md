---
name: creative-transitions
description: Choose and craft cuts, J/L audio bridges, cut-in framing changes, scene wipes, and masked transitions based on timeline evidence and audio handles.
---

# Creative Transitions

## When & Why
Apply when connecting clips across scene boundaries, time skips, speaker switches, or section transitions. Default to straight cuts for continuous talking-head sentences; reserve dissolves, J/L-cuts, wipes, and `wipe-circle` iris transitions for intentional shifts in time, location, or narrative act.

## Professional Craft Rules
- **Match transition to boundary type (`section: "temporal"`)**:
  - *Continuous speech without silent handles (`< 0.15 s` on both sides)*: Never force FFmpeg `xfade` across mid-word audio (it swallows syllables or refuses). Instead mark the section turn via **J/L audio lead**, a **held `shot` cut-in** (`1.15–1.3x`), or a **section `chapter` bumper**.
  - *Time/location jump with handles*: Use crisp `fade`, `wipe-circle`, or directional `wipeleft`/`smoothleft` (`0.25–0.45 s`), avoiding repeating identical gimmick transitions three cuts running (`transition-repetition`).
  - *J-cut (`jcut`)*: Let the next speaker or room/B-roll atmosphere lead `0.3–0.6 s` before the video cut so edits glide seamlessly without abrupt audio cliffs.
- **Snap beat transitions when underscored**: Align section dissolves or scene bumpers to nearest downbeat (`b:N` anchor or `snap: true`) when music carries strong pulse.

## Common Failure Patterns
- Dropping `dissolve` or `wipe` onto every single pause cut across one monologue (`repetitive-pattern`, `transition-density`).
- Trying to insert `0.5 s` cross-dissolves across clips with zero tail/head audio handle, triggering runtime clamp/skip or clipping dialogue.
- Using slow 1.5 s fades in fast-paced product reels.

## Executable FRAME Operations
- Inspect measured boundary evidence & alternatives first: `video_plan { mode: "produce", section: "temporal" }`.
- Evaluate geometric/feature suitability for a match cut before committing: `video_inspect { what: "matchcut", find: "c1->c2" }`.
- Feature-aligned match cut (`{ "op": "matchcut", "fromClip": "c1", "toClip": "c2", "mode": "feature" }` or `frame.direction/2` `{ "kind": "matchcut", "at": "c:c2" }`): solves 4-DOF RANSAC similarity `(s, r, dx, dy)` + warped Sobel contour IoU + subject/motion/colour alignment within resolution upscale caps, and **abstains cleanly rather than faking a cross-dissolve** when correspondence is absent.
- Explicit director transition (`transitions: "director"` protects manual choices):
  `{ "at": "c:c3", "kind": "transition", "type": "wipe-circle", "d": 0.4 }`.
- J-cut audio lead & stabilized scene cut via `video_edit`:
  `{ "op": "jcut", "clip": "c2", "lead": 0.35 }`.
- Continuous-speech section pivot (no `xfade`): pair `{ "kind": "shot", "shot": "close", "at": "@section" }` with `{ "kind": "chapter", "title": "Part 2", "at": "@section", "d": 1.8 }`.

## Section changes inside continuous speech
A new point that starts mid-take, with no cut in the audio, still deserves a visual change. Use the `section` beat (`at` = the first words of the new point):
- **cut-in** (default; `to` 1.2, or `to:1` to return to the wide): an instant reframe held until the next section. It is the cleanest option for interviews and explainers.
- **wipe:** an accent slam wipe that covers the frame for about 3 frames while the framing steps, with a soft swoosh (`quiet:true` silences it). Use it for energetic social edits and clear topic boundaries.
- **band:** a horizontal band carrying a short section `title`. Use it for list-like content ("Step two").

Rules:
- At most one section change per 8–15 s; never on consecutive sentences.
- Alternate tight and wide so the framing reads as structure rather than drift.
- Respect `zooms:false`.
- Skip on low-resolution sources where 1.2× would blur.

**Verify on the preview:** the take stays one clip (no audio cut), the framing step is exact, and the wipe hides the step.

## Freeze frame with a title
`{kind:"freeze", at, d, title}` holds the frame (the audio pauses) and lands a kinetic title on it. Use it for a reveal, a "this is the moment" beat, or a reaction. Never use it in the middle of a sentence that needs its continuation.

## Expected Result & Verification
Edits flow invisibly during dialogue, signal clear act transitions without flashy clichés, and never clip spoken syllables at cut boundaries. Verify zero `clipped-word` or `transition-repetition` findings in `video_inspect { what: "qa" }` and audit cut edges (`±0.3 s`) via `video_inspect { what: "review" }`.

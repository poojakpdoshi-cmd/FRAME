---
name: creative-direction
description: Author frame.direction/2 beat sheets with narrative sections, sentence-level structure, universal compose layouts, shot scaling, and bespoke VisualScenes.
---

# Creative Direction (`frame.direction/2`)

## When & Why
Use `direction` inside `video_plan { mode: "produce" }` whenever editorial taste, original compositions (`compose` / `scene`), per-section visual differentiation, shot variety, music beat alignment, or product demos matter. Deterministic defaults alone cannot invent creative intent.

## Workflow
1. Read `video_plan { mode: "produce", action: "status", id, section: "script" }` — each sentence returns stable `{ sentence: "v1:n" }` anchors, timestamps, and editorial `role` (`hook`, `setup`, `point`, `example`, `payoff`, `cta`); pair with `section: "opportunities"` and `video_inspect { what: "brief" }`.
2. Capture or import genuine assets first (`action: "capture"` or `video_import { library: { ... } }`) so UI/product `asset` references resolve cleanly.
3. Supply `direction: { schema: "frame.direction/2", mode: "augment" | "replace", transitions: "auto" | "director", structure?, sections?, captions?, fixes?, beats: [...] }`.
4. Read returned `results` (`section: "direction"`) to inspect per-beat placement, auto-adjustments (`note`), or refusals.

## Universal Beat Vocabulary (`BEAT_KINDS`)
- **Original & Adaptive Layout**: `compose` (multi-block auto-solved layout `stack|split|columns|band-top|band-lower|overlay`), `scene` (raw `VisualScene` with `$panel`/`$accent`/`$text`/`$head` tokens & `autoCorrectScenes`).
- **Typography & Narrative**: `title`, `keyword` (`keyword_pop`), `hook`, `quote` (`pull_quote`), `lower_third`, `chapter` (`chapter_card`), `stat` (`stat_counter`), `compare`, `end_card`, `card`, `list` (`kinetic_list`), `callout`.
- **Media & Diagrams**: `split`, `pip`, `chart`, `steps`, `ui` (`ui_demo` + `spotlight` + region `marker`), `focus` (`media_focus` + `region` / `spotlight`), `broll`.
- **Framing, Music & Time**: `shot` (`wide|medium|close` held scale + upscale guard), `punch`, `music` (with `beatGrid`), `grade`, `freeze`, `speed`, `transition`, `sfx`, `preserve`.

## Section Differentiation, Structure & Styling
- **Per-section themes (`sections`)**: define `sections: [{ id, title, startSentence, profile, accent, accent2, panel, variant, textMotion }]` and reference `section` on beats (or let timeline spans auto-match) so Hook / Demo / Proof / CTA shift tone cohesively without manual repetition.
- **Sentence ordering & holds (`structure`)**: pass an ordered array `structure: [{ sentence: "v3:1" }, { sentence: "v1:1", hold: 0.4 }]` to reorder clips/sentences cleanly in `roughcut` without brittle raw `keep` offsets.
- **Beat anchors & snapping**: `at` accepts `@phrase`, `{ sentence: "v1:3" }`, `w:N`, `c:clip`, seconds, or music beats `"b:4"` / `"downbeat:1"`, plus `snap: true` to lock non-speech graphic/SFX/transition entrances to nearest beat within ±80 ms.

## Craft Rules & Prohibitions
- Vary `variant` (`bare`, `band`, `plate`), `place` (`free` quiet space, `top`, `upper`), and section accents across narrative acts unless locked by house style.
- Use `compose` or `VisualScene` `$tokens` whenever existing single presets feel restrictive; never hand-guess pixel coordinates over captions or faces.
- Place CTAs strictly in the closing 15–20% (`end_card`); open cleanly within the first 2 seconds.

## Required Validation
Run `video_inspect { what: "review" }`, visually evaluate rendered beat stills against the 6-point rubric, submit verified adjustments via `action: "critique"`, and check `section: "direction"` before `until: "final"`.

---
name: creative-direction
description: Author frame.direction/2 beat sheets with narrative sections, sentence-level structure, universal compose layouts, shot scaling, and bespoke VisualScenes.
---

# Creative Direction (`frame.direction/2`)

## When & Why
Use `direction` inside `video_plan { mode: "produce" }` whenever editorial taste, original compositions (`compose` / `scene`), per-section visual differentiation, shot variety, music beat alignment, or product demos matter. Deterministic defaults alone cannot invent creative intent.

## Workflow
1. Read `video_plan { mode: "produce", action: "status", id, section: "script" }` — each sentence returns stable `{ sentence: "v1:n" }` anchors, timestamps, and editorial `role` (`hook`, `setup`, `point`, `example`, `payoff`, `cta`); pair with `section: "visual-plan"` (per-segment `density.wps`, library match, `shotHint`, and open `captureCommand`), `section: "opportunities"`, and `video_inspect { what: "brief" }`.
2. Capture or import genuine assets first (`action: "capture"` or `video_import { library: { ... } }`) so UI/product `asset` references resolve cleanly.
3. Supply `direction: { schema: "frame.direction/2", mode: "augment" | "replace", transitions: "auto" | "director", structure?, sections?, captions?, fixes?, beats: [...] }`.
4. Compare concepts when uncertainty warrants it; profile variants are optional implementation probes, not the space of creative possibilities. Read `section:"direction"` for compiled decisions. `approve` records pending recommendations; active defaults require explicit confirmation from a trusted human session.

## Universal Beat Vocabulary (`BEAT_KINDS`)
- **Original & Adaptive Layout**: `compose` (multi-block auto-solved layout `stack|split|columns|band-top|band-lower|overlay`), `scene` (raw `VisualScene` with `$panel`/`$accent`/`$text`/`$head` tokens & `autoCorrectScenes`, plus optional `pin: { track, offset }` to anchor layers to tracked objects).
- **Typography & Narrative**: `title`, `keyword` (`keyword_pop`), `hook`, `quote` (`pull_quote`), `lower_third`, `chapter` (`chapter_card`), `stat` (`stat_counter`), `compare`, `end_card`, `card`, `list` (`kinetic_list`), `callout` (supports `pin: { track, offset }` or target marker).
- **Media & Diagrams**: `split`, `pip`, `chart`, `steps`, `ui` (`ui_demo` + `spotlight` + region `marker`), `focus` (`media_focus` multi-region or `images[]` multi-still Ken Burns + `spotlight`), `broll` (supports `enter` / `exit` transition styles).
- **Framing, Music & Time**: `shot` (`wide|medium|close` held scale + upscale guard), `punch`, `pause` (intentional rhythmic beat hold), `music` (with `beatGrid`, `bpm`, `swellAt`, `resolveEnd`), `grade`, `freeze`, `speed`, `transition` (built-in or custom feathered/bumper transitions), `sfx` (`pop|click|bell|whoosh|swoosh|riser|ui-click|impact|chime|tick|ambience`), `preserve`.

## Section Differentiation, Structure & Styling
- **Per-section themes (`sections`)**: define `sections: [{ id, title, startSentence, profile, accent, accent2, panel, energy: "calm"|"balanced"|"energetic", variant, textMotion, shot }]` and reference `section` on beats (or let timeline spans auto-match) so Hook / Demo / Proof / CTA shift energy and visual scale cohesively (`undifferentiated-sections` avoids uniform walls).
- **Sentence ordering & holds (`structure`)**: pass an ordered array `structure: [{ sentence: "v3:1" }, { sentence: "v1:1", hold: 0.4 }]` to reorder clips/sentences cleanly in `roughcut` without brittle raw `keep` offsets.
- **Beat anchors & snapping**: `at` accepts `@phrase`, `{ sentence: "v1:3" }`, `w:N`, `c:clip`, seconds, or music beats `"b:4"` / `"downbeat:1"`, plus `snap: true` to lock non-speech graphic/SFX/transition entrances to nearest beat within ±80 ms.

## Craft Rules & Prohibitions
- Formulate a `concept` (`whatViewerSees`, `temporalEvolution`, `communicates`, `metaphorOrMechanism`, `restraintAlternative`) for each substantial segment before choosing `beat.kind` — avoid reducing conceptual ideas to bare keyword/label cards.
- Choose composition, typography, surfaces and motion from the intention and footage. Keep continuity where it helps; vary treatment only when the meaning or dramatic progression benefits. A stable frame or no graphics may be the strongest treatment.
- Respect stillness and emotional weight: pass `camera: "fixed"` or `preserve` beats where uncluttered speaker emotion should hold uninterrupted; do not force camera movement or graphics onto every beat.
- Use `compose` (`clean full-canvas promotion when headroom is tight`), `steps`, or `VisualScene` `$tokens` whenever single presets feel restrictive; use `pin: { track, offset }` when graphics should follow a moving subject rather than sitting statically.
- Use a CTA only when requested or supported by the production's purpose. Let the opening and ending serve its actual audience and narrative; short-form heuristics are not universal timing rules.
- When `correct()` emits `escalations`, step up to `layout`, `treatment`, or `art-direction` fixes instead of repeating shallow coordinate retries.

## Required Validation
Run `video_inspect { what: "review" }`, visually inspect rendered beat PNG frames directly against `evaluationLayers.visualReview`, submit verified findings via `action: "critique"` (passing `reviewerKind: "agent-self-review" | "independent-critic"` and `inspectedFrames: [{ path, observation }]` for the rendered PNG files inspected), and check `section: "direction"` plus `thumbnail` / `thumbnailQa` in `until: "final"`.

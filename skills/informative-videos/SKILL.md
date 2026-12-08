---
name: informative-videos
description: Turn talking-head explainers, tutorials, and educational reels into visually designed, readable stories.
---

# Informative Videos

## When & Why
Use for explainers, educational breakdowns, technical commentary, and tutorials (`genre: "informative" | "educational"`). Pure talking-head footage without visual structure fails viewer comprehension (`under-designed` QA defect).

## Workflow
1. Run `video_transcribe {assets:[...], glossary:[...]}` with technical terms seeded into `--prompt`.
2. Run `video_inspect {what:"brief", asset, task:"informative"}` or `video_plan {mode:"produce", action:"start", asset, genre:"informative", goal}` (works across `9:16`, `16:9`, `1:1`, `4:5` ratios).
3. Pull `section:"script"` & `section:"opportunities"` and supply a `frame.direction/2` beat sheet combining:
   - An opening `hook` + `title` or `keyword` within the first 2 seconds.
   - `>= 3` designed visual moments per minute: `keyword_pop`, `kinetic_list`, `stat_counter`, `compare`, `animated_diagram`, `dynamic_chart`, or genuine `ui`/`broll`.
   - `punch`/`shot` alternation across consecutive clips so the camera never stays locked on one static medium shot (`repetitive-framing`).
   - Ducked `music` bed + legible `captions` positioned away from presenter/graphics.
4. For scripted/storyboarded explainers without live footage first, pass `video_plan {script: "..."}` or `video_plan {storyboard: {...}}`.
5. For talking-head explainers, start from the `story-explainer` style pack (`styles/story-explainer/GUIDE.md`; see directing-an-edit section 14).

## Craft Standards & Prohibitions
- **No caption-only talking heads**: pair explanations with conceptual diagrams, numbers, or screen proof.
- **Contrast & hierarchy**: hero titles `>= 80px` at 1080x1920 (`head/sub >= 1.6`), `quietRegions`-aware placement, varied graphic treatments (not one uniform dark plate).

## Required Validation
Run `video_inspect {what:"review"}` + `video_inspect {what:"qa", genre:"informative", goal}` and confirm `under-designed`, `repetitive-framing`, `weak-hook`, and `likely-misrecognition` are all clear before `until:"final"`.

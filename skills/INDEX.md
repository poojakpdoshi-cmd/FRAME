---
name: index
description: Route FRAME editing, creative craft, direction, post-production, and genre workflows selectively to the right executable skill.
---

# FRAME Skills Index (40 Specialized Skills)

FRAME exposes **11 MCP tools**: `video_import`, `video_research`, `video_reference`, `video_transcribe`, `video_plan`, `video_edit`, `video_inspect`, `video_render`, `video_status`, `video_help`, `video_doctor`.
Do **not** load every skill into context at once. Query selectively using:
- `video_help { topic: "skills", need: "<your creative problem>", genre?: "...", stage?: "..." }` -> returns the top 2–4 ranked matching `frame://skills/<slug>` URIs.
- Read individual skills via MCP resource `frame://skills/<slug>` or inspect machine metadata at `frame://skills/manifest`.

## 1. Pipeline & Token Discipline
- `directing-an-edit` — **Start here.** The director's method for any genre: understand the footage, decide what not to do, one design system, type in the frame's own space, inspect at phone size, critique, revise.
- `edit-structures` — The paper edit in any language: numbered sentences (`video_inspect {what:"sentences"}`), story roles, a structure from the library, the `story` op, and the structure and rhythm findings; `what:"next"` shows the method's next step.
- `agent-motion` — Movement a video-watching agent saw, made exact: a timecoded watch copy (`video_inspect {what:"watch"}`), the `motion` op, FRAME's verdict on each movement (`what:"motion"`), `motion:` anchors, cut on action, follow and pin to a track, and the motion findings.
- `frame-production` — End-to-end stage lifecycle (`ingest -> final`), `understand`/`direction`, `capture`, `critique`, `approve`.
- `token-optimization` — Compact handles, selective `video_inspect`, minimal responses, targeted skill retrieval.

## 2. Visual Design, Typography & Motion Craft
- `graphic-design` — Grid alignment, WCAG figure-ground contrast, negative space, design tokens (`$panel`/`$accent`/`$text`).
- `visual-hierarchy` — Focal anchors, >=1.6× head/body scale separation, scannable density budgets.
- `font-pairing` — Display / serif / geometric sans / mono pairing and portrait mobile font floors.
- `typography-and-captions` — Whisper glossary biasing, multi-word `fix` ops, presenter-clearing captions, emphasis words.
- `kinetic-typography` — `mask-rise`, `typewriter`, `pop-emph`, `highlight-sweep`, `by: "spoken"` speech-locked type.
- `semantic-creative-reasoning` — Hand FRAME the meaning (purpose, takeaway, concepts, audience, dependencies, emphasis, restraint) via frame.understanding/1; blind held-out evaluation.
- `motion-choreography` — Staggered group entrances, settle dwell, focal handoffs, speech & gesture anchors (`{gesture}`).
- `animation-principles` — Easing semantics, anticipation, overshoot/settle, follow-through lag, depth parallax, shutter motion blur.
- `layered-compositions` — Original multi-layer `compose` layouts and token-driven custom `VisualScene` compositions.
- `motion-graphics` — 17 story presets (`stat_counter`, `compare`, `dynamic_chart`, `animated_diagram`, `kinetic_list`, `pull_quote`, ...).
- `advanced-compositing` — Masks, chromakey, blurs, blends, shadows, PiP, and split-screen compositing.

## 3. Story, Camera, Assets & Sound Craft
- `creative-direction` — Authoring `frame.direction/2` beat sheets, `sections`, `structure`, and beat styling.
- `visual-storytelling` — Narrative arcs, show-don't-tell proof pairing, preserved emotional moments.
- `narrative-pacing` — Cold opens (`<2 s`), sentence ordering/holds, section contrast, genre-calibrated cadence, CTA closing.
- `cinematography` — Shot scale choreography, motivated pushes, exposure highlight recovery, resolution upscale caps.
- `subject-framing` — Rule-of-thirds eyeline, 5–12% headroom, presenter avoid boxes, multi-cam speaker crops.
- `colour-grading` — Cross-cut shot matching, temperature/tint, highlight shoulder curves, authorized LUTs.
- `contextual-broll` — Speech-aligned cutaway selection, indexed in-points (`locate`), gesture clearance, genuine-asset guard.
- `interface-animation` — High-DPI CDP capture/redaction, DOM region matching, zoom paths, spotlight masks, animated cursors.
- `visual-asset-selection` — Asset requirement resolution, licence verification, verification checks, provenance records.
- `creative-transitions` — Straight cuts, J/L audio bridges, RANSAC feature-aligned `matchcut` (with abstention), silent handle safety.
- `professional-video-editing` — Frame-exact cuts, retake/filler trimming, speed ramps, freeze holds, stabilization.
- `sound-design` — Dialogue HPF/EQ/de-ess/denoise chains, dB-calibrated SFX cues (`-24..-16 dB`), gap discipline.
- `music-intelligence` — Licensed track selection, `musicLufs` normalization, look-ahead ducking, `beatGrid` downbeat snapping, sparse restraint.
- `audio-post-production` — Two-pass loudnorm (`-14`/`-16 LUFS`), adaptive speech-safe STFT denoise, source room-tone continuity.
- `reference-based-editing` — Reference pacing, shot-scale distribution, k-means palette extraction, legible adaptation.
- `creative-criticism` — Beat/cut PNG frame inspection against 6-point rubric, separating genuine defects from intentional restraint, `action: "critique"`.
- `quality-control` — Signal/editorial/design/AV Inspector gates, ASR review gates, verified candidate rollback loop.

## 4. Genre Playbooks
| Genre | Skill | Focus |
| --- | --- | --- |
| Software / UI walkthrough | `product-demo` | Captured genuine UI, region zooms + spotlights, glossary ASR |
| Technical explainer | `informative-videos` | Clear hierarchy, calm or rhythmic pacing, diagrams/stats |
| Faceless explainer (no footage) | `faceless-explainer` | One diagram per idea, cued builds, graphics critic |
| Interview / multi-cam | `podcast` | Multi-source sync, `diarize` speaker cutaways/captions, `-16 LUFS` |
| Essay / mini-doc | `documentary` | Narrative spine, contextual B-roll, J/L cuts, quiet headroom |
| Launch / promo spot | `commercial` | Hook `<2 s`, rapid proof/compare, beat sync, CTA `end_card` |
| Creator talking-head | `vlog` | Retake cleanup, virtual second camera shots, ducked bed |
| Atmospheric brand film | `cinematic-editing` | Deliberate holds, tonal matching, wide negative space |
| Action highlights | `sports-highlights` | Motion peaks, scoreboard OCR, speed ramps, impact hits |

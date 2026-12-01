---
name: subject-framing
description: Apply rule-of-thirds eyeline placement, headroom control (5-12%), upscale caps, active-speaker tracking, and face-safe graphic avoidance.
---

# Subject Framing

## When & Why
Use for every talking-head, interview, multi-cam podcast, or reframed landscape-to-portrait edit (`16:9 → 9:16`) so eyes sit naturally on the upper third, empty wall headroom is reclaimed or intentionally composed, and graphics never occlude faces.

## Professional Craft Rules
- **Eyeline on the upper third (`y ~ 0.30–0.36`)**: Avoid leaving `> 35%` dead empty wall above the presenter's head unless that top band is deliberately used for an architectural title (`place: "top"` / `band-top`) or purposeful minimalist photography.
- **Target 5–12% headroom above hair**: In tight close-ups, keep the crown clear of top platform UI (`reels` top 8% margin) while trimming wasted chest/ceiling voids via `frame` `focus` (`cy` shift).
- **Use measured presenter geometry & smooth stabilization**: Inspect `video_inspect { what: "footage", semantic: true }` first so `headBox`, `eyeLine`, and `quietRegions` guide continuous eyeline-anchored `reframeKeys`, section-aware `shot` scale progression (`wide`/`medium`/`close`), and graphic `avoid` rects; treat low-confidence face detectors cautiously (`presenter-check-skipped`). On handheld clips, apply two-pass `vidstab` stabilization (with `deshake` fallback), obey the `1.25x` upscale sharpness cap (with gentle `unsharp` sharpening), and honor `composition-covers-subject` `fixOps` shifts.
- **Two-speaker clarity**: On podcasts/interviews, alternate wide two-shots and tracked single crops (`activeSpeakers` / `split`) on turn switches with dwell hysteresis so cuts never whiplash between syllables.

## Common Failure Patterns
- Zooming strictly about `(0.5, 0.45)` center while the speaker sits at `y = 0.65`, chopping chin/forehead.
- Placing screenshots or plates directly across eye height because face detection was unavailable or ignored.
- Flagging clean rule-of-thirds breathing room on cinematic wide shots as dead space.

## Executable FRAME Operations
- Reclaim dead upper headroom safely anchored on presenter: `"frame clip=c1 base=1.18 focus=0.5,0.42"`.
- Direction shot beat with focus point: `{ "at": "c:c1", "kind": "shot", "shot": "medium", "focus": { "x": 0.5, "y": 0.38 } }`.
- Intentional top-band negative-space usage: place title `{ "kind": "title", "place": "top", "at": "@hook" }` instead of fighting head placement.

## Expected Result & Verification
Subjects appear balanced, sharp, and unobstructed with captions clearing faces and chins. Verify `crop-cuts-presenter`, `captions-over-presenter`, and `graphics-over-presenter` via `video_inspect { what: "qa" }` and visually confirm eyeline/eyes clearance in `video_inspect { what: "review" }`.

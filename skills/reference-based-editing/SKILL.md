---
name: reference-based-editing
description: Analyze a reference video's cut cadence, shot-scale distribution, extracted k-means palette, and typography cues, and translate them into FRAME tokens without copying flaws.
---

# Reference-Based Editing

## When & Why
Use when the user provides a benchmark clip, competitor reel, or stylistic reference (`reference` asset) to guide rhythm, colour mood, framing scale, and typography treatment (`video_reference` + `video_plan`).

## Professional Craft Rules
- **Distill principles, never copy blindly**: Extract what makes the reference effective—shot scale mix (`wide`/`medium`/`close`), transition restraint, colour temperature/accent energy, and caption/graphic band density—while adapting cleanly to your footage resolution and presenter faces.
- **Run full visual style extraction (`style: true`)**:
  - `pacing`: `cutsPerMinute`, `meanShotSec`, `medianShotSec`.
  - `shotDistribution`: proportion of wide, medium, and close framings to mirror shot variety.
  - `palette`: 5-swatch k-means colour extraction (`extractReferencePalette`: dark surface, highlight, dominant accent, secondary hue).
  - `typography`: vertical caption/headline zone placement.
- **Filter through readability & legibility gates**: Always verify WCAG contrast (`>= 4.5:1` body, `>= 3:1` display) when importing reference accents onto brighter or darker raw footage.

## Common Failure Patterns
- Extracting pacing only (`style` omitted) and missing the colour palette and shot-size distribution.
- Forcing rapid 1-second jump cuts from a music montage onto slow complex speech (`clipped-word` / `frantic-pacing`).
- Applying a reference accent blindly onto low-contrast footage without a translucent backing plate.

## Executable FRAME Operations
- Full style inspection before planning:
  `video_reference { asset: "vref", style: true }`.
- Wire reference directly into a production:
  `video_plan { mode: "produce", action: "start", asset: "v1", reference: "vref", genre: "informative", goal: "..." }`.
- Look replication (saturation adjustments bounded cleanly): add `allowLook: true` in `constraints` only when the user authorizes grading.

## Expected Result & Verification
The edited production echoes the reference's tonal palette, visual density, and shot scale rhythm while keeping speech whole, faces clear, and contrast legible. Inspect `section: "decisions"` and compare rendered frames via `video_inspect { what: "review" }`.

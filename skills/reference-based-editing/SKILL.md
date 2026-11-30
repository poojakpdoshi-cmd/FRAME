---
name: reference-based-editing
description: Extract reference cut pacing, shot-scale distribution, palette, and typography cues to guide FRAME productions.
---

# Reference-Based Editing

## When & Why
Use when the user supplies a reference clip/reel (`reference` asset) to inform pacing, shot variety, and visual colour/typography direction (`video_reference` + `video_plan`).

## Supported Capabilities (`reference.ts`, `style.ts`, `director.ts`, `production.ts`)
- **Pacing & Cuts**: `video_reference {asset}` extracts `cutCount`, `cuts[]`, `meanShotSec`, `medianShotSec`, `cutsPerMinute`, and `pacing`.
- **Visual Style Profile (`style: true`)**: extracts:
  - `shotDistribution`: proportion of `wide`, `medium`, and `close` framings across shots.
  - `palette`: 5-cluster RGB k-means colour palette (`extractReferencePalette`: dominant background/panel tones + accent hues).
  - Typography hints (`typography.position` / contrast) filtered safely against presenter & safe-zone constraints.
- **Production Integration**: pass `reference: "<assetId>"` to `video_plan {mode:"produce"}` — `production.ts` merges the extracted palette accent (`constraints.brand`) and pacing rhythm without forcing cuts mid-word.

## Common Mistakes & Prohibitions
- **Never override safety/legibility blindly**: adopt reference palette accents and pacing only while keeping text contrast `>= 3:1/4.5:1` and presenter boxes clear.
- **No mid-word slicing**: shot durations follow pause/sentence boundaries (`>= 0.35s`) even when reference pacing is fast.

## Required Validation
Run `video_inspect {what:"review"}` and `video_inspect {what:"timeline"}` to verify shot cadence, colour harmony, and unclipped speech.

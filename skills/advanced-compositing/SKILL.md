---
name: advanced-compositing
description: Composite B-roll, Canvas scenes, concave/bezier masks, effects, split-screens, PIP, and alpha exports in FRAME.
---

# Advanced Compositing

## When & Why
Use when combining multi-track visuals, split screens, PIP windows, shape/bezier masks, lighting effects, perspective warps, or camera-linked 2.5D parallax.

## Supported Operations (`video_edit` & `scene`)
- **Multi-Layer Framing**:
  - `splitscreen {srcs, at, d, layout:'2h'|'2v'|'2x2'|'3v', gap, z}`
  - `pip {src, at, d, in, pos:'br'|'bl'|'tr'|'tl', scale, feather, z}`
  - `parallax {srcs, at, d, drift, z}`
  - `broll` & `VisualScene` (`image`/`video` layers with `fit:'contain'|'cover'`, `radius`, `crop`).
- **Masks & Effects (`fx` op & scene layers)**:
  - `mask`: `rect`, `ellipse`, `poly`, `concave`, `bezier` (`bezierStart`, `beziers`), `feather`, `invert`, animated `keys`, directional `reveal`.
  - **Effects**: `kf`, `blur` (`gaussian|directional`), `glow`, `shadow`, `blend` (`source-over|multiply|screen|overlay|darken|lighten|lighter|soft-light|hard-light`), `chromakey` (`similarity`, `blend`, `despill`), `mblur`, `persp` (4-corner warp), named `chain` presets.
- **2.5D Scenes**: set `depth` across layers + `cameraTarget: 'all'` (moves graphics and base layers cleanly together) + `focus` DoF + `mblur`.
- **Alpha Export**: `video_render {alpha:true}` for isolated graphics overlays (`.mov` ProRes 4444 or `.webm` VP9).

## Craft Standards & Prohibitions
- Always verify explicit integer `z` stacking when layering `broll`, `pip`, and `VisualScene` overlays (`broll` defaults to `0`, scenes layer above footage).
- Keep `mblur` sample counts (`2..8`) modest so render budgets stay crisp without smearing text.

## Required Validation
Run `video_inspect {what:"review"}` on split-screen, PIP, mask-reveal, and perspective transitions to check edge feathering, alpha clean-up, and subject clearance.

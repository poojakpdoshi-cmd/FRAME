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

## Subject mattes: text and graphics behind the person
`behind:true` on a direction beat, or on a scene spec, draws that graphic BEHIND the on-screen person. FRAME computes a neural matte (MediaPipe selfie segmenter, pinned model, temporally stabilized, soft edges), runs it through the clip's own timing and framing, and re-composites only the original subject pixels on top. The background and the person's appearance are never changed.
- **Use it for:** a hero title or section word that the person stands in front of (depth, a magazine-cover feel), a large number behind a presenter, or a light-leak shape between the person and the backdrop.
- **Avoid it for:**
  - running text, captions, product UI or anything the viewer must read in full;
  - group shots (the matte covers every person);
  - fast movement across the text (the occlusion jitters).
- **Composition:** place the word so the person hides at most about a third of it. Hidden letters must not change the reading ("ORBIT" behind a head still reads; a hidden "NOT" would invert the meaning). Hold it 1.5–3 s at a section start, not under continuous speech.
- **Failure patterns:**
  - the key word fully hidden;
  - behind-text on every section (it becomes a gimmick);
  - a low-contrast word with a matte edge cutting through it;
  - assuming it worked without checking the render notes.

**Verification:** the render response carries `mattes:n` when a matte was used. `notes` explains any fallback: no model or runtime means the graphic is drawn in front, never faked with a rectangle. Inspect a frame mid-beat: letters must stop cleanly at the person's edge and stay visible over the background.

## Required Validation
Run `video_inspect {what:"review"}` on split-screen, PIP, mask-reveal, and perspective transitions to check edge feathering, alpha clean-up, and subject clearance.

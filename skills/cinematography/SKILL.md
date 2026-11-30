---
name: cinematography
description: Direct shot selection, camera movement motivation (push/pull/drift), lighting/exposure continuity, and restrained colour grading across cuts.
---

# Cinematography

## When & Why
Apply across shot planning, camera moves (`frame`, `zoom`, `shot`), cut boundaries, and `grade` / `color` passes so edited clips feel photographed with purpose rather than stitched from flat webcam/phone takes.

## Professional Craft Rules
- **Every shot change marks a narrative beat**: Shift shot scale (`wide` establish -> `medium` body -> `close` punchline/emotion) at section changes or thought turns (`shot` beat or `frame` op), rather than oscillating randomly or holding an identical shot across 5 cuts.
- **Motivate camera moves**: Slow pushed movement (`1.0 → 1.045`, `zoom` `mode: "smooth"`, `ease: "smooth"`) draws lean-in focus during critical insight; keep camera locked on detailed UI walkthroughs so interface labels remain tack sharp.
- **Respect source resolution ceilings**: Calculate effective upscale (`outH / srcH * base`). Keep cropped scale `<= 1.25–1.35x` on sub-720p vertical phone clips (`478×850`) so skin/hair never blurs noticeably; use `unsharp` only gently.
- **Match exposure & roll off highlights before stylizing (`allowLook`)**: Inspect `overexposed-source` and `colour-mismatch` advisories first. Use highlight shoulder rolloff (`highlights: -0.35..-0.45`) + gamma `exposure` rather than crushing blacks with additive brightness.

## Common Failure Patterns
- Zooming `1.7x` on a `480 px` WhatsApp video export, producing soft mushy faces.
- Ignoring 40+ level brightness shifts between multi-clip cuts (`colour-mismatch` / `abrupt-cut`).
- Over-saturating skin tones or adding heavy teal-orange LUTs without `constraints.allowLook`.

## Executable FRAME Operations
- Section shot change: `{ "at": "@section turn", "kind": "shot", "shot": "close", "why": "lean in for the payoff claim" }`.
- Gentle camera push: `"zoom @turning-point to=1.08 d=3.2 mode=smooth"`.
- Shot exposure/highlight recovery (`allowLook: true`): `{ "at": "c:c1", "kind": "grade", "exposure": -0.35, "contrast": 1.05 }`, or shot-match automatically via `colormatch`.

## Expected Result & Verification
Cuts between takes feel natural in scale and exposure, highlights keep detail instead of clipping pure white, and camera pushes direct attention cleanly. Verify `colour-mismatch`, `overexposed-source`, and `repetitive-framing` via `video_inspect { what: "qa" }` and compare before/after stills via `video_inspect { what: "review" }`.

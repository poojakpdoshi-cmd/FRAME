---
name: cinematic-editing
description: Shape deliberate pacing, J/L-cut continuity, restrained curves/LUTs, and ambient stems in FRAME.
---

# Cinematic Editing

## When & Why
Use for brand films, visual essays, trailers, and atmospheric pieces (`genre: "cinematic"`) where pacing, mood, lighting continuity, and breathing room drive emotion.

## Workflow & Supported Tools
1. Start with `video_plan {mode:"produce", genre:"cinematic", goal, constraints:{target, ratio, allowLook:true, captions:false}}` (or custom `video_plan {template:"cinematic_explainer"}` / `frame.direction/2`).
2. Shape picture/sound overlaps with `jcut` and `lcut`, smooth camera moves via `frame` (`push`, `io`/`expo` easing) and subtle `reframe` / `stabilize`.
3. Match shots across cuts using `color` (`exposure`, `temp`, `tint`, shoulder `curves`, `lut`, `vignette`, `inputColorSpace`), `music` ambient stems, and `audio {twoPass:true, target:"cinema"|"youtube"}`.
4. Reserve graphics (`minimal` or `documentary` profile, `bare` variant) for clean title cards, chapter markers, or subtle `lower_third` identifications.

## Craft Standards & Prohibitions
- **No jarring pop captions or tight jump cuts** on atmospheric takes; honor non-speech holds via `min` duration and `preserve` beats.
- **Keep cuts unified**: fix >15-level brightness/tint jumps between shots (`colour-mismatch`).
- **Subtle sound design**: prioritize environmental audio, `lcut`/`jcut` tails, and wide fades (`fade: 2..3s`) over repetitive `pop` SFX.

## Required Validation
Run `video_inspect {what:"review"}` across cut transitions and opening/closing holds, checking tonal match, black/freeze discipline, and `-1.0 dBTP` headroom.

---
name: frame-production
description: Drive FRAME's persistent 13-stage production pipeline, creative direction, capture, and verified critique loop.
---

# Frame Production Orchestrator

## When & Why
Use `video_plan {mode:"produce", ...}` for end-to-end productions instead of stitching manual edits from scratch. State persists in `.tmep/productions/<id>.json` (`frame.production/1`) across 13 stages:
`ingest -> intelligence -> brief -> strategy -> roughcut -> assets -> motion -> fine -> finish -> preview -> inspect -> correct -> final`.

## End-to-End Flow
1. `video_import {paths}` (pass all video, audio, and image files).
2. `video_transcribe {assets:[...], glossary:[...]}` to seed proper nouns and brand terms into Whisper `--prompt`.
3. `video_plan {mode:"produce", action:"start", asset|assets, genre, goal, constraints, understanding?, direction?}` (use `until:"inspect"` or `until:"correct"` before `final`).
4. Inspect compact slices via `action:"status"|"report", section:"script"|"opportunities"|"requirements"|"chapters"|"quality"|"ask"|"direction"|"critique"`.
5. Acquire missing visuals with `action:"capture"` (Chromium/Edge CDP capture into library) or `action:"fulfill"`.
6. Run `video_inspect {what:"review"}` to render `>=540px` beat-aligned PNGs + contact sheet, inspect visually, and submit `action:"critique", findings:[{code, class, at, msg, fixOps}]`.
7. Finish with `action:"resume", until:"final"` — emits output MP4 plus `renders/<id>.provenance.json`.

## Parameters & Constraints
- `genre`: `informative | cinematic | sports | podcast | product | educational`.
- `goal`: string or `{outcome, audience, cta, keyPoints, product}`.
- `constraints`: `{target, min, ratio, captions, zooms, graphics, transitions, music, order, product, glossary, fixes:[[find,replace]], brand:{accent,panel,head,body,profile}, design:{...}, allowLook, approvedRegions}`.
- `understanding`: optional `frame.understanding/1` merged over deterministic analysis.
- `overrides`: per-stage `{skip, ops, append, drop}`.

## Common Mistakes & Prohibitions
- **No blind `until:"final"`**: always run visual `review` and `action:"critique"` before final encode.
- **Respect explicit constraints**: never force looks/music/captions when `conflicts()` or user constraints forbid them.

## Required Validation
Confirm `quality.objectiveRemaining === 0`, `finalVerified === true`, and no unreviewed `review`-kind questions remain in `section:"ask"`.

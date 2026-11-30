# Phase 16 status: implemented slice, acceptance incomplete

Dedicated branch: `feat/phase-16-creative-intelligence`, stacked on Phase 15. No merge, publication, private footage upload or paid API use. RTK, Context Mode and Codebase Memory MCP remain unused/disabled.

Implemented: shared per-source creative planning/acquisition; source-aware graphics, genuine supporting visuals and procedural treatment selection; clip-scoped audio/colour/framing; square speaker-key timing fixes; evidence inventory across 17 critique dimensions; missing/unnecessary intervention findings; encoded baseline/candidate verification, bounded rollback and approved-region preservation; unit-span inspection with correct offsets; bounded source PCM retrieval; FFmpeg 7 CFR repair; offline model comparison and local creator-evaluation procedure.

Validation and complete rendered demonstrations are recorded in `VALIDATION.md` and `WORKLOAD.md`; raw measured records are alongside them. None of these constitutes production readiness. No real creator-footage or independent human review was possible here. The semantic candidate failed its target and is not enabled in production.

## Quality recovery (after the Codex handoff)
See [QUALITY_RECOVERY.md](QUALITY_RECOVERY.md). The largest root cause of "just captions" is that every creative decision comes from keyword heuristics, and a capable model had no durable way to direct. **Added:** creative direction (`frame.direction/1`) as a persistent, validated, selectively recomputed production input, plus `section:"script"`. Validation on the user's real footage (A / B / C) is still pending; the procedure is in that file.

## Cumulative unresolved requirements / release blockers

| Origin | Open item | Status/severity |
|---|---|---|
| 10–16 | Actual user reel, complete real-output A/B and independent human review | **high release blocker**; local procedure supplied |
| 12–16 | Cards, split, PiP and multi-camera on real presenters; Hindi/Hinglish and group shots | **high**; synthetic integration is insufficient |
| 15–16 | Active-speaker angle selection and external dialogue-track replacement | **high**; variety-based angle selection remains |
| 16 | Directed edits (version C) proven better on real footage than automatic A/B | **high**; direction mechanism implemented, real-footage comparison pending |
| 16 | General professional criticism of meaning, emotional arc, unfamiliar/hybrid content and free-form instructions | **high**; 17-dimension evidence inventory has explicit partial coverage |
| 16 | Broad composition/pacing/narrative/music exploration and independently verified creative improvements | **high**; only existing treatment candidates and bounded Inspector alternatives |
| 11/14–16 | Semantic understanding beyond heuristics | medium; tested MiniLM prototype underperformed, not promoted |
| 15–16 | Range-limited inspection caching after chapter revision | medium; correction segments supported, chapter revisions still inspect whole output |
| 15–16 | Automatic placement of image, music and SFX source roles | medium; genuine library assets/explicit music supported; arbitrary unlabelled source roles not inferred |
| 12/14–16 | Crop composition raster runs to bounds | medium; not implemented |
| 14–16 | Automatic speed ramps, freezes, match cuts, parallax and motion continuity | medium; ops exist, automatic selection not closed |
| 14–16 | Validated shot/exposure matching, restoration and optional super-resolution | medium; conservative existing treatments only |
| 14–16 | Music structure, beat-aware editorial optimization and contextual sound-event models | medium; not implemented |
| 13–16 | Stock/product/map/generation providers and screen-recording acquisition | medium; no new authorized provider integrations |
| 13/15–16 | Playwright DNS rebinding time-of-check window | low residual security risk, carried forward |
| 10–16 | Unpinned ggml models; fresh Windows Python/macOS setup; PR #27 | medium/low, carried forward |
| 10–16 | Square speaker crop | deterministic timing/dimension fixes and regression; real footage acceptance remains open |

No completed feature is represented as full closure of these release gates.

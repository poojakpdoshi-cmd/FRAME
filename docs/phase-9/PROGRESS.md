# FRAME — Phase 9: End-to-End AI Workload Offloading

Branch `feat/phase-9-offload` from Phase 8 head `3f1dd1f` (PR #35, CI 6/6, contains Phase 7 `40ddb30`).
Stacked draft PR #36 (CI **6/6 success** at `955397f`, run 46226768681); no merge without approval. Evidence: `docs/phase-9/evidence/`. Machine: 4 vCPU Linux
container, FFmpeg 6.1.1.

| Stage | Status | Result |
|---|---|---|
| 9.0 baseline | done | Cold production (*Tears of Steel* 15–75 s, semantic on): 113 s, **1 564 MB** whole-tree peak, of which FFmpeg 1 353 MB (two concurrent unit encodes of ≈ 675 MB). Warm production on the same footage: 10 s, 269 MB |
| 9.1 router | done | `engine/router.ts`: cache → deterministic → local-light → local-heavy → external; route log per production (`section:"routes"`, summary in the minimal view); heuristics labelled as not semantic understanding; FRAME never calls an external model |
| 9.2 decision memory | done | `approve` saves constraints, style and structure as a profile; reuse checks a profile version and the transcript and footage hash, and recomputes a stale structure rather than reusing it. Existing stage hashes, analysis cache and render-unit cache provide partial recomputation |
| 9.3 agent workload | done | `section` (ask, decisions, quality, routes, timeline, stage:&lt;name&gt;) for progressive detail; minimal answer ≈ 110 tokens; opt-in usage recorder for tool calls (`FRAME_USAGE_LOG`) |
| 9.4 resources | **target met (memory)** | Unit encodes are scheduled within a memory budget. Peak **1 564 → 894 MB (−43 %)**; output frames identical (SSIM 1.0); final render +10 % time (36.8 → 40.6 s). Parallel unit encodes used 2× the memory for 4 % less time, because libx264 already used all cores |
| 9.5 budgets and quality | partly done | `memoryMB` on productions, `memoryBudgetMB` on renders, `FRAME_RENDER_MEMORY_MB`; render quality profiles unchanged (draft/standard/high). No new accuracy work: profiling did not point to speech, scene or speaker models as the cost driver |
| 9.6 AI usage benchmark | done (one task, one run) | Provider-reported tokens from this agent session: C uses **85 % fewer task tokens than A** and 61 % fewer than B, at better measured framing than A (below) |
| 9.7 real-footage test | **blocked** | No user-owned informative, product or talking-head footage available; procedure in [docs/phase-8/USER_REEL_TEST.md](../phase-8/USER_REEL_TEST.md) (`--genre product`, `podcast` and so on) |

## 9.6 benchmark — same task, footage, model and quality criteria
Task: from `tos-15-75.mp4` plus subtitles, a 30–40 s 9:16 reel with burned captions, pauses removed, speaker
framed, −14 LUFS. A = conventional agent editing with shell, Python and FFmpeg; B = FRAME Phase 8, one
production call (standard detail); C = FRAME Phase 9, one call (minimal detail). All three were performed by
the same agent (this session's model) and delimited by markers. Usage comes from the provider-reported
`usage` counters in this session's transcript (`bench/phase9/session-usage.ts`). Cache writes are attributed
to the workflow whose tool result they contain.

| | A conventional | B Phase 8 | C Phase 9 |
|---|---|---|---|
| Model invocations | 4 | 1 | 1 |
| Tool calls | 4 (probe and read subtitles, write and run script, contact sheet, view it) | 1 | 1 |
| New input tokens (uncached + cache writes) | 3 925 | 1 894 | **621** |
| Output tokens | 2 913 | 801 | **424** |
| **Task tokens (new input + output)** | 6 838 | 2 695 | **1 045** (−85 % vs A, −61 % vs B) |
| Cache-read tokens (session context re-read per call) | 2 407 989 | 604 533 | 605 018 |
| Generated code | 42-line Python script | none | none |
| Revisions or corrections | 0 (no verification beyond one contact sheet) | verified (0 needed) | verified (0 needed) |
| Output | 30.5 s, −13.9 LUFS, static centre crop | 31.4 s, −13.9 LUFS, speaker framing | identical to B |
| Labelled speaker inside the crop | 0.31 | 0.78 | 0.78 |
| Objective Inspector findings | not inspected | 0 | 0 |
| Project disk | 23 MB | 69 MB | 69 MB |

Caveats:
- One task, one run, one agent who knew the task in advance; A was done competently but without iteration.
- Cache reads are dominated by this session's long accumulated context (≈ 600 k per call). In a fresh agent
  they would be far smaller but would still scale with the number of calls (4 vs 1).
- Reasoning tokens are not reported separately by this provider record.
- The 80–95 % research target is met on this one task for task tokens (−85 % vs A), not in general.
- FRAME's extra disk is the render-unit and audio cache (38 MB) that makes warm re-renders take ~10 s.

## Limits
- No independent human review and no real informative, product or talking-head footage (9.7 blocked).
- The router records and orders decisions; the semantic ones (story structure, hook) remain transparent
  heuristics, with close calls returned as questions.
- Memory estimates are calibrated on libx264 on this machine; hardware encoders use a base estimate only.

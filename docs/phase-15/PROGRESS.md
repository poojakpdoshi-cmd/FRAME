# FRAME — Phase 15: Multi-source, long-form production (vertical slice)

Branch `feat/phase-15-longform` from Phase 14 head `523b191` (PR #41). Stacked draft PR; no merge without approval.
RTK, Context Mode and Codebase Memory MCP remain disabled.

## Architecture (implemented, through `video_plan {mode:"produce", assets:[...]}`)
```
sources in any order (video, audio, images)
 └─ media index (engine/longform.ts): kind, duration, orientation, recording time (container metadata), speech,
    quality flags, mean brightness, duplicates (identical files merge at import), alternate angles,
    pairwise AUDIO SYNC (media/sync.ts) with confidence and abstention; cached per content
 └─ units (story/longform.ts): sentences (split at punctuation, long pauses and restarts); shots for speech-free footage
 └─ takes: repeated lines grouped (word overlap, same figures) → the cleanest take kept; rejected takes with reasons
 └─ chapters: source boundaries, topic shifts (lexical cohesion), long gaps; attributes: speech, words/s, keywords,
    role (intro / outro / body), ordinal cue, motion
 └─ narrative order: intro first, outro last, ordinal cues, recording time; never reorders inside a recording
    (context and chronology preserved); uncertainty stated when no evidence exists
 └─ per-chapter strategy: pause threshold by speech density (0.45 / 0.7 / 1.2 s); speech-free footage preserved
    uninterrupted, uncaptioned; cutaways allowed or not
 └─ operations: keep (chapters in order), broll cutaways from synced angles (the speaker's audio continues)
 └─ existing pipeline: Phase 14 transitions across sources (boundary records over all analyses), captions, cues,
    render, audiovisual Inspector incl. measured output A/V sync
```
**Retrieval** is compact and selective (`section:"chapters" | "selection" | "sources" | "longform"`). On the 5-minute project the four sections total 3.8 KB and the minimal status 484 B. No transcript or frame reaches the agent.

**Revision:** `revise {constraints:{chapters:{drop,order}}}` recomputes strategy → final only. Media analysis, transcripts and sync are cached per content, and render units are content-addressed.

## Measured results (synthetic fixtures — correctness and resources only, not creative evidence)
| Capability | Evidence |
|---|---|
| Audio sync | known offsets recovered **exactly** (1.370 s, −0.420 s; tolerance 1 ms) at different gains and with room noise (`packages/media/test/sync.test.ts`). In the multi-source project: main ↔ angle 2.300 s (truth 2.3). All 9 other pairs abstain, including two recordings with the same rhythm but different sound (waveform r 0.016–0.026). |
| A/V sync on the rendered output | audio cross-correlated against source per speech clip: **0 ms** offset on all 3 clips measured (r 0.97–1.00). Over 2 frames would be an objective defect. A unique correlation peak is required: periodic audio (a pure tone, a hum) is reported as *not measurable*. A first version reported false 110–120 ms "offsets" on a 300 Hz test tone; the full e2e suite caught it. |
| Duplicates | byte-identical files merge at import and are considered once (stated in uncertainty). |
| Take selection | flubbed take ("um … um … and", trailing off) rejected for the clean retake, with reasons. "Point 1 …" and "Point 2 …" are never treated as the same line. |
| Narrative order | given order outro, main, ambient, intro, angle → produced order **intro → main → ambient → outro**. The main and ambient positions are flagged *uncertain* (no cue, no recording time). |
| Segment adaptation | speech-free chapter kept uninterrupted and uncaptioned; dense speech tightened (0.45 s); transitions across sources from Phase 14 |
| Cutaways | the synced angle covers every other sentence ≥ 2.5 s in body chapters; the angle is never cut in with its own audio |
| End to end | `tests/phase15-longform.test.ts`: import → transcripts → one `produce` call → rendered video with sound → Inspector clean (no freeze, no sync defect) → chapter revision |

### Long-form workloads (`bench/phase15/workload.ts`, `FRAME_MODELS` empty, this container)
| Project | Source footage | Output | Production | Peak tree memory | Disk |
|---|---|---|---|---|---|
| ~5 min main + 4 sources | ≈ 410 s, 5 sources | 195 s | **272 s** (strategy 3.9 s; preview 28 s; inspect 35 s; correct 34 s; final render 157 s) | 990 MB | 240 MB |
| ~15 min main + 4 sources | ≈ 1 730 s, 5 sources | 558 s (9.3 min) | **772 s** (strategy 10 s; preview 75 s; inspect 96 s; correct 96 s; final render 452 s, 157 units) | 1 042 MB | 486 MB |

Selective revision on the 5-minute project:
| Revision | Stages recomputed | Final render | Units reused |
|---|---|---|---|
| restore all chapters after a drop | strategy → final (no analysis) | 4.4 s | 53 / 53 |
| drop the 10 s ambient chapter | strategy → final | 9.1 s | 50 / 52 (preview 50 / 52) |

Selective revision on the 15-minute project (these runs overlapped the e2e suite, so total times are inflated):
| Revision | Final render | Units reused | Whole revision |
|---|---|---|---|
| restore all chapters after a drop | 12.7 s (first render: 452 s) | 157 / 157 | 280 s |
| drop the 10 s ambient chapter | 17.4 s | 154 / 156 (preview 154 / 156) | 329 s |

Scaling from 5 to 15 minutes: production 272 → 772 s (≈ linear in output length), peak memory 990 → 1 042 MB (bounded by the existing memory-aware unit scheduler), analysis and strategy 3.9 → 10 s. Compact retrieval stays the same size (sections 3.9 KB, status 484 B).

The remaining cost of a revision is inspection and verified correction of the **whole** output (35 + 34 s at 5 minutes). Range-limited inspection after a chapter change is not implemented (register).

## Phase 14 vs Phase 15
- **Phase 14's supported task** (single-source fixture, identical input): identical decisions (J-cut + cross-dissolve, no abrupt cut). Phase 15 additionally reports the measured output sync. No regression.
- **Multi-source:** Phase 14 has no multi-source production (`produce` takes one asset). Ordering, take selection, sync and cutaways would have to be done by the agent by hand. This is a **capability** difference; no token saving is claimed (no provider token measurements were available).

## 15.0 closure
| Item | Result |
|---|---|
| A/V sync measurement | **Done** (above), on the rendered output |
| DNS rebinding for authorized hosts | **Mitigated:** an authorized *hostname* must resolve to public addresses (any private answer is refused); explicit IP literals and loopback names stay allowed. Deterministic test with an injected resolver. **Residual:** Playwright's own fetch resolves again after the check (a narrow time-of-check window). |
| Cross-clip colour/exposure consistency | **Measured only:** per-source mean brightness, with outliers > 40 levels from the median reported in `uncertainty`. Not applied automatically: no objective evaluation of a correction was possible here. |
| Real-footage colour pipeline (found) | mixed-source renders **failed**: BT.470BG primaries were passed to zscale as `470bg`, which FFmpeg accepts only for the matrix. Fixed (`pin=bt470bg`). Any production mixing BT.601-PAL-tagged and other sources hit this. |
| Semantic/multimodal models | **Blocked:** model hosts are unreachable (verified in Phase 14). The frozen-label procedure `bench/phase14/semantic-eval.ts` is the reproducible evaluation to run where models can be downloaded. |
| 1:1 speaker crop defect; automatic speed ramps and match cuts; graphics compositing crop-to-bounds | **Not done** this phase (register). |

## Not achieved (disclosed)
- **No real footage, multi-camera recordings or human evaluation.** Every result above is from synthetic fixtures. The user's reel and public media hosts are unreachable.
- **Angle selection** is variety-based (alternate sentences, quality-gated), **not active-speaker-based**: no face models are available here. Separate dialogue-track replacement (an external recorder's audio replacing camera audio) is detected by sync but **not applied**.
- **Topic chapters** use lexical cohesion over keywords; repetitive vocabulary yields one large chapter. There is no semantic model, and callbacks and thematic regrouping across recordings are not implemented.
- **Multi-source plans don't generate per-source graphics or supporting-visual items** (Phases 11–13); they apply to single-source productions.
- Images and separate music or sound-effect sources are indexed but not placed automatically.
- No proxy previews beyond the existing preview quality. Inspection is whole-output.

## Validation
`tsc` clean · unit 327/327 · e2e 95/95, both run with `FRAME_REQUIRE_BROWSER=1`. New tests:
- `packages/media/test/sync.test.ts`;
- `packages/story/test/longform.test.ts`;
- `packages/media/test/capture-security.test.ts` (rebinding);
- `tests/phase15-longform.test.ts`.

## Cumulative register of incomplete requirements (updated)
| Phase | Requirement | Severity | Planned resolution |
|---|---|---|---|
| 10–15 | Human evaluation on real creator footage; the user's reel | **high** | needs footage and reviewers; run on the user's machine |
| 12–15 | Card / split / PiP and multi-camera on real presenter footage | **high** | needs real footage |
| 15 | Active-speaker angle selection; dialogue-track replacement from an external recorder | **high** | face models; audio-replacement op |
| 15 | Range-limited inspection and correction after a chapter revision | medium | inspect only changed units |
| 11/14/15 | Semantic understanding beyond heuristics (83 % baseline) | medium | local embedding model where reachable |
| 15 | Multi-source graphics and supporting visuals (Phase 11–13 items per source) | medium | per-source plan mapping |
| 15 | Images, music and sound-effect sources placed automatically | medium | asset-role inference |
| 12/14 | Composition render cost (crop vector runs to bounds) | medium | — |
| 14 | Speed ramps, freezes, match cuts and parallax chosen automatically | medium | rules over boundary records |
| 14/15 | Colour and exposure matching applied (now measured only); restoration and super-resolution | medium | objective evaluation first |
| 14 | Music structure, beat-aware cutting, sound-event models | medium | — |
| 13 | Stock, product imagery, maps and generation providers; screen-recording acquisition | medium | authorized integrations |
| 13/15 | DNS rebinding time-of-check window inside Playwright's fetch | low | resolve-and-pin in a custom fetch |
| 10 | ggml models unpinned; Windows Python and macOS fresh install; Hindi/Hinglish and group shots; 1:1 speaker crop; PR #27 | medium / low | as before |

# FRAME — Phase 8: Autonomous Creative Direction

Branch `feat/phase-8-direction` from Phase 7 head `40ddb30` (PR #34, CI 6/6). Stacked draft PR #35; no merge
without approval. Evidence: `docs/phase-8/evidence/`. Own-footage test: [USER_REEL_TEST.md](USER_REEL_TEST.md).

| Stage | Status | Result |
|---|---|---|
| 8.0 closure | done | Phase 7 CI 6/6 at `40ddb30`. Phase 7's missed targets are still missed: scene types 69.6 % (target 85 %), Hindi WER 34.6 %, conversational English WER not measured; speaker coverage in two-shots 0.71 |
| 8.1 creative director | done | `story/creative.ts`: sentence roles (hook/setup/point/example/payoff/cta), information value, hook strength with evidence, retakes, fillers, stutters. Director records the structure and why; music only from audio the user imported, applied only on `music:"auto"` |
| 8.2 strategy comparison | done | ≤ 3 candidates (chronological, hook-first with dependent lines, highlights) scored on the request, information, continuity, hook, assets and cost; near ties (< 0.05) become open creative decisions |
| 8.3 connected decisions | done | Rough cut uses the chosen structure; corrections and creative revisions are judged by the Inspector; no background change, no colour look without authorization, explicit instructions win (`conflicts()`) |
| 8.4 adaptive routing | partly done | Scene abstention < 0.4 (Phase 7 frames: 81.4 % accuracy on 76 % coverage, vs 69.6 % on all); transcript review gate (non-English or > 15 % low-confidence words even from Parakeet); speaker abstention < 25 % coverage; mouth pass only when people share a frame; full process-tree memory tool. **Not improved:** group shots (a people-count rule gave more false than true positives), Hindi/Hinglish accuracy |
| 8.5 creative self-critique | done | Alternatives for static stretches (speech-anchored punch-ins) and wandering, non-speaker crops; previewed, kept only if the advisory goes and nothing new appears; refused when policy or instructions forbid; labelled subjective |
| 8.6 user-footage test | tool done, **blocked** | `bench/phase8/compare-reel.ts`: both versions, complete renders, blind side-by-side, reviewer form. No real unedited informative reel or independent reviewers available, so no scores are reported |
| 8.7 workload | done | Minimal production view ≈ 105 tokens vs ≈ 600 for Phase 7 (−81 %); 3 calls per reel; open questions typed `creative` / `review` / `input` |

## Phase 7 vs Phase 8 on identical inputs
*Tears of Steel* segments 15–75 s and 185–250 s, request `{genre: cinematic, target 40, min 30, 9:16, captions}`
(`evidence/production-eval-p{7,8}.json`, `proctree-p{7,8}.json`).

| | Phase 7 | Phase 8 |
|---|---|---|
| Edits (ranges, duration, loudness) | A 31.4 s, B 38.6 s, −13.9/−14.0 LUFS | **identical** ranges, durations and loudness |
| Labelled speaker inside the crop (A) | 0.78 | 0.78 |
| Objective findings | 0 / 0 | 0 / 0 |
| Wall time A / B | 74 / 98 s | 70 / 94 s |
| Peak memory, whole process tree | 1 531 MB | 1 610 MB |
| — of which FFmpeg / Python workers / Node | 1 358 / 428 / 225 MB | 1 429 / 425 / 244 MB |
| Model storage | 64 MB | 64 MB |

On this cinematic dialogue Phase 8 makes **the same edit** as Phase 7: no regression, and no measurable creative
gain. Phase 8's structural work (hook-first, retake removal, punch-in revisions) applies to talk genres, and it
is verified only on scripted transcripts in tests, not on real footage. Three regressions found during this
comparison were fixed before these numbers: global speaker abstention at 50 % reverted A to static framing
(0.78 → 0.33); story ranges cut every pause between sentences (18 clips in B); and "Go! Go!" was removed as a
stutter.

Memory: FFmpeg rendering, not the models, dominates the peak (≈ 1.4 GB); model workers stay below 0.45 GB
and exit after each pass.

## Limits
- Creative scoring is a transparent heuristic, not taste; close calls are reported in `ask`.
- No independent human review; no real informative or product reel. No Phase 8 creative quality claim is made.
- Group shots and Hindi/Hinglish remain weak; small or profile faces limit speaker coverage.

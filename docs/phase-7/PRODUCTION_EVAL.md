# FRAME Phase 7 — Comparative production evaluation (7.6)

Phase 6 (head `66663ca`, git worktree) and Phase 7 (this branch) each produced a 9:16 reel from the same two
*Tears of Steel* segments (CC BY 3.0; the exact files used in Phase 6: `tos-15-75.mp4`, `tos-185-250.mp4`,
360p, official subtitles as transcript) with the same request and one production call:
`{genre: "cinematic", constraints: {target: 40, min: 30, ratio: "9:16", captions: true}}` — `min` is the
frozen rubric's 30 s floor (`docs/phase-6/RUBRIC.md`); Phase 6 cannot express it and ignores it. Same machine,
one version after the other, semantic layer on (Phase 7 also runs the active-speaker pass).
Harness: `bench/phase7/production-eval.ts`; evidence: `evidence/production-eval-p6.json`, `-p7.json`,
contact sheets `evidence/tos-*-p{6,7}-sheet.jpg` (one frame per 4 s).

## Measurements
| | A Phase 6 | A Phase 7 | B Phase 6 | B Phase 7 |
|---|---|---|---|---|
| Output duration | 28.3 s | **31.4 s** | 38.6 s | 38.6 s |
| Loudness / true peak | −13.8 LUFS / −1.3 dBTP | −13.9 / −1.2 | −14.0 / −1.2 | −14.0 / −1.2 |
| Dead air > 1 s | 0 | 0 | 0 | 0 |
| Crop | static (offset 0.497) | active-speaker follow | static (0.407) | active-speaker follow |
| **Labelled speaker inside the crop** (36 labelled steps in the edit, segment A) | 0.33 | **0.78** | — (no labels) | — |
| Objective Inspector findings (Phase 7 Inspector) | n/a | 0 | n/a | 0 |
| Advisories | colour-clipping, 4× missing-moment | colour-clipping, 3× missing-moment, static-stretch | colour-clipping, 3× missing-moment | colour-clipping, 3× missing-moment, 2× excessive-crop-motion |
| Wall time / peak RSS | 57.6 s / 185 MB | 81.4 s / 208 MB | 79.5 s / 209 MB | 102.5 s / 246 MB |
| Agent tool calls / agent-written payload | 3 / 237 tok | 3 / 284 tok | 3 / 237 tok | 3 / 284 tok |

Phase 7 is slower (+24–42 %): the active-speaker pass and the verified correction stage (≈ 5 s).

## Rubric scores (agent-only)
Scored from the contact sheets **before unblinding** (`bench/phase7/blind-sheets.ts`; order randomized per
segment, key in `evidence/blind-key.json`). The blinding is weak — the rater built both versions and the
duration difference is visible — and this is **not** an independent human assessment.

| Criterion (1–5) | A Phase 6 | A Phase 7 | B Phase 6 | B Phase 7 |
|---|---|---|---|---|
| Editorial relevance | 4 | 4 | 4 | 4 |
| Visual quality | 4 | **3** | 4 | **5** |
| Captions | 5 | 5 | 5 | 5 |
| Pacing (30–45 s, dead air, cuts) | 3 (28.3 s) | **5** | 5 | 5 |
| Audio | 5 | 5 | 5 | 5 |
| Effects | 5 | 5 | 5 | 5 |
| **Total / 30** | **26** | **27** | **28** | **29** |

- A, visual: in Phase 7's sampled frames 3–4 Celia speaks while the crop holds the listening Thom — the 360p
  mouth pass did not detect her turn (small profile faces). Phase 6's static centre crop happened to include her
  at those instants. The dense labelled measurement over the same segment still favours Phase 7 (0.78 vs 0.33);
  the sparse 8-frame sample does not. Phase 6's earlier score for this output was 25 (visual 3, sampled every
  5 s); with this sampling it is 26.
- A, pacing: Phase 7 meets the 30 s floor by keeping a further line of dialogue under the `min` constraint.
- B, visual: Phase 6 cuts the speaking man's face off at the frame edge in one sampled frame; Phase 7 frames him.

**Result:** Phase 7 scores higher on both segments (27 vs 26, 29 vs 28) — small, agent-rated gains, one of them
from meeting a length requirement Phase 6 could not express, and a visual regression in segment A's sparse
sample. Not a demonstration of broad creative superiority; talking-head, informative and product footage were
not available with usable rights, so [USER_FOOTAGE_EVAL.md](USER_FOOTAGE_EVAL.md) gives the workflow to repeat
this on owned footage with independent blind raters.

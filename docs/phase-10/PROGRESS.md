# FRAME — Phase 10: Production readiness and final evaluation

Branch `feat/phase-10-release` from Phase 9 head `955397f` (the branch is `feat/phase-9-offload`, PR #36,
CI 6/6 in run 46226768681). Stacked draft PR #37; no merge, publish or release without approval.
Evidence: `docs/phase-10/evidence/`.

## Verdict: **beta (0.10.0-beta.1)** — not production-ready
Engineering, installation, reliability and resource use are tested and measured. **Professional editing quality
is not established**: no independent human review, no real creator footage (informative reel, talking head,
product demo, podcast or sports) has been evaluated end to end, and the user's reel could not be reached from
this session.

| Gate | Result |
|---|---|
| Unit + E2E tests | 283 + 90 pass (see VALIDATION in the PR) |
| Six CI jobs | see PR #37 checks (adds a fresh-runner readiness plan and a Windows whisper.cpp install) |
| Fresh installation | **verified on Linux**: empty FRAME home → `tmep setup` → venv + pinned Parakeet download (482 MB, every file's checksum matched) → auto-detected transcription → full production, no environment variables besides `FRAME_HOME`. Windows: whisper.cpp install, run and discovery in CI. macOS: plan only (in CI) |
| Critical security defects | none open; staged, verified extraction added; ggml models flagged as unpinned |
| Real production results | Phase 6–9 *Tears of Steel* results only; the user's reel was **blocked** (Remote Control folders not served to cloud sessions) |
| Backward compatibility | TMEP protocol, `.tmep/`, `tmep` commands and `TMEP_*` variables unchanged; legacy speech model folder still searched |
| Resources | measured (Phase 9: peak 1.56 → 0.89 GB; warm production 10 s / 269 MB) |

## 10.0 closure
- Phases 0–9 are stacked linearly on `main`: #29 (contains #28) ← #30 ← #31 ← #32 ← #33 ← #34 ← #35 ← #36 ← #37.
  #27 (VAD token budgets, one commit) is **not** in the chain.
- Misleading claims fixed: the README now states beta status; FRAME does not bundle a speech engine (now stated,
  and provisioned by `tmep setup`); hardware encoders are reported as "compiled in, GPU not verified"; the
  version is read from `package.json` instead of a hard-coded "0.1.0".

## 10.1 provisioning (`tmep setup`, `video_doctor {setup:true}`)
- Detects first, with no network: Node, FFmpeg (filters, libx264), whisper.cpp, ggml model, sherpa-onnx
  (+ numpy), Parakeet, Whisper turbo, MediaPipe runtime and models, Tesseract, hardware encoders, fonts.
- The plan shows sizes, disk needs, licences, the capability each missing piece disables, and the next command.
  Nothing downloads without confirmation. Installs go to FRAME home, with no PATH or system-Python changes.
  Downloads are resumable and checksum-verified, extraction is staged, and an unverified file is never installed.
- **Defects found by the real fresh install** (hidden by the pre-provisioned test machine):
  - both Python workers imported the Unix-only `resource` module, so **speech and vision would crash on Windows**;
  - the sherpa worker needs numpy, which the engine check didn't verify.
  - A guard test now prevents Unix-only imports in the workers.
- The packaged release candidate (`npm pack`) initially **couldn't start** (the `files` globs missed the sources);
  fixed and verified from the extracted tarball (113 files, 1.3 MB).

## 10.2 professional evaluation — **blocked**
The reel folder on Vrushti-HP is listed but not served to cloud sessions (likely the Windows Claude app version).
No other licensed real creator footage was available. The local procedure is
`docs/phase-8/USER_REEL_TEST.md` (`bench/phase8/compare-reel.ts`: full renders, blind side-by-side, reviewer form).
No scores are reported.

## 10.3 intelligence weaknesses — not pursued
There was no fresh labelled data for Hindi/Hinglish, group shots, close-ups or small faces in this session, and
the rules exclude large downloads without justification. Existing abstention and review gates are kept and tested.

## 10.4 reliability
| Case | Coverage |
|---|---|
| Corrupted production state | recovers from the last good `.bak`, else `E_CORRUPT` with a remedy (new e2e) |
| Insufficient storage | renders refuse early with `E_NO_SPACE` (new test) |
| Missing models or engines | only the related capability degrades; `tmep setup` remedy (new tests) |
| Interrupted, corrupted or tampered downloads | resume, discard, staged extraction (new tests) |
| Cache corruption, interrupted renders, cancellation, recovery, concurrent renders, project locks | existing suites (cache-integrity, job-persistence, phase6-produce, concurrent render) |
| Malformed input | MCP schema and protocol tests |
| Long videos | bounded by design (analysis ≤ 1 800 s, mouth pass ≤ 15 min, memory-budgeted units); no long-video run in this phase |

## 10.6 workload benchmark — provider-reported tokens, same agent and model
Usage counters come from this session's own transcript (`bench/phase9/session-usage.ts`). Task tokens = new input
(uncached + cache writes, attributed to the workflow whose tool result they carry) + output. Cache reads are
dominated by the long session context (≈ 0.6–0.7 M per call) and are listed separately in the evidence JSON.

| Task | Conventional (shell, Python, FFmpeg) | Original TMEP-style interface (brief → plan → compile → format → render) | FRAME (one production call) |
|---|---|---|---|
| T1 · 15–75 s → 30–40 s 9:16 reel | 6 838 tok · 4 calls | — | **1 045** · 1 call (−85 %) |
| T2 · 185–250 s → 30–40 s 9:16 reel | 4 753 · 4 calls (one revision: first cut 42 s) | 5 399 · 3 calls | **1 247** · 1 call (−74 % / −77 %) |
| T3 · 15–75 s → ≤ 20 s 1:1 | 2 682 · 1 call (reused T1's script) | — | 2 471 · 2 calls (−8 %) |

Quality on the same tasks:
- **T1:** labelled speaker in crop: conventional 0.31, FRAME 0.78.
- **T2:** conventional and TMEP-style crops are static; FRAME frames the speaker.
- **T3:** the conventional captions landed mid-frame over the subjects. FRAME fixed three clipped words itself, but
  left one objective defect (the speaker is outside the 1:1 crop for 3.75 s; its fix was rejected).

Conclusion: a large reduction on two of three tasks; **the 80–95 % target is not reproduced in general.**
Conventional cost falls sharply once an agent can reuse its own script. Only one agent ran this; there is no fresh
context per workflow and no reasoning-token breakdown.

## Remaining release blockers
1. No independent human evaluation of complete rendered videos on real creator footage (informative, talking head,
   product, podcast, sports).
2. User reel test blocked (cloud session can't reach the Windows folder).
3. ggml whisper models aren't checksum-pinned (Hugging Face unreachable from the build environment).
4. Windows speech and vision via Python not run end to end (the worker fix is guard-tested only); macOS fresh install
   not run.
5. Hindi/Hinglish captions (34.6 % WER) and group-shot recognition (0/6) remain weak.
6. The 1:1 active-speaker crop can leave the speaker outside (T3).
7. PR #27 is outside the stack and needs a decision.

## Proposed integration and merge sequence (for approval; nothing done)
1. Decide #27 separately (rebase onto the merged stack later, or close).
2. Mark #28 as superseded by #29 (contained); merge **#29 → main** after CI.
3. Then, for each of #30, #31 … #37 in order: change its base to `main`, confirm CI 6/6, merge with a merge
   commit (no squash, to keep evidence commits referenced by the docs), and keep the branches until the last merge.
4. Tag `v0.10.0-beta.1` on the final `main` commit only after approval; `npm publish` stays out of scope.
5. Rollback: every merge is a merge commit, so `git revert -m 1 <merge>` undoes one phase. Users roll back by
   checking out the previous tag. FRAME home and project data are forward-compatible (stage hashes recompute).

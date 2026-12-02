# Phase 20 — Professional Product Integration, Creative Excellence and Release Engineering

**Branch**: `feat/phase-20-product-integration` (stacked on `feat/phase-19-audiovisual-intelligence` @ `47ab9b4`, Draft PR #47)
**Date**: 2026-12-02

## 1. Phase 19 Closure & Cross-Process Render Reliability

- **PR #47 CI Verification**: Re-ran and verified GitHub Actions run [`46717845873`](https://github.com/poojakpdoshi-cmd/tmep/actions/runs/46717845873) on `feat/phase-19-audiovisual-intelligence` (`47ab9b4`): **6/6** matrix jobs completed `success`, including `macos-latest / node 24.x` (`35m42s`), `macos-latest / node 22.x` (`35m22s`), `ubuntu-latest / node 22.x` (`26m50s`), `ubuntu-latest / node 24.x` (`19m58s`), `windows-latest / node 22.x` (`33m5s`), and `windows-latest / node 24.x` (`31m55s`).
- **Cross-Process Render Admission Control**:
  - Added `packages/render/src/admission.ts` (`admitRender`, `admissionDir`, atomic `admit.lock`, PID-liveness and heartbeat lease reclamation under `os.tmpdir()/frame-render-leases`, `72%` `os.freemem()` ceiling, dynamic `par` down-scaling under host pressure, and `AbortSignal`-aware queued backpressure).
  - Updated `packages/render/src/graph.ts` (`EncParams.threads`), `packages/render/src/render.ts` (`libx264` `-threads` capped at `Math.min(6, cpus)` plus `admitRender` lease acquire/release), and `packages/engine/src/api.ts` (`doctor().memory` snapshot), covered by `packages/render/test/admission.test.ts`.
  - Diagnosed and resolved the local Windows E2E failures in `tests/work-isolation.test.ts`, `job-cancel.test.ts`, `long-timeline.test.ts`, and `phase11`–`phase15`: alongside multi-process memory overcommit addressed by `admitRender`, `%TEMP%` had accumulated `2,196` stale `frame-*`/`tmep-*` directories (~`19.4 GB`), leaving `< 30 MB` free and triggering `E_NO_SPACE`. After clearing temporary render caches (`19.43 GB` free), all `tests/work-isolation.test.ts` cases passed inside the full uncontended E2E run.

## 2. Audit Evidence Integrity & Blind Fresh Semantic Evaluation

- **Honest Evidence Labeling**:
  - Updated `eval/semantics/run-fresh.ts` to label gold-fed verification explicitly as `oracleCompilerCheck` (`evidenceTier: "oracle-meaning-to-decision-compiler-check"`) and separated independent agent scoring (`--docs`, `evidenceTier: "independent-blind-semantic-inference"`), catching schema validation failures per document in `validationErrors` without aborting scoring.
  - Updated `eval/creative/run.ts` (`evidenceTier: "deterministic-structural-harness"`), `packages/story/test/phase19-creative.test.ts`, `packages/media/test/diarize.test.ts`, `tests/phase19-gesture.test.ts`, and `docs/phase-19/PROGRESS.md` so synthetic/oracle tests never impersonate independent neural accuracy or human acceptance.
- **Independent Blind Fresh Semantic Run (`eval/semantics/runs/2026-12-02-fresh-blind-agent/`)**:
  - Exported gold-free `semanticRequest()` packets for all `10` scenarios (`16` segments) in `eval/semantics/fresh.json` and had a blind AI subagent author unaltered `frame.understanding/1` JSON files.
  - **Bug Exposed & Fixed**: `cache-pipeline-causal.json` emitted `"tone": "technical, matter-of-fact"` (25 chars), which failed `validateUnderstanding()` on an undocumented 24-char limit. Widened `meaning.tone` max from `24` to `48` chars in `packages/story/src/understanding.ts` and documented exact field character caps in `semanticRequest()`.
  - **Measured Blind Inference Results** (`node eval/semantics/run-fresh.ts --docs eval/semantics/runs/2026-12-02-fresh-blind-agent`):
    - `freshAgentInference`: `purposeAccuracy: 0.75` (`12/16`), `decisionAccuracy: 0.75` (`12/16`), `restraintRecall: 1` (`0` missed needs), `falseActions: 4` (over-illustration on `hook-and-proof-order` and `cache-pipeline-causal` s1), `dependencyViolations: 1` (`hook-and-proof-order`: `0/3`).
    - `freshHeuristicBaseline`: `purposeAccuracy: 0.5` (`8/16`), `decisionAccuracy: 0.625` (`10/16`), `restraintRecall: 0`, `missedNeeds: 3`, `falseActions: 1`, `dependencyViolations: 3`.

## 3. Unified Creative Orchestration, Preference Learning & Runtime Polish

- **Multi-Run Transparent Preference Learning (`packages/engine/src/preferences.ts`)**:
  - Implemented `9`-domain preference learning (`typography`, `identity`, `captions`, `motion`, `rhythm`, `music`, `composition`, `restraint`, `reference`), single-run `pending` staging with `MIN_CONFIRMATIONS = 2` auto-promotion, explicit rejection override (`rejectPreference`), reversible snapshot history, and `reset` (`packages/engine/test/preferences.test.ts`).
- **Coherent Production Workflow (`packages/engine/src/production.ts`, `packages/engine/src/api.ts`, `packages/mcp/src/tools.ts`, `packages/cli/src/main.ts`)**:
  - Exposed `preferences` API and `action: "preferences"` in `produce`, allowed custom `id` + `asset`/`assets` to auto-initialize `"start"`, auto-applied promoted house preferences on `start`, recorded approvals (`approve()`) and rejections (`critique` `rejectPreference`), added workflow `orchestration` hints (`nextActions`, selective `skills`) in non-minimal `view()`, exposed `section: "audio"`, and surfaced runtime `capabilityHints` (`behindMatte`, `diarization`, `gestures`, `audioIntelligence`, `originalComposition`) inside `buildVisualPlan()`.
  - Updated `video_help` (`workflow`, `direction`, `production`, `scene`) and `packages/engine/src/api.ts` documentation.
- **Skill Discovery & Windows Setup Fixes**:
  - Refined `skills/manifest.json` triggers (`38` skills preserved without inflating skill count) so retrieval surfaces `behind`/`matte`/`segmentation`, `gesture`/`apex`, `match-cut`, `diarize`/`crosstalk`, and `preferences`/`house style`.
  - Fixed `findPython()` in `packages/speech/src/engines.ts` (covered by `packages/speech/test/speech.test.ts`) to ignore Microsoft Store `WindowsApps\python.exe` stub aliases so `tmep setup` / `doctor` accurately reports missing Python on Windows.

## 4. Real Multimodal Audit, Creative Rubric & 4-Genre A/B/C Pilot

- **Runtime & Model Audit (`docs/phase-20/MODEL_VALIDATION.md`)**:
  - Verified `FFmpeg 9.0-full_build` on Windows x64 (`Node v24.19.0`); all `9/9` optional MediaPipe models (`62.3 MB`) and optional Python/`sherpa_onnx`/`pyannote` runtimes are absent locally. Deterministic DSP/CV/compositing (`matchcut`, `audio-intel`, `gridPresenter`, canvas vectors, `inspector`) execute on decoded signals, while missing-model neural subsystems abstain with explicit diagnostics (`MODEL_VALIDATION.md`).
- **Frozen Pre-Pilot Rubric & 4-Scenario A/B/C Pilot (`docs/phase-20/CREATIVE_RUBRIC.md`, `eval/pilot/run.ts`, `eval/pilot/results.json`)**:
  - Measured Arm A (minimal template), Arm B (auto `produce`), and Arm C (AI-directed `frame.understanding/1` + skill-informed `frame.direction/2` + `review` + `critique` -> `final`) using `FRAME_USAGE_LOG` real MCP tool telemetry (`provider: "unavailable"`):
    - **`product` (`9:16`)**: A (`9.5s`, `8` calls, `0` defects, `0` weighted critique) | B (`15.1s`, `8` calls, `0` defects, `6` critique) | C (`60.2s`, `16` calls, `5,007` req chars, `48,965` res chars, `0` defects, `14.3` critique, `3/3` direction beats `ok`).
    - **`cinematic` (`16:9`)**: A (`8.0s`, `8` calls, `0` defects, `2.5` critique) | B (`10.6s`, `8` calls, `0` defects, `2.4` critique) | C (`37.4s`, `16` calls, `35,930` res chars, `0` defects, `8.4` critique, `3/3` beats `ok`).
    - **`podcast` (`16:9` 2-cam + hum)**: A (`4.1s`, `8` calls, `0` defects, `0` critique) | B (`21.7s`, `8` calls, `0` defects, `4.8` critique) | C (`75.4s`, `16` calls, `42,086` res chars, `0` defects, `15` critique, `3/3` beats `ok`).
    - **`sports` (`9:16` + beat music)**: A (`8.1s`, `7` calls, `0` defects, `2` critique) | B (`11.9s`, `7` calls, `0` defects, `3.8` critique) | C (`36.7s`, `15` calls, `40,301` res chars, `0` defects, `11.7` critique, `3/3` beats `ok`).
  - **Four Real Visual/DSP Bugs Diagnosed & Fixed from Pilot Inspection**:
    1. `packages/media/src/audio-intel.ts`: `-ac 1` mono sum inflated dual-mono stereo (`L == R`) levels by `+3.01 dB`, falsely reporting `audio-clipping` on clean `-2.2..-3.0 dBFS` masters; replaced with `-ac 2` mid average `0.5*(L+R)` and per-channel clipping detection.
    2. `packages/story/src/presets.ts`: `compose` portrait `stack` sizing ignored `avoid.subjectTop` (caught on `product-C-sheet.jpg`); added `clearAbove` headroom cap (`>= 0.18`).
    3. `packages/story/src/presets.ts`: `kinetic_title` checked contrast only on `pal.text`, leaving `pal.muted` subtitles (`2.88:1`) bare over dark footage; fixed to inspect `min(textCr, subCr) < 4.5` before applying contrast plate/fallback.
    4. `packages/engine/src/api.ts`: Fixed `choreography[].overshoot` help range (`0..0.3`).
  - **Remaining Observed Pilot Note**: Visual inspection of `sports-C-sheet.jpg` shows brief overlap near start when adjacent `@Three` and `@Zero` anchors place freeze title `fr1` and choreographed `sc1` inside the short `11.7s` timeline.

## 5. Final Runtime Activation, Real-Footage Acceptance & Reusable Improvements

- **Local Intelligence Runtime Activation (`docs/phase-20/MODEL_VALIDATION.md`)**:
  - Installed and verified live neural inference exclusively on `C:` (zero `D:` access): isolated Python `3.12.14` venv (`C:\Users\Poojak Doshi\.cache\frame\py`), `whisper.cpp v1.7.6` + `ggml-small.bin`, all `9/9` Apache-2.0 MediaPipe weights (`62.3 MB` SHA-256 verified), `mediapipe 1.2.3` (`SelfieSegmenter`, `FaceLandmarker`, `GestureRecognizer`), and `sherpa_onnx 2.0.3` + `diarize-seg` (`pyannote-segmentation-3.0`) + `diarize-embed` (`3dspeaker CAM++`).
  - **Runtime & Detection Fixes**: Fixed `semanticRuntime()` (`packages/media/src/models.ts`) to resolve `~/.cache/frame/py/Scripts/python.exe` cleanly before `WindowsApps`, fixed `DIARIZE_MODELS.seg.dir` (`packages/media/src/diarize.ts`) to `sherpa-onnx-pyannote-segmentation-3-0`, and isolated `FRAME_HOME` in `tests/phase19-diarize.test.ts` so the absent-models branch stays deterministic even when local ONNX diarization weights are active.
  - **Verified Live Neural Inference**: `whisper.cpp` on 10 English creator clips + Gujarati clip; MediaPipe `presenter`/`headBox`/`sceneTypes` on all 10 clips; `SelfieSegmenter` matte generation (`64,760` bytes, used by `behind: true` title compositing); `FaceLandmarker` lip/jaw openings across `20/20` frames; `GestureRecognizer` (`Thumb_Up`); and `sherpa-onnx-pyannote` diarization on single-speaker (`SPEAKER_00`, confidence `0.88`) and two-speaker concatenated real creator audio (`SPEAKER_00` + `SPEAKER_01`, turn at `7.658s`).
  - **Honest Remaining Runtime Gaps**: `tesseract` OCR CLI has no user-scope winget package on this machine; `speech-parakeet` / `speech-whisper-turbo` optional ASR downloads (`1,046 MB`) were skipped to conserve `C:` space; unsigned `Scripts/pip.exe` is blocked by Windows Application Control (packages install via `python.exe -m pip`).
- **Pilot Critique Root-Cause Fixes & Re-Run (`eval/pilot/results.json`)**:
  - *Classification kept strict*: `eval/pilot/run.ts` remains a synthetic regression benchmark (scripted footage/directions), distinct from real-footage agent production and human creative sign-off.
  - **Reusable Fixes Shipped**:
    1. `packages/engine/src/direction.ts`: Explicit scene beat `at`/`d` now takes precedence over placeholder `spec.at`/`duration`; titled `freeze` beats participate in `beat-overlap`; unspecified default beat durations (`b.d === undefined`) clamp cleanly before subsequent visual beat anchors (`graphicStarts`) so auto-generated directions never spill across trimmed silences; `isGraphicKind` deduplicated; `Direction['captions']` extended with `font`, `accent`, `color`, `size`, `upper`.
    2. `packages/motion/src/scene.ts`: Added cross-scene bounding-box collision checks (`>= 15%` min-area overlap outside `>= 85%` full-frame backdrops) to `diagnoseScenes()`.
    3. `packages/story/src/plan.ts` & `packages/story/src/treatments.ts`: Aligned `buildPlan()` and `chooseTreatments()` to prevent cross-scene collisions on silence-trimmed timelines via `tlUsed` physical overlap checks while keeping `srcUsed` pacing budgets intact so clean non-overlapping treatments are retained.
    4. `packages/story/src/presets.ts`: Enforced `>= 26 px` portrait text floors and larger wide-media slots in `compose`, replaced hardcoded `'display'` font in `compose` `stat` with `P.head`, and marked full-screen `bg` backdrops `overlap: true` in `media_split` and `media_pip` so active spoken captions stay legal.
    5. `packages/engine/src/production.ts`: Forwarded `dirCap.font`, `accent`, `color`, `size`, and `upper` in `buildCaptionOp()`, and updated `conflicts(ops, c, dir)` so auto-corrections cannot move explicitly `lower`-pinned captions to `upper` over top graphic cards.
    6. `packages/render/src/footage-qa.ts`: Deduplicated repeated `presenter-check-skipped` advisories per unique unmeasured source asset.
  - **Updated Pilot Regression Scores (`0` defects across all `12` renders)**:
    - `product`: A (`12.8s`, `0` critique) | B (`13.8s`, `2` critique; down from `6`) | C (`14.3s`, `6` adv, `13` critique; down from `14.3`, `5,007` req / `47,679` res chars).
    - `cinematic`: A (`12.8s`, `2.5` critique) | B (`14.3s`, `2.4` critique) | C (`14.3s`, `4` adv, `7.9` critique; down from `8.4`, `@craft -> @studio` aligned B-roll, `4,542` req / `34,873` res chars).
    - `podcast`: A (`15.9s`, `0` critique) | B (`17.0s`, `4.8` critique) | C (`17.0s`, `7` adv, `15` critique, `4,493` req / `41,996` res chars).
    - `sports`: A (`9.4s`, `2` critique) | B (`10.1s`, `3.8` critique) | C (`11.7s`, `5` adv, `6.3` critique; down from `11.7` after eliminating `fr1`/`sc1` overlap, `5,294` req / `37,936` res chars).
- **Genuine Unseen Real-Footage AI Production (`C:\Users\Poojak Doshi\.gemini\antigravity\scratch\agentproof-production\`)**:
  - Independently imported `10` unseen raw vertical clips (`WhatsApp Video 2026-11-30 at 02.09.38..02.10.17.mp4`, `76.1s` total), transcribed locally with `whisper.cpp ggml-small.bin` + manual transcript audit/fixes, inspected audio/visual signal telemetry (`v4` `-27.67 dBFS` vs `v1` `-14.62 dBFS`, `v5` room tone, bright wall `luma 173–179`), consulted FRAME skill resources via `video_help`, captured live `AgentProof 2.0` Security Control Plane screenshots (`L1`–`L4`) from local HTTP server (`127.0.0.1:8787`), authored original `frame.understanding/1` + `frame.direction/2`, and executed `4` visual/audio revisions through `critique` -> `revise` -> `correct()` -> `final` -> `approve`.
  - **Final Master & Telemetry**: Exported `renders/agentproof-reel.mp4` (`44,662,938` bytes, `1080×1920 @ 30fps`, `66.5s`, H.264/AAC), `renders/agentproof-reel-thumb.png` (`856,821` bytes, `thumbnailQa.ok: 1`), `renders/agentproof-reel.provenance.json`, and approved house profile `agentproof-editorial` (`16` promoted preferences). Visually verified all `8` key final frames (`final-inspect2/f-013..630.png` + thumb): lower captions stay clear of top plates (`conflicts()` refused all `10` `upper` caption moves), per-clip rendered loudness sits within `-16.6` to `-18.1 dB` (`c59: 1.15`, `c60: 1.32`), zero truncation or overlap.
  - **Honest Remaining Findings**: `provenance.verification.objectiveRemaining: 1` (`unverified-captions [objective]` because `constraints.captions` was passed as an object with `whisper.cpp ggml-small.bin` rather than Parakeet-TDT, despite manual transcript review), alongside `advisory` items (`no-music-bed` intentional, cut-boundary `noise-floor-discontinuity`, `competing-text`, `graphics-over-presenter` margin advisories). Measured MCP session log (`usage.jsonl`): `65` calls (`video_import: 1`, `video_transcribe: 1`, `video_help: 4`, `video_plan: 32`, `video_inspect: 27`), `7` errors (earlier parameter/session lookups corrected in workflow), `38,235` req chars, `266,775` res chars, `2,056,923 ms` cumulative tool time, `provider: "unavailable"`.

## 6. Audit Register Status (`docs/phase-16/AUDIT_REGISTER.md`)

All 176 classified audit findings remain preserved at (not production-ready; Draft PR #48 remains open for review):
- **150** Technically verified
- **16** Existing capability corrected
- **0** Partially implemented
- **0** Not started
- **9** Creatively unverified (`#11`, `#51`, `#53`, `#69`, `#80`, `#119`, `#121`, `#122`, `#124`)
- **1** Blocked (`#34` external stock provider credentials)

## 7. Verification & Benchmark Results (Final Post-Edit Uncontended Runs)

- **`npm run typecheck`**: exited `0`.
- **`npm test`**: `461` tests, `461` pass, `0` fail, `0` skipped (`246.9s`).
- **`npm run test:e2e`**: `127` tests, `122` pass, `0` fail, `5` skipped (`win32` 430-input single-pass limit ×2, `win32` `ulimit -n 96`, missing `FRAME_TEST_PERSON` / `FRAME_TEST_MOVING_PERSON` ×2; `1693.4s`), including `tests/phase12`–`phase20` and `tests/work-isolation.test.ts` (`6/6`).
- **`node eval/pilot/run.ts`**: `4/4` scenarios × `3` arms (`12` renders, `0` defects across all outputs; `eval/pilot/results.json`).
- **`node bench/token-bench.ts`** (`bench/results/latest.json`; prior Phase 20 benchmark run):
  - `TMEP (MCP, detail=standard)`: `7` calls, `254` output tokens, `522` tool-result tokens, `4,782` static/turn, `41,536` cumulative input, `66.6s`, `rendered + ffprobe-verified (1080x1920, 19.767s)`.
  - `TMEP (MCP, detail=minimal)`: `7` calls, `255` output tokens, `212` tool-result tokens, `4,782` static/turn, `40,103` cumulative input, `128.4s`, `rendered + ffprobe-verified (1080x1920, s)`.
  - `Conventional agent (shell + write_file), scripted lower bound`: `7` calls, `12,539` output tokens, `5,125` tool-result tokens, `330` static/turn, `72,761` cumulative input.
- **`node eval/semantics/run.ts`**: `semanticsToDecisions` `34/34` (`1.00`), `heuristic` `0.353` purpose / `0.50` decision.
- **`node eval/semantics/run-fresh.ts`**: `oracleCompilerCheck` `34/34` heldout, `16/16` fresh (`1.00`); blind subagent run `0.75` purpose / `0.75` decision (`1.00` restraint recall).
- **`node eval/creative/run.ts`**: `10/10` scenarios (`restraintPassCount: 10`, `zeroDefectCount: 10`; `evidenceTier: "deterministic-structural-harness"`).

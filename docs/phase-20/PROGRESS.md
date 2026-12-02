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

## 5. Audit Register Status (`docs/phase-16/AUDIT_REGISTER.md`)

All 176 classified audit findings remain preserved at:
- **150** Technically verified
- **16** Existing capability corrected
- **0** Partially implemented
- **0** Not started
- **9** Creatively unverified (`#11`, `#51`, `#53`, `#69`, `#80`, `#119`, `#121`, `#122`, `#124`)
- **1** Blocked (`#34` external stock provider credentials)

## 6. Verification & Benchmark Results (Final Post-Edit Uncontended Runs)

- **`npm run typecheck`**: exited `0`.
- **`npm test`**: `461` tests, `461` pass, `0` fail, `0` skipped (`188.9s`).
- **`npm run test:e2e`**: `126` tests, `121` pass, `0` fail, `5` skipped (`win32` 430-input single-pass limit ×2, `win32` `ulimit -n 96`, missing `FRAME_TEST_PERSON` / `FRAME_TEST_MOVING_PERSON` ×2; `1945.9s`), including `tests/work-isolation.test.ts` and `tests/phase20-orchestration.test.ts`.
- **`node bench/token-bench.ts`** (`bench/results/latest.json`; updated to poll `video_status` when renders exceed the 50s `video_render` default wait timeout and clean temp directories):
  - `TMEP (MCP, detail=standard)`: `7` calls, `254` output tokens, `522` tool-result tokens, `4,782` static/turn, `41,536` cumulative input, `66.6s`, `rendered + ffprobe-verified (1080x1920, 19.767s)`.
  - `TMEP (MCP, detail=minimal)`: `7` calls, `255` output tokens, `212` tool-result tokens, `4,782` static/turn, `40,103` cumulative input, `128.4s`, `rendered + ffprobe-verified (1080x1920, s)`.
  - `Conventional agent (shell + write_file), scripted lower bound`: `7` calls, `12,539` output tokens, `5,125` tool-result tokens, `330` static/turn, `72,761` cumulative input.
- **`node eval/semantics/run.ts`**: `semanticsToDecisions` `34/34` (`1.00`), `heuristic` `0.353` purpose / `0.50` decision.
- **`node eval/semantics/run-fresh.ts`**: `oracleCompilerCheck` `34/34` heldout, `16/16` fresh (`1.00`).
- **`node eval/creative/run.ts`**: `10/10` scenarios (`restraintPassCount: 10`, `zeroDefectCount: 10`; `evidenceTier: "deterministic-structural-harness"`).

# Phase 19 — Advanced Audiovisual Intelligence & Professional Production Integration

**Branch**: `feat/phase-19-audiovisual-intelligence` (stacked on `feat/phase-18-visual-intelligence` @ `c2d3594`)
**Date**: 2026-12-01

## 1. Phase 18 Closure Verification

- Verified `feat/phase-18-visual-intelligence` head `c2d3594` (parent PR #46) CI run [`46694116283`](https://github.com/poojakpdoshi-cmd/tmep/actions/runs/46694116283): all 6 matrix jobs (`windows-latest`, `macos-latest`, `ubuntu-latest` x Node `22.x`, `24.x`) completed `success`.
- Preserved frozen reference suites and untouched Phase 18 benchmarks (`tests/legacy-audio.ts`, `eval/semantics/heldout.json`, `eval/semantics/runs/2026-12-01-blind-agent`).

## 2. Engineering Requirements Closed (`#150`, `#173`, `#115`, `#174`)

### `#150` — Adaptive Spectral Denoise & Source-Derived Room Tone
- **`packages/media/src/audio-intel.ts`**: Implemented 48 kHz PCM decoding (`decodePcm48`, `writeFloatWav`), Radix-2 `fft1024`/`ifft1024`, speech/breathing/transient/noise-floor analysis (`analyzePcmEvidence`, `analyzeAudioEvidence`), cross-source ambience comparison (`compareAudioSources`), non-periodic room-tone synthesis (`buildNonPeriodicRoomTone`, `extractSourceRoomTone` with abstention on near-digital silence or unstable beds), and asymmetric attack/release Wiener STFT denoising (`denoisePcmBuffers`, `denoiseAudioFile`) protecting harmonic bins (`gamma > 3.5`), breaths, and transients (`>= 7 dB` above floor), while abstaining from automatic denoise recommendations when speech-to-noise separation is `< 2.5 dB` SNR.
- **`packages/core/src/timeline.ts` & `packages/core/src/ops.ts`**: Added `AudioClipPost` denoise evidence fields (`denoiseMode`, `noisePsd`, `speechSpans`, `breathingSpans`, `transientTimes`) and `AudioMaster` room-tone controls (`roomToneMode`, `roomToneFile`, `roomToneBedDb`).
- **`packages/render/src/audio.ts` & `packages/render/src/av-qa.ts`**: Added content-cached `prepareAdaptiveDenoiseClips`, `roomToneFile` injection in `finalMixArgs` (suppressing synthetic `anoisesrc=c=pink` when source room tone is supplied while preserving legacy `roomTone: -56` compatibility), explicit `:level=false` on `alimiter` so true-peak limiting honours the requested ceiling without auto-makeup boost, and decoded QA checks (`audio-clipping`, `noise-floor-discontinuity`, `elevated-noise-floor`).
- **`packages/engine/src/production.ts`, `packages/engine/src/api.ts`, `packages/mcp/src/tools.ts`**: Wired source profiling, multi-source continuity matching, default `limiter: -1` during mastered dialogue compression, `roomToneFile` path validation in `edit()`, and `inspect({ what: 'audio' })`.
- **Verification**: `tests/phase19-audio.test.ts` plus existing `audio.test.ts`, `phase17-slice3.test.ts`, `phase5-gain.test.ts`, and `audio-parity.test.ts`.

### `#173` — Local Speaker Diarization Intelligence
- **`packages/media/py/diarize.py` & `packages/media/src/diarize.ts`**: Added optional local diarization using pinned MIT `sherpa-onnx-pyannote-segmentation-3-0` + Apache-2.0 `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx` via `sherpa_onnx.OfflineSpeakerDiarization`, alongside `diarizeAvailability`, `clusterSpeakerEmbeddings`, `finalizeDiarization`, `diarizeAudio`, `assignSpeakersToWords`, `reconcileAudioVisualSpeakers` (surfacing audio-visual speaker conflicts explicitly), and `computeDiarizationErrorRate`. Fails honestly when optional Python models/runtime are absent rather than fabricating diarization from pauses.
- **`packages/core/src/timeline.ts`, `packages/core/src/ops.ts`, `packages/motion/src/captions.ts`**: Added `Word.speaker`, `Captions.speakerColors`, `Captions.speakerLabels`, speaker-turn pagination splitting, and `[S1]`/`[S2]` speaker tags across ASS and Canvas caption renderers.
- **`packages/story/src/longform.ts`, `packages/engine/src/longform.ts`, `packages/story/src/understanding.ts`**: Integrated multi-cam speaker-turn cutaways and `Segment.speaker`.
- **`packages/engine/src/setup.ts`, `docs/LICENSES.md`, `packages/engine/src/api.ts`, `packages/mcp/src/tools.ts`**: Registered `diarize-seg` and `diarize-embed` setup components, updated licence disclosures, exposed `inspect({ what: 'diarization' })`, and reported diarization readiness in `models()`/`doctor()`.
- **Verification**: `packages/media/test/diarize.test.ts`, `tests/phase19-diarize.test.ts`, `packages/core/test/phase10-setup.test.ts`.

### `#115` — Feature-Aligned Match Cuts
- **`packages/media/src/matchcut.ts`**: Implemented `decodeBoundaryFrame`, `frameSampleFromRgb`, `extractBoundaryFeatures` (Harris/Shi-Tomasi keypoints, rotation-normalized 16-d gradient descriptors, Sobel contours, subject centroid, colour histograms), `analyzeBoundaryFrames`, and `analyzeMatchCut` (2-point 4-DOF RANSAC similarity `(s, r, dx, dy)`, warped Sobel contour IoU, motion/colour harmony, upscale capping, and strict abstention rejecting unsuitable pairs).
- **`packages/core/src/ops.ts`, `packages/story/src/temporal.ts`, `packages/engine/src/direction.ts`, `packages/engine/src/production.ts`, `packages/engine/src/api.ts`, `packages/mcp/src/tools.ts`**: Wired async `matchcut` beat compilation, abstention warnings, `'matchcut'` in `BEAT_KINDS` & `TreatmentKind`, and `inspect({ what: 'matchcut' })`.
- **Verification**: `tests/phase19-matchcut.test.ts`, `packages/core/test/phase3-ops.test.ts`.

### `#174` — Gesture-Driven Creative Choreography
- **`packages/media/src/gesture.ts`, `packages/media/py/semantic.py`, `packages/media/src/semantic.ts`, `packages/media/src/footage.ts`**: Extracted `handLm` and stabilized `inferred.gestureCues` (`extractGestureCues`, `evaluateGestureDetection`) with single-frame flicker filtering, face-occlusion suppression, pointing/open-palm/sweep/count classification, apex timing, and safe-zone target projection.
- **`packages/core/src/scene.ts`, `packages/motion/src/choreography.ts`, `packages/engine/src/direction.ts`, `packages/engine/src/production.ts`**: Added `choreography[].gesture`, `"gesture:..."` / `{gesture}` anchors, `place: 'gesture-target'`, and `gGesture` choreography timing wrapper.
- **Verification**: `tests/phase19-gesture.test.ts`.

## 3. Semantic Understanding, Composition Synthesis & Craft Skills

- **Semantics & Story (`packages/story/src/understanding.ts`, `packages/story/src/creative.ts`)**: Gated `identity` `lower_third` suggestions to explicit person introductions (`explicitPersonIntro`) and excluded dependent lines from being promoted ahead of prerequisites in candidate selection (`earlyCtas`, `resMarked`, `demo`, `tk`).
- **Original Procedural Compositions (`packages/story/src/visual-research.ts`)**: Replaced comparison `'…'` placeholders with extracted clauses and mapped causal, cyclic, and architectural concepts to `steps` (`layout: 'cycle'` / `'timeline'`) and `compose` layouts.
- **Craft Skills & Help Parity**: Updated `audio-post-production`, `sound-design`, `creative-transitions`, `motion-choreography`, `podcast`, and `layered-compositions` (`SKILL.md`), `skills/manifest.json`, `skills/INDEX.md`, and `packages/engine/src/api.ts` (`video_help`).
- **Evaluation Suites (Compiler & Structural Integration Checks — Corrected Evidence Labels)**:
  - `eval/semantics/fresh.json` + `eval/semantics/run-fresh.ts`: Fresh 10-example / 16-segment corpus. Its default mode (`oracleCompilerCheck`) feeds gold semantic labels to verify **meaning-to-decision compiler correctness** (`100%` oracle compilation accuracy, `0` false actions, `0` dependency violations, `1.0` restraint recall) — NOT independent AI understanding accuracy; blind inference uses `--packets` / `--docs`.
  - `eval/creative/run.ts`: 10-scenario multi-genre/profile deterministic structural harness (`10/10` restraint compliance, `0` inspector defects; no independent model inference or fabricated human perceptual ratings).
  - Note: Synthetic unit/contract checks in `packages/media/test/diarize.test.ts` (injected embeddings) and `tests/phase19-gesture.test.ts` (synthetic landmark sequences) validate downstream clustering, temporal stabilization, and choreography wiring rather than real-world neural perception accuracy.

## 4. Audit Register Status (`docs/phase-16/AUDIT_REGISTER.md`)

All 176 classified findings stand at:
- **150** Technically verified (`+4`: `#115`, `#150`, `#173`, `#174`)
- **16** Existing capability corrected
- **0** Partially implemented
- **0** Not started
- **9** Creatively unverified (preserved open pending human/multimodal creator review: `#11`, `#51`, `#53`, `#69`, `#80`, `#119`, `#121`, `#122`, `#124`)
- **1** Blocked (`#34` external stock provider credentials preserved open)

## 5. Verification Results (Latest Post-Edit Run)

- `npm run typecheck`: exit `0`.
- `npm test`: `458` tests, `458` pass, `0` fail, `0` skipped (includes `packages/story/test/phase19-creative.test.ts`, `packages/media/test/diarize.test.ts`, and `packages/mcp/test/skills-parity.test.ts`).
- `npm run test:e2e`: `124` tests, `118` pass, `5` skipped (`win32` `ulimit`, `win32` 430-input single-pass limit, and optional `FRAME_TEST_PERSON` / `FRAME_TEST_MOVING_PERSON` fixtures), `1` fail locally (`tests/work-isolation.test.ts` exited `E_FFMPEG_FAILED` with FFmpeg `-12 Cannot allocate memory` on this Windows host at `~4.8 GB` free virtual commit; Phase 19 E2E suites `phase19-audio.test.ts`, `phase19-diarize.test.ts`, `phase19-matchcut.test.ts`, `phase19-gesture.test.ts`, plus `phase8-direction.test.ts`, `phase18-visual-research.test.ts`, and `audio-parity.test.ts` passed).
- `node eval/semantics/run.ts`: `heldout` `34/34` `semanticsToDecisions` (`purposeAccuracy: 1`, `decisionAccuracy: 1`, `falseActions: 0`, `missedNeeds: 0`, `restraintRecall: 1`, `dependencyViolations: 0`).
- `node eval/semantics/run-fresh.ts`: `oracleCompilerCheck` (gold-fed compiler verification, not independent inference) `heldout` `34/34` and `fresh` `16/16` (`purposeAccuracy: 1`, `decisionAccuracy: 1`, `falseActions: 0`, `missedNeeds: 0`, `restraintRecall: 1`, `dependencyViolations: 0`).
- `node eval/creative/run.ts`: `10/10` scenarios (`restraintPassCount: 10`, `zeroDefectCount: 10`, `beatKinds: ["steps", "compose", "compare"]`; deterministic structural metrics only, no fabricated human perceptual ratings).

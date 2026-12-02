# FRAME Phase 20 — Real Multimodal Model & Runtime Validation Audit

> Strictly reports **observed runtime availability**, **existing verified benchmarks**, and **missing-model fallback/abstention behaviour** on the local Windows x64 environment (`Node v24.19.0`, `FFmpeg 9.0-full_build-www.gyan.dev`). Zero unrun inference metrics or synthetic test accuracy figures are claimed as real-world neural performance.

## 1. Local Environment Audit (`tmep doctor --models` & `tmep setup`)

| Component / Modality | Runtime & Weight Status | Verified Behaviour on This Host |
| --- | --- | --- |
| **Core Render & DSP** (`FFmpeg 9.0-full_build`) | Installed & verified (`libx264`, `prores`, `nvenc`, `subtitles`, `xfade`, `loudnorm`, `amix`, `silencedetect`) | Executed end-to-end across audio post (`audio-intel`), render unit caching, cross-process admission control, and pilot MP4 encodes. |
| **Speech Recognition** (`whisper.cpp`, `faster-whisper`, `sherpa-onnx`) | **Not installed** in `~/.cache/frame` or PATH (`import` engine ready) | `whisper-cli.exe` binary exists in `C:\Users\Poojak Doshi\frame-tools\whisper-cpp\Release`, with no GGML model configured; previously reported Whisper WER figures remain Phase 7 Linux benchmarks (`Parakeet` `9.6%` FLEURS-en / `33%` noisy film; `Whisper turbo` `34.6%` FLEURS-hi). **Bug fixed**: `findPython()` no longer treats Microsoft Store `WindowsApps\python.exe` aliases as usable Python runtimes during `tmep setup`. |
| **Vision Perception** (`9` MediaPipe `.tflite`/`.task` models + `mediapipe` Python) | **Not installed** (`9/9 missing` in `~/.cache/frame/models`; no Python `mediapipe` runtime; total un-downloaded `62.3 MB`) | Falls back transparently to deterministic pixel/grid motion (`gridPresenter`) and surfaces explicit `"presenter-check-skipped"` / `"mediapipe for Python not found"` diagnostics without fabricating semantic detections. Scene classifier & active-speaker accuracy remain historical Phase 5/7 measurements (`69.6%` unseen scene types, `0/6` group shots; `0.44 -> 0.96` labelled active-speaker crop). |
| **Neural Subject Matte** (`selfie_segmenter.tflite`, `behind:true`) | **Not installed** (`missing` in `~/.cache/frame/models`, no Python runtime) | Strictly refuses rectangular stand-ins; draws `behind:true` layers in front and emits explicit warning notes (`behind-subject layers drawn in front` / `buildVisualPlan` `capabilityHints.behindMatte.available: false`). |
| **Speaker Diarization** (`pyannote-segmentation-3-0` + `3dspeaker CAM++`) | **Not available** (`missing pinned pyannote-segmentation-3-0 model`) | `diarizeAvailability()` returns `{ ok: false }` cleanly; `inspect(what:"diarization")` refuses to fabricate diarization turns from silence. Unit/E2E diarization tests verify clustering/turn reconciliation/caption formatting on injected speaker embeddings only. |
| **Hand Gesture Choreography** (`gesture_recognizer.task`) | **Not installed** (`missing`) | `gesture.ts` and `phase19-gesture.test.ts` validate temporal stability and direction anchoring on constructed landmark sequences; missing-model runs abstain safely without false gesture hits. |
| **Feature-Aligned Match Cuts** (`packages/media/src/matchcut.ts`) | **Pure Node / FFmpeg** (no Python or external weights required) | Executes real boundary RGB decoding, Harris/Shi-Tomasi corners, 16-d gradient descriptors, 4-DOF RANSAC similarity, Sobel contour IoU, and strict abstention on local video frames. |
| **Adaptive Denoise & Room Tone** (`packages/media/src/audio-intel.ts`) | **Pure Node / FFmpeg PCM DSP** (no external weights required) | Executes real 48 kHz Radix-2 FFT spectral profiling, transient/breath protection, non-periodic room-tone synthesis, and source-vs-synthetic reporting on real audio tracks. |

## 2. Semantic Inference Validation Tier (`eval/semantics`)

| Benchmark Mode | Dataset | Scope Measured | Observed Score |
| --- | --- | --- | --- |
| `eval/semantics/run.ts` (`semanticsToDecisions`) | `heldout.json` (`34` segs) | Oracle gold-fed compiler & restraint verification (not independent AI perception) | `100%` (`34/34`), `0` false actions, `0` dependency violations |
| `eval/semantics/run-fresh.ts` (`oracleCompilerCheck`) | `heldout.json` + `fresh.json` (`16` segs) | Oracle gold-fed compiler verification | `100%` (`34/34` heldout, `16/16` fresh) |
| `eval/semantics/run-fresh.ts --docs` (`2026-12-02-fresh-blind-agent`) | `fresh.json` (`10` cases, `16` segs) | Independent blind AI subagent authoring `frame.understanding/1` from gold-free `semanticRequest()` packets | Purpose `0.75` (`12/16` vs `0.50` heuristic), Decision `0.75` (`12/16` vs `0.625` heuristic), Restraint recall `1.00` (`0` missed needs), `4` false actions, `1` dependency violation; `1/10` initial schema failure on undocumented `tone <= 24` cap (widened to `48` & documented in `semanticRequest()`) |

## 3. Honest Gap Statement

On this Windows host without optional Python/MediaPipe/`sherpa_onnx`/Whisper model installations, **real-world neural ASR, face-mesh active speaker tracking, pyannote diarization, selfie segmentation matte edges, and gesture recognizer accuracy cannot be measured directly here**. Where local deterministic math runs without neural weights (`FFmpeg`, `matchcut`, `audio-intel`, `gridPresenter`, canvas scene rendering, `inspector`), behaviour is exercised directly on decoded audio/video signals; where neural weights are required and absent, FRAME reports exact missing components and abstains cleanly rather than faking results.

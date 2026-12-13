# FRAME capability matrix

Status words: **verified** = tested and measured on real footage; **tested** = automated tests (synthetic media);
**heuristic** = rule-based, transparent, not semantic understanding; **experimental** = works but not evaluated
on real footage. Measurements: `docs/phase-6` … `docs/phase-10`.

| Capability | Status | Evidence / limit |
|---|---|---|
| Import, probing, content-hash ids, timeline edits, undo/redo, anchors | tested | unit + e2e suites |
| Rendering (segments, cache, previews, verification, memory-budgeted units) | verified | output frames identical after the Phase 9 scheduler; peak 1.56 → 0.89 GB |
| Captions from imported subtitles | verified | *Tears of Steel* productions |
| Speech recognition, English (Parakeet via sherpa-onnx) | verified | WER 9.6 % clean read speech; 33 % noisy film dialogue; conversational not measured |
| Speech recognition, Hindi / Hinglish | experimental | Hindi WER 34.6 % (Whisper turbo); Hinglish not measured; captions gated for review |
| whisper.cpp engine | tested | parsers tested; Windows binary installed and run in CI; model accuracy not measured by FRAME |
| Pause / filler / retake / stutter removal | heuristic, tested | scripted transcripts; real retakes not evaluated |
| Story structure, hook selection (≤ 3 candidates) | heuristic | close calls returned as questions; no human evaluation |
| Scene types | verified (with abstention) | 69.6 % on unseen frames; 81.4 % on the 76 % where confident; group shots 0/6 |
| Active-speaker framing | verified (small set) | speaking face in crop 0.44 → 0.96 (labelled dialogue, agent labels); production 0.33 → 0.78; small/profile faces missed |
| Motion graphics (stats, lists, titles), SFX on graphic entrances | tested | relevance checked only against spoken words |
| Supporting visuals (library b-roll) | heuristic | tag/term matching; no visual relevance model |
| Inspector: objective / advisory / preference findings | tested | does not judge creative quality |
| Self-check verdict (`check`) | tested | 5/5 shipped faults caught, 0/6 false alarms ([eval](BENCHMARKS.md#5-self-check-evaluation)); corpus written by FRAME's authors, timeline level |
| Spread (interpolated) word timing detection | verified (small set) | 0/114 measured whisper.cpp words flagged, 114/114 spread words caught (6 real takes) |
| Verified corrections and creative revisions | tested | bounded; previews; best revision kept |
| Colour looks, background changes | off unless authorized | enforced by the correction engine |
| Hardware encoders | experimental | opt-in; not tested on GPUs |
| MCP server (10 tools) | tested | protocol-tested over stdio; not tested inside every client |
| Setup / provisioning | tested | fresh install verified on Linux (sherpa + Parakeet) and in CI (Windows whisper.cpp) |
| Professional editing quality | **not established** | no independent human review; no real informative, product, podcast or sports footage evaluated |

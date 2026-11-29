# Research and quality audit

## Local semantics

Frozen evaluation: `bench/phase16/heldout.json`, SHA-256 `677bf93ba021b05add47c2beef0ecf49566720ee211f065c02cba2d41c32ed8c`. It contains 102 newly authored English examples: 30 genuine interface requirements, 30 meaningful numerical comparisons, 30 irrelevant visual opportunities and 12 ambiguous cases. Labels and independent class-description prototypes were written before candidate evaluation. No held-out tuning was performed. These are author labels, not independent reviewer labels or creator-outcome measurements.

The unchanged Phase 14 heuristic reproduces 25/30 (83.33%) on the original set. On the new set it scores 61/102 (59.80%, counting ambiguous cases as requiring abstention). Full confusion matrices, class precision/recall and per-example predictions are in `semantic-results.json`.

Candidate: Apache-2.0 `Xenova/all-MiniLM-L6-v2`, int8 ONNX, revision `751bff37182d3f1213fa05d7196b954e230abad9`, 23,684,031 bytes including tokenizer. Inference uses normalized mean pooling, cosine similarity to fixed semantic class descriptions, score threshold 0.30 and margin 0.05. This is model embeddings plus a prototype classifier, not a trained editing model.

On the 90 unambiguous held-out examples, only 17 were decided, 16 correctly: 18.89% coverage, 94.12% accuracy among decisions, 17.78% overall accuracy on those examples. Across all 102, accuracy is 22.55%, abstention 78.43%. Python worker peak RSS was about 109 MB and worker runtime 816 ms for the 102 examples plus prototypes, including model load; host subprocess overhead is additional. It is **not promoted** to production. High precision on very low coverage is not a semantic-understanding improvement. No real creative-usefulness improvement was measured.

Reproduction (optional dependencies installed separately, outside the product): Python `onnxruntime==1.23.2`, `tokenizers==0.22.1`, `numpy==2.3.5`; download `onnx/model_quantized.onnx` as `model.onnx` and `tokenizer.json` from that exact model revision into a local folder. Expected SHA-256s are pinned in `packages/media/py/text_semantic.py`. Set `FRAME_TEXT_MODEL`, and optionally `FRAME_TEXT_PYTHON` / `FRAME_TEXT_PYTHONPATH`, then run `node bench/phase16/semantic-eval.ts`. No network call occurs during evaluation. No model/runtime dependency is added to npm or ordinary CI.

## Audiovisual capability audit

Existing capabilities were inspected before considering new dependencies: FFmpeg colour conversion and conservative exposure/highlight adjustments, per-clip grade/LUT support, dialogue EQ/denoise/compression, two-pass loudness, audio-based sync, source/caption time maps, speed ramps, match-cut ops, boundary motion/luma reasoning, local MediaPipe tracking and speaker detection, library/acquisition provenance and procedural composition generation.

Phase 16 integrates source-scoped exposure/audio treatments and measures final encoded output. These are the existing conservative treatments; no new restoration or photorealistic enhancement model is claimed. Automatic shot matching needs actual comparable shots and a validated target; a global mean-luma difference cannot distinguish lighting intent from a defect. Blind matching would harm legitimate changes of scene. Aggressive exposure, facial changes, background replacement and super-resolution are not introduced.

For optional restoration, local FFmpeg unsharp/denoise is cheap but can create halos/texture loss; learned super-resolution adds model/runtime cost and can invent detail. Both remain off pending reference footage and objective/subjective comparisons. Existing beat detection and ramp/matchcut ops are not music-structure or contextual sound-event understanding. MiniLM is text-only; existing MobileNet scene classifications have poor historical accuracy and should not guide unbounded creative decisions. CLIP-like image/text retrieval alone would still not establish dialogue meaning, event timing or active-speaker identity. No extra multimodal dependency was justified by the available evidence.

# Model and dependency licence inventory

| Component | Licence | Bundled? | Source | Checksum |
|---|---|---|---|---|
| FRAME / FRAME source | see `LICENSE` | — | this repository | — |
| @napi-rs/canvas 0.1.100 | MIT | npm dependency | npm | npm lockfile |
| FFmpeg (+ libx264, libass) | GPL / LGPL (build-dependent) | no (user installs) | gyan.dev, BtbN, Homebrew, distro packages | package manager |
| whisper.cpp v1.7.6 (win-x64 binary) | MIT | no (setup downloads) | github.com/ggml-org/whisper.cpp releases | pinned SHA-256 `0d2eca29…` |
| ggml Whisper small model | MIT (OpenAI Whisper) | no | huggingface.co/ggerganov/whisper.cpp | **unpinned** (recorded on download) |
| sherpa-onnx 2.0.3 (Python) | Apache-2.0 | no (pip in FRAME venv) | PyPI | pip |
| Parakeet-TDT 0.6B v2 int8 (sherpa export) | CC-BY-4.0 (NVIDIA) | no | github.com/k2-fsa/sherpa-onnx releases | pinned per file |
| Whisper large-v3-turbo int8 (sherpa export) | MIT | no | github.com/k2-fsa/sherpa-onnx releases | pinned per file |
| pyannote speaker-segmentation-3.0 (sherpa export) | MIT (CNRS) | no | github.com/k2-fsa/sherpa-onnx releases | pinned archive & file SHA-256 |
| 3D-Speaker CAM++ speaker embeddings zh/en (sherpa export) | Apache-2.0 | no | github.com/k2-fsa/sherpa-onnx releases | pinned SHA-256 |
| MediaPipe runtime | Apache-2.0 | no (pip) | PyPI | pip |
| MediaPipe models (EfficientDet-Lite0, BlazeFace, BlazePose lite, gesture recognizer, MobileNetV3 S/L, EfficientNet-Lite2, FaceLandmarker) | Apache-2.0 | no | storage.googleapis.com/mediapipe-models | pinned SHA-256 each |
| Scene classifier weights (`packages/media/data/scene-model.json`) | same as FRAME | yes | trained by FRAME on labelled clips | in repository |
| Tesseract OCR | Apache-2.0 | no | package managers | package manager |
| Fonts | system fonts (Windows/macOS) or OFL fonts installed by the user | no | — | — |

Evaluation media (not distributed): *Tears of Steel* (Blender Foundation, CC BY 3.0); FLEURS (CC BY 4.0); YouTube UGC dataset excerpts (CC BY).

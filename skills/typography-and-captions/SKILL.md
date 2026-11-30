---
name: typography-and-captions
description: Produce accurate, readable captions with measured wrapping, emphasis styling, glossary ASR hints, and fix ops.
---

# Typography and Captions

## When & Why
Use whenever speech captions (`captions` op / `direction.captions`) or transcript-driven overlays are enabled.

## Capabilities (`captions.ts`, `fonts.ts`, `api.ts`)
- **Styles & Placement**: `kinetic`, `karaoke`, `clean`, `boxed`, `none`; `pos`: `lower | middle | upper`; `upper`, `maxWords`, `color`, `accent`, `size`, `font`, `emphasis`, `emphasisWords`, `script` (`latin | native`).
- **Measured Layout**: width-measured line wrapping (`measureTextWidth`), clause-boundary breaks, hyphenated compound preservation (`AI-generated`), non-jittering word highlights, and emphasis scaling.
- **OpenType Font Stacks (`FONT_ROLES`)**: `regular`, `bold`, `heavy`, `display`, `serif`, `mono`, `condensed`, `devanagari` — staged directly into the render's `fontsdir`.
- **Domain Accuracy (`glossary` + `fix` op)**:
  - Pass `glossary: [...]` to `video_transcribe` so Whisper receives proper nouns via `--prompt`.
  - Apply deterministic transcript corrections via `{op:"fix", find, replace}` (`constraints.fixes`) — patches caption words without modifying source audio.
  - `reviewGate()` flags small local models (`whisper.cpp` / `faster-whisper` `tiny | base | small` and `sherpa-onnx`) as `unverified-captions`; `large-v3` and `parakeet` are caption-grade when glossary checks pass.

## Craft Standards & Prohibitions
- **9:16 Safe Zones**: keep `lower` captions above the bottom 21% UI zone (`>= 380px` clearance from bottom on 1920h) and away from presenter faces (`captions-over-presenter` check).
- **2-line limit**: keep `maxWords` at `3-5` (`<= 2` lines); never burn `title` + `caption` duplicating identical wording (`caption-duplicates-title`).
- **No fabricated timings**: mark SRT/VTT without word timestamps `approx: true`.

## Required Validation
Inspect `video_inspect {what:"review"}` PNGs for caption spelling of brand/product names (`likely-misrecognition` check), line breaks, contrast outline/plate, and presenter clearance.

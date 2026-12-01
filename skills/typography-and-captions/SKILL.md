---
name: typography-and-captions
description: Engineer readable word-timed captions with measured wrapping, emphasis highlighting, glossary Whisper biasing, fix ops, and ASR review gating.
---

# Typography and Captions

## When & Why
Apply whenever speech captions (`captions` op / `direction.captions`) are active or raw ASR transcripts include brand nouns, technical jargon, or accented terms (`Stitch Skills`, `ffmpeg`, `API`).

## Professional Craft Rules
- **Glossary first at transcription time**: Never wait until render to catch misheard proper nouns (`Stitch Skins`). Pass `glossary: [...]` to `video_transcribe` so Whisper biases decoding, and declare deterministic multi-word/hyphenated repairs (`fixes: [["stitch skins", "Stitch Skills"]]`).
- **Design captions to harmonize with the visual family**: Match `captions` font, accent colour, and clean/boxed/kinetic mode to `Design` tokens (`minimal` / `documentary` -> `clean`, `bold` -> `kinetic`, `editorial` -> `boxed` or `clean`) rather than leaving hard-coded yellow Arial Black over refined typography.
- **Enforce phone legibility & clearance**:
  - Keep `maxWords: 3–4` (<= 2 wrapped lines) using measured glyph widths (`makeWidthMeasurer`).
  - Place `pos: "lower"` cleanly above platform UI (`>= 21%` bottom reserve on `reels`/`tiktok`) and clear `presenterBox` (`reservePresenter` shifts upward automatically when faces sit low).
  - Highlight key spoken nouns via `emphasis: true` + `emphasisWords` (`design` accent color).
- **Avoid visual echoing (`caption-duplicates-title`)**: When displaying an on-screen statement word-for-word, show a concise 3-word graphic headline instead of duplicating full subtitle sentences verbatim.

## Common Failure Patterns
- Treating unreviewed `whisper.cpp` / `faster-whisper` `small`/`base`/`tiny` outputs as caption-grade without checking proper nouns.
- Broken word fixes failing on trailing punctuation or multi-word / hyphenated misrecognitions (`age-generated`).
- Yellow uppercase captions overlapping chins or large title plates.

## Executable FRAME Operations
- Domain-biased ASR: `video_transcribe { asset: "v1", glossary: ["Stitch Skills", "Antigravity"], lang: "en" }`.
- Multi-word & hyphenated repairs + cohesive styling in `frame.direction/2`:
  ```json
  {
    "fixes": [["stitch skins", "Stitch Skills"], ["age-generated", "AI-generated"]],
    "captions": { "style": "clean", "pos": "lower", "emphasisWords": ["Stitch Skills", "contrast"] }
  }
  ```
- Standalone edit op: `{ "op": "fix", "find": "stitch skins", "replace": "Stitch Skills" }`.

## Animated captions (canvas engine)
`direction.captions {engine:"canvas", motion, highlight, style}` renders captions as scene text locked to each word's spoken time. Pick by content, not habit:
- **pop + box highlight:** energetic social or creator edits where the voice drives the pace. Use it for one production voice, not for interviews.
- **rise, or reveal + color:** explainers and tutorials. The full line stays readable and the spoken word is marked, so viewers can read ahead.
- **phrase (no per-word motion):** documentary, interview and emotional moments. Word-level motion would compete with the face.
- **style none:** the picture or on-screen text already carries the message, or the piece is cinematic. Silence of text is a decision.

**Failure patterns:**
- a highlight on every word in a long caption (the eye ping-pongs) — keep pages ≤ 4–5 words with a highlight;
- pop on slow, reflective speech;
- accent colour also used by graphics in the same frame (the hierarchy collapses);
- captions over a lower third or a product UI (use avoid zones and position);
- emphasis on filler words.

**Verify on the rendered preview:** words appear only once spoken; the pill sits on the spoken word and nothing remains in pauses beyond the page hold; no clipping at two lines.

## Expected Result & Verification
Proper nouns spell accurately on screen, captions wrap smoothly on clause boundaries without overlapping faces or UI chrome, and colours belong to the production's typographic system. Verify zero `likely-misrecognition`, `caption-flash`, `captions-over-presenter`, and `caption-duplicates-title` findings via `video_inspect { what: "qa" }` + frame review.

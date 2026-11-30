---
name: sports-highlights
description: Build high-energy sports highlights from signal peaks, OCR scoreboards, speed ramps, beat-synced music, and SFX.
---

# Sports Highlights

## When & Why
Use when cutting athletic highlights, action reels, or match recaps (`genre: "sports"`).

## Supported Capabilities
- **Footage Intelligence**: `video_inspect {what:"brief", asset, task:"sports", ocr:true, semantic:true}` surfaces audio/crowd spikes, motion energy peaks, shot transitions, pose/object signals, and scoreboard OCR text with confidence & evidence.
- **Dynamic Editing**:
  - Trim cleanly around peaks, accelerate setup play or slow-mo key impacts with `speed` / `ramp` (keyframed speed ramps) and `freeze` for freeze-frame callouts.
  - Smooth handheld camera shake with `stabilize` and punch in toward the athlete with `reframe` / `focus` / `punch`.
  - Pair `sports` `STYLE_PROFILES` (`stat_counter`, `kinetic_title`, `callout`) with `music`, `beatGrid()` cut timing, `riser`/`whoosh`/`swoosh` `sfx`, and high-impact `transition` presets (`zoomin`, `wipe-diagonal`, `wipeleft`).

## Honest Boundaries & Prohibitions
- **Signal cues are not league verdicts**: crowd/motion peaks and scoreboard OCR give candidate timestamps — inspect `review` frames to verify the actual play/goal before final cut.
- **Protect peak action**: never bury the decisive frame behind long crossfades or lower-third clutter.

## Required Validation
Inspect `video_inspect {what:"review"}` frames at every cut and speed ramp peak, confirm clear scoreboard/stat contrast, and check `-14 LUFS` / `<= -1.0 dBTP` loudness.

---
name: sound-design
description: Stage dialogue chains (HPF/EQ/de-ess/denoise/two-pass mastering), dB-accurate SFX cues (-24 to -16 dB) in speech gaps, and room-tone continuity.
---

# Sound Design

## When & Why
Apply across every talking-head, product demo, commercial, documentary, or highlight piece so dialogue sits clean, tactile SFX accentuate key reveals without stepping on vowels, and final loudness hits broadcast/social targets cleanly. Skip decorative whooshes/pops in solemn documentaries or raw observational films.

## Professional Craft Rules
- **Dialogue clarity, room tone & prosody**: Stage spoken tracks cleanly (`hp: 80` rumble removal, `eq: "dialogue"`, `deess: 0.2`, gentle `comp: "medium"` or `"light"`, adaptive `denoise` protecting consonants/breaths/transients) and master two-pass loudness (`reels`/`shorts` `-14 LUFS`, `podcast`/`youtube` `-16 LUFS`, true peak `<= -1.5 dBTP`). Multi-cut edits without music prefer source-derived non-periodic room tone (`roomToneMode: "source"`) extracted from speech-free gaps (falling back to subtle pink noise only when no steady source bed exists), while acoustic word prosody stress peaks feed emphasized caption highlights.
- **SFX volumes are strictly decibels (`-24..-14 dB`), NEVER linear fractions**:
  - Under continuous fast speech: `-24 dB` (subtle texture) or skip altogether if dense (`> 2.2 words/s`).
  - At clean graphic/UI clicks or moderate pauses: `-20..-18 dB`.
  - Isolated cold open or full-screen riser/hit (`0.2 s+` speech gap): `-16..-14 dB`.
- **Every SFX earns a visual partner (`unmotivated-sfx`)**: Anchor cues within `<= 0.15 s` of a concrete visual entrance (UI click `tap`, stat slam, chapter card, visual cut) rather than firing mid-sentence.
- **Avoid cue fatigue**: Minimum `4 s` separation for recurring graphic pops (`temporal.ts` rule) so ears never numb.

## Common Failure Patterns
- Passing linear-like numbers (`0.3` -> `+0.3 dB` unity blasting!) to `sfx.vol` or `music.vol`.
- Firing loud pops directly over stressed consonant syllables (`cue-over-speech`).
- Exporting single-pass uncompressed raw mic audio alongside wide loudness jumps across clips (`loudness-inconsistent`).

## Executable FRAME Operations
- Dialogue chain + two-pass loudness mastering in `video_edit`:
  `[ { "op": "audio", "hp": 80, "eq": "dialogue", "deess": 0.2, "comp": "medium", "target": "reels", "twoPass": true, "limiter": -1 } ]`.
- Available synthesized SFX vocabulary (`pop`, `click`, `bell`, `whoosh`, `swoosh`, `riser`, `ui-click`, `impact`, `chime`, `tick`, `ambience`): check exact descriptions via `video_help { topic: "sfx" }`.
- Motivated UI/chapter cue in `frame.direction/2`:
  `{ "at": "@stat", "kind": "sfx", "type": "click", "vol": -20 }`.

## Expected Result & Verification
Dialogue sounds warm, punchy, and level across cuts, UI/title cues land tactilely under speech without masking words, and loudness meets platform spec with zero clipping. Verify `loudness-inconsistent`, `cue-over-speech`, and `music-masks-speech` plus technical LUFS/true-peak metrics via `video_inspect { what: "qa" }`.

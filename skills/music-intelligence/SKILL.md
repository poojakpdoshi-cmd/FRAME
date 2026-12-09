---
name: music-intelligence
description: Select licensed music beds by mood/BPM, normalize source loudness before ducking, snap visual cuts to beats (beatGrid), and respect silent restraint.
---

# Music Intelligence

## When & Why
Apply when underscoring product demos, vlogs, commercials, highlights, or documentary stories to drive emotional momentum and glue visual rhythm across edits. Respect `constraints.music: false` or intentional solo voice minimalism—music is a creative decision, never mandatory wallpaper over stripped-back pieces.

## Professional Craft Rules
- **Normalize before setting bed volume (`musicLufs`)**: Source music mastered at `-8 LUFS` vs quiet cues at `-24 LUFS` differ by 16 dB. Always let FRAME measure track LUFS and apply `-18..-22 dB` bed level with look-ahead word-driven ducking (`duckEnvelope`: `-12 dB` during speech, smooth recovery across gaps `>= 0.8 s`).
- **Match energy & tempo to genre (`beatGrid`)**:
  - *Product/Commercial (`95–128 BPM`)*: clean rhythmic drive, tight transient clarity without busy vocals competing against speaker.
  - *Editorial/Documentary (`65–95 BPM`)*: sparse underscore, slow phrasing, minimal percussion.
- **Lock key entrances, swells & endings to musical pulse**: Extract `beatGrid` (`bpm`, `beats`, `downbeats`) and classify audio moods on import (`classifyAudioMood`). Snap major title reveals, UI transitions, or section switches (`b:N` anchor or `snap: true`) to the nearest downbeat within `±80 ms` without breaking spoken word boundaries, lift energy cleanly across transitions with `swellAt`, and end cleanly on a bar boundary via `resolveEnd: true` (`qsin` tail fade).
- **Protect speech intelligibility (`music-masks-speech`)**: Keep bed in gaps at least `>= 6 dB` below speech median (`-24` to `-30 LUFS` under voice).

## Common Failure Patterns
- Dropping an unverified track or loudly compressed EDM loop at flat gain over voice without ducking.
- Lowering music gain via positive dB math bug or failing to honor user `constraints.music: false`.
- Snapping cuts blindly to BPM while slicing speakers mid-word (`clipped-word`).

## Executable FRAME Operations
- Verify track licence in library first (`video_inspect { what: "library", kind: "audio" }`), then direct music bed:
  `{ "at": 0, "kind": "music", "asset": "library:M1", "vol": -20, "duck": 12, "loop": true }`.
- Snap non-speech visual reveals or SFX hits cleanly to the track grid using beat anchors (`at: "b:4"`) or `snap: true` on non-anchored/flexible beats in `frame.direction/2`.
- Always respect deliberate silence: pass `constraints: { music: false }` when spoken cadence alone should breathe.

## Expected Result & Verification
Music supports pacing emotionally, breathes up smoothly in pauses, dips invisibly ahead of each vocal phrase, and hits key section turns on musical downbeats. Verify zero `music-masks-speech` defects and inspect speech-vs-gap levels via `video_inspect { what: "qa" }`.

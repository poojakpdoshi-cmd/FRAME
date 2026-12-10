---
name: audio-post-production
description: Clean dialogue, mix beat-aware ducked music beds, add subtle SFX, and master loudness in FRAME.
---

# Audio Post-Production

## When & Why
Use to polish dialogue clarity, balance background music cleanly beneath speech, accentuate visual entrances subtly, and hit platform LUFS/true-peak targets.

## Supported Operations (`video_edit` & `frame.direction/2`)
- **Dialogue Processing (`audio` op)**: `eq` (`dialogue|warm|crisp`), `denoise` (`0..1`), `denoiseMode` (`adaptive` source-profiled STFT spectral denoise protecting speech/breaths/transients vs `ffmpeg` `afftdn` fallback), `deess` (`0..1`), `comp` (`light|medium|heavy`), `hp`/`lp` filter cutoffs, `fadeIn`/`fadeOut`.
- **Source-Derived Room Tone (`audio` op / `finish` stage)**: `roomToneMode` (`source|synthetic|off`), `roomToneFile` (non-periodic extended speech-free ambience WAV extracted from authentic footage via `extractSourceRoomTone` — never automatically injecting synthetic pink noise when real ambience exists, and abstaining when pure digital silence/unsteady background is all that exists).
- **Audio Evidence Intelligence (`video_inspect {what:"audio"}`)**: profiles speech vs speech-free spans, hum/hiss/rumble spectral bands, breathing/transient protection windows, multi-source noise-floor continuity (`compareAudioSources`), and digital clipping.
- **Take Levelling (`level` op)**: before the mix, clip gain brings every take's speech level (median word peak over the parts the edit uses) within 1 dB of the others, at most 6 dB a take; a style pack with `sound.level` runs it after `clean`. Master loudness cannot fix a jump inside the piece.
- **Mastering (`audio` / `loudness` op)**: platform presets `target` (`reels|shorts|tiktok|youtube|podcast|broadcast|cinema`), explicit `lufs`, `tp` true-peak ceiling, `lra`, `twoPass:true` two-pass `loudnorm`, `limiter`.
- **Music & Beat Sync (`music` op & `beatGrid`)**: attach `music {src, vol, duck, fade}` using word/speech `duckEnvelope` modulation and `beatGrid()` BPM/onset extraction so cuts and entrances land on beats (`musicLufs`).
- **SFX (`sfx` op & `soundCues`)**: subtle `pop`, `click`, `ding`, `whoosh`, `riser`, `swoosh` at verified transitions or graphic entrances (`no-music-bed` & `unmotivated-sfx` QA checks).

## Craft Standards & Prohibitions
- **Platform Loudness Targets**: `-14 LUFS` (Reels/Shorts/TikTok/YouTube), `-16 LUFS` (Podcast), `-23/-24 LUFS` (Broadcast); keep true peak `<= -1.0 dBTP`.
- **Never drown dialogue**: music beds must sit well under speech (`~ -24 to -18 dB` before ducking) and duck cleanly on active speech (`duck: true`).
- **No spam SFX**: trigger SFX only where a visual transition or emphasis lands.

## Required Validation
Verify `video_inspect {what:"qa"}` reports measured `lufs`, true peak `<= -1.0 dBTP`, A/V sync offset within tolerance, and non-missing music bed when required.

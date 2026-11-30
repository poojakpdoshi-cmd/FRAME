---
name: vlog
description: Tighten creator talking-head vlogs with punch/reframe shot variety, keyword pops, headroom balance, and ducked music.
---

# Creator Vlog Playbook

## When & Why
Use for casual founder updates, commentary reels, and talking-head vlogs (`genre: "informative"`) where raw footage feels flat or overly static if left uncut.

## End-to-End Playbook
1. **Tighten Without Choppiness**: `video_plan {mode:"produce", action:"start", asset, genre:"informative", goal}` tightens dead air and fillers (`delete fillers`, `tighten`) at natural pause boundaries while preserving personality.
2. **Fix Talking-Head Monotony**:
   - Check `footageFindings` / `review` for excessive empty headroom (`unused-frame-space`) and apply `frame` / `reframe` crops (`cy` toward upper-third eye-line).
   - Break long mono-framing stretches with `punch` (`1.18-1.28` held crop) or `broll`/`keyword`/`list` cutaways so consecutive jump cuts never fire `repetitive-framing`.
3. **Punchy Readable Graphics & Music**:
   - Mix `keyword_pop` (`*accent*` words) directly into quiet frame zones (`quietRegions`, `variant:"bare"` or `band`) with `kinetic_list` for enumerated takeaways — avoid stamping the same boxed plate every beat.
   - Add an upbeat ducked `music` bed (`vol: -22`, `duck: true`) and clean `captions` (`maxWords: 3-4`, `fix` ops for slang/product nouns).

## Required Validation
Run `video_inspect {what:"review"}` + `action:"critique"`, confirm balanced headroom, shot-scale alternation (`wide`/`medium`/`close`), accurate caption nouns, and `-14 LUFS` output before `until:"final"`.

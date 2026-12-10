---
name: professional-video-editing
description: Execute frame-exact cuts, J/L-cuts, speed ramps, freeze frames, stabilization, and shot-scale variety in FRAME.
---

# Professional Video Editing

## When & Why
Use for rough-cut assembly, tightening pauses/fillers, split audio/video transitions, speed control, stabilization, and preventing jump-cut monotony.

## Supported Operations (`video_edit` & `frame.direction/2`)
- **Transcript & Time Cutting**: `clean` (`maxPause`, `breath`; tightens pauses found in the audio as well as the words, trims clip heads/tails, drops fillers, stutters and retakes, keeping the last take unless an earlier one is clearly cleaner; `land` keeps a beat after a number, question or exclamation; `greetings=true` cuts a take's bare opening greeting; every cut is listed with its reason; run it first, preview with `--dry-run`), `level` (clip gain so every take sits at one speech level; run after `clean`), `cut`, `delete` (`text`, `fillers`), `tighten` (`max`, `pad`), `keep` (`ranges`), `add`, `trim`, `move`, `remove`.
- **Effects on the moments of the speech**: `direct <style>` (`perMin`, `minGap` override the style's grammar) runs after `clean`: it finds the hook, new points, figures, turns, claims, stressed words and the call to action, places the style's effect on each (pull, whip, punch, punch-hard, push, shake, rgb, flash, focus, glitch, transition:<type>; stack with '+', e.g. `punch-hard+rgb`; sfx under it), alternates framing on jump cuts, gives any stretch longer than the style's `maxStatic` a slow push, and lists every placement with its reason and every skipped moment with why. Re-running replaces its own effects (`strip direct` removes them). Preview with `--dry-run`.
- **Accents**: `fx rgb|flash|focus|glitch {clip, at, d, amt}` (RGB split, white flash, focus pull, glitch), rendered only inside their window; `at` is clip seconds or a timeline anchor (`"12.5s"`, `"@phrase"`).
- **Audio-Visual Splits & Timing**: `jcut {clip, d}` (audio leads picture), `lcut {clip, d}` (audio trails over next shot), `freeze {at, d}` (hold frame cleanly), `speed {clip, x}`, `ramp {clip, keys}` (bezier/keyframed speed ramps), `reverse {clip}`.
- **Camera, Punch & Framing**: `frame {clip, fit, cx, cy, base, push, focus}` (`cover|contain|blur`), `reframe {clip, cx, cy, keys, follow}`, `punch {at, to, d}` (held crop/scale shift — ideal for breaking same-framing jump cuts), `zoom {at, d, to, mode:"punch"|"smooth"}`, `matchcut {fromClip, toClip, scale, d}`, `stabilize {clip, smoothing, shakiness, accuracy}`.
- **Transitions**: `transition` (`fade`, `dissolve`, `wipeleft`, `wiperight`, `slideleft`, `smoothleft`, `circleopen`, `wipe-circle`, `wipe-diagonal`, `zoomin`, `radial`, `luma`, plus `TRANSITION_PRESETS`).
- **Safe Versioning**: `undo`, `redo`, `checkout`, `expectedRev`, `dryRun`.

## Craft Standards & Prohibitions
- **Jump cuts are a choice, not a defect**: same-framing jump cuts read as pace in creator and explainer edits, and one shared composition keeps type placement stable. Alternate scale (`base: 1.0` -> `1.15`, eye-line `cy` adjusted) only where a cut visibly lurches, and only if the source resolution can take the crop. See `directing-an-edit`.
- **Headroom is space, not waste**: empty wall above the head is where type lives without covering the speaker. Reframe it away (eye-line `y ~ 0.30-0.38`) only when nothing will use it.
- **No mid-word cuts**: trim only at pause/sentence boundaries (`>= 0.35s` handle for `transition`); transitions inside dense speech fail cleanly.
- **Concurrency safety**: pass `expectedRev` when iterating sequentially.

## Required Validation
Run `video_inspect {what:"timeline"}` + `video_inspect {what:"review"}` to verify cut edges (`+-0.3s`), shot-scale alternation (`repetitive-framing` clear), and transition smoothness.

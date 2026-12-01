---
name: colour-grading
description: Balance exposure, white balance, tonal curves, `.cube` LUTs, input colour transforms, and shot matching in FRAME.
---

# Colour Grading & Finishing

## When & Why
Use to fix washed-out highlights or muddy shadows, unify colour temperature and contrast across multi-clip cuts, convert log/BT.601/HDR inputs to BT.709, or apply approved looks.

## Supported Operations (`video_edit` & `frame.direction/2` `grade` beat)
- **Full `color` Op Controls**:
  - `exposure` (`-3..3`), `contrast` (`0.2..3`), `temp` (`2000..15000K`), `tint` (`-1..1`), `saturation` (`0..3`), `vibrance` (`-1..1`), `highlights` (`-1..1`), `shadows` (`-1..1`), tonal `curves` (shoulder/gamma channel curves), `.cube` `lut`, `vignette` (`0..1`), `inputColorSpace` (`auto|bt709|bt601|bt2020|hlg|pq`), `clear`.
- **Automatic Shot Matching & Diagnostics**:
  - `computeShotMatch()` matches brightness, contrast, tint, and highlight headroom across adjacent clips using 5-sample luminance/chrominance statistics; `finish` automatically applies safe highlight rolloff on overexposed shots, lifts dark shots, and matches secondary camera sources to the opening reference clip.
  - `footageFindings` detects `overexposed-source` and attaches safe highlight-rolloff `fixOps`.
  - Inspector measures decoded highlight (`>8%` above 246) and shadow (`>12%` below 10) pixel clipping alongside `avFindings` cross-cut `colour-mismatch`.
- **Look Policy**: in `video_plan {mode:"produce"}`, technical correction (exposure recovery, shot matching) runs cleanly while stylistic grades respect `constraints.allowLook` / explicit `grade` beats.

## Common Mistakes & Prohibitions
- Never apply aggressive contrast/saturation that clips highlights or distorts natural skin tones.
- Never apply unrequested stylized LUTs when `constraints.allowLook` is false (`conflicts()` check).

## Required Validation
Inspect `video_inspect {what:"review"}` cut boundaries (`+-0.3s`) and `video_inspect {what:"qa"}` for `overexposed-source`, `colour-mismatch`, and valid BT.709 stream metadata.

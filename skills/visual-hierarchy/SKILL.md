---
name: visual-hierarchy
description: Structure clear focal anchors, typographic scale steps (>=1.6x), progressive information reveal, and anti-clutter budgets per frame.
---

# Visual Hierarchy

## When & Why
Use whenever a frame holds more than one element (headline + subhead, UI screenshot + callout, list of 3+ rows, split speaker + slide, metric + context). Single-subject clean camera shots or single-word punches need restraint, not extra layers.

## Professional Craft Rules
- **Establish one unmistakable primary anchor**: Every composed frame has one level-1 focal element (hero number, key noun, or zoomed UI control) occupying dominant visual weight, supported by secondary context at <= 0.62× scale.
- **Maintain clear scale contrast**: Separate headline size from body/caption size by at least `1.6×` (`scale.hero ~0.088–0.105` vs `scale.sub ~0.022–0.026` relative to height). Avoid `36 px` subheads next to `42 px` titles—everything reads flat (`flat-hierarchy`).
- **One idea per visual beat**: Never show a multi-line explanatory paragraph simultaneously with kinetic captions at full reading speed. Either shorten on-screen text to `3–6` scannable words or reveal list rows progressively in speech time.
- **Colour & weight encode priority**: Reserve `$accent` strictly for the stressed word, target metric, or interactive control—if everything is accented, nothing is prioritized.

## Common Failure Patterns
- Equal font weights and sizes across title, subtitle, and body rows.
- Concurrent `keyword` + `title` + busy captions fighting for eye fixation in the center third (`competing-text`).
- Highlighting entire sentences instead of the decisive 1–2 words.

## Executable FRAME Operations
```json
{
  "at": "@bench",
  "kind": "stat",
  "stat": { "value": 3.4, "unit": "x", "label": "Faster visual comprehension" },
  "sizeTier": "hero",
  "style": { "profile": "bold" }
}
```
- Use `*accented*` inline span syntax inside `title` or `compose` headlines so only the focal term receives `$accent` while surrounding words hold calm neutral contrast.
- Pair `sizeTier: "hero" | "headline" | "sub"` across beats so openers hit visually larger than recurring section labels.

## Expected Result & Verification
Viewer eye lands immediately on the single intended focal target within `< 400 ms`, then scans supporting labels cleanly in order without reading fatigue. Verify `flat-hierarchy` and `competing-text` in `video_inspect { what: "qa" }` and check scale contrast in `video_inspect { what: "review" }` PNGs.

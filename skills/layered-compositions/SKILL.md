---
name: layered-compositions
description: Build original multi-layer VisualScene compositions cleanly using compose layouts, design tokens ($accent/$panel/$text), groups, masks, and presenter avoidance.
---

# Original Layered Compositions

## When & Why
Apply whenever a moment demands bespoke spatial storytelling that fixed 1-to-1 presets cannot capture alone (split editorial poster, layered UI card + floating stat pill + vector pointer, typographic foreground + tinted backdrop + presenter picture frame). Do not force complex compositions onto simple conversational sentences.

## Professional Craft Rules
- **Author structure cleanly, never guess raw pixel math**: Prefer `kind: "compose"` (`layout: "stack" | "split" | "columns" | "band-top" | "band-lower" | "overlay"`) so FRAME measures fonts, keeps head/body ratio `>= 1.6x`, avoids captions and faces (`presenterBox`), and places every block inside platform safe areas (`reels`/`youtube`).
- **Always reference design tokens inside raw `scene` specs**: Use `"$panel"`, `"$panelEnd"`, `"$accent"`, `"$accent2"`, `"$text"`, `"$muted"` for colours and `"$head"`, `"$body"` for font families so a raw composition automatically adapts to any production profile or brand change.
- **Layer z-order deliberately (`overlap: true`)**: Plate/backdrop bottommost, media/video mid-layer (`fit: "cover"` + `radius`), vector icons/dividers (`kind: "icon"`) next, primary headline + badges topmost. Explicit `overlap: true` lets intentionally stacked layers pass scene diagnostics cleanly.
- **Keep layer count disciplined (`3–8` layers per scene)**: Every layer must earn its visual space; delete decorative rectangles that neither anchor alignment nor improve contrast.

## Common Failure Patterns
- Hand-calculating `x/y/w/h` coordinates across aspect ratios, causing headlines to collide with captions or faces (`captions-over-presenter`, `scene clipping`).
- Forgetting `overlap: true` on stacked foreground text inside a background plate, causing `diagnoseScenes` collision errors.
- Hardcoding `#020617` hex values in raw scenes instead of `$panel`/`$accent` tokens.

## Executable FRAME Operations
```json
{
  "at": "@key takeaway",
  "kind": "compose",
  "layout": "band-top",
  "place": "free",
  "blocks": [
    { "kind": "kicker", "text": "ARCHITECTURE" },
    { "kind": "headline", "text": "Design *Once*, Adapt Across Ratios" },
    { "kind": "icon", "icon": "bolt" },
    { "kind": "body", "text": "Safe-area placement + WCAG contrast automatically" }
  ]
}
```
- Or author a raw custom `VisualScene` with `kind: "scene"`, token refs (`color: "$text"`, `fill: "$panel"`, `font: "$head"`), `blend`, `clip`, `depth`, and inspect schema fields first via `video_help { topic: "scene", schema: true }`.

## Expected Result & Verification
Original multi-element cards, split layouts, and layered posters align crisply across `9:16`, `16:9`, and `1:1` without clipping or face obstruction. Verify zero scene geometry issues with `video_inspect { what: "scenes" }` and visually review midpoints via `video_inspect { what: "review" }`.

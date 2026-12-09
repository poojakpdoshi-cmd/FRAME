---
name: layered-compositions
description: Build original multi-layer VisualScene compositions cleanly using compose layouts, design tokens ($accent/$panel/$text), groups, masks, and presenter avoidance.
---

# Original Layered Compositions

## When & Why
Apply whenever a moment demands bespoke spatial storytelling that fixed 1-to-1 presets cannot capture alone (split editorial poster, layered UI card + floating stat pill + vector pointer, typographic foreground + tinted backdrop + presenter picture frame). Do not force complex compositions onto simple conversational sentences.

## Professional Craft Rules
- **Articulate the visual concept first (`concept`)**: Define what viewers actually see, how elements move or evolve over time, what causal mechanism/contrast is communicated, and whether calm restraint (`keep-footage` / bare typography) would serve the moment better.
- **Avoid literal label cards**: Never repeat `rect` + single label text on complex/causal speech (`literal-label-card`); depict mechanisms with connected `steps`/`animated_diagram`, multi-block `compose`, data charts, or full-canvas `scene` paths.
- **Author structure cleanly, never guess raw pixel math**: Prefer `kind: "compose"` (`layout: "stack" | "split" | "columns" | "band-top" | "band-lower" | "overlay"`) or diagram `steps` (`layout: "timeline" | "cycle" | "row" | "grid"`) so FRAME derives varied conceptual/causal/comparison scenes, measures fonts, avoids captions and faces (`presenterBox`), and promotes cleanly to full-canvas when headroom is tight.
- **Always reference design tokens inside raw `scene` specs**: Use `"$panel"`, `"$panelEnd"`, `"$accent"`, `"$accent2"`, `"$text"`, `"$muted"` for colours and `"$head"`, `"$body"` for font families so light paper, bare editorial, or dark palettes adapt uniformly without locked dark boxes.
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

## Materials: true backdrop blur (#130)
A shape layer with `backdrop:{blur, saturate, brighten}` blurs the *actual composited pixels beneath it*: video, b-roll and lower layers. The blur is confined to the shape's own animated alpha, so it follows motion, opacity and rounded corners. It is not a pre-blurred background or a translucent fill.
```json
{"id":"glass","kind":"rrect","x":0.5,"y":0.4,"w":0.6,"h":0.2,"radius":40,"fill":"#FFFFFF1F","backdrop":{"blur":22,"saturate":1.1,"brighten":0.02},"shadow":{"color":"#00000055","blur":30,"y":12}}
```
- **Use** where text must read over busy footage while the footage stays present, or for a layered depth cue.
- **Don't use** it as a house style on every card, over flat backgrounds (nothing to blur) or over faces.
- **Cost:** one full-frame Gaussian blur per material layer per frame.
- **Verification:** detail under the panel collapses, the mean level is preserved, pixels outside are identical to a render without it (`tests/phase18-backdrop.test.ts`).

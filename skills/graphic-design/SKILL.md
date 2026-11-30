---
name: graphic-design
description: Apply grid discipline, figure-ground separation, deliberate negative space, plate restraint, and cohesive design tokens to FRAME overlays and scenes.
---

# Advanced Graphic Design

## When & Why
Apply whenever adding titles, plates, badges, callouts, charts, or UI frames over video or full-bleed canvases. Skip heavy graphic chrome on observational documentaries or sparse talking-head moments where photography and clean captions already communicate the point.

## Professional Craft Rules
- **Figure-ground contrast first**: Target >= 4.5:1 for body text and >= 3:1 for display headlines. Never drop light text onto bright footage (`backdrop >= 150`); switch to dark-ink tokens (`minimal`), add `strokeWidth`/`strokeColor`, or use a translucent surface plate (`panel` hex with alpha `E0`–`EB`).
- **One token family, varied containers**: Pick 1 surface tone (`panel` / `panelEnd`), 1 neutral body tint (`text` / `muted`), and 1–2 accents (`accent`, `accent2`) via `constraints.design` or `constraints.brand`. Vary *containers* (`variant: "bare" | "plate" | "band" | "fullscreen"`) rather than invent random hues on every slide.
- **Negative space is functional**: Leave at least 20–30% breathing room around compositions. Inspect footage `quietRegions` (`y < 0.35` headroom or lateral side bands) and place graphics intentionally with `place: "free"` or `place: "top"` rather than floating small boxes in the middle of the frame.
- **Restraint over decoration**: Remove accent underlines (`rule: "none"`) when typography weight and spacing already establish separation. Avoid stamping the same plate style > 3 times in a row unless locked by explicit brand house style.

## Common Failure Patterns
- Stamping an opaque `#020617` plate + bottom underline onto every beat regardless of footage brightness or emotional tone.
- Floating narrow boxes that hug text within 4 px (`pad`), creating cramped cards on 1080×1920 vertical video.
- Overlapping UI platform chrome (`reels` bottom 21% caption/action area and right-edge 11% engagement buttons).

## Executable FRAME Operations
```json
{
  "schema": "frame.direction/2",
  "beats": [
    {
      "at": "@hero claim",
      "kind": "compose",
      "layout": "band-top",
      "place": "free",
      "variant": "bare",
      "blocks": [
        { "kind": "kicker", "text": "KEY PRINCIPLE" },
        { "kind": "headline", "text": "Contrast Guides *Attention*" }
      ]
    }
  ]
}
```
- Configure project-wide house style via `video_plan { mode: "produce", constraints: { design: { profile: "editorial" | "minimal" | "bold" | "tech" | "documentary", accent: "#38BDF8", plate: "auto", rule: "none" } } }`.
- Inside raw `scene` specs, reference `$panel`, `$panelEnd`, `$accent`, `$accent2`, `$text`, `$muted` instead of hardcoding unrelated hex colours.

## Expected Result & Verification
Rendered stills look cohesive across the entire timeline with clean platform margins, generous internal padding, crisp legibility against bright or dark backdrops, and zero unintended box-over-face overlaps. Verify via `video_inspect { what: "review" }` and check `design-system` / `low-contrast-text` in `video_inspect { what: "qa" }`.

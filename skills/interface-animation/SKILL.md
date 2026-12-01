---
name: interface-animation
description: Stage readable software demos with CDP capture (deviceScaleFactor 2, DOM regions, redaction), region zoom paths, spotlight masks, and animated cursor paths.
---

# Interface Animation

## When & Why
Apply whenever showing software UI, terminal workflows, dashboards, docs, code, or mobile apps (`ui_demo`, `media_focus`, `callout`, `action: "capture"`). Never shrink an entire `1440×900` desktop webpage onto a `1080×1920` vertical phone video—small text becomes unreadable mush (`unreadable-screenshot`).

## Professional Craft Rules
- **Capture at high DPI & protect secrets**: Authorize capture hosts (`constraints.capture.hosts`), enable `deviceScaleFactor: 2–3` for selector clips, pass `redact: ["[data-token]", ".email"]` for sensitive values, and record DOM `regions` + interactive `steps` (`click`, `type`, `scroll`, `hover`) with `markers`.
- **Stage the 3-beat UI grammar**:
  1. *Establish (`0.6–1.0 s`)*: Brief full view or labelled context card showing where the control lives.
  2. *Focus / Zoom (`1.8–3.5 s`)*: Punch into the named ROI (`region` / `spotlight: true` / `ui` with `variant: "zoom"`), dim peripheral noise slightly, and animate cursor path to click onset (`<= 28 px` minimum effective text height on output).
  3. *Result (`1.2–2.0 s`)*: Hold steady on the outcome state or pull back as the speaker delivers the takeaway.
- **Target by DOM/OCR labels instead of guessing coordinates**: Use `video_inspect { what: "library", action: "locate", find: "Export" }` or pass `marker: "Install"` / click `label` matching stored `regions`. When walking through multiple controls on one screen or several stills, author multi-region `clicks` / `regions` pans or multi-still Ken Burns `focus` beats instead of static single-crop frames (`static-product-only` flags static un-animated product stills). Note FRAME accounts for crop magnification when computing rendered optical glyph height (`unreadable-screenshot`).

## Common Failure Patterns
- Putting a desktop landscape page inside a `54%`-wide picture card (`10 px` unreadable UI labels).
- Leaving API keys, user emails, or billing numbers visible in captured demos.
- Moving cursors linearly across the whole screen without easing or tap confirmation ripple.

## Executable FRAME Operations
- Live CDP capture / interaction recording:
  `video_plan { mode: "produce", action: "capture", url: "https://example.com/app", hosts: ["example.com"], selector: ".workspace", redact: [".api-key"], steps: [{ action: "click", selector: "#run-btn", text: "Run Build", holdMs: 600 }], tags: ["product"] }`.
- Focused zoomed UI demo:
  `{ "at": "@click run", "kind": "ui", "asset": "library:L2", "variant": "zoom", "spotlight": true, "clicks": [{ "marker": "Run Build", "t": 0.9, "label": "Run" }], "d": 3.8 }`.
- Region-cropped still close-up:
  `{ "at": "@inspector result", "kind": "focus", "asset": "library:L1", "marker": "Export JSON", "spotlight": true, "d": 3.0 }`.

## Expected Result & Verification
Every UI label shown in the final export reads crisply at mobile scale (`>= 22–28 px`), clicks align on true controls with spotlight separation, and sensitive DOM fields stay blurred. Check `unreadable-screenshot` and `product-not-demonstrated` in `video_inspect { what: "qa" }` and read screenshot pixels directly in `video_inspect { what: "review" }`.

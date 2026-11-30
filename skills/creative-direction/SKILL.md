---
name: creative-direction
description: Author frame.direction/2 beat sheets to direct hooks, graphics, shot variety, music, and pacing in FRAME.
---

# Creative Direction (`frame.direction/2`)

## When & Why
Use `direction` inside `video_plan {mode:"produce"}` whenever editorial taste, narrative framing, bespoke typography, shot-scale variety, or product demos matter. Deterministic defaults alone cannot invent bespoke creative structure.

## Workflow
1. Read `video_plan {mode:"produce", action:"status", id, section:"script"}` — each sentence includes `{sentence:"v1:n"}` anchors, source duration, editorial `role` hints (`hook`, `setup`, `proof`, `payoff`, `cta`), and `video_inspect {what:"brief"}` / `section:"opportunities"`.
2. Capture or import genuine assets first (`action:"capture"` or `video_import {library:{...}}`) so beat `asset` references resolve cleanly.
3. Supply `direction: { schema: "frame.direction/2", mode: "augment"|"replace", transitions: "auto"|"director", captions?: {style,pos,upper,color,accent,size,font}, music?: {src,vol,duck}, beats: [...] }`.
4. Read returned `results` (`section:"direction"`) to verify each beat's placement, auto-adjustments (`note`), or refusals.

## Beat Vocabulary (29 Kinds)
- **Typography & Story**: `title`, `keyword` (`keyword_pop`), `hook`, `quote` (`pull_quote`), `lower_third`, `chapter` (`chapter_card`), `stat` (`stat_counter`), `compare`, `end_card`, `card`, `list` (`kinetic_list`), `callout`.
- **Media & Diagrams**: `split`, `pip`, `chart`, `steps`, `ui` (`ui_demo`), `focus` (`media_focus` with `{region:{x,y,w,h}}`), `broll`.
- **Editorial, Shot & Look**: `punch` (punch-in/crop scale `scale`, `cx`, `cy`), `shot` (scale/reframe cut), `scene` (custom `VisualScene` spec), `music`, `grade` (`exposure`, `contrast`, `temp`, `saturation`, `lut`), `freeze`, `speed`, `transition`, `sfx`, `preserve`.

## Beat Styling & Placement
- Every graphic beat accepts `{style:{profile,accent,accent2,panel,headFamily,bodyFamily}, place:'auto'|'top'|'upper'|'center'|'lower'|'free'|{x,y}, variant:'auto'|'plate'|'bare'|'band'|'fullscreen'|'zoom', rule:'auto'|'none'|'underline'|'bar', sizeTier:'auto'|'hero'|'headline'|'sub', textMotion:'auto'|'mask-rise'|'typewriter'|'pop-emph'|'highlight-sweep', icon, section, marker}`.
- Anchor beats using `@spoken phrase`, `{sentence:"v1:3"}`, `w:N`, `c:clip`, or timeline seconds.

## Craft Rules & Prohibitions
- Vary `variant`, `place`, and `profile`/section accent across narrative acts — avoid stamping one dark-navy plate across every beat (`template-repetition`).
- Use bare/accented typography over quiet backdrop zones (`quietRegions`) when presenter space allows; reserve high-contrast plates when busy footage sits behind text.
- Place CTAs only in the final 20% of runtime (`end_card` / `cta-misplaced` QA gate); open with a visual/spoken `hook` within the first 2 seconds.
- Alternate shot scales (`wide` -> `medium` -> `close` via `punch`/`shot`) so jump cuts never stay locked at one framing (`repetitive-framing`).

## Required Validation
Run `video_inspect {what:"review"}`, check every beat visually, and verify `section:"direction"` shows `compiled` rather than `refused`.

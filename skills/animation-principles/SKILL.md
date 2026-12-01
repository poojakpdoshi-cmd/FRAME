---
name: animation-principles
description: Apply anticipation, overshoot and settle, follow-through, easing curves, depth parallax, and shutter motion blur intentionally in FRAME scenes.
---

# Animation Principles

## When & Why
Apply when authoring custom `VisualScene` keyframes, `textAnim`, UI cursors, vector path reveals, and camera pushes so digital graphics feel tactile and optically grounded rather than robotic CSS slides.

## Professional Craft Rules
- **Choose easing & parametric motion by physical gesture (`video_help { topic: "motion" }`)**:
  - *Arrivals*: `expo` or `out`, or custom cubic `bezier: [x1, y1, x2, y2]` / physical `spring: { stiffness, damping, mass }`. Never use raw `linear` for UI/card slides.
  - *Exits*: `in` (gentle release accelerating cleanly off-frame).
  - *State switches & camera pans*: `expoio` or `smooth` (S-curve ease-in-out).
  - *Playful / high-impact emphasis*: `back` or `snap` with subtle overshoot (`overshoot: 0.12–0.2`) and follow-through settle.
- **Anticipation & follow-through**: Use `textAnim` `anticipate` (`0.05–0.15`) and `overshoot` (`0.1–0.22`) for bold callouts, keywords, and numeric stats (`stat_counter`); restrain overshoot (`<= 0.05` or `smooth`) for calm documentary/editorial lower thirds.
- **Lag secondary details (`follow-through`)**: Delay accent bars, badges, or arrow strokes by `0.08–0.18 s` (`draw` keyframes or staggered reveal) after the primary container lands so secondary mass responds naturally.
- **Depth & velocity-gated shutter motion blur**: Enable `mblur` on high-velocity Canvas vector sweeps (`motionPath`, fast card slides—automatically bypassed on stationary frames for crisp text), assign `depth > 0` (`1–4`) on background ambient layers, and set `cameraTarget: "all"` when camera pushes should move all scene layers together in 2.5D parallax.

## Common Failure Patterns
- Using `linear` easing on graphic slides (feels amateur/mechanical) or excessive `elastic`/`back` bounce on serious/documentary pieces.
- Heavy blur or overshoot on multi-line body paragraphs (hurts legibility).
- Fast camera jumps between points without eased `expoio` settling.

## Executable FRAME Operations
- Scene kinetic text with physical settle: `anim: { by: "word", d: 0.35, stagger: 0.04, e: "back", anticipate: 0.08, overshoot: 0.15, from: { o: 0, y: 0.4, s: 0.9 } }`.
- Vector arrow / underline follow-through: `draw: [{ t: 0.14, from: 0, to: 0 }, { t: 0.48, from: 0, to: 1, e: "expo" }]`.
- Motion blur & depth on scene root: `{ v: 1, duration: 3.5, mblur: 0.4, camera: [{ t: 0, s: 1 }, { t: 3.5, s: 1.04, e: "smooth" }], layers: [...] }`.

## Expected Result & Verification
Entrances decelerate naturally onto rest targets without sudden stops, accent lines trace cleanly behind headlines, and high-speed paths exhibit subtle directional softness. Verify scene keyframes with `video_inspect { what: "scenes" }` and motion frames with `video_render { scene: "<id>", preview: true }`.

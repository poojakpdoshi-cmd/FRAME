---
name: motion-choreography
description: Coordinate multi-layer entrances, stagger ordering, focal handoffs, group transforms, and dwell/exit timing across VisualScenes.
---

# Professional Motion Choreography

## When & Why
Apply whenever orchestrating multi-layer compositions (`compose`, `scene`, `split`, `ui_demo`, `kinetic_list`, `animated_diagram`) so panels, typography, icons, and video cards move as one unified musical phrase instead of popping onto screen simultaneously.

## Professional Craft Rules
- **Stage the three acts of every composition**:
  1. *Entrance (`0.35–0.7 s`)*: Structural plate or background establishes space first (`t = 0`), primary headline enters `+1 beat` (`~120–180 ms`), supporting label/rule trails `+2 beats`.
  2. *Settle / Dwell*: Hold static legibility during comprehension (`>= 1.2 s` per short phrase). Secondary ambient motion (slow `1.0 → 1.045` push) may breathe behind reading without shifting text baseline.
  3. *Clean Exit (`0.3–0.45 s`)*: Clear before the next beat arrives (`excess-motion` and overlap checks).
- **Energy calibration & stagger**: Pair section `energy: "calm" | "balanced" | "energetic"` with `groups[].stagger` (`{ each, from: "start" | "end" | "center" | "random", ease }`) — calm documentaries use slow `smooth` / cubic `bezier` entrances with subtle drift, whereas energetic hooks use crisp `spring` / `snap` punches.
- **Parametric curves & parallax**: Author bespoke trajectories via `bezier: [x1, y1, x2, y2]` or `spring: { stiffness, damping, mass }`, set `cameraTarget: "all"` when background and scene layers should breathe together in 2.5D parallax, and enable velocity-gated `mblur` for fast sweeps without blurring resting frames.
- **Subject-pinned tracking**: Pass `pin: { track: "t1", offset: { x, y } }` on `callout` or `scene` beats (`pinKeysForTrack`) so cards follow moving speakers or product props instead of floating detached.
- **Focal handoff**: Never animate more than 2 independent motion axes simultaneously (`excess-motion` triggers at >= 4 layers moving/spinning fast at once). Let one element finish settling before the eye must jump to the next callout or click.

## Common Failure Patterns
- All layers popping in at `t = 0` with linear timing.
- Animating background plates, text layers, and foreground cards with conflicting directions or large simultaneous slides.
- Leaving `> 0.8 s` gap violations where outgoing scenes crash directly into incoming scenes (`composition-density`).

## Executable FRAME Operations
- Anchor keyframes and group motion inside `VisualScene` in scene-local seconds OR speech anchors (`t: "@word"`, `reveal: { at: "@word" }`, `draw: [{ t: "@word", from: 0, to: 1 }]`).
- Combine layers under `groups: [{ id: "cardGroup", x: 0, y: 0, stagger: { each: 0.08, from: "start", ease: "expo" }, keys: [...] }]` so whole modular cards move together without losing internal alignment.
- **Gesture-Driven Choreography (`#174`)**: Analyze footage with `gestures:true` (`video_inspect {what:"footage", asset:"v1", gestures:true, semantic:true}`), then trigger `frame.direction/2` beats on physical strokes using `at: "gesture:pointing"` (or `"gesture:horizontal-sweep"` / `{gesture:0}`) and `place: "gesture-target"`. Stabilized cues filter single-frame flickers and face-touch occlusion, project safe non-occluding coordinates, and align `choreography[].gesture` sweep direction and peak-velocity apex contact.
- Consult `video_help { topic: "motion" }` for exact scene-local timebases and easing curves (`EASES`).

## Expected Result & Verification
Layers assemble in clear cause-and-effect order, draw the viewer's eye through one trajectory, hold steady during peak comprehension, and exit cleanly without jarring overlap. Inspect entrance/mid/exit timestamps via `video_inspect { what: "review" }`.

## Choreography intent (`choreography`, #98)
Write the phrase, not the keys. FRAME compiles the phrase into keyframes. It is verified frame by frame on encoded video: a monotonic rise, overshoot, settle exactly at rest, and contact on the word within 2 frames.
```json
{"op":"scene","spec":{"v":1,"at":"@results","duration":3,"layers":[{"id":"card",...},{"id":"label",...},{"id":"icon",...}],
 "choreography":[{"lead":"card","follow":["label","icon"],"from":"below","at":"@now","land":true,"d":0.6,
   "energy":"standard","overshoot":0.1,"drag":0.4,"overlap":0.55,"anticipate":0,"camera":"nudge"}]}}
```
- **Hierarchy:** the lead moves first. Followers start (1 − overlap)·d later, travel a little farther, overshoot more (`drag` = follow-through) and settle later. Exits reverse the order: secondary elements leave first.
- **`land`:** the lead's *contact* (its first arrival at rest, computed from the actual easing) falls on the spoken word. Animators sync the hit, not the start.
- **Character:** `energy` gentle / standard / snappy, or `ease` (Bézier or spring) for the main motion. `anticipate` winds up against the direction (exits, emphasis). `emphasis` pulses the lead, with a smaller, later sympathetic pulse on the followers.
- **Camera:** `nudge` / `push` respond on landing.
- **Do not:** choreograph every element of every scene, stack three overshoots in one frame, or animate where the content asks for stillness (restraint). A layer that already has hand-written `keys` is refused: choreograph it or key it, not both.

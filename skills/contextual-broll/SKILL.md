---
name: contextual-broll
description: Select and time-place illustrative B-roll clips with authentic visual-speech alignment, source in-point targeting, motion continuity, and strict genuine-asset discipline.
---

# Contextual B-Roll

## When & Why
Apply when illustrating concepts, workflows, environments, or transitions without losing speaker voice continuity (explainer cutaways, documentary cover footage, product workflow clips). Skip decorative random stock footage over concise emotional punches where presenter eye contact carries the moment.

## Professional Craft Rules
- **Illustrate concept or action, never wallpaper gaps**: Cutaway within `±1 s` of the spoken noun/action (`unmotivated-broll`), trimmed tightly (`1.5–4.0 s`) to a clean visual phrase.
- **Target the exact action in-point (`in` / `marker`)**: Index multi-second video clips via `video_inspect { what: "library", action: "locate", find: "<action>" }` so clips start cleanly mid-motion rather than from `0.0 s` dead lead-in.
- **Keep speaker gestures visible**: Never drop B-roll over deliberate pointing, finger-counting, or object-holding moments (`broll-hides-gesture`).
- **Protect genuine-product truth**: External/stock B-roll (`genuine: false`) may illustrate generic concepts (`coffee shop`, `server rack`), NEVER impersonate a named product interface (`genuine: true` required).

## Common Failure Patterns
- Covering 15 seconds straight with static slow stock clips that lack motion matching the vocal energy.
- Playing long screen recordings from `t = 0` before any relevant UI state appears.
- Substituting generic stock UI screenshots for genuine product demos.

## Executable FRAME Operations
- Locate exact segment inside indexed library video: `video_inspect { what: "library", action: "locate", find: "export modal" }`.
- Place time-sliced B-roll in `frame.direction/2`:
  `{ "at": "@spoken noun", "kind": "broll", "asset": "library:L3", "in": 4.2, "d": 2.8, "genuine": false, "fit": "cover" }`.
- Or keep speaker small in corner while screen/B-roll fills frame: `kind: "pip"` (`corner: "br"`) or `kind: "split"`.

## Expected Result & Verification
B-roll appears right as its concept is spoken, lands already in crisp motion, preserves voice sync underneath, and cuts back smoothly before dragging. Verify zero `unmotivated-broll` and `broll-hides-gesture` findings via `video_inspect { what: "qa" }`.

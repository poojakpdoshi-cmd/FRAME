---
name: narrative-pacing
description: Architect narrative structure (hook <2s, problem, proof, CTA last), sentence-level keep/reorder holds, and genre-tuned visual change cadence.
---

# Narrative Pacing

## When & Why
Use during rough-cut structuring (`storyDecision`, `chapters`, `Direction.structure`) and beat scheduling so edits open on genuine stakes/payoff, build clarity through distinct acts, keep natural dramatic pauses before reveals, and land CTAs where viewers act.

## Professional Craft Rules
- **Lead with stakes or payoff within `1.5–2.0 s`**: Skip "Hey guys welcome back" throat-clearing unless re-ordered after a punchy cold-open line or striking visual proof (`order: "any"` or explicit `Direction.structure` reordering hook sentence first). A strong spoken hook alone works great—do not clutter it with gratuitous graphics unless it reinforces tension.
- **Keep CTA strictly in the final `15–20%`**: Detect outro calls ("follow", "comment GUIDE", "subscribe", "try X") across multi-source clips and route them closing last (`cta-misplaced` guard), capped with a clean `end_card`.
- **Calibrate cadence to genre, never hype for hype's sake**:
  - *Short-form product/reels*: target a meaningful shift (shot scale, UI demo, graphic proof, B-roll) roughly every `3–7 s` so viewers don't stall on a frozen frame (`static-stretch`).
  - *Calm explainers / podcasts / documentaries*: allow `8–20 s` natural human delivery holds with subtle reframes/lower-thirds; preserve short `0.4–0.7 s` dramatic pauses (`hold`) before key punchlines or reveals rather than hyper-cutting every micro-breath!
- **Differentiate acts (`sections`)**: Assign distinct accent/variant/framing energy across Hook, Problem, Demo, Proof, and CTA (`template-repetition` / section rhythm).

## Common Failure Patterns
- Ordering a multi-clip reel by filename/chronology when the CTA clip came 4th of 5.
- Chopping every breath to 0.1 s until speaker cadence sounds breathless and robotic.
- Applying frantic 2-second reel jump cuts to a reflective documentary monologue.

## Executable FRAME Operations
- Inspect every source sentence, timestamp, timeline state, and detected `role` (`hook`, `setup`, `point`, `example`, `payoff`, `cta`):
  `video_plan { mode: "produce", action: "status", id: "...", section: "script" }`.
- Author explicit sentence sequence & dramatic pauses via `Direction.structure`:
  `structure: [{ "sentence": "v3:1" }, { "sentence": "v1:1", "hold": 0.4 }, { "sentence": "v1:2" }, { "sentence": "v5:1" }]`.
- Opening alternatives: `status section:"ask"` lists `opening alternatives available` when the footage supports them. Name one with `direction.structure`: `"result-first"` (open on the result/payoff, then source order), `"demo-first"` (needs a span marked as a demonstration: a `demonstrate` segment, e.g. from your `frame.understanding/1`), `"cold-open"` (≤3.5 s teaser of the strongest later moment, then from the top; the moment plays again in place). They are never chosen automatically: choose them when the content's payoff or demo is the reason to watch, not by default. A line that refers back ("That is why…") is not opened on unless you mark it as the result.
- Speed and holds without touching speech: `speed` beats `{at, d, rate}` only remap the largest speech-free stretch in their span (eased in and out) and are refused over continuous speech; `freeze` beats `{at, d, title}` hold the frame silently under a kinetic title.
- Define distinct tonal sections via `Direction.sections`:
  `sections: [{ "id": "hook", "title": "Hook", "startSentence": "v3:1", "profile": "bold" }, { "id": "demo", "title": "Live Demo", "startSentence": "v1:1", "profile": "tech" }]`.

## Expected Result & Verification
Opening seconds hook viewer curiosity immediately, narrative sections breathe and escalate clearly, dramatic pauses land before key reveals, and CTA closes cleanly at the end. Check `static-stretch`, `cta-misplaced`, `weak-hook`, and `frantic-pacing` via `video_inspect { what: "qa" }` while validating overall flow by watching/reading `video_inspect { what: "review" }`.

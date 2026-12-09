---
name: visual-storytelling
description: Turn transcripts, scripts, multi-source footage, or storyboards into clear visual narratives with show-don't-tell proof and narrative arcs.
---

# Visual Storytelling

## When & Why
Apply when turning raw narration, multi-clip footage, or written scripts into clear narrative arcs with purposeful visual beats. Never force visual gimmicks onto calm reflective statements where direct eye contact carries emotional weight.

## Professional Craft Rules
- **Show don't tell**: Whenever speech asserts a benchmark, UI behavior, transformation, or step flow, pair it with observable visual evidence (`stat_counter`, `compare`, `ui_demo`, `media_focus`, `animated_diagram`, `broll`) rather than passive lower-thirds.
- **Structure every narrative in clear visual acts**:
  1. *Hook (`0–2 s`)*: Open immediately on the sharpest viewer problem, payoff promise, or genuine result (`hook` beat or crisp spoken line).
  2. *Setup / Context*: Orient quickly without meandering greetings.
  3. *Proof / Mechanism (`3–7 s` change cadence in shorts)*: Alternate shot framing, concrete visuals, `compare` contrasts, and step-by-step progressive `list` reveals.
  4. *CTA (`final 15–20%`)*: Close decisively with one clear next action (`end_card`).
- **Preserve authentic source moments**: Leave poignant reactions, physical demonstrations, or dramatic pauses un-cluttered (`preserve` beat).

## Common Failure Patterns
- Decorating generic filler phrases with noisy plates while leaving concrete product claims invisible (`product-not-demonstrated`).
- Duplicating the exact words spoken in captions inside a competing mid-screen title (`caption-duplicates-title`).
- Placing a call-to-action mid-video before delivering proof (`cta-misplaced`).

## Executable FRAME Operations
- Inspect sentence roles first: `video_plan { mode: "produce", action: "status", id: "...", section: "script" }` (labels: `hook`, `setup`, `point`, `example`, `payoff`, `cta`).
- Author structural sequence + creative direction in `frame.direction/2` alongside semantic overrides via `frame.understanding/1`.
- Script / Storyboard entry points: `video_plan { script: "..." }`, `video_plan { storyboard: { ... } }`, or `video_plan { intent: { ... } }`.

## Expected Result & Verification
Every narrative beat flows logically from hook through proof to closing CTA without redundant overlays or unillustrated product claims. Review `section: "script"` and `section: "opportunities"` and verify rendered frames via `video_inspect { what: "review" }`.

## Visual research per segment (#58)
`section:"visual-plan"` gives each segment:
- the takeaway (yours when you supplied one, else heuristic);
- what the footage already shows (measured) and what is missing;
- a decision with its reason: keep-footage, genuine capture (or a request for one), procedural explanation, relevant library media, a metaphor to compose, caption emphasis, or none;
- ranked options carrying ready `frame.direction/2` beats;
- `apply`: a direction of the decided beats.

Submit `apply.direction` as-is or edited. Diagram nodes follow the spoken (causal) order. A stat uses the figure that carries the claim (a ratio, not a resolution like "4K"). Library media must cover the concept's own words: an energy-drink ad does not illustrate cellular energy. A genuine need is never filled by a stand-in.

# FRAME Phase 20 — Independent Creative Evaluation Rubric (Frozen Pre-Pilot)

> Frozen prior to running `eval/pilot/run.ts` (A vs B vs C comparison).
> Separates **verifiable objective checks** from **subjective editorial quality dimensions**, and explicitly prohibits extrapolating structural compliance or automated scores into human audience preference claims.

## Part 1: Evidence & Authenticity Tiers

1. **Tier 1 — Deterministic Objective Verification (`video_inspect what:"qa"` / FFprobe / LUFS / Canvas)**:
   Measurable technical compliance: stream integrity, zero decode errors, loudness (`LUFS` / `dBTP`), silence/black-frame absence, A/V lip/word alignment bounds, text-contrast / safe-area checks, zero layer collisions, and `genuine: true` provenance on software UI captures.
2. **Tier 2 — Multimodal Rendered Frame & Audio Evidence Inspection**:
   Direct visual inspection of `>= 540px` beat-aligned PNG contact sheets and measured audio telemetry (room tone, adaptive denoise delta, music ducking contrast, true-peak). Evaluated against Part 2 without inventing unmeasured viewer opinions.
3. **Tier 3 — External Human Creator Acceptance (Deferred / Requires Live Creators)**:
   Subjective real-world audience retention, humor/emotion resonance, and commercial conversion remain **unclaimed** until evaluated with live creators and viewers.

---

## Part 2: 13 Creative Quality Dimensions (`1`–`5` scale per production)

- `1` = Broken / distracting / off-brief
- `3` = Competent technical execution, generic template feel
- `5` = Intentional, original, publication-grade direction

| # | Dimension | What Is Evaluated (Visual / Audio / Structural Evidence) | Objective Signals Considered |
| --- | --- | --- | --- |
| 1 | **Hook Effectiveness** | Does the opening 0–3 s establish intrigue, stakes, or visual purpose immediately without dead pause or generic title clutter? | First cut / speech start latency, opening beat presence, cold-open/hook structure choice |
| 2 | **Narrative Coherence & Comprehension** | Does the cut sequence preserve semantic dependencies, logical progression, and clear viewer takeaway? | Semantic dependency compliance, dropped-sentence clarity, chapter flow |
| 3 | **Visual Support Quality** | Do cutaways, B-roll, or UI captures genuinely illustrate what is being said instead of repeating static footage or hallucinating fake graphics? | Genuine UI acquisition compliance, `visual-plan` fulfillment ratio |
| 4 | **Typography & Caption Quality** | Are titles, pull quotes, and captions legible (mobile-safe scale, WCAG contrast, hierarchy >= 1.6x, presenter-clear bands, zero truncation/collisions)? | Contrast warnings, safe-area violations, word wrapping, canvas vs ASS engine |
| 5 | **Graphic Composition & Restraint** | Are graphics purposefully restrained during emotional/dense moments, with clean grid alignment and generous negative space rather than badge clutter? | Restraint preservation (`preserve`), graphic density/minute, visual whitespace |
| 6 | **Motion Quality & Choreography** | Do entrances/exits use cohesive lead->follow staggering, easing, settle holds, and speech/gesture lock rather than uniform linear fades? | `choreography` usage, eased keyframes, absence of jarring overlaps |
| 7 | **Cinematography & Subject Framing** | Does framing vary purposefully across beats (punch, push, drift, hold, split) while keeping eyelines, headroom, and upscaling bounded? | Shot-scale variance, headroom/upscale caps, camera plan mode |
| 8 | **Pacing & Edit Rhythm** | Do cuts eliminate dead pauses without clipping breaths or rushing comprehension; does cadence fit genre energy? | WPM, silence removal threshold, hold durations |
| 9 | **Transitions & Continuity** | Are cut boundaries intentional (straight cuts inside flow, J/L bridges, match cuts or section wipes where visual continuity actually changes)? | `temporal` transition appropriateness, jump-cut punch alternation |
| 10 | **Sound Design & Musical Balance** | Is dialogue intelligible, noise-controlled, free of abrupt room-tone drops, and properly balanced against ducked underscore and restrained SFX? | Integrated LUFS, true-peak dBTP, room-tone mode, SFX clipping |
| 11 | **Authenticity & Evidence Integrity** | Are genuine claims backed by genuine artifacts (no fabricated metrics, unverified claims, or fake UI mockups pretending to be product demos)? | Acquisition provenance, `uncertain` abstention propagation |
| 12 | **Originality & Non-Genericity** | Does the output look deliberately designed via original layered compositions and tailored hierarchy rather than interchangeable preset cards? | Use of custom `compose`/`scene` layouts vs generic default tiles |
| 13 | **Viewer Engagement & Watchability** | Overall holistic flow across the full rendered contact sheet and audio trace: would a target viewer finish watching without visual fatigue? | Composite structural QA + visual variety across timeline frames |

## Part 3: A / B / C Comparison Protocol

Each multi-genre pilot scenario runs three workflows on **identical source footage**:
- **Arm A (Baseline)**: Minimal preset/template edit (`video_plan { template }` or raw automatic rough cut without creative intelligence/direction).
- **Arm B (Auto-Produce)**: `produce { action: "start", until: "final" }` using FRAME's autonomous pipeline defaults.
- **Arm C (AI-Directed Full Orchestration)**: Semantic `frame.understanding/1` + skill-informed `frame.direction/2` (`compose`/`scene`, motivated `camera`, canvas captions/choreography/restraint) + visual `review` frame inspection + `critique` fixes before `final` export.

All scores reported from this pilot MUST cite both objective QA metrics and inspected contact-sheet paths.

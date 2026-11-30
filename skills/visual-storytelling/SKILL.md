---
name: visual-storytelling
description: Turn transcripts, scripts, multi-source footage, or storyboards into structured visual narratives in FRAME.
---

# Visual Storytelling

## When & Why
Use when turning raw narration, multi-clip footage, or written scripts into clear narrative arcs with purposeful visual beats.

## Narrative Entry Points (Exact MCP Surface)
- **Production pipeline (`video_plan {mode:"produce"}`)**: supply `understanding` (`frame.understanding/1`), inspect `section:"script"` (each sentence labeled with editorial `role`: `hook|setup|proof|payoff|cta`), and author a `frame.direction/2` beat sheet linking spoken ideas to visual proof, comparisons, chapters, and payoffs.
- **Multi-source / Long-form (`assets:[...]`)**: automatic clip selection, chapter detection, take deduping, and narrative reordering (`constraints.chapters`).
- **Script / Storyboard / Intent**: `video_plan {script: "..."}`, `video_plan {storyboard: {...}}`, or `video_plan {intent: {...}}` (`process`, `explanation`, `comparison`, `custom`, plus all 17 `PRESET_KINDS`).

## Story & Pacing Standards
- **Hook within `0-2s`**: open with the strongest claim, outcome, or visual intrigue (`weak-hook` QA gate) — never waste the opener on throat-clearing ("So today guys...").
- **Earn every cut and graphic**: avoid mid-video CTAs (`cta-misplaced`), duplicate caption+title text (`caption-duplicates-title`), and unillustrated product mentions (`product-not-demonstrated`).
- **Rhythm**: vary pacing across acts (`setup` breathing room -> tight `proof` with visuals/UI -> clean `end_card` CTA in final 20%).

## Required Validation
Review `section:"chapters"` / `section:"script"` flow and verify every beat visually with `video_inspect {what:"review"}` before final export.

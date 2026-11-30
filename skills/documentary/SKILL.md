---
name: documentary
description: Assemble long-form stories and video essays with coherent chapters, archival framing, and natural colour/audio depth.
---

# Documentary Playbook

## When & Why
Use for multi-source documentaries, mini-docs, and long-form narrative essays prioritizing clarity, visual evidence, and restrained craft (`genre: "cinematic" | "informative"`).

## End-to-End Playbook
1. **Ingest & Map Chapters**: `video_import {paths}` -> `video_transcribe {assets, glossary}` -> `video_plan {mode:"produce", assets:[...], genre:"cinematic", goal}`.
2. **Narrative Spine**: inspect `section:"chapters"` and `section:"script"`, refine act order via `constraints.chapters`, and author `frame.direction/2` beats with `chapter` (`chapter_card` using `documentary` profile), `quote` (`pull_quote`), archival `broll`/`split`, and `jcut`/`lcut` audio leads.
3. **Archival & Look Restraint**:
   - Preserve original archival frames with `fit:"contain"` / `blur` (never distort or over-crop faces).
   - Match exposure and white balance across interviews and exteriors (`color` / shot match); avoid loud neon plates (`template-repetition` check).
4. **Audio Layering**: mix narration (`-14` to `-16 LUFS` depending on destination), natural ambient stems, and slow ducked score beds with generous fades (`fade: 2..3s`).

## Required Validation
Review act transitions and archival cards via `video_inspect {what:"review"}`, confirming clean captions (when enabled), tonal shot continuity (`colour-mismatch` clear), and zero objective defects before `until:"final"`.

---
name: podcast
description: Edit multi-source or long-form interviews and podcasts with chapter structure, shot alternation, and -16 LUFS sound.
---

# Podcast & Interview Playbook

## When & Why
Use for long-form conversations, multi-camera interviews, and podcast clips (`genre: "podcast"`).

## End-to-End Playbook
1. **Batch Import & Transcribe**: `video_import {paths:[...]}` for all camera angles and dual-system audio, followed by `video_transcribe {assets:[...], glossary:[guestNames, topics...]}`.
2. **Multi-Source Assembly**: `video_plan {mode:"produce", action:"start", assets:[...], genre:"podcast", goal, constraints:{target, ratio}}` — FRAME syncs streams, dedupes retakes, detects chapters, and builds narrative order (`section:"chapters"`, `section:"sources"`, `section:"longform"`).
3. **Structure & Shot Variety**:
   - Prune tangents or reorder chapters with `constraints.chapters: {drop, order}`.
   - Alternate wide two-shots and speaker medium/close framings across consecutive cuts (`shot` / `punch` beats) so flat multi-clip segments do not trip `repetitive-framing`.
   - Use `jcut` / `lcut` audio overlaps for natural conversational pacing and `lower_third` speaker introductions (`documentary` or `minimal` profile) + `pull_quote` overlays for highlightable soundbites.
4. **Dialogue & Loudness Finishing**:
   - Clean dialogue (`audio {eq:"dialogue", denoise, deess, comp:"medium", target:"podcast"}` -> `-16 LUFS`, `tp <= -1.0 dBTP`); keep music restrained (optional intro/outro bed only unless clip-style).

## Required Validation
Run `video_inspect {what:"review"}` across speaker swaps and chapter cards, confirm active speakers stay cleanly framed away from `lower_third`/captions, and verify `-16 LUFS` target.

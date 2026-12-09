---
name: podcast
description: Edit multi-source or long-form interviews and podcasts with chapter structure, shot alternation, and -16 LUFS sound.
---

# Podcast & Interview Playbook

## When & Why
Use for long-form conversations, multi-camera interviews, and podcast clips (`genre: "podcast"`).

## End-to-End Playbook
1. **Batch Import & Transcribe**: `video_import {paths:[...]}` for all camera angles and dual-system audio, followed by `video_transcribe {assets:[...], glossary:[guestNames, topics...]}`.
2. **Optional Local Speaker Diarization (`#173`)**: Install pinned diarization models via `video_doctor` / `frame setup --only diarize-seg,diarize-embed` and inspect turns via `video_inspect {what:"diarization", asset:"v1"}`. Labels stay strictly anonymous (`SPEAKER_00`, `SPEAKER_01`, ...), overlapping speech intervals are preserved, missing models fail honestly (never substituted with pause splitting), and audio-vs-lip conflicts are surfaced as explicit uncertainty rather than guessed cuts.
3. **Multi-Source Assembly**: `video_plan {mode:"produce", action:"start", assets:[...], genre:"podcast", goal, constraints:{target, ratio}}` — FRAME syncs streams, dedupes retakes, switches multi-cam angles cleanly on speaker turns when reconciled, detects chapters, and builds narrative order (`section:"chapters"`, `section:"sources"`, `section:"longform"`).
4. **Structure & Shot Variety**:
   - Prune tangents or reorder chapters with `constraints.chapters: {drop, order}`.
   - Alternate wide two-shots and speaker medium/close framings across consecutive cuts (`shot` / `punch` beats) so flat multi-clip segments do not trip `repetitive-framing`.
   - Enable `captions {speakerColors:true, speakerLabels:true}` when distinguishing rapid multi-speaker exchanges (`[S1]`, `[S2]` with turn-split caption pages), plus `jcut` / `lcut` audio overlaps and `lower_third` / `pull_quote` overlays.
5. **Dialogue & Loudness Finishing**:
   - Clean dialogue (`audio {eq:"dialogue", denoise, deess, comp:"medium", target:"podcast"}` -> `-16 LUFS`, `tp <= -1.0 dBTP`) with source-derived room-tone bed continuity (`video_inspect {what:"audio"}`).

## Required Validation
Run `video_inspect {what:"review"}` across speaker swaps and chapter cards, confirm active speakers stay cleanly framed away from `lower_third`/captions, and verify `-16 LUFS` target.

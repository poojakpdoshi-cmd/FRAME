---
name: quality-control
description: Execute FRAME's automated QA inspector and beat-aligned multimodal critique loop before final delivery.
---

# Quality Control & Multimodal Critique

## When & Why
Run before declaring any preview or final render complete. Technical signal pass alone (`ok: 1`) does NOT guarantee editorial polish, shot variety, or domain spelling accuracy.

## Two-Stage QA Protocol
### Stage 1: Signal & Editorial Inspector (`video_inspect {what:"qa"}`)
Pass `{what:"qa", file:"<mp4>", genre, goal, direction, glossary}` (or run inside `video_plan {mode:"produce"}` `inspect`/`correct` stages). Checks cover:
- **Audio/Sync/Signal**: integrated LUFS, true peak (`<= -1.0 dBTP`), A/V sync cross-correlation, black frames, freezes, `colour-mismatch` across cuts, `overexposed-source`.
- **Framing & Space**: `repetitive-framing` (grey Pearson correlation > `0.88` across cuts or `>= 70%` single shot scale), `unused-frame-space` (>35% empty headroom or long low-activity `quietRegions`), `presenter-check-skipped`.
- **Design & Typography**: `empty-hook-frame`, `type-too-small`, `flat-hierarchy` (head/body ratio < `1.6`), `template-repetition`, `design-system`, plus unified `tl.gfx` + `tl.scenes` collision & contrast checks.
- **Editorial & Accuracy**: `under-designed` (< floor of designed moments/min in product/informative genres), `product-not-demonstrated`, `cta-misplaced` (mid-video CTA), `weak-hook`, `no-music-bed`, `unverified-captions` (small whisper models), `likely-misrecognition` (fuzzy glossary mismatch emitting `op: "fix"`).

### Stage 2: Multimodal Frame Review & Critique (`what:"review"` -> `action:"critique"`)
1. Run `video_inspect {what:"review", width:640}` — renders `>= 540px` beat-aligned PNGs (hook, scene midpoints, cuts `+-0.3s`, end) + contact sheet + rubric.
2. Visually inspect the PNG frames against the 6-point rubric:
   `composition & framing variety | headroom / unused negative space | caption accuracy & placement | typography legibility & hierarchy | product interface clarity | colour consistency across cuts`.
3. Submit visual findings with concrete `fixOps` via `video_plan {mode:"produce", action:"critique", id, findings:[{code, class:"advisory"|"objective", at:[t0,t1], msg, fixOps:[...]}]}`.
4. Run `video_plan {mode:"produce", action:"resume", id, until:"final"}` — `correct()` applies, previews, verifies, or rolls back each `fixOp` automatically.

## Common Mistakes & Prohibitions
- **No unverified claims**: never declare an export publication-ready without checking decoded PNG frames and `quality.finalVerified`.
- **Never trust `whisper tiny|base|small` blindly**: verify domain nouns via `glossary` + `fix` ops.

## Required Validation
Zero remaining objective defects, resolved visual critique findings, verified `-14`/`-16 LUFS` audio with `<= -1.0 dBTP` peak, and generated `renders/<id>.provenance.json`.

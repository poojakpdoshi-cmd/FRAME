---
name: index
description: Route FRAME editing, creative direction, post-production, and genre workflows to the right executable skill.
---

# FRAME Skills Index

FRAME exposes **10 MCP tools**: `video_import`, `video_reference`, `video_transcribe`, `video_plan`, `video_edit`, `video_inspect`, `video_render`, `video_status`, `video_help`, `video_doctor`. Fetch on-demand references with `video_help {topic: "workflow"|"production"|"direction"|"design"|"motion"|"ops"|"anchors"|"presets"|"templates"|"sfx"|"icons"|"captions"|"scene"|"storyboard"}`.

## Core Pipeline
1. **Preflight & Assets** -> `frame-production`, `visual-asset-selection`
2. **Narrative & Directing** -> `creative-direction`, `visual-storytelling`
3. **Editing & Shots** -> `professional-video-editing`, `reference-based-editing`
4. **Typography, Motion & Compositing** -> `motion-graphics`, `typography-and-captions`, `advanced-compositing`
5. **Colour & Sound** -> `colour-grading`, `audio-post-production`
6. **QA & Efficiency** -> `quality-control`, `token-optimization`

## Genre Playbooks
| Genre | Skill | Default Pattern |
| --- | --- | --- |
| Technical explainer / reel | `informative-videos` | Hook first, 3+ designed visuals/min, clear presenter spacing |
| Software / UI walkthrough | `product-demo` | Captured genuine UI (`action:"capture"`), `media_focus` zooms, glossary ASR |
| Interview / multi-cam | `podcast` | Multi-source sync (`assets:[...]`), chapters, shot-ladder alternation, `-16 LUFS` |
| Long-form story / essay | `documentary` | Narrative spine, restrained `documentary` profile, chapter cards, music bed |
| Launch / conversion spot | `commercial` | Hook in `<2s`, proof + comparison, final-20% end-card CTA, `-14 LUFS` |
| Film / mood piece | `cinematic-editing` | Deliberate holds, `curves`/shot match, ambient stems, no caption clutter |
| Action / highlights | `sports-highlights` | Signal-peak briefs + OCR check, speed ramps, beat-synced risers/impacts |
| Creator / talking-head | `vlog` | Fast tightening, punch/reframe shot variety, keyword pops, ducked music |

## Universal Non-Negotiables
- Never leave product or informative reels as raw un-designed footage (`under-designed` / missing graphics).
- Never allow small unreviewed ASR models (`whisper` `tiny|base|small`) to publish proper nouns without `glossary` + `fix` ops.
- Always run `video_inspect {what:"review"}`, visually critique PNG frames against the 6-point rubric, submit `action:"critique"` `findings`, and let `correct()` verify before `until:"final"`.

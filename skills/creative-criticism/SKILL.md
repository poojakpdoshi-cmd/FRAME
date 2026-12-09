---
name: creative-criticism
description: Conduct rigorous multimodal visual/auditory review using video_inspect review PNGs, distinguish objective defects from valid restraint, and submit verified action:critique fixes.
---

# Professional Creative Criticism

## When & Why
Run on EVERY non-trivial production after `preview` and before `final`. Automated deterministic `qa` checks signal defects (`clipped-word`, `low-contrast-text`, `audio-out-of-sync`, `caption-flash`), NEVER aesthetic excellence (`"ok: 1"` only means 0 measured objective defects!). Visual review closes the creative gap.

## Professional Craft Rules
- **Judge the actual rendered PNG frames, never assume from plan JSON**: Request `video_inspect { what: "review" }` and inspect EVERY beat midpoint and cut boundary against six core criteria:
  1. *Composition & continuity*: Does each chosen frame serve attention, evidence and emotion? Ask whether a scale change improves the sequence; identical framing can be deliberate continuity, not a defect.
  2. *Subject headroom & negative space*: Are eyes placed on the upper third without chopped hair OR unintentional 40% empty wall above small heads? (Respect intentional wide negative space in minimal/cinematic pieces!)
  3. *Caption accuracy & placement*: Read spelled proper nouns/product names directly (`Stitch Skills` vs `Stitch Skins`) and confirm captions never sit across chins/eyes.
  4. *Typography hierarchy & legibility*: Does hero type separate clearly from body labels (`>= 1.6x`) with crisp mobile contrast (`>= 3:1` / `4.5:1`) and zero awkward mid-phrase wrap?
  5. *Product / UI clarity*: Can an actual human read interface labels on every product frame at phone viewing size without squinting?
  6. *Colour & tonal continuity*: Do cuts match skin luminance/white balance cleanly without blown paper-white highlight clipping?
- **Use genre-weighted diagnostics & structural checks**: `creativeCritique` weights criteria by genre (`product`, `informative`, `educational`, `cinematic`, `podcast`, `sports`) and elevates critical criteria (`visual storytelling`, `asset relevance`, `audio treatment`, etc.) to the top alongside editorial checks for `undifferentiated-sections`, `directed-beat-dropped`, `static-product-only`, `unemphasised-key-term`, `early-cta`, and `final` poster `thumbnailQa` (`lumaMean`, `contrastSpan`).
- **Respect intentional minimalism (`reviewRequired`)**: When deterministic advisories flag subjective choices (`under-designed`, `no-music-bed`, `repetitive-framing`, `unused-frame-space`, `template-repetition`, `empty-hook-frame`), treat them strictly as review prompts—keep calm minimal edits untouched if they serve the story, and ONLY fix genuine flaws.
- **Submit specific, verifiable `action: "critique"` findings**: Target concrete `[t0, t1]` ranges and executable `fixOps` so `correct()` compares rendered before/after previews objectively and rolls back regressions.

## Common Failure Patterns
- Treating `ok: 1` (zero objective defects) as permission to ship visually boring, unillustrated, or mis-captioned video.
- Blindly reacting to every advisory by piling on unmotivated zooms, random plates, and generic stock music on calm minimal explainers.
- Writing vague critiques (`"make it better"`) without timeline spans or actionable `fixOps` / direction revisions.

## Executable FRAME Operations
1. Render & extract beat/cut stills: `video_inspect { what: "review", width: 640 }`.
2. Inspect returned PNG frames visually + check measured diagnostics via `video_inspect { what: "qa", genre, goal }`.
3. Submit targeted fixes via `action: "critique"`:
   `video_plan { mode: "produce", action: "critique", id: "<prodId>", findings: [{ "code": "review-ui-scale", "class": "advisory", "at": [8.2, 12.0], "msg": "Repo card too small to read in portrait split; promote to zoomed focus", "fixOps": [...] }] }`.
4. For multi-beat structural/design changes, revise `direction` (`frame.direction/2`) and run `video_plan { mode: "produce", action: "revise", id, direction }`, then re-inspect before `until: "final"`.

## Expected Result & Verification
Report executed signal/layout checks and actual frame observations separately from complete motion/audio playback. Frame files on disk establish artifact provenance, not reviewer independence or human acceptance. Failed or unmeasured checks stay open. Self-review remains provisional.

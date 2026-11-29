# FRAME Phase 12 — Gap analysis and design/composition architecture

## 12.0 Gap analysis (Phase 11 head `a3a86bf`)
| Area | Before Phase 12 | Consequence |
|---|---|---|
| Opportunities → visuals | A supporting-visual opportunity could only become a full-frame b-roll cutaway. Motion-graphic opportunities fell back to the generic `stat` / `icons` gfx. | The presenter disappeared for every screenshot. Two spoken figures became one wrong stat card: "40 / minutes 12" for "from 40 minutes to 12 minutes". Spoken steps became an unordered icon row. |
| Composition engine | Rich scene primitives (panels, media, text, charts, diagrams, paths, keys, camera) and presets existed, but nothing in production chose them. | Capabilities reachable only by hand-written `scene` ops. |
| Plan compiler | `tl:` / `library:` references were resolved only at the top level of an op. The motion stage dropped `scene` items. | Scene specs could not carry timeline-anchored times or library assets. |
| Candidate selection | None. One fixed treatment per opportunity kind. | No comparison and no measured reason for a choice. |
| Design system | Style profiles existed, but each graphic picked its own. | No production-wide coherence. |
| Inspector | Geometry checks only (`diagnoseScenes`: safe area, collisions, clipping). | Text over busy footage, tiny screenshots, density and obstruction were invisible. |
| Library matching (Phase 11) | A capture matched on the product name alone. | The setup-screen capture was offered for a line about "the install button in the dashboard". |
| Renderer (pre-existing) | A plain `rect` ignored its `fill` and drew in its style colour (white). | Found by the new decoded-frame check. |

## Design (one shared record, no new agents or services)
```
Phase 11 understanding (segments, opportunities, need {describe, genuine, found})
  └─ designSystem(analysis, opportunities, genre, reference?)  → one profile + accent for the whole production
       evidence: interfaces discussed → technical palette; bright footage → light panels; cinematic → muted;
       every profile's text/panel pair is checked at WCAG ≥ 4.5:1; no purple/glass defaults
  └─ chooseTreatments(opportunities, analysis, design, {ratio, captions band, library, words, source, ranges})
       supporting-visual + found genuine asset → candidates, scored on measured geometry:
         media_card   floating rounded card (panel, label chip, contained media) placed clear of subject + captions
         media_split  designed panel with the screenshot large and the presenter's OWN footage (unaltered, in sync,
                      background untouched) in a card; only when a presenter is detected and the span is one retained range
         full-frame   contained cutaway over a blurred fill (always legible, hides the presenter)
         score = 0.6 × legibility (shown px / legible px) + 0.4 × subject visibility; best wins, the rest are alternatives
       motion-graphic: two spoken figures with one unit → comparison chart ("from … to" → before/after, result accented)
                       three or more spoken steps (first/then/next/finally) → connected diagram (column in 9:16)
                       a single figure keeps the existing stat graphic
       preserve / emphasis → nothing added
       density: ≤ 2 compositions per 10 s and ≥ 1.5 s of clean footage between two (essential needs exempt)
       fit: a composition is sized to end inside the edit or is declined with a reason
       missing genuine asset → no treatment; it stays an `ask` (input)
  └─ plan items (asset / graphic) with reasons, scores and alternatives in evidence → compilePlan (deep tl:/library:)
  └─ Inspector design checks (decoded frames of the preview) → verified corrections loop (Phase 7.4)
```

### Composition presets added
- `media_card`: an rrect panel (design-system gradient and a hairline stroke) holding a contained image or video and an optional label chip. It is placed with the preset placer's avoid regions: presenter, captions, safe area.
- `media_split`: a full-frame designed background with the primary medium (screenshot) and the secondary medium (the source footage at the same source time, `fit: cover`, rounded). It is stacked in portrait and side by side in landscape, keeping the caption band clear. The presenter's footage is shown as recorded. Nothing is keyed or segmented, so the "never change a presenter's background without authorization" rule holds. The background is unchanged; the frame around the footage is new.
- `dynamic_chart` now sits on its own panel, because type and bars must not depend on the footage behind them. This was found by the Inspector (see PROGRESS).

### Motion
Motion comes from the shared style-profile grammar (`P.enter`, `P.ease`, `P.exit`, beat-stepped reveals). Panels fade and settle, media scale in from 0.95, text reveals by line or word, chart bars draw after the title, and diagram nodes and edges build in reading order. One grammar per production follows from the one design profile. No new motion library was added. The Inspector flags excess motion (four or more layers travelling far, scaling or spinning at once).

### Inspector (12.8)
`packages/render/src/design-qa.ts`, run inside `inspect {what:"qa"}` and therefore inside every production's inspect/correct stages:

| Check | Class | Measurement |
|---|---|---|
| `low-contrast-text` | objective | **Decoded frames** of the rendered preview, at full output resolution. Three frames inside each composition's settled span. The text's estimated extent is cut into slices of about 2.5 em. In each slice the ground is the median luma and the glyph is the 0.2/99.8 percentile farthest from it. Takes the worst slice and the median frame; below 3:1 is a finding. |
| `unreadable-screenshot` | advisory | displayed width / source width < 45 % and < 700 px |
| `cropped-screenshot` | advisory | cover-fit image whose box aspect differs from the source |
| `composition-covers-subject` | advisory | layers over the analysed presenter box mapped through the crop. A split that re-shows the same footage is exempt. |
| `composition-density` | advisory | more than 2 compositions in 10 s, or under 0.8 s of clean footage between two |
| `text-too-fast` | advisory | more than 3.5 on-screen words per second |
| `excess-motion` | advisory | four or more layers with large travel, scale or rotation |
| `design-incoherent` | advisory | more than 2 accent fills across compositions |
| `missing-supporting-visual` | advisory | now counts compositions that show an image or another video, not only b-roll |
| safe area, collisions, clipping | objective | existing `diagnoseScenes`, unchanged |

## Interfaces
No new MCP tools; the surface stays at 10. Everything is reachable through `video_plan {mode:"produce"}`: the strategy carries `design`, plan items carry treatments and alternatives, and `section:"opportunities"`. Presets are reachable through `compile`/`scene`, and checks through `inspect {what:"qa"}`. TMEP compatibility names are unchanged.

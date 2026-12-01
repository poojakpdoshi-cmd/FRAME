---
name: font-pairing
description: Pair display, editorial serif, geometric sans, and monospace typefaces across hero headlines, UI labels, code tokens, and captions.
---

# Typography and Font Pairing

## When & Why
Apply when establishing a production's visual voice (`constraints.design.fonts` / `StyleProfile`) or styling captions and `VisualScene` compositions. Consistent, intentional typeface pairing separates premium editorial/product work from raw single-font templates.

## Professional Craft Rules
- **Two voices maximum per edit (plus mono for code/data)**: Pair 1 expressive display or editorial serif (`headFamily`: e.g. `display` or `serif`) for hero hooks/chapters with 1 clean legible sans (`regular`/`bold`) or `mono` for supporting body copy, timestamps, and metrics. Never exceed 3 font families (`typography-inconsistent`).
- **Match role semantics**:
  - `editorial` (`serif` + `regular`): authoritative commentary, interviews, documentaries, pull quotes.
  - `tech` (`bold` + `mono`): software workflows, developer tooling, terminal specs, metrics.
  - `bold` / `sports` (`display` + `bold`): high-impact cold opens, short-form reels, hero numbers.
  - `minimal` (`bold` + `regular`): bright daylight footage and understated modern explainers.
- **Portrait pixel floors**: Keep on-screen body/label type `>= 26 px` and titles `>= 48 px` (heroes `>= 86 px`) on `1080×1920` so text remains crisp on phone feeds (`type-too-small`).
- **Tracking & outline craft**: Open `tracking` slightly (`0.04–0.12`) on uppercase kickers/labels; tighten slightly (`-0.02..0`) on large `display` headlines; add thin `strokeWidth` (`3–6`) only when bare display type crosses high-frequency camera texture.

## Common Failure Patterns
- Mixing 4+ unrelated display fonts across scenes.
- Setting long multi-line paragraphs in all-caps heavy display weights.
- Tiny `14–18 px` footers rendered on vertical phone exports.

## Executable FRAME Operations
- Inspect available system/curated OFL families (`Inter`, `Montserrat`, `Bebas Neue`, `Fraunces`, `JetBrains Mono`) via `video_help { topic: "design", schema: true }` (`installedFonts`) or `video_doctor` (`ofl-fonts` diagnostic check).
- Override fonts globally via `constraints.brand.fonts: { head: "serif", body: "regular" }` or `constraints.design: { profile: "editorial" }` (persisted automatically inside `action: "approve"` house styles), or per beat via `style: { headFamily: "display", bodyFamily: "mono" }`.
- In custom `scene` styles: `{ id: "kicker", font: "mono", size: 28, tracking: 0.08, upper: true, color: "$accent" }`.

## Expected Result & Verification
Headlines carry distinct character from body labels while sharing visual rhythm across all scenes and captions. Verify zero `typography-inconsistent` or `type-too-small` findings via `video_inspect { what: "qa" }` and inspect serif/sans/mono contrast in `video_inspect { what: "review" }`.

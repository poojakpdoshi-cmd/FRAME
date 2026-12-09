---
name: motion-graphics
description: Author expressive typography, 17 story presets, vector icons, charts, and 2.5D Canvas scenes in FRAME.
---

# Motion Graphics

## When & Why
Use to communicate ideas visually through hierarchy, purposeful motion, diagrams, UI callouts, stats, and comparisons instead of static talking heads or repetitive lower-thirds.

## 17 Story Presets (`video_plan` intent / `frame.direction/2`)
- **Typography & Narrative**: `kinetic_title`, `keyword_pop` (`*accented*` inline markup), `chapter_card`, `pull_quote`, `lower_third`, `kinetic_list`, `end_card`.
- **Proof, Metrics & Structure**: `stat_counter`, `compare`, `dynamic_chart` (`bar|hbar|line|ring`), `animated_diagram`, `callout`.
- **Media & UI**: `ui_demo` (`zoom` variant + clicks/targets), `media_card`, `media_split`, `media_pip`, `media_focus` (`region` crop zoom).
- **6 Style Profiles (`STYLE_PROFILES`)**: `editorial`, `bold`, `minimal`, `documentary`, `sports`, `tech` — plus overrides `accent`, `panel`, `headFamily`, `bodyFamily`, `variant` (`plate|bare|band|fullscreen|zoom`), `rule` (`none|underline|bar`), `sizeTier` (`hero|headline|sub`), `textMotion` (`mask-rise|typewriter|pop-emph|highlight-sweep`).

## Custom `VisualScene` (`scene` op)
- **10 Layer Kinds**: `text` (`spans`, `*word*` accent markup, `tracking`, `upper`, `italic`, `strokeColor`/`strokeWidth`, `anim.by:'spoken'|'word'|'char'|'line'`, `anticipate`, `overshoot`), `rect`, `rrect`, `ellipse`, `polygon`, `image`/`video` (`fit`, `radius`, `crop`), `chart` (`textColor`, `mutedColor`), `icon` (`ICON_NAMES` vector SVG library), `path` (`morph`, `draw`, `motionPath`).
- **Camera & Depth**: `camera` keyframes with `cameraTarget: 'scene' | 'all'`, `depth` parallax, `mblur`, `focus` DoF, `groups` with `stagger` (`start|end|center|random`), `blend` modes, `reveal` wipes.
- **Legacy `gfx`**: ASS presets (`title`, `stat`, etc.) remain supported; prefer `VisualScene`/story presets for pixel-accurate layout and collision avoidance.

## Automatic graphics
Spoken figures, lists, keywords, calls to action and a supplied title become scene compositions automatically (`stat_counter`, `kinetic_list`, `keyword_pop`, `end_card`, `kinetic_title`; `video_help {topic:"presets"}` → `automatic`), in the production's style profile and clear of the subject and captions. Genre graphics policies still apply. A figure that is not a plain number ("about ten") or text that cannot be laid out keeps the flat legacy preset, and the reason is in the plan item's evidence (production) or `summary.legacyGfx` (quick edit). `video_plan {graphicsEngine:"legacy"}` keeps the flat presets; an explicit `op gfx` is never converted. Graphics-only alpha exports carry the automatic graphics as their legacy equivalents (reported in `notes`).

## Craft Standards & Prohibitions
- **Portraits need readable scale**: hero/title type `>= 80px` on 1080x1920 (`scale.hero >= 0.08`), head/body size ratio `>= 1.6x` (`flat-hierarchy` check), contrast `>= 3:1` (large) / `>= 4.5:1` (body).
- **Do not stamp one plate everywhere**: vary `variant` (`bare`, `band`, `plate`) and treatment across sections (`template-repetition` check).
- **Respect safe zones & presenter**: pass `avoid` (`presenterBox`) and `quiet` (`quietRegions`); verify returned `corrections` notes.

## Required Validation
Inspect `video_inspect {what:"review"}` scene midpoints visually to verify hierarchy, legibility, accent contrast, and zero caption/face overlap.

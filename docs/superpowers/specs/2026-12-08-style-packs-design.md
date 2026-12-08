# Style packs: teach FRAME many editing styles

Date: 2026-12-08. Status: approved approach (style packs); this document awaits the owner's approval.

## Why

FRAME exists so that any coding agent (Codex, Antigravity, ...) can produce a professional edit with few tokens, without depending on one premium model. On 2026-12-08 the owner compared two edits of the same footage (their "FRAME reel"):

- An ordinary Claude session's edit (`Desktop\FRAME reel\FRAME_Reel.mp4`, rated about 8/10). It used:
  - split screen, with a dark animated panel above the speaker, going full-face only for the hook, the joke and the reveal;
  - panels that act out the claim: a token meter filling, with/without bars, a strike-through "before → now", a social call-to-action card whose Save state flips;
  - chapter labels;
  - serif-italic emphasis in the captions, with highlight colours that carry meaning.
- The FRAME edit (rated about 5/10) used the same face shot for 62 s and small text cards repeating the spoken words.

FRAME already has prose guides for vlog, sports, podcast, commercial and documentary, and the agent followed them. The lesson is that **written advice is not enough. A style needs concrete, executable building blocks, measurable rules and a worked example.** The owner wants this for many styles, not only the explainer.

## Goals

- An agent picks a style ("vlog", "sports", ...) and gets that style's layout, graphics, captions, grade, sound and pacing, each set in one call. Its tokens go into story decisions, not layer coordinates.
- Each style is good enough that the owner rates its sample edit at least 7/10. Taste is judged by the owner, not by me.
- FRAME can check an edit against its style, using numbers it can measure, and report violations with a fix.

## Non-goals

- No new paid services or models. Everything runs locally on the existing engine (FFmpeg, canvas motion, existing analysis).
- No copying of a named creator's look, and no recreation of their brand.
- Not long-form YouTube structure in this pass: the first targets are vertical 9:16 reels and shorts. Landscape stays supported by the engine but is not tuned per style.

## Anti-goals (would count as failure even if it "works")

- Every video in a style looks identical. Packs constrain the look; content decisions (which beat gets a panel, what the panel shows) stay with the agent.
- Graphics that repeat the spoken words as text. Panels must show the claim: a number moving, a comparison, a before/after, a process.
- Graphics covering the speaker's face, or captions sitting on busy texture (the striped-sweater problem).
- A style that raises per-turn tool-description tokens much. The token goal (cut agent tokens by up to 45%) comes first: style details live in files the agent loads only when it picks that style.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| **A. Style packs**: data plus building blocks plus checks plus a worked example per style | More build work per style, but the agent gets concrete pieces cheaply and keeps creative control | **Chosen** |
| B. More prose skills only | Cheap. Proven insufficient: the vlog guide existed and the edit was still flat | Rejected |
| C. One-button automatic edit per style | Fewest tokens, but every video comes out the same and the agent cannot direct it | Rejected |

The owner picked A and asked me to use my own judgment for each style, then rate the samples.

## What exists today (build on it)

- **Graphic looks:** `packages/story/src/presets.ts`, `STYLE_PROFILES` (editorial, bold, minimal, documentary, sports, tech), each with palette, fonts, type scale, easing, stagger, beat and text motion.
- **Graphic presets** (`PRESET_KINDS`): lower_third, callout, ui_demo, animated_diagram, dynamic_chart, kinetic_title, media_split, media_pip, kinetic_list, keyword_pop, chapter_card, stat_counter, compare, end_card, compose.
- **Interface cards:** `packages/motion/src/kit.ts`, themable via `KitTheme`.
- **Timeline ops:** speed, ramp, music, pip, grade (exposure, contrast, temp, ..., lut, vignette), punch, frame/reframe, captions, sfx, scene (Visual Scene layers).
- **Analysis:** beat grid (`packages/media/src/sync.ts` `beatGrid`), restore, transcription with word times, face/subject framing, quiet regions.
- **Direction:** genres in `packages/story/src/director.ts` (informative, cinematic, sports, podcast, product, educational, generic), plus the skills router.

## Design

### 1. A style pack is one file plus its pieces

`styles/<id>/style.json` (schema `frame.style-pack/1`) holds:

- **identity:** id, name, one-line "use when", platforms.
- **look:** a `STYLE_PROFILES` entry or an override (palette, fonts, radius, motion), a caption style (font roles, case, position band, max words, highlight colours with their meanings), and a colour grade (grade op values or a LUT).
- **layout:** the layouts the style uses (for example `full`, `split-top-panel`, `pip`, `full-bleed-broll`), with rules for when to use each. Example rule: hook and punchline go full, explanation beats go split, at least one layout change every N seconds.
- **pacing:** target shot length range, maximum time without a visual change, the pause the tighten step leaves, hook length, and the end/CTA pattern.
- **sound:** music behaviour (bed level, ducking, cut to beat or not), the sfx vocabulary and its density, and loudness target.
- **transitions:** the allowed transitions and how often to use them.
- **components:** the panel and graphic builders this style uses (see 2).
- **checks:** measurable thresholds (see 4).

A short `styles/<id>/GUIDE.md` (about 1 page) explains the taste: what makes the style good, typical mistakes, and how to choose what goes in panels. It links the worked example.

### 2. New building blocks (shared, reusable across styles)

The comparison showed these are missing. Each is a function that expands to ordinary scene layers or timeline ops, like `kit.ts`:

- **Layout `split`:** the main video sits in a lower region (face-tracked crop), with a panel region above, and animated switches between `full` and `split`. Builder decides whether this extends `frame`/`pip` or is a new op.
- **Data panels that animate the claim:**
  - meter (value from → to),
  - comparison bars (A vs B),
  - before→after strike-through,
  - flow (A → B → C),
  - big-number count-up with label,
  - checklist with ticks or crosses,
  - timeline with markers.
- **Chapter label strip** ("01 THE COST").
- **Social CTA card:** comment, follow, save, with a state change.
- **Caption styles:** at least
  - clean sentence case with emphasis words in serif italic,
  - bold pop (the current one, fixed so it never sits on busy texture),
  - minimal lower-case,
  - sports impact.
- **Sports pieces:** a beat-locked speed ramp helper (fast → slow at the peak → fast, aligned to `beatGrid` within one frame), flash frame, whip transition, score/stat overlay.
- **Vlog pieces:**
  - J/L-cut helper (audio leads or trails by a set amount),
  - B-roll cutaway with a 3–5 s limit,
  - location/date lower-third,
  - gentle punch-in alternation.

### 3. The eight first styles, built one at a time in this order

1. **Story explainer:** split-screen panels as described in the comparison. The FRAME reel footage is the test.
2. **Clean talking head:** no panels, crisp captions, punch-in alternation, light sfx. The "simple edit".
3. **Daily vlog:** jump cuts, B-roll cutaways, J/L-cuts, warm grade, music bed, location lower-thirds.
4. **Cinematic/travel vlog:** music-led, beat-cut B-roll, film grade, minimal text, sound ambience.
5. **Sports/velocity:** beat-locked ramps, flash and whip transitions, impact captions, stat overlay, high-contrast grade.
6. **Podcast clip:** two-speaker or single-speaker framing, a strong hook pulled from the middle, word-level captions, speaker labels.
7. **Product/commercial:** clean grade, feature callouts, UI demo cards, end card with offer.
8. **Minimal aesthetic:** muted grade, lower-case captions, slow fades, no sfx clutter.

### 4. Checking an edit against its style

`frame inspect style` (reusing the existing review/QA path) measures the edit against the pack's thresholds:

- shot length distribution and longest stretch without a visual change;
- layout changes;
- caption position against faces and busy texture;
- graphics covering a face;
- ramp-to-beat alignment (sports);
- loudness.

For each violation it reports the number and a suggested op. This is how a cheaper agent knows it is not done yet.

### 5. How an agent uses it

`video_plan {..., style: "vlog"}` (or `frame style use vlog`) loads the pack. The strategy and production stages then take their defaults from it: pacing, caption op, grade, music, layout plan. The agent then decides content:

- which beats get panels;
- what each panel shows;
- which moments go full-face.

Only the chosen pack's guide is loaded, so other styles cost no tokens.

### 6. Proof per style

For each style:

1. Write the pack, the components it needs, the guide and the checks, with unit tests for the new components and checks.
2. Make a worked example and render a sample on real footage. The owner's FRAME reel footage covers talking-head styles. Other styles need suitable footage, sourced as described under "Open".
3. Look at the sample myself (contact sheet plus loudness plus the style check). Then the owner rates it.
   - At 7/10 or above, it is done.
   - Below 7/10, note the gaps and revise before the next style.

## Constraints

- Local only. No paid APIs. Never access D:.
- Disk: C: has about 3.3 GB free. Renders and temp files are cleaned up as each style finishes, and only the final sample per style is kept.
- Do not re-render finished videos without being asked. Samples are new work the owner asked for.
- Existing tests stay green (unit 503, e2e). Per-turn tool descriptions must not grow by more than about 50 tokens in total.
- Commits use the owner's identity and the co-author line. No merge without approval.

## Left to the builder

- Exact file layout inside `styles/`, and whether `look` reuses or extends `STYLE_PROFILES`.
- Whether `split` is a new op or an extension of `frame`/`pip`.
- Exact numeric thresholds per style. Start from the research values (vlog B-roll 3–5 s; sports ramps on the beat within 1 frame; short-form hook under 3 s) and tune them on the samples.
- Wiring into `video_plan` and the skills router.

## Calls made after the builder check (mine; the owner may overrule)

- **Build order follows available footage.** The styles that the owner's FRAME reel footage can test come first:
  1. story explainer,
  2. clean talking head,
  3. single-speaker podcast clip,
  4. minimal aesthetic.

  Vlog, travel, sports, product and two-speaker podcast follow once footage exists.
- **Benchmark for the story explainer.** The 8/10 Claude edit is analysed for measurable targets: panel coverage, layout-switch rhythm, caption placement. The sample re-uses the existing `frame-reel` cut (the story and cut points were fine) and rebuilds only the look: layout, panels, captions, grade.
- **Branching.** Start a new branch from the recovery branch tip (from `main` once PR #49 has merged), with one PR per style, so each style lands after its rating.
- **Revision budget.** A style that scores under 7/10 gets at most 2 revision rounds, each with a 540p preview before any full render. After that, I stop and ask the owner. Contact sheets come before full renders, to save disk and tokens.
- **Old prose guides.** The vlog, sports, podcast, commercial and documentary guides become short pointers to their style pack, so agents never get two sets of advice. `director.ts` genres stay, and each genre maps to a default pack.

## Footage for the other styles (decided by the owner, 2026-12-08)

The owner chose **free stock footage, asked for first**:

- For each style, I propose specific clips: source page, licence (one that allows editing and reuse, for example the Pexels or Pixabay licences), file size and total size.
- I download only after the owner says yes.
- Clips go in the style's project folder and are deleted, with approval, once the sample is rated.
- Keep within the disk budget. The 720p/1080p versions are enough, and nothing above 1080p is downloaded.

## Still open

- **Clip 2 of the FRAME reel: "decrease" or "increase"?** The explainer sample shows this claim in a panel. Until the owner confirms, the sample uses "decrease", as the current captions do.

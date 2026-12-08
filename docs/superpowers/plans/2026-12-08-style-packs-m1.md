# Style packs, milestone 1 (story explainer): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** FRAME gets a style-pack format, the shared building blocks the story-explainer style needs (split layout, data panels, serif-italic caption emphasis), a style check, and the first pack, `story-explainer`, proven by a sample edit of the owner's FRAME reel.

**Architecture:**
- **Split layout:** a new `layout` timeline op records full/split windows on the timeline and shifts the main clips' picture down with ordinary clip `fx` keyframes. The renderer does not change.
- **Panels:** builders in `packages/motion/src/panels.ts` expand to plain Visual Scene layers, like `kit.ts`.
- **Style pack:** a JSON file under `styles/<id>/`, loaded and validated by `packages/story/src/style-pack.ts`. Its look turns into ordinary `captions` / `color` / `loudness` ops.
- **Style check:** `packages/render/src/style-qa.ts` measures a timeline against the pack, exposed as `inspect {what:"style"}`.

**Tech Stack:** TypeScript on Node (type-stripping, no build step), `node:test`, FFmpeg, and the existing schema helpers (`obj`/`num`/`str`/... from `packages/core/src/index.ts`).

**Spec:** `docs/superpowers/specs/2026-12-08-style-packs-design.md`

**Not in this milestone:**
- **The `video_plan {style}` parameter and the default pack per genre:** these come in milestone 2, with the second pack, when there is something to choose between.
- **Turning the old vlog/sports/podcast guides into pointers:** each one changes when its pack lands.

## Global Constraints

- Local only, no paid APIs, never access D:.
- C: has about 3.3 GB free. Previews are 540p, and only the final sample render is kept. Delete scratch renders after each task.
- Existing tests stay green: `npx tsc --noEmit -p .`, `npm test` (503), `npm run test:e2e`.
- Per-turn tool-description tokens grow by at most about 50 in total. Measure with `node bench/token-bench.ts`, then `git checkout bench/results/latest.json`.
- Style details load only when an agent asks for that style. Nothing per style goes into tool descriptions.
- Commits: `git -c user.name=poojakpdoshi-cmd -c user.email=poojakpdoshi@gmail.com commit`, with the message ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Branch `feat/style-packs`. No push or merge without the owner's approval.
- Panels must show the claim (a number moving, a comparison, a before/after, a process), never repeat the spoken words as text.
- Graphics never cover the speaker's face. Captions never sit on busy texture (the striped sweater).

## Review Focus

1. **A layout window that starts mid-clip, spans several clips or ends inside a clip:** the picture shift is continuous across cuts, with no jump at clip boundaries. Tested in Task 1.
2. **`layout` on a clip that already has `fx` (an earlier kf or mask):** the existing effects survive. Re-running `layout` replaces only the keyframes `layout` added. Tested in Task 1.
3. **A panel label longer than its box:** text shrinks to fit down to a floor, then fails validation with the needed size. It never clips silently. Tested in Task 3.
4. **The serif-italic font missing (Linux CI):** caption emphasis falls back to the non-italic serif, then to the caption font, and the render does not fail. Tested in Task 2.
5. **Unknown style id, malformed `style.json`, or a timeline with no layout and no captions:** the loader throws `E_INPUT` naming the available packs. The check returns findings and does not crash. Tested in Tasks 4–5.

---

### Task 1: `layout` timeline op (full / split windows)

**Files:**
- Modify: `packages/core/src/timeline.ts`. Add to `Timeline`: `layout?: LayoutWindow[]`, with `export interface LayoutWindow { at: number; until: number; kind: 'split'; shift: number; ease: number }`.
- Modify: `packages/core/src/ops.ts`. Add the schema entry next to `splitscreen` (line ~196) and a `case 'layout'` next to `case 'splitscreen'`.
- Test: `packages/core/test/layout-op.test.ts`, `tests/layout-split.test.ts` (e2e render).

**Interfaces:**
- Produces:
  - op `{ op:'layout', kind:'split'|'full', at:number, until:number, shift?:number /*default 0.25, 0.1–0.4*/, ease?:number /*default 0.3, 0–1*/ }`;
  - `tl.layout` (sorted, non-overlapping; `kind:'full'` removes or trims windows in its range);
  - on each overlapping main clip, one `fx` entry `{ type:'kf', tag:'layout', keys }`.

  Its key `y` is the frame-fraction offset, the same meaning as in `pip`. It is 0 outside windows and ramps to `shift` over `ease` s (`e:'io'`) at window edges. Times are clip-local (account for `speed`).

- [ ] **Step 1: Write the failing unit tests** (`layout-op.test.ts`), building a timeline with 3 clips of 4 s each via the existing ops test helpers:
  - `split window inside one clip`: `layout split at 1 until 3` → `tl.layout` deep-equals `[{at:1,until:3,kind:'split',shift:0.25,ease:0.3}]`. Clip c1 has one kf tagged `layout` with keys at t 1 (y 0), 1.3 (y 0.25), 2.7 (y 0.25), 3 (y 0).
  - `window spanning clips`: `layout split at 2 until 10`. c1's kf ends at local t 4 with y 0.25. c2's starts at local t 0 with y 0.25. c3's ramps down to 0 at local t 2.
  - `existing fx survive`: c2 has `fx kf` keys from an earlier `fx` op. After `layout`, that entry is unchanged and exactly one `tag:'layout'` entry exists. Running `layout` again still leaves exactly one.
  - `full removes`: split 0–12, then `layout full at 4 until 8` → `tl.layout` has windows [0,4] and [8,12].
  - `validation`: `shift: 0.6` → `E_INPUT`; `until <= at` → `E_INPUT`.
- [ ] **Step 2: Run** `node --test packages/core/test/layout-op.test.ts`. Expected: FAIL (unknown op `layout`).
- [ ] **Step 3: Implement the schema and `case 'layout'` in `ops.ts`.** Store windows, merge them, then rebuild every clip's `tag:'layout'` kf from `tl.layout` (drop old tagged entries first, so re-runs are idempotent). If the `Effect` kf type has no `tag`, add `tag?: string` to it in `timeline.ts`. Renderers ignore it.
- [ ] **Step 4: Run** the unit test. Expected: PASS.
- [ ] **Step 5: Write the e2e test** `tests/layout-split.test.ts`. Use the synthetic-media pattern already in `tests/` (look at `visual-scene.test.ts`):
  - Make a 2 s 9:16 bright test clip.
  - Set `bg` to `#000000`, apply `layout split at 0 until 2 shift 0.25`, and render a 270x480 preview.
  - Grab the frame at 1.0 s and assert that the mean luma of rows 0–100 is < 20 and of rows 240–400 is > 100.
- [ ] **Step 6: Run** `node --test tests/layout-split.test.ts`. Expected: PASS. If the top is not black, read `packages/render/src/effects.ts` (`transforms`, line ~131) to see how a clip kf `y` is applied, and fix the op's key meaning. Do not change the renderer.
- [ ] **Step 7: Commit** with the message `Layout op: split-screen windows that slide the speaker down for a panel`.

### Task 2: Serif-italic caption emphasis

**Files:**
- Modify: `packages/motion/src/fonts.ts`:
  - add to `FONT_STACKS`: `'serif-italic': ['Fraunces Italic', 'Playfair Display Italic', 'Georgia Italic', 'Palatino Linotype Italic', 'Cambria Italic', 'Times New Roman Italic', 'DejaVu Serif Italic']`;
  - `resolveFont` searches italic faces when the role or name ends in `italic`, and otherwise behaves as today;
  - if nothing in the italic stack resolves, fall back to `resolveFont('serif')`.
- Modify: `packages/core/src/timeline.ts`. In `Captions`, add `emphasisFont?: string` (canvas engine: font role for emphasis words).
- Modify: `packages/core/src/ops.ts`. Add `'emphasisFont'` to the `captions` key list (line ~825) and to the captions op schema.
- Modify: `packages/motion/src/captions.ts`. Emphasis words (and the active highlighted word, when `highlight` is `color`) use `emphasisFont` when set. Measure them with that font, so wrapping stays correct.
- Test: `packages/motion/test/captions-emphasis-font.test.ts`.

**Interfaces:**
- Produces: captions op field `emphasisFont` (any `FONT_STACKS` role or font name), and font role `serif-italic`.

- [ ] **Step 1: Write the failing tests:**
  - `serif-italic resolves to an italic face or a serif fallback`: `resolveFont('serif-italic').name` is non-empty. If `fontIndex()` has any italic serif face, the result's name matches `/italic/i`.
  - `captionLayout uses emphasisFont for emphasis words`: build a caption page with `emphasisWords:['FRAME']` and `emphasisFont:'serif-italic'`. The layout entry for `FRAME` carries the resolved serif-italic font, and the other words carry the caption font.
  - `missing emphasisFont role falls back`: `emphasisFont:'NoSuchFont Italic'` → no throw, and the word's font equals the serif fallback or the caption font.
- [ ] **Step 2: Run** `node --test packages/motion/test/captions-emphasis-font.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the font stack, the resolver change, the field and the caption layout use.
- [ ] **Step 4: Run** the new test and `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** with the message `Captions: serif-italic emphasis font`.

### Task 3: Data panels (`panels.ts`)

**Files:**
- Create: `packages/motion/src/panels.ts`
- Test: `packages/motion/test/panels.test.ts`

**Interfaces:**
- Consumes: `KitTheme`, `KitBox`, `KitKey`, `KitLayer`, `kitStyles`, `uiText`, `pop`, `fadeIn`, `rise`, `seq` from `kit.ts`.
- Produces. All return `KitLayer[]`; `box` is in frame fractions; times are scene-local seconds; ids are prefixed with `id`:
  - `panelBackdrop(id, box, t, keys?)`: a full-width dark card filling the split area (default box `{x:0.5,y:0.25,w:1,h:0.5}`), with a subtle grid line pattern.
  - `chapterStrip(id, box, n: number, label: string, t, at = 0)`: "01 THE COST" with a progress line.
  - `meter(id, box, o: { label: string; from: number; to: number; unit?: string; at: number; dur: number; max?: number; segments?: number }, t)`: big number counting from → to, plus a segmented bar filling. Segments past 70% use the `danger` colour.
  - `compareBars(id, box, rows: { label: string; value: number; tone?: KitTone }[], o: { at: number; stagger?: number; max?: number; suffix?: string }, t)`: horizontal bars growing in.
  - `beforeAfter(id, box, before: string, after: string, o: { at: number; strikeAt: number; afterAt: number }, t)`: the before line is struck through, then the after line pops in.
  - `flow(id, box, steps: string[], o: { at: number; stagger?: number; focus?: number }, t)`: nodes joined by arrows, with the `focus` node in the accent colour.
  - `countUp(id, box, o: { value: number; label: string; at: number; dur?: number; prefix?: string; suffix?: string; chips?: string[] }, t)`: a big number plus up to 6 chips.
  - `checklist(id, box, items: { label: string; ok: boolean; at: number }[], t)`: a tick or cross per row.
  - `socialCta(id, box, o: { brand: string; tagline: string; comment: string; saveAt: number; at: number }, t)`: comment field, Following and Save buttons. Save flips to "Saved" at `saveAt`.
- Count-ups are made from stepped text layers (one per displayed value, each visible for its step), capped at 12 steps. That way they validate as an ordinary scene.

- [ ] **Step 1: Write the failing tests.** Use `theme` from `kit.test.ts`.
  - `every panel validates as a scene`: for each builder with typical args, `visualSceneSchema.parse({v:1, at:0, duration:6, ratio:'9:16', styles: kitStyles(theme), layers})` is ok, and `layers.length <= 32`.
  - `meter counts from → to`: `meter(..., {label:'token usage', from:11, to:56, unit:'%', at:0.2, dur:1.5}, theme)` contains text layers whose texts include `'11%'` and `'56%'`. The last one is visible at t 1.7 and the first is hidden by then.
  - `compareBars widths follow values`: rows 100 and 64 → the second bar's final key width is 0.64 × the first's (±0.01).
  - `long label never clips`: `compareBars` with a 60-character label either fits (the validator is ok) or throws `E_INPUT` whose message includes the needed size.
  - `socialCta flips Save`: a layer whose text is `'Saved'` has opacity 0 before `saveAt` and 1 after `saveAt + 0.3`.
- [ ] **Step 2: Run** `node --test packages/motion/test/panels.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `panels.ts` with the signatures above. Before returning, fit the text with the same measured-text helper `presets.ts` uses (`wrapMeasuredText`) and shrink the font to a floor of 70% of its default size.
- [ ] **Step 4: Run** the test and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Motion: data panels that act out a claim (meter, bars, before/after, flow, count-up, checklist, CTA)`.

### Task 4: Style pack format, loader and the `story-explainer` pack

**Files:**
- Create: `packages/story/src/style-pack.ts`
- Create: `styles/story-explainer/style.json`, `styles/story-explainer/GUIDE.md` (at most about 60 lines: taste, panel choice rules, typical mistakes, link to the worked example)
- Modify: `packages/story/src/index.ts` (or the package's export barrel, if there is one) to export the loader.
- Test: `packages/story/test/style-pack.test.ts`

**Interfaces:**
- Produces:
  - `STYLE_PACK_SCHEMA = 'frame.style-pack/1'`;
  - `interface StylePack` (shape below);
  - `listStylePacks(root?: string): { id: string; name: string; use: string }[]`;
  - `loadStylePack(id: string, root?: string): StylePack` (throws `FrameError('E_INPUT', ...)` naming the available ids);
  - `stylePackOps(p: StylePack): Record<string, unknown>[]` (a `captions` op, a `color` op if `look.grade`, a `loudness` op).

  `root` defaults to the repo's `styles/` (resolve it relative to this file).
- `StylePack` fields:
  - `schema`, `id`, `name`, `use`;
  - `look: { theme: KitTheme; captions: <captions op fields>; grade?: <color op fields> }`;
  - `layout: { hookFull: [number, number] /*min,max s full-face at start*/; splitShare: [number, number] /*fraction of duration in split*/; maxSplitRun: number; fullFor: string[] /*beat kinds kept full: hook, punchline, reveal*/ }`;
  - `pacing: { maxStatic: number /*s without a visual change*/; shot: [number, number] }`;
  - `sound: { lufs: number; sfx: string[]; maxSfxPerMin: number }`;
  - `checks: { captionBand: [number, number] /*allowed caption y in split*/ }`.

  Validate the whole file with the core schema helpers.
- `story-explainer` values (my calls, measured against the 8/10 reference edit):
  - theme:
    - surface `#121722`, ink `#E8ECF3`, muted `#8A93A6`, line `#1F2633`;
    - accent `#4C8DFF`, danger `#FF4D4D`, ok `#2BD576`;
    - fonts `{ui:'regular', strong:'semibold', mono:'mono'}`, radius 22.
  - captions:
    - `engine:'canvas'`, `motion:'rise'`, `highlight:'color'`;
    - `upper:false`, `maxWords:3`, `font:'semibold'`, `emphasisFont:'serif-italic'`;
    - `stroke:0`, `shadow:true`, `color:'#FFFFFF'`, `accent:'#4C8DFF'`, `y:0.5`.
  - grade: subtle (contrast ≤ +6%, saturation ≤ +6%, slight warmth), with values inside the `color` op schema's ranges.
  - layout: `hookFull:[2,5]`, `splitShare:[0.55,0.85]`, `maxSplitRun:14`, `fullFor:['hook','punchline','reveal']`.
  - pacing: `maxStatic:4`, `shot:[1.5,6]`.
  - sound: `lufs:-14`, `sfx:['pop','swoosh','whoosh','ding','chime','click']`, `maxSfxPerMin:14`.
  - checks: `captionBand:[0.45,0.56]`.

- [ ] **Step 1: Write the failing tests:**
  - `loads story-explainer`: `loadStylePack('story-explainer').look.captions.emphasisFont === 'serif-italic'`.
  - `list`: `listStylePacks()` includes `story-explainer`.
  - `unknown id`: `loadStylePack('nope')` throws an error with `code === 'E_INPUT'` and a message containing `story-explainer`.
  - `malformed`: a temp root with `bad/style.json` = `{"schema":"frame.style-pack/1"}` → `E_INPUT`.
  - `ops apply`: `stylePackOps(pack)` applied to a fresh timeline via the ops applier gives `tl.captions.engine === 'canvas'` and `tl.captions.emphasisFont === 'serif-italic'`.
- [ ] **Step 2: Run** `node --test packages/story/test/style-pack.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the loader and write the two pack files.
- [ ] **Step 4: Run** the test and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `Style packs: format, loader and the story-explainer pack`.

### Task 5: Style check (`inspect {what:"style"}`)

**Files:**
- Create: `packages/render/src/style-qa.ts`
- Modify:
  - `packages/engine/src/api.ts`: an inspect branch for `what === 'style'`, reading `inp.style` (the pack id) and an optional rendered file, for loudness;
  - `packages/mcp/src/tools.ts`: add `style: str().optional()` to the inspect schema. Do not add description text;
  - `packages/cli/src/main.ts`: `frame inspect style --style <id> [--file <mp4>]`, following how `review` is wired.
- Test: `packages/render/test/style-qa.test.ts`

**Interfaces:**
- Consumes: `StylePack` (Task 4), `tl.layout` (Task 1), the timeline's clips, scenes and gfx, `tl.captions`, `tl.sfx`.
- Produces: `styleCheck(tl: Timeline, pack: StylePack, o?: { lufs?: number }): { ok: boolean; findings: { rule: string; value: number; limit: number | [number, number]; at?: number; fix: string }[] }`.
- Rules, all measured on the timeline:
  - `hook-full`: full-face time at the start must be within `hookFull`.
  - `split-share`: the split fraction of the duration must be within `splitShare`.
  - `split-run`: no single split window longer than `maxSplitRun`.
  - `static`: the longest gap with no visual change must be ≤ `maxStatic`. A visual change is a clip start, a layout edge, a scene or graphic start, or a punch/zoom start.
  - `split-without-panel`: any split second not covered by a scene layer whose top sits at y ≤ 0.05 (i.e. a backdrop). Report its time.
  - `caption-band`: the caption `y` (or a `ranges` y) during split must be inside `captionBand`.
  - `sfx-density`: sfx per minute must be ≤ `maxSfxPerMin`.
  - `loudness`: only when `o.lufs` is given, |lufs − pack.sound.lufs| ≤ 1.

  Each finding's `fix` names a concrete op (e.g. `layout split at 31.2 until 38.9`).

- [ ] **Step 1: Write the failing tests** with synthetic timelines built through ops:
  - `clean explainer passes`: a hook full for 3 s, split windows covering 70% with backdrop scenes, caption y 0.5, and a change every ≤ 3 s → `ok === true`, `findings` empty.
  - `static stretch flagged`: one 9 s stretch with no change → a `static` finding with `value` 9 and `at` at the stretch start.
  - `split without panel flagged`: a split window with no backdrop → `split-without-panel`.
  - `caption on the sweater flagged`: caption y 0.8 during split → `caption-band`.
  - `bare timeline`: no layout, no captions → no throw, and it includes `split-share` (value 0).
- [ ] **Step 2: Run** `node --test packages/render/test/style-qa.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `style-qa.ts`, then wire the api, MCP schema and CLI.
- [ ] **Step 4: Run** the new test, `npx tsc --noEmit -p .` and `npm test`. Expected: PASS.
- [ ] **Step 5: Token budget check.** Run `node bench/token-bench.ts`, compare the static-context tokens with 5,358, then `git checkout bench/results/latest.json`. Expected: an increase of ≤ 50.
- [ ] **Step 6: Commit** with the message `Style check: measure an edit against its style pack`.

### Task 6: Skill pointers

**Files:**
- Modify:
  - `skills/directing-an-edit/SKILL.md`: a short section "Style packs" covering `styles/<id>/GUIDE.md`, `stylePackOps`, `inspect {what:"style"}`, and the rule "show the claim, don't repeat the words";
  - `skills/informative-videos/SKILL.md`: one line pointing talking-head explainers to `story-explainer`.

- [ ] **Step 1: Write** both edits (≤ 15 lines in total).
- [ ] **Step 2: Run** `npm test`. Expected: PASS. Some tests count or lint skills.
- [ ] **Step 3: Commit** with the message `Skills: point explainers to the story-explainer style pack`.

### Task 7: Worked example: the FRAME reel as a story explainer

**Files:**
- Create:
  - `examples/story-explainer/build.ts`: writes `ops.json` for a project, taking the project path as an argument. Footage stays outside the repo;
  - `examples/story-explainer/DIRECTING.md`: the beat table below, what the check reported, and the owner's rating.
- Project: `C:\Users\Poojak Doshi\Documents\Codex\2026-11-14\files-pasted-by-the-user-tmep\outputs\frame-recovery\frame-reel`. Keep its cut (clips c1–c8 and the `fix` ops). Remove the old look: scenes `scene42`–`scene49` and `s50`–`s54`, and the sfx added by `edit-4-scenes.json`. Use `frame` CLI ops; look at the project's `edit-*.json` and the timeline before removing anything.

**Beat table (my creative calls; edit times are from the current cut, adjust to word times with `inspect speech`):**

| Edit time | Beat | Layout | Panel |
|---|---|---|---|
| 0–4.7 | Hook: "2 major problems with Claude Code" | full | Lower title only, serif italic "Two major problems." |
| 6.5–11.8 | Problem 1: token usage | split | `chapterStrip` 01 THE COST, `meter` token usage 11% → 56% |
| 11.8–21.5 | Problem 2: only Claude edits well | split | 02 THE LOCK-IN, `compareBars` Claude Code 92 / Antigravity 18 / Codex 22 |
| 21.5–28.3 | Tried Antigravity/Codex → trash | split | `checklist` captions ✗, motion graphics ✗, sound design ✗, colour ✗ |
| 28.3–33.3 | Zoom joke and "just to challenge" | full | none (punch kept) |
| 33.3–38.9 | FRAME reveal | full, then split from 35.5 | Title card at the top band, then `flow` "Your agent → FRAME → Pro edit" |
| 38.9–45.6 | −36% tokens | split | 03 THE FIX, `compareBars` Without FRAME 100 / With FRAME 64, label "up to −36%" |
| 45.6–53.7 | 39 skills; Codex/Antigravity can edit | split | `countUp` 39 total skills + chips cuts, captions, audio, colour, motion, restore |
| 53.7–57.6 | Not only Claude any more | split | `beforeAfter` "Claude Code only" → "Antigravity + FRAME" |
| 57.6–62.5 | CTA | split | `socialCta` Comment "FRAME", Save flips at the "save" word |

Sfx: a pop on each panel entrance, a whoosh on layout switches, a ding on the 36% and 39 reveals, a click on Save. The pack's density limit applies.

- [ ] **Step 1: Write** `build.ts`: `stylePackOps`, the layout windows, one scene per beat (a `panelBackdrop` plus the beat's panel, all under y ≤ 0.5), and the sfx.
- [ ] **Step 2: Apply** the ops to the project. Run `frame inspect style --style story-explainer`. Fix the build until `ok` (or until each remaining finding is a reasoned exception written into DIRECTING.md).
- [ ] **Step 3: Render** a 540p preview and make a contact sheet every 2 s (as in the comparison). Look at it against the reference sheet. Checks:
  - no face covered;
  - captions on the seam, not the sweater;
  - each panel readable at phone size;
  - a layout change at least every 14 s.
  - Revise at most 2 rounds.
- [ ] **Step 4: Render** the final at high quality to `renders/story-explainer.mp4`. Measure loudness (target −14 ±1). Run `inspect style --file`. Delete the preview renders.
- [ ] **Step 5: Copy** the final to `C:\Users\Poojak Doshi\Desktop\FRAME reel\FRAME-reel-story-explainer.mp4`, then show the owner the contact sheet and the file for rating.
- [ ] **Step 6: Record** the rating in `DIRECTING.md`, then commit `build.ts` and `DIRECTING.md` with the message `Worked example: the FRAME reel as a story explainer`.
  - At 7/10 or above, milestone 1 is done.
  - Below that, list the gaps and stop for the owner.

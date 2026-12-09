# FRAME: Recovery and Creative-Direction Report (2026-12-05)

Branch `recovery/phase-20-lost-work`. It exists only locally: not pushed, not merged. The work described in sections 3–4 is uncommitted on top of the two recovery commits.

## 1. Recovery

| What | Result |
|---|---|
| Commit `0d8f180` ("phase-20: … real-footage creative validation"), lost from the deleted workspace | Rebuilt as **`bb7d03d`** by replaying the agent edit logs. 29 files, +2414/−296: identical stats to the original. |
| Uncommitted Dec 3 creative-recovery work (Codex session) | Rebuilt as **`a36b685`** from the session's patches. 21 tracked files (+192/−92, exact) plus 7 new files. |
| Backup | `outputs/frame-recovery/recovery-phase-20-lost-work.bundle` (git bundle of both commits) |
| Verification at recovery time | Typecheck clean; unit tests 479/479 |

**Not recoverable:**
- Codex's render outputs and evidence JSON (`renders/creative-recovery/…`).
- The deleted workspace folder itself.

The cause of the deletion is unknown. The folder's last change was Dec 4 14:41, no agent log contains the command, and nothing is in the Recycle Bin.

**Left untouched:**
- Tracked binaries shown as deleted in the main checkout (`coast.png`, `contact-sheet.png`, `trial-visual-only.mp4`). They are still in git and can be restored with `git checkout`.
- Recycle-Bin items from the Dec 4 cleanup.

## 2. Why the failures survived hundreds of passing tests

1. **Decisions came from lookup tables, not the footage.**
   - Genre rows set zooms per minute, punch-alternation on jump cuts, a "pop" sound on every graphic, and captions on.
   - Six style profiles and template presets supplied the look.
2. **QA rewarded decoration.**
   - `static-stretch`, `repetitive-framing` and `unused-frame-space` came with auto-fixes (punch-ins, alternating zoom, crops into headroom).
   - The correction loop accepted a fix when its finding disappeared. Any added motion clears these findings, so the loop was circular.
3. **Legibility thresholds were in pixels and far too lenient.**
   - 26 px passed for text. That is 9.4 pt on a phone, below the 11 pt minimum for readable text.
   - A desktop UI was only an objective defect below an estimated 12 px glyph, about 4 pt.
   - The shrunken AgentProof dashboard therefore passed.
4. **Craft problems were classed as "subjective advisory" and never blocked.** "Zero objective defects" was then reported as success.
5. **A rendering defect no test measured.** Every ASS graphic was drawn with its colour range compressed twice: `#000000` came out as RGB 16 and `#FFFFFF` as 235. That cost all cards, plates, masks and white type about 14% of their contrast, and left a visible seam against true-black footage.
6. **The judgment lived outside the system.** Review sampled midpoints, and no written method told an agent what to look for.

## 3. What changed

### Measured defects, now fixed or caught

- **Graphics colour range** (`packages/motion/src/ass.ts`):
  - ASS is now written with `YCbCr Matrix: None`.
  - Measured in a full FRAME render: black graphic 16 → **0**, white 235 → **255**, footage unchanged.
  - Both graphics paths were checked (ASS rects and canvas-rasterized layers).
  - Regression test `packages/render/test/graphics-range.test.ts` fails on the old header and passes on the fix.
- **Phone-scale legibility** (new `packages/render/src/legibility.ts`, used by `design-qa.ts`):
  - Every size is converted to points on the phone it is watched on: 390 pt across for portrait, 844 pt for landscape.
  - `type-too-small` is objective below 9 pt and advisory below 11 pt, for every aspect ratio.
  - `unreadable-screenshot` estimates the UI's body text in points (`uiPt`) and states the crop width that would make it readable.
    - It is objective when held at least 1.5 s below 9 pt; shorter glimpses stay advisory.
    - Video layers known to be screen recordings are now checked too (`api.ts` passes `screen`).

### Restraint by default

- **Decorative fixes are proposals, not auto-applied** (`production.ts`).
  - Applies to `static-stretch`, `repetitive-framing`, `unused-frame-space`, and any review-required or subjective code.
  - These appear in `creative` with verdict `proposed`, their ops, and the reason.
  - `static-stretch` now says that a held shot is right when the delivery carries it.
- **Sound effects are opt-in** (`director.ts`). No genre gets a stock "pop" by default; `sfx: true` enables it, on graphic entrances only.

### Craft tools agents can direct with

- **Phrase-aware caption pages and lines** (`captions.ts`):
  - Pages never end on leaning words ("into", "and", "could"…).
  - Names and authored emphasis phrases ("Kyber Galaxy") are never split.
  - Numbers stay with their units.
- **Per-section caption control:**
  - `captions { y, stroke, shadow, tracking, ranges: [{ from, to, color, accent, y, stroke, shadow }] }`.
  - Example: dark ink on a light wall, then white below an insert.
  - The scene validator's caption-overlap check follows the ranges (`scene.ts`).
- **`frame { flip }`** un-mirrors front-camera footage, for example a shirt print reading backwards.
- **Font stacks** now resolve editorial roles (grotesk, news-condensed, humanist, didone, titling, slab, semibold) to real installed families instead of falling back to Impact or Arial Black.

### The method, written down for other agents

- **New skill `skills/directing-an-edit/SKILL.md`**, marked "start here" in `skills/INDEX.md` and listed in `manifest.json`. It sets out the loop:
  1. understand
  2. decide what not to do
  3. one design system
  4. type in the frame's own space
  5. inserts and other people's footage
  6. interfaces
  7. sound
  8. inspect at phone size
  9. critique and revise

  It closes with the mistakes that real renders exposed.
- **`skills/professional-video-editing`** no longer orders jump-cut zoom alternation or treats headroom as waste. Those rules contradicted the method.
- **Worked example `eval/directed/nvidia.ts`:** a complete agent-directed edit through the public API, with every decision commented with its reason.

## 4. Evidence from the one directed edit (NVIDIA × SpaceX, two preview renders)

The first render was inspected frame by frame. These faults were found, and each one led to a general change:
- **Tiny keynote subject.** Fixed in the edit with a motivated 1.7× crop that puts the rack and presenter at full frame height.
- **Caption pages splitting "Kyber | Galaxy" and ending on "into"/"and".** Fixed with phrase-aware pagination.
- **Header and captions in the same weight.** Fixed with a condensed headline, a rust kicker and a size ladder.
- **30 px kicker (about 11 pt).** Raised to 38 px.
- **Mirrored shirt print.** Fixed with `flip`.
- **A dropped header that stayed on screen.** Scene ops replace by id but never delete; this is documented with `remove`.
- **A black-mask seam.** Led to the colour-range fix.

The second render confirmed every fix except the last two. The seam was then fixed at its root in the renderer.

The edit was stopped before a final render at the user's request, because a finished reel (`Kyber_Galaxy_Reel.mp4`) already existed.

## 5. Unresolved, stated plainly

- **QA still cannot judge taste.** It measures legibility, contrast, collisions, timing and audio. Whether an edit is good still needs a reviewer to look at frames, as the skill instructs.
- **The UI-text model is an estimate.** It assumes about 14 logical px for desktop body text and 17 pt for phone UI. Unusual UIs will be misjudged in either direction.
- **Screen-recording video layers are checked only when the asset library knows them** (kind `screen-recording` or provenance `screen-capture`).
- **No phone-scale review sheet is produced automatically.** The skill describes how to make one; the pipeline does not yet emit it.
- **AgentProof (legible UI crops) and Rajguru (product ad) were not re-edited.**
- **The NVIDIA transcript keeps "dataset" as spoken.** "datacenter" may have been meant; this is flagged for the creator, not changed.
- **The colour-range fix changes the look of every existing graphic:** truer blacks, brighter whites. This is intended, but earlier renders will not match new ones exactly.
- **Low-resolution phone takes (478×850) stay soft at 1080×1920.** The skill advises against punching in on them.

## 6. Verification

- `npm run typecheck`: clean.
- **`npm test` (unit): 480 tests, 480 pass, 0 fail.** This includes the new colour-range regression test.
- **`npm run test:e2e`: 127 tests. After the fixes below, the 3 failures pass; 5 are skipped.**
  1. `phase8-direction` now accepts the new `proposed` verdict and asserts that the held take is *not* auto-punched.
  2. `phase6-produce` still expected genre "vlog" to be rejected. This failure was already there: genre became free text in the recovered Dec 3 Codex work (`a36b685`). The test now checks that an empty genre is rejected.
  3. `phase18-camera` exposed that removing the planner's two-move floor only reduced short-piece pushes. Those pushes were already limited to key statements, so the change was reverted rather than weakening the test.
- **Real renders:**
  - The synthetic 1 s FRAME render measured black 0 and white 255 on both graphics paths. Before the fix: 16 and 235.
  - Two NVIDIA preview renders were inspected frame by frame (section 4).
- **Disk:** C: is about 99% full (3.5 GB free).
  - Removed: this session's render caches (about 153 MB) and its test temp leftovers (1.1 GB).
  - Still in `%TEMP%`: about 4.6 GB of `frame-*`/`tmep-*` test directories from earlier sessions, left until the user decides. The suites leak these directories (`tmep-jobs`, `tmep-wj`, `tmep-chrome`, …); that is a bug to fix.

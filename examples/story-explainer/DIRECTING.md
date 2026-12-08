# Directing the FRAME reel as a story explainer

The owner's 62.5 s talking-head reel (FRAME, cut c1-c8) re-edited in the `story-explainer` style pack. The reference
edit the owner rated 8/10 has a split screen, panels that act the claims out, chapter labels and captions on the seam.
The first FRAME edit was rated 5/10. `build.ts` turns that edit into this one in a single op batch.

```
node examples/story-explainer/build.ts <project> --dry     # validate the batch, commit nothing
node examples/story-explainer/build.ts <project> --apply   # apply it as one revision (safe to re-run)
node bin/frame.js inspect style --style story-explainer -p <project>
```

## Before any change: where the delivered edit lives

Recorded 2026-12-08, before `build.ts` touched the project
(`outputs/frame-recovery/frame-reel`):

- Project manifest `tmep.json`: `head 8, revs 8, redo []`. `frame inspect log`: r8<r7<r6<r5<r4<r3<r2<r0 (r1 is an
  abandoned first cut, parent 0).
- **Revision 8 is the delivered 5/10 edit** (cut c1-c8, 13 `fix` ops, punch 28.34 on c3, scenes `scene42`-`scene49`,
  14 sfx). It renders to `renders/final.mp4` (sidecar hash `84609cc3ab253621be3f`), the file copied to
  `Desktop\FRAME reel\FRAME-reel-edited.mp4`.
- To get it back: `node bin/frame.js checkout 8 -p <project>` (revisions are never deleted; every later edit is a new
  revision on top).
- This edit: revisions 9-13 are `build.ts --apply` runs (r9 the first pass, r13 the second revision round). **Head is
  r13.** `renders/final.mp4` and the Desktop copy were not touched.

## What the batch removes and adds

| Removes | Keeps | Adds |
|---|---|---|
| the 8 scenes `scene42`-`scene49`, all 14 sfx (`s19`-`s28`, `s50`-`s54`); there was no gfx left | clips c1-c8, the 13 caption `fix` ops, the punch at 28.34 | the pack look (captions, grade, loudness -14), 3 `fix` ops re-issued without punctuation, a captions op, 5 layout ops, 2 punches, 16 scenes, 13 sfx |

## Layout

| Window | Kind | Time (s) | Shift |
|---|---|---|---|
| hook | full | 0.000-4.567 | - |
| W1 | split | 4.567-17.667 | 0.32 |
| relief | full | 17.667-22.733 | - |
| W2 | split | 22.733-28.033 | 0.32 |
| relief + reveal | full | 28.033-36.300 | - |
| W3 | split | 36.300-45.533 | 0.30 |
| relief | full | 45.533-49.633 | - |
| W4 | split | 49.633-62.500 (op runs to 63) | 0.30 |

Split share 0.647 (pack range 0.55-0.85). Longest split run 13.1 s (pack max 14).

**Switch timing.** Each switch is the last frame before a caption page starts. A page keeps one position for its whole
life, so a page that straddles a switch lands on the face. The pages are "but I see" 4.59, "agent. I also" 17.68,
"interesting, Antigravity" 22.75, "just zoom" 28.05, "for your AI" 36.32, "or Antigravity" 45.537 and "So it is" 49.667.

**Head framing at the seam (judgment call).** In full frame the hair top sits at y 0.21-0.31 across the clips. A shift of
0.32 (0.30 in W3/W4, where the speaker sits higher) puts the hair top just under the seam in every clip, so the panel
never crops the head. The cost is an empty band of wall, about 0.1 of the frame, between the seam and the hair in c1 and
c8. A per-clip shift would need one layout window per clip. I kept the head whole and accepted the gap.

## Beat table (timeline seconds)

| Time | Line (as captioned) | Layout | Panel / picture | Sound |
|---|---|---|---|---|
| 0.00-4.57 | People are editing professional style videos using Claude Code, | full | punch 1.08 on "professional" (1.33, 2.1 s) | - |
| 4.57-6.90 | but I see two major problems in it. | split | "Two major" (serif, 4.99) / "problems." (red serif, 5.59) | whoosh 4.567 |
| 6.90-11.85 | The first problem: too much token usage on one video. | split | 01 THE COST: meter "Session limit used · one video" 11 -> 56 % (7.18-10.04); the number lands red; "Illustration" | pop 6.95 |
| 11.85-17.67 | The second: only Claude edits videos better than any other agent. | split | 02 THE LOCK-IN: "Edits videos well", Claude Code 92 (13.35), Antigravity 18 (14.75), Codex 22 (15.0); "Illustration · my experience" | pop 11.9 |
| 17.67-22.73 | I also tried Antigravity or Codex. The outputs were very | full | face (relief) | - |
| 22.73-28.03 | interesting: Antigravity and Codex both made my video trash, | split | 02 THE LOCK-IN: "Antigravity · Codex output", ✗ Captions 23.3, ✗ Motion graphics 24.1, ✗ Sound design 24.9, ✗ Colour 25.7 | whoosh 22.733 |
| 28.03-33.30 | just zoom in and zoom out. Just to challenge this problem I developed | full | the existing punch on "zoom" (28.34) | swoosh 28.34 |
| 33.30-36.30 | FRAME, a free, open-source intelligence | full | card above the head: "FRAME" (33.32), "Free" (34.29), "Open source" (34.6) | pop 33.36 |
| 36.30-38.95 | for your AI agent to edit your videos professionally. | split | 03 THE FIX: flow Your AI agent -> **FRAME** -> Pro edit (from 36.6) | whoosh 36.3 |
| 38.95-42.70 | It will decrease your token usage by up to 36% | split | "Token usage · same edit": Without FRAME 100 % (39.6), With FRAME 64 % (40.3), "Up to" (41.0), "−36%" (41.25) | pop 39.0, ding 41.28 |
| 42.70-45.53 | and it has 39 total skills, so Codex | split | count-up to 39 "total skills" (42.75) with chips cuts / captions / audio / colour / motion / restore | ding 43.08 |
| 45.53-49.63 | or Antigravity can also edit videos professionally like Claude. | full | punch 1.08 (47.53, 1.3 s) | - |
| 49.63-56.75 | You don't need Claude to edit videos: use Antigravity or Codex with FRAME. | split | 03 THE FIX: "Claude Code only" (49.95) struck at 51.5 -> "Antigravity or Codex + FRAME" (53.8) | whoosh 49.633 |
| 56.75-62.50 | Follow me and comment FRAME. I'll share the link. Don't forget to save this video. | split | CTA: FRAME / "Free · open source" / comment "FRAME"; a cursor moves to Save (60.75-61.5), Save -> Saved (61.55) | pop 56.82, click 61.55 |

Panel numbers that the speaker does not say (the meter percentages, the bar values) carry an "Illustration" note.

## Captions

- **Position.** On the seam at y 0.475, inside the dark strip at the bottom of the panel (pack band 0.45-0.56). In the
  full-face windows a range moves them to y 0.66, under the chin and above the lav mic. There they get an outline
  (stroke 0.08) and a lighter blue (#8CB6FF), because the striped sweater swallowed the plain style.
- **Colour means something.** Blue (the accent) marks names, red marks the problem (4.567-11.85 and 25.95-28.033) and
  green marks the gain (38.95-44.5). The highlight is `none`, not the pack's `color`: with `color` every spoken word turns
  blue, and blue stops meaning "a name". Emphasis words use the serif italic.
- **Fixes.** "codecs." -> "Codex", "codex," -> "Codex" and "frame." -> "FRAME" are re-issued without punctuation in the
  replacement. A fix keeps the word's own trailing punctuation, and later fixes match the result again, so these words
  showed as "Codex,.." and "FRAME..". Clip 2's claim stays captioned "decrease" (the speaker says "increase"). The panel
  says "up to −36%".
- **Face check.** The contact sheet confirms that in both layouts no caption covers the eyes or mouth at rest. During each
  0.3 s layout slide, the page on the seam stays put while the picture moves under it. For a few frames it crosses the
  forehead (36.4) or the mouth (17.55, 27.95). See FRAME gaps.

## Sound

All 14 old sfx are removed. 13 are added (pack max 14/min):

- a whoosh as each panel arrives (4)
- a pop on each new chapter or panel (5)
- a swoosh on the zoom joke (28.34)
- a ding on each number landing (41.28 on −36%, 43.08 on 39)
- a click on Save (61.55)

Loudness follows the pack (-14 LUFS).

## Style check

First run (r9, before the revision rounds) and final run (r13, timeline and `--file` on the 540p preview) give the
same output:

```
{"ok":0,"style":"story-explainer","findings":[{"rule":"split-without-panel","value":0.5,"limit":0,"at":62.5,
 "fix":"scene at 62.5 duration 0.5 with a panelBackdrop layer (top y <= 0.05)"}]}
```

This finding is a reasoned exception. The last split op runs to 63, past the 62.5 s end, on purpose: without that, the
picture would slide back up during the last 0.3 s while the CTA is still on screen. The checker measures the window to
its `until` and does not stop at the video's end, so it counts 0.5 s that never plays. Every other rule passes: hook
full 4.567 s, split share, longest run, no static gap over 4 s, caption band, sfx density 12.5/min and loudness.

## Deviations from the brief, and why

- **The hook is full face only for 0-4.567, and "Two major problems." is a serif title in the first panel** rather than
  a lower title on the full face. The pack's hook-full maximum is 5 s, and the sentence ends at 6.9.
- **Full-face relief at 17.667-22.733 and 45.533-49.633.** The brief's split spans exceed the pack's 14 s maximum split
  run.
- **Chapter 03 "THE FIX" starts at the flow (36.3)**, where FRAME is first explained. The reveal at 33.3 is a full-face
  card.
- **The callback says "Antigravity or Codex + FRAME"**, because the speaker names both.
- **Punches at 1.33 ("professional") and 47.53 were added.** Without them the hook and the second relief are static for
  longer than 4 s.

## Renders

- **Preview** (540x960): `renders/se-preview-3.mp4`, after two revision rounds.
  - Loudness: -14.0 LUFS integrated, LRA 1.6 LU, true peak -5.3 dBFS.
  - Render time: 20-70 s per attempt, plus retries for the EPERM rename (see FRAME gaps).
  - It is kept as the only viewable copy of this edit until the final exists. Delete it after the final render.
- **Final: not rendered yet.**
  - First block: C: had 0.21 GB free, below the brief's 1.5 GB floor. 454 leaked `frame-*` temp dirs from a test run
    were later cleared, which brought C: to 1.58 GB.
  - Attempt on 2026-12-09 02:05: the high-quality render process died after 87 s, still in phase `start`. It printed
    nothing and left job `je224ab83` marked `running`. In the same minutes, the Google Drive for desktop cache
    (`%LOCALAPPDATA%\Google\DriveFS`) wrote about 860 MB and C: fell to 0.25 GB.
  - A 1.6 s high-quality range render (6.9-8.5, unit span 6.5-11.8) then finished in 81 s, so the high-quality path
    itself works. The likely cause is disk exhaustion.
  - C: is now about 0.21 GB free, below the 1.2 GB needed to start. With space free, run:
  ```
  node bin/frame.js render --quality high --out <project>/renders/story-explainer.mp4 -p <project>
  ```
  Then measure loudness, run `inspect style --file`, delete the preview, and copy the final to
  `Desktop\FRAME reel\FRAME-reel-story-explainer.mp4`.

## FRAME gaps found while making this

These are worked around in `build.ts` unless noted. The package code is unchanged.

1. **Render-unit overlay limit.** A clip's render unit takes at most 16 concurrent (48 total) Visual Scene overlays. Kit
   layers that are not Canvas (plain rect, polygon, badge and button labels) each split the raster into another overlay.
   Two or three panel scenes exceed the limit. Workaround: `render:'canvas'` on every layer.
2. **Windows EPERM on rename.** Renaming `.tmep/cache/vectors/<hash>.<...>.tmp` -> `<hash>` (render.ts) fails with EPERM,
   and directory renames have no transient retry. Each retry got further. Workaround: re-run the render.
3. **`inspect style` split-without-panel ignores the video's end.** It does not clamp `until` to the duration, so a split
   that runs past the end is a false finding.
4. **Caption fixes accumulate punctuation.** A fix keeps the word's trailing punctuation, and a chained fix matches the
   result again ("Codex,..").
5. **Captions do not follow a layout slide.** A page holds one y for its whole life, so the seam caption crosses the face
   during each 0.3 s ramp. Not fixable from the op side: ranges have no "hide" and pages are not split at switches.
6. **Pages can straddle layout switches.** Workaround: switch on a page start.
7. **The kit's type sizes are small for a phone.** 26-38 px on 1920 lines. Workaround: `typeScale` in this file.
8. **`beforeAfter` dims too early and too much.** It dims from fade-in to strike and down to 0.55. **`flow`** draws the
   focus step smaller than the others.
9. **`panelBackdrop` needs `bleed:true` to slide in**, because the safe-area check flags the start key. **Scenes that
   meet on a half-frame seam** are reported as colliding. Workaround: snap to the frame grid.
10. **`inspect style` ignores animation inside a scene** when it measures static gaps. Only scene starts count.
11. **The pack's `highlight:'color'`** conflicts with its own "accent means something".
12. **Font `semibold`** renders as a condensed face (Segoe UI Semibold) on this machine.

## Owner rating: pending

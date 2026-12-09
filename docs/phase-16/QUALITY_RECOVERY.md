# Phase 16 — Creative quality recovery: diagnosis and first correction

Phase 16 acceptance stays **open**. Nothing here is evidence of professional quality: no real footage and no human review were possible in this environment.

## Blocker (real footage)
`C:\Users\Poojak Doshi\Downloads\newreeltoday claude` is not reachable from this cloud session. Remote Control lists the computer's folders ("newreeltoday", "new reel.1", "claude", "tmep-current"), but the computer does not serve them to cloud sessions. The likely cause is an outdated Claude desktop app on Windows; this is not certain. Public media hosts are blocked, and the one reachable dataset (YouTube-UGC) has no audio. No synthetic substitute is presented as creative evidence.

## What the previous outputs show (inspected)
| Output | Visual interventions | Everything else |
|---|---|---|
| Phase 16 final demo, 18.7 s (`demo-after-results.json`) | **2**: one chart, one full-frame screen, both triggered by keyword rules | kinetic captions |
| Phase 13–15 showcase videos | 1–2 cards per video, a chart or a diagram | captions |
| The user's Stitch reel (reported) | no product screens, no motion graphics, no contextual visuals | captions |

## Root causes, ranked by impact on the final video
1. **Weak creative reasoning (largest).** Every creative decision comes from local keyword heuristics. Visuals appear only where a pattern fires: a spoken figure, "here you can see", an enumerated list, a product name next to an interface word. Plain statements, which are most of any real video, receive nothing **by design** ("nothing forced"). On the frozen 30-sentence set (Phase 14), the rules detect what they look for (83 %) but can't decide what a statement *should* look like. Nothing in FRAME reasons about narrative, audience, hook or emphasis. **This is why the videos are "just captions".**
2. **No path for a capable model to direct.** The calling agent *is* a capable model, but FRAME gave it two poor options:
   - accept the heuristics;
   - hand-write raw ops with computed timestamps, which the next production re-run then wiped (the roughcut stage clears overlays; `overrides` replace a stage's ops, they don't add to them).
3. **Missing genuine visual material.** A Stitch-type reel needs the real product on screen. Stitch sits behind a sign-in, so FRAME's authorized capture can't reach it; without the creator's screen recordings, the correct behaviour is an `ask`. In practice the edit showed nothing. B-roll and stock providers aren't integrated.
4. **Basic visual primitives.** Cards, splits, charts and diagrams are clean but generic: one dark panel style, fades and small scale-ins, no zoom-to-region on screen recordings unless click positions are given (`ui_demo`), no keyword or kinetic-typography system beyond titles, no music library.
5. **Criticism can't see creative absence.** Codex's 17-dimension critique inventories evidence honestly, but measured checks (contrast, sync, loudness, layout) can't tell that a video is *boring* or that a beat needed a visual.

Not root causes: the renderer (outputs are technically clean: −14.3 LUFS, −1.5 dBTP, 0 ms sync), compiler correctness, and footage analysis (it describes shots, motion and quiet regions adequately for placement).

## Correction made: creative direction as a first-class production input (root causes 1–2)
A director (any capable model, or a human editor) now reads compact evidence and writes beats; FRAME compiles them.
- `section:"script"`: every sentence with a **stable** id (`<source>:<n>`), its source time and its place in the current edit (or `null` if cut).
- `action:"revise", direction:{mode, transitions, beats:[{at, kind, d, …, why}]}`. Anchors: `"@spoken phrase"`, `{sentence}`, `w:N`, `c:clip` or seconds. 15 beat kinds reuse the existing presets and ops: title, keyword, lower third, card, split, PiP, chart, steps, UI demo with clicks, callout, b-roll, punch, transition, sound cue, preserve.
- **FRAME does the precise work:** anchor resolution, layout with the production's design system (clear of the presenter and captions), genuine-asset enforcement (a stock image can't stand in for a product screen), a valid sound-effect vocabulary, transitions at the nearest cut.
- **Precedence:** the director's beats win where they overlap heuristic visuals (`augment`), or replace them entirely (`replace`). The director's transitions are never overwritten by automatic decisions.
- **Persistence and selectivity:** the direction lives in the production. It is an input only of the assets, motion and fine stages, so a new direction never recomputes strategy or rough cut, and unchanged render units are reused. Unrelated revisions keep it.
- **Per-beat accounting:** `section:"direction"` lists each beat as compiled (with its span) or refused (with the reason, e.g. "asset L2 is stock, not a genuine capture"; an unspoken phrase is reported, not guessed).
- **Test:** `tests/phase16-direction.test.ts` covers the mechanism, on synthetic footage.
- **Validation after this change:** `tsc` clean; unit 333/333; e2e **98/98** (`FRAME_REQUIRE_BROWSER=1`).

This enables version C. It does not by itself make videos better: the improvement depends on the director's judgement and on genuine material, and must be shown on real footage.

## Real-world validation procedure (A / B / C), on the user's Windows machine (C: only)
1. **A — Phase 15:** a checkout at `a783f20`, `bench/phase16/local-eval.ts --repo <phase15> --media "C:\Users\Poojak Doshi\Downloads\newreeltoday claude" --out C:\FRAME-evaluation\A`.
2. **B — Phase 16 automatic:** the same harness from this branch, `--out C:\FRAME-evaluation\B`.
3. **C — directed:** in a Claude Code session on that machine, with this branch:
   - import and transcribe the same files;
   - run `video_plan produce … until:"roughcut"`;
   - read `section:"script"` and `"opportunities"`, and look at the footage;
   - decide the creative strategy (audience, hook, where the product must be seen, emphasis, restraint);
   - capture genuine Stitch screens or recordings yourself and add them to the library (`provenance:"screen-capture"`, `genuine:true`), or fulfil the requirements;
   - send one `direction`, render the preview, read `section:"direction"` and the critique, refine once or twice, then render the final.
   No custom render scripts; only public FRAME calls. Record the tool calls and provider tokens from the session.
4. Randomize the A/B/C labels, watch with sound, and record the dimensions in `LOCAL_EVALUATION.md`, plus missed treatments and unnecessary ones. Ratings come only from people.

## Real-footage run, 2026-11-30 (local Claude Code session, Windows, C: only)
**Footage access.** The cause was not the desktop app version: cloud sessions cannot read this computer's disk. Locally the folder is readable. It holds only a previously rendered reel with burned-in captions (`FRAME_Final_Reel.mp4`); the five raw clips (478×850 WhatsApp exports, 41 s) are in `Downloads\newreeltoday`, which was used for A, B and C. Speech: the machine's existing whisper.cpp 1.8.3 + `ggml-small` (`FRAME_WHISPER_CPP`, `FRAME_WHISPER_MODEL`), same for every version. That build crashed once (exit 0xC0E90002) and hung once for 25 min in ~40 runs; the harness now fails on an unfinished transcription instead of producing a caption-less video.

**What the outputs were** (all in `C:\FRAME-evaluation`, frames and audio measured, every render −14.0 ±0.1 LUFS):
| Version | Captions | Visual beats | Order | Notes |
|---|---|---|---|---|
| A (`a783f20`, `A3`) | off | 0 | CTA 4th of 5 | raw clips joined |
| B (`0163c59`, `B`) | off | 0 | CTA 4th of 5 | one "asset needed" ask; nothing shown |
| C directed, first pass | on | 8 | CTA last | every title illegible; repo card covered his eyes |
| C directed, final (`C\renders\reel.mp4`) | on | 7 | CTA last | Inspector: 0 objective findings |
| B after these fixes (`B4`, no director) | on | 0 | CTA last | Inspector: 0 objective; still "Stitch Skins" (no vocabulary) |

**Root causes found by watching the outputs, fixed as reusable FRAME behaviour** (tests: `packages/story/test/recovery.test.ts`):
1. *Captions silently off in automatic mode.* One zero-length whisper token marked a whole word-timed transcript "approximate (segment-level)", and the strategy then refused captions. Now only a segment that is mostly zero-length is approximate; short words get an end up to the next word.
2. *Graphics covered the presenter's face.* Without a face model there was no presenter box at all. The 3×3 activity grid already showed the talking head (busy centre column, quiet top row); it is now the fallback presenter region.
3. *Every title was unreadable* (light type, no backing, on a white wall: ~1.2:1). Presets now receive the measured footage luma and set type on a plate when contrast is under 4.5:1.
4. *Genuine screenshots too small to read.* A card beside the presenter showed the repo at 54 % of the frame width (~10 px text). New `media_focus` layout (full-frame, safe-area width, slow push); a director `card` that would be unreadable is promoted to it and the beat reports why. Also a `focus` beat.
5. *Presets could not show the reel's key idea.* New `kinetic_list` preset and `list` beat: rows enter on their own spoken words, with ✕/✓/number markers, optional colour swatches of what the row names, and an animated strike-through. Reusable for tips, steps, features, myths, do/don't.
6. *The CTA played mid-video.* Chapter ordering only knew YouTube sign-offs; short-form CTAs ("follow me and comment GUIDE") now mark an outro, which closes the video.
7. *Heuristic false signals:* "AI-generated" was a "product" needing a screenshot (essential ask in every run); the opener "If your AI-generated websites still look AI-generated, you must see this" scored as a weak hook (0.3). Adjectival compounds are no longer product names; conditional viewer address and payoff promises count toward the hook.
8. *A director punch broke the user's "no zooms".* Punch beats are now refused when zooms were declined.

**Director-side lessons (C):** transcribe with `lang` and a vocabulary `prompt` (whisper heard "Stitch Skins" and "age-generated"; auto-detect labelled one English clip Marathi); keep on-screen titles to ≤ 2 words/s (the Inspector flagged a 6-word keyword in 2.2 s); restraint between beats. C used 30 public FRAME calls (16 `video_plan`, 10 `video_transcribe`); provider tokens were not measurable from inside the session.

**Still open:** human A/B/C ratings (blind copies W–Z in `C:\FRAME-evaluation\review`, key in `C:\FRAME-evaluation\review-key.json`); no music (no licensed library on the machine); source footage is overexposed and 478×850, which no edit fixes; the Inspector's "abrupt cut" advisory at the bright→dark focus entrance; automatic mode still mishears product names (flagged as low-confidence words for review).

## Justified next engineering priority
Only after C runs on real footage, in this order:
1. Whatever the A/B/C comparison shows is missing for C (expected: zoom-to-region and cursor focus on screen recordings without hand-placed clicks; a stronger keyword/kinetic typography system; a music bed with ducking from the user's licensed library).
2. Let the director see rendered frames of its own beats, the critique loop for creative absence (root cause 5).
3. Only then, the Phase 17 hybrid brain: FRAME proposing a first direction itself through an authorized model, with the same compiler.

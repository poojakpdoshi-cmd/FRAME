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

## Justified next engineering priority
Only after C runs on real footage, in this order:
1. Whatever the A/B/C comparison shows is missing for C (expected: zoom-to-region and cursor focus on screen recordings without hand-placed clicks; a stronger keyword/kinetic typography system; a music bed with ducking from the user's licensed library).
2. Let the director see rendered frames of its own beats, the critique loop for creative absence (root cause 5).
3. Only then, the Phase 17 hybrid brain: FRAME proposing a first direction itself through an authorized model, with the same compiler.

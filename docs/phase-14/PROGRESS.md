# FRAME — Phase 14: Temporal and audiovisual reasoning (vertical slice)

Branch `feat/phase-14-cinematic` from Phase 13 head `d7ddef2` (PR #40). Stacked draft PR; no merge without approval.
RTK, Context Mode and Codebase Memory MCP remain disabled.

## Architecture (implemented)
```
shared footage analysis (shots, scenes, motion & camera per 0.5 s, luma, audio dBFS, silences) + transcript
 └─ temporal.ts  boundaryRecords(edit)  →  one compact record per clip boundary:
        role (jump-cut | continuity | section-change | reorder), same shot, brightness Δ, motion and camera dx on
        both sides, sentence end, speech after, speech across, audio level on both sides
 └─ decideTransitions(records)  → per boundary: cut (default) | cross-dissolve | whip | J-cut | L-cut,
        with reason, confidence and alternatives; visual candidates chosen by priority under a gap budget
        (≥ 6 s, no repeat within 15 s); a refused visual falls back to an audio bridge or a cut; the user's
        "no transitions" removes visual ones; jump cuts and speech-across cuts stay cuts
 └─ soundCues(entrances, words)  → cues on graphic AND composition entrances, exactly on the visual entrance,
        never on a word in dense speech, never within 4 s of another, never in preserved quiet moments, levelled
        under the local speech
 └─ production: motion stage (cues), fine stage (transitions); section:"temporal" returns records + decisions
 └─ Inspector (av-qa.ts, rendered output): unintended-freeze (objective, decoded frames vs source motion),
        abrupt-cut, transition-repetition, transition-density, cue-over-speech, loudness-inconsistent
```
Genre no longer gates transitions. Evidence decides, and genre only adjusts preferences (cinematic → longer dissolves).

## 14.0 Closure
| Item | Result |
|---|---|
| **Graphics-rendering bottleneck** | **Profiled.** Rasterizing composition frames took 18.3 s of a 44.3 s cold render, because every frame was re-encoded as a full-resolution PNG. Animated text recorded the clock time in its frame state, so settled frames never matched. It now records per-word poses: 110/110 → 58/110 and 119/119 → 58/119 encodes, rasterization 18.3 → 10.7 s, **byte-identical output** (0 of 229 frames differ). End to end on the Phase 12 demo: final render 39.7 → 35.8 s, preview 8.8 → 7.5 s (−10 % / −15 %). A later run with the Phase 14 decisions measured the final render at 33.5 s. **Remaining:** each run's frames are still full-frame RGBA PNGs composited by FFmpeg; cropping runs to their content bounds is the next step (not done). |
| **Browser capture in CI** | CI now installs Playwright 1.63.0 + Chromium on Linux and sets `FRAME_REQUIRE_BROWSER=1`, so the capture tests **fail instead of skipping** there. Windows and macOS still skip them (capability-discovered). |
| **Browser network isolation / SSRF** | **Two real holes found and fixed.** (1) Subresources (img, iframe, fetch, XHR) could reach loopback, private and link-local addresses, including cloud metadata; now every non-authorized request is DNS-resolved, and private, loopback, link-local, CGNAT, unique-local, mapped and multicast targets are refused. (2) Redirect hops were followed by the browser below the route handler: a redirect to `localhost` reached the private service before FRAME rejected the page. Now every hop is fetched with redirects disabled and checked by the same policy; the private service is never contacted (test counts 0 hits). WebSockets are allowed only to authorized hosts. Tests: `packages/media/test/capture-security.test.ts`. **Residual:** DNS rebinding of an *authorized* host is not defended (the user authorized that name). Subresources to public hosts are allowed so pages render. |
| **Semantic vs keyword heuristics** | Fresh set of 30 sentences, labels frozen before the run (`bench/phase14/labels.json`): heuristics reach **83 % accuracy**. Interface needs: precision 1.00, recall 0.70. Figures: precision 0.75, recall 1.00. None: precision 0.80, recall 0.86. Misses: Lightroom, Stripe and Excel lines with no product-name cue the rules know; "I wake up at 5" and "2 pizzas" are taken as figures. Decoys ("dashboard of my car", "screen of her old phone", "clicked with the team") are correctly rejected. **A local semantic model could not be evaluated:** Hugging Face and model hosts are unreachable from this environment, so no comparison was run and no dependency was added. |
| **Speaker card / PiP with real presenter footage** | **Not achieved.** No real presenter footage is reachable (Google's sample-video bucket returns 403; Wikimedia and archive.org are blocked; the user's reel is unreachable). |
| **Cross-dissolve quality (found here)** | FFmpeg's `xfade=dissolve` is a random-pixel noise dissolve. The `cinematic-dissolve` preset and the match cut used it and rendered visible speckle (`evidence/boundary-14s-p13-top-p14-bottom.jpg`, earlier run). Both now use `xfade=fade` (a true cross-dissolve). |

## Phase 13 vs Phase 14, identical inputs (synthetic multi-shot fixture)
`bench/phase14/compare.ts` with `bench/phase14/fixture.ts`. The fixture has a moving pattern, two rightward camera pans, a darker static shot, a tone and a scripted transcript. It is **synthetic: deterministic correctness, not creative evidence.** Output: `evidence/fixture-p13.json`, `fixture-p14.json`.

| | Phase 13 | Phase 14 |
|---|---|---|
| Boundaries described | — | 5 records |
| Treatments | 6 clips, 0 transitions | cut ×3, **J-cut** at the section change at 6.8 s, **cross-dissolve** at 14.2 s (100-level brightness jump); a whip at 11.0 s (pans in the same direction) was proposed and lost the budget to the higher-priority dissolve |
| Inspector (Phase 14 checks on both renders) | `abrupt-cut` at 13.7 s | none |
| Production time | 29.1 s | 32.7 s |

On the Phase 12 graphics demo (chart + steps diagram), Phase 14 places sound cues on both composition entrances, at 0.22, because speech is nearby. Phase 12 never cued compositions.

## Effects architecture (14.3) — audit, not expansion
These composable primitives already exist as public ops:
- `transition` (16 xfade types + presets), `jcut` / `lcut`, `matchcut`, `ramp` (speed ramp), `freeze`, `reverse`, `punch`;
- keyframed `fx` (`kf` transforms, masks), `reframe`, `stabilize`, `splitscreen`, `pip`, `parallax`, `color`;
- scene layers with keys, camera, motion blur, motion paths and reveals.

Phase 14 adds the **reasoning** that chooses among them from boundary evidence. No new hard-coded effect was added. Speed ramps, freezes, parallax and match transformations are **not yet chosen automatically** (the engine supports them; the decision rules don't exist).

## Validation
`tsc` clean · unit 321/321 · e2e 94/94, both run with `FRAME_REQUIRE_BROWSER=1`. New tests:
- `packages/story/test/temporal.test.ts` (roles, decisions, budget priority, opt-out, cues);
- `packages/media/test/capture-security.test.ts` (SSRF, redirects);
- `tests/phase14-temporal.test.ts` (public production → executed transitions and audio bridge → render → audiovisual Inspector clean → user opt-out).

## Workload (14.10)
| Run | Production | Peak tree memory |
|---|---|---|
| Phase 12 demo (chart + diagram, 25 s 9:16) — Phase 12 | 58.9 s | 900 MB |
| same — raster fix only (before the Phase 14 decisions) | 55.0 s (final render 35.8 s) | 994 MB |
| same — Phase 14 (cues + transitions + audiovisual Inspector) | 58.7 s (final render 33.5 s; inspect +3.3 s for the new rendered-output checks); this run overlapped other jobs, so the timing is indicative | 945 MB |
| Multi-shot fixture — Phase 13 / Phase 14 | 29.1 s / 32.7 s | — / 886 MB |

No provider tokens (no external model calls). The agent payload (`status`, minimal) is unchanged. `section:"temporal"` is opt-in.

## Cumulative register of incomplete requirements
| Phase | Requirement | Severity | Planned resolution |
|---|---|---|---|
| 10 | Human evaluation on real creator footage | **high** | needs footage + reviewers from the user; local procedure in Phase 13 docs |
| 10 | User's reel unreachable from cloud sessions | **high** | run on the user's machine (Remote Control) |
| 10 | ggml models unpinned | medium | pin hashes in `setup` |
| 10 | Windows Python path, macOS fresh install not run end to end | medium | release checklist on real machines |
| 10 | Hindi/Hinglish and group shots weak | medium | model evaluation phase |
| 10 | 1:1 speaker crop defect | medium | reframing fix |
| 10 | PR #27 outside the stack | low | user decision |
| 11/14 | Semantic understanding beyond heuristics (83 % baseline) | medium | evaluate a local embedding model where model hosts are reachable |
| 12/14 | Composition render cost (still about 1.7× vs no compositions) | medium | crop vector runs to content bounds; static-layer reuse in FFmpeg |
| 12/13/14 | Card / split / PiP not demonstrated on real presenter footage | **high** | needs real footage |
| 13 | Stock, product imagery, maps, generation providers are interface entries only | medium | provider integrations with explicit authorization |
| 13 | Screen-recording acquisition and timestamped interaction sequences | medium | capture recording through Playwright video |
| 13 | DNS rebinding of an authorized host | low | pin resolved addresses per capture |
| 14 | Speed ramps, freezes, match cuts and parallax not chosen automatically | medium | add decision rules over the boundary records |
| 14 | Colour/shot matching, restoration and super-resolution (14.4) | medium | not started |
| 14 | Music structure, beat-aware cutting, sound-event models (14.5) | medium | not started; no music assets in tests |
| 14 | A/V sync measurement, dialogue intelligibility score | medium | not started |
| 14 | Real-world comparative evaluation with human preference (14.9) | **high** | blocked on footage and reviewers |

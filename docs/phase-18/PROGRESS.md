# Phase 18 — progress

Branch `feat/phase-18-visual-intelligence`, stacked on Phase 17 `0c4b2cb` (PR #45). Synthetic and public-domain fixtures establish implementation correctness only. **No professional creative acceptance is claimed**; human review of real productions remains open.

## Implemented and verified on encoded output
| Audit | Capability | Public interface | Evidence |
|---|---|---|---|
| #117 | **Canvas animated captions:** each word appears when spoken; motion personalities pop / rise / reveal / phrase / none; active-word highlight color / box / scale; emphasis, glossary fixes, safe areas and avoid zones shared with the ASS engine (still the default) | `op captions {engine:"canvas", motion, highlight}`, `direction.captions`, help topic `captions` | `tests/phase18-captions.test.ts`; `evidence/canvas-captions-speech-locked.png` |
| #38, #105 | **Neural subject mattes, text behind the presenter:** MediaPipe selfie segmenter (Apache-2.0, pinned 249 537 B, SHA-256 `191ac952…658b`, optional), temporally stabilized soft matte. The matte goes through the clip's own timing and geometry; original subject pixels are re-composited over `behind` layers. The background and appearance are never altered | scene `behind:true`, beat `behind:true`; the render reports `mattes:n` / `notes` | `tests/phase18-behind-subject.test.ts` on a real public-domain NASA portrait (skipped in CI without the fixture and model; fallback verified); `evidence/behind-subject-real-photo.png` |
| #100 | **Section changes inside continuous speech:** held cut-in, slam wipe (about a 3-frame full cover hides the reframe), or labelled band; no audio cut | direction `section` beat `{change, to, title, quiet}` | `tests/phase18-section.test.ts` (one uncut take, 1.2× framing measured, wipe coverage); `evidence/section-slam-wipe-frames.png` |
| #172 | **Time remapping:** freeze + kinetic title (silent hold); speed beats change only the largest speech-free stretch in their span (split out as its own clip, eased 1→x→1) and are refused over speech. Time-shifting beats are applied last, latest first; scene times after them move | `freeze` beat `{title}`, `speed` beat `{rate, d}`; op `speed {from, to, x, ease}` | `tests/phase18-time.test.ts` (held frames under the title, no word in a remapped clip, encoded length); `evidence/freeze-title-frames.png` |
| #107, #132 | **Automatic graphics as compositions:** spoken figure → stat_counter, list → kinetic_list, keyword → keyword_pop, CTA → end_card, title → kinetic_title, in both automatic routes, in the design profile, clear of subject and captions. Legacy flat presets: on request, for explicit `op gfx`, and as the reported fallback; genre kind policies kept; alpha overlays export the legacy equivalents | `video_plan {graphicsEngine}`, help topic `presets` → `automatic` | `tests/phase18-autographics.test.ts` (encoded preview; podcast gets none), `tests/e2e.test.ts` reel incl. alpha, `story.test.ts`; `evidence/auto-graphics-scenes.png` |
| #52 | **Opening alternatives:** result-first, demo-first, cold-open (≤ 3.5 s teaser of the strongest later moment, then from the top). Ranked and listed under "opening alternatives", applied only when named (no claim that one opening performs better). Semantic marks from segment purposes, including a director's `frame.understanding/1` | `direction.structure`, `constraints.structure` | `creative.test.ts`, `tests/phase18-openings.test.ts` (timeline + encoded length) |
| #3, #24 | **Semantic demonstration briefs (`frame.demo/1`):** steps target elements by accessible name, role or selector; each click/type must reach a verified state; holds are timed to the spoken steps; presented as a `ui` beat (cursor, taps, callouts, spotlight/zoom) that persists in the direction and reports speech drift after re-cuts. Same SSRF guard, authorization, provenance (`acquisition.steps`, brief hash). Unverified steps reject the brief | `video_plan {mode:"produce", action:"demo", demo, hosts}` | `tests/phase18-demo.test.ts` (loopback page: banner appears only after its spoken step on the encoded preview; redaction in every frame; refusals), `packages/engine/test/demo.test.ts`; `evidence/demo-brief-speech-synced.png` |

Found and fixed while verifying:
- **Chapter card clipping (the 6 environment failures):** the number row was sized with a fixed 1.6× label factor, but its text is 1.25× label and JetBrains Mono (the preferred mono face, installed here and not on the CI runners) has a 1.32 em line box. The row is now sized from the measured line box of the resolved font. All 115 preset cases pass; no test was relaxed.
- **Redaction in recorded captures:** redaction ran only in the final DOM inspection, after a video capture's frames were taken, so recorded frames showed the unredacted content. It now runs before every frame.
- **Direction `speed` beat** emitted `rate` where the op reads `x` (could never apply). **String `direction.structure`** (e.g. `"hook-first"`) was accepted but ignored; it now selects the structure.
- **Plan ratio:** a structured plan compiled onto a fresh project created a 9:16 timeline for a plan composed at 16:9.

Earlier in this phase:
- **Spoken-unit splitting:** it split punctuation into its own unit, so "today." showed its period before the word was spoken. Fixed.
- **Layer key `x`:** it is an offset from the layer position, not an absolute position. Documented through the wipe implementation.

Skills enriched: `typography-and-captions`, `advanced-compositing` (subject mattes), `creative-transitions` (section changes, freeze and title).

## Validation
`tsc` clean · unit **436 passed, 1 failed** in the full run: `phase5-gain` "quiet recording is compressed" failed once under load (concurrent e2e encodes) and passes on its own; audio code was not touched · e2e **107 passed, 0 failed, 1 skipped** (the real-photo matte test without its fixture), with `FRAME_REQUIRE_BROWSER=1` · CI green on all 6 jobs (ubuntu, windows, macOS × node 22/24) for `9345689`. The chapter_card failures are fixed at the cause (presets 115/115).

## Not done (continuation point)
- **Partial:** #50 / #58 (semantic classification beyond the heuristics, autonomous per-segment visual research), #98 (follow-through), #102 (automatic camera moves), #130 (true backdrop blur of the underlying pixels), #150 (spectral noise reduction, source room tone).
- **Not started:** #115 (feature-aligned match cuts with abstention), #173 (diarization), #174 (gesture choreography: gesture detection reliability must be measured before any automatic trigger).
- Neural segmentation reliability: still one public-domain photo; a pinned, licensed multi-subject fixture and an optional integration environment are not in place. No production-readiness claim.
- The CDP capture engine (used where Playwright is absent) shares the new targeting/verification scripts, but its step loop was not run here: Chromium will not start as root without `--no-sandbox`, which was not added.
- Alpha (graphics-only) export does not composite Visual Scenes; automatic compositions fall back to their legacy equivalents there, and hand-authored scenes are refused with the reason.
- #34 remains blocked (no stock or generation provider credentials). The 9 creatively unverified items stay open; no professional creative acceptance is claimed.

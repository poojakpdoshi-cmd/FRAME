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
| #50 | **Hybrid semantic understanding:** `frame.understanding/1` adds model-authored meaning (takeaway, concepts, audience, tone, dependsOn, emphasis, restraint). It is validated as untrusted input and merged by id or overlap with per-field provenance (measured / heuristic / model / user); conclusions below 0.55 are recorded and not acted on (shown in `ask`). Opportunities are re-derived from the merged meaning. Restraint preserves a segment; audience raises or removes explanations; concepts become research queries; dependencies constrain the story structure; emphasis leads the captions | `revise {understanding}`, `section:"semantics"` (provider-independent request packet) | `semantics.test.ts`, `tests/phase18-semantics.test.ts` (stat removed on a loss, persists across revisions, abstention reported); held-out evaluation below |
| #58 | **Visual research per segment:** takeaway, measured evidence, what is missing, a decision with its reason (keep-footage, genuine capture or request, procedural, relevant library media, metaphor to compose, caption emphasis, none), ranked options with ready beats, research queries with a relevance gate | `section:"visual-plan"` → `apply.direction` | `visual-research.test.ts` (93 %+ agreement with gold acts given correct meaning; irrelevant library media rejected; genuine never stood in), `tests/phase18-visual-research.test.ts`; `evidence/visual-research-explanations.png` |
| #98 | **Motion choreography:** one intent → keys: lead and followers in temporal hierarchy, anticipation, overshoot and settle, follow-through, exits reversed, emphasis pulses, camera response; `land` puts the lead's contact on a spoken word | scene `choreography` | `choreography.test.ts`; `tests/phase18-choreography.test.ts` (frame-by-frame centroids on encoded video); `evidence/choreography-entrance-strip.png` |
| #102 | **Motivated camera:** push-in, pull-out, drift or hold per segment, from meaning, with reasons; budget, spacing, resolution-aware scale, focus held in each clip's frame, no edge reveal | `camera:"motivated"` (constraints or direction), `section:"camera"` | `tests/phase18-camera.test.ts` (scale within 5 %, focus within 2 px, held segment unchanged); `evidence/camera-push-pull-frames.png` |
| #130 | **True backdrop blur:** the composite beneath a shape is blurred inside the shape's own animated alpha (gain-corrected for translucent fills) | shape `backdrop {blur, saturate, brighten}` | `tests/phase18-backdrop.test.ts` (against a no-backdrop control; follows motion; corners sharp); `evidence/backdrop-blur-glass.png` |

### Semantic decisions on held-out productions (`eval/semantics`, 14 productions, 34 segments)
| Source of meaning | purpose agreement | decision agreement | moments preserved | needs missed | unwanted actions | dependency violations |
|---|---|---|---|---|---|---|
| FRAME heuristics | 35 % | 50 % | 0/7 | 9 | 2 | 1 |
| Blind agent (fresh context, packets only) | 68 % | 82 % | 7/7 | 2 | 4 | 1 |
| Oracle (gold meaning: tests the meaning → decision path) | 100 % | 97 % | 7/7 | 0 | 1 | 0 |

The gold labels and the blind agent come from the same model family, so this is evidence of the mechanism, not independent validation. The agent's run is kept in `eval/semantics/runs/2026-12-01-blind-agent` and can be re-scored. MiniLM stays disabled: no new comparative evidence was produced for it.

Found and fixed while verifying:
- **Chapter card clipping (the 6 environment failures):** the number row was sized with a fixed 1.6× label factor, but its text is 1.25× label and JetBrains Mono (the preferred mono face, installed here and not on the CI runners) has a 1.32 em line box. The row is now sized from the measured line box of the resolved font. All 115 preset cases pass; no test was relaxed.
- **Redaction in recorded captures:** redaction ran only in the final DOM inspection, after a video capture's frames were taken, so recorded frames showed the unredacted content. It now runs before every frame.
- **Direction `speed` beat** emitted `rate` where the op reads `x` (could never apply). **String `direction.structure`** (e.g. `"hook-first"`) was accepted but ignored; it now selects the structure.
- **Plan ratio:** a structured plan compiled onto a fresh project created a 9:16 timeline for a plan composed at 16:9.
- **Roughcut stage hash** ignored the understanding and story decision: a revised understanding recomputed the strategy but never rebuilt the plan, so stale graphics survived.
- **Packet tone field:** the request packet named `tone` without its values, and validation rejected a whole document over it; tone is now free text.

Earlier in this phase:
- **Spoken-unit splitting:** it split punctuation into its own unit, so "today." showed its period before the word was spoken. Fixed.
- **Layer key `x`:** it is an offset from the layer position, not an absolute position. Documented through the wipe implementation.

Skills enriched: `typography-and-captions`, `advanced-compositing` (subject mattes), `creative-transitions` (section changes, freeze and title).

## Validation
Latest checkpoint (`7fca16d` + backdrop fixture fix):
- `tsc` clean.
- unit **449/449**.
- e2e **112 passed, 0 failed, 1 skipped** (the real-photo matte test without its fixture), with `FRAME_REQUIRE_BROWSER=1`.

CI:
- `9345689`: all six jobs passed.
- Later commits: Windows passed with the 30 s Chromium deadline.
- The new backdrop test was fragile on Windows (testsrc2 layout differs between FFmpeg builds) and now uses a formula checkerboard.
- Ubuntu jobs intermittently fail `audio-parity` (ducked mix, 0.117–0.127 % RMS against a 0.1 % cap) against the frozen single-pass reference. No audio code changed; see the continuation point.

## Not done (continuation point)
- **Partial:** #150 (source-derived room tone, spectral noise reduction with speech protection).
- **Not started:** #115 (feature-aligned match cuts with abstention), #173 (diarization: needs a pinned, licensed local model), #174 (gesture choreography: reliability must be measured on held-out footage before any automatic trigger; director anchors can use `choreography.at`).
- **Camera:** motivated moves are opt-in; the default is still the punch-in schedule. Making motivated moves the default needs a comparison on real productions.
- **Visual research:** metaphors are proposed as compositions for an agent to author, not generated.
- **Alpha (graphics-only) export** still does not composite Visual Scenes; automatic compositions fall back to their legacy equivalents there.
- **Neural segmentation:** still one public-domain photo; no licensed moving-person fixture yet.
- **CDP capture engine:** its step loop has not been run (Chromium will not start as root here without `--no-sandbox`).
- **Load-sensitive audio tests:** `phase5-gain` failed once locally under load and passes alone. `audio-parity` (ducked mix) failed once on CI ubuntu/node 24 (0.117 % RMS against a 0.1 % cap) and passed 7 of 7 locally, including under 4× load. The suspected cause is the single-pass reference's run-dependent audio framing (documented in the test). Thresholds are unchanged.
- #34 remains blocked (no stock or generation provider credentials). The 9 creatively unverified items stay open; no professional creative acceptance is claimed.

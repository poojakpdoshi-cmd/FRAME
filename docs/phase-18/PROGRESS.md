# Phase 18 — progress (first slice)

Branch `feat/phase-18-visual-intelligence`, stacked on Phase 17 `0c4b2cb` (PR #45). Synthetic and public-domain fixtures establish implementation correctness only. **No professional creative acceptance is claimed**; human review of real productions remains open.

## Implemented and verified on encoded output
| Audit | Capability | Public interface | Evidence |
|---|---|---|---|
| #117 | **Canvas animated captions:** each word appears when spoken; motion personalities pop / rise / reveal / phrase / none; active-word highlight color / box / scale; emphasis, glossary fixes, safe areas and avoid zones shared with the ASS engine (still the default) | `op captions {engine:"canvas", motion, highlight}`, `direction.captions`, help topic `captions` | `tests/phase18-captions.test.ts`; `evidence/canvas-captions-speech-locked.png` |
| #38, #105 | **Neural subject mattes, text behind the presenter:** MediaPipe selfie segmenter (Apache-2.0, pinned 249 537 B, SHA-256 `191ac952…658b`, optional), temporally stabilized soft matte. The matte goes through the clip's own timing and geometry; original subject pixels are re-composited over `behind` layers. The background and appearance are never altered | scene `behind:true`, beat `behind:true`; the render reports `mattes:n` / `notes` | `tests/phase18-behind-subject.test.ts` on a real public-domain NASA portrait (skipped in CI without the fixture and model; fallback verified); `evidence/behind-subject-real-photo.png` |
| #100 | **Section changes inside continuous speech:** held cut-in, slam wipe (about a 3-frame full cover hides the reframe), or labelled band; no audio cut | direction `section` beat `{change, to, title, quiet}` | `tests/phase18-section.test.ts` (one uncut take, 1.2× framing measured, wipe coverage); `evidence/section-slam-wipe-frames.png` |
| #172 (partial) | Freeze frame with a kinetic title | `freeze` beat `{title}` | compiled; not yet encoded-frame tested |

Found while verifying on frames:
- **Spoken-unit splitting:** it split punctuation into its own unit, so "today." showed its period before the word was spoken. Fixed.
- **Layer key `x`:** it is an offset from the layer position, not an absolute position. Documented through the wipe implementation.

Skills enriched: `typography-and-captions`, `advanced-compositing` (subject mattes), `creative-transitions` (section changes, freeze and title).

## Validation
`tsc` clean · unit 427/433 (the 6 environment-only `chapter_card` cases above) · e2e **102 passed, 0 failed, 1 skipped** (the real-photo matte test without its fixture), with `FRAME_REQUIRE_BROWSER=1`.

## Not done in this slice (continuation point)
- **Partial:** #3 and #24 (demonstration briefs to capture sequences), #50 / #52 / #58 (semantic classification, cold opens, ideation), #98 (follow-through), #102 (automatic camera moves), #130 (true backdrop blur), #150 (spectral noise reduction, source room tone), #172 (dialogue-safe speed ramps).
- **Not started:** #107 / #132 (route automatic stat and icon graphics to scene presets), #115 (feature-aligned match cuts), #173 (diarization), #174 (gesture choreography).
- #34 remains blocked (no stock or generation provider credentials). Creatively unverified items stay open.
- **Environment note:** 6 `chapter_card` preset cases fail in this container identically with and without these changes (font-metrics clipping); Phase 17 CI passed them.

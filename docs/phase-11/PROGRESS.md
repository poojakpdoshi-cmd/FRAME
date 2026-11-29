# FRAME — Phase 11: Universal content understanding (vertical slice)

Branch `feat/phase-11-intelligence` from Phase 10 head `114e8b4` (PR #37). Stacked draft PR; no merge without
approval. Design: [ARCHITECTURE.md](ARCHITECTURE.md). Evidence: `docs/phase-11/evidence/`.

## Implemented (through the public production interface)
- Segment-level content representation with composable attributes, not genre (`packages/story/src/understanding.ts`).
- Evidence-backed opportunities with priority, confidence, asset needs, treatments and alternatives, including
  *preserve the original*.
- Adaptive decisions:
  - captions follow the content (speech present, not already burned in);
  - genuine captures are placed only where the interface is described;
  - decorative punch-ins and graphics are removed in preserve segments;
  - essential visuals survive genre policy.
- Routing: low-confidence purposes aren't acted on; a missing genuine asset becomes an `ask` (input) naming exactly
  what to capture; never a stock or generated substitute.
- Integrated with the Director, Plan/Compiler, asset library (genuine-only rule extended to images), the Inspector
  (`missing-supporting-visual`) and production state (`section:"opportunities"`).
- Fixed: a new production inherited the previous production's overlays.

## Vertical slice — same input, Phase 10 vs Phase 11
`bench/phase11/slice-demo.ts`. Synthetic presenter footage with a scripted transcript (labelled as such); a
**real browser capture of FRAME's own `setup` output** as the genuine asset; a stock "dashboard" image as a decoy.
Full renders; contact sheet in `evidence/slice-p10-top-p11-bottom.jpg`.

| | Phase 10 | Phase 11 |
|---|---|---|
| Visuals placed | 4: the screenshot under the unrelated opening line and under the "80 percent" statistic, a correct one at "Here you can see…", and the **stock image as the product's dashboard** | **1**, exactly at "Here you can see the FRAME setup screen…" |
| Screenshot readability in 9:16 | cover (cropped) | contained over a blurred fill |
| Missing genuine capture ("click the install button in the FRAME dashboard") | silent; stock image used | `ask`: *asset needed 9.5–12.75 s (recommended): a genuine screenshot or screen recording of FRAME showing click, button, dashboard* |
| Captions decision | "informative policy" | "speech present; viewers often watch without sound" |
| Production time | — | 28 s (incl. final render) |

## Generalization on unseen real footage
17 clips never used to write the rules: 15 YouTube-UGC excerpts (Gaming, HowTo ×2, Lecture ×2, News ×2, Sports ×4,
TV, Vertical, Vlog ×2; no audio) and *Tears of Steel* 15–75 s and 185–250 s with subtitles
(`evidence/understanding-eval.json`, `ugc-unseen-sheet.jpg`).

| Decision | Result (agent judgement from frames; not independent) |
|---|---|
| Captions on speech-free clips | 15/15 off ("no speech") |
| Preserve where text, slides, menus or score bugs are visible | essential on Gaming, Lecture ×2, News graphics, HowTo product, hockey score, Vlog poster: all plausible |
| Nothing forced on plain talking heads without speech | HowTo-041c, TV clip: no opportunities |
| Dialogue film (ToS) | captions on; no supporting-visual demands; action stretches preserved |
| Errors found | "follow our passions" labelled a call to action (fixed and tested); "screen" scene type on sci-fi hologram shots makes their preserve *essential* (inherits the scene classifier's limits) |

Cost: understanding takes ≤ 4 ms per clip on top of analysis (12–19 s per 20 s clip; 47–59 s per 60 s ToS segment
with semantic + OCR). Peak whole-process memory for the 17-clip run: 655 MB.

## Not achieved / limits
- **The supporting-visual capability is demonstrated only on scripted speech.** No real footage with product speech
  and genuine captures was available. The user's Google Stitch reel remains unreachable from this session.
- Purposes and referents are keyword, entity and visual-signal heuristics; there is no semantic model.
  Product-name detection needs a repeated or multi-word proper noun, or `constraints.product`.
- Opportunities don't yet include alternative compositions (picture-in-picture, split screen) as executed
  treatments; they are listed as alternatives only (Phases 12 and 16).
- No independent human assessment; real-world creative quality is not established.

## Phase 10 blockers carried forward
No human evaluation on real creator footage; user reel blocked; ggml models unpinned; Windows Python path and
macOS fresh install not run end to end; Hindi/Hinglish and group shots weak; 1:1 speaker crop defect; PR #27
outside the stack.

## Validation
`tsc` clean · unit 287/287 · e2e 91/91 (new: `tests/phase11-understanding.test.ts`,
`packages/story/test/understanding.test.ts`) · CI: see PR.

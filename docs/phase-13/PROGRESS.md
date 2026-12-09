# FRAME — Phase 13: Visual asset acquisition (vertical slice)

Branch `feat/phase-13-assets` from Phase 12 head `166e709` (PR #39). Stacked draft PR; no merge without approval.
RTK, Context Mode and Codebase Memory MCP remain disabled, as decided.

## Architecture (implemented)
```
understanding (Phase 11) → visual requirement (acquire.ts) → discovery (library) → acquisition
   ├─ authorized browser capture (FRAME's own signed-out Chromium via a local Playwright; capability-discovered)
   ├─ agent / user fulfilment: video_plan {mode:"produce", action:"fulfill", id, requirement, path|url}
   └─ stock / generation: not configured, and refused for genuine needs
→ verification (type, size, ≥ 480×270, not blank, not duplicate; a captured page must show the named parts)
→ library entry with provenance, acquisition {method, source, requirement, production, authenticity
  captured|declared, annotated, title}, sha256, licence (declared, never auto-verified)
→ production resumes; only library-dependent stages recompute (strategy, plan, assets and downstream)
→ Phase 12 treatments: card | split | PiP | full frame → render → Inspector → corrections
```
- **Requirements** (`section:"requirements"`) list, for each visual requirement: time span, priority, the genuine flag, status (`satisfied`/`open`/`acquired`/`unavailable`) and the available providers, each with the reason it is or isn't available. They also carry the exact fulfil call for an agent and the last three attempts with outcomes. The production `ask` points to this section.
- **Capability discovery.** Browser capture is offered only when Playwright is resolvable on this machine, the user authorized hosts (`constraints.capture.hosts`), and a URL is mapped by requirement, product or `*`. FRAME doesn't assume every MCP client has a browser: without one, the agent or user path remains, with exact instructions.
- **Incremental resume.** The library signature (ids, hashes, genuine flag, licence status) is now an input of the strategy, roughcut (plan) and assets stage hashes. The e2e test confirms that after a fulfil, ingest, intelligence and brief are **not** recomputed.

## 13.0 Phase 12 closure
| Item | Status |
|---|---|
| Dedicated rounded speaker card + general picture-in-picture | **Done.** New `media_pip` preset: the screen (still or recording) at the largest readable size, plus the presenter's own synchronized footage in a rounded speaker card, clear of captions. It is a treatment candidate in `chooseTreatments`. |
| Reusable media compositions | card, split and PiP all accept image **or video** (screen recordings) as the primary medium (`mediaVideo`, `in1`) |
| Animated composition execution | compositions render with their keyframes; shown in the Phase 12 and 13 renders |
| Graphics rendering performance | **Not done.** The Phase 12 slowdown (final render about 2×) was not profiled or optimized in this phase. |
| Reliable genuine screenshot presentation | contained fit only; verification rejects blank, tiny and duplicate captures and mismatched pages |

## Security (13.7)
- **URLs:**
  - http(s) only, and plain http only on loopback;
  - no credentials in URLs;
  - exact host allowlist, re-checked on every main-frame navigation and redirect.
- **Browser:**
  - a fresh context with no cookies and no stored sign-in;
  - downloads cancelled, service workers blocked;
  - bounded viewport, 20 s timeout, 20 MB capture limit.
- **Untrusted data:** page text is used only to check that the page shows the requested parts. The page title is stored truncated as metadata and never interpreted; the test page carries an injection comment, to no effect.
- **Path containment:** files go through `resolveSafePath` media roots.
- **Limits:** acquired media is capped at 25 MB per image and 500 MB per video.
- **No uploads:** nothing is uploaded, and no paid API or generation provider is called.
- **Unchanged:** the memory-aware scheduler and dependency checks.

## Validation
- **Unit:** `packages/engine/test/acquire.test.ts` (3 tests):
  - URL authorization (file:, javascript:, credentials, plain-http non-loopback and unauthorized hosts are refused);
  - provider discovery and refusal of stock/generation for genuine needs;
  - verification rejects blank, tiny, duplicate and non-media files;
  - page-content mismatch.
- **Presets:** 60/60, including PiP. **Treatments:** PiP chosen when a presenter is detected, with the speaker card in sync.
- **e2e:** `tests/phase13-acquisition.test.ts`, the complete acquisition-to-render workflow through the public interface (synthetic footage, local test pages):
  1. FRAME captured the authorized loopback page itself (`method: browser`, `authenticity: captured`, source URL, sha256).
  2. The "install button in the dashboard" requirement was **rejected for the same page** ("the captured page does not show button, dashboard") and stayed open with exact instructions.
  3. A blank agent capture was rejected ("blank capture (luma σ 0.0)").
  4. A valid agent capture was admitted (`declared`).
  5. The production resumed without recomputing ingest, intelligence or brief, and rendered the final cut with both visuals.

  The browser part is skipped automatically where Playwright isn't installed (CI); the agent path runs everywhere.
- **Evidence:** `evidence/browser-capture-setup-page.png`, `acquired-render-sheet.jpg`, `library-provenance.json`, `requirements.json`.
- **Suite results:** `tsc` clean · unit 315/315 · e2e 93/93 · CI: see PR #40.

## Phase 12 vs Phase 13, identical inputs
`bench/phase13/compare.ts` was run against both trees. Inputs: synthetic footage, scripted speech naming two FRAME screens, and a loopback page showing FRAME's setup screen, with capture authorized for 127.0.0.1. Contact sheet: `evidence/compare-p12-top-p13-bottom.jpg`; output: `compare-p12.json` / `compare-p13.json`.

| | Phase 12 | Phase 13 |
|---|---|---|
| Setup-screen line (essential) | nothing placed; `ask` for a capture | **captured by FRAME** from the authorized page, verified, admitted (`captured`) and placed as a floating card |
| Dashboard line (recommended) | `ask` | the same page was **rejected** ("does not show button, dashboard"); still an `ask` with an exact fulfil call |
| Library after the run | empty | L1 with source URL, sha256 and requirement |
| Production time | 32.4 s | 58.3 s, includes capture plus a composition render. Both runs were concurrent with the unit suite, so the timing is indicative only. |

## Not achieved (disclosed)
- **13.1:** no semantic embeddings or multimodal model were evaluated. Requirements still come from Phase 11's heuristics, and no held-out comparison was run.
- **13.2:** licensed stock, product imagery, maps, icons and generation providers are interface entries only (`available: false`). Screen *recording* acquisition is not implemented; recordings supplied by an agent are accepted and composed.
- **13.3:**
  - cursor highlighting is limited to an outline on a CSS selector, recorded as `annotated`;
  - there are no timestamped interaction sequences;
  - viewport and region capture are implemented.
- **13.4:** no visual-similarity or entity-model retrieval. Selection still uses keyword and UI-part evidence plus the Phase 12 rule that named parts must match. Previously unseen subjects were not tested.
- **13.8:** **no real creator footage and no human evaluation.** The user's Google Stitch reel is still unreachable from this cloud session. Reproducible local procedure:
  1. On the user's machine, import the reel and a transcript.
  2. Run `video_plan {mode:"produce", action:"start", constraints:{capture:{hosts:["stitch.withgoogle.com"], urls:{"Google Stitch":"https://stitch.withgoogle.com/"}}}}`.
  3. Then run `section:"requirements"` and `fulfill` for anything that needs a signed-in screen.

  Precision and recall were not measured on a held-out set.
- **13.9:** composition rendering was not profiled or optimized. Provider tokens: none (no external model calls).

## Blockers carried forward
- No human evaluation on real creator footage.
- The user reel is unreachable.
- ggml models are unpinned.
- Windows Python path and macOS fresh install are not tested end to end.
- Hindi/Hinglish and group shots are weak.
- 1:1 speaker crop defect.
- PR #27 is outside the stack.
- Phase 12: composition render time is about 2× and not optimized.

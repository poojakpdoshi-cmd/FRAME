# Validation

Phase 15 handoff baseline: remote branch and supplied commit match; local working tree was initially clean. The parent of the Phase 15 stack is Phase 14 `523b191`. Actions run [46283386561](https://github.com/poojakpdoshi-cmd/tmep/actions/runs/46283386561) completed **6/6 successful**.

Local baseline type checking passed. The first baseline unit run passed 325/327: Chromium's package was present but its default executable was absent, and FFmpeg 7 rejected an effect/xfade graph's cleared frame-rate metadata. Using installed Chromium via `FRAME_CHROMIUM=/usr/bin/chromium` and reasserting CFR fixed these. A subsequent regression run passed 327/327, zero skips. New source-planning tests pass 3/3; targeted treatment tests pass 6/6; unit-span inspection passes; the public multi-source MCP integration passes; Phase 7 correction and Phase 15 long-form integration tests pass 3/3 combined, including encoded-before/after correction records and selective chapter revisions. Type checking remains clean.

Local regression coverage after the final changes:

- **333 unit cases covered successfully** across the full suite and a targeted rerun. The last full run passed 332 and cancelled one heavy Phase 3 render at its unchanged 120-second timeout while other suites shared CPU. That render passed on rerun in 110.3 s (the two-case file passed 2/2). An earlier 331-case full run passed without skips before the final comparison/criticism regressions were added.
- **97 end-to-end cases covered successfully** across the 96-case full render suite, a fixed-test rerun and the additional multi-source case. The full run passed 95/96; the failure exposed the changed public `static-stretch` record identifier. The old identifier was restored, a separate `evidenceId` retains precise identity, and the existing test then passed with encoded baseline/candidate verification. The additional public multi-source test passed separately.
- The latest targeted composition/acquisition/multi-source group passed 3/3; correction/range verification passed 3/3. Source/treatment/editorial tests and caption/scene checks passed. Type checking and `git diff --check` are clean.

A single all-green local full-suite run was not repeated after these targeted fixes. The latest six-job CI matrix runs the complete suite against the PR head; its authoritative live status is [PR #43 checks](https://github.com/poojakpdoshi-cmd/tmep/pull/43/checks). Superseded runs from this draft were cancelled to release capacity. No test deadline was relaxed. No production-readiness claim is made.

The public integration regression uncovered and fixed source-duration and early-caption-policy defects before the draft was prepared. The test requires a non-video-first input, secondary-source graphic generation, actionable genuine acquisition requirements, source-scoped compression, a rendered preview and explicit caption compliance.

The segment Inspector regression uses an actual `[2,4]` encoded span requested as `[2.4,3.2]`, verifies public MCP inspection does not compare against the full six-second timeline, and rejects invalid spans. Layout checks remain global. Candidate acceptance fails if rendered frame/audio/contrast decoding fails.

## Demonstration limits

`bench/phase16/demo.ts` uses the public MCP tools for both versions, exactly the same source files and measured synthetic word placements. Its screen capture is an actual local integration-fixture page, labelled as such, not a real product/customer example. Audio uses local FFmpeg flite when available (tone fallback explicitly recorded). Complete outputs with audio are retained under the evaluation project folders. No contact sheet is substituted for those MP4s.

The requested creator footage and independent human review remain unavailable. These demonstrations establish integration/correctness, not professional real-world editing quality. See `LOCAL_EVALUATION.md` for the reproducible procedure on C:.

# Validation

Phase 15 handoff baseline: remote branch and supplied commit match; local working tree was initially clean. The parent of the Phase 15 stack is Phase 14 `523b191`. Actions run [46283386561](https://github.com/poojakpdoshi-cmd/tmep/actions/runs/46283386561) completed **6/6 successful**.

Local baseline type checking passed. The first baseline unit run passed 325/327: Chromium's package was present but its default executable was absent, and FFmpeg 7 rejected an effect/xfade graph's cleared frame-rate metadata. Using installed Chromium via `FRAME_CHROMIUM=/usr/bin/chromium` and reasserting CFR fixed these. A subsequent regression run passed 327/327, zero skips. New source-planning tests pass 3/3; targeted treatment tests pass 6/6; unit-span inspection passes; the public multi-source MCP integration passes; Phase 7 correction and Phase 15 long-form integration tests pass 3/3 combined, including encoded-before/after correction records and selective chapter revisions. Type checking remains clean.

Final local unit run: **331/331 passed, zero skipped**. Type checking is clean. The full render suite and Phase 16 cross-platform CI remain running; results will be updated. No production-readiness claim is made. A further source-relevance regression verifies that an unrelated cutaway cannot satisfy a genuine interface requirement.

The public integration regression uncovered and fixed source-duration and early-caption-policy defects before the draft was prepared. The test requires a non-video-first input, secondary-source graphic generation, actionable genuine acquisition requirements, source-scoped compression, a rendered preview and explicit caption compliance.

The segment Inspector regression uses an actual `[2,4]` encoded span requested as `[2.4,3.2]`, verifies public MCP inspection does not compare against the full six-second timeline, and rejects invalid spans. Layout checks remain global. Candidate acceptance fails if rendered frame/audio/contrast decoding fails.

## Demonstration limits

`bench/phase16/demo.ts` uses the public MCP tools for both versions, exactly the same source files and measured synthetic word placements. Its screen capture is an actual local integration-fixture page, labelled as such, not a real product/customer example. Audio uses local FFmpeg flite when available (tone fallback explicitly recorded). Complete outputs with audio are retained under the evaluation project folders. No contact sheet is substituted for those MP4s.

The requested creator footage and independent human review remain unavailable. These demonstrations establish integration/correctness, not professional real-world editing quality. See `LOCAL_EVALUATION.md` for the reproducible procedure on C:.

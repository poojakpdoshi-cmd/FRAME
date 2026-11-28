# FRAME Phase 8 — Validation

| Check | Result |
|---|---|
| Type check | clean |
| Unit `npm test` | 276 / 276 (Phase 7: 273); new `story/test/creative.test.ts` (understanding, bounded candidates, order constraints, must-keep, review gate) |
| E2E `npm run test:e2e` | 87 / 87; new `phase8-direction` (hook-first structure with retake removed, compact view, accepted creative revision with preview, policy refusal in cinematic); Phase 6/7 production tests unchanged |
| Confidence / fallback | scene abstention (0.4), speaker abstention (25 % coverage), transcript review gate, refused alternatives, near-tie open decisions — all exercised in tests or the real-footage runs |
| Compatibility | MCP surface 10 tools; `tmep/1`, `.tmep/`, `TMEP_*` unchanged; Phase 7 strategies without `story` still run (rough cut falls back to pause removal) |
| Security / bounds | no new runtime network access or downloads; music only from user-imported audio; creative revisions ≤ 3 per production, each tried once; per-production lock unchanged |
| Render correctness | Phase 8 reproduces Phase 7's ranges, durations and loudness on both real segments |
| Paid API calls | none |
| CI | **6/6 success** at `2b2b4e5` (run 46201640536); the earlier `1696ca1` run failed one e2e test (dropped-sentence count), fixed in `2b2b4e5` |

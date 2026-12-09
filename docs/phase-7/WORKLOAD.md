# FRAME Phase 7 — External-agent workload (7.7)

`bench/phase7/workload.ts`, evidence `evidence/workload.json`. Real footage (`tos-15-75.mp4`) with two planted
objective defects (a cut through a word, an unauthorized colour look). Payload is estimated with
`bench/tokens.ts` (offline BPE-like estimate, ±20 %; ratios are what matter). **Provider-reported tokens:
none** — no authorized model integration exists here and no paid API call was made.

| Workflow | Tool calls | Agent-written | Agent-read context | Wall time (tools only) | Objective defects after |
|---|---|---|---|---|---|
| Agent verifies (Phase 6 division of labour): produce → inspect → write fix ops → render range → re-inspect | 7 | 509 tok | 1 948 tok | 15.9 s | 0 |
| FRAME verified correction (one production call) | **3** | **335 tok (−34 %)** | **948 tok (−51 %)** | 21.0 s | 0 |

- FRAME's wall time is higher because it verifies each fix separately (one revision, one range preview and one
  re-inspection per finding, ≈ 3.4 s each); the agent path's time excludes the agent's own reasoning latency,
  which an LLM agent would add per call.
- Correction cycles: 1 (both fixes accepted in the first cycle). Generated code by the agent: none in either
  path (ops are data).
- Production runs (PRODUCTION_EVAL.md): 3 calls per reel in both versions; Phase 7's request is 47 tokens longer
  (the `min` constraint and its echo).

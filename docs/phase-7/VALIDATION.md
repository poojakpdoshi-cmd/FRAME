# FRAME Phase 7 — Validation

| Check | Result |
|---|---|
| Type check `npx tsc -p tsconfig.json` | clean |
| Unit `npm test` | **273 / 273 pass** (Phase 6: 267) — new: speaker (7), editorial Inspector (4), Director Phase 7 (1), preflight |
| E2E `npm run test:e2e` | **86 / 86 pass** — new: `phase7-preflight`, `phase7-correct` (verified corrections through the production API) |
| CI | 6/6 (ubuntu / windows / macOS × Node 22 / 24) on every Phase 7 push so far; final head: see PR #34 checks |
| PR #33 (Phase 6) | Windows / Node 22 failure at `66663ca` re-run once after the root cause was understood: 6/6 success (run 46168573400) |
| MCP surface | 10 tools (unchanged, test-enforced); production stays `video_plan {mode:"produce"}` |
| Compatibility | `tmep/1`, MCP key `tmep`, `.tmep/`, `tmep` bins and `TMEP_*` aliases unchanged; Phase 6 strategies without `sfx`/`framing` still load |
| Security / bounds | no new network access at runtime; the face-landmarker model is listed with size, licence and SHA-256 and downloads only with `confirm`; mouth pass skipped above 15 min; per-production lock, cancellation and resume unchanged; footage, models and renders kept out of Git (evidence holds JSON and small contact sheets, 348 KB) |
| Paid API calls | none |

## Targets met / missed
| Target | Result |
|---|---|
| Scene classification ≥ 85 % | **missed**: 69.6 % on untouched frames (Phase 6 66.3 %); group shots 0/6, close-ups 2/6 |
| Clean conversational speech WER ≤ 15 % | met on clean **read** speech (9.6 %); conversational not measured (no reachable licensed set) |
| Noisy speech measured separately | film dialogue 33.4 % in dialogue regions (Phase 6 52.7 %) |
| Multilingual / Hinglish | Hindi 34.6 % (missed); Hinglish not measurable |
| Active-speaker framing on labelled dialogue | speaking face in crop 0.44 → 0.96; two-shot speaker 0.92 when decided, coverage 0.71 |
| Phase 7 better than Phase 6 on the frozen rubric | 27 vs 26 and 29 vs 28 (agent-only, weakly blinded); not an independent human assessment |

# FRAME Phase 11 — Gap analysis and creative-intelligence architecture

## Gap analysis of Phases 0–10 (what the Google Stitch failure exposed)
| Area | Before Phase 11 | Consequence |
|---|---|---|
| Asset decisions | `plan.ts` matched library assets to **every sentence** by keyword; unmatched sentences of ≥ 3 words produced generic image requests | screenshots under unrelated lines and statistics; noisy requests |
| Requests | `plan.requests` were computed but **never reached the production's `ask`** | the user was never told a genuine screenshot was needed (the Stitch failure) |
| Genuineness | enforced only for videos and screen recordings | a stock *image* could stand in for a product interface |
| Need | no notion of whether the audience needs to see something, or of what the footage already shows | decoration instead of communication; graphics over on-screen text |
| Captions | genre policy | captions forced on speech-free or already-captioned footage |
| Genre | the architecture's main switch | unfamiliar or hybrid formats fall into the wrong template |
| Production isolation | a new production inherited overlays from an earlier one (pre-existing bug) | stale b-roll in new edits |

## Design (logical responsibilities, one shared record — no new external agents)
```
transcript + footage analysis (shots, scene types, OCR text, presenter, motion) + library
   └─ understanding.ts
        segments: purpose (with evidence + confidence), referents (product, interface, action, figure),
                  what is visible (scene, on-screen text, presenter, motion), density
        opportunities: supporting-visual | motion-graphic | preserve | emphasis  (+ captions decision)
                  each: at, purpose, priority (essential / recommended / optional), confidence, evidence,
                  need {describe, genuine, found asset}, treatment, alternatives
   └─ Director: captions from content; missing genuine assets → `ask` (input); decisions logged
   └─ Plan: genuine captures placed only where needed (contained over a blurred fill); decorative items removed
            from preserve segments; essential visuals survive a no-assets genre policy
   └─ Inspector: missing-supporting-visual (advisory) for essential needs left unmet
   └─ Production: stored in the strategy (stage-hashed), `section:"opportunities"`, compact `ask`
```
- **Routing:** each opportunity carries a confidence. Purposes below 0.5 aren't acted on. A missing genuine asset
  is an external `input` question, never a substitute. Taste calls stay `creative` questions.
- **Genre:** stays as a policy signal (budgets, pacing); content evidence now overrides it for captions and
  essential visuals.
- **Honesty:** all rules are transparent heuristics over measured signals. No language model is called, and no
  semantic understanding is claimed beyond keyword, entity and visual-signal evidence.

## Deferred to later phases (by the roadmap)
Procedural design system and new compositions (Phase 12); asset acquisition through external integrations
(Phase 13); transition and audio intelligence (Phase 14); long-form hierarchical understanding (Phase 15);
bounded creative alternatives for opportunities (Phase 16).

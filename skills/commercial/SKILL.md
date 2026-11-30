---
name: commercial
description: Craft high-conversion launch spots and promos with <2s hooks, crisp proof beats, brand styling, and end-card CTAs.
---

# Commercial & Promo Playbook

## When & Why
Use for product launches, ad creatives, and landing-page spots (`genre: "product" | "informative"`, typically `15-60s`).

## End-to-End Playbook
1. **Anchor Brand & Proof**: pass `constraints.brand` (`accent`, `panel`, `head`, `body`, `profile`), `constraints.product`, and `constraints.glossary` so typography, palette, and ASR spelling match brand guidelines.
2. **Tight Narrative Arc (`frame.direction/2`)**:
   - **0-2s (`hook`)**: bold visual + claim (`kinetic_title` or `keyword_pop`, hero `>= 80px` at 1080x1920) — satisfy `empty-hook-frame` and `weak-hook`.
   - **Middle (`proof`)**: rapid alternation of genuine `ui` / `focus` zooms, `stat` (`stat_counter`), `compare` (`leftPoints` vs `rightPoints`), and varied shot scales (`wide`/`medium`/`close`). Keep designed visuals frequent (`>= 3-5/min`) while respecting contrast and breathing room.
   - **Final 20% (`end_card`)**: crisp offer/CTA (`cta-misplaced` blocks premature mid-roll CTAs).
3. **Sonic Energy**: pair beat-synced `music` (`beatGrid()`), subtle `riser`/`whoosh` entrances, and `audio {target:"reels"|"youtube", twoPass:true}` (`-14 LUFS`, `<= -1.0 dBTP`).

## Required Validation
Inspect every beat frame via `video_inspect {what:"review"}`, submit visual refinements via `action:"critique"`, and verify zero `product-not-demonstrated`, `cta-misplaced`, or `under-designed` findings before `until:"final"`.

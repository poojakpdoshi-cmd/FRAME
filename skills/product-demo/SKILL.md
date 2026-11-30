---
name: product-demo
description: Produce high-clarity product and software demos with CDP UI capture, region zoom, glossary ASR, and coverage QA.
---

# Product Demo Playbook

## When & Why
Use when demonstrating software, tools, workflows, or physical products (`genre: "product"`). Talking about a product without showing genuine UI or visual proof triggers `product-not-demonstrated` (an objective defect in `genre:"product"`).

## End-to-End Playbook
1. **Glossary ASR First**: `video_transcribe {assets:[...], glossary:["<Product>", "<Feature>", ...]}` so Whisper prompts match product nouns cleanly.
2. **Capture Live UI / Assets**:
   - Use `video_plan {mode:"produce", action:"capture", url, hosts, selector, title, tags:[product]}` to capture crisp `deviceScaleFactor: 2` UI screenshots with named DOM `regions` (or import recorded flows via `video_import {library:{..., genuine:true}}`).
   - Verify assets with `video_inspect {what:"library", action:"locate", find:product}`.
3. **Plan & Direct (`frame.direction/2`)**:
   - Start `video_plan {mode:"produce", action:"start", asset|assets, genre:"product", goal, constraints:{product, glossary}}`.
   - Map `section:"script"` proof points to `ui` (`ui_demo`), `focus` (`media_focus` zooming cleanly onto `region`), `split`, `pip`, `compare`, and `stat` (`stat_counter`) beats.
   - Open with the viewer outcome (`hook`), keep CTA cleanly at the end (`end_card` in final 20%), and include a subtle ducked `music` bed.
4. **Review & Correct**:
   - Run `video_inspect {what:"review"}` and `video_inspect {what:"qa", genre:"product", goal}`.
   - Check that every spoken feature has matching video/UI/region proof, UI text stays readable on portrait/landscape ratios, and `likely-misrecognition` / `under-designed` are zero.
   - Submit `action:"critique"` findings if needed, then `until:"final"`.

## Prohibitions
- **No unillustrated claims**: never leave >5s of feature narration without UI/demo evidence in `genre:"product"`.
- **No synthetic mockups labelled real**: keep `genuine:true` strictly for authentic captures/recordings.

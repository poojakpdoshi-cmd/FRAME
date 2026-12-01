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
2b. **Speech-choreographed demonstration (`frame.demo/1`)**: after `until:"roughcut"`, describe the flow in product terms and tie each step to its spoken phrase:
   `video_plan {mode:"produce", action:"demo", id, hosts:["app.example.com"], demo:{url, title, focus:"zoom", redact:[".account-id"], steps:[{do:"type", target:{role:"textbox", text:"Email"}, value:"demo@example.com", expect:{selector:"#email:valid"}, say:"@type your email", callout:"Your email"}, {do:"click", target:{text:"Export report"}, expect:{text:"Report ready"}, say:"@press export", callout:"Export"}]}}`.
   - Target by accessible name / visible text / ARIA role before CSS; every `click`/`type` needs an `expect` the page must reach. An unreachable state or missing element rejects the brief (`rejected:[...]`): fix the brief, never fake the screen.
   - Each step is held until the next one is spoken, so the cursor, taps and callouts land on the words; the scene starts `lead` (0.8 s) early so the cursor travels in.
   - The result is a `ui` beat in the direction (persists across revisions). After a re-cut changes the spacing of the spoken steps, the beat reports the drift: run `action:"demo"` again.
   - Redaction applies to every recorded frame; keep secrets (account ids, emails, tokens) in `redact`. Use only pages the user authorized (`hosts`); signed-in pages need the user's own capture.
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

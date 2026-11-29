---
name: frame-production
description: Produce, inspect and correct a finished video with FRAME's production pipeline in a few compact calls, instead of writing FFmpeg or editing scripts.
---

# FRAME production (agents)

## When
Use whenever you are asked to edit footage into a reel, short or cut. Don't write FFmpeg, Python or shell editing
scripts: FRAME already handles cutting, captions, framing, graphics, audio, rendering and QA locally.

## Steps (usually 3–4 calls)
1. **Readiness, once per machine:** `video_doctor {setup:true}`. If `ready.speech` is false, tell the user the
   install option and its size from `next`. Never download without their approval
   (`video_doctor {setup:true, install:[...], confirm:true}`). Alternatively they can provide subtitles.
2. **Import and transcribe:** `video_import {paths:[...]}`, then `video_transcribe {asset:"v1"}`, or
   `{asset:"v1", file:"subs.srt"}`.
3. **Produce in one call:** `video_plan {mode:"produce", action:"start", id:"reel", asset:"v1", genre, constraints:{target, min, ratio, captions, …}, until:"final", detail:"minimal"}`.
   Genres: informative | educational | product | podcast | cinematic | sports. Put the user's explicit
   wishes in `constraints`; they always win.
4. **Read only what you need:**
   - `objective: 0` and an empty `ask` → deliver `output`.
   - `ask` items: `creative` (taste; decide yourself or ask the user), `review` (a human must check, e.g.
     captions from an unverified engine), `input` (missing material).
   - For details use `video_plan {mode:"produce", action:"status", id, section:"quality"|"decisions"|"routes"|"timeline"|"stage:<name>"}`;
     never pull the whole project.
5. **Revise:** `action:"revise", constraints:{…}` or `overrides:{stage:{ops|drop|skip}}`; only affected stages recompute.
6. **Reuse a look:** `action:"approve", name:"my-style"`; later `profile:"my-style"`.

## Rules
- Don't change backgrounds or apply colour looks unless the user explicitly allows it (`allowLook`, `allowBackgroundChange`).
- Never fabricate product demonstrations; use genuine recordings only.
- Report FRAME's limits honestly: zero objective findings is not proof of creative quality.

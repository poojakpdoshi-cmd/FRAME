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
5. **Direct the edit (you are the creative director).** FRAME's own heuristics only add visuals where keywords
   trigger them; a professional edit needs your judgement. Run to `until:"roughcut"`, then read
   `section:"script"` (every sentence with a stable id and its time in the edit) and `section:"opportunities"`.
   Decide, beat by beat, what the audience must SEE, and send one `action:"revise", direction:{beats:[…]}, until:"preview"`:
   - `at`: `"@spoken phrase"`, `{sentence:"v1:7"}` (stable across re-cuts), `w:N` or seconds; `d` in seconds;
   - `kind`: `title` / `keyword` (your wording), `lower_third`, `card` / `split` / `pip` (a genuine screen or recording:
     `asset:"library:L3"`), `chart` (only spoken figures), `steps`, `ui` (screenshot + clicks you located), `callout`,
     `broll`, `punch`, `transition` (at a cut), `sfx` (pop|click|ding|whoosh|riser|swoosh), `preserve` (keep clean);
     `focus` (a genuine screen full-frame at a readable size; a `card` too small to read is promoted to it, see `note`);
     `list` (`items:[{text, at:"@phrase", swatch?:["#hex",…]}]`, `mark` x|check|num|dot, `strike`): rows arrive as each
     is spoken — tips, steps, features, or things to avoid struck through;
   - write titles of ≤ 4–5 words per 2 s on screen; FRAME adds a plate when the footage behind can't give 4.5:1 contrast;
   - transcribe with `lang` and a `prompt` naming the product and jargon (whisper mishears names: "Stitch Skins");
   - user constraints win: a `punch` is refused when zooms were declined;
   - `why` for every beat. `mode:"replace"` drops all heuristic visuals; `"augment"` (default) lets your beats win where they overlap.
   Check `section:"direction"` (each beat compiled or refused, with the reason) and the rendered preview, then refine.
   Restraint is a decision: no beat is better than a decorative one. Missing genuine screens become `input` asks —
   never substitute stock or generated images for a real product.
6. **Revise:** `action:"revise", constraints:{…}` or `overrides:{stage:{ops|drop|skip}}`; only affected stages recompute
   (a direction change recomputes only the visual stages and re-renders only the changed parts).
7. **Reuse a look:** `action:"approve", name:"my-style"`; later `profile:"my-style"`.

## Rules
- Don't change backgrounds or apply colour looks unless the user explicitly allows it (`allowLook`, `allowBackgroundChange`).
- Never fabricate product demonstrations; use genuine recordings only.
- Report FRAME's limits honestly: zero objective findings is not proof of creative quality.

---
name: kinetic-typography
description: Choreograph word-level and character-level kinetic titles, speech-synchronized type entrances, inline accent spans, and readable hold formulas.
---

# Kinetic Typography

## When & Why
Use for cold-open hooks, isolated high-impact thesis phrases (`keyword`), spoken lists (`list`), pull quotes (`quote`), and custom typographic scenes where typography carries editorial energy and rhythmic emphasis. Avoid continuous kinetic typography over subtle observational footage where stillness serves the story better.

## Professional Craft Rules
- **Match motion style to message energy**:
  - `mask-rise` (line/word mask reveal): crisp editorial poise; great for chapter cards and pull quotes.
  - `typewriter` (fast char reveal): technical cadence; pairs with `mono` code/product terms.
  - `pop-emph` (punchy overshoot): stressed hooks and hero keywords (`keyword_pop`, `stat_counter`).
  - `highlight-sweep` (background wipe/sweep): clean explanatory callouts in calm or minimal edits.
- **Sync key words directly to speech (`by: "spoken"`)**: Inside custom `VisualScene`s, set `anim.by: "spoken"` so each word lands at its exact `TlWord.s` onset (~1–3 frames anticipation), or anchor individual `list` rows (`items: [{ text, at: "@phrase" }]`).
- **Hold-time formula**: Ensure settled dwell satisfies `d >= words / 3 + 0.6` s (short punches minimum `1.3 s`, multi-line statements `2.5–4.5 s`) so viewers finish reading without eye strain (`text-too-fast`).
- **Highlight only what earns weight**: Use `*accented*` inline spans for the 1–2 pivotal words rather than animating every word identically. In burned captions, configure `constraints.captions` (`{ burn, style, pos, emphasis, emphasisWords, color, accent, font, size, upper }`)—when omitted, FRAME extracts glossary/numeric key terms plus acoustic PCM prosody stress peaks automatically so key terms stand out cleanly (`unemphasised-key-term`).

## Common Failure Patterns
- Running kinetic titles past the speaker's phrase boundary or faster than 3.5 words/s.
- Putting bare unbacked kinetic titles at exact lower-third caption y-coordinates where captions clash (`competing-text`).
- Identical fade-up motion on every single beat regardless of emotional beat.

## Executable FRAME Operations
```json
{
  "at": "@important phrase",
  "kind": "keyword",
  "title": "Zero *Manual* Keyframes",
  "textMotion": "pop-emph",
  "sizeTier": "hero",
  "d": 1.8
}
```
- Speech-locked scene typography: `{ kind: "text", text: "Ship Clean Edits", anim: { by: "spoken", d: 0.25, e: "back", overshoot: 0.14, from: { o: 0, y: 0.35, s: 0.92 } } }`.

## Expected Result & Verification
Words land cleanly in rhythm with voice inflection, stressed nouns pop in `$accent`, and settled text remains legible without fighting captions. Check `text-too-fast`, `caption-duplicates-title`, and `low-contrast-text` via `video_inspect { what: "qa" }` plus frame-by-frame inspection via `video_inspect { what: "review" }`.

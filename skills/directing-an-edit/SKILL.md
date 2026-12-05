---
name: directing-an-edit
description: The director's method for any edit, in any genre - understand the footage, decide what not to do, build one design system, cut, place type in the frame's own space, inspect at phone size, critique, revise. Load this first; load the craft skills it points to as needed.
---

# Directing an Edit

FRAME's genre tables, presets and QA codes are tools. They do not make an edit good, and "zero objective findings"
does not mean the edit is good. This skill is the method a professional editor uses. Follow it in order; every
decision you make should have a reason you can state in one sentence about *this* footage.

## 1. Understand before touching anything

Before any `video_edit`:
1. **Read the words.** Run `video_transcribe` on every take and read the transcript as text.
   - Write the piece's point in one sentence.
   - Rank the lines by strength.
   - Mark recognition errors. Fix them with `fix` ops, and only when you are sure. Flag the doubtful ones, don't guess.
2. **Look at the pictures.** Run `video_inspect { what: "footage" }` and pull a few frames from each source.
3. **For every source, note:**
   - **Composition:** where the subject sits, and where the frame is *empty* (wall, sky, desk). The empty space is where type can go.
   - **Text already burned in:** titles and captions in reposted clips. Hide or crop them; never stack yours on top.
   - **Mirroring:** front-camera footage often reads backwards (shirt print, signs). Un-mirror it with `frame { flip: true }` on those clips only.
   - **Resolution:** a 478×850 phone take will be soft at 1080×1920. Don't punch in on it.
   - **The subject's real size in the frame:** a keynote filmed wide puts the important thing in a narrow strip.

## 2. Decide what not to do

A professional default is to *leave the footage alone*. Add something only when you can name what it does for the viewer:
- **No zoom schedule.**
  - A push-in is allowed when it reveals something (a subject that is too small) or marks the single key statement.
  - Never use one to "add energy" to a hold.
  - A well-delivered 15 s line can stay on one frame.
- **No stock sound effects.** SFX are opt-in (`sfx: true`). A pop on every graphic is a template, not sound design.
- **No transitions between talking-head takes.** Use a straight cut on a word boundary.
- **Jump cuts at identical framing are acceptable.** Creator and explainer audiences read them as pace. Alternate the scale only when a cut visibly lurches.
- **No graphic that restates what is being said at the same moment,** and no card that covers the product or the speaker.
- **Never repeat the same text twice on screen at once.** For example, don't show a header and a caption both saying "Kyber Galaxy".

The production pipeline follows the same rules:
- `static-stretch`, `repetitive-framing` and `unused-frame-space` come back as **proposals** (verdict `proposed`, with their ops). They are never auto-applied.
- Clearing them proves nothing, because any added motion clears them.
- Apply one only if you agree with it after looking at the frames.

## 3. Story

- **Opening:** open on the strongest line, not the warm-up ("I mean seriously…").
- **Order:** keep the speaker's argument order unless reordering makes it clearer.
- **Proof:** answer a claim with evidence footage (the keynote, the product, the screen), not with an illustration.
- **Cuts:**
  - Cut on word boundaries with 2–4 frame handles.
  - Snap cut points to frames (`Math.round(t * fps) / fps`), so scenes and caption ranges line up with real frames.
- **Ending:** end on the line that resolves the piece, then the call to action.

## 4. One design system per edit

Decide it once, write it down, and use nothing outside it:
- **Fonts:** one family for text (resolve a role, for example `grotesk` / `news-condensed` / `semibold`). A second family only for a deliberate contrast.
- **Size ladder:** three sizes, about 1.6× apart. For example: chapter kicker 38 px with tracking 0.14, uppercase, in the accent colour; headline 88 px condensed; speech captions about 64 px.
- **Colours:** one ink and one accent.
  - On a light wall, use dark ink with no stroke (`captions { stroke: 0 }`).
  - Over busy footage, use a stroke or `shadow: true`.
- **Hierarchy:** headline and captions must differ in size, width or colour, not just position. If they look alike, they read as two caption lines.
- **Phone size:** type must be readable on a phone. QA converts every size to points on the viewing screen (`packages/render/src/legibility.ts`).
  - About 31 px at 1080 wide portrait is 11 pt, the minimum for readable text.
  - Below about 25 px (9 pt) it is an objective defect.

## 5. Put type in the frame's own space

- Find the empty region from step 1 and place type there, using the scene layer's `x`/`y` and `captions { y: 0.26 }`.
- Type should never cover the face, the hands, the product or busy prints.
- **Captions:**
  - Up to 6 words, up to 2 lines.
  - Pages break at phrase boundaries. FRAME does not end a page on "into", "and" or "could", and does not split names like "Kyber | Galaxy".
  - Don't put punctuation-only pages or 0.3 s flashes on screen.
- **When the background changes for a section** (an insert, a dark shot), move and recolour the captions for that span only:
  `captions { ranges: [{ from, to, color: "#F2F4F7", y: 0.80 }] }`.
- **Chapter headers:** use them only when the piece has an argument with parts. Each is a short noun phrase, never a sentence the speaker is saying at that moment.

## 6. Other people's footage and inserts

- **Crop into the subject.** This is a *motivated* zoom: `frame { clip, base: 1.7, focus: { x, y } }`. For example, an 8-foot rack with a presenter beside it for scale.
  - `focus` is the crop window's position: 0 = left/top, 1 = right/bottom.
  - Compute it from the subject's box in source pixels.
- **Mask burned-in titles and captions** with full-width black `rect` layers (`overlap: true, bleed: true`) that end where the picture begins.
  - Measure the boundaries on a source frame; don't guess.
- **Label the source** ("NVIDIA keynote") in the kicker style.

## 7. Interfaces (product demos, tutorials)

- Never shrink a whole desktop UI into a 9:16 frame. At full width its body text is about 3 pt on a phone.
- Crop to the region being discussed. `unreadable-screenshot` reports the UI text size in points (`uiPt`) and the crop width that would make it readable.
- It is objective when the capture is held at least 1.5 s below 9 pt. A shorter whole-screen glimpse can be a deliberate establishing shot.

## 8. Sound

- **Speech first:** `audio { hp: 80, comp: "light" }`, then `loudness { lufs: -14 }` (or -15 for speech-only explainers).
- **Music** only when it supports the tone. Keep it at least 6 dB under speech between phrases; QA checks `music-masks-speech`.
- **No SFX** unless the edit calls for one and you can say why.

## 9. Inspect like the audience, then critique

Render one preview (`video_render { preview: true }`), then look at it.
1. **Contact sheet:** take 12–18 frames at every section change, inside every insert, at the first and last second, and at every caption change you doubt.
2. **Phone scale:** view them at about 270 px wide. If you can't read something there, the viewer can't either.
3. **Answer, for each frame:**
   - Is the subject clear?
   - Does any type cover something that matters?
   - Is there a visible hierarchy?
   - Does any text repeat the speech or itself?
   - Do captions break naturally?
   - Is anything mirrored, tiny, soft or masked badly?
   - Do the edges of masks and bands match the picture's black?
4. **Fix the timeline, not the render.** Re-run your edit, render once more, and compare the same timestamps side by side.

Stop when every answer is yes, not when the findings list is empty. `video_inspect { what: "qa" }` catches measurable defects. It cannot tell you whether the edit is good.

## 10. Mistakes the first render of a real edit actually had

These were caught only by looking at frames:
- **Tiny insert:** the keynote subject was a speck in a sea of black, so "eight feet tall" had no visual scale. Fix: a motivated crop-in.
- **Broken caption pages:** captions split "Kyber | Galaxy" and ended lines on "into"/"and". Fix: phrase-aware pagination, now in FRAME.
- **No hierarchy:** header and captions had the same weight, so there was none. Fix: a condensed headline, a rust kicker, and a size ladder.
- **Kicker too small:** at 30 px it was about 11 pt, a strain on a phone. Fix: 38 px.
- **Mirrored shirt print:** fix with `flip`.
- **A dropped header stayed on screen:** `scene` ops replace by id but never delete. When you drop a scene from a re-run edit, add `remove { id }`.
- **Mask seam:** solid-black graphics rendered lighter (about RGB 16) than true-black footage (0). Check the band edges against the picture.

## Worked example

`eval/directed/nvidia.ts` is a complete agent-directed edit through FRAME's API. It covers:
- a frame-snapped cut list
- a two-pass edit, because clip ids are assigned at cut time
- the design system
- a header per chapter
- the keynote crop and mask
- a caption range for the insert
- the audio finish

Every decision is commented with its reason. Use it as a pattern, not a template: the reasons are what transfer.

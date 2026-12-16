---
name: directing-an-edit
description: The director's method for any edit, in any format - fix the deliverable, understand the footage, decide what not to do, find what leads the cut, build one design system, place type in the frame's own space, inspect like the audience, critique, revise. Load this first; load craft skills only as it points to them.
---

# Directing an Edit

FRAME's genre tables, presets and QA codes are tools. They do not make an edit good, and "zero objective findings"
does not mean the edit is good. Follow this method in order. Every decision needs a reason you can state in one
sentence about *this* footage and *this* viewer. If your reason would fit any footage, it is a template: drop it.

## 0. Fix the deliverable

Write four lines before touching anything. The client's brief usually answers them; where it doesn't, choose and say so.
- **Viewer and place:** who watches, on what screen, in what setting (phone in a feed, laptop, TV).
- **Sound:** on, off, or either. Sound-off means the picture and type must carry it alone.
- **Shape:** ratio and length window. `video_inspect {what:"brief"}` reports each source's fit to that frame.
- **Promise:** the one thing the viewer should feel, know or do afterwards.

## 1. Understand the footage

1. **Hear it.** If anyone speaks, `video_transcribe` and read the words as text. Write the point in one sentence. Fix recognition errors only when sure; flag doubtful ones. Non-English speech: say what you could not verify.
2. **See it.** `video_inspect {what:"brief", asset, task}` plus a few real frames per source. For each source note:
   - where the subject is and where the frame is empty (the empty space is where type can go)
   - burned-in text, logos or UI chrome (hide or crop; never stack yours on top)
   - mirroring (front-camera footage reads backwards; `frame { flip: true }` on those clips only)
   - resolution (a soft source must not be punched into)
   - the subject's real size (a keynote filmed wide puts the point in a narrow strip)
3. **Listen to what the sound is for.** Speech, rhythm, texture or ambience. Measure it (`inspect audio`); you cannot hear it, so say what you inferred from measurement.

## 2. Decide what not to do

Leaving footage alone is the professional default. Add something only when you can name what it does for the viewer.
- **No zoom schedule.** A push-in must reveal something or mark the single key moment, never "add energy".
- **No stock sound effects.** They are opt-in (`sfx: true`); a pop on every graphic is a template.
- **No transitions where a straight cut works.** Cut on a word boundary, a beat or a sound event.
- **No graphic that restates what is said or shown at that moment,** none that covers the subject, none repeating text already on screen.
- **No claims the footage does not make.** No prices, offers or facts you were not given.

The pipeline follows the same rules: `static-stretch`, `repetitive-framing` and `unused-frame-space` are *proposals*,
never auto-applied. Clearing a finding proves nothing, because any added motion clears these.

## 3. Find what leads the cut

Different footage is cut by different things. Decide which, and build the structure on it.

| Footage | What leads | Structure and restraint |
|---|---|---|
| Speech (talking head, explainer, interview, podcast) | The argument | Strongest line first; keep the speaker's order unless reordering clarifies; pick between retakes by delivery, not first-take; word-boundary cuts with 2-4 frame handles; jump cuts at the same framing are fine; end on the resolving line, then the call to action |
| Product or retail | The object, then the name | The product is the hero and is never covered; brand once at the open and once at the close, not throughout; every claim traceable to the clip or the speaker; proof footage rather than illustration |
| Sound-led, no speech (ASMR, ambience, music, sport) | The audio event | Choose the moments by the sound (loudest, cleanest, most distinct), cut on its transients, let a moment play long enough to land; type is rare or absent; a long take beats a busy montage |
| Screen or tutorial | The step | Crop to the region being discussed (a whole desktop shrunk into 9:16 is about 3 pt); one action per beat; label what the viewer should look at |
| Long form, 16:9 (talks, podcasts, documentary) | Chapters | A cold open, then structure the viewer can navigate; a lower third only where a name or term is new; cutaways when a single shot has run long and the content allows |
| Ad or brand spot | The single promise | One idea, shown, then named; the brand arrives as a payoff, not a stamp |

**Structure before picture.** For speech, do the paper edit first: `video_inspect {what:"sentences"}`, label the
roles in one `story` op (any language), and fix what the fit reports missing. See `edit-structures`; `video_inspect
{what:"next"}` shows where the edit stands in this method.

Snap cut points to frames (`Math.round(t * fps) / fps`) so scenes and caption ranges line up with real frames.

## 4. One design system per edit

Decide once, write it down, use nothing outside it.
- **Fonts:** one family for text (resolve a role, for example `grotesk` / `news-condensed` / `semibold`). A second only for deliberate contrast.
- **Size ladder:** three sizes about 1.6x apart.
- **Colour:** one ink and one accent. Dark ink without stroke on a light wall; stroke or `shadow: true` over busy footage. Use the brand's own colours when a logo or palette is supplied; sample them from the logo, never guess.
- **Hierarchy:** headline and captions differ in size, width or colour, not only position.
- **Legibility is measured in points on the viewing screen** (`packages/render/src/legibility.ts`). On a 1080-wide phone portrait, 31 px is 11 pt, the minimum for readable text; below about 25 px (9 pt) is an objective defect. For landscape, judge at the size it will be watched (TV or laptop), not by pixels.

## 5. Put type in the frame's own space

- Place type in the empty region from step 1 with the scene layer's `x`/`y` and `captions { y }`. Keep it clear of faces, hands, the product and busy detail, and inside the platform's UI-safe area (feeds cover the bottom fifth and right edge of 9:16).
- **Captions:** up to 6 words, 2 lines; pages break at phrase boundaries. No punctuation-only pages, no 0.3 s flashes. If the background changes for a section, move or recolour the captions for that span: `captions { ranges: [{ from, to, color, y }] }`.
- **Headers or kickers:** only when the piece has parts; a short noun phrase, never the sentence being spoken.
- **Sound-led edits:** if you add no type, you owe no design system; say so rather than adding some.

## 6. Fit sources to the frame

- **Landscape to vertical (or any ratio change):** choose a crop window per shot from where the subject is, not the centre by default. `frame { clip, base, focus: { x, y } }`; `focus` is the window position, 0 = left/top, 1 = right/bottom. If the subject is wider than the window, show the part that carries the meaning or keep the shot wide and accept bars.
- **Other people's footage:** a motivated crop into the subject; mask burned-in titles with full-width black `rect` layers measured on a source frame; label the source in the kicker style.
- **Mixed sources:** match black and white points between them; a solid FRAME graphic and true-black footage must meet without a seam.

## 7. Sound

- **Speech:** `audio { hp: 80, comp: "light" }`, then `loudness { lufs: -14 }` (-15 for speech-only).
- **Sound-led:** do not compress away the texture that is the content; preserve dynamics, cut on transients, keep loudness near -14 LUFS with true peak below -1 dBTP.
- **Music** only when it supports the tone; at least 6 dB under speech between phrases (`music-masks-speech`).

## 8. When the edit should be expressive

Restraint is the default, not the ceiling. When the footage is plain and the idea is abstract, tell the story with designed motion.
- **Concept first:** one visual metaphor that carries the point (broken -> click -> context -> agent), named before you build it. An explanatory diagram is fine; never fake the product's own UI.
- **Time every motion to a spoken word or a sound event.** Use word times from the transcript; motion that lands a beat early reads as anticipation, a beat late as an error.
- **Colour is narrative:** red for the problem and blue for the solution is a deliberate, stated exception to "one accent".
- **Pieces FRAME gives you:** `path` with `draw`, `motionPath`, `morph`, `icon`, kinetic `text.anim`, choreography, `behind: true` (a person matte puts a shape behind the speaker). Behind-the-subject graphics must be shapes, not words: the head hides the middle letters.
- **Gotchas found by looking:** a layer keeps its first key's value before that key, so start hidden layers with `{t:0,o:0}`. A path's stroke is its `color`; `fill` only colours the inside.
- A diagram needs room: use the wall above the head, keep type 11 pt or more, and check the settled frame of each scene on the review sheet (`inspect review` samples them; `at` asks for specific moments).

## 9. Inspect like the audience, then critique

Render one preview (`video_render { preview: true }`), then `video_inspect {what:"review"}` and look.
1. View the contact sheet at about 270 px wide per frame: if you cannot read it there, the viewer cannot.
2. For every frame answer: is the subject clear; does anything cover what matters; is there a visible hierarchy; does text repeat the speech or itself; do captions break naturally; is anything mirrored, tiny, soft or badly masked; do mask edges match the picture's black.
3. Fix the timeline, not the render; re-render, then `video_inspect {what:"compare"}` the same moments.
4. Report plainly what you could not verify (you cannot hear it; non-English speech; faces you could not see).

Stop when every answer is yes, not when the findings list is empty. QA catches measurable defects; it cannot tell you the edit is good.

## 10. Mistakes real first renders had

Each was caught only by looking at frames.
- Tiny insert: a subject filmed wide was a speck, so scale was lost. Fix: a motivated crop-in.
- Caption pages split a name ("Kyber | Galaxy") or ended on "into". FRAME now paginates by phrase.
- Header and captions of equal weight: no hierarchy. Fix: a condensed headline and a size ladder.
- A 30 px kicker was about 11 pt: a strain. Fix: 38 px.
- Mirrored shirt print. Fix: `flip`.
- A dropped header stayed on screen: `scene` ops replace by id but never delete. Add `remove { id }`.
- Mask seam: solid-black graphics rendered lighter than footage black (a colour-range bug, now fixed). Check band edges against the picture.

## 11. What separated approved edits from rejected ones (evidence: docs/SUCCESSFUL_SESSIONS_VS_FRAME.md)

Before designing, in this order:
1. **Restore low-resolution or chat-app footage** (`frame restore`), then use the restored asset everywhere. Never let the renderer enlarge blocks.
2. **Measure the voice** (`frame inspect speech` per asset). If the verdict is `words-before-voice`, fix the transcript or trim to the first word before placing any caption or graphic. Start each cut about 0.15 s before the first word.
3. **Make the picture specific.** A viewer must recognise what they see: a believable page, the real product page, the real component name, a visible before and after. Placeholder boxes and abstract diagrams explain nothing. Use `packages/motion/src/kit.ts` (window, button, text, cursor, badge) so a concrete card is a few calls; supply your own `KitTheme`.
4. **Study a reference or the creator's earlier approved work** and ask for the creator's format preference once. Keep personal taste in the THEME and the preference store, never in shared defaults.
5. The first frame is composed (nothing fading in from empty). The first caption starts with the first word.
6. Review rendered frames at phone size; judge story, timing and sharpness, not only collisions.

## 12. Know what was said before designing anything (evidence: docs/SUCCESSFUL_SESSIONS_VS_FRAME.md §7)

On the same Gujarati shop clip, the approved hand edit beat the FRAME edit on *information*, not on rendering: it had the real sizes, "imported material", product names, the address and the handle. The FRAME edit had a transcript that dropped two sentences, so its graphics said generic things and one wrong thing.
1. **Read `video_transcribe`'s `content` verdict.** `review` means words are missing or the language is not English. FRAME already escalates (clean audio, phrase-by-phrase, Hindi mode for Gujarati/Marathi/Punjabi…) and keeps the best reading (`tried` shows each attempt); if `content.reasons` still lists missing speech, run again with `byPhrase:true` or another `tryLangs`.
2. **Treat every number, size, price, name and claim as unverified until the user confirms it.** Ask once, in one question, listing what you heard ("pant 28–44 waist, shirt L–6XL?"). Never translate a vague word into a stronger claim ("imported" is not "high-quality").
3. **Ask for the facts a business reel needs** and the footage cannot give: shop name spelling, handle, address, phone, offer. A profile screenshot is ideal. Without them, keep the end card to the name and logo.
4. **Information beats decoration.** A viewer of a product reel wants what it is, the sizes, where to buy. Put those on screen before any decorative motion.

## 13. Videos with no footage: animation and diagrams (worked example: examples/animated-explainer/DIRECTING.md)

Use `frame storyboard` with `template:"custom"` scenes (Visual Scene layers: path draw-ons, shapes, text), then `edit "sfx …"`.
1. **Write the argument first:** one sentence per scene, each readable in about 2 s. Open on the question; name the concept last.
2. **Each scene's picture must prove its sentence.** Every comparison needs both sides visible ("more than red" needs red on screen). Draw recognisable things (sun, eye, phone, product), not anonymous boxes.
3. **Motion carries meaning.** A draw-on is for things that appear and stay. A travelling pulse (a `draw` window sliding along a path) is for something moving, like light, data or money. Persistent lines read as objects. Stagger repeated motion.
4. **Keep one anchor in the same place across scenes** so hard cuts feel continuous. One palette; two type roles; text 70 px or more.
5. **Cut when the last motion ends and the text has been readable for about 0.3 s per word.** A still second with nothing new is dead air.
6. **Every sound effect marks a visual event.** Re-add `sfx` after each storyboard recompile. Measure the final file's loudness (about -14 LUFS for Reels).
7. **Render a preview, then pull a contact sheet of about 15 frames and judge it as a stranger.** The first render of the example passed every automatic check and still had four faults: tree-like "scatter" lines, a missing red, dead air, and tiny text.

## 14. Style packs (a saved look and structure: styles/story-explainer/GUIDE.md)

Read `styles/<id>/GUIDE.md` before designing; it holds the pack's structure and panel rules.
1. **Apply the look with `stylePackOps(loadStylePack(id))`** (`packages/story/src/style-pack.ts`). It gives ordinary `captions`, `color` and `loudness` ops. Add `{op:'layout', kind:'split'|'full', at, until}` once the cut is final (timeline seconds). Build panels with `packages/motion/src/panels.ts`.
2. **Show the claim, don't repeat the spoken words.** A panel shows the number, the comparison or the steps; it never re-types the caption.
3. **Check the result:** `video_inspect {what:"style", style:"<id>"}` (CLI `frame inspect style --style <id> [--file x.mp4]`). Each finding carries a runnable fix op.

## Worked example

`examples/animated-explainer/DIRECTING.md` is a footage-free explainer with every decision explained and the first render's faults listed. `eval/directed/nvidia.ts` (speech-led, restrained, borrowed footage) and `eval/directed/pointgrab.ts` (expressive: an animated concept diagram timed to the speech, a matte-depth disc, a title lockup) are complete directed edits with every decision commented with its reason. The reasons transfer; copy none of its numbers.

# Why the ordinary Claude editing sessions beat FRAME edits, and what was moved into FRAME

Evidence only. Sources: the session transcripts of the user's reel projects (read locally, user messages and tool calls, no credentials), the project artifacts they produced, and the FRAME PointGrab session of 2026-12-05. Passing tests were never counted as creative evidence.

## 1. Which sessions were actually good

| Session (Desktop folder) | Explicit verdict from the user | Evidence |
|---|---|---|
| NEW REEL INSTA, first reel (a reference-style explainer) | "this reel is completed and it was very nice thanks" | reply that opened the next reel |
| NEW REEL INSTA, Gemini reel | no praise; asked only for quieter effects and louder voice, which was a small audio change | |
| NEW REEL INSTA, plugins reel | **negative**: "so many mistakes in cutting silences ... stopping immediately" | cuts removed quiet word endings |
| local-ai-run-reel (local AI tools reel) | "nice work bro so much thanks" | after the final render and a frame-sheet QC pass |
| NEW REEL 10 (the earlier PointGrab reel) | no praise; corrections: clipped word endings, then "background changed" | corrections were fixed in-session |
| nvidia-and-spacex | no verdict; the user moved on to sending the file | |

Approved: the reference-style explainer and the local-AI-tools reel. The others are good-with-corrections and are used only for techniques. The FRAME PointGrab reel was rejected ("disappointing").

## 2. What the approved sessions did that the FRAME session did not

1. **Studied a reference reel frame by frame before designing** (watch-video-link, then "format preference": light paper canvas, small presenter card, one card per beat, 1-3 word captions). FRAME had a reference module but the PointGrab edit never used one.
2. **Restored the footage first.** WhatsApp clips are 478x850 and blocky. The sessions deblocked, denoised, upscaled once with a sharp GPU scaler (libplacebo `ewa_lanczossharp`), then sharpened (`cas`). FRAME rendered them with a plain `lanczos` scale at render time. FRAME had no restoration step at all (`grep` for deblock/libplacebo/cas/hqdn3d in `packages/` found nothing).
3. **Measured the voice, not the transcript.** The sessions found a ~0.3 s missing audio packet at the start of each chat-app clip, checked ASR word times against an audio energy envelope, and cut about 0.15 s before the first word. FRAME's PointGrab project used imported text transcripts whose word times were interpolated (`approx: true`). Measured with the new `frame inspect speech` on that project: the hook clip's words sat a **median 1.14 s before the voice**, and the edit opened on about 1.6 s of silence with the first caption already on screen. The other clips were off by 0.45 to 0.62 s.
4. **Told a concrete, specific story.** The approved reels used a believable page (404 on Orders, a "Submit Order" button that does nothing), the real GitHub page, the real README demo, a dark "captured context" card with a real component path, then "Fixed". The FRAME edit drew grey wireframes: a "Sign up" button on abstract bars, three unlabeled boxes. Same speaker, same script; the wireframes explain nothing a viewer can recognize.
5. **Drew with HTML/CSS/React** (Remotion, or an HTML scene rendered by headless Chrome at 2x). Cards, real fonts, shadows, a cursor and a real UI cost a few lines. In FRAME the same card is ~15 hand-placed layers, so the edit under time pressure took the cheap, abstract option.
6. **Looked at rendered frames repeatedly, at phone size, and fixed what they saw** (collisions, a caption covering the mouth, a halo on the hair, a matte hole in a shirt, "the shirt text is mirrored"). Reviews used frame sheets, a second "reviewer" pass, and exact-frame checks. The FRAME session also looked at frames, but at a point where the picture's real faults (dead-air opening, caption timing, soft footage, abstract content) were not in what it was told to look for.
7. **Mastered the audio**: loudness -14 LUFS, quiet synthesized UI sounds (17-20 dB under the voice), a rebalanced mix. The FRAME reel was -15.8 LUFS with no sound design (sound effects are opt-in and were left off).
8. **Kept the creator's preferences in memory** and asked for what was ambiguous, rather than re-deriving a look each time.

## 3. Cause analysis (what the evidence supports)

| # | Cause | Verdict | Evidence |
|---|---|---|---|
| 1 | Missing creative context | **Major** | Approved sessions had a studied reference, the real product pages, and the user's stated format. The FRAME edit had a script only. |
| 2 | Missing technical capabilities | **Major, but only two** | Footage restoration and measured speech timing did not exist. Everything else the approved sessions drew or mixed already existed in FRAME. |
| 3 | Poor tool discoverability | **Moderate** | The engine already had shadows, gradients, rounded cards, text accents, images with crops, charts, motion paths and a person matte. The directed PointGrab edit used rectangles and flat fills. The capability was there and not reached for. |
| 4 | Restrictive architecture | **Minor** | The scene model is rich. The real cost is authoring effort: one realistic card is ~15 layers of hand-placed fractions. Not a ceiling, a tax. |
| 5 | Inadequate visual criticism | **Major** | Objective checks (collision, legibility) passed while the picture was mediocre. Nothing checked "is the first frame composed", "does the caption start when the voice starts", "is the footage soft". |
| 6 | Missing user preferences | **Moderate** | The user's format preference lived only in another project's memory. FRAME's preference store was empty for this creator. |
| 7 | Limits of the model | **Minor** | The same model produced both. Differences track context, tools and process, not capability. |

One real FRAME bug was found on the way: **captions' accent colour never reached the screen with phrase motion.** The text was marked (`just to *fix*`), but whole-line animation painted the line in the first character's colour. No earlier FRAME caption could show an accent in the default clean style. Fixed and tested.

## 4. What was transferred into FRAME, and in what form

Executable (in code, tested):

| Capability | Where | Why code |
|---|---|---|
| `frame restore <asset> [--height] [--strength] [--flip]` (deblock, denoise, one sharp GPU upscale, CAS, audio start-gap fix; GPU with automatic CPU fallback; original untouched) | `packages/media/src/restore.ts`, API `restore`, CLI | a technique with parameters that agents otherwise mis-order (sharpen before upscale, double scaling) |
| `frame inspect speech --asset` (measured speech spans, lead/tail trim, transcript-vs-voice audit with a verdict) | `packages/media/src/speech.ts`, `inspect` | the failure is invisible in the transcript and expensive after rendering |
| Scene kit: `uiWindow`, `uiButton`, `uiText`, `uiCursor`, `uiBadge`, `kitStyles`, key helpers, driven by a `KitTheme` | `packages/motion/src/kit.ts` | removes the authoring tax in cause 4 without choosing a look |
| Fix: accent colour in whole-line animated text | `packages/motion/src/vector.ts` | a bug |

Contextual knowledge (kept short, in the skill): study a reference first; tell a concrete story (real or realistic specifics, never placeholder boxes); measure the voice before cutting; restore low-res footage; check the first frame and caption start; look at frames at phone size.

Left to the editing agent (judgement, not code): the look, the story, the colours, the beats, how loud or quiet the edit is. `KitTheme` and the THEME constant in `eval/directed/pointgrab2.ts` are this creator's identity; another creator supplies a different one. A restrained editor can use the same kit with no shadow, one ink and no motion.

Not transferred, by design: subject matting plus background replacement (already in FRAME as the person matte; the studio-wall background was a one-off personal request), Remotion/React rendering (adds an unrelated stack; the scene kit covers the need), AI upscalers (blocked and ~17 s per frame on this machine).

## 5. Result: PointGrab again

`projects/pointgrab-v2` (new project; the first reel is untouched at `projects/pointgrab/renders/pointgrab-final.mp4`).

| | First FRAME reel | Second |
|---|---|---|
| Length | 28.1 s | 24.7 s (dead air removed) |
| Footage | 478x850 enlarged at render | restored to 1080x1920 first |
| Opening | ~1.6 s of silence, caption early | speech from 0.15 s, first frame composed |
| Caption timing | median 0.45-1.14 s before voice on 3 of 4 clips | re-timed to measured speech, verified (`inspect speech`: ok on all four) |
| Pictures | wireframes | 404 page, checkout that does not respond, real GitHub page, captured `<SubmitButton />`, "Fixed" |
| Captions | white only | white with the product words in accent blue |
| Sound | none | quiet UI sounds, -14.1 LUFS |

What I could verify: rendered frames (contact sheets at 1/6 and phone-size crops), duration, loudness, codec. What I could not: playback by ear, and lip-sync by ear; sync was set by measurement (the corrected audio clock) and checked against the speech spans, not heard. The word times for the retimed transcripts are hand-set to measured spans, about 0.15 s accurate, not forced-aligned.

Known weaknesses: the GitHub page is a screenshot at low legibility (it works as proof, not as a read); the restored footage is clearer than before but is still 478x850 phone footage; the first words of each clip come from approximate times.

Files: `eval/directed/pointgrab2.ts` (the whole edit with reasons), `projects/pointgrab-v2/transcripts/retime.mjs` (the retimed words), `projects/pointgrab-v2/renders/pointgrab2-final.mp4`.

## 6. The remaining sessions (investigated 2026-12-06)

Sessions not covered above. They were read from their transcripts only, the same way as above.

| Session | Verdict from the user | Workflow |
|---|---|---|
| OpenMotion reel (Nov 18, about 1 h) | Approved after 2 corrections ("mistake in between 7-11 seconds", "it is stucking"), then "i wanna share this video in same quality" | Per-project scripts: `timeline.mjs`, `scene.html` (HTML/CSS graphics captured in Chrome), `audio.mjs`, `render.mjs`, `verify.mjs` |
| ProofShot / next reel (Nov 23, about 50 min) | Corrections only: the studio background "looking ai generated"; asked for the white-wall version | The same per-project script pattern plus `envelope.mjs`, `checkvoice.mjs` and `background.html`; a 4K master |
| Rajguru Selection, 2 reels (Nov 22-23) | Shared, then 1 correction: "remove background noise" | FFmpeg plus ASS subtitles (`make_ass.js`), libplacebo; no HTML. This is the same technology FRAME uses |
| Scratch reel "UNSLOP" (Nov 22, 20 min) | "nice work but i wanna share the video" | FFmpeg and whisper enhancement only |
| Scratch reel, Nov 29 (newreeltoday footage) | **Negative**: "this was so bad so far because there are many mistakes" | whisper, FFmpeg, canvas; it was redone in local-ai-run-reel, which the user approved |

What these sessions add to sections 2-3:

1. **Every correction the user asked for was a measured-sound fault, not a design fault.** The faults:
   - OpenMotion: the phone started recording audio 0.2-0.4 s late in 3 clips, and cuts chosen from the audio landed mid-word in 7 places ("OpenMotion" repeated, "all" chopped).
   - Rajguru: normalising to -14 LUFS raised the shop noise between words.

   The fixes were to correct each clip's audio delay, and to add a check that measures the sound on both sides of every cut in the rendered file. FRAME's clipped-word check reads the transcript, not the rendered sound, so it cannot see this fault.
2. **The ordinary workflow is not one fixed tool.** The Rajguru reels the user shared were made with FFmpeg and ASS, which is FRAME's own stack. So the stack is not what separates an approved edit from FRAME. What every approved session had was a verification script for its own known risks, written in the session and run before delivery.
3. **User intervention.** Approved sessions needed 0 to 2 corrections. Each one was a measurable defect that the session had not checked for.

These are hypotheses until the controlled comparison tests them; no FRAME change is made from them alone.

## 7. Same footage, both workflows: the Rajguru clip (2026-12-06)

No unedited footage was left on the machine, so this compares the two finished edits that already existed for one clip. The hand edit was approved and shared by the user. Claude made the FRAME edit on 2026-12-05 without seeing the hand edit. The briefs were similar but not identical, and the FRAME edit was not reviewed by the user, so this is evidence about causes, not a blind verdict. The side-by-side sheets are in `outputs/frame-recovery/eval/product/claude/.tmep/review/compare-*`.

| | Hand edit (approved) | FRAME edit |
|---|---|---|
| Content | "ekdum **imported** material", sizes "pant 28–44 waist, shirt L–6XL", product names per combo, address, phone, handle | "High-quality material" (**wrong**: a mistranslation of a garbled word), no sizes, generic lines |
| Captions | romanised Gujarati, key word in accent colour | none, because the transcript could not be trusted |
| Design | richer and a little busier: the logo stays on screen | cleaner and more restrained |
| Loudness | -14.2 LUFS, -4.1 dBFS peak | -15.8 LUFS (missed -14) |

**Cause: missing understanding, not missing expression.** Every element of the hand edit (cards, accent captions, logo, address panel) is drawable in FRAME, and the hand edit used FFmpeg and ASS subtitles, the same technology FRAME uses. The differences came from two places:

1. **What was said.** The hand session cleaned the audio, tried Gujarati and Hindi modes (Hindi read Gujarati better), re-recognised phrase by phrase, wrote romanised Gujarati, and asked the user to confirm the sizes it heard. FRAME ran one pass on raw audio. That pass dropped "premium quality rayon … reasonable rate" and the sizes, and its timing audit still said "ok".
2. **What the business is.** The address, phone number and handle came from a profile screenshot the user gave the hand session.

**Changed in FRAME because of this (demonstrated, measured on this clip):**

- **`transcribe` returns a `content` verdict.** It measures coverage of the measured speech, word density, degenerate output and word loops, and gives the reasons.
- **For non-English speech, `transcribe` escalates by itself.** It tries cleaned audio and, for Gujarati, Marathi, Punjabi and similar languages, Hindi mode, then keeps the best reading. It re-recognises phrase by phrase when speech is skipped. You can also ask for this directly with `clean`, `byPhrase` and `tryLangs`. The code is in `packages/speech/src/robust.ts` with tests.
  - **Result on this clip:** the automatic run chose cleaned audio in Hindi mode, which recovered both missing sentences ("imported", "premium quality … reasonable rate", "28 to 44 waist pants").
  - **What did not work:** cleaned audio in Gujarati mode collapsed into one looping "word", and Hindi mode on raw audio looped and missed the sizes. The scoring rejects both.
  - **Cost:** about 3 recognition passes instead of 1, roughly 2 minutes per pass on this CPU for a 28 s clip.
- **`inspect speech` reports the same content check next to the timing audit.**
- **Mastering is two-pass by default.** When the target needs more gain than the peaks allow, the gain now goes through a peak limiter; before, loudnorm silently fell back and undershot. On this clip the output moved from -15.8 to -14.3 LUFS, with peaks at -2.0 dBFS.
- **Skill §12:** know what was said before designing, confirm numbers, names and claims with the user, ask for the business facts, and put information before decoration.

**Still not established:** whether an agent using FRAME now matches the hand edit. That needs a new edit of new footage, judged by someone who made neither edit.

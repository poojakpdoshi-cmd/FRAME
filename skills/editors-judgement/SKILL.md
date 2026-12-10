---
name: editors-judgement
description: The judgement calls a professional editor makes on every cut — story, takes, rhythm, picture, sound, restraint and delivery — with the thresholds behind them, what FRAME does by itself and what is still the agent's call.
---

# An Editor's Judgement

## When & Why
Load this before cutting raw talking-head, explainer, vlog, tutorial or podcast footage, and again before delivery.
Tools place things; judgement decides what goes and what stays. Each habit below has a measurable trigger. **Auto**
means FRAME does it by itself when the op or style pack is used. **Call** means it is yours: decide it and write the op.

## 1. Story and structure
- **Write the point first** (Call): one sentence. Every sentence that does not serve it goes, even good ones: asides, a second explanation of the same idea, "as I said".
- **Open on the payoff** (Call, partly Auto): the first 1.5–2 s carry the hook (a claim, number, problem or question). A bare greeting at the start of a take is cut by `clean greetings=true` (Auto in packs with `pacing.greetings`). If the strongest line comes later, move it to the front as a cold open.
- **Say it once** (Call): when two sentences say the same thing, keep the shorter or more concrete one.
- **End on the last strong line** (Call): the CTA or payoff. Cut "yeah", "so that's it" and "bye" after it. End within 0.4 s of the last word, or hold 1–1.5 s on an end card.

## 2. Choosing between takes
- **The last take wins by default** (Auto, `clean`): speakers redo a line because the earlier one was wrong.
- **Unless it is worse** (Auto): FRAME keeps an earlier take when the last one trails off unfinished, is mumbled (2+ words under 0.5 confidence), is said 3+ dB flatter, or stumbles more. It writes `kept take 1 of 2: the last trails off` in the clean notes.
- **Read those notes** (Call): a speaker sometimes redoes a line to fix a fact. If the earlier take says the wrong thing, keep the last with `cut`.
- **Don't stitch halves of two takes inside a sentence** (Call) unless the join sits in a pause of at least 0.12 s and both sides are within 3 dB. Otherwise it sounds stitched.

## 3. Rhythm
- **Tight is not uniform** (Auto): pauses are cut to a breath (0.12–0.25 s for reels). After a number, a question or an exclamation, `clean land=0.35` keeps a beat so the point sinks in.
- **Change something every 2–4 s** in reels: a punch, panel, cutaway or text. 4–8 s is fine in long-form. Never stay static longer than the style's `maxStatic` (Auto with `direct`).
- **Prefer cutting pauses to speeding up**: past 1.1× a voice sounds wrong (Call).
- **Cut into stress** (Auto with `direct`): a cut or accent just before a stressed syllable reads as intended; one in the middle of a word reads as an error.

## 4. Picture
- **Hide a jump cut with a punch**, never a dissolve inside speech: alternate the scale by 7–15% (Auto: `direct`, `jumpCuts: "alternate"`).
- **Never cut on a blink or a half-open mouth** (Call): look at the frames either side of each cut on the review sheet and move the cut ±2 frames if needed.
- **Faces stay whole** (Call): in a full frame, eyes on the upper third. In a split, the speaker's half keeps chin to forehead. Text never crosses a face.
- **Punch-ins need a reason** (Auto with `direct`): emphasis, a number or a turn, not every sentence. At most about 12 a minute in reels.
- **No camera starting or stopping on screen** (Auto: `clean`, take edges). The self-check flags any left.

## 5. Sound
- **Level the takes before the mix** (Auto: `level`, or a pack with `sound.level`): clip gain brings every take's speech within 1 dB, at most 6 dB per take. Master loudness (−14 LUFS for reels, −16 for podcasts) cannot fix a jump inside the piece.
- **No dead silence at cuts** (Call): lay the recording's own room tone under the piece with `audio` and `roomToneMode: "source"`. A real jump in the noise floor of 8 dB or more between takes needs denoise on the noisier take, or a bed to mask it. The self-check reports real jumps and ignores speech the transcript missed.
- **Music sits under the voice** (Call): ducked 18–24 dB below the speech. It starts on a downbeat and resolves at the end. No music beats the wrong music.
- **Sound cues** (Auto with `direct`): on the stressed word, at most about 14 a minute, between −24 and −16 dB, never two within 1.5 s.
- **Breaths** (Call): keep natural ones in long-form. In reels, cut a breath that sits at a cut.

## 6. Restraint with text and graphics
- **One thing to read at a time**: a panel and a caption may say the same thing; they must never say two different things at once.
- **Captions** (Auto): 1–3 words a page in reels, never on screen for under 0.3 s, one emphasis per page.
- **Platform safe zones** (Call) in 9:16: keep the top 12%, the bottom 20% and the right 12% clear of anything that must be read.
- **Show what is said**: a number said aloud is worth showing; a name said aloud is worth spelling once.

## 7. Before delivery
1. `video_inspect {what:"check"}`: the verdict must be `ready`. With `fix:true` FRAME makes the fixes it can as a new revision. Render and check again (`frame render --check` does it in one go).
2. Watch the first 3 s, every cut at phone size and the last 3 s. The first frame must not be black and should work as a thumbnail.
3. Read the `clean` and `direct` notes. Every cut and every effect has a reason; remove any you cannot defend.
4. Say what you could not verify, for example that you cannot hear the audio.

## Ops
`clean {maxPause, breath, land, greetings, retakes, fillers, stutters, ends, edges}`, `level {min, max}`, `direct {style}`, `visuals {style}`, `audio {roomToneMode, denoise}`, `video_inspect {what:"check", fix}`. See `professional-video-editing`, `audio-post-production`, `narrative-pacing` and `directing-an-edit`.

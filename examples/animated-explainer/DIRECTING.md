# Worked example: an animated explainer with no footage

A 19-second vertical explainer, "Why is the sky blue?", made only with FRAME's public commands: a storyboard of custom
animated scenes plus sound effects. There is no camera footage, no voice and no paid service. This file covers what was
decided and why, what the first render got wrong, and how each fault was found. Copy the method, not the pixels.

Files: `build-storyboard.mjs` writes `storyboard.json`; this file explains both.

## Make it

```sh
node bin/frame.js init <project>
node examples/animated-explainer/build-storyboard.mjs            # writes storyboard.json
node bin/frame.js storyboard examples/animated-explainer/storyboard.json --compile-only -p <project>
node bin/frame.js edit "sfx pop 0.1" "sfx impact 0.6" "sfx swoosh 3.15" "sfx pop 3.75" "sfx whoosh 6.95" \
  "sfx ding 8.0" "sfx whoosh 11.3" "sfx ambience 12.6" "sfx chime 15.9" -p <project>
node bin/frame.js render --preview --out renders/preview.mp4 -p <project>      # about 15 s
node bin/frame.js render --quality high --out renders/final.mp4 -p <project>   # about 65 s cold
```

Recompiling the storyboard replaces the timeline, including its sound effects. Re-add the `sfx` edits after every
compile.

## 1. Decide the story before drawing anything

Write the argument as five sentences, one per scene. Each must be a single idea a viewer can read in about two seconds.

| # | Seconds | Idea on screen | What moves |
|---|---|---|---|
| 1 | 0–3 | Why is the sky blue? | The sun pops in and its rays draw on. Then the question. |
| 2 | 3–7 | Sunlight is every colour mixed together. | A white beam drops from the sun and splits into five colours. |
| 3 | 7–11.3 | Air scatters blue light far more than red. | White light reaches the air; blue pulses fly off in every direction while red carries straight on. |
| 4 | 11.3–15.8 | So blue reaches your eye from all over the sky. | Blue pulses arrive at an eye from all sides; the dark sky fills with blue. |
| 5 | 15.8–19.3 | That's why the sky is blue. It's called Rayleigh scattering. | The answer, then the name of the idea. |

- **The question comes first.** A viewer decides in the first second whether to stay, and an open question holds them.
- **Each scene proves its sentence visually.** If the words say something the picture does not show, the viewer feels
  it even without noticing. See fault 2 below.
- **Name the concept last.** "Rayleigh scattering" means nothing at the start; after the explanation it is a reward.
- **Facts.** Every claim here is standard physics, and none is invented. Blue light (about 450 nm) scatters roughly
  five to six times more than red (about 700 nm), because scattering grows with 1/wavelength⁴. For a brand or
  product video, check every number, name and claim with the client, as `skills/directing-an-edit` §12 says.

## 2. One design system, chosen once

- **Palette:** night navy `#0B1630`, warm sun `#FFC857`, light `#F4F6FB`, scatter blue `#5AB0FF`, and sky `#2F6FD6`
  for the ending. The spectrum colours appear only in scene 2, where colour is the subject.
- **Type:** two roles only. The question and answer use `heavy` at 132 px; statements use `bold` at 74 px. Text is
  centred, with explicit `\n` line breaks so each line is a phrase.
- **One anchor:** the sun keeps the same position and size in all five scenes. With hard cuts between scenes it acts
  as a continuity anchor: the eye stays put and only the new idea changes.
- **Safe area:** `safe: {left .06, right .06, top .06, bottom .12}` keeps text clear of the Reels interface. The
  validator enforces it, including during entrance motion. A text box at y 0.83 failed because its upward entrance
  started below the safe line.

## 3. Motion that means something

- **Draw-on** (`draw: [{t:0,to:0},{t:d,to:1}]`) is for things that come into existence and stay: sun rays, beam, eye.
- **Travelling pulse** (`travel(d)`: a short `from`–`to` window that slides along the path and ends at `from:1,to:1`)
  is for light that is moving. Persistent lines read as objects; a moving segment reads as energy. See fault 1.
- **Stagger** the pulses (0.15–0.3 s apart). Simultaneous motion reads as a single shape; staggered motion reads as
  many independent events, which is the point of "in every direction".
- **Text enters with a small rise and fade** (`y +0.015 → 0`, `o 0 → 1`, 0.4 s, ease out), always after the visual
  has started. The picture leads and the words confirm it.
- **The sky fill** is a full-frame rect fading from 0 to 1 over 1.4 s, ending scene 4 already blue. Scene 5 opens on
  the same blue, so the cut into the payoff is invisible and the colour change is the emotional beat.

## 4. Sound

Without a voice, sound effects carry the rhythm. Each one marks a visual event, never a random moment:

| Time | Effect | Event |
|---|---|---|
| 0.1 | pop | Sun appears |
| 0.6 | impact | Question lands |
| 3.15 | swoosh | White beam drops |
| 3.75 | pop | Spectrum splits |
| 6.95 | whoosh | Cut to the air |
| 8.0 | ding | First blue scatter |
| 11.3 | whoosh | Cut to the eye |
| 12.6 | ambience | Sky starts filling |
| 15.9 | chime | The answer |

**Measure the loudness of the final file** (`ffmpeg -i final.mp4 -af ebur128=peak=true -f null -`). This video now
masters to -14.2 LUFS with peaks at -2.1 dBFS. Before FRAME's fix it came out at -32.7 LUFS, nearly silent on a
phone, because storyboards turned mastering off. See fault 4.

No music bed: FRAME has no royalty-free music built in. If the user supplies a licensed track,
`edit "music a1 vol=-18"` adds it under the effects.

## 5. Look at the render like a viewer, then fix

Pull a contact sheet of about 15 frames across the video and judge it as a stranger scrolling past:

```sh
for t in 0.4 1.3 2.9 3.6 5.0 8.0 8.8 9.4 10.2 11.5 13.7 14.4 15.4 17.9 19.0; do
  ffmpeg -v error -y -ss $t -i renders/preview.mp4 -frames:v 1 -vf scale=270:480 f$t.png; done
```

The first render passed every automatic check and was still not good. These are its real faults, as found on the
sheet:

1. **Scattered light looked like a tree.** Six persistent blue lines from a vertical white line formed branches or a
   stick figure. Fix: travelling pulses that leave nothing behind, eight of them, in irregular directions and
   staggered.
2. **The words said "than red", but there was no red.** Fix: the beam is white until it reaches the air, then
   continues as a red line straight through. Rule: every comparison in the text needs both sides visible.
3. **Dead air.** After the pulses finished, scene 3 held still for 2 s and scene 2 for over 1 s. Fix: cut scene 3
   from 5.5 s to 4.3 s and scene 2 from 4.5 s to 4 s. Rule: once the last motion ends and the text has had time to be
   read (about 0.3 s per word), cut.
4. **Text too small for a phone.** Statements at 58 px and the question at 96 px left the lower half empty. Fix: 74
   and 132 px. The validator then reported the exact box size needed ("needs about w 0.635 × h 0.184"), so resizing
   took one edit.
5. **Near-silent audio** (fault 4 above). This came from FRAME, not the edit, and is fixed in FRAME.

## 6. What this example does not show

- No voiceover. FRAME has no free text-to-speech, so pacing here is set by reading time. With a recorded voice, put
  its asset ID in `narration` and time each scene to the spoken sentence (`docs/STORYBOARD.md`).
- No camera moves. The fade transition is not combined with camera keys (`docs/STORYBOARD.md`), so this edit uses
  cuts and the sun as an anchor instead.
- Taste cannot be fully written down. The rules above come from judging real frames. Always render, look and revise
  at least once.

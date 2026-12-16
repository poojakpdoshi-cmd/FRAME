---
name: agent-motion
description: Movement a video-watching agent saw, made exact and usable - watch a timecoded copy, record points, hits, entrances and tracks with the motion op, let FRAME check each against the picture and sound, then anchor effects, cuts, crops and graphics to the checked movements.
---

# Agent motion: movement you saw, checked by FRAME

A model that watches video (GPT-6.3 Astra in Codex, Claude, a person) can say *what* moves and roughly *when*. FRAME
cannot see like that, but it can measure: picture change frame by frame, sound onsets to 5 ms, hand landmarks, tracked
objects. The `motion` op joins the two: you report, FRAME checks and moves each report to the frame it happens on, and
the edit uses only what survives. Nothing here calls a paid model or renders.

## The loop

1. `video_inspect {what:"watch", asset:"v1"}` makes a small copy of a take (480 px, its own frame rate, sound kept)
   with the time and frame number burned into a corner. Without `asset` it copies the cut (timeline seconds, no
   effects). Watch it with your video reader; write the times you read off the picture, not estimates.
2. Record what you saw, in one op:
   `video_edit {ops:["motion v1 2.3=start-move/box 4.1=stop-move/box 6.2=impact@0.79,0.5 8.5=point@0.3,0.4 by=astra"]}`
   - Event: `<t>[-<t1>]=<kind>[:<dir>][/<what>][@x,y]`. `x,y` are frame fractions: where a point, look or reach is
     aimed, or where anything else happens. `what` takes underscores for spaces.
   - Kinds: point, reach, gesture, enter, exit, turn, look, impact, peak, start-move, stop-move, still, camera-move.
   - Name the take for its own seconds; leave it out for seconds of the cut (FRAME anchors them to the takes).
   - Tracks (a path to follow or pin to) as JSON: `{op:"motion", src:"v1", tracks:[{what:"ball", keys:[{t,x,y},…]}]}`.
   - A new report replaces an old one of the same kind within 0.25 s; `clear` drops a take's reports first.
3. `video_inspect {what:"motion"}` lists every movement with FRAME's verdict:
   - `confirmed`: measured within 2 frames of your time.
   - `snapped → 6s`: measured nearby; FRAME uses its time, not yours.
   - `agent-only`: nothing to measure either way (used as you reported it).
   - `contradicted`: the picture and sound say it did not happen there. Never used; look again.
   It also lists the gestures FRAME found itself (hand landmarks), if the footage analysis ran with gestures.

## Using movements

- Anchors anywhere a time goes: `"motion:impact"`, `"motion:ball"` (by what), `"motion:3"` (third on the timeline),
  `"motion:point#2"`. In direction beats: `{motion:"impact"}`. A sound or punch-in on `motion:impact` lands on the
  measured frame.
- `place:"motion-target"` on a beat puts the graphic where the point was aimed, or beside the action.
- `cut … onAction=true` moves the removed range (its length kept) so the join falls on a movement within 0.3 s, the
  movement still in shot, never splitting a word.
- `reframe v1 follow=motion:ball` turns a track into crop keys that keep it centred in a vertical crop.
- `pin:{track:"motion:ball"}` on a callout or scene beat makes the graphic ride the track.
- `direct` treats confirmed and snapped movements as moments: an impact gets a punch-in or shake when the style has no
  rule for movements.

## What the self-check adds

- `subject-leaves-crop` (defect): a tracked subject or a movement falls outside the crop. Fix: follow the track.
- `graphic-covers-motion` (defect): a graphic sits on the action when it happens.
- `cut-mid-action` (advisory): a join cuts a movement off and the next shot does not carry it on.
- `effect-off-motion` (advisory): a sound or punch-in 0.08 to 0.35 s off the movement it plays with.
- `agent-motion-unchecked` (advisory, listed last): how many reports FRAME could not confirm or contradicted.

## What a verdict means, and its limits

- `snapped` and `confirmed` say something of that kind happens there (a movement starts, a sound outside the words
  with a jump in the picture), not that it is the thing you named. On real talking-head takes, reports made up at
  random times were moved onto a real nearby event about 3 times in 10; most stayed the agent's word, and a "still"
  where the presenter kept moving was contradicted. Read the time FRAME gives against the watch copy.
- A point, look, reach or gesture is timed only by hand landmarks from the footage analysis
  (`video_inspect {what:"footage", asset, semantic:true, gestures:true}`); without them it stays the agent's word.
- A hit needs a sound outside the spoken words that the picture jumps with, or a loud one (30 dB over the moment
  before). An impact in the middle of steady movement with no sound stays the agent's word.
- Tracks are checked against detector boxes when the label is one the detector knows, else against where the picture
  changes; a path that crosses the true one can come out agent-only rather than contradicted.

## Measured (bench/motion/eval.ts, generated clips)

Reports off by 0.1 to 0.6 s came back within 2 frames after the check; made-up movements were contradicted or left as
the agent's word, none accepted; no real movement was contradicted. Read `bench/results/motion.json` for the numbers of
the last run before quoting them.

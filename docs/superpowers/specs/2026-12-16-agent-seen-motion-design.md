# Agent-seen motion: movement from any video-watching agent, checked by FRAME

Status: plan, for the owner's approval (2026-12-16). Nothing below is built yet.

## Why

Since 11 December 2026, video agents such as OpenAI's GPT-6.3 Astra are reported to follow movement across frames and tie it
to sound. That includes a hand that points, a ball's path, someone walking out of shot, or a hit you can hear. FRAME cannot call such a model itself, because paid APIs are ruled out. It does not need to: FRAME's design is that the driving agent understands and FRAME keeps the result and measures it. The `story` op already works that way.

The same reports say Astra sometimes skips part of a recording and gets timings wrong. So FRAME must not take an agent's
movement at its word. It should check every movement against its own local measurement and move it to the frame where the
movement really happens.

The plan works with any agent that can watch video: GPT-6.3 Astra in Codex, Claude through FRAME's frame sheets, Gemini,
or a person. FRAME itself still makes no paid calls and downloads no models. The local models it needs are already
installed in `~/.cache/frame/models`: pose, hands and gestures, objects, faces, face mesh and the person matte.

## What exists and is reused

- **Gestures:** `media/src/gesture.ts` finds pointing, emphasis, sweeps and counts from hand landmarks. Direction beats
  already anchor on `"gesture:<kind|N>"`; the mapping from source to timeline is in `engine/src/direction.ts`
  `timelineGestures`.
- **Tracks:**
  - `media/src/semantic.ts` `trackObjects`, `boxAt` and `findSubjects` track objects across frames.
  - `reframeKeys` turns a track into crop keyframes.
  - Clips accept `follow` keys `{t,cx,cy}`, so the crop can follow a subject.
- **Settle tracking:** `media/src/settle.ts` `trackBand` follows the speaker's upper body to find when the camera has settled.
- **Sound:** `media/src/audio-intel.ts` has the voice and energy envelopes used by `clean` and `direct`.
- **The anchoring pattern from `story`** (`engine/src/story-labels.ts`): marks are stored against the source and its
  seconds, so they follow later cuts and are undone with the revision.

## 1. The `motion` op: what the agent saw

```
motion v1 12.4=point@0.62,0.40 13.1-14.0=enter:left 20.2=impact 31.0=exit:right
```

The object form also carries tracks and who reported them:

```json
{ "op": "motion", "src": "v1", "by": "gpt-6.3-astra",
  "events": [ { "t": 12.4, "kind": "point", "what": "right hand", "at": { "x": 0.62, "y": 0.40 } },
              { "t": 20.2, "kind": "impact", "what": "ball", "note": "racket hit" } ],
  "tracks": [ { "what": "ball", "keys": [ { "t": 19.8, "x": 0.31, "y": 0.55 }, { "t": 20.2, "x": 0.44, "y": 0.48 } ] } ] }
```

**Event kinds**, a small fixed list so checks and uses can rely on them:
- point, reach, gesture;
- enter, exit, turn, look;
- impact, peak;
- start-move, stop-move, still;
- camera-move.

**Times.** With `src`, times are the source's seconds. Without it, they are timeline seconds and the engine converts them
to source anchors, exactly as the `story` op does. Either way the marks follow later cuts.

**Stored form.** The op stores the events, plus each one's verification (section 3), on the timeline's `meta`. The agent
is recorded as `by`.

## 2. Showing the agent the footage: `inspect watch`

`video_inspect {what:"watch"}` writes a small watch copy for the agent's video reader, of the cut or of one take.

**The copy:**
- 480 px on the long side;
- the source's frame rate;
- sound kept;
- a timecode and frame counter burned into a corner.

**Why the timecode matters:** the agent reads the exact time off the picture instead of estimating it. That fixes the
timing errors the reviews report at their source. The reply tells the agent the time base (source or timeline) and how
to write the op.

**Cost:** it is a draft-quality encode, made only when asked, and deleted with the project's other work files. No
full-resolution render.

## 3. FRAME checks every movement locally

For each event, FRAME measures a window of ±0.75 s around the reported time (±0.25 s more is decoded for context):

- **Change in the picture:** frame-to-frame difference, inside the event's region when it has a position. This is plain
  FFmpeg with no model. It finds the frame where the movement starts, peaks or stops.
- **Sound:** a transient in the audio envelope, for impact, peak and anything audible.
- **Body and hands** (local pose, hand and gesture models): for point, reach, gesture, turn and look.
- **Objects and people** (local detector and `trackObjects`): for enter, exit, still and start/stop.
- **Tracks:** each agent key is compared with the local track where the class can be detected (box overlap). Otherwise
  the path is checked for being physically possible: no jumps, and speed within reason.

**Verdict per event:**

| Verdict | Meaning |
|---|---|
| `confirmed` | The evidence agrees within 2 frames |
| `snapped` | Moved to the measured frame, with the difference shown |
| `agent-only` | No local evidence either way; kept, but marked |
| `contradicted` | For example, an exit while the detector still sees the subject in frame; kept out of edits until relabelled |

`video_inspect {what:"motion"}` lists the events, both the agent's and FRAME's own, with their verdicts. When no agent
reports movement, FRAME's own trackers can propose events, and stay silent when unsure.

## 4. What the edit does with movement

- **Anchors:**
  - `"motion:<kind|N>"` and `{motion:"impact"}` work wherever times do: ops, direction beats, scenes.
  - `place:"motion-target"` puts a graphic where the event happened, for example where the hand pointed.
- **Cut on action:** when takes are joined or a cut lands near a movement, the cut moves onto the movement so the action
  hides the cut (match on action). This is offered as an option of `clean` and `cut`, not done silently.
- **Effects on the movement:** `direct` treats confirmed events as moments, so a punch-in lands on the impact and a callout
  on the point. Sound effects stay opt-in, as now.
- **Follow:** `reframe follow=motion:<what>` turns a track into smoothed crop keys, using the existing `reframeKeys`. The
  crop keeps the moving subject in frame on a 9:16 crop of wide footage.
- **Pinned graphics and path traces:** a label or a shape can ride a track. A `trace` draws an object's path over the
  video, as in the tennis demo, using the existing scene layers.

## 5. Checks in the self-check (advisories unless objective)

- **`cut-mid-action`** (advisory): a cut lands inside a movement and is not a match on action.
- **`graphic-covers-motion`** (defect): a graphic sits over a moving subject at the time it moves.
- **`subject-leaves-crop`** (defect): the crop loses a tracked subject for more than 3 frames.
- **`effect-off-motion`** (advisory): an effect anchored to a movement lands more than 2 frames away from it.
- **`agent-motion-unchecked`** (info): the edit relies on `agent-only` or `contradicted` events.

## 6. Proof without paid calls

**`bench/motion`** uses small generated clips (FFmpeg lavfi, a few seconds, low resolution) where the truth is known
exactly:
- a box moving on a known path;
- a box entering and leaving;
- a flash frame with a click (an impact);
- a still stretch.

**Simulated agent reports** test the checker:
- the true events with timing errors of ±0.1 to 0.6 s;
- events left out;
- made-up events.

**What it measures:**
- how close snapped times land to the truth, in frames;
- how many true events are confirmed;
- how many made-up events are wrongly confirmed;
- how well tracks agree.

Results go to `bench/results/motion.json`, with measured numbers only.

**What it cannot prove:** that GPT-6.3 Astra itself reports well. That needs the owner to run it in Codex on real
footage. Then the measured verdicts show how often it was right.

**Real-footage check:** on the AI Multiverse takes, measure gesture and hand events only, with no render.

## 7. For agents

- A short skill, `skills/agent-motion/SKILL.md`. It covers:
  - get the watch copy;
  - watch it;
  - write one `motion` op;
  - read the verdicts;
  - use the anchors.
  It names GPT-6.3 Astra in Codex as one way to watch, with no promise about its accuracy.
- One line each in the MCP tool descriptions, for the op and the two views. No new MCP tool, so the surface stays at 10.
- A step in `inspect next`: "movement" is optional, shown when the footage has motion worth using.

## Build order (each step: tests, measured numbers, a local commit; no push without the owner)

1. **The `motion` op, source anchoring, `inspect watch` and `inspect motion`** (agent events listed, no checks yet).
2. **Local verification:** picture change, sound, body and hands, objects, tracks; verdicts and snapping. Plus `bench/motion`.
3. **Uses:** anchors and `motion-target`, cut-on-action option, `direct` moments, follow from a track, pinned graphics and
   traces.
4. **Self-check findings,** the skill page, the `next` step, and the real-footage check.

## Constraints kept

- No paid APIs.
- No model downloads.
- No full-resolution renders in tests.
- Nothing pushed without the owner.
- C: has about 1.5 GB free. Watch copies and test clips are small and cleaned up.

**Files touched:**
- **New:** `media/src/motion.ts` (measure, verify), `engine/src/motion-labels.ts`, `bench/motion/*`,
  `skills/agent-motion/SKILL.md`.
- **Small additions:** `core/src/ops.ts`, `engine/src/api.ts`, `engine/src/direction.ts` (anchors),
  `render/src/craft-checks.ts`, `mcp/src/tools.ts`.

## As built (2026-12-16)

Built as planned: the `motion` op with source anchoring, `inspect watch` and `inspect motion`, the local check with
verdicts, `bench/motion`, `motion:` anchors, `place:"motion-target"`, cut on action, movements as `direct` moments,
`reframe follow=motion:<what>`, pins to agent tracks, the five self-check findings, the skill page, the optional
`movement` step in `inspect next`, and MCP description lines.

Changed while building:

- The check window is ±0.75 s (±0.25 s more decoded for context), not ±0.5 s: reports in the bench were up to 0.6 s off.
- Start and stop edges need 0.3 s quiet on one side and 0.2 s of held movement on the other.
- A point, look, reach or gesture is timed only by hand landmarks. The sharpest picture change on a presenter was as
  often a nod or a word, so without landmarks the report stays agent-only.
- A hit is a sound onset outside the spoken words that a sharp picture peak comes with, or one 30 dB over the moment
  before it. Breaths and mouth clicks on the reference takes were being taken for hits.

Not built:

- Drawn traces along a track (pins ride a track; nothing draws the path).
- `motion-target` places at the event's source position without converting it through a moving crop.
- Cut on action is on `cut` only, not on `clean` or `tighten`.

Real-footage check (read-only, the reference reel's seven takes, no render): the cached footage analyses hold no hand
landmarks, so gestures could not be checked there without running that analysis, which was not run. Instead 112
movements were made up at seeded random times (impact, point, start-move, still; 16 per take). FRAME contradicted 13,
left 65 as agent-only and moved 34 onto a real nearby event. So a `snapped` verdict says something of that kind
happens there, not that the agent named it right; the skill page says so.

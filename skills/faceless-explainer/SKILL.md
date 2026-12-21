---
name: faceless-explainer
description: Plan and polish faceless explainer reels built only from motion graphics and diagrams (no footage), so every idea gets the diagram a motion designer would choose.
---

# Faceless Explainer Reels

## When & Why
Use when the reel has no camera footage: a voiceover or script carried by diagrams, stats and kinetic type. Text on flat boxes reads as a slideshow. A professional explainer gives each idea its own diagram, builds it up in time with the voice, highlights the point being spoken, and keeps one design system for the whole reel.

## Workflow
1. Write or tidy the script so each idea is one or two sentences. Signal structure in words: "first/then/finally", "vs", "used to … now", years, "3 types of", "loops back", "where X meets Y".
2. `video_plan {script, theme?: midnight|paper|neon|clean, wpm?, narration?}`. FRAME splits the script into ideas and picks a diagram for each one (flow, cycle, hub, timeline, compare, stat, list, funnel, tree, venn, before-after, headline, scene). It opens with a headline hook, never repeats a layout twice in a row, cues each item to its sentence, and runs the graphics critic, fixing crowded or wordy scenes itself. Read `decisions` (why each diagram was chosen) and `critic` in the result.
3. If a choice is wrong, edit the storyboard rather than the script. Each scene is `{template:"diagram", frames, transition, diagram:{kind, title, items:[{label, icon?, note?, value?, good?, cue?}], center?, columns?, columnTitles?, unit?, prefix?, character?, prop?}}`. Then call `video_plan {storyboard}`.
4. `video_inspect {what:"graphics"}` scores every scene and lists findings with exact fixes (contrast, text size, wordiness, density, idle stretches, entrances, focus, depth, balance, alignment, caption zone, repeated layouts, theme drift, pace). Fix every `fix` finding before rendering.
5. `video_render {preview:true}`, then `video_inspect {what:"review"}` and look at the frames.

## Characters and illustrations
A `scene` is an animated person, optionally with an illustrated object and a speech bubble:
`{kind:"scene", title?, items:[{label}]? (the bubble), character:{action, expression?, look?, side?}, prop?}`.
- action: idle, wave, point, present, think, shrug, celebrate, stressed, explain, hold. Pick it from what the line feels like: a problem or pain → stressed; a question or "imagine" → think; a result or win → celebrate; "here's the trick" → point or present; a greeting or "follow" → wave; holding up a phone or camera → hold with that prop.
- expression: neutral, happy, surprised, worried, focused (each action has a sensible default). look: 0-5 picks skin tone and hair; keep the same look for the whole reel so it reads as one narrator. side: the side the object or bubble is on.
- prop: laptop, phone, lightbulb, rocket, coins, chart, clock, target, trophy, mail, lock, magnifier, gear, cloud, calendar, megaphone, heart, plant, book, camera, money, chat, shield, cart. Each pops in and has its own small loop (the rocket floats, the gear turns, the chart bars grow).
- The planner turns a headline into a scene when its words carry a feeling or gesture, at most one scene in three; pass `characters:false` to keep only diagrams.
- Use a person for the hook, emotional turns and the call to action; use diagrams for the information. A reel that is all characters has no content; a reel with none has no warmth.

## Rules a designer would follow
- One idea per scene. At most 5 items on screen at once, and labels of 7 words or fewer.
- Build, don't dump. Items enter on their spoken cue. The current item is highlighted and earlier ones stay readable but quieter.
- Choose the diagram by the idea's shape:
  - steps → flow
  - a loop → cycle
  - parts of one thing → hub or tree
  - dates → timeline
  - two options → compare
  - a change → before-after
  - one number → stat
  - stages that shrink → funnel
  - an overlap → venn
  - a claim, hook or call to action → headline
- Never use the same layout in two scenes in a row. Vary the shape of the frame, not the design system.
- Keep one theme, one heading font and one body font. Use the accent only for what is being said now.
- Something moves at least every 1.5 s: the background drifts and the camera pushes gently.
- Keep the bottom 22% (9:16) clear for captions.
- Use real icons chosen from the label's words. A numbered badge is the fallback, not the default.

## Limits
- Characters are one flat, front-facing figure with ten actions; they do not walk across the frame, sit, or lip-sync. Import images into a `custom` scene when the idea needs a real picture.
- A timeline needs 3 or more dates. Two dates become a before-after.
- The hub's spokes are short when there are many items. Use a list when there are more than 5 parts.

# Story explainer

Split-screen reel: a dark animated panel on top, the speaker below, and clean sentence-case
captions sitting on the seam between them. Load it with `loadStylePack('story-explainer')`; the
numbers (layout, pacing, sound, checks) live in `style.json`.

## Taste
- Show the claim, do not repeat the words. If the panel only restates the speech, cut it.
- Full-face for the hook (2-5 s), the punchlines and the reveal. Split for explanation.
- One chapter strip per act: 01 THE COST / 02 THE LOCK-IN / 03 THE FIX.
- Captions live on the seam (y about 0.5), never on the clothing and never on busy texture.
- One accent colour, and it means something: blue = names, red = problem, green = gain.
- A visual change at least every 4 s. A static stretch longer than that is a bug.

## Which panel for which line
- "Taking too much": meter.
- Comparisons: bars.
- "Not any more": strike-through.
- "How it works": flow.
- A number: count-up.
- "What failed": checklist.
- The call to action: social card.

## Sound
- Pop on a panel entrance, whoosh on a layout switch, ding on a big number, click on a button.
- Master -14 LUFS, at most 14 sfx per minute. Sfx support the cut, they do not decorate it.

## Typical mistakes
- Static stretches with nothing changing.
- Text cards that restate the speech.
- Graphics over the face.
- Captions on busy texture or on the clothing.
- Everything yellow: accents that mean nothing.
- Long split runs (over 14 s) with no full-face relief.

## Worked example
See `examples/story-explainer/DIRECTING.md`.

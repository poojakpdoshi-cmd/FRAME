# Creative intelligence: what transfers into FRAME, and what stays with the model

The goal is that a capable coding agent, not only Claude, can make professional edits with FRAME. This page records
what made the difference in real edits, where each capability now lives, and what no amount of tooling will hand over.
It is written for the next agent and for whoever maintains FRAME.

## Where better decisions actually came from

On the NVIDIA × SpaceX edit, every improvement over FRAME's automatic output came from one of four sources:

| Decision | Source | Now in FRAME as |
|---|---|---|
| The keynote subject was a speck; crop 1.7× into the picture | Seeing the frame | `inspect brief` reads the picture band, the burned-in text and the empty space, and says the fill scale (`layout`) |
| "Kyber \| Galaxy" split across caption pages; pages ending on "into" | Reading the captions | Phrase-aware pagination, automatic |
| Header and captions had the same weight | Design judgment | Skill §4 and the review question "read order"; the answer still needs eyes |
| A 30 px kicker is about 11 pt on a phone | Measurement | Point-based legibility QA, objective below 9 pt |
| A shirt print read backwards | Reading text in the picture | `frame { flip }`; noticing it still needs eyes (no OCR installed) |
| Black masks looked grey against the footage | Seeing a 16-vs-0 seam | Root-cause colour fix, regression-tested |
| A dropped header stayed on screen | Knowing the API | Documented; `remove { id }` |

Most of these are perception (seeing, reading) followed by a small, specific decision. FRAME can measure some
perception (sizes, bands, collisions, loudness). It cannot see on the agent's behalf.

## The six capabilities

**1. Knowledge and craft principles.** These transfer fully, as reasons.
- `skills/directing-an-edit` is the method, with its failure patterns.
- The specialist skills cover type, motion, colour and sound.
- The risk is that principles harden into templates. The skill therefore states each principle with its reason and when not to use it.

**2. Contextual understanding of footage and intent.** This is partly transferable.
- FRAME measures:
  - shots, motion, speech and silences
  - the presenter region
  - the frame layout: where the picture sits, burned-in titles and captions, free space for type (`packages/media/src/layout.ts`)
  - whether the source already carries captions
- The model must still bring:
  - what the speaker means and what matters to this audience
  - what the product is
  - cultural and language nuance (Hindi/Hinglish speech)
  - recognising the things in the picture

**3. Creative judgment: concept, technique, restraint.** This stays mostly with the model.
- What transfers is a procedure and safe defaults:
  - develop two or three approaches and choose one with a reason
  - decorative fixes are proposed, never auto-applied
  - no stock sound effects
  - an effect budget
- What does not transfer: choosing the idea, and knowing that this particular edit is better held still.

**4. Technical execution.** This transfers almost fully.
- The ops, scene compositions, caption ranges, exact graphics colour, audio finishing and QA all live in FRAME.
- Agents fail here mainly through API friction. Fixes so far:
  - `frame { src }`, because clip ids change on every re-cut
  - scene-key errors that state the valid range and the fix
  - `remove { id }` for scenes

**5. Visual and auditory criticism.**
- **Measurement transfers.** QA covers legibility in points, collisions, contrast, loudness, music masking speech, and black frames.
- **The viewing setup transfers.** `inspect review` gives one labelled phone-scale sheet at cuts and graphic keys. `inspect compare` shows two renders at matched moments. Both carry the same ten critique questions as the skill.
- **The looking stays with the model.**
  - An agent without vision gets measurements only.
  - No agent can listen. FRAME measures sound, but nobody judges it by ear unless a person does.

**6. Iterative improvement.** The procedure transfers: render, sheet, answer the questions, change the timeline, compare the same moments. Noticing what is wrong, and deciding that a change is better, stays with the model.

## What this means in practice

- **A capable multimodal agent** that follows the skill, looks at its sheets and revises should avoid the failures FRAME's automatic pipeline makes. The blind evaluation in `eval/blind/` tests this claim. It is not assumed.
- **A text-only agent** gets correct, legible, restrained edits at best. It will miss anything that needs seeing:
  - mirrored text
  - a tiny subject that FRAME has not measured
  - a poor frame
- **No agent's edit should be called professional on the strength of passing QA.** QA proves the file is sound, not that the edit is good.

## Architectural decisions

1. **Measure when you can; ask when you can't.** Taste is never encoded as a score. Where FRAME cannot measure, it asks the reviewer a precise question.
2. **Restraint is the default.** Decoration is proposed with its reason, never applied silently. Sound effects are opt-in.
3. **Outputs are built to be looked at.** One labelled sheet instead of sixteen images, and plain-language layout notes instead of raw numbers, to save agents' tokens and attention.
4. **The evaluation lives in the repository and is blind.** Whoever makes an edit does not grade it.

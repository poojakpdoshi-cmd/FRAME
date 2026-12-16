---
name: edit-structures
description: Professional story structures as data, in any language - read the cut as numbered sentences, label each with a role, choose a structure from the library, and let the self-check hold the cut to it (missing beats, order, late hook, more than one ask, metronomic cutting).
---

# Edit Structures: the paper edit

Editors decide the story before the picture. In FRAME that is the paper edit: the cut as numbered sentences, each
with a role, fitted to a structure from the library. It works in any language: FRAME reads cues where it has a
lexicon (`packages/speech/lexicons/`: en, hi, hinglish) and language-free signals everywhere (the opening line,
questions, figures, names, clicks); you read the words and label what it cannot.

## The loop

1. `video_inspect {what:"sentences"}` gives one line per sentence: `n t0-t1 role tags | text`.
   - `hook` is a label you or FRAME's lexicon gave; `hook~0.8` is FRAME's reading, with its confidence;
     `(proof?)` is a guess too weak to act on.
   - Tags: `?` question, `!` exclamation, `#` figure, `@name` a glossary name, `↑` stressed, `⏸` pause after, `▶` a click.
   - It also reports the best-fitting structure, its findings, and any near tie (`open`: you choose).
2. Label in one op, in any language: `video_edit {ops:["story problem-solution 1=hook 2-3=problem 4=reveal 7=cut 9=cta"]}`.
   - `cut` removes the sentence. Ranges and lists work (`2-3`, `4,6`). Relabel any time; other labels stay.
   - Labels are anchored to the source words: they follow later cuts and are undone with the revision.
3. `video_inspect {what:"sentences"}` again until nothing must-have is missing.
4. `video_inspect {what:"check"}` reports the structure findings with the rest once a structure is chosen.

`video_inspect {what:"next"}` shows where the edit stands in the method and the one command to run next.

## Roles

hook, context, problem, stakes, promise, reveal, solution, demo, step, example, proof, result, comparison,
objection, turn, lesson, recap, cta, chapter, aside. A proof needs a figure or a test; a demo needs something shown.

## Talking-head structures (`packages/story/structures/talking-head/`)

| id | Use | Beats (optional in brackets) |
|---|---|---|
| problem-solution | A pain, then the answer and why it works | hook > problem/stakes > reveal/solution > [proof/demo/result/example] > [cta] |
| listicle | A promised count, then the items in order | hook > [promise] > step... > [recap/lesson] > [cta] |
| story | Something happened: setup, turn, lesson | hook > context > turn/problem > [result] > lesson > [cta] |
| hot-take | An opinion, the reasons, the concession, the verdict | hook > proof/example/comparison > [objection/turn] > lesson/result > [cta] |
| myth-bust | The fact, the myth named, why it is wrong, the fact again | hook > context > turn/proof > lesson/recap > [cta] |

Every structure also sets the hook (first word by 0.5 s, the hook landed by 3 s), one ask in the last 20%, and
the rhythm (shots of 1.5-6 s, nothing static over 4 s, shot lengths that vary). Each number names its source
in the file (`sources[]`); house numbers are marked as house.

## Findings (advisories: story is a judgement)

- `missing-beat`, `beat-order`, `extra-beat`, `beat-too-long`, `beat-repeats`: the story against the structure.
- `slow-open`, `late-hook`: the first word or the hook arrives late.
- `cta-not-at-end`, `beat-early`, `many-asks`: the ask is early, or there is more than one.
- `metronomic-cutting`: every shot about as long as the last (cuts between takes and split windows counted).

Fix the story first (relabel, cut, reorder with `move`), then the picture.

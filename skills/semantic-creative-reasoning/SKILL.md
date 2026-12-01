---
name: semantic-creative-reasoning
description: Read footage the way an editor does and hand FRAME the meaning (purpose, takeaway, concepts, audience, dependencies, emphasis, restraint) through frame.understanding/1, so the edit follows meaning rather than keywords.
---

# Semantic Creative Reasoning

## Purpose
FRAME's local heuristics read words, not meaning. On held-out productions they agree with an editor's decision only half the time (`eval/semantics`: 50 %). They never notice when a moment should be left alone (0 of 7). They miss demonstrations described indirectly ("watch what happens when I drag it"), and they put a stat graphic on "40 million dollars" in a story about a fire. A reasoning agent supplies the meaning, and FRAME turns it into decisions. In the same held-out set, correct meaning yields 97 % of the editor's decisions, and a blind agent reached 82 %.

## Required evidence
- `video_plan {mode:"produce", action:"status", id, section:"semantics"}`: the request packet. Each segment shows **measured** evidence (scene, on-screen text, presenter, motion, words/s) kept apart from FRAME's **heuristic** guess and any **model** conclusion already accepted.
- The goal (`goal`, structured goal) and, when known, the audience.

## Decision principles
- **Purpose** is what the segment does for the viewer, not what words it contains. A figure inside a loss is narrative, not a claim. "It just sorts everything by speaker" is a demonstration when "it" is the product on screen.
- **Restraint** is a decision, not an absence. Grief, confession, landscape and silence carry themselves. Mark them, and FRAME preserves them: no graphics, punch-ins or cutaways.
- **Audience** changes what must be shown. Novices get the concept made visible (essential); experts are spared definitions.
- **Concepts**: name the idea a visual should carry, with importance 0–1. At 0.7 or above, and if nothing on screen shows it, FRAME plans an explanation and uses your words as the research query.
- **dependsOn**: a line that only makes sense after another one never opens the video and is cut together with what it needs.
- **Emphasis**: the two or three words that carry the meaning. They lead the caption emphasis.
- **Confidence**: give one per conclusion. Below 0.55 FRAME records the conclusion as uncertain and does not act on it. Omit rather than guess.

## Appropriate / inappropriate
- Use it for any production where meaning matters more than keywords: stories, explainers, unfamiliar products, irony, indirect references.
- Don't relabel segments to force graphics. Don't claim restraint everywhere to avoid work. Don't invent products or facts that aren't in the transcript.

## FRAME interfaces
```json
video_plan {"mode":"produce","action":"revise","id":"p","understanding":{"schema":"frame.understanding/1","segments":[
  {"id":"g1","purpose":{"label":"narrative","confidence":0.9,"evidence":["the money is irony: it did not matter"]},
   "meaning":{"takeaway":"the loss outweighed the money","restraint":"a loss, not a statistic","emphasis":["mattered","burned"],"tone":"serious"}},
  {"id":"g2","purpose":{"label":"concept","confidence":0.85},
   "meaning":{"audience":"novice","takeaway":"electrons passing along proteins release energy","concepts":[{"text":"electron transport chain","importance":0.9}],"dependsOn":["g1"]}}]}}
```
Then read `section:"visual-plan"` (what to show, see visual-storytelling) and `section:"ask"` (conclusions not acted on).

## Expected behaviour
- Segments marked with restraint get no graphics or punch-ins.
- Model purposes re-derive opportunities. A demonstration becomes a genuine-capture requirement, never a stock stand-in.
- Dependencies hold under tight cuts.
- Emphasis words lead the captions.
- All of this persists across later revisions.

## Failure patterns
- Labels without evidence.
- Every segment marked essential.
- Restraint on a tutorial step that needs its demonstration.
- Confidence 0.9 on a guess.
- Packets answered by keyword matching again (a "figure" means "claim").

## Verification
- Score your reading blind: `node eval/semantics/run.ts --packets <dir>`, answer each packet without seeing `heldout.json`, then run `node eval/semantics/run.ts --docs <dir>`.
- In a production, confirm `section:"semantics"` shows your conclusions as `model`, and that `section:"opportunities"` and `section:"camera"` reflect them.

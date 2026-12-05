# Blind evaluation: can an agent make a professional edit with FRAME?

This kit measures whether a coding agent working with FRAME produces better videos than FRAME's automatic pipeline,
on footage nobody tuned FRAME for. Anyone can run it: Codex, Antigravity, Claude, a person. It contains **no expected
results**. What "good" means is in each brief and in the review questions, and it is judged by someone who did not make the edit.

## The three tasks

Each needs a different kind of judgment, so no single trick can pass all three.

| Task | Footage | What it tests |
|---|---|---|
| `explainer` | Five raw phone takes of one person talking to camera | Finding the story in unordered takes, choosing retakes, captions, emphasis without decoration |
| `product` | One handheld retail clip and a logo | Product as hero, brand without clutter, honest claims, possibly non-English speech |
| `sensory` | A several-minute landscape ASMR compilation, no speech | Choosing moments, cutting to sound, vertical framing, restraint with type |

The briefs are in `tasks/*.json`, in the client's words. They say what the client wants, never how to edit.

## Running it

Requirements: Node 24, FFmpeg on PATH, and a speech engine (`node bin/frame.js doctor`). No paid services.

1. **Footage.** Copy `footage.example.json` to `footage.local.json` (git-ignored) and point each key at a local file.

2. **Baselines.** These are FRAME's automatic pipeline, with no agent judgment:
   ```
   node eval/blind/run.ts baseline <task> --as auto-now
   ```
   To measure an older FRAME too, check it out somewhere, for example `git worktree add --detach ../frame-old <commit>`, then:
   ```
   node eval/blind/run.ts baseline <task> --as auto-old --frame ../frame-old
   ```

3. **The agent under test.**
   ```
   node eval/blind/run.ts setup <task> --as <agent-name>
   ```
   This creates a FRAME project with the footage imported and transcribed, plus a `TASK.md`. Give the agent **only** that `TASK.md` and the repository. It must:
   - read `AGENTS.md`
   - work only through FRAME's CLI or MCP
   - render to `renders/final.mp4`
   - write `NOTES.md`

   Don't help it, and don't show it other entries or any results document.

4. **Judge.**
   ```
   node eval/blind/run.ts judge <task>
   ```
   This shuffles the entries (2 to 4), assigns them letters, measures each one, and writes `out/<task>/review/`:
   - `A.mp4`, `B.mp4`, …
   - a twelve-frame phone-scale sheet per edit
   - a line-up sheet of all edits at matched moments
   - `objective.json`
   - `REVIEW.md`

   The letter-to-entry key goes to `out/<task>/sealed/`.

5. **Review.** A reviewer who did not make any of the edits opens only `review/`, watches every video with sound, and fills in `REVIEW.md`.
   - Run several reviewers if you can: different models, and a person who edits.
   - Then `node eval/blind/run.ts unseal <task>`.

## How to read the result

- **Objective measurements are necessary, not sufficient.** Correct size, duration window, loudness near -14 LUFS, true peak below -1 dBTP, no stray black, no FRAME objective defects: a broken file fails, but a passing file can still be a bad edit.
- **The subjective review is the result.** An agent's edit is better only if independent reviewers prefer it, for reasons they can point to in frames. A preference with no concrete reason counts for nothing.
- **Report what failed as plainly as what worked.** If the automatic pipeline wins a task, that is a finding.
- **The person who made an edit must not grade it.**

## Rules that keep it honest

- The footage must be new to whatever is being evaluated: not used to develop the method, the tools or the prompts.
- Agents get the brief and the repository, nothing else. No hints, examples of good answers, or earlier runs.
- Keep every entry, including failed ones. Name entries for the agent or the code version (`auto-now`, `codex`, `antigravity`), never for the expected outcome.
- Footage rights stay with their owners; evaluation outputs are for private review.

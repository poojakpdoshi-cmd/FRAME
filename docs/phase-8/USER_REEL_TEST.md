# Test FRAME on your own reel (about 15 minutes, all local)

You need one **unedited** 30–60 s talking reel that you own (for example an informative Instagram reel,
straight from the camera, with your pauses and retakes). Nothing is uploaded.

## 1. One-time setup
1. Node 22+, FFmpeg (`tmep doctor --require` must print `ok: true`).
2. Two copies of FRAME side by side: this one and the version to compare against, e.g. Phase 7:
   ```bash
   git worktree add ../frame-p7 feat/phase-7-quality
   ```
3. Optional, recommended (sizes and licences are shown before anything downloads):
   - `tmep models`, then `tmep models install --confirm`: MediaPipe models (≈ 64 MB) for framing.
   - Speech: a transcript is needed. Either export your own captions as `my-reel.srt` (most accurate), or
     install a local engine. On clean English, Parakeet-TDT measured 9.6 % WER (read speech). Other
     languages and noisy audio are lower, and FRAME asks for caption review in those cases.

## 2. Run
```bash
node bench/phase8/compare-reel.ts --clip ~/Videos/my-reel.mp4 --srt ~/Videos/my-reel.srt --a ../frame-p7 --b . --out ./reel-test
```
Defaults: informative genre, 9:16, captions on, 30–45 s. Change them with `--genre` (informative | educational |
product | podcast | cinematic | sports) and `--target` / `--min`. Each version makes the same single
production call. It takes a few minutes per version.

## 3. Review blind
Send the folder `reel-test/review/` to people who did not make the edits (two or more if possible):
- `my-reel-X.mp4`, `my-reel-Y.mp4`: the two complete edits (watch each with sound);
- `my-reel-XY.mp4`: both side by side, with X's audio;
- `form.csv`: score each criterion 1–5 (editorial, visual, captions, pacing, audio, effects; definitions in
  `docs/phase-6/RUBRIC.md`) and say which version they prefer.

Only after the forms come back, open `reel-test/key.json` to see which version was X. Report every reviewer's
scores, not just the average, and say how many reviewers there were. A score you give yourself after seeing
the key is **not blind**; label it so.

## 4. Check what FRAME did
`reel-test/production-eval-b.json` lists, for each version: decisions (structure chosen and why, hook,
retakes, fillers and stutters removed), open questions (`ask`), Inspector findings by class, corrections and
creative revisions (accepted or rejected, and why), duration, loudness and processing time.

What it will not do: change your background, apply a colour look, invent product footage or override what
you asked for. It may leave decisions open (music, a weak hook, unreviewed captions); those are in `ask`.

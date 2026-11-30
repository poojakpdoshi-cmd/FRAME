# Creator evaluation

The requested `C:\Users\Poojak Doshi\Downloads\newreeltoday claude` folder is not mounted in this Linux workspace. No private footage was uploaded. No independent human reviewers were available. Synthetic fixtures cannot satisfy this acceptance gate.

On the user's Windows machine, use C: only. Keep the original footage unchanged. Install the repository's normal local prerequisites with `node bin/frame.js doctor --require`; use an already installed local speech engine, or put reviewed, measured word transcripts beside each video as `<filename-without-extension>.words.json`. SRT-derived approximate timings are not caption-grade evidence.

Run from the Phase 16 checkout:

```powershell
node bench/phase16/local-eval.ts --media 'C:\Users\Poojak Doshi\Downloads\newreeltoday claude' --out 'C:\FRAME-evaluation\phase16'
```

Run the same harness with `--repo 'C:\path\to\phase15-checkout' --out 'C:\FRAME-evaluation\phase15'`, using exactly the same media and word transcripts. The baseline must be commit `a783f20f7499794ef7f3e995eec96c3fe72ae333`. The harness refuses an existing project, never deletes footage, makes no network calls of its own and refuses Windows paths outside C:. Production capture is not authorized in this procedure. Local model/ASR availability can cause an explicit failure; do not silently substitute fabricated transcripts.

Watch both complete outputs with headphones. Randomize labels A/B for reviewers. Record narrative meaning, relevance, audience comprehension, composition, typography, subject visibility, pacing, transitions, colour, image quality, dialogue clarity and instruction compliance. Record missed treatments and unnecessary interventions with timestamps. Separate technical defects from preferences. Preserve approved spans with `constraints.approvedRegions:[[start,end]]` before autonomous refinement. Rate whether each accepted change improves its stated purpose, and check neighbouring material for regressions. Retain both MP4s, `evaluation.json`, production JSON and Inspector findings locally.

Use a fresh project for each aspect ratio (9:16, 1:1, 16:9). For square multi-speaker work, enable the already supported local face models and include labelled turn times; the synthetic regression is evidence of key timing, not a real-person crop-quality result. External dialogue-track replacement remains unsupported.

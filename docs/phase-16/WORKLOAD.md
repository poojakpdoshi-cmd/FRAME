# Workload and evaluation evidence

All processing is local. No provider token usage was available; token savings are not claimed. The Python model experiment has its own worker RSS measurement. Production workloads use the existing `bench/phase8/proctree.ts` process-tree sampler (200 ms). Filesystem totals and actual render streams are recorded separately. Shared-runner concurrency makes wall times descriptive, not a controlled speed benchmark.

## Isolated affected-region source retrieval

`node bench/phase16/inspection.ts <new work folder>` generates 900 s of seeded noise and retrieves source seconds 890–896. The old prefix method decodes 28,672,000 bytes in 2,604 ms; direct seeking decodes 192,000 bytes in 148 ms. **The selected float samples are byte-identical.** This is a 149.33× decoded-buffer reduction and 17.59× wall-time reduction for this one retrieval. It is not an end-to-end production speedup. Raw result: `inspection-results.json`.

## Identical-input production comparison (initial render)

Both versions received the same two synthetic spoken videos and constraints through MCP. Output length was 18.69 s before frame quantization. Phase 15 placed no graphic or supporting visual. Phase 16 placed one spoken-stat graphic and one authorized capture of the local fixture dashboard. No real footage or independent creative evaluation was involved.

| Measurement | Phase 15 | Phase 16 initial |
|---|---:|---:|
| Production | 51,211 ms | 60,917 ms |
| Total harness wall time | 52,826 ms | 62,942 ms |
| Peak process-tree RSS | 841 MB | 1,104 MB |
| Graphics / supporting visuals | 0 / 0 | 1 / 1 |
| Full final encoded inspection | existing pipeline lacks it | performed; objective defects 0, advisories retained |

Final reviewed re-render: production **151,193 ms**, harness **157,274 ms**, peak tree **1,238 MB**, **one labelled comparison chart and one supporting visual**, **18.700 s** encoded duration. Final audio: **−14.26 LUFS**, **−1.5 dBTP**, zero measured sync offset in the two speech clips (r 0.981/0.986). No black/silence segments. One substantive advisory remains: full-range luma extremes. The initial fallback stat's confusing label was caught during visual review; it was replaced with a two-value chart starting on the spoken number, with a shorter title and consistent caption bounds. The old fallback render is retained as intermediate evidence, not the final demonstration.

The extra acquisition, Canvas chart and full final inspection increase runtime and memory. No overall speed or token saving is claimed. Project disk use: baseline 10,203,244 bytes; reviewed revision 16,870,577 bytes; shared inputs 321,018 bytes. Both harnesses used four public tool calls; no provider tokens were reported. Raw results/resource records are `demo-before-results.json`, `demo-after-results.json`, `demo-before-resources.json`, `demo-after-resources.json`. Complete audiovisual outputs are retained in `/workspace/frame-evidence/phase15/renders/demo.mp4` and `/workspace/frame-evidence/phase16-comparison/renders/demo.mp4`. They are synthetic correctness demonstrations, not human quality evidence.

## Square framing, encoded pixels

`node bench/phase16/square.ts <new work folder> <Phase15 checkout>` uses one seven-second synthetic marker video and labelled speaker keys, then renders with each checkout's actual planner. At 4.25 s after the turn, the old output has **0 red marker pixels** at 108×108 analysis resolution; the revised output has **240**. At 5 s the old output has only 96, while the revised output still has 240; both have 240 at 1 s and 6 s. This demonstrates the second speed limiter delaying a turn and the revised planner preserving it. It does not measure real face detection. Complete square videos and `square-results.json` are retained.

Reproduce from the Phase 16 checkout with `node bench/phase16/demo.ts --repo <checkout> --dir <new project folder> --inputs <shared input folder>`, wrapping with `node bench/phase8/proctree.ts --` on Linux. Use the same input folder for both versions. Local Chromium is required for automatic fixture capture. The Phase 15 baseline must be `a783f20f7499794ef7f3e995eec96c3fe72ae333`.

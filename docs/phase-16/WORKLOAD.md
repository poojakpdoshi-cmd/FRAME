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

The extra acquisition, creative work and full final inspection increase runtime and memory. No overall speed or token saving is claimed. Both complete videos, result JSON and resource logs are retained locally. The final implementation is being re-rendered after integration regression fixes; the final result will be recorded here.

Reproduce from the Phase 16 checkout with `node bench/phase16/demo.ts --repo <checkout> --dir <new project folder> --inputs <shared input folder>`, wrapping with `node bench/phase8/proctree.ts --` on Linux. Use the same input folder for both versions. Local Chromium is required for automatic fixture capture. The Phase 15 baseline must be `a783f20f7499794ef7f3e995eec96c3fe72ae333`.

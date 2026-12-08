---
name: token-optimization
description: Keep MCP calls compact via selective inspection, batched ops, summary helps, and cached stages.
---

# Token Optimization

## When & Why
Use in every agent loop to keep context clean and fast while preserving FRAME's full visual quality.

## Best Practices
- Use `video_plan {mode:"produce"}` **stage caching** and `section` reads (`section:"script"|"opportunities"|"quality"|"ask"|"direction"`) instead of dumping full state JSON (`detail:"minimal"` on status/edit/inspect).
- **Inspect selectively**: `video_inspect {what:"transcript", find:"..."}` or `from`/`to` windows rather than pulling full raw word arrays.
- **Batch `video_edit`** `ops` into one atomic revision instead of one call per adjustment.
- **Compact `video_help`**: request specific topics (`direction`, `design`, `motion`, `ops`, `presets`, `production`) without `schema:true` unless writing raw specs.
- **Fast iteration**: use `video_inspect {what:"review"}` (fast draft PNGs) and `preview:true` before `until:"final"`.

## Common Mistakes & Prohibitions
- Writing raw FFmpeg filtergraphs or ASS text by hand instead of FRAME ops / `frame.direction/2`.
- Polling `video_status` in tight loops (use `wait` on `video_render` / `video_transcribe`).
- Passing `detail:"debug"` by default.

## Required Validation
Confirm stage cache hits (`unitsCached`) and keep production loops bounded to minimal tool turns.

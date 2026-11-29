# Phase 16 architecture

The branch is stacked directly on `feat/phase-15-longform` at `a783f20f7499794ef7f3e995eec96c3fe72ae333`. PR #42 is a draft stacked on #41 (`523b191`). Ancestry was verified locally; Phase 15 Actions run `46283386561` finished with all six OS/Node jobs successful.

## Shared creative planning

`creative-sources.ts` calls the existing understanding/planning code for each video source, namespaces segment/opportunity/item IDs, combines caption needs, and shares one design system. Acquisition requirements retain source identity, including when fulfilled later. The long-form selector still owns chapters, takes, order and sync; the creative planner receives its actual retained ranges. Timed treatments map through the placed clips by source identity. Audio, colour and reframe operations target source clips. Speaker cards and compositions cannot cross a retained source boundary unnoticed. Treatment durations are fitted before scene compilation, preserving their animation timing. Caption policy is applied before compositions are validated.

Single-source production shares the same compiler and clip-scoping path. This also fixes dialogue compression silently targeting the audio master rather than the source clips. The old `frame.production/1` and `frame.plan/1` schemas remain readable; new fields are optional. No paid service, model dependency, protocol rename or repository identity change is introduced.

Comparison graphics start on the first spoken number, with a compact unit-bearing title. A legacy stat cannot bypass a declined richer treatment. Render review exposed the misleading fallback and added a criticism regression for collapsed two-value stat labels. Caption placement and preset avoidance now use the same conservative two-line bounds as scene validation; landscape captions stay inside the default 12% bottom safe area. Scene entrances count as sound-cue causes and as editorial events.

## Criticism and exploration

The existing technical/editorial/design/AV Inspector remains authoritative for measured defects. `creative-qa.ts` adds source-scoped missed-graphic opportunities and interventions over preserved regions. `frame.critique/1` inventories 17 dimensions with findings, affected spans, evidence and explicit limitations. An empty dimension never means an aesthetic pass. Existing treatment candidates (card, split, PiP, full frame, chart, diagram) retain reasons and alternative scores; geometric scores are not human preference measurements.

Refinement compares two bounded alternatives: keep the current edit, or apply a proposed correction. Both are encoded and inspected. Render failures roll back. Acceptance requires reproduction of the target before the change, resolution afterwards and no newly detected objective defect (no new non-informational finding for a subjective candidate). Each attempt stores purpose, evidence, expected improvement, actual unit-aligned span, ops, preview paths, verification results and elapsed time. At most two objective cycles, six candidates per cycle and three creative candidates run. Approved regions and approved profiles constrain refinement. This is a bounded local search, not broad autonomous creative mastery.

## Selective inspection

`video_inspect {what:"qa",file,renderedRange:[start,end]}` uses the actual span returned by segment rendering. Timeline layout checks remain global; expensive encoded contrast, frame and audio checks use the supplied segment with correct time offsets. Source sync verification seeks directly to its six-second reference window instead of decoding the whole prefix. Full final renders are inspected again. Chapter revisions still perform full-output inspection; persistent region-level QA caching remains open.

The renderer reasserts CFR after effects and before `xfade`, fixing a real FFmpeg 7 regression. Signal-stat summaries sample two frames per second while black detection still scans every decoded frame. Neither sampled inspection nor sampled tracks prove absence of every defect.

## Optional semantic research

An offline Python/ONNX MiniLM adapter verifies pinned model/tokenizer hashes, limits batches, uses CPU only and performs no network operations. It is a research adapter invoked by the benchmark, not enabled in production. Its prototype classification underperformed. Existing local MediaPipe detection/tracking/mouth activity remain available. They do not provide general narrative or audiovisual-event understanding.

# AGENTS.md — Canonical Agent Contract for FRAME

**FRAME** (*Footage Reasoning and Agent-driven Media Editing*, formerly TMEP) is local-first media-production infrastructure powered by the **Token-Minimal Editing Protocol (TMEP)**.

This file is the canonical source of truth for all AI coding and editing agents (Claude Code, Codex, Antigravity, Cursor, and MCP clients). Do not duplicate its rules elsewhere; load specialized guidance on demand from `skills/<name>/SKILL.md`.

## Core Principles

1. **Creative quality over feature count**: A restrained, legible, well-paced edit beats a cluttered timeline with excessive zooms and pop-up graphics.
2. **Evidence-grounded edits**: Never fabricate visual evidence, transcript timestamps, or QA results. Distinguish observed facts from inferred creative choices.
3. **Token minimalism**: Use compact MCP tools (`video_plan`, `video_edit`, `video_inspect`) and FRAME DSL ops (`217` tokens vs `18k+` raw scripts). Inspect only what you need (`detail: "minimal"` or `"standard"`).
4. **Local-first & deterministic**: Prefer FFmpeg, `libass`, `@napi-rs/canvas`, and local Whisper over ad-hoc external scripts.

## Mandatory Prohibitions

- **No excessive zooms**: Never spam punch-zooms or leave `push`/`jumpZoom` active when restrained/static framing is requested.
- **No meaningless animations**: Every graphic, reveal, or transition must serve comprehension or pacing.
- **No fabricated visual evidence**: Never present synthetic mockups or stock placeholders as genuine product footage or real-world events.
- **No inaccurate captions**: Never invent or proportionally guess word timestamps for voiceover sync; flag `approx: true` or reject when strict sync is required.
- **No unnecessary background changes**: Preserve consistent framing and backgrounds across continuous explanations.
- **No irrelevant graphics**: Do not auto-insert decorative icons/stats that contradict or distract from the narration.
- **No unverified quality claims**: Never claim a render looks or sounds good without probing output streams, checking safe zones/collisions, and inspecting rendered frames.

## Production Pipeline

1. **Inspect & Diagnose**: Run `doctor` / `video_doctor` if environment state is unknown; `video_import` media; `video_transcribe` (or `transcribe-batch`); `video_inspect {what:"brief", asset, task}` instead of asking the user to describe the footage. Treat `inferred` items as suggestions with evidence, not facts.
1b. **Research before editing**: `video_research {action:"plan", genre, topic}` gives search queries. Run them with your web search tool, open the strongest sources (viral examples of this type, editor breakdowns), then `video_research {action:"save", guide}` with rules per area (hook, pacing, captions, typography, motion, transitions, sfx, music) citing source ids and the settings you decided. FRAME's director takes its pacing, captions, transitions and sound choices from the guide and cites it. No web access: `video_research {action:"save", offline:true}` stores the built-in rules, and you must tell the user the edit was not researched.
2. **Creative Direction**: Load `skills/directing-an-edit/SKILL.md` first: it is the method for every edit. Decide the point, what not to add, and one design system. `video_plan {mode:"produce"}` gives an automatic draft from genre defaults; never deliver it without directing and reviewing it.
3. **Rough Cut & Structure**: `video_plan` or `video_storyboard` / `video_script`.
4. **Fine Edit & Motion**: `video_edit` with compact FRAME ops (`cut`, `trim`, `broll`, `gfx`, `scene`, `fx`, `transition`, `music`, `sfx`).
5. **Render, Look & Revise**: `video_render {preview:true}`, then `video_inspect {what:"review"}` and look at the phone-scale sheet; fix the timeline, re-render and `video_inspect {what:"compare"}` the same moments. Passing QA proves the file is sound, not that the edit is good. Then the final `video_render`.

## Canonical Document Map

- `INSTRUCTIONS.md` — Operational guide for MCP tools, CLI commands, and FRAME protocol usage.
- `QUALITY_STANDARDS.md` — Measurable technical and creative acceptance gates.
- `ARCHITECTURE.md` — Package boundaries, rendering backends, and data flow.
- `ROADMAP.md` — Phased development plan (implemented vs planned capabilities).
- `skills/<skill>/SKILL.md` — Modular domain skills loaded only when needed.

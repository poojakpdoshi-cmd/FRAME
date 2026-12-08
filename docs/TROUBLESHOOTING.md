# Troubleshooting

Run `node bin/frame.js setup` first: it names what is missing and the exact command to fix it.

| Symptom | Cause | Fix |
|---|---|---|
| `E_ENGINE_MISSING: no local speech engine installed` | no speech engine is installed (FRAME doesn't bundle one) | `frame setup` → Windows `--only speech-windows --confirm`; or import subtitles: `frame transcribe v1 --file subs.srt` |
| `E_ENGINE_FAILED: sherpa-onnx failed` | Python packages missing (sherpa-onnx, numpy) | `frame setup --only sherpa-onnx` prints the pip command for FRAME's venv |
| `E_FFMPEG_MISSING` | FFmpeg not on PATH | install it (see INSTALL.md) and open a new terminal, or set `FRAME_FFMPEG` / `FRAME_FFPROBE` |
| Captions not burned although requested | transcript from an unverified engine or approximate timing | review the transcript or import subtitles; the production's `ask` list says which |
| `E_DOWNLOAD ... incomplete; run again to resume` | interrupted download | run the same command again; it resumes |
| `E_DOWNLOAD ... does not match the pinned` | corrupted or changed upstream file | it was deleted, nothing was installed; retry later or report it |
| `E_NO_SPACE` | not enough disk for the render | free space (old `renders/`, `.tmep/cache/units` of finished projects) or render a preview |
| `E_CORRUPT` | production state unreadable and its `.bak` too | start a new production; revisions, analyses and renders are kept |
| Render uses a lot of memory | many concurrent unit encodes | default budget is 1 GB; set `FRAME_RENDER_MEMORY_MB` (or `memoryMB` on a production) |
| `already running` | another process holds the production lock | wait; a lock left by a crashed process is reclaimed automatically |
| Cloud agent session cannot see local footage | Remote Control folders not served to cloud sessions | run the agent on your computer, or attach the file |

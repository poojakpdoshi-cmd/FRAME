# Installing FRAME

FRAME runs locally. It needs **Node.js 22+** and **FFmpeg** (with libass and libx264); everything else is
optional and only enables its own capability. `frame setup` checks the machine first and shows a plan before
anything is downloaded.

## 1. Required
| | Windows | macOS | Linux |
|---|---|---|---|
| Node.js 22 LTS | `winget install OpenJS.NodeJS.LTS` | `brew install node@22` | nodejs.org or your package manager |
| FFmpeg | `winget install --id Gyan.FFmpeg -e` (open a new terminal afterwards) | `brew install ffmpeg` | `sudo apt install ffmpeg` |

```bash
git clone https://github.com/poojakpdoshi-cmd/FRAME && cd frame
```
```bash
npm install
```
```bash
node bin/frame.js setup
```

`setup` prints `ready.core`, `ready.speech`, `ready.vision`, every component's status, what each missing piece
disables, download sizes, disk needs and licences, and the next command to run. It downloads nothing.

## 2. Speech recognition (captions, cuts, story) — pick one
Without an engine FRAME still edits, but it can't cut on speech or caption. You can also always import your own
subtitles: `frame transcribe v1 --file subs.srt`.

| Option | Command | Size | Notes |
|---|---|---|---|
| **Windows, no Python** | `node bin/frame.js setup --only speech-windows --confirm` | ≈ 491 MB | whisper.cpp v1.7.6 (pinned checksum) + `ggml-small` multilingual model (Hugging Face; checksum recorded on download, not pinned) |
| **Python 3.9–3.13 available** | create FRAME's venv (setup prints the two commands), then `node bin/frame.js setup --only speech-parakeet --confirm` | ≈ 57 MB + 482 MB | Parakeet-TDT (English, measured 9.6 % WER on clean read speech), every file checksum-verified |
| Hindi / multilingual | `--only speech-whisper-turbo --confirm` (with the venv) | ≈ 564 MB | measured 34.6 % WER on Hindi; captions always go through review |
| macOS | `brew install whisper-cpp`, then `setup --only whisper-model --confirm` | ≈ 488 MB | |

## 3. Vision (subject framing, active speaker, scene hints) — optional
Python venv as above, then:
```bash
node bin/frame.js setup --only vision --confirm
```
This adds the MediaPipe models (≈ 64 MB, pinned checksums). Install the runtime with the pip command setup
prints (≈ 580 MB with its dependencies).

## Where things go
Everything installs under **FRAME home**: `%USERPROFILE%\.cache\frame` / `~/.cache/frame`, or `$FRAME_HOME`.
That covers `bin/` (engines), `speech/`, `models/` and `py/` (FRAME's own venv). PATH and system Python are not changed.
FRAME finds these automatically.

- **Resume:** an interrupted download continues from its `.part` file the next time you run the same command.
- **Verification:** pinned files are checked with SHA-256 before use; a mismatch is deleted, never installed.
- **Offline:** copy a prepared FRAME home to the offline machine (or set `FRAME_HOME` to it). Detection needs no
  network.
- **Uninstall / roll back:** delete the FRAME home folder. Projects (`.tmep/`) are not touched.

## Check
```bash
node bin/frame.js doctor --require
```
```bash
node examples/demo/demo.ts
```

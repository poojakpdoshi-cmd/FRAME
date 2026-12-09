#!/usr/bin/env bash
# Raw talking-head footage -> 30 s Instagram reel. Requires whisper.cpp (or faster-whisper)
# for transcription; alternatively pass --file subs.srt to `transcribe`.
set -euo pipefail
FRAME="node $(dirname "$0")/../../bin/frame.js -p ./my-reel"
FOOTAGE="${1:?usage: run.sh raw.mp4 [music.mp3]}"

$FRAME init
$FRAME import "$FOOTAGE" ${2:+"$2"}
$FRAME transcribe v1 --lang auto
$FRAME plan --template reel --target 30 --title "Your hook here" ${2:+--music a1}
$FRAME render --preview --frames 6          # fast half-res check + contact sheet
$FRAME edit "delete fillers=true" "captions kinetic"   # iterate with compact ops
$FRAME render --quality standard

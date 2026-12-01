#!/usr/bin/env python3
"""
Local neural speaker diarization worker for FRAME (#173).

Reads a 16 kHz mono WAV file and runs pinned sherpa-onnx models:
  - pyannote-segmentation-3-0 (MIT, CNRS)
  - 3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced (Apache-2.0, multilingual zh/en)

Outputs JSON on stdout:
  {
    "ok": true,
    "engine": "sherpa-onnx-pyannote",
    "speakerCount": 2,
    "segments": [{"start": 0.0, "end": 2.4, "speaker": 0, "confidence": 0.9}],
    "overlaps": [{"t0": 2.1, "t1": 2.4, "speakers": [0, 1]}],
    "notes": []
  }
"""
import argparse
import json
import sys
import wave

try:
    import resource
except ImportError:  # Windows does not ship POSIX resource limits
    resource = None


def apply_limits():
    if resource is None:
        return
    try:
        soft, hard = resource.getrlimit(resource.RLIMIT_CPU)
        if hard == resource.RLIM_INFINITY or hard > 300:
            resource.setrlimit(resource.RLIMIT_CPU, (300, hard))
    except Exception:
        pass


def load_wav_mono_16k(path: str):
    import numpy as np
    with wave.open(path, "rb") as wf:
        ch = wf.getnchannels()
        sr = wf.getframerate()
        sw = wf.getsampwidth()
        n = wf.getnframes()
        raw = wf.readframes(n)
    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise RuntimeError(f"Unsupported sample width: {sw}")
    if ch > 1:
        data = data.reshape(-1, ch).mean(axis=1)
    return data, sr


def main():
    apply_limits()
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--seg-model", required=True)
    ap.add_argument("--embed-model", required=True)
    ap.add_argument("--num-speakers", type=int, default=-1)
    ap.add_argument("--threshold", type=float, default=0.5)
    ap.add_argument("--min-duration-on", type=float, default=0.25)
    ap.add_argument("--min-duration-off", type=float, default=0.35)
    ap.add_argument("--threads", type=int, default=2)
    args = ap.parse_args()

    try:
        import sherpa_onnx
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"sherpa_onnx unavailable: {exc}"}))
        sys.exit(0)

    samples, sr = load_wav_mono_16k(args.audio)
    if len(samples) == 0 or sr <= 0:
        print(json.dumps({"ok": False, "error": "empty audio stream"}))
        sys.exit(0)

    cfg = sherpa_onnx.OfflineSpeakerDiarizationConfig(
        segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(
                model=args.seg_model
            ),
            num_threads=args.threads,
        ),
        embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=args.embed_model,
            num_threads=args.threads,
        ),
        clustering=sherpa_onnx.FastClusteringConfig(
            num_clusters=args.num_speakers if args.num_speakers > 0 else -1,
            threshold=float(args.threshold),
        ),
        min_duration_on=float(args.min_duration_on),
        min_duration_off=float(args.min_duration_off),
    )
    if not cfg.validate():
        print(json.dumps({"ok": False, "error": "invalid sherpa-onnx diarization config"}))
        sys.exit(0)

    sd = sherpa_onnx.OfflineSpeakerDiarization(cfg)
    if sr != sd.sample_rate:
        print(json.dumps({"ok": False, "error": f"sample rate {sr} != expected {sd.sample_rate}"}))
        sys.exit(0)

    result = sd.process(samples)
    segs = result.sort_by_start_time()
    out_segs = []
    for s in segs:
        out_segs.append({
            "start": round(float(s.start), 3),
            "end": round(float(s.end), 3),
            "speaker": int(s.speaker),
        })

    # Detect concurrent/overlapping speech intervals between distinct speakers
    overlaps = []
    for i in range(len(out_segs)):
        a = out_segs[i]
        for j in range(i + 1, len(out_segs)):
            b = out_segs[j]
            if b["start"] >= a["end"]:
                break
            if b["speaker"] != a["speaker"]:
                t0 = max(a["start"], b["start"])
                t1 = min(a["end"], b["end"])
                if t1 - t0 >= 0.05:
                    overlaps.append({
                        "t0": round(t0, 3),
                        "t1": round(t1, 3),
                        "speakers": sorted([a["speaker"], b["speaker"]]),
                    })

    speakers = sorted({s["speaker"] for s in out_segs})
    print(json.dumps({
        "ok": True,
        "engine": "sherpa-onnx-pyannote",
        "speakerCount": len(speakers),
        "segments": out_segs,
        "overlaps": overlaps,
    }))


if __name__ == "__main__":
    main()

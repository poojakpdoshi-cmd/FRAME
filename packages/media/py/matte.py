"""FRAME subject matte worker (MediaPipe selfie segmenter, Apache-2.0).

Reads a source span through FFmpeg, segments each frame (person = 1), stabilizes the confidence temporally
(an exponential moving average that follows real motion quickly but suppresses frame-to-frame flicker) and softens it
slightly so boundaries such as hair stay soft, then writes an 8-bit grey matte video in SOURCE time and geometry.
The renderer applies the clip's own timing and geometry to this matte, so it lines up with the presenter exactly.
No network; the model file is verified by the caller (pinned SHA-256).

argv: model ffmpeg src start dur fps out
"""
import subprocess, sys
import numpy as np

model, ffmpeg, src, start, dur, fps, out = sys.argv[1:8]
import mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision

# Size from ffprobe-free decode: ask ffmpeg to scale to a fixed analysis width keeping aspect.
W = 512
p = subprocess.Popen([ffmpeg, '-v', 'error', '-ss', start, '-t', dur, '-i', src, '-an', '-vf', f'fps={fps},scale={W}:-2', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], stdout=subprocess.PIPE)
# Height: read the first frame size from a one-off probe.
hp = subprocess.run([ffmpeg, '-v', 'error', '-ss', start, '-i', src, '-frames:v', '1', '-vf', f'scale={W}:-2', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], capture_output=True)
H = len(hp.stdout) // W
opts = vision.ImageSegmenterOptions(base_options=mpt.BaseOptions(model_asset_path=model), running_mode=vision.RunningMode.VIDEO, output_confidence_masks=True, output_category_mask=False)
seg = vision.ImageSegmenter.create_from_options(opts)
enc = subprocess.Popen([ffmpeg, '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', f'{W}x{H}', '-r', fps, '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', out], stdin=subprocess.PIPE)
ema = None
n = 0
frame_bytes = W * H * 3
while True:
    buf = p.stdout.read(frame_bytes)
    if len(buf) < frame_bytes:
        break
    img = np.frombuffer(buf, dtype=np.uint8).reshape(H, W, 3)
    res = seg.segment_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=img), int(n * 1000 / float(fps)))
    conf = res.confidence_masks[-1].numpy_view().astype(np.float32).reshape(H, W)
    # Temporal stabilization: fast where confidence changes a lot (real motion), slow where it flickers.
    if ema is None:
        ema = conf
    else:
        d = np.abs(conf - ema)
        a = np.clip(0.35 + d * 1.5, 0.35, 0.9)
        ema = ema + a * (conf - ema)
    m = ema
    # Gentle separable blur with edge replication so subjects touching frame edges keep full opacity.
    px = np.pad(m, ((0, 0), (2, 2)), mode='edge')
    m = (px[:, :-4] + 4.0 * px[:, 1:-3] + 6.0 * px[:, 2:-2] + 4.0 * px[:, 3:-1] + px[:, 4:]) / 16.0
    py = np.pad(m, ((2, 2), (0, 0)), mode='edge')
    m = (py[:-4, :] + 4.0 * py[1:-3, :] + 6.0 * py[2:-2, :] + 4.0 * py[3:-1, :] + py[4:, :]) / 16.0
    enc.stdin.write((np.clip(m, 0, 1) * 255).astype(np.uint8).tobytes())
    n += 1
enc.stdin.close(); enc.wait(); p.wait()
print(f'{{"frames": {n}, "w": {W}, "h": {H}}}')

try:
    seg.close()
except Exception:
    pass

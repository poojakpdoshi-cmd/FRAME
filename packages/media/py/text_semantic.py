"""Offline MiniLM inference. No HTTP, remote code or automatic installation."""
import sys, os, json, time, hashlib

started = time.monotonic()
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

MODEL_SHA = 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'
TOKEN_SHA = 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'
root = sys.argv[1]
for name, expected in [('model.onnx', MODEL_SHA), ('tokenizer.json', TOKEN_SHA)]:
    with open(os.path.join(root, name), 'rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != expected:
            raise ValueError('unverified local model artifact: ' + name)
request = json.load(sys.stdin)
texts = request['texts']
if not 1 <= len(texts) <= 256 or any(not isinstance(t, str) or len(t) > 2000 for t in texts):
    raise ValueError('texts must contain 1..256 strings of at most 2000 characters')
tokenizer = Tokenizer.from_file(os.path.join(root, 'tokenizer.json'))
tokenizer.enable_truncation(max_length=256)
tokenizer.enable_padding(pad_id=0, pad_token='[PAD]')
opts = ort.SessionOptions()
opts.intra_op_num_threads = 2
opts.inter_op_num_threads = 1
session = ort.InferenceSession(os.path.join(root, 'model.onnx'), sess_options=opts, providers=['CPUExecutionProvider'])
embeddings = []
for start in range(0, len(texts), 16):
    tokens = tokenizer.encode_batch(texts[start:start+16])
    ids = np.array([t.ids for t in tokens], dtype=np.int64)
    mask = np.array([t.attention_mask for t in tokens], dtype=np.int64)
    data = {'input_ids': ids, 'attention_mask': mask, 'token_type_ids': np.zeros_like(ids)}
    output = session.run(None, {i.name: data[i.name] for i in session.get_inputs()})[0]
    pooled = (output * mask[:, :, None]).sum(axis=1) / np.maximum(1, mask.sum(axis=1))[:, None]
    pooled /= np.maximum(1e-9, np.linalg.norm(pooled, axis=1, keepdims=True))
    embeddings.extend(pooled.tolist())
try:
    import resource
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 * 1024 if sys.platform == 'darwin' else 1024)
except ImportError:
    rss = None
print(json.dumps({'embeddings': embeddings, 'ms': round((time.monotonic()-started)*1000), 'peakMB': rss, 'runtime': ort.__version__}))

"""Search-by-meaning index: every verse (WEB text) embedded with multilingual-e5-small,
the same quantized model the browser uses for queries (so English and Spanish queries work).

    python -I tools/modules/build_semantic.py

Output: rust-sword-modules/semantic/verses.i8.gz (int8, n x 384, row order = ids.json),
        semantic/ids.json, semantic/meta.json
"""
import gzip, json, re, sys, time
from pathlib import Path
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer
sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[2]
MODEL = ROOT.parent / "spurgeon-illustrations" / "web" / "public" / "models" / "Xenova" / "multilingual-e5-small"
OUT = ROOT.parent / "rust-sword-modules" / "semantic"

def session():
    onnx = b"".join((MODEL / "onnx" / f"model_quantized.onnx.part{i}").read_bytes() for i in range(2))
    so = ort.SessionOptions(); so.intra_op_num_threads = 8
    return ort.InferenceSession(onnx, so, providers=["CPUExecutionProvider"])

def main():
    tok = Tokenizer.from_file(str(MODEL / "tokenizer.json"))
    tok.enable_truncation(max_length=160); tok.enable_padding()
    sess = session()
    names = [i.name for i in sess.get_inputs()]
    verses = json.load(open(ROOT / "data" / "bible-web.json", encoding="utf-8"))["verses"]
    ids = [v for v, _ in verses]
    plain = [re.sub(r"\s+", " ", t).strip() for _, t in verses]
    # each verse with its neighbours in the same chapter: short verses alone carry too little meaning
    same = lambda i, j: 0 <= j < len(ids) and ids[j] // 1000 == ids[i] // 1000
    texts = ["passage: " + ((plain[i - 1] + " ") if same(i, i - 1) else "") + t + ((" " + plain[i + 1]) if same(i, i + 1) else "") for i, t in enumerate(plain)]
    out = np.zeros((len(texts), 384), dtype=np.float32)
    t0 = time.time(); B = 64
    for i in range(0, len(texts), B):
        enc = tok.encode_batch(texts[i:i + B])
        ii = np.array([e.ids for e in enc], dtype=np.int64)
        am = np.array([e.attention_mask for e in enc], dtype=np.int64)
        feed = {"input_ids": ii, "attention_mask": am}
        if "token_type_ids" in names: feed["token_type_ids"] = np.zeros_like(ii)
        h = sess.run(None, feed)[0]
        m = am[..., None].astype(np.float32)
        v = (h * m).sum(1) / m.sum(1)
        out[i:i + B] = v / np.linalg.norm(v, axis=1, keepdims=True)
        if i % 3200 == 0: print(f"  {i}/{len(texts)} {time.time() - t0:.0f}s", flush=True)
    q = np.clip(np.round(out * 127), -127, 127).astype(np.int8)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "verses.i8.gz").write_bytes(gzip.compress(q.tobytes(), 9))
    (OUT / "ids.json").write_text(json.dumps(ids), encoding="utf-8")
    (OUT / "meta.json").write_text(json.dumps({"model": "Xenova/multilingual-e5-small", "dims": 384, "count": len(ids),
        "query_prefix": "query: ", "text": "WEB, each verse with its neighbours", "hybrid": True, "v": int(time.time())}), encoding="utf-8")
    print(f"done: {len(ids)} verses in {time.time() - t0:.0f}s, {(OUT / 'verses.i8.gz').stat().st_size / 1e6:.1f} MB")

if __name__ == "__main__":
    main()

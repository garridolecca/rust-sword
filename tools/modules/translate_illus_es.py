"""Spanish illustrations: the Spurgeon/Puritan illustration bank (rust-sword-modules/illus) translated on the
local GPU (WSL, vLLM, Qwen3-4B-Instruct). Titles already have Spanish versions (5th field); this translates
the point (2nd) and the text (3rd). Sources stay as they are (they cite the English books).

  # in Ubuntu WSL (GPU):
  /opt/vllm/bin/python tools/modules/translate_illus_es.py translate
  # on Windows:
  python -I tools/modules/translate_illus_es.py build       -> rust-sword-modules/illus-es/

Cache: data-raw/translations/illus-es.jsonl {"k": sha1 of the English, "es": text}; resumable.
"""
import gzip, hashlib, json, os, re, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT.parent / "rust-sword-modules" / "illus"
OUT = ROOT.parent / "rust-sword-modules" / "illus-es"
CACHE = ROOT / "data-raw" / "translations" / "illus-es.jsonl"
MODEL = os.environ.get("ES_MODEL", "/opt/models/Qwen3-4B-Instruct-2507")
PROMPT = """Translate this sermon illustration from a classic English preacher (Spurgeon, the Puritans) into \
faithful, natural Spanish for preachers (neutral Latin American Spanish, evangelical vocabulary). Keep its \
imagery and tone; modernise only the old English spelling. Bible quotations in Reina-Valera 1909 wording, book \
names in Spanish. Output only the Spanish translation.

{text}"""
POINT_PROMPT = """Translate into Spanish this one-sentence summary of a sermon illustration's point. Output only the Spanish.

{text}"""

key = lambda t: hashlib.sha1(t.encode("utf-8")).hexdigest()[:16]


def files():
    return sorted(SRC.glob("[0-9][0-9].json.gz"))


def units():
    seen = set()
    for f in files():
        for lst in json.loads(gzip.decompress(f.read_bytes())).values():
            for x in lst:
                for kind, t in (("point", x[1]), ("text", x[2])):
                    t = (t or "").strip()
                    if t and key(t) not in seen:
                        seen.add(key(t))
                        yield kind, t


def translate():
    os.environ.setdefault("VLLM_ENABLE_V1_MULTIPROCESSING", "0")
    from vllm import LLM, SamplingParams
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(MODEL)
    llm = LLM(model=MODEL, dtype="bfloat16", max_model_len=4096, enable_prefix_caching=True, seed=0,
              gpu_memory_utilization=float(os.environ.get("ES_GPU_UTIL", 0.85)), quantization="fp8", max_num_seqs=512)
    chat = lambda p: tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True)
    done = {json.loads(l)["k"] for l in open(CACHE, encoding="utf-8")} if CACHE.exists() else set()
    todo = [u for u in units() if key(u[1]) not in done]
    todo.sort(key=lambda u: len(u[1]))  # similar lengths batch better
    print(f"illus-es: {len(todo)} pieces to translate", flush=True)
    t0, B = time.time(), 2048
    with open(CACHE, "a", encoding="utf-8") as f:
        for i in range(0, len(todo), B):
            batch = todo[i:i + B]
            params = [SamplingParams(temperature=0, max_tokens=min(3000, int(len(tok.encode(t)) * 2.2) + 48), repetition_penalty=1.03) for _, t in batch]
            res = llm.generate([chat((POINT_PROMPT if k == "point" else PROMPT).format(text=t[:9000])) for k, t in batch], params, use_tqdm=False)
            for (_, t), r in zip(batch, res):
                f.write(json.dumps({"k": key(t), "es": r.outputs[0].text.strip()}, ensure_ascii=False) + "\n")
            f.flush()
            n = i + len(batch); el = time.time() - t0
            print(f"  {n}/{len(todo)} {el:.0f}s eta {(len(todo) - n) * el / max(n, 1) / 60:.0f} min", flush=True)
    print("illus-es: done", flush=True)


def build():
    es = {}
    for l in open(CACHE, encoding="utf-8"):
        o = json.loads(l)
        es[o["k"]] = o["es"].strip()
    OUT.mkdir(parents=True, exist_ok=True)
    total = translated = 0
    for f in files():
        d = json.loads(gzip.decompress(f.read_bytes()))
        for v, lst in d.items():
            out = []
            for x in lst:
                x = list(x)
                total += 1
                text_es = es.get(key((x[2] or "").strip()))
                if not text_es or len(text_es) > 3 * len(x[2]) + 200:  # missing or runaway: leave it out of the Spanish set
                    continue
                translated += 1
                x[1] = es.get(key((x[1] or "").strip()), x[1])
                x[2] = text_es
                if len(x) > 4 and x[4]:
                    x[0] = x[4]
                out.append(x)
            d[v] = out
        d = {v: lst for v, lst in d.items() if lst}
        (OUT / f.name).write_bytes(gzip.compress(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
    ix = json.loads((SRC / "index.json").read_text(encoding="utf-8"))
    ix["v"] = int(time.time())
    ix["lang"] = "es"
    ix["note"] = "Traducción automática (Qwen3-4B, GPU local); puede contener errores."
    (OUT / "index.json").write_text(json.dumps(ix, ensure_ascii=False), encoding="utf-8")
    print(f"illus-es: {translated} of {total} verse entries translated")


if __name__ == "__main__":
    {"translate": translate, "build": build}[sys.argv[1]]()

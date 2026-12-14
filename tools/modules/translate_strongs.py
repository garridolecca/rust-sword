"""Spanish Strong's dictionary: the definitions of data/strongs.json translated on the local GPU.

  # in Ubuntu WSL (GPU, vLLM + Qwen3-4B-Instruct, same setup as translate_commentaries.py):
  /opt/vllm/bin/python tools/modules/translate_strongs.py translate
  # on Windows, when done:
  python -I tools/modules/translate_strongs.py build

Writes rust-sword-modules/lexicons/strongs-es.json.gz = {"G26": {"def": ..., "kjv": ..., "derivation": ...}}.
The app shows it in the Lexicon tab while the interface is in Spanish. Strong's text (1890) is public domain.
"""
import gzip, json, os, re, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "data" / "strongs.json"
CACHE = ROOT / "data-raw" / "translations" / "strongs-es.jsonl"
OUT = ROOT.parent / "rust-sword-modules" / "lexicons" / "strongs-es.json.gz"
MODEL = os.environ.get("ES_MODEL", "/opt/models/Qwen3-4B-Instruct-2507")

PROMPTS = {
    "def": """Translate this definition from Strong's Hebrew and Greek dictionary of the Bible into Spanish for \
Bible students. Keep it short and dictionary-like, like the original. Keep Hebrew/Greek words, Strong's numbers \
(G25, H433) and abbreviations as they are. Output only the Spanish translation.

{text}""",
    "kjv": """This is the list of English words the King James Version uses to translate one Hebrew or Greek word \
(parentheses mark word parts, [idiom] marks idioms). Give the equivalent list of Spanish words (as in Reina-Valera), \
comma-separated, same order, without parentheses or notes. Output only the list.

{text}""",
    "derivation": """Translate this etymology note from Strong's Bible dictionary into Spanish. Keep Hebrew/Greek \
words and Strong's numbers (G25, H433) exactly. Output only the translation.

{text}""",
}


def units():
    d = json.loads(SRC.read_text(encoding="utf-8"))
    for k, e in d.items():
        for f in PROMPTS:
            t = (e.get(f) or "").strip()
            if t and re.search(r"[A-Za-z]{3}", t):
                yield f"{k}|{f}", f, t


def translate():
    os.environ.setdefault("VLLM_ENABLE_V1_MULTIPROCESSING", "0")
    from vllm import LLM, SamplingParams
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(MODEL)
    llm = LLM(model=MODEL, dtype="bfloat16", max_model_len=2048, enable_prefix_caching=True, seed=0,
              gpu_memory_utilization=float(os.environ.get("ES_GPU_UTIL", 0.85)), quantization="fp8", max_num_seqs=512)
    chat = lambda p: tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True)
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    done = {json.loads(l)["k"] for l in open(CACHE, encoding="utf-8")} if CACHE.exists() else set()
    todo = [u for u in units() if u[0] not in done]
    print(f"strongs: {len(todo)} pieces to translate ({len(done)} done)", flush=True)
    t0, B = time.time(), 4096
    with open(CACHE, "a", encoding="utf-8") as f:
        for i in range(0, len(todo), B):
            batch = todo[i:i + B]
            params = [SamplingParams(temperature=0, max_tokens=min(1500, int(len(tok.encode(t)) * 2.5) + 48), repetition_penalty=1.03) for _, _, t in batch]
            res = llm.generate([chat(PROMPTS[fld].format(text=t)) for _, fld, t in batch], params, use_tqdm=False)
            for (k, _, _), r in zip(batch, res):
                f.write(json.dumps({"k": k, "es": r.outputs[0].text.strip()}, ensure_ascii=False) + "\n")
            f.flush()
            n = i + len(batch); el = time.time() - t0
            print(f"  {n}/{len(todo)} {el:.0f}s eta {(len(todo) - n) * el / max(n, 1) / 60:.0f} min", flush=True)
    print("strongs: done", flush=True)


def build():
    src = json.loads(SRC.read_text(encoding="utf-8"))
    out = {}
    for l in open(CACHE, encoding="utf-8"):
        o = json.loads(l)
        k, fld = o["k"].split("|")
        t = o["es"].strip().strip('"').strip().replace("[idiom]", "[modismo]")
        # a translation that lost the Strong's numbers of the source is not trusted for that field
        need = set(re.findall(r"[GH]\d+", src[k].get(fld, "")))
        if not t or (need and not need <= set(re.findall(r"[GH]\d+", t))):
            continue
        out.setdefault(k, {})[fld] = t
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(gzip.compress(json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
    ix_path = OUT.parent / "index.json"
    ix = json.loads(ix_path.read_text(encoding="utf-8"))
    ix["es"] = {"file": OUT.name, "entries": len(out), "name": "Diccionario Strong en español",
                "license": "Traducción automática (Qwen3-4B, GPU local) del diccionario de Strong (1890, dominio público); puede contener errores."}
    ix["v"] = int(time.time())
    ix_path.write_text(json.dumps(ix, ensure_ascii=False, indent=1), encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"strongs-es: {len(out)} entries, {OUT.stat().st_size / 1e6:.1f} MB")
    for k in ("G26", "H430"):
        print(k, out.get(k))


if __name__ == "__main__":
    {"translate": translate, "build": build}[sys.argv[1]]()

"""Spanish "Mañana y tarde": Spurgeon's Morning and Evening (data/devotional-morneve.json) translated on the
local GPU. The verse at the top of each reading is taken from the Reina-Valera 1909 (public domain), not translated.

  # in Ubuntu WSL (GPU):
  /opt/vllm/bin/python tools/modules/translate_devotional_es.py translate
  # on Windows:
  python -I tools/modules/translate_devotional_es.py build  -> rust-sword-modules/lexicons/devotional-es.json.gz

Output: {"01-01-am": {"quote", "html"}}; registered in lexicons/index.json as "devotional_es".
"""
import gzip, html, json, os, re, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "data" / "devotional-morneve.json"
RV = ROOT / "data" / "bible-rv1909.json"
OUT = ROOT.parent / "rust-sword-modules" / "lexicons" / "devotional-es.json.gz"
CACHE = ROOT / "data-raw" / "translations" / "devotional-es.jsonl"
MODEL = os.environ.get("ES_MODEL", "/opt/models/Qwen3-4B-Instruct-2507")
PROMPT = """Translate this paragraph of C. H. Spurgeon's devotional "Morning and Evening" into faithful, warm, \
natural Spanish for Christian readers (neutral Latin American Spanish, evangelical vocabulary; keep his "tú" / \
"thou" address to the reader as "tú"). Bible quotations in Reina-Valera 1909 wording. Output only the Spanish.

{text}"""


def paras(h):
    return [html.unescape(re.sub(r"<[^>]+>", "", p)).strip() for p in re.split(r"</p>\s*<p[^>]*>|</?p[^>]*>", h) if re.sub(r"<[^>]+>", "", p).strip()]


def units():
    for k, e in json.loads(SRC.read_text(encoding="utf-8")).items():
        for i, p in enumerate(paras(e["html"])):
            yield f"{k}|{i}", p


def translate():
    os.environ.setdefault("VLLM_ENABLE_V1_MULTIPROCESSING", "0")
    from vllm import LLM, SamplingParams
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(MODEL)
    llm = LLM(model=MODEL, dtype="bfloat16", max_model_len=4096, enable_prefix_caching=True, seed=0,
              gpu_memory_utilization=float(os.environ.get("ES_GPU_UTIL", 0.85)), quantization="fp8", max_num_seqs=512)
    chat = lambda p: tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True)
    done = {json.loads(l)["k"] for l in open(CACHE, encoding="utf-8")} if CACHE.exists() else set()
    todo = [u for u in units() if u[0] not in done]
    print(f"devotional-es: {len(todo)} paragraphs to translate", flush=True)
    params = [SamplingParams(temperature=0, max_tokens=min(3000, int(len(tok.encode(t)) * 2.2) + 48), repetition_penalty=1.03) for _, t in todo]
    res = llm.generate([chat(PROMPT.format(text=t)) for _, t in todo], params, use_tqdm=False)
    with open(CACHE, "a", encoding="utf-8") as f:
        for (k, _), r in zip(todo, res):
            f.write(json.dumps({"k": k, "es": r.outputs[0].text.strip()}, ensure_ascii=False) + "\n")
    print("devotional-es: done", flush=True)


def build():
    es = {json.loads(l)["k"]: json.loads(l)["es"].strip() for l in open(CACHE, encoding="utf-8")}
    rv = {v[0]: v[1] for v in json.loads(RV.read_text(encoding="utf-8"))["verses"]}
    plain = lambda t: re.sub(r"\{[GH]\d+\}|[\[\]‹›¶]", "", t).strip()
    out, missing = {}, 0
    for k, e in json.loads(SRC.read_text(encoding="utf-8")).items():
        ps = paras(e["html"])
        tr = [es.get(f"{k}|{i}") for i in range(len(ps))]
        if None in tr:
            missing += 1
            continue
        quote = f"«{plain(rv[e['ref']])}»" if e.get("ref") in rv else ""
        out[k] = {"quote": quote, "html": "".join(f"<p>{html.escape(t)}</p>" for t in tr)}
    OUT.write_bytes(gzip.compress(json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
    ixp = OUT.parent / "index.json"
    ix = json.loads(ixp.read_text(encoding="utf-8"))
    ix["devotional_es"] = {"file": OUT.name, "note": "C. H. Spurgeon, Mañana y tarde (1865), traducción automática; versículos de la Reina-Valera 1909."}
    ix["v"] = int(time.time())
    ixp.write_text(json.dumps(ix, ensure_ascii=False, indent=1), encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"devotional-es: {len(out)} readings ({missing} incomplete)")
    print(out.get("01-01-am", {}).get("quote"), re.sub(r"<[^>]+>", "", out.get("01-01-am", {}).get("html", ""))[:250])


if __name__ == "__main__":
    {"translate": translate, "build": build}[sys.argv[1]]()

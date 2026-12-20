"""Spanish hymns: Watts and the Olney Hymns (data/hymns.json) translated stanza by stanza on the local GPU,
keeping the line structure. A translation of the meaning, not a singable version.

  # in Ubuntu WSL (GPU):
  /opt/vllm/bin/python tools/modules/translate_hymns_es.py translate
  # on Windows:
  python -I tools/modules/translate_hymns_es.py build   -> rust-sword-modules/lexicons/hymns-es.json.gz

Output: {"<collection>|<title>|<meter>|<argument>": {"title", "argument", "verses": [[line, ...], ...]}}; registered in
lexicons/index.json as "hymns_es" (the app overlays it on the built-in hymns in Spanish).
"""
import gzip, json, os, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "data" / "hymns.json"
OUT = ROOT.parent / "rust-sword-modules" / "lexicons" / "hymns-es.json.gz"
CACHE = ROOT / "data-raw" / "translations" / "hymns-es.jsonl"
MODEL = os.environ.get("ES_MODEL", "/opt/models/Qwen3-4B-Instruct-2507")
STANZA = """Translate this stanza of a classic English hymn (Isaac Watts / Olney Hymns) into Spanish, faithfully and \
reverently, as free verse with the SAME number of lines ({n}), one Spanish line per English line. Bible names in \
their Reina-Valera form. Output only the {n} Spanish lines.

{text}"""
LINE = """Translate into Spanish (a hymn title or its one-line summary). Output only the Spanish.

{text}"""


def units():
    for h in json.loads(SRC.read_text(encoding="utf-8")):
        k = f"{h['collection']}|{h['title']}"
        yield f"{k}|title", LINE.format(text=h["title"])
        if h.get("argument"):
            yield f"{k}|arg", LINE.format(text=h["argument"])
        for i, st in enumerate(h["verses"]):
            yield f"{k}|{i}", STANZA.format(n=len(st), text="\n".join(st))


def translate():
    os.environ.setdefault("VLLM_ENABLE_V1_MULTIPROCESSING", "0")
    from vllm import LLM, SamplingParams
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(MODEL)
    llm = LLM(model=MODEL, dtype="bfloat16", max_model_len=2048, enable_prefix_caching=True, seed=0,
              gpu_memory_utilization=float(os.environ.get("ES_GPU_UTIL", 0.85)), quantization="fp8", max_num_seqs=512)
    chat = lambda p: tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True)
    done = {json.loads(l)["k"] for l in open(CACHE, encoding="utf-8")} if CACHE.exists() else set()
    todo = [u for u in units() if u[0] not in done]
    print(f"hymns-es: {len(todo)} pieces to translate", flush=True)
    params = SamplingParams(temperature=0, max_tokens=600, repetition_penalty=1.03)
    res = llm.generate([chat(p) for _, p in todo], params, use_tqdm=False)
    with open(CACHE, "a", encoding="utf-8") as f:
        for (k, _), r in zip(todo, res):
            f.write(json.dumps({"k": k, "es": r.outputs[0].text.strip()}, ensure_ascii=False) + "\n")
    print("hymns-es: done", flush=True)


def hkey(h):
    """Watts often has several versions of one psalm (same title): the meter and argument tell them apart."""
    return f"{h['collection']}|{h['title']}|{h.get('meter', '')}|{h.get('argument', '')}"


def build():
    # the cache is keyed by collection|title, so versions sharing a title were written one after another in
    # source order: hand them out in that same order
    from collections import defaultdict, deque
    q = defaultdict(deque)
    for l in open(CACHE, encoding="utf-8"):
        o = json.loads(l)
        q[o["k"]].append(o["es"].strip())
    es = lambda k: q[k].popleft() if q[k] else None
    out, full = {}, 0
    for h in json.loads(SRC.read_text(encoding="utf-8")):
        k = f"{h['collection']}|{h['title']}"
        title = es(f"{k}|title") or h["title"]
        arg = (es(f"{k}|arg") if h.get("argument") else None) or h.get("argument", "")
        verses, ok = [], True
        for i, st in enumerate(h["verses"]):
            lines = [x.strip() for x in (es(f"{k}|{i}") or "").split("\n") if x.strip()]
            ok &= bool(lines)
            verses.append(lines if lines else st)
        full += ok
        out[hkey(h)] = {"title": title.strip('"'), "argument": arg, "verses": verses}
    OUT.write_bytes(gzip.compress(json.dumps(out, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
    ixp = OUT.parent / "index.json"
    ix = json.loads(ixp.read_text(encoding="utf-8"))
    ix["hymns_es"] = {"file": OUT.name, "key": "collection|title|meter|argument", "note": "Traducción automática del sentido (no para cantar); Watts y los Himnos de Olney, dominio público."}
    ix["v"] = int(time.time())
    ixp.write_text(json.dumps(ix, ensure_ascii=False, indent=1), encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"hymns-es: {len(out)} hymns, {full} complete, {sum(map(len, q.values()))} cache lines unused")
    for v in list(out.values())[:3]:
        print(v["title"], "|", v["argument"], "|", v["verses"][0][0])


if __name__ == "__main__":
    {"translate": translate, "build": build}[sys.argv[1]]()

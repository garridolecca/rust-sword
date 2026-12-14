"""Spanish topical index: Nave's and Torrey's topics (rust-sword-modules/topics) with the topic names and
headings translated on the local GPU; the Scripture links are kept and labelled in Spanish.

  # in Ubuntu WSL (GPU):
  /opt/vllm/bin/python tools/modules/translate_topics_es.py translate
  # on Windows:
  python -I tools/modules/translate_topics_es.py build      -> rust-sword-modules/topics-es/

Same layout as topics/: index.json {v, topics: [[name, src, letters]]}, t-<LL>.json.gz {"name|src": html},
v-<BB>.json.gz {verse id: [names]}. Cache: data-raw/translations/topics-es.jsonl.
"""
import gzip, html, json, os, re, sys, time, unicodedata
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import translate_library_es as TL  # noqa: E402  (es_label, BOOKS_ES)

ROOT = HERE.parents[1]
SRC = ROOT.parent / "rust-sword-modules" / "topics"
OUT = ROOT.parent / "rust-sword-modules" / "topics-es"
CACHE = ROOT / "data-raw" / "translations" / "topics-es.jsonl"
MODEL = os.environ.get("ES_MODEL", "/opt/models/Qwen3-4B-Instruct-2507")
PROMPT = """Translate this entry from a classic English topical Bible (Nave's / Torrey's) into Spanish for Bible \
students. It is a topic name or a short heading describing what some Bible verses say. Proper names in their \
usual Reina-Valera form (Aaron -> Aarón, Abaddon -> Abadón). Keep it short like the original. Output only the Spanish.

{text}"""

LINK = re.compile(r'(<a data-ref="(\d+)">.*?</a>)', re.S)


def segments(h):
    """Text pieces of a topic's HTML worth translating (between tags and links)."""
    for part in re.split(r"<a data-ref[^>]*>.*?</a>|<[^>]+>", h, flags=re.S):
        s = html.unescape(part).strip(" ,;.:-\n\t")
        if re.search(r"[A-Za-z]{3}", s):
            yield s


def load_topics():
    ix = json.loads((SRC / "index.json").read_text(encoding="utf-8"))
    files = {}
    for L in {t[2] for t in ix["topics"]}:
        files[L] = json.loads(gzip.decompress((SRC / f"t-{L}.json.gz").read_bytes()))
    return ix, files


def units():
    ix, files = load_topics()
    seen = set()
    for name, src, L in ix["topics"]:
        for s in [name, *segments(files[L].get(f"{name}|{src}", ""))]:
            if s not in seen:
                seen.add(s)
                yield s


def translate():
    os.environ.setdefault("VLLM_ENABLE_V1_MULTIPROCESSING", "0")
    from vllm import LLM, SamplingParams
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(MODEL)
    llm = LLM(model=MODEL, dtype="bfloat16", max_model_len=2048, enable_prefix_caching=True, seed=0,
              gpu_memory_utilization=float(os.environ.get("ES_GPU_UTIL", 0.85)), quantization="fp8", max_num_seqs=512)
    chat = lambda p: tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True)
    done = {json.loads(l)["k"] for l in open(CACHE, encoding="utf-8")} if CACHE.exists() else set()
    todo = [u for u in units() if u not in done]
    print(f"topics-es: {len(todo)} pieces to translate", flush=True)
    t0, B = time.time(), 4096
    with open(CACHE, "a", encoding="utf-8") as f:
        for i in range(0, len(todo), B):
            batch = todo[i:i + B]
            params = [SamplingParams(temperature=0, max_tokens=min(800, int(len(tok.encode(t)) * 2.5) + 32), repetition_penalty=1.03) for t in batch]
            res = llm.generate([chat(PROMPT.format(text=t)) for t in batch], params, use_tqdm=False)
            for t, r in zip(batch, res):
                f.write(json.dumps({"k": t, "es": r.outputs[0].text.strip()}, ensure_ascii=False) + "\n")
            f.flush()
            n = i + len(batch); el = time.time() - t0
            print(f"  {n}/{len(todo)} {el:.0f}s eta {(len(todo) - n) * el / max(n, 1) / 60:.0f} min", flush=True)
    print("topics-es: done", flush=True)


def letters_of(name):
    s = "".join(c for c in unicodedata.normalize("NFD", name) if unicodedata.category(c) != "Mn")
    return (re.sub(r"[^A-Za-z]", "", s)[:2] or "_").upper().ljust(2, "_")


def build():
    es = {}
    for l in open(CACHE, encoding="utf-8"):
        o = json.loads(l)
        t = o["es"].strip().strip('"').strip()
        if t.isupper() and not o["k"].isupper():  # the model sometimes shouts: keep the source's casing
            t = t[:1] + t[1:].lower()
        if t and len(t) < 4 * len(o["k"]) + 40 and "\n" not in t:  # drop rambling answers
            es[o["k"]] = t
    ix, files = load_topics()
    out_files, index, verses = defaultdict(dict), [], defaultdict(lambda: defaultdict(list))
    names = {}
    for name, src, L in ix["topics"]:
        es_name = es.get(name, name)
        if (es_name, src) in names:  # two English topics that translate alike
            es_name = f"{es_name} ({name})"
        names[(es_name, src)] = 1
        h = files[L].get(f"{name}|{src}", "")
        def piece(part):
            if part.startswith("<"):
                m = re.match(r'<a data-ref="(\d+)">', part)
                return f'<a data-ref="{m.group(1)}">{TL.es_label(int(m.group(1)))}</a>' if m else part
            raw = html.unescape(part)
            core = raw.strip(" ,;.:-\n\t")
            see = re.fullmatch(r"See (?:also )?([A-Z][A-Z ,'-]+)", core)
            if see:  # cross reference to another topic: use that topic's Spanish name
                target = see.group(1).strip(" ,").title()
                raw = raw.replace(core, "Véase " + es.get(target, target), 1)
            elif core in es:
                raw = raw.replace(core, es[core], 1)
            return html.escape(raw, quote=False)
        h_es = "".join(piece(p) for p in re.split(r"(<a data-ref[^>]*>.*?</a>|<[^>]+>)", h, flags=re.S) if p)
        # "See PRAYER" cross references keep their English target name: point them at the Spanish topic name
        h_es = re.sub(r"\b(Ver|Véase|See)\s+([A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ ,'-]{2,})", lambda m: f"{m.group(1)} {es.get(m.group(2).strip().title(), m.group(2).strip().title())}", h_es)
        LL = letters_of(es_name)
        out_files[LL][f"{es_name}|{src}"] = h_es
        index.append([es_name, src, LL])
        for v in {int(x) for x in re.findall(r'data-ref="(\d+)"', h)}:
            lst = verses[v // 1_000_000][str(v)]
            if es_name not in lst:
                lst.append(es_name)
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.json.gz"):
        old.unlink()
    for L, d in out_files.items():
        (OUT / f"t-{L}.json.gz").write_bytes(gzip.compress(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
    for b, d in verses.items():
        (OUT / f"v-{b:02d}.json.gz").write_bytes(gzip.compress(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
    index.sort(key=lambda x: unicodedata.normalize("NFD", x[0].lower()))
    (OUT / "index.json").write_text(json.dumps({"v": int(time.time()), "topics": index}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"topics-es: {len(index)} topics ({sum(1 for n, *_ in ix['topics'] if n in es)} names translated)")
    for n in ("Prayer", "Faith", "Aaron", "Access To God"):
        print(n, "->", es.get(n))


if __name__ == "__main__":
    {"translate": translate, "build": build}[sys.argv[1]]()

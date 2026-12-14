"""Spanish editions of English reference works, translated on the local GPU (WSL, vLLM, Qwen3-4B-Instruct):
Easton's Bible Dictionary and Edersheim's two books. Scripture links survive the translation: each
<a data-ref> becomes a numbered marker [[1]] for the model and is restored with a Spanish label.

  # in Ubuntu WSL (GPU):
  /opt/vllm/bin/python tools/modules/translate_library_es.py translate
  # on Windows, when done:
  python -I tools/modules/translate_library_es.py build     (dictionary -> data/dict-easton-es.json)
  python -I tools/modules/build_books.py                     (books -> rust-sword-modules/books/<id>-es)

Caches: data-raw/translations/<job>.jsonl ({"k": key, "es": text}); the job resumes where it stopped.
"""
import gzip, html, json, os, re, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "data-raw" / "translations"
BOOKS = ROOT.parent / "rust-sword-modules" / "books"
MODEL = os.environ.get("ES_MODEL", "/opt/models/Qwen3-4B-Instruct-2507")
DICT_SRC, DICT_OUT = ROOT / "data" / "dict-easton.json", ROOT / "data" / "dict-easton-es.json"
BOOK_JOBS = {"edersheim-sketches": "Bosquejos de la vida social judía en los días de Cristo",
             "edersheim-temple": "El templo: su ministerio y sus servicios en tiempos de Cristo"}

BOOKS_ES = ["Génesis", "Éxodo", "Levítico", "Números", "Deuteronomio", "Josué", "Jueces", "Rut", "1 Samuel", "2 Samuel",
            "1 Reyes", "2 Reyes", "1 Crónicas", "2 Crónicas", "Esdras", "Nehemías", "Ester", "Job", "Salmos", "Proverbios",
            "Eclesiastés", "Cantares", "Isaías", "Jeremías", "Lamentaciones", "Ezequiel", "Daniel", "Oseas", "Joel", "Amós",
            "Abdías", "Jonás", "Miqueas", "Nahúm", "Habacuc", "Sofonías", "Hageo", "Zacarías", "Malaquías", "Mateo",
            "Marcos", "Lucas", "Juan", "Hechos", "Romanos", "1 Corintios", "2 Corintios", "Gálatas", "Efesios", "Filipenses",
            "Colosenses", "1 Tesalonicenses", "2 Tesalonicenses", "1 Timoteo", "2 Timoteo", "Tito", "Filemón", "Hebreos", "Santiago", "1 Pedro",
            "2 Pedro", "1 Juan", "2 Juan", "3 Juan", "Judas", "Apocalipsis"]

PROMPT = """Translate this text from a classic English Bible reference work into faithful, natural Spanish for \
Spanish-speaking pastors and Bible students (neutral Latin American Spanish, evangelical vocabulary). Keep every \
marker like [[1]] or [[2]] exactly where it belongs (each stands for a Bible reference). Keep Hebrew and Greek \
words as they are. Write Bible book names in Spanish. Output only the Spanish translation.

{text}"""
TITLE_PROMPT = """Translate this heading from a Bible dictionary or book into Spanish (a person, place or topic). \
Proper names in their usual Spanish Bible form (Reina-Valera), e.g. "Aaron" -> "Aarón", "Abel-meholah" -> "Abel-mehola". \
Output only the Spanish heading.

{text}"""


def es_label(v):
    b, c, vs = v // 1_000_000, v // 1000 % 1000, v % 1000
    return f"{BOOKS_ES[b - 1]} {c}:{vs}" if 1 <= b <= 66 else str(v)


def para_split(h):
    """HTML -> list of paragraph inner-HTML strings."""
    parts = re.split(r"</p>\s*<p[^>]*>|</?p[^>]*>|<br\s*/?>", h)
    return [p.strip() for p in parts if re.sub(r"<[^>]+>", "", p).strip()]


def to_marked(p):
    """Paragraph HTML -> (plain text with [[n]] markers, [verse ids])."""
    refs = []
    def ref(m):
        refs.append(int(m.group(1)))
        return f"[[{len(refs)}]]"
    t = re.sub(r'<a data-ref="(\d+)"[^>]*>.*?</a>', ref, p)
    t = html.unescape(re.sub(r"<[^>]+>", "", t))
    return re.sub(r"\s+", " ", t).strip(), refs


def from_marked(t, refs):
    """Translated text with markers -> HTML with Spanish-labelled links (markers the model dropped are appended)."""
    out, used = html.escape(html.unescape(t)), set()
    def back(m):
        i = int(m.group(1)) - 1
        if 0 <= i < len(refs):
            used.add(i)
            return f'<a data-ref="{refs[i]}">{es_label(refs[i])}</a>'
        return ""
    out = re.sub(r"\[\[\s*(\d+)\s*\]\]", back, out)
    rest = [i for i in range(len(refs)) if i not in used]
    if rest:
        out += " (" + "; ".join(f'<a data-ref="{refs[i]}">{es_label(refs[i])}</a>' for i in rest) + ")"
    return out


def units():
    """(job, key, prompt kind, text) for everything to translate."""
    d = json.loads(DICT_SRC.read_text(encoding="utf-8"))
    for i, (term, h) in enumerate(d["entries"]):
        yield "easton", f"{i}|t", "title", term
        for j, p in enumerate(para_split(h)):
            t, _ = to_marked(p)
            if t:
                yield "easton", f"{i}|{j}", "text", t
    for bid in BOOK_JOBS:
        meta = json.loads((BOOKS / bid / "meta.json").read_text(encoding="utf-8"))
        for k in range((len(meta["pages"]) + meta["chunk"] - 1) // meta["chunk"]):
            pages = json.loads(gzip.decompress((BOOKS / bid / f"{k:04d}.json.gz").read_bytes()))
            for n, h in enumerate(pages):
                u = k * meta["chunk"] + n
                yield f"book-{bid}", f"{u}|t", "title", meta["pages"][u]
                for j, p in enumerate(para_split(h)):
                    t, _ = to_marked(p)
                    if t:
                        yield f"book-{bid}", f"{u}|{j}", "text", t


def translate():
    os.environ.setdefault("VLLM_ENABLE_V1_MULTIPROCESSING", "0")
    from vllm import LLM, SamplingParams
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(MODEL)
    llm = LLM(model=MODEL, dtype="bfloat16", max_model_len=4096, enable_prefix_caching=True, seed=0,
              gpu_memory_utilization=float(os.environ.get("ES_GPU_UTIL", 0.85)), quantization="fp8", max_num_seqs=512)
    chat = lambda p: tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True)
    done = {}
    for f in CACHE.glob("*.jsonl"):
        done[f.stem] = {json.loads(l)["k"] for l in open(f, encoding="utf-8")}
    todo = [u for u in units() if u[1] not in done.get(u[0], set()) and len(u[3]) < 6000]
    print(f"library-es: {len(todo)} pieces to translate", flush=True)
    t0, B = time.time(), 2048
    files = {}
    for i in range(0, len(todo), B):
        batch = todo[i:i + B]
        params = [SamplingParams(temperature=0, max_tokens=min(3000, int(len(tok.encode(t)) * 2.2) + 48), repetition_penalty=1.03) for *_, t in batch]
        res = llm.generate([chat((TITLE_PROMPT if kind == "title" else PROMPT).format(text=t)) for _, _, kind, t in batch], params, use_tqdm=False)
        for (job, k, _, _), r in zip(batch, res):
            f = files.get(job) or files.setdefault(job, open(CACHE / f"{job}.jsonl", "a", encoding="utf-8"))
            f.write(json.dumps({"k": k, "es": r.outputs[0].text.strip()}, ensure_ascii=False) + "\n")
        for f in files.values():
            f.flush()
        n = i + len(batch); el = time.time() - t0
        print(f"  {n}/{len(todo)} {el:.0f}s eta {(len(todo) - n) * el / max(n, 1) / 60:.0f} min", flush=True)
    print("library-es: done", flush=True)


def load(job):
    f = CACHE / f"{job}.jsonl"
    out = {}
    if f.exists():
        for l in open(f, encoding="utf-8"):
            o = json.loads(l)
            out[o["k"]] = o["es"].strip().strip('"').strip()
    return out


def translate_html(h, es, prefix):
    """English HTML + cache -> Spanish HTML (paragraphs in order; untranslated ones stay out)."""
    out = []
    for j, p in enumerate(para_split(h)):
        t, refs = to_marked(p)
        if t and es.get(f"{prefix}|{j}"):
            out.append(f"<p>{from_marked(es[f'{prefix}|{j}'], refs)}</p>")
    return "".join(out)


def build():
    """Easton's in Spanish -> data/dict-easton-es.json, registered in data/manifest.json (lang es)."""
    es = load("easton")
    d = json.loads(DICT_SRC.read_text(encoding="utf-8"))
    entries, seen = [], set()
    for i, (term, h) in enumerate(d["entries"]):
        body = translate_html(h, es, str(i))
        if not body:
            continue
        title = es.get(f"{i}|t") or term
        if len(title) > 80 or "\n" in title:
            title = term
        key = title.lower()
        if key in seen:
            title = f"{title} ({term})"
        seen.add(title.lower())
        entries.append([title, body])
    DICT_OUT.write_text(json.dumps({"abbr": "EBD-ES", "entries": entries}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    mp = ROOT / "data" / "manifest.json"
    m = json.loads(mp.read_text(encoding="utf-8"))
    m["dictionaries"] = [x for x in m["dictionaries"] if x["abbr"] != "EBD-ES"] + [
        {"abbr": "EBD-ES", "name": "Diccionario bíblico de Easton (1897, traducción automática)", "file": DICT_OUT.name, "lang": "es"}]
    mp.write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(f"EBD-ES: {len(entries)} of {len(d['entries'])} entries, {DICT_OUT.stat().st_size / 1e6:.1f} MB")
    for t, h in entries[5:7]:
        print(t, "|", re.sub(r"<[^>]+>", "", h)[:200])


if __name__ == "__main__":
    {"translate": translate, "build": build}[sys.argv[1]]()

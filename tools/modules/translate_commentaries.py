"""Spanish translations of public-domain commentaries (WSL, vLLM, local Qwen3-4B-Instruct).

  # in Ubuntu WSL (GPU):
  /opt/vllm/bin/python tools/modules/translate_commentaries.py translate [ids...]
  # on Windows, when done (builds <id>-es modules and registers them):
  python -I tools/modules/translate_commentaries.py build [ids...]

Each commentary section is split into paragraphs; paragraphs are translated in
batches and cached in data-raw/translations/<id>.jsonl as {"k": key, "es": text},
so the job resumes where it stopped. Bible quotations follow Reina-Valera 1909
(public domain) so the result stays freely distributable.
"""
import gzip, html, json, os, re, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MODS = ROOT.parent / "rust-sword-modules" / "modules"
CACHE = ROOT / "data-raw" / "translations"
CACHE.mkdir(parents=True, exist_ok=True)
MODEL = os.environ.get("ES_MODEL", "/opt/models/Qwen3-4B-Instruct-2507")

# id -> (source, Spanish module name, tab label)
JOBS = {
    "MHCC": ("builtin:mhcc", "Matthew Henry: Comentario conciso de toda la Biblia", "Henry (ES)"),
    "ryle-commentaries-2": ("module", "J. C. Ryle: Meditaciones sobre los Evangelios", "Ryle (ES)"),
    "geneva-notes": ("module", "Notas de la Biblia de Ginebra (1599)", "Ginebra (ES)"),
    "jfb": ("module", "Jamieson, Fausset y Brown: Comentario de toda la Biblia", "JFB (ES)"),
    "CALVIN": ("builtin:calvin", "Juan Calvino: Comentarios", "Calvino (ES)"),
    "gill-exposition": ("module", "John Gill: Exposición de toda la Biblia", "Gill (ES)"),
}

# creeds & confessions (rust-sword-modules/confessions/<id>.json): id -> Spanish title
CONFESSIONS = {
    "westminster_confession_of_faith": "Confesión de Fe de Westminster (1647)",
    "westminster_shorter_catechism": "Catecismo Menor de Westminster (1647)",
    "westminster_larger_catechism": "Catecismo Mayor de Westminster (1647)",
    "london_baptist_1689": "Confesión Bautista de Fe de Londres (1689)",
    "heidelberg_catechism": "Catecismo de Heidelberg (1563)",
    "belgic_confession_of_faith": "Confesión Belga (1561)",
    "canons_of_dort": "Cánones de Dort (1619)",
    "apostles_creed": "Credo de los Apóstoles",
    "nicene_creed": "Credo Niceno",
    "athanasian_creed": "Credo de Atanasio",
    "chalcedonian_definition": "Definición de Calcedonia (451)",
}
CONF_DIR = ROOT.parent / "rust-sword-modules" / "confessions"


def conf_paragraphs(h):
    h = re.sub(r'<ol class="proofs">.*$', "", h, flags=re.S)
    h = re.sub(r"<sup[^>]*>.*?</sup>", "", h)
    return paragraphs(h)


def conf_units(cid):
    d = json.loads((CONF_DIR / f"{cid}.json").read_text(encoding="utf-8"))
    for i, u in enumerate(d["units"]):
        for j, p in enumerate(conf_paragraphs(u["html"])):
            for k, piece in enumerate(chunks(p)):
                yield f"{i}|{j}|{k}", piece


PROMPT = """Translate this passage from a classic English Bible commentary into faithful, natural Spanish for \
Spanish-speaking pastors and Bible students (neutral Latin American Spanish, evangelical vocabulary: "gracia", \
"pecador", "Evangelio", "Señor"). Keep the author's meaning, tone and argument. Write Bible book names in Spanish \
(Romanos 8:28, 1 Corintios 13). When the text quotes Scripture, use Reina-Valera 1909 wording. Keep Greek and \
Hebrew words as they are. Do not add notes, titles or explanations: output only the Spanish translation.

{text}"""


def sections(mid):
    """[(start, end, html, src)] in order, each section once."""
    src = JOBS[mid][0]
    files = sorted((ROOT / "data").glob(f"comm-{src.split(':')[1]}-*.json")) if src.startswith("builtin") else sorted((MODS / mid).glob("*.json.gz"))
    seen, out = set(), []
    for f in files:
        raw = gzip.decompress(f.read_bytes()) if f.suffix == ".gz" else f.read_bytes()
        for secs in json.loads(raw)["chapters"].values():
            for s in secs:
                if (s[0], s[1]) in seen:
                    continue
                seen.add((s[0], s[1]))
                out.append((s[0], s[1], s[2], s[3] if len(s) > 3 else ""))
    return sorted(out)


def paragraphs(h):
    parts = re.split(r"</p>\s*<p[^>]*>|<br\s*/?>|</?p[^>]*>", h)
    out = []
    for p in parts:
        t = html.unescape(re.sub(r"<[^>]+>", "", p)).strip()
        t = re.sub(r"\s+", " ", t)
        if t:
            out.append(t)
    return out


def chunks(text, limit=2400):
    """Split a long paragraph at sentence ends into pieces of at most `limit` characters."""
    if len(text) <= limit:
        return [text]
    out, cur = [], ""
    for sent in re.split(r"(?<=[.;:!?])\s+", text):
        if cur and len(cur) + len(sent) > limit:
            out.append(cur); cur = sent
        else:
            cur = f"{cur} {sent}".strip()
    if cur:
        out.append(cur)
    return out


def units(mid):
    """(key, english) for every piece to translate."""
    if mid in CONFESSIONS:
        yield from conf_units(mid)
        return
    for start, end, h, _ in sections(mid):
        for i, p in enumerate(paragraphs(h)):
            for j, piece in enumerate(chunks(p)):
                yield f"{start}|{end}|{i}|{j}", piece


def translate(ids):
    os.environ.setdefault("VLLM_ENABLE_V1_MULTIPROCESSING", "0")
    from vllm import LLM, SamplingParams
    from transformers import AutoTokenizer
    tok = AutoTokenizer.from_pretrained(MODEL)
    llm = LLM(model=MODEL, dtype="bfloat16", max_model_len=4096, enable_prefix_caching=True, seed=0,
              gpu_memory_utilization=float(os.environ.get("ES_GPU_UTIL", 0.9)), quantization="fp8", max_num_seqs=512)
    chat = lambda p: tok.apply_chat_template([{"role": "user", "content": p}], tokenize=False, add_generation_prompt=True)
    for mid in ids:
        out = CACHE / f"{mid}.jsonl"
        done = {json.loads(l)["k"] for l in open(out, encoding="utf-8")} if out.exists() else set()
        todo = [(k, t) for k, t in units(mid) if k not in done]
        print(f"{mid}: {len(todo)} pieces to translate ({len(done)} done)", flush=True)
        t0, B = time.time(), 4096
        with open(out, "a", encoding="utf-8") as f:
            for i in range(0, len(todo), B):
                batch = todo[i:i + B]
                params = [SamplingParams(temperature=0, max_tokens=min(3000, int(len(tok.encode(t)) * 2.2) + 64), repetition_penalty=1.03) for _, t in batch]
                res = llm.generate([chat(PROMPT.format(text=t)) for _, t in batch], params, use_tqdm=False)
                for (k, _), r in zip(batch, res):
                    f.write(json.dumps({"k": k, "es": r.outputs[0].text.strip()}, ensure_ascii=False) + "\n")
                f.flush()
                n = i + len(batch); el = time.time() - t0
                print(f"  {mid} {n}/{len(todo)} {el:.0f}s eta {(len(todo) - n) * el / max(n, 1) / 3600:.1f}h", flush=True)
        print(f"{mid}: done", flush=True)


def build_confession(cid):
    f = CACHE / f"{cid}.jsonl"
    if not f.exists():
        print(f"{cid}: no translation yet"); return
    es = {}
    for l in open(f, encoding="utf-8"):
        o = json.loads(l); es[o["k"]] = o["es"]
    d = json.loads((CONF_DIR / f"{cid}.json").read_text(encoding="utf-8"))
    missing = 0
    for i, u in enumerate(d["units"]):
        paras = []
        for j, p in enumerate(conf_paragraphs(u["html"])):
            pieces = [es.get(f"{i}|{j}|{k}") for k in range(len(chunks(p)))]
            if None in pieces:
                missing += 1
            paras.append(" ".join(x or "" for x in pieces).strip())
        proofs = re.search(r'<ol class="proofs">.*$', u["html"], re.S)
        body = "".join(f"<p>{html.escape(p)}</p>" for p in paras if p)
        if d.get("kind") in ("Catechism", "HenrysCatechism") and len(paras) >= 2:
            body = f'<p class="q"><b>P. {html.escape(paras[0].removeprefix("P. ").removeprefix("Q. "))}</b></p>' + "".join(f"<p>{html.escape(p)}</p>" for p in paras[1:])
        u["html"] = body + (proofs.group(0) if proofs else "")
    d.update({"id": f"{cid}-es", "title": CONFESSIONS[cid], "lang": "es", "of": cid,
              "source": "Traducción automática (Qwen3-4B, GPU local) del texto inglés de dominio público; puede contener errores."})
    (CONF_DIR / f"{cid}-es.json").write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    ix = json.loads((CONF_DIR / "index.json").read_text(encoding="utf-8"))
    ix["docs"] = [x for x in ix["docs"] if x["id"] != d["id"]] + [{"id": d["id"], "title": d["title"], "year": d.get("year"), "kind": d.get("kind"), "authors": d.get("authors"), "units": len(d["units"]), "lang": "es", "of": cid}]
    ix["v"] = int(time.time())
    (CONF_DIR / "index.json").write_text(json.dumps(ix, ensure_ascii=False), encoding="utf-8")
    print(f"{cid}-es: {len(d['units'])} units, {missing} paragraphs incomplete")


def build(ids):
    for cid in [i for i in ids if i in CONFESSIONS]:
        build_confession(cid)
    ids = [i for i in ids if i not in CONFESSIONS]
    if not ids:
        return
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import export_modules as E
    reg_path = E.OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    for mid in ids:
        f = CACHE / f"{mid}.jsonl"
        if not f.exists():
            print(f"{mid}: no translation yet"); continue
        es = {}
        for l in open(f, encoding="utf-8"):
            o = json.loads(l); es[o["k"]] = o["es"]
        secs, missing = [], 0
        for start, end, h, src in sections(mid):
            paras = []
            for i, p in enumerate(paragraphs(h)):
                pieces = [es.get(f"{start}|{end}|{i}|{j}") for j in range(len(chunks(p)))]
                if None in pieces:
                    missing += 1; pieces = [x or "" for x in pieces]
                paras.append(" ".join(pieces).strip())
            body = "".join(f"<p>{html.escape(p)}</p>" for p in paras if p)
            if body:
                secs.append([start, end, body, src])
        name, short = JOBS[mid][1], JOBS[mid][2]
        orig = next((m for m in reg["modules"] if m["abbr"] == mid), {})
        meta = {"name": name, "short": short, "author": orig.get("author") or {"MHCC": "Matthew Henry", "CALVIN": "Juan Calvino"}.get(mid, ""),
                "kind": "verse", "era": orig.get("era") or {"MHCC": "Puritans", "CALVIN": "Reformers"}.get(mid, ""), "year": orig.get("year") or {"MHCC": 1706, "CALVIN": 1555}.get(mid),
                "lang": "es", "titles": [name], "license": "Public domain (translation CC0)",
                "source": f"Machine translation (Qwen3-4B, local GPU) of the public-domain English text; Bible quotations after Reina-Valera 1909. Translation may contain errors."}
        m = E.write_module(f"{mid.lower()}-es", meta, secs)
        reg["modules"] = [x for x in reg["modules"] if x["abbr"] != m["abbr"]] + [m]
        print(f"{m['abbr']}: {len(secs)} sections, {len(m['books'])} books, {m['size'] / 1e6:.1f} MB, {missing} paragraphs incomplete")
    reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    cmd, ids = sys.argv[1], sys.argv[2:] or list(JOBS)
    if ids == ["confessions"]:
        ids = list(CONFESSIONS)
    translate(ids) if cmd == "translate" else build(ids)

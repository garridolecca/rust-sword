"""Creeds, confessions and catechisms with their proof texts, linked both ways:
each article shows its Scripture proofs, and each verse lists the articles that cite it.

Source: github.com/NonlinearFruit/Creeds.json (Unlicense); only the documents it marks
"Public Domain" are used (Savoy, Helvetic Consensus, the Chicago Statement and the
Crossway texts are copyrighted and left out).

    python -I tools/modules/build_confessions.py

Output (rust-sword-modules/confessions/):
  index.json        {v, docs: [{id, title, year, kind, authors, units}]}
  <id>.json         {id, title, year, kind, units: [{label, title, html, refs: [vid…]}]}
  v-<BB>.json.gz    {"<vid>": [[doc id, unit index], …]}
"""
import gzip, html, json, re, sys, time
from collections import defaultdict
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_modules as E  # noqa: E402

SRC = Path(__file__).resolve().parents[2] / "data-raw" / "creeds" / "Creeds.json-master" / "creeds"
OUT = E.OUT / "confessions"
OSIS = ("Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam "
        "Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col "
        "1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev").split()
OSIS_IDX = {o.lower(): i + 1 for i, o in enumerate(OSIS)}
ORDER = ["westminster_confession_of_faith", "westminster_shorter_catechism", "westminster_larger_catechism", "london_baptist_1689",
         "heidelberg_catechism", "belgic_confession_of_faith", "canons_of_dort", "second_helvetic_confession", "scots_confession",
         "french_confession_of_faith", "apostles_creed", "nicene_creed", "athanasian_creed", "chalcedonian_definition"]


def osis_refs(s):
    """'Rom.1.19-Rom.1.20', '1Cor.6.19,1Cor.6.2' -> [(start vid, end vid)]"""
    out = []
    for part in re.split(r"[,;]\s*", s):
        ends = part.split("-")
        a = re.match(r"(\w+)\.(\d+)\.(\d+)", ends[0].strip())
        if not a or a.group(1).lower() not in OSIS_IDX:
            continue
        b = OSIS_IDX[a.group(1).lower()]
        start = E.vid(b, int(a.group(2)), int(a.group(3)))
        end = start
        if len(ends) > 1:
            z = re.match(r"(?:(\w+)\.)?(\d+)\.(\d+)", ends[1].strip())
            if z:
                end = E.vid(b, int(z.group(2)), int(z.group(3)))
        out.append((start, max(start, end)))
    return out


def text_html(t):
    t = html.escape(t.strip(), quote=False)
    paras = [p.strip() for p in re.split(r"\n\s*\n|\n", t) if p.strip()]
    body = "".join(f"<p>{p}</p>" for p in paras)
    def link(m):
        found = E.bibleref.find_refs(m.group(0))
        if not found:
            return m.group(0)
        b, c, v, _ = found[0]
        return f'<a data-ref="{E.vid(b, c, max(v, 1))}">{m.group(0)}</a>'
    body = re.sub(r"\b(?:[1-3] ?)?[A-Z][a-z]{1,10}\.? \d+:\d+(?:[-–]\d+)?", link, body)
    return body


def with_proofs(text, proofs):
    """'…inexcusable;[1] yet…' -> superscript links, plus the proof list under the paragraph."""
    by_id = {p["Id"]: p.get("References", []) for p in proofs or []}
    refs = []
    def sup(m):
        rs = by_id.get(int(m.group(1)), [])
        vids = [r for s in rs for r in osis_refs(s)]
        refs.extend(vids)
        if not vids:
            return ""
        return f'<sup class="proof" data-proof="{",".join(str(a) for a, _ in vids)}">[{m.group(1)}]</sup>'
    body = text_html(re.sub(r"\[(\d+)\]", lambda m: f"\u0001{m.group(1)}\u0002", text))
    body = re.sub("\u0001(\\d+)\u0002", lambda m: sup(re.match(r"(\d+)", m.group(1))), body)
    lines = []
    for p in proofs or []:
        vids = [r for s in p.get("References", []) for r in osis_refs(s)]
        if vids:
            lines.append(f"<li><b>[{p['Id']}]</b> " + ", ".join(f'<a data-ref="{a}">{ref_label(a, z)}</a>' for a, z in vids) + "</li>")
    if lines:
        body += f'<ol class="proofs">{"".join(lines)}</ol>'
    return body, [a for a, _ in refs]


BOOKS = None


def ref_label(a, z):
    global BOOKS
    if BOOKS is None:
        BOOKS = [b[0] for b in E.bibleref.BOOKS]
    b, c, v = a // 1_000_000, a // 1000 % 1000, a % 1000
    s = f"{BOOKS[b - 1]} {c}:{v}"
    if z != a:
        s += f"-{z % 1000}" if z // 1000 == a // 1000 else f"-{z // 1000 % 1000}:{z % 1000}"
    return s


def units_of(d):
    data = d["Data"]
    out = []
    if isinstance(data, dict):  # creed
        body = text_html(data.get("Content", ""))
        out.append({"label": "", "title": "", "html": body, "refs": inline_refs(data.get("Content", ""))})
        return out
    for x in data:
        if "Sections" in x:  # confession: chapters with sections
            ch = x.get("Chapter", "")
            for s in x["Sections"]:
                txt = s.get("ContentWithProofs") or s.get("Content", "")
                body, refs = with_proofs(txt, s.get("Proofs"))
                out.append({"label": f"{ch}.{s.get('Section', '')}".strip("."), "title": x.get("Title", ""), "html": body, "refs": refs + inline_refs(s.get("Content", ""))})
        elif "Question" in x:  # catechism
            ans = x.get("AnswerWithProofs") or x.get("Answer", "")
            body, refs = with_proofs(ans, x.get("Proofs"))
            html_ = f'<p class="q"><b>Q. {html.escape(str(x["Question"]))}</b></p>{body.replace("<p>", "<p><b>A.</b> ", 1)}'
            for sq in x.get("SubQuestions", []) or []:
                html_ += f'<p class="subq"><b>{html.escape(str(sq.get("Number", "")))}. {html.escape(sq.get("Question", ""))}</b></p>{text_html(sq.get("Answer", ""))}'
                refs += inline_refs(sq.get("Answer", ""))
            out.append({"label": f"Q{x.get('Number', '')}", "title": "", "html": html_, "refs": refs + inline_refs(x.get("Answer", ""))})
        elif "Content" in x:  # canon / articles
            txt = x.get("ContentWithProofs") or x["Content"]
            body, refs = with_proofs(txt, x.get("Proofs"))
            out.append({"label": str(x.get("Article", "")), "title": x.get("Title", ""), "html": body, "refs": refs + inline_refs(x["Content"])})
    return out


def inline_refs(t):
    out = []
    for b, c, v, _ in E.bibleref.find_refs(t or ""):
        if v:
            out.append(E.vid(b, c, v))
    return out


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    docs, by_verse = [], defaultdict(list)
    files = sorted(SRC.glob("*.json"), key=lambda f: (ORDER.index(f.stem) if f.stem in ORDER else 99, f.stem))
    for f in files:
        d = json.loads(f.read_text(encoding="utf-8"))
        meta = d["Metadata"]
        if not (meta.get("SourceAttribution") or "").startswith("Public Domain"):
            print(f"skip (copyright) {f.stem}"); continue
        units = units_of(d)
        if not units:
            continue
        doc = {"id": f.stem, "title": meta["Title"], "year": meta.get("Year"), "kind": meta.get("CreedFormat"),
               "authors": meta.get("Authors") or [], "source": meta.get("SourceAttribution"), "units": units}
        for i, u in enumerate(units):
            u["refs"] = sorted(set(u["refs"]))
            for r in u["refs"]:
                by_verse[r].append([f.stem, i])
        (OUT / f"{f.stem}.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        docs.append({k: doc[k] for k in ("id", "title", "year", "kind", "authors")} | {"units": len(units)})
        print(f"{f.stem}: {len(units)} units, {sum(len(u['refs']) for u in units)} proof texts")
    books = defaultdict(dict)
    for v, lst in by_verse.items():
        books[v // 1_000_000][str(v)] = lst
    for b, m in books.items():
        (OUT / f"v-{b:02d}.json.gz").write_bytes(gzip.compress(json.dumps(m, separators=(",", ":")).encode(), 9))
    (OUT / "index.json").write_text(json.dumps({"v": int(time.time()), "docs": docs, "books": sorted(books),
        "source": "Creeds.json by NonlinearFruit (Unlicense); public-domain texts only"}, ensure_ascii=False), encoding="utf-8")
    print(f"{len(docs)} documents, {len(by_verse)} verses cited")


if __name__ == "__main__":
    main()

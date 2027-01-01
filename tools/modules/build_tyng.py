"""Stephen H. Tyng, Lectures on the Law and the Gospel (3rd ed., 1844), for the full-book reader.

    python tools/modules/build_tyng.py        (needs python-docx; run again after build_books.py)

Source: data-raw/tyng/tyng-1844.docx, a corrected transcription of the Internet Archive scan
lecturesonlawgos00tyng_0 with a [[@Page:N]] marker at the start of each printed page.
One reader page = one printed page, so "p. 39" here is page 39 of the 1844 edition.
Writes rust-sword-modules/books/tyng-law-gospel/ and adds the book to books/index.json and v-<BB>.json.gz.
"""
import gzip, html, json, re, sys, time
from pathlib import Path
import docx
sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_modules as E  # noqa: E402
from build_books import roman  # noqa: E402

BID = "tyng-law-gospel"
TITLE, AUTHOR, YEAR = "Lectures on the Law and the Gospel", "Stephen H. Tyng", 1844
SOURCE = "Internet Archive, lecturesonlawgos00tyng_0 (3rd ed., Philadelphia: Stavely and M’Calla, 1844; corrected transcription)"
CHUNK = 20
OUT = E.OUT / "books"
REF = re.compile(r"\b((?:[1-3]\.? |I{1,3}\.? )?[A-Z][a-z]{1,13})\.?,? ([ivxlc]{1,8})[.,] ?(\d{1,3})(?:[-–—, ]+\d{1,3})*")

# Scanning errors left in the transcription: (text, correction), each checked against the text of the 1848 edition.
# The printer's own misprints and old spellings ("dependance", "comprized") are kept.
FIXES = [
    ("one of the ane therefore", "one of the things therefore"), ("hopes which hé", "hopes which he"), ("holiness ef", "holiness of"),
    ("ease and honeur", "ease and honour"), ("the guilt ef", "the guilt of"), ("the persons tu whom", "the persons to whom"),
    ("of men. Hf it", "of men. If it"), ("Thé idea", "The idea"), ("all the man: é the moral ’ law", "all the demands of the moral law"),
    ("Christ is thé end", "Christ is the end"), ("Leta sense", "Let a sense"), ("“Tue Lord God oF IsRAEL,”", "“The Lord God of Israel,”"),
    ("the attainmeut of", "the attainment of"), ("clearly ravealed", "clearly revealed"), ("under vila Gospel", "under the Gospel"),
    ("all the honeur", "all the honour"), ("Tux privileges", "The privileges"), ("the latte: house", "the latter house"),
    ("preached, witt: the", "preached, with the"), ("the go# pel", "the gospel"), ("inflexible rale", "inflexible rule"),
    ("over ali things", "over all things"), ("Lord oF LoRDS AND Kina or wines", "Lord of lords and King of kings"), ("see him ashe is", "see him as he is"),
    ("upon bis heart", "upon his heart"), ("ardour of bis", "ardour of his"), ("not fee] themselves", "not feel themselves"),
    ("occasional] relations", "occasional relations"), ("that @ final", "that a final"), ("less hateful] in", "less hateful in"),
    ("the law. I[f they", "the law. If they"), ("obedience 1s all", "obedience is all"), ("@e that hath", "He that hath"),
    ("lost in @ state", "lost in a state"), ("to save, @ world", "to save, a world"), ("man! [is whole", "man! His whole"),
    ("because [cannot", "because I cannot"), ("publication. Ii]. Of", "publication. III. Of"), ("footstool. [t declares", "footstool. It declares"),
    ("Jehovah, [change", "Jehovah, I change"), ("punIshed", "punished"),
]


def dump(path, obj):
    path.write_bytes(gzip.compress(json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))


def linked(t):
    """Escape the text and link Scripture references, keeping them as printed ("Romans vii. 14")."""
    out, last = [], 0
    for m in REF.finditer(t):
        b = E.bibleref._book(re.sub(r"^Revelations$", "Revelation", m.group(1)).replace(". ", " "))
        if not b:
            continue
        out += [html.escape(t[last:m.start()], quote=False), f'<a data-ref="{E.vid(b[0], roman(m.group(2)), int(m.group(3)))}">{html.escape(m.group(0))}</a>']
        last = m.end()
    return "".join(out) + html.escape(t[last:], quote=False)


def read_pages(doc):
    """[(label, html)] by printed page, and the contents [(level, heading, page)]."""
    pages, toc, cur, buf = [], [], "title", []
    pending = []  # headings wait for the page marker that opens the next paragraph
    def flush(nxt):
        nonlocal cur, buf
        pages.append((cur, "".join(buf)))
        cur, buf = nxt, []
    unused = {a for a, _ in FIXES}
    for p in doc.paragraphs:
        text = re.sub(r"\s+", " ", p.text).strip()
        for a, b in FIXES:
            if a in text:
                text = text.replace(a, b); unused.discard(a)
        text = re.sub(r"with% ?(\[\[@Page:278\]\]) ?out fear", r"\1without fear", text)
        text = re.sub(r"revela0 ?(\[\[@Page:158\]\]) ?tions", r"\1revelations", text)
        text = re.sub(r"(^|[\s—(])([“‘]) (?=\S)", r"\1\2", text)  # old spacing inside opening quotes
        if not text:
            continue
        style = p.style.name
        level = int(style[-1]) if style.startswith("Heading") else 0
        if level in (1, 2):
            pending.append((level, text))
            continue
        for k, part in enumerate(re.split(r"\[\[@Page:(\w+)\]\]", text)):
            if k % 2:
                flush(part)
                continue
            part = part.strip()
            if not part:
                continue
            for lv, h in pending:
                toc.append((lv, h, cur))
                buf.append(f"<h{lv + 1}>{html.escape(h, quote=False)}</h{lv + 1}>")
            pending = []
            if level == 3:
                toc.append((3, part, cur))
                buf.append(f"<p><b>{linked(part)}</b></p>")
            else:
                buf.append(f"<p>{linked(part)}</p>")
    flush(None)
    assert not unused, f"corrections that no longer match: {unused}"
    return pages, toc


def contents_html(toc):
    link = lambda h, p: f'<a href="#" data-open-book="{BID}" data-page="{p}">{html.escape(h, quote=False)}</a>, {p}'
    out = ["<h2>Contents</h2>"]
    for lv, h, p in toc:
        if h == "Contents":
            continue
        if lv == 1:
            out.append(f"<h3>{html.escape(h, quote=False)}</h3>" if h.startswith("Lectures") else f"<p>{link(h, p)}</p>")
        elif lv == 2:
            out.append(f"<p>{link(h, p)}</p>")
    return "".join(out)


def main():
    pages, toc = read_pages(docx.Document(str(E.ROOT / "data-raw" / "tyng" / "tyng-1844.docx")))
    # printed pages xi-xii are the original contents, replaced by the linked contents
    pages = [("Contents", contents_html(toc))] + [(a, h) for a, h in pages if a not in ("xi", "xii")]
    labels = ["Title page" if a == "title" else a for a, _ in pages]
    assert [int(x) for x in labels if x.isdigit()] == list(range(13, 350)), "printed pages out of order"
    d = OUT / BID
    d.mkdir(parents=True, exist_ok=True)
    for old in d.glob("*.json.gz"):
        old.unlink()
    for k in range(0, len(pages), CHUNK):
        dump(d / f"{k // CHUNK:04d}.json.gz", [h for _, h in pages[k:k + CHUNK]])
    meta = {"id": BID, "title": TITLE, "author": AUTHOR, "year": str(YEAR), "pages": labels, "chunk": CHUNK, "source": SOURCE, "license": "Public domain"}
    (d / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")

    index = json.loads((OUT / "index.json").read_text(encoding="utf-8"))
    entry = {"id": BID, "title": TITLE, "author": AUTHOR, "year": YEAR, "units": sum(lv == 2 for lv, _, _ in toc), "source": SOURCE, "lang": "en"}
    docs = [x for x in index["docs"] if x["id"] != BID]
    at = next((i for i, x in enumerate(docs) if x["lang"] != "en"), len(docs))
    index["docs"] = docs[:at] + [entry] + docs[at:]
    refs = {}
    for i, (_, h) in enumerate(pages):
        for v in map(int, re.findall(r'data-ref="(\d+)"', h)):
            if [BID, i] not in refs.setdefault(v, []):
                refs[v].append([BID, i])
    for b in sorted(set(index["books"]) | {v // 1_000_000 for v in refs}):
        f = OUT / f"v-{b:02d}.json.gz"
        old = json.loads(gzip.decompress(f.read_bytes())) if f.exists() else {}
        new = {v: kept for v, x in old.items() if (kept := [y for y in x if y[0] != BID])}
        for v, x in refs.items():
            if v // 1_000_000 == b:
                new[str(v)] = new.get(str(v), []) + x
        if new != old:
            dump(f, new)
    index["books"] = sorted(set(index["books"]) | {v // 1_000_000 for v in refs})
    index["v"] = int(time.time())
    (OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{BID}: {len(pages)} pages, {entry['units']} lectures, {len(refs)} verses linked")


if __name__ == "__main__":
    main()

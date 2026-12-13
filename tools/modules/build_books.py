"""Public-domain books (history, background, biography) read in the Books drawer, with the
Scripture passages they cite linked both ways (verse -> "In books" on the study page).

    python -I tools/modules/build_books.py

Sources in data-raw/gutenberg/ (all public domain):
  Project Gutenberg  pg2848 Antiquities, pg2850 Wars, pg2846 Life of Josephus (Whiston), pg22400 Foxe
  CCEL               ccel-sketches / ccel-temple (Edersheim)
  Internet Archive   cu31924029328907 (Bruce, 1898), paulthetraveller00ramsuoft (Ramsay, 1895) - scanned text

Writes rust-sword-modules/books/: index.json, <id>.json {title, author, year, units:[{label,title,html}]},
v-<BB>.json.gz {vid: [[doc, unit], ...]}.
"""
import gzip, html, json, re, sys
from collections import defaultdict
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import export_modules as E  # noqa: E402

SRC = E.ROOT / "data-raw" / "gutenberg"
OUT = E.OUT / "books"
ROMAN = r"[IVXLC]+"

BOOKS = [
    # id, file, title, author, year, kind, heading regex (one line), source note
    ("josephus-antiquities", "pg2848", "Antiquities of the Jews", "Flavius Josephus (tr. William Whiston)", 1737, "gutenberg",
     rf"^\s*(PREFACE|BOOK {ROMAN}\.?|CHAPTER \d+\.?)", "Project Gutenberg #2848"),
    ("josephus-wars", "pg2850", "The Wars of the Jews", "Flavius Josephus (tr. William Whiston)", 1737, "gutenberg",
     rf"^\s*(PREFACE|BOOK {ROMAN}\.?|CHAPTER \d+\.?)", "Project Gutenberg #2850"),
    ("josephus-life", "pg2846", "The Life of Flavius Josephus", "Flavius Josephus (tr. William Whiston)", 1737, "gutenberg",
     None, "Project Gutenberg #2846"),
    ("foxe-martyrs", "pg22400", "Foxe's Book of Martyrs", "John Foxe (ed. W. B. Forbush)", 1563, "gutenberg",
     rf"^\s*(CHAPTER {ROMAN}\.?)\s*$", "Project Gutenberg #22400"),
    ("edersheim-sketches", "ccel-sketches", "Sketches of Jewish Social Life in the Days of Christ", "Alfred Edersheim", 1876, "ccel",
     r"^(Chapter \d+)\s*$", "Christian Classics Ethereal Library"),
    ("edersheim-temple", "ccel-temple", "The Temple: Its Ministry and Services", "Alfred Edersheim", 1874, "ccel",
     r"^(Chapter \d+)\s*$", "Christian Classics Ethereal Library"),
    ("bruce-twelve", "cu31924029328907", "The Training of the Twelve", "A. B. Bruce", 1871, "ocr",
     r"^\s*(CHAPT[EI][ERK]\s+[IVXLCJTl1]+)[.,]?\s*$", "Internet Archive (scan of the 1898 edition; may contain OCR errors)"),
    ("ramsay-paul", "paulthetraveller00ramsuoft", "St. Paul the Traveller and the Roman Citizen", "W. M. Ramsay", 1895, "ocr",
     r"^\s*(CHAPTER\s+[IVXLCJl1]+)[.,]?\s*(.*)$", "Internet Archive (scan of the 1895 edition; may contain OCR errors)"),
]


def body_text(f, kind):
    t = (SRC / f"{f}.txt").read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")
    if kind == "gutenberg":
        t = t.split("*** START OF", 1)[-1].split("\n", 1)[-1]
        t = t.split("*** END OF", 1)[0]
    if kind == "ccel":
        t = re.split(r"\n\s*Indexes\s*\n|\n\s*_{20,}\s*\n\s*Index of Scripture", t)[0]
        t = re.sub(r"\n\s*_{20,}\s*\n", "\n\n", t)
        t = re.sub(r"\[\d+\]", "", t)  # footnote anchors
    if kind == "ocr":
        lines = []
        for line in t.split("\n"):
            s = line.strip()
            if re.fullmatch(r"[\divxlcIVXLC■.,\s]{1,8}", s):  # page numbers
                continue
            if s and len(s) < 70 and re.search(r"\s\d{1,3}$|^\d{1,3}\s", s) and s.upper() == s:  # running heads
                continue
            lines.append(re.sub(r"\s{2,}", " ", s))
        t = "\n".join(lines)
        t = re.sub(r"(\w)-\n(?:\n)?([a-z])", r"\1\2", t)  # hyphenated line ends
        t = re.sub(r"(\w)- ([a-z])", r"\1\2", t)
        t = t.replace("^", "")
    return t


def paragraphs(t):
    out = []
    for p in re.split(r"\n\s*\n", t):
        p = re.sub(r"\s+", " ", p).strip()
        if p:
            out.append(p)
    return out


def split_units(t, head):
    if not head:
        return [("", "", t)]
    units, cur, book = [], None, ""
    lines = t.split("\n")
    rx = re.compile(head)
    i = 0
    while i < len(lines):
        m = rx.match(lines[i])
        if m:
            label = re.sub(r"\s+", " ", m.group(1)).strip().rstrip(".,")
            if label.upper() == "PREFACE":
                book = ""
            if label.upper().startswith("BOOK"):
                book = "Book " + label.split()[1].upper()
                i += 1
                continue
            # the title is the rest of the line, or the next non-empty short lines
            title = (m.group(2) if m.lastindex and m.lastindex >= 2 else "") or re.sub(r"^\s*" + re.escape(m.group(1)) + r"[.,]?\s*", "", lines[i]).strip()
            j = i + 1
            if not title:
                while j < len(lines) and not lines[j].strip():
                    j += 1
                if j < len(lines) and len(lines[j].strip()) < 120 and not rx.match(lines[j]):
                    title = lines[j].strip(); j += 1
            if cur:
                units.append(cur)
            word, num = (label.split(None, 1) + [""])[:2]
            label = f"{word.title()} {num.upper()}".strip()
            cur = [f"{book}, {label}" if book else label, title.strip(" .-~0-9"), []]
            i = j
            continue
        if cur is not None:
            cur[2].append(lines[i])
        i += 1
    if cur:
        units.append(cur)
    return [(lab, tit, "\n".join(body)) for lab, tit, body in units]


ROMAN_NUM = {"i": 1, "v": 5, "x": 10, "l": 50, "c": 100}


def roman(s):
    n, prev = 0, 0
    for ch in reversed(s.lower()):
        v = ROMAN_NUM[ch]
        n, prev = (n - v, prev) if v < prev else (n + v, v)
    return n


def modern_refs(t):
    """Old-style references "Matt. ix. 9" / "John xiv. 2, 3" -> "Matt. 9:9" so they can be linked."""
    def fix(m):
        if not E.bibleref._book(m.group(1).rstrip(".")):
            return m.group(0)
        return f"{m.group(1)} {roman(m.group(2))}:{m.group(3)}"
    return re.sub(r"\b((?:[1-3I]{1,3}\.? ?)?[A-Z][a-z]{1,12}\.?)\s+([ivxlc]{1,7})\.\s*(\d{1,3})\b", fix, t)


def fix_ocr_title(title, vocab):
    """Scanned capitals often read R as E or K, F as E ("PEAYEE", "CKOSS"): repair words not in the book."""
    def fix(w):
        lw = w.lower()
        if lw in vocab or len(lw) < 2:
            return w
        idx = [i for i, ch in enumerate(lw) if ch in "ekb"]
        for mask in range(1, 1 << min(len(idx), 8)):
            cand = list(lw)
            for j, i in enumerate(idx[:8]):
                if mask >> j & 1:
                    cand[i] = "r" if lw[i] != "b" else "e"
            c = "".join(cand)
            if c in vocab:
                return c.upper()
        return w
    t = re.sub(r"[A-Za-z]+", lambda m: fix(m.group(0)), re.sub(r"\s+", " ", title)).strip(" ,.")
    return t.title().replace("'S", "'s")


def unit_html(text):
    return "".join(E.to_html(modern_refs(p)) for p in paragraphs(text))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    index, vix = [], defaultdict(lambda: defaultdict(list))
    for bid, f, title, author, year, kind, head, src in BOOKS:
        t = body_text(f, kind)
        units = []
        parts = split_units(t, head)
        # the contents page repeats the headings: start at the last appearance of the first heading
        if head and parts:
            first = parts[0][0]
            parts = parts[max(i for i, x in enumerate(parts) if x[0] == first):]
        for lab, tit, body in parts:
            h = unit_html(body)
            plain = re.sub(r"<[^>]+>", "", h)
            if len(plain) < 400:  # contents-page entries
                continue
            tit = re.sub(r"<[^>]+>|^[^A-Za-z0-9]+", "", html.unescape(tit)).strip()
            units.append({"label": lab, "title": tit[:140], "html": h})
        if kind == "ocr":  # scanned roman numerals are unreliable: number the chapters in order
            from collections import Counter
            vocab = {w for w, n in Counter(re.findall(r"[a-z]+", t.lower())).items() if n >= 3}
            for k, u in enumerate(units, 1):
                u["label"] = f"Chapter {k}"
                u["title"] = fix_ocr_title(u["title"], vocab)
        if not head:
            units[0]["label"], units[0]["title"] = "", title
        for i, u in enumerate(units):
            for v in sorted({int(x) for x in re.findall(r'data-ref="(\d+)"', u["html"])}):
                if [bid, i] not in vix[v // 1_000_000][str(v)]:
                    vix[v // 1_000_000][str(v)].append([bid, i])
        # the in-app reader's format (same as the 458 library volumes): meta.json + chunks of "pages" (here chapters)
        d = OUT / bid
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob("*.json.gz"):
            old.unlink()
        pages = [" · ".join(x for x in (u["label"], u["title"]) if x) or title for u in units]
        CHUNK = 4
        for k in range(0, len(units), CHUNK):
            html_pages = [units[i]["html"] for i in range(k, min(k + CHUNK, len(units)))]  # the reader shows the label
            (d / f"{k // CHUNK:04d}.json.gz").write_bytes(gzip.compress(json.dumps(html_pages, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
        meta = {"id": bid, "title": title, "author": author, "year": str(year), "pages": pages, "chunk": CHUNK, "source": src}
        (d / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        index.append({"id": bid, "title": title, "author": author, "year": year, "units": len(units), "source": src, "lang": "en"})
        refs = sum(len(re.findall("data-ref=", u["html"])) for u in units)
        print(f"{bid}: {len(units)} chapters, {sum(len(u['html']) for u in units) / 1e6:.1f} MB, {refs} Scripture links | {units[0]['label']} {units[0]['title'][:50]} / {units[-1]['label']} {units[-1]['title'][:40]}")
    for b, m in vix.items():
        (OUT / f"v-{b:02d}.json.gz").write_bytes(gzip.compress(json.dumps(m, separators=(",", ":")).encode(), 9, mtime=0))
    (OUT / "index.json").write_text(json.dumps({"v": 1, "docs": index, "books": sorted(vix)}, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()

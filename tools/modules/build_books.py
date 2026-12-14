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
ORD_WORDS = "FIRST SECOND THIRD FOURTH FIFTH SIXTH SEVENTH EIGHTH NINTH TENTH ELEVENTH TWELFTH THIRTEENTH FOURTEENTH FIFTEENTH SIXTEENTH SEVENTEENTH EIGHTEENTH NINETEENTH TWENTIETH TWENTY-FIRST TWENTY-SECOND".split()
ORD_RX = "(?:" + "|".join(sorted(ORD_WORDS, key=len, reverse=True)) + ")"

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
    ("edersheim-life", "ccel-lifetimes", "The Life and Times of Jesus the Messiah", "Alfred Edersheim", 1883, "ccel",
     rf"^\s*(Book {ROMAN}\.?|CHAPTER {ROMAN}\.?)\s*$", "Christian Classics Ethereal Library"),
    ("augustine-confessions", "pg3296", "The Confessions of St. Augustine", "Augustine of Hippo (tr. E. B. Pusey)", 398, "gutenberg",
     rf"^\s*(BOOK {ROMAN})\.?\s*$", "Project Gutenberg #3296"),
    ("augustine-city-1", "pg45304", "The City of God, Volume I (Books I–XIII)", "Augustine of Hippo (tr. Marcus Dods)", 426, "gutenberg",
     rf"^\s*(BOOK {ORD_RX})\.(?:\[\d+\])?\s*$", "Project Gutenberg #45304"),
    ("augustine-city-2", "pg45305", "The City of God, Volume II (Books XIV–XXII)", "Augustine of Hippo (tr. Marcus Dods)", 426, "gutenberg",
     rf"^\s*(BOOK {ORD_RX})\.(?:\[\d+\])?\s*$", "Project Gutenberg #45305"),
    ("kempis-imitation", "pg1653", "The Imitation of Christ", "Thomas à Kempis (tr. William Benham)", 1441, "gutenberg",
     rf"^\s*(THE (?:FIRST|SECOND|THIRD|FOURTH) BOOK|CHAPTER {ROMAN})\s*$", "Project Gutenberg #1653"),
    ("lawrence-presence", "pg13871", "The Practice of the Presence of God", "Brother Lawrence", 1692, "gutenberg",
     r"^\s*(PREFACE|(?:FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH|THIRTEENTH|FOURTEENTH|FIFTEENTH) (?:CONVERSATION|LETTER))\.\s*$",
     "Project Gutenberg #13871 (Revell edition, 1895)"),
]
# books whose BOOK headings are the reading units (no chapters inside), and whose first line is text, not a title
UNIT_BOOKS = {"augustine-confessions", "augustine-city-1", "augustine-city-2"}
ORDINAL = {"FIRST": "1", "SECOND": "2", "THIRD": "3", "FOURTH": "4"}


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


def split_units(t, head, unit_books=False):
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
            if "BOOK" in label.upper().split() and not unit_books:
                w = [x for x in label.upper().split() if x != "THE" and x != "BOOK"][0]
                book = "Book " + ORDINAL.get(w, w)
                i += 1
                continue
            # the title is the rest of the line, or the next non-empty short lines
            title = (m.group(2) if m.lastindex and m.lastindex >= 2 else "") or re.sub(r"^\s*" + re.escape(m.group(1)) + r"[.,]?\s*", "", lines[i]).strip()
            j = i + 1
            if not title and not unit_books:
                while j < len(lines) and not lines[j].strip():
                    j += 1
                if j < len(lines) and len(lines[j].strip()) < 120 and not rx.match(lines[j]):
                    title = lines[j].strip(); j += 1
            if cur:
                units.append(cur)
            word, num = (label.split(None, 1) + [""])[:2]
            if num.upper() in ORD_WORDS:  # "BOOK FOURTH" -> "Book IV"
                num = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI", "XXII"][ORD_WORDS.index(num.upper())]
            label = f"{word.title()} {num.upper()}".strip() if re.fullmatch(r"[IVXLC\d]+", num.upper()) else label.title()
            title = "" if unit_books else title.replace("_", "")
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
    title = re.sub(r"(?<=[A-Za-z])1(?=[A-Za-z])", "t", title)  # "Ac1S" -> "ActS"
    t = re.sub(r"[A-Za-z]+", lambda m: fix(m.group(0)), re.sub(r"\s+", " ", title)).strip(" ,.")
    return t.title().replace("'S", "'s")


# ---- scanned books: OCR repair -------------------------------------------------------------------------
# characters a scan typically confuses (wrong -> right). Lower case: only the reliable ones, one change per word.
OCR_SUBS = [("h", "b"), ("b", "h"), ("li", "h"), ("ii", "u"), ("tl", "d"), ("cl", "d"), ("rn", "m"), ("1", "l"), ("0", "o"),
            ("c", "e"), ("e", "c"), ("c", "o"), ("fl", "fi"), ("tf", "ff"), ("ffi", "ffl"), ("iii", "m"), ("tii", "th"), ("lc", "k")]
# capitals in headings: R is read as E or K, C as O (two changes allowed)
OCR_SUBS_CAPS = [("e", "r"), ("k", "r"), ("o", "c"), ("c", "o"), ("e", "f"), ("b", "r")]


def english_vocab():
    """Words known to be real: the clean (typed) books, Webster's 1828 headwords and their inflections."""
    from collections import Counter
    freq = Counter()
    for f in ("pg2848", "pg2850", "pg22400", "pg2846", "ccel-sketches", "ccel-temple"):
        p = SRC / f"{f}.txt"
        if p.exists():
            freq.update(re.findall(r"[a-z]+", p.read_text(encoding="utf-8", errors="replace").lower()))
    w1828 = E.ROOT / "data" / "dict-webster1828.json"
    if w1828.exists():
        for term, _ in json.loads(w1828.read_text(encoding="utf-8"))["entries"]:
            w = term.lower()
            if w.isalpha():
                for x in (w, w + "s", w + "es", w + "ed", w + "d", w + "ing", w + "ly", w + "ness", w[:-1] + "ies" if w.endswith("y") else w, w[:-1] + "ing" if w.endswith("e") else w):
                    freq[x] += 1
    return freq


def candidates(w, depth=1, subs=OCR_SUBS):
    """Spellings reachable from w by at most `depth` OCR confusions."""
    seen, frontier = {w}, {w}
    for _ in range(depth):
        nxt = set()
        for x in frontier:
            for a, b in subs:
                i = x.find(a)
                while i >= 0:
                    y = x[:i] + b + x[i + len(a):]
                    if y not in seen:
                        seen.add(y); nxt.add(y)
                    i = x.find(a, i + 1)
        frontier = nxt
    seen.discard(w)
    return seen


def match_case(src, dst):
    if src.isupper() and len(src) > 1:
        return dst.upper()
    if src[:1].isupper():
        return dst[:1].upper() + dst[1:]
    return dst


def fix_ocr_text(t, vocab, own):
    """Repair scanning errors: words split at line ends ("compre hended") and misread letters ("chuech").
    A word is changed only when it is unknown and exactly one known spelling is within two typical confusions."""
    fixed = {}
    def known(w):
        return vocab.get(w, 0) > 0 or own.get(w, 0) >= 3
    def fix_word(w):
        lw = w.lower()
        key = (lw, w.isupper(), w[:1].isupper())
        if key in fixed:
            return match_case(w, fixed[key]) if fixed[key] else w
        best = None
        if not known(lw) and len(lw) > 2 and lw.isalpha():
            if w.isupper():  # headings: systematic capital misreads (short words are too ambiguous)
                c = candidates(lw, 2 if len(lw) >= 5 else 1, OCR_SUBS_CAPS + OCR_SUBS) if len(lw) >= 4 else set()
            elif w[:1].isupper():  # names are often unknown words: only the first-letter R misread ("Keformation")
                c = {"r" + lw[1:]} if lw[0] in "ek" else set()
            else:
                c = candidates(lw)
            c = sorted((x for x in c if vocab.get(x, 0) >= 2 or own.get(x, 0) >= 3), key=lambda x: -(vocab.get(x, 0) + own.get(x, 0)))
            if len(c) == 1 or (c and vocab.get(c[0], 0) + own.get(c[0], 0) >= 5 * (vocab.get(c[1], 0) + own.get(c[1], 0) + 1)):
                best = c[0]
        fixed[key] = best
        return match_case(w, best) if best else w
    # rejoin a word broken across lines whose hyphen was lost: "compre hended" -> "comprehended"
    def join(m):
        a, b = m.group(1), m.group(2)
        if not known(a.lower()) and vocab.get((a + b).lower(), 0) >= 2 and not (known(b.lower()) and len(b) > 3):
            return a + b
        return m.group(0)
    t = re.sub(r"\b([A-Za-z][a-z]+)\s+([a-z]{2,})\b", join, t)
    # whole words only: not inside scanned Greek ("cr/eOo?") or other symbol runs
    return re.sub(r"(?<![\w/|\\])[A-Za-z]{3,}(?![\w/|\\])", lambda m: fix_word(m.group(0)), t)


ROMAN_OCR = r"(?:[IVXL]|Il|l(?=[IVX]))[IVXLl]*|Ill"


def ocr_refs(t):
    """Scanned style "Gal. IV 13", "II Cor. XI 9", "Acts XIII 4, XIV 6" -> modern references, linked.
    Continuations without a book name become pre-linked markers (resolved in unit_html)."""
    def num(x):
        return int(x.translate(str.maketrans("IlioO", "11100")))
    def rom(x):
        return roman(x.replace("l", "I").replace("Ill", "III"))
    rx = re.compile(r"\b(?:(I{1,3}|[123])\s+)?([A-Z][a-z]{1,10})\.?\s+(" + ROMAN_OCR + r")\s+([\dIlio]{1,3})\b((?:\s*[-–]\s*[\dIlio]{1,3})?)"
                    r"((?:\s*[,;]\s*(?:" + ROMAN_OCR + r")\s+[\dIlio]{1,3}\b)*)")
    def fix(m):
        pre, name, r, v, rng, more = m.groups()
        lead = {"I": "1", "II": "2", "III": "3"}.get(pre or "", pre or "")
        b = E.bibleref._book(f"{lead} {name}".strip())
        if not b:
            return m.group(0)
        try:
            ch, vs = rom(r), num(v)
        except (KeyError, ValueError):
            return m.group(0)
        if not (1 <= ch <= 150 and 1 <= vs <= 176):
            return m.group(0)
        out = f"{lead + ' ' if lead else ''}{name}. {ch}:{vs}{'-' + str(num(rng.strip(' -–'))) if rng.strip() else ''}"
        for sep, r2, v2 in re.findall(r"(\s*[,;]\s*)(" + ROMAN_OCR + r")\s+([\dIlio]{1,3})", more or ""):
            try:
                c2, w2 = rom(r2), num(v2)
                out += f"{sep}\x01{E.vid(b[0], c2, w2)}\x02{c2}:{w2}\x03"
            except (KeyError, ValueError):
                out += sep + r2 + " " + v2
        return out
    return rx.sub(fix, t)


def unit_html(text, ocr=False):
    h = "".join(E.to_html(modern_refs(ocr_refs(p) if ocr else p)) for p in paragraphs(text))
    return re.sub("\x01(\\d+)\x02(.*?)\x03", r'<a data-ref="\1">\2</a>', h)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    index, vix = [], defaultdict(lambda: defaultdict(list))
    en_vocab = english_vocab()
    for bid, f, title, author, year, kind, head, src in BOOKS:
        t = body_text(f, kind)
        if kind == "ocr":
            from collections import Counter
            before = t
            t = fix_ocr_text(t, en_vocab, Counter(re.findall(r"[a-z]+", t.lower())))
            print(f"{bid}: OCR repair, {len(before) - len(t)} characters shorter (rejoined words)")
        units = []
        parts = split_units(t, head, bid in UNIT_BOOKS)
        # the contents page repeats the headings: start at the last appearance of the first heading
        if head and parts:
            first = parts[0][0]
            parts = parts[max(i for i, x in enumerate(parts) if x[0] == first):]
        for lab, tit, body in parts:
            h = unit_html(body, kind == "ocr")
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
    # Spanish editions (tools/modules/translate_library_es.py): same chapters, translated paragraphs
    import translate_library_es as TL
    for bid, title_es in TL.BOOK_JOBS.items():
        es = TL.load(f"book-{bid}")
        en = next((x for x in index if x["id"] == bid), None)
        if not es or not en:
            continue
        meta = json.loads((OUT / bid / "meta.json").read_text(encoding="utf-8"))
        pages_en = []
        for k in range((len(meta["pages"]) + meta["chunk"] - 1) // meta["chunk"]):
            pages_en += json.loads(gzip.decompress((OUT / bid / f"{k:04d}.json.gz").read_bytes()))
        units_es = [{"title": (es.get(f"{u}|t") or meta["pages"][u]).replace("Chapter", "Capítulo"), "html": TL.translate_html(h, es, str(u))} for u, h in enumerate(pages_en)]
        eid = f"{bid}-es"
        d = OUT / eid
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob("*.json.gz"):
            old.unlink()
        for k in range(0, len(units_es), meta["chunk"]):
            (d / f"{k // meta['chunk']:04d}.json.gz").write_bytes(gzip.compress(json.dumps([u["html"] for u in units_es[k:k + meta["chunk"]]], ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0))
        src = "Traducción automática (Qwen3-4B, GPU local) del texto inglés de dominio público; puede contener errores."
        (d / "meta.json").write_text(json.dumps({**meta, "id": eid, "title": title_es, "pages": [u["title"] for u in units_es], "source": src}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        index.append({**en, "id": eid, "title": title_es, "source": src, "lang": "es"})
        for i, u in enumerate(units_es):
            for v in sorted({int(x) for x in re.findall(r'data-ref="(\d+)"', u["html"])}):
                if [eid, i] not in vix[v // 1_000_000][str(v)]:
                    vix[v // 1_000_000][str(v)].append([eid, i])
        missing = sum(1 for u in units_es if not u["html"])
        print(f"{eid}: {len(units_es)} chapters ({missing} untranslated), {sum(len(re.findall('data-ref=', u['html'])) for u in units_es)} Scripture links | {units_es[0]['title'][:60]}")
    for b, m in vix.items():
        (OUT / f"v-{b:02d}.json.gz").write_bytes(gzip.compress(json.dumps(m, separators=(",", ":")).encode(), 9, mtime=0))
    (OUT / "index.json").write_text(json.dumps({"v": int(__import__("time").time()), "docs": index, "books": sorted(vix)}, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()

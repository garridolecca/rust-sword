"""Convert the downloaded public-domain sources in data-raw/ into the compact
JSON files Rust-Sword loads at runtime (written to data/).

Run:  python -I tools/build_data.py

Verse markup used in bible files (parsed by rsword-core):
    word{G976}   Strong's number attached to the preceding word
    [word]       translator-supplied word (italics in the KJV)
    ‹ ... ›      words of Christ (red letter)
"""
import html, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data-raw"
OUT = ROOT / "data"
OUT.mkdir(exist_ok=True)

# (usfm, osis, name, testament)
BOOKS = [
    ("GEN", "Gen", "Genesis"), ("EXO", "Exod", "Exodus"), ("LEV", "Lev", "Leviticus"),
    ("NUM", "Num", "Numbers"), ("DEU", "Deut", "Deuteronomy"), ("JOS", "Josh", "Joshua"),
    ("JDG", "Judg", "Judges"), ("RUT", "Ruth", "Ruth"), ("1SA", "1Sam", "1 Samuel"),
    ("2SA", "2Sam", "2 Samuel"), ("1KI", "1Kgs", "1 Kings"), ("2KI", "2Kgs", "2 Kings"),
    ("1CH", "1Chr", "1 Chronicles"), ("2CH", "2Chr", "2 Chronicles"), ("EZR", "Ezra", "Ezra"),
    ("NEH", "Neh", "Nehemiah"), ("EST", "Esth", "Esther"), ("JOB", "Job", "Job"),
    ("PSA", "Ps", "Psalms"), ("PRO", "Prov", "Proverbs"), ("ECC", "Eccl", "Ecclesiastes"),
    ("SNG", "Song", "Song of Solomon"), ("ISA", "Isa", "Isaiah"), ("JER", "Jer", "Jeremiah"),
    ("LAM", "Lam", "Lamentations"), ("EZK", "Ezek", "Ezekiel"), ("DAN", "Dan", "Daniel"),
    ("HOS", "Hos", "Hosea"), ("JOL", "Joel", "Joel"), ("AMO", "Amos", "Amos"),
    ("OBA", "Obad", "Obadiah"), ("JON", "Jonah", "Jonah"), ("MIC", "Mic", "Micah"),
    ("NAM", "Nah", "Nahum"), ("HAB", "Hab", "Habakkuk"), ("ZEP", "Zeph", "Zephaniah"),
    ("HAG", "Hag", "Haggai"), ("ZEC", "Zech", "Zechariah"), ("MAL", "Mal", "Malachi"),
    ("MAT", "Matt", "Matthew"), ("MRK", "Mark", "Mark"), ("LUK", "Luke", "Luke"),
    ("JHN", "John", "John"), ("ACT", "Acts", "Acts"), ("ROM", "Rom", "Romans"),
    ("1CO", "1Cor", "1 Corinthians"), ("2CO", "2Cor", "2 Corinthians"), ("GAL", "Gal", "Galatians"),
    ("EPH", "Eph", "Ephesians"), ("PHP", "Phil", "Philippians"), ("COL", "Col", "Colossians"),
    ("1TH", "1Thess", "1 Thessalonians"), ("2TH", "2Thess", "2 Thessalonians"),
    ("1TI", "1Tim", "1 Timothy"), ("2TI", "2Tim", "2 Timothy"), ("TIT", "Titus", "Titus"),
    ("PHM", "Phlm", "Philemon"), ("HEB", "Heb", "Hebrews"), ("JAS", "Jas", "James"),
    ("1PE", "1Pet", "1 Peter"), ("2PE", "2Pet", "2 Peter"), ("1JN", "1John", "1 John"),
    ("2JN", "2John", "2 John"), ("3JN", "3John", "3 John"), ("JUD", "Jude", "Jude"),
    ("REV", "Rev", "Revelation"),
]
USFM_IDX = {u: i + 1 for i, (u, _, _) in enumerate(BOOKS)}
OSIS_IDX = {o: i + 1 for i, (_, o, _) in enumerate(BOOKS)}


def vid(b, c, v):
    """Pack a verse reference into one integer: BBCCCVVV."""
    return b * 1_000_000 + c * 1000 + v


# ---------------------------------------------------------------- Bibles
NOTE_RE = re.compile(r"\\(f|fe|x)\s.*?\\\1\*", re.S)
STRONG_RE = re.compile(r'\\\+?w\s+([^|\\]*?)\|[^\\]*?strong="([HG])0*(\d+)[a-z]?"[^\\]*?\\\+?w\*')
PLAIN_W_RE = re.compile(r"\\\+?w\s+([^|\\]*?)(\|[^\\]*?)?\\\+?w\*")


def clean_verse(text, keep_strongs):
    text = NOTE_RE.sub("", text)
    if keep_strongs:
        text = STRONG_RE.sub(lambda m: f"{m.group(1)}{{{m.group(2)}{m.group(3)}}}", text)
    text = PLAIN_W_RE.sub(lambda m: m.group(1), text)
    text = re.sub(r"\\\+?add\*?", lambda m: "]" if m.group(0).endswith("*") else "[", text)
    text = re.sub(r"\\\+?wj\*", "›", text)
    text = re.sub(r"\\\+?wj\b", "‹", text)
    text = re.sub(r"\\\+?[a-z]+[0-9]*\*?", " ", text)  # any other marker
    text = re.sub(r"\[\s*\]", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"‹+", "‹", text)
    text = re.sub(r"›+", "›", text)
    text = re.sub(r"›\s*‹", " ", text)
    text = re.sub(r"‹\s*›", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([,.;:!?])", r"\1", text)
    text = text.replace("[ ", "[").replace(" ]", "]").replace("‹ ", "‹").replace(" ›", "›")
    return text


def parse_usfm_dir(folder, keep_strongs):
    verses = []
    for f in sorted(folder.glob("*.usfm")):
        src = f.read_text(encoding="utf-8-sig")
        m = re.search(r"\\id\s+(\w+)", src)
        if not m or m.group(1) not in USFM_IDX:
            continue
        b = USFM_IDX[m.group(1)]
        ch = 0
        # split into tokens at \c and \v markers
        for part in re.split(r"(?=\\c\s+\d+)|(?=\\v\s+\d+)", src):
            mc = re.match(r"\\c\s+(\d+)", part)
            if mc:
                ch = int(mc.group(1))
                continue
            mv = re.match(r"\\v\s+(\d+)(?:-\d+)?\s*(.*)", part, re.S)
            if mv and ch:
                body = mv.group(2)
                # drop section headings that trail the verse
                body = re.split(r"\\(?:s\d?|ms\d?|mr|d|cl|r)\s", body)[0]
                t = clean_verse(body, keep_strongs)
                if t:
                    verses.append([vid(b, ch, int(mv.group(1))), t])
    return verses


BIBLES = [  # (abbr, name, folder in data-raw, keep Strong's numbers, language)
    ("KJV", "King James Version (1769)", "kjv", True, "en"),
    ("RV1909", "Reina-Valera 1909", "rv1909", True, "es"),
    ("BES", "La Biblia en Español Sencillo", "bes", False, "es"),
    ("BLM", "Biblia Libre para el Mundo", "blm", False, "es"),
    ("ASV", "American Standard Version (1901)", "asv", False, "en"),
    ("WEB", "World English Bible", "web", False, "en"),
    ("GNV", "Geneva Bible (1599)", "gnv", False, "en"),
    ("YLT", "Young's Literal Translation (1898)", "ylt", False, "en"),
    ("DBY", "Darby Translation (1890)", "dby", False, "en"),
    ("DRA", "Douay-Rheims (1899)", "dra", False, "en"),
]


def build_bibles():
    meta = []
    for abbr, name, folder, strongs, lang in BIBLES:
        verses = parse_usfm_dir(RAW / folder, strongs)
        books = sorted({v[0] // 1_000_000 for v in verses})
        assert len(books) == 66, (abbr, len(books))
        write(f"bible-{abbr.lower()}.json", {"abbr": abbr, "name": name, "strongs": strongs, "verses": verses})
        meta.append({"abbr": abbr, "name": name, "strongs": strongs, "lang": lang, "file": f"bible-{abbr.lower()}.json"})
        print(f"  {abbr}: {len(verses)} verses")
    return meta


# ---------------------------------------------------------------- Strong's
def build_strongs():
    out = {}
    for lang, fname in (("G", "82fe1f_strongs-greek-dictionary.js"), ("H", "7c48c3_strongs-hebrew-dictionary.js")):
        src = (RAW / fname).read_text(encoding="utf-8")
        body = src[src.index("{"): src.rindex("}") + 1]
        data = json.loads(body)
        for key, e in data.items():
            num = lang + str(int(re.sub(r"\D", "", key)))
            out[num] = {
                "lemma": e.get("lemma", ""),
                "xlit": e.get("xlit") or e.get("translit", ""),
                "pron": e.get("pron", ""),
                "derivation": e.get("derivation", ""),
                "def": e.get("strongs_def", ""),
                "kjv": e.get("kjv_def", ""),
            }
    write("strongs.json", out)
    print(f"  Strong's: {len(out)} entries")


# ---------------------------------------------------------------- Cross references
def osis_ref(s):
    m = re.match(r"(\w+)\.(\d+)\.(\d+)", s)
    if not m or m.group(1) not in OSIS_IDX:
        return None
    return vid(OSIS_IDX[m.group(1)], int(m.group(2)), int(m.group(3)))


def build_xrefs():
    xrefs = {}
    with open(RAW / "xref" / "cross_references.txt", encoding="utf-8") as fh:
        next(fh)
        for line in fh:
            frm, to, votes = line.rstrip("\n").split("\t")
            if int(votes) < 1:
                continue
            a = osis_ref(frm)
            parts = to.split("-")
            b = osis_ref(parts[0])
            e = osis_ref(parts[1]) if len(parts) > 1 else b
            if a and b:
                xrefs.setdefault(a, []).append((int(votes), b, e or b))
    out = {}
    for a, lst in xrefs.items():
        lst.sort(key=lambda t: -t[0])
        out[str(a)] = [[b, e] if e != b else [b] for _, b, e in lst[:40]]
    write("xrefs.json", out)
    print(f"  Cross-refs: {sum(len(v) for v in out.values())} links on {len(out)} verses")


# ---------------------------------------------------------------- ThML helpers
def thml_to_html(fragment):
    """Reduce CCEL ThML to a tiny safe HTML subset; scripture links become
    <a data-ref="BBCCCVVV">."""
    def ref(m):
        parsed = m.group(1).split("|")
        inner = m.group(2)
        try:
            b = OSIS_IDX[parsed[1]]
            v = vid(b, int(parsed[2]), max(int(parsed[3]), 1))
            return f'<a data-ref="{v}">{inner}</a>'
        except (KeyError, ValueError, IndexError):
            return inner
    s = re.sub(r"<note\b.*?</note>", "", fragment, flags=re.S)
    s = re.sub(r'<scripRef[^>]*?parsed="([^"]*)"[^>]*>(.*?)</scripRef>', ref, s, flags=re.S)
    s = re.sub(r"<scripRef[^>]*>(.*?)</scripRef>", r"\1", s, flags=re.S)
    s = re.sub(r"<(/?)(p|b|i|em|strong|br)\b[^>]*?(/?)>", lambda m: f"<{m.group(1)}{m.group(2)}{m.group(3)}>", s)
    s = re.sub(r"<(?!/?(?:p|b|i|em|strong|br|a)\b)[^>]+>", "", s)
    s = re.sub(r'<a (?!data-ref)[^>]*>', "", s)
    s = re.sub(r"<p>\s*</p>", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def verse_counts():
    """{book: [verses in chapter 1, 2, ...]} from the KJV."""
    counts = {}
    for vid_, _ in json.loads((OUT / "bible-kjv.json").read_text(encoding="utf-8"))["verses"]:
        b, c, v = vid_ // 1_000_000, (vid_ // 1000) % 1000, vid_ % 1000
        lst = counts.setdefault(b, [])
        while len(lst) < c:
            lst.append(0)
        lst[c - 1] = max(lst[c - 1], v)
    return counts


def build_commentaries():
    import build_commentaries as bc
    ctx = sys.modules[__name__]
    metas = []

    # Matthew Henry's Concise
    cb = bc.CommentaryBuilder(ctx, "MHCC", "Matthew Henry's Concise Commentary", "Matthew Henry", 1706)
    src = (RAW / "5508b1_mhcc.xml").read_text(encoding="utf-8")
    bc.parse_ccel_markers(cb, src)
    bc.chapter_fallback(cb, src)
    metas.append(cb.finish())

    # John Calvin, Commentaries (45 volumes, Calvin Translation Society)
    cb = bc.CommentaryBuilder(ctx, "CALVIN", "Calvin's Commentaries", "John Calvin", 1555)
    for f in sorted((RAW / "calvin").glob("calcom*.xml")):
        bc.parse_ccel_markers(cb, f.read_text(encoding="utf-8", errors="replace"), share_empty=True)
    metas.append(cb.finish())

    # (J. C. Ryle is provided by the clean catalogue module ryle-commentaries-2, not built in)
    return metas


def build_easton():
    src = (RAW / "2c0b2d_ebd2.xml").read_text(encoding="utf-8")
    entries = []
    for m in re.finditer(r"<term[^>]*>(.*?)</term>\s*<def[^>]*>(.*?)</def>", src, re.S):
        term = html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip()
        if term:
            entries.append([term, thml_to_html(m.group(2))])
    write("dict-easton.json", {"abbr": "EBD", "name": "Easton's Bible Dictionary (1897)", "entries": entries})
    print(f"  Easton: {len(entries)} entries")


def write(name, obj):
    (OUT / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

def build_devotional():
    """Spurgeon, Morning and Evening (CCEL): {"MM-DD-am|pm": {title, ref, quote, html}}."""
    src = (RAW / "morneve.xml").read_text(encoding="utf-8")
    out = {}
    for m in re.finditer(r'<div2 title="([^"]+)"[^>]*id="d(\d\d)(\d\d)(am|pm)">(.*?)</div2>', src, re.S):
        title, mm, dd, ampm, body = m.groups()
        quote = re.search(r'<p class="passage"[^>]*>(.*?)</p>', body, re.S)
        ref = re.search(r'<scripCom[^>]*parsed="\|(\w+)\|(\d+)\|(\d+)\|', body)
        rid = vid(OSIS_IDX[ref.group(1)], int(ref.group(2)), max(1, int(ref.group(3)))) if ref and ref.group(1) in OSIS_IDX else 0
        paras = re.findall(r'<p class="normal"[^>]*>(.*?)</p>', body, re.S)
        out[f"{mm}-{dd}-{ampm}"] = {
            "title": title,
            "ref": rid,
            "quote": html.unescape(re.sub(r"<[^>]+>", "", quote.group(1))).strip() if quote else "",
            "html": "".join(f"<p>{thml_to_html(x)}</p>" for x in paras),
        }
    write("devotional-morneve.json", out)
    print(f"  Morning and Evening: {len(out)} readings")


def build_hymns():
    """Watts' Psalms and Hymns + Olney Hymns (CCEL), each anchored to its Scripture text."""
    out = []
    for fname, coll, default_author in (("watts.xml", "Watts, Psalms and Hymns", "Isaac Watts"),
                                        ("olney.xml", "Olney Hymns", "John Newton")):
        src = (RAW / fname).read_text(encoding="utf-8")
        for m in re.finditer(r'<div3 [^>]*title="([^"]+)"[^>]*>(.*?)</div3>', src, re.S):
            title, body = m.groups()
            h = re.search(r"<hymn\b(.*?)>(.*?)</hymn>", body, re.S)
            if not h:
                continue
            attrs, hb = h.groups()
            ref = re.search(r'parsed="\|(\w+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)"', hb)
            start = end = 0
            if ref and ref.group(1) in OSIS_IDX:
                b = OSIS_IDX[ref.group(1)]
                c, v, c2, v2 = (int(x) for x in ref.groups()[1:])
                start = vid(b, c, max(v, 1))
                end = vid(b, c2, v2) if c2 else (vid(b, c, 999) if v == 0 else start)
            else:
                ps = re.match(r"Psalm (\d+)", title)
                if ps:
                    start, end = vid(19, int(ps.group(1)), 1), vid(19, int(ps.group(1)), 999)
            if not start:
                continue
            author = re.search(r"<author[^>]*>([^<]+)</author>", hb)
            author = author.group(1).strip() if author else default_author
            meter = re.search(r"<meter[^>]*>([^<]*)</meter>", hb)
            arg = re.search(r"<argument[^>]*>(.*?)</argument>", hb, re.S)
            arg = re.sub(r"\s+", " ", html.unescape(re.sub(r"<scripRef.*?</scripRef>|<[^>]+>", "", arg.group(1)))).strip() if arg else ""
            verses = [[re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", l))).strip()
                       for l in re.findall(r"<l\b[^>]*>(.*?)</l>", vb, re.S)]
                      for vb in re.findall(r"<verse\b[^>]*>(.*?)</verse>", hb, re.S)]
            verses = [v for v in verses if any(v)]
            if not verses:
                continue
            out.append({"collection": coll, "title": html.unescape(re.sub(r"\s+", " ", title)).strip(), "author": author,
                        "meter": (meter.group(1).strip() if meter else ""), "argument": arg,
                        "start": start, "end": max(end, start), "verses": verses})
    write("hymns.json", out)
    print(f"  Hymns: {len(out)}")


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    print("Building Rust-Sword data ...")
    for old in OUT.glob("comm-*.json"):
        old.unlink()
    bibles = build_bibles()
    build_strongs()
    build_xrefs()
    commentaries = build_commentaries()
    build_easton()
    build_devotional()
    build_hymns()
    books = [{"id": i + 1, "osis": o, "usfm": u, "name": n} for i, (u, o, n) in enumerate(BOOKS)]
    write("manifest.json", {
        "books": books,
        "bibles": bibles + [b for b in [  # added by tools/build_spanish_bibles.py
            {"abbr": "RV1865", "name": "Reina-Valera (1865)", "strongs": False, "lang": "es", "file": "bible-rv1865.json"},
            {"abbr": "RV1858", "name": "Reina-Valera Nuevo Testamento (1858)", "strongs": False, "lang": "es", "file": "bible-rv1858.json"},
            {"abbr": "BLL", "name": "Santa Biblia Libre Latinoamericana", "strongs": False, "lang": "es", "file": "bible-bll.json"}] if (OUT / b["file"]).exists()]
            + [b for b in [  # added by tools/build_more_bibles.py
            {"abbr": a, "name": n, "strongs": False, "lang": "en", "file": f"bible-{a.lower()}.json"} for a, n in [
                ("RV", "Revised Version (1885)"), ("WBS", "Noah Webster's Bible (1833)"), ("JPS", "Jewish Publication Society Old Testament (1917)"),
                ("LXXE", "Brenton's English Septuagint (1851)"), ("BBE", "Bible in Basic English (1949/1964)"),
                ("WNT", "Weymouth New Testament (1912)"), ("MURD", "Murdock's New Testament from the Syriac Peshitta (1852)")]] if (OUT / b["file"]).exists()],
        "commentaries": commentaries,
        "dictionaries": [{"abbr": "EBD", "name": "Easton's Bible Dictionary (1897)", "file": "dict-easton.json"}] + [d for d in [
            {"abbr": "SBD", "name": "Smith's Bible Dictionary (1863)", "file": "dict-smith.json"},
            {"abbr": "ISBE", "name": "International Standard Bible Encyclopedia (1915)", "file": "dict-isbe.json"},
            {"abbr": "HBN", "name": "Hitchcock's Bible Names (1869)", "file": "dict-hitchcock.json"},
            {"abbr": "ATS", "name": "American Tract Society Bible Dictionary (1859)", "file": "dict-ats.json"},
            {"abbr": "W1828", "name": "Webster's Dictionary of the English Language (1828)", "file": "dict-webster1828.json"},
            # tools/modules/translate_library_es.py
            {"abbr": "EBD-ES", "name": "Diccionario bíblico de Easton (1897, traducción automática)", "file": "dict-easton-es.json", "lang": "es"}] if (OUT / d["file"]).exists()],  # tools/build_dicts.py
        "lexicon": "strongs.json",
        "devotional": "devotional-morneve.json",
        "hymns": "hymns.json",
        "xrefs": "xrefs.json",
    })
    total = sum(f.stat().st_size for f in OUT.glob("*.json"))
    for f in sorted(OUT.glob("*.json")):
        if not f.name.startswith("comm-"):
            print(f"  {f.name:22s} {f.stat().st_size/1e6:6.2f} MB")
    print(f"  total data {total/1e6:.1f} MB")

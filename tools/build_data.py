"""Convert the downloaded public-domain sources in data-raw/ into the compact
JSON files Rust-Sword loads at runtime (written to data/).

Run:  python -I tools/build_data.py

Verse markup used in bible files (parsed by rsword-core):
    word{G976}   Strong's number attached to the preceding word
    [word]       translator-supplied word (italics in the KJV)
    ‹ ... ›      words of Christ (red letter)
"""
import gzip, html, json, re, sys, zipfile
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


BIBLES = [
    ("KJV", "King James Version (1769)", "kjv", True),
    ("ASV", "American Standard Version (1901)", "asv", False),
    ("WEB", "World English Bible", "web", False),
]


def build_bibles():
    meta = []
    for abbr, name, folder, strongs in BIBLES:
        verses = parse_usfm_dir(RAW / folder, strongs)
        books = sorted({v[0] // 1_000_000 for v in verses})
        assert len(books) == 66, (abbr, len(books))
        write(f"bible-{abbr.lower()}.json", {"abbr": abbr, "name": name, "strongs": strongs, "verses": verses})
        meta.append({"abbr": abbr, "name": name, "strongs": strongs, "file": f"bible-{abbr.lower()}.json"})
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
    s = re.sub(r'<scripRef[^>]*?parsed="([^"]*)"[^>]*>(.*?)</scripRef>', ref, fragment, flags=re.S)
    s = re.sub(r"<scripRef[^>]*>(.*?)</scripRef>", r"\1", s, flags=re.S)
    s = re.sub(r"<(/?)(p|b|i|em|strong|br)\b[^>]*?(/?)>", lambda m: f"<{m.group(1)}{m.group(2)}{m.group(3)}>", s)
    s = re.sub(r"<(?!/?(?:p|b|i|em|strong|br|a)\b)[^>]+>", "", s)
    s = re.sub(r'<a (?!data-ref)[^>]*>', "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def build_mhcc():
    src = (RAW / "5508b1_mhcc.xml").read_text(encoding="utf-8")
    out = {}
    count = 0
    # Each <scripCom/> marker owns the text up to the next marker or the next
    # chapter/book division. Most books mark verse ranges; a few (e.g.
    # Ecclesiastes) mark whole chapters (verse = 0).
    markers = list(re.finditer(r'<scripCom[^>]*parsed="\|(\w+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)"[^>]*/>', src))
    for i, m in enumerate(markers):
        book, c, v, c2, v2 = m.groups()
        if book not in OSIS_IDX:
            continue
        stop = markers[i + 1].start() if i + 1 < len(markers) else len(src)
        nxt_div = re.compile(r"<div[12]\b").search(src, m.end(), stop)
        body = src[m.end(): nxt_div.start() if nxt_div else stop]
        b = OSIS_IDX[book]
        c, v, c2, v2 = int(c), int(v), int(c2), int(v2)
        start = vid(b, c, max(v, 1))
        # parsed = |Book|c|v|endC|endV  (endC/endV are 0 for a single verse)
        if v == 0:
            end = vid(b, c, 999)
        elif c2:
            end = vid(b, c2, v2 or 999)
        else:
            end = start
        end = max(end, start)
        body = re.sub(r"<h[23].*?</h[23]>", "", body, flags=re.S)
        body = re.sub(r"<table.*?</table>", "", body, flags=re.S)
        text = thml_to_html(body)
        if not re.sub(r"<[^>]+>", "", text).strip():
            continue
        for ch in range(c, (end // 1000) % 1000 + 1):
            out.setdefault(str(b * 1000 + ch), []).append([start, end, text])
        count += 1
    # Fallback: chapters whose comment carries no <scripCom> marker at all
    # (e.g. Psalm 23) -> take the whole chapter division.
    names = {re.sub(r"\W", "", n).lower(): i + 1 for i, (_, _, n) in enumerate(BOOKS)}
    names.update({"psalm": 19, "songofsongs": 22, "canticles": 22})
    div1s = list(re.finditer(r'<div1 title="([^"]*)"', src))
    for j, d1 in enumerate(div1s):
        b = names.get(re.sub(r"\W", "", d1.group(1)).lower())
        if not b:
            continue
        stop1 = div1s[j + 1].start() if j + 1 < len(div1s) else len(src)
        div2s = list(re.finditer(r'<div2 title="Chapter (\d+)"', src[d1.start():stop1]))
        for k, d2 in enumerate(div2s):
            ch = int(d2.group(1))
            if str(b * 1000 + ch) in out:
                continue
            a = d1.start() + d2.end()
            z = d1.start() + div2s[k + 1].start() if k + 1 < len(div2s) else stop1
            body = src[a:z]
            body = re.sub(r"<h[23].*?</h[23]>", "", body, flags=re.S)
            body = re.sub(r"<table.*?</table>", "", body, flags=re.S)
            text = thml_to_html(body[body.find(">") + 1:])
            if re.sub(r"<[^>]+>", "", text).strip():
                out[str(b * 1000 + ch)] = [[vid(b, ch, 1), vid(b, ch, 999), text]]
                count += 1
    write("comm-mhcc.json", {"abbr": "MHCC", "name": "Matthew Henry's Concise Commentary", "chapters": out})
    print(f"  MHCC: {count} sections")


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


if __name__ == "__main__":
    print("Building Rust-Sword data ...")
    bibles = build_bibles()
    build_strongs()
    build_xrefs()
    build_mhcc()
    build_easton()
    books = [{"id": i + 1, "osis": o, "usfm": u, "name": n} for i, (u, o, n) in enumerate(BOOKS)]
    write("manifest.json", {
        "books": books,
        "bibles": bibles,
        "commentaries": [{"abbr": "MHCC", "name": "Matthew Henry's Concise Commentary", "file": "comm-mhcc.json"}],
        "dictionaries": [{"abbr": "EBD", "name": "Easton's Bible Dictionary (1897)", "file": "dict-easton.json"}],
        "lexicon": "strongs.json",
        "xrefs": "xrefs.json",
    })
    for f in sorted(OUT.glob("*.json")):
        print(f"  {f.name:22s} {f.stat().st_size/1e6:6.2f} MB")

"""Export public-domain books from logos-research/library.db as pre-indexed
Rust-Sword commentary modules.

    python tools/modules/export_modules.py pilot            # a few books, report only
    python tools/modules/export_modules.py build [--only id]  # write modules + registry

Two kinds of module:
  verse  expository commentaries. Text is cut into sections at verse anchors
         ("VERSES 12-14", "Ver. 6.", printed Bible lines "9 Will ye steal…",
         "CHAPTER III", "PSALM XXIII"), each anchor confirmed by matching the
         words that follow against the KJV text of that verse.
  refs   sermons and treatises. Each Bible reference becomes an excerpt anchored
         to that verse; a reference that opens a sermon gives a longer excerpt.

Only books with kind = 'full' (public domain) are read; excerpts of
copyrighted books are never exported.
"""
import gzip
import html
import json
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DB = Path(r"C:\Users\rdpuser\ClaudeProject\logos-research\library.db")
OUT = ROOT.parent / "rust-sword-modules"
sys.path.insert(0, str(ROOT.parent / "logos-research"))
import bibleref  # noqa: E402  (the reference finder library.db was built with)

BOOK_NAMES = [b[0] for b in bibleref.BOOKS]

# ------------------------------------------------------------------ KJV
def load_kjv():
    data = json.loads((ROOT / "data" / "bible-kjv.json").read_text(encoding="utf-8"))
    verses, counts = {}, defaultdict(dict)
    for vid, t in data["verses"]:
        t = re.sub(r"\{[^}]*\}|[\[\]‹›¶]", "", t)
        b, c, v = vid // 1_000_000, vid // 1000 % 1000, vid % 1000
        verses[(b, c, v)] = set(words(t))
        counts[b][c] = max(counts[b].get(c, 0), v)
    return verses, counts


STOP = set("the and of to in that a i is he it for unto his be shall with not they but all thou thy thee them which was my me as are have this ye him by from".split())


def words(t):
    return [w for w in re.findall(r"[a-z]+", t.lower().replace("’", "'")) if w not in STOP and len(w) > 2]


def overlap(after, verse_words):
    """Share of the first content words after an anchor that occur in the verse."""
    w = words(after[:160])[:8]
    if len(w) < 3 or not verse_words:
        return 0.0
    return sum(x in verse_words for x in w) / len(w)


ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100}


def num(s):
    if s.isdigit():
        return int(s)
    total, prev = 0, 0
    for ch in reversed(s.upper()):
        v = ROMAN.get(ch, 0)
        total = total - v if v < prev else total + v
        prev = max(prev, v)
    return total


def vid(b, c, v):
    return b * 1_000_000 + c * 1000 + v


# ------------------------------------------------------------------ anchors
BREAK = r"(?:^|(?<=[.!?:;”\"’)\]—])\s+)"
VERSE_MARK = re.compile(BREAK + r"(VERSES?|Verses?|VER\.|Ver\.|Vers\.|VERS\.|V\.)\s*(\d{1,3})(?:\s*[-–—,&]\s*(\d{1,3}))?\s*[.:—–\-]*\s*")
# upper-case headings ("CHAPTER 3 VERSES 7–11") are reliable anywhere
STRONG_MARK = re.compile(r"\bVERSES?\s+(\d{1,3})(?:\s*[-–—,&]\s*(\d{1,3}))?\b")
PRINTED = re.compile(BREAK + r"(\d{1,3})\.?\s+(?=[A-Z“\"‘])")
CHAPTER = re.compile(r"\b(CHAPTER|CHAP\.|PSALM|PSALMS?)\s+([IVXLC]+|\d{1,3})\b\.?")
FULLREF = re.compile(BREAK + r"(" + "|".join(re.escape(n) for n in sorted(bibleref.NAME, key=len, reverse=True)) + r")\.?\s+(\d{1,3})[:.](\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\.?\s*", re.I)


def find_anchors(text, targets, kjv, counts, start=None):
    """Walk the text and return accepted anchors [(pos, book, ch, v1, v2, strength)]."""
    cands = []
    for m in CHAPTER.finditer(text):
        cands.append((m.start(), "chap", num(m.group(2)), None, None, m.end(), m.group(1)))
    for m in VERSE_MARK.finditer(text):
        strong = m.group(1).isupper() and m.group(1).startswith("VERS")
        cands.append((m.start(1), "mark", None, int(m.group(2)), int(m.group(3)) if m.group(3) else None, m.end(), strong))
    for m in STRONG_MARK.finditer(text):
        cands.append((m.start(), "mark", None, int(m.group(1)), int(m.group(2)) if m.group(2) else None, m.end(), True))
    for m in PRINTED.finditer(text):
        cands.append((m.start(1), "printed", None, int(m.group(1)), None, m.end(), False))
    for m in FULLREF.finditer(text):
        b = bibleref._book(m.group(1))
        if b and b[0] in targets:
            cands.append((m.start(1), "ref", (b[0], int(m.group(2))), int(m.group(3)), int(m.group(4)) if m.group(4) else None, m.end(), False))
    cands.sort(key=lambda c: c[0])
    # the same heading can match twice (STRONG_MARK and VERSE_MARK)
    dedup, last = [], -10
    for cnd in cands:
        if cnd[1] == "mark" and abs(cnd[0] - last) < 3:
            continue
        if cnd[1] == "mark":
            last = cnd[0]
        dedup.append(cnd)
    cands = dedup

    book, ch, verse = start or (targets[0], 1, 0)
    out = []
    for pos, kind, a, v1, v2, end, extra in cands:
        after = text[end:end + 200]
        if kind == "chap":
            n = a
            label = extra.upper()
            if label.startswith("PSALM"):
                if book != 19 or n < 1 or n > 150:
                    continue
            if n < 1:
                continue
            nb = book
            if n not in counts[nb]:
                continue
            # a new chapter must move forward (allow the next book of a multi-book volume)
            if n > ch or (n == 1 and ch > 1 and len(targets) > 1):
                if n == 1 and ch > 1 and len(targets) > 1:
                    i = targets.index(book) if book in targets else -1
                    if 0 <= i < len(targets) - 1:
                        nb = targets[i + 1]
                book, ch, verse = nb, n, 0
                out.append((pos, book, ch, 0, 0, "chap"))
            continue
        if kind == "ref":
            (rb, rc) = a
            if (rb, rc, v1) <= (book, ch, verse) or (rb == book and rc > ch + 2):
                continue  # never backwards (digressions cite earlier verses)
            vw = kjv.get((rb, rc, v1))
            if overlap(after, vw) >= 0.4 or after.lstrip()[:1] in "“\"‘":
                book, ch, verse = rb, rc, v1
                out.append((pos, book, ch, v1, v2 or v1, "ref"))
            continue
        # verse markers and printed verses: try this chapter, then the next one
        best = None
        for c in (ch, ch + 1) if ch else (1,):
            if c not in counts[book] or v1 > counts[book][c]:
                continue
            if c == ch and v1 < verse:
                continue  # never go backwards
            if c == ch + 1 and v1 > 3:
                continue  # a chapter change starts near verse 1
            score = overlap(after, kjv.get((book, c, v1)))
            if kind == "mark" and extra and c == ch:
                score = max(score, 0.9)  # "VERSES 12-14" headings are reliable
            if best is None or score > best[0]:
                best = (score, c)
        if not best:
            continue
        need = 0.5 if kind == "printed" else 0.34
        if best[0] >= need:
            ch, verse = best[1], v1
            out.append((pos, book, ch, v1, v2 or v1, kind))
    return out


# ------------------------------------------------------------------ text -> html
REF_LINK = bibleref.REF


def to_html(text):
    """Escape, link Bible references, and break into readable paragraphs."""
    t = text.strip()
    pieces, last = [], 0
    for m in REF_LINK.finditer(t):
        b = bibleref._book(m.group(1))
        if not b or (m.group(3) is None and not b[1]):
            continue
        ch, v = int(m.group(2)), int(m.group(3) or 1)
        pieces.append(html.escape(t[last:m.start()]))
        pieces.append(f'<a data-ref="{vid(b[0], ch, v)}">{html.escape(m.group(0))}</a>')
        last = m.end()
    pieces.append(html.escape(t[last:]))
    s = "".join(pieces)
    # paragraphs: before numbered heads ("1.", "[2.]", "Obs. IV.") and every ~900 chars
    s = re.sub(r"\s+(?=(?:\[\d+\.\]|\(\d+\.\)|Obs\. [IVXL]+\.|[1-9]\d?\. [A-Z]))", "\n\n", s)
    out = []
    for para in s.split("\n\n"):
        while len(para) > 1400:
            cut = para.rfind(". ", 600, 1100)
            if cut < 0:
                break
            out.append(para[:cut + 1])
            para = para[cut + 2:]
        out.append(para)
    return "".join(f"<p>{p.strip()}</p>" for p in out if p.strip())


# ------------------------------------------------------------------ library access
def db():
    return sqlite3.connect(f"file:{DB}?mode=ro", uri=True)


def book_pages(c, bid):
    return c.execute("select rowid, page, text from pages where book_id=? order by rowid", (bid,)).fetchall()


def ref_profile(c, bid):
    """Counter of Bible books referenced in a volume."""
    return Counter(b for (b,) in c.execute(
        "select r.book from refs r join pages_content p on p.id = r.page_rowid where p.c2 = ?", (bid,)))


def title_books(title):
    found = []
    for m in bibleref.REF.finditer(title + " 1:1"):
        pass
    t = title.lower()
    for i, name in enumerate(BOOK_NAMES):
        n = name.lower()
        variants = {n, n.replace("song of songs", "solomon’s song"), n.replace("psalms", "psalm")}
        if i + 1 == 22:
            variants |= {"canticles", "song of solomon", "solomon’s song", "solomon's song"}
        if i + 1 == 19:
            variants |= {"psalms", "psalter", "treasury of david"}
        for v in variants:
            if re.search(r"(?<![\w])" + re.escape(v) + r"(?![\w])", t):
                found.append(i + 1)
                break
    # "Minor Prophets" etc.
    if "minor prophets" in t or "twelve prophets" in t:
        found += list(range(28, 40))
    if "four gospels" in t or "gospels" in t and "harmony" in t:
        found += [40, 41, 42, 43]
    # drop sub-matches like John inside 1 John
    return sorted(set(found))


def targets_for(c, bid, title):
    prof = ref_profile(c, bid)
    total = sum(prof.values()) or 1
    tb = title_books(title)
    if tb:
        # a commentary rarely writes out its own book ("ver. 5"), so trust the title
        return tb, 1.0
    if prof:
        b, n = prof.most_common(1)[0]
        return [b], n / total
    return [], 0.0


# ------------------------------------------------------------------ verse modules
def short_title(title):
    t = re.sub(r"\s*\(.*?\)\s*", " ", title)
    t = re.sub(r"^(An|A|The)\s+", "", t)
    t = t.replace("Exposition of the Epistle to the ", "").replace("Commentary on the ", "")
    return t.strip()


def export_verse_volume(c, bid, kjv, counts, report):
    title, author, npages = c.execute("select title, authors, npages from books where id=?", (bid,)).fetchone()
    targets, share = targets_for(c, bid, title)
    if not targets or share < 0.25:
        report.append(f"  SKIP {bid} {title[:60]} (not a Bible commentary: share {share:.2f})")
        return [], 0.0
    pages = book_pages(c, bid)
    # one text with page offsets
    text, offs = [], []
    pos = 0
    for rowid, page, t in pages:
        t = re.sub(r"\s+", " ", re.sub(r"(?m)^#+\s*", "", t or "")).strip()
        offs.append((pos, page))
        text.append(t)
        pos += len(t) + 1
    full = " ".join(text)
    anchors = find_anchors(full, targets, kjv, counts)
    verse_anchors = [a for a in anchors if a[5] != "chap"]

    def page_at(p):
        lo = 0
        for o, pg in offs:
            if o > p:
                break
            lo = pg
        return lo

    stitle = short_title(title)
    secs = []
    # sections between consecutive anchors; tiny ones (several printed verses
    # before one comment) merge into the following section
    pending_start = None
    for i, (p, b, ch, v1, v2, kind) in enumerate(anchors):
        nxt = anchors[i + 1][0] if i + 1 < len(anchors) else len(full)
        body = full[p:nxt]
        if kind == "chap":
            if len(body) > 600:  # chapter introduction / argument
                secs.append([vid(b, ch, 1), vid(b, ch, 999), to_html(body), f"{stitle}, p. {page_at(p)}"])
            continue
        start = pending_start or vid(b, ch, v1)
        if len(body) < 250 and i + 1 < len(anchors) and anchors[i + 1][5] != "chap":
            pending_start = start
            continue
        pending_start = None
        end_v = max(v2, v1)
        if i + 1 < len(anchors):
            nb, nc, nv = anchors[i + 1][1], anchors[i + 1][2], anchors[i + 1][3]
            if (nb, nc) == (b, ch) and nv - 1 > end_v:
                end_v = nv - 1
        end = max(vid(b, ch, min(end_v, counts[b].get(ch, end_v))), start)
        p0, p1 = page_at(p), page_at(nxt - 1)
        secs.append([start, end, to_html(body), f"{stitle}, p. {p0}" + (f"–{p1}" if p1 != p0 else "")])
    covered = (len(full) - (anchors[0][0] if anchors else len(full))) / max(1, len(full))
    # long expositions (Owen) have few anchors per page; what matters is that
    # anchors exist throughout the volume and walk forward through the book
    density = len(verse_anchors) / max(1, npages)
    conf = round(min(1.0, covered) * min(1.0, density * 25), 2)
    report.append(f"  {bid} {title[:60]}: targets {targets} share {share:.2f}, {len(verse_anchors)} verse anchors "
                  f"({Counter(a[5] for a in anchors)}), {len(secs)} sections, coverage {covered:.2f}, confidence {conf}")
    return secs, conf


# ------------------------------------------------------------------ refs modules
SERMON_HINT = re.compile(r"\b(SERMON|Sermon|DISCOURSE|LECTURE|Text\.|TEXT)\b")


def export_refs_volume(c, bid, report, per_page_cap=20):
    title, npages = c.execute("select title, npages from books where id=?", (bid,)).fetchone()
    stitle = short_title(title)
    secs = []
    for rowid, page, t in book_pages(c, bid):
        t = re.sub(r"\s+", " ", re.sub(r"(?m)^#+\s*", "", t or "")).strip()
        pnum = int(page) if str(page).isdigit() else 0
        found = []
        for m in REF_LINK.finditer(t):
            b = bibleref._book(m.group(1))
            if not b or m.group(3) is None:
                continue  # chapter-only references are too vague to anchor
            v1 = int(m.group(3))
            v2 = int(m.group(4)) if m.group(4) else v1
            found.append((m.start(), m.end(), b[0], int(m.group(2)), v1, v2))
        if not found or len(found) > per_page_cap:
            continue  # pages that are mostly lists of references (indexes) add noise
        # scripture indexes / tables of contents: references and page numbers,
        # little prose
        ref_chars = sum(e - s0 for s0, e, *_ in found)
        prose = len(re.findall(r"[a-z]{3,}", t))
        if len(found) >= 6 and (ref_chars / max(1, len(t)) > 0.12 or prose < len(found) * 12):
            continue
        for s0, e0, b, ch, v1, v2 in found:
            # a reference near the top of a page that starts a sermon is its text
            opening = s0 < 300 and bool(SERMON_HINT.search(t[:s0 + 200])) and pnum > 2
            if opening:
                a, z = 0, min(len(t), 2600)
            else:
                a = t.rfind(". ", 0, max(0, s0 - 300))
                a = 0 if a < 0 else a + 2
                z = t.find(". ", min(len(t), e0 + 350))
                z = len(t) if z < 0 else z + 1
            excerpt = t[a:z]
            kind = "Sermon on this text" if opening else "Cited"
            secs.append([vid(b, ch, v1), vid(b, ch, max(v1, v2)), to_html(("" if a == 0 else "… ") + excerpt + (" …" if z < len(t) else "")),
                         f"{kind} · {stitle}, p. {page}"])
    report.append(f"  {bid} {title[:60]}: {len(secs)} passage excerpts")
    return secs


# ------------------------------------------------------------------ module writing
def write_module(mid, meta, secs):
    """secs: [start, end, html, src] -> per-book gz files + module.json"""
    by_book = defaultdict(lambda: defaultdict(list))
    for s in secs:
        b = s[0] // 1_000_000
        c0, c1 = s[0] // 1000 % 1000, s[1] // 1000 % 1000
        for ch in range(c0, max(c0, c1) + 1):
            by_book[b][str(b * 1000 + ch)].append(s)
    d = OUT / "modules" / mid
    d.mkdir(parents=True, exist_ok=True)
    for old in d.glob("*.json.gz"):
        old.unlink()
    size = 0
    for b, chapters in sorted(by_book.items()):
        for lst in chapters.values():
            lst.sort(key=lambda s: (s[0], s[1]))
            # refs modules: keep the 30 best excerpts per verse (sermons first)
        raw = json.dumps({"chapters": chapters}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        gz = gzip.compress(raw, 9, mtime=0)
        (d / f"{b:02d}.json.gz").write_bytes(gz)
        size += len(gz)
    meta = {**meta, "abbr": mid, "books": sorted(by_book), "gz": True, "size": size, "path": f"modules/{mid}", "type": "commentary"}
    (d / "module.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    return meta


# ------------------------------------------------------------------ selection & grouping
REFORMERS = "Luther Calvin Zwingli Bucer Bullinger Beza Knox Melanchthon Tyndale Latimer Cranmer Ursinus Vermigli Musculus Oecolampadius Hooper Ridley Bradford Jewel Olevianus Farel".split()
PURITANS = ("Owen Goodwin Manton Sibbes Brooks Watson Flavel Baxter Bunyan Charnock Burroughs Perkins Ames Rutherford Bridges "
            "Boston Howe Bates Swinnock Gurnall Love Preston Shepard Durham Gillespie Traill Erskine Gouge Caryl Greenhill Trapp "
            "Poole Dickson Hutcheson Jenkyn Bolton Clarkson Alleine Janeway Willard Mather Edwards Leighton Henry Hopkins Ambrose "
            "Byfield Dod Cotton Hooker Davenant Ussher Hall Taylor Fisher Fenner Greenham Rogers Burgess Calamy Marshall Polhill Doolittle Pink").split()
NINETEENTH = "Spurgeon Ryle Hodge Barnes Brown Fausset Jamieson Lange Alford Ellicott Westcott Godet Keil Delitzsch Bonar M'Cheyne McCheyne Murray Winslow Dabney Thornwell Alexander Eadie Lightfoot Plumer Haldane Candlish Brown Kitto Clarke Scott Trench Vincent Nicoll Maclaren".split()
FATHERS = "Augustine Chrysostom Cyril Gregory Jerome Ambrose Origen Athanasius Basil Hilary Bede Aquinas Bernard Anselm Tertullian Irenaeus Clement Theodoret Ephrem Leo Cassian".split()
WORK_CATEGORIES = ("Sermons", "Collected works", "Theology", "General book", "Devotional & worship", "Creeds & catechisms")


def surname(authors):
    first = (authors or "").split(";")[0].strip()
    name = first.split(",")[0].strip() if "," in first else first.split(" ")[0]
    return re.sub(r"[^A-Za-z'’ -]", "", name).strip()


def era_of(authors, year):
    sn = surname(authors)
    first = (authors or "").split(";")[0]
    if any(f in first for f in FATHERS) and ("of " in first or first.strip() in FATHERS or "Aquinas" in first or "Great" in first):
        return "Church Fathers & Medieval"
    if sn in REFORMERS:
        return "Reformers"
    if sn in PURITANS and not (sn == "Henry" and "Matthew" not in first) and not (sn == "Taylor" and "Hudson" in first):
        return "Puritans"
    if sn in NINETEENTH:
        return "19th century"
    if sn == "Gill":
        return "18th century"
    try:
        y = int(str(year)[:4])
    except ValueError:
        return "Other"
    return "Reformers" if y < 1600 else "Puritans" if y < 1720 else "18th century" if y < 1800 else "19th century" if y < 1900 else "20th century"


def slug(t):
    return re.sub(r"[^a-z0-9]+", "-", t.lower().replace("’", "").replace("'", "")).strip("-")[:48]


def display_name(authors):
    first = (authors or "").split(";")[0].strip()
    if "," in first:
        last, rest = first.split(",", 1)
        return f"{rest.strip()} {last.strip()}"
    return first


def plan_modules(c):
    """[(module_id, meta, kind, [book ids])]"""
    rows = c.execute("select id, title, authors, category, year, npages from books where kind='full'").fetchall()
    groups = defaultdict(list)
    EXCLUDE = ("Ethelbert", "Fisher, Samuel", "Henry, Matthew")  # namesakes; MHCC is built in
    SERIES = {"A Commentary, Critical, Experimental, and Practical": ("jfb", "Jamieson-Fausset-Brown Commentary", "JFB", "Jamieson, Fausset & Brown")}
    for bid, title, authors, cat, year, npages in rows:
        sn = surname(authors)
        if not sn or any(x in (authors or "") for x in EXCLUDE):
            continue
        series = next((v for k, v in SERIES.items() if title.startswith(k)), None)
        if series:
            groups[(series, "verse", series[3])].append((bid, title, year, npages))
            continue
        expository = re.search(r"\b(Exposition|Commentary|Commentaries|Notes|Lectures|Treasury of David)\b", title)
        if cat == "Commentary" or (cat in ("General book", "Collected works") and expository and title_books(title)):
            if sn == "Calvin":
                continue  # built in (CCEL edition)
            if not title_books(title):
                continue  # classical or untitled commentaries
            groups[(sn, "verse", authors.split(";")[0].strip())].append((bid, title, year, npages))
        elif cat in WORK_CATEGORIES and (sn in PURITANS or sn in REFORMERS or sn == "Spurgeon") and era_of(authors, year) in ("Puritans", "Reformers", "19th century"):
            key = "sermons" if sn == "Spurgeon" and cat == "Sermons" else "works"
            groups[(sn, "refs:" + key, authors.split(";")[0].strip())].append((bid, title, year, npages))
    plans = []
    for (sn, kind, first_author), vols in sorted(groups.items(), key=lambda kv: str(kv[0])):
        if isinstance(sn, tuple):  # named series (JFB)
            sid, title, short, author = sn
            plans.append((sid, {"name": title, "short": short, "author": author, "kind": "verse", "era": "19th century",
                                "year": 1871, "titles": [t for _, t, _, _ in vols], "license": "Public domain",
                                "source": "Public-domain edition (exported text)"}, "verse", [v[0] for v in sorted(vols)]))
            continue
        name = display_name(first_author)
        years = sorted({str(y)[:4] for _, _, y, _ in vols if y})
        if kind == "verse":
            # one series title when all volumes share it (Treasury of David, Hebrews…)
            prefix = re.sub(r",?\s*(Volume|Vol\.|Part)\s+\w+.*$", "", vols[0][1])
            same = all(t.startswith(prefix) for _, t, _, _ in vols) and len(prefix) > 12
            title = prefix if same else f"{name}: Commentaries"
            mid = slug(f"{sn}-{prefix if same else 'commentaries'}")
            meta = {"name": title, "short": sn, "author": name, "kind": "verse"}
        else:
            what = "Sermons" if kind.endswith("sermons") else "Works"
            mid = slug(f"{sn}-{what}")
            meta = {"name": f"{name}: {what} (by passage)", "short": f"{sn} {what.lower()}" if sn == "Spurgeon" else sn, "author": name, "kind": "refs"}
        meta["era"] = era_of(first_author, years[0] if years else "")
        meta["year"] = int(years[0]) if years and years[0].isdigit() else None
        meta["titles"] = [t for _, t, _, _ in vols][:60]
        meta["license"] = "Public domain"
        meta["source"] = "Public-domain edition (exported text)"
        plans.append((mid, meta, kind, [v[0] for v in sorted(vols)]))
    # two authors with the same surname -> keep ids unique
    seen = Counter()
    out = []
    for mid, meta, kind, bids in plans:
        seen[mid] += 1
        if seen[mid] > 1:
            mid = f"{mid}-{seen[mid]}"
        out.append((mid, meta, kind, bids))
    return out


def cap_refs(secs, per_verse=25):
    """Keep sermons first, then the earliest citations, max per verse."""
    secs.sort(key=lambda s: (s[0], not s[3].startswith("Sermon"), s[3]))
    out, cnt = [], Counter()
    for s in secs:
        if cnt[s[0]] < per_verse:
            out.append(s)
            cnt[s[0]] += 1
    return out


def build(only=None, dry=False):
    kjv, counts = load_kjv()
    c = db()
    plans = plan_modules(c)
    if only:
        plans = [p for p in plans if p[0] in only or any(o in p[0] for o in only)]
    print(f"{len(plans)} modules planned")
    registry = []
    reg_path = OUT / "registry.json"
    if reg_path.exists() and only:
        registry = [m for m in json.loads(reg_path.read_text(encoding="utf-8"))["modules"] if m["abbr"] not in {p[0] for p in plans}]
    for mid, meta, kind, bids in plans:
        report, secs, confs = [], [], []
        for bid in bids:
            if kind == "verse":
                s_, conf = export_verse_volume(c, bid, kjv, counts, report)
                if conf >= 0.15:
                    secs += s_
                    confs.append(conf)
                else:
                    report.append(f"    -> volume {bid} left out (confidence {conf})")
            else:
                secs += export_refs_volume(c, bid, report)
        if kind != "verse":
            secs = cap_refs(secs)
        print(f"{mid}: {meta['name']} [{meta['era']}] {len(bids)} vols, {len(secs)} sections")
        print("\n".join(report))
        if not secs or dry:
            continue
        meta = dict(meta)
        if confs:
            meta["confidence"] = round(sum(confs) / len(confs), 2)
        registry.append(write_module(mid, meta, secs))
        OUT.mkdir(exist_ok=True)
        reg_path.write_text(json.dumps({"version": 1, "modules": sorted(registry, key=lambda m: (m["kind"], m["author"]))},
                                       ensure_ascii=False, indent=1), encoding="utf-8")
    total = sum(m["size"] for m in registry)
    print(f"registry: {len(registry)} modules, {total / 1e6:.1f} MB compressed")


# ------------------------------------------------------------------ full books (in-app reader)
BOOK_CHUNK = 20


def export_books(only=None):
    """Write the full text of every module volume for the in-app reader:
        books/b<id>/meta.json        {id, title, author, year, pages:[labels], chunk}
        books/b<id>/<NNNN>.json.gz   [html of page, ...]  (BOOK_CHUNK pages each)
    and record {short title: book id} in each module ("volumes") so a section's
    source line can open the book at its page."""
    c = db()
    reg_path = OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    plans = {mid: bids for mid, _, _, bids in plan_modules(c)}
    done = 0
    for m in reg["modules"]:
        if only and m["abbr"] not in only:
            continue
        books = {}
        for bid in plans.get(m["abbr"], []):
            title, author, year = c.execute("select title, authors, year from books where id=?", (bid,)).fetchone()
            book_id = f"b{bid}"
            books[short_title(title)] = book_id
            d = OUT / "books" / book_id
            if (d / "meta.json").exists() and "--force" not in sys.argv:
                continue
            d.mkdir(parents=True, exist_ok=True)
            labels, htmls = [], []
            for rowid, page, t in book_pages(c, bid):
                t = re.sub(r"(?m)^#+\s*", "", t or "")
                labels.append(str(page))
                htmls.append(to_html(re.sub(r"[ \t]+", " ", t)))
            for k in range(0, len(htmls), BOOK_CHUNK):
                raw = json.dumps(htmls[k:k + BOOK_CHUNK], ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                (d / f"{k // BOOK_CHUNK:04d}.json.gz").write_bytes(gzip.compress(raw, 9, mtime=0))
            meta = {"id": book_id, "title": title, "author": display_name(author), "year": year,
                    "pages": labels, "chunk": BOOK_CHUNK, "license": "Public domain"}
            (d / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            done += 1
        m["volumes"] = books  # NOT "books": that key lists the Bible books a module covers
        m["version"] = max(int(m.get("version") or 1), 3)
        mj = OUT / "modules" / m["abbr"] / "module.json"
        if mj.exists():
            x = json.loads(mj.read_text(encoding="utf-8"))
            x["volumes"], x["version"] = books, m["version"]
            mj.write_text(json.dumps(x, ensure_ascii=False, indent=1), encoding="utf-8")
        reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{m['abbr']}: {len(books)} books", flush=True)
    print(f"wrote {done} books", flush=True)


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "pilot"
    kjv, counts = load_kjv()
    c = db()
    report = []
    if mode == "books":
        export_books({a for a in sys.argv[2:] if not a.startswith("--")} or None)
        sys.exit()
    if mode in ("build", "plan"):
        only = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else None
        if mode == "plan":
            for mid, meta, kind, bids in plan_modules(c):
                print(f"{mid:44s} {kind:12s} {meta['era']:24s} {len(bids):3d} vols  {meta['name'][:60]}")
        else:
            build(only)
        sys.exit()
    if mode == "pilot":
        for bid in (246, 250, 628, 4711):
            secs, conf = export_verse_volume(c, bid, kjv, counts, report)
            print("\n".join(report)); report.clear()
            for s in secs[:6]:
                print(f"     {s[0]}-{s[1]} {s[3]} :: {re.sub('<[^>]+>', '', s[2])[:150]}")
        wat = [r[0] for r in c.execute("select id from books where kind='full' and authors like 'Watson, Thomas%' order by id limit 3")]
        for bid in wat:
            secs = export_refs_volume(c, bid, report)
            print("\n".join(report)); report.clear()
            for s in secs[:3]:
                print(f"     {s[0]}-{s[1]} {s[3]} :: {re.sub('<[^>]+>', '', s[2])[:150]}")

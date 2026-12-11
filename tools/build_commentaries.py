"""Commentary builders (imported by build_data.py).

Output: one JSON file per commentary per book, `comm-<abbr>-<BB>.json`,
each {"chapters": {"<book*1000+chapter>": [[start, end, html], ...]}} so the
web app only downloads the book being read.
"""
import html as htmlmod
import re

ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100}


def roman(s):
    # chapters here are < 40, so OCR'd L / l / 1 are all really I
    s = s.upper().replace("L", "I").replace("1", "I")
    total, prev = 0, 0
    for ch in reversed(s):
        v = ROMAN.get(ch, 0)
        total = total - v if v < prev else total + v
        prev = max(prev, v)
    return total


class CommentaryBuilder:
    def __init__(self, ctx, abbr, name, author, year):
        self.ctx = ctx  # build_data module (vid, OSIS_IDX, thml_to_html, write, verse_counts ...)
        self.abbr, self.name, self.author, self.year = abbr, name, author, year
        self.books = {}  # book -> {chapterkey: [[start,end,html]]}
        self.count = 0

    def add(self, start, end, text):
        vid = self.ctx.vid
        b, c = start // 1_000_000, (start // 1000) % 1000
        c_end = (end // 1000) % 1000
        if not re.sub(r"<[^>]+>", "", text).strip():
            return
        for ch in range(c, max(c, c_end) + 1):
            self.books.setdefault(b, {}).setdefault(str(b * 1000 + ch), []).append([start, end, text])
        self.count += 1

    def has_chapter(self, b, ch):
        return str(b * 1000 + ch) in self.books.get(b, {})

    def finish(self):
        stem = f"comm-{self.abbr.lower()}"
        for b, chapters in self.books.items():
            for secs in chapters.values():
                secs.sort(key=lambda s: (s[0], s[1]))
            self.ctx.write(f"{stem}-{b:02d}.json", {"chapters": chapters})
        print(f"  {self.abbr}: {self.count} sections in {len(self.books)} books")
        return {
            "abbr": self.abbr, "name": self.name, "author": self.author, "year": self.year,
            "file": f"{stem}.json", "split": True, "books": sorted(self.books),
        }


MARKER = re.compile(r'<scripCom[^>]*parsed="\|(\w+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)"[^>]*/>')


def parse_ccel_markers(cb, src, share_empty=False):
    """Each <scripCom/> marker owns the text up to the next marker or the next
    chapter/book division. With share_empty, consecutive markers with no text
    between them (Calvin's Harmony lists Matt/Mark/Luke parallels together)
    share the following comment."""
    ctx = cb.ctx
    markers = list(MARKER.finditer(src))
    pending = []
    for i, m in enumerate(markers):
        book, c, v, c2, v2 = m.groups()
        if book not in ctx.OSIS_IDX:
            continue
        stop = markers[i + 1].start() if i + 1 < len(markers) else len(src)
        nxt_div = re.compile(r"<div[1-3]\b").search(src, m.end(), stop)
        body = src[m.end(): nxt_div.start() if nxt_div else stop]
        b = ctx.OSIS_IDX[book]
        c, v, c2, v2 = int(c), int(v), int(c2), int(v2)
        start = ctx.vid(b, c, max(v, 1))
        if v == 0:
            end = ctx.vid(b, c2 or c, 999)
        elif c2:
            end = ctx.vid(b, c2, v2 or 999)
        else:
            end = start
        end = max(end, start)
        body = re.sub(r"<h[1-4].*?</h[1-4]>", "", body, flags=re.S)
        body = re.sub(r"<table.*?</table>", "", body, flags=re.S)
        text = ctx.thml_to_html(body)
        if not re.sub(r"<[^>]+>", "", text).strip():
            if share_empty:
                pending.append((start, end))
            continue
        for ps, pe in pending:
            cb.add(ps, pe, text)
        pending = []
        cb.add(start, end, text)


def chapter_fallback(cb, src):
    """Chapters with no marker at all (e.g. MHCC Psalm 23): whole <div2>."""
    ctx = cb.ctx
    names = {re.sub(r"\W", "", n).lower(): i + 1 for i, (_, _, n) in enumerate(ctx.BOOKS)}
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
            if cb.has_chapter(b, ch):
                continue
            a = d1.start() + d2.end()
            z = d1.start() + div2s[k + 1].start() if k + 1 < len(div2s) else stop1
            body = src[a:z]
            body = re.sub(r"<h[23].*?</h[23]>", "", body, flags=re.S)
            body = re.sub(r"<table.*?</table>", "", body, flags=re.S)
            cb.add(ctx.vid(b, ch, 1), ctx.vid(b, ch, 999), ctx.thml_to_html(body[body.find(">") + 1:]))


# ---------------------------------------------------------------- OCR (Ryle)
HEADER = re.compile(r"^\s*([A-Z]{3,5})[.,]?\s+([IVXLCl1]{1,7})\s*[.,:]?\s+(\d{1,3})\s*[.,]?\s*(?:[—–\-]+\s*[\d&]{1,3})?\s*[.,]?\s*$")


def like(word, name):
    """OCR-tolerant book-name match (MAEK, MAKK, MASK ~ MARK)."""
    import difflib
    return word != "CHAP" and difflib.SequenceMatcher(None, word, name).ratio() >= 0.5
NOISE = [
    re.compile(r"^\s*\d*\s*[A-Z]?\s*EXPOSITORY\s+THOUGHTS\.?\s*\d*\s*$"),
    re.compile(r"^\s*(ST\.\s*)?(MARK|LUKE|JOHN)[.,]?\s+CHAP\.?.*$"),
    re.compile(r"^\s*[\dIl|*]{1,4}\s*$"),
    re.compile(r"^\s*(Digitized by|Google)\b.*$", re.I),
]


def ocr_paragraphs(lines):
    text = "\n".join(l for l in lines if not any(p.match(l) for p in NOISE))
    text = re.sub(r"(\w)-\s*\n\s*(\w)", r"\1\2", text)  # re-join hyphenation
    paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", text)]
    return [p for p in paras if p]


def parse_ryle_ocr(cb, path, book_name, verse_counts):
    ctx = cb.ctx
    b = {"MARK": 41, "LUKE": 42, "JOHN": 43}[book_name]
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    heads = []
    for i, line in enumerate(lines):
        m = HEADER.match(line)
        if not m or not like(m.group(1), book_name):
            continue
        ch = roman(m.group(2))
        if not 1 <= ch <= len(verse_counts[b]):
            continue
        pch, pv = (heads[-1][1], heads[-1][2]) if heads else (ch, 0)
        if ch < pch or ch > pch + 2:
            continue  # implausible jump
        # OCR often reads 3 as 8: try every 8->3 variant, keep the smallest
        # verse that exists and moves forward
        raw = m.group(3)
        cands = {int(raw)}
        idx = [k for k, d in enumerate(raw) if d == "8"]
        for mask in range(1, 1 << len(idx)):
            t = list(raw)
            for bit, k in enumerate(idx):
                if mask >> bit & 1:
                    t[k] = "3"
            cands.add(int("".join(t)))
        ok = sorted(v for v in cands if 1 <= v <= verse_counts[b][ch - 1] and (ch, v) > (pch, pv))
        if not ok:
            continue
        heads.append((i, ch, ok[0]))
    for k, (i, ch, v) in enumerate(heads):
        stop = heads[k + 1][0] if k + 1 < len(heads) else len(lines)
        # A section runs until the verse before the next heading, so sections
        # whose heading the OCR lost are folded into the previous one.
        if k + 1 < len(heads):
            nch, nv = heads[k + 1][1], heads[k + 1][2]
            end = ctx.vid(b, nch, nv - 1) if nv > 1 else ctx.vid(b, nch - 1, 999)
        else:
            end = ctx.vid(b, ch, 999)
        paras = ocr_paragraphs(lines[i + 1: stop])
        # drop the printed Bible text: leading verse-numbered paragraphs and their
        # short continuations
        j = 0
        while j < len(paras) and (re.match(r"^\d{1,3}\s+\S", paras[j]) or len(paras[j]) < 160):
            j += 1
        body = paras[j:]
        if not body:
            continue
        html = "".join(f"<p>{htmlmod.escape(p)}</p>" for p in body)
        cb.add(ctx.vid(b, ch, v), end, html)
    return len(heads)

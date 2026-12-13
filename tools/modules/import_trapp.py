"""John Trapp, A Commentary upon the Old and New Testaments (1647-1662), public domain,
from the 66 EPUB volumes on archive.org (item JohnTrappsBibleCommentaries).

    python -I tools/modules/import_trapp.py      # reads data-raw/trapp/NN.epub

Each book is "Chapter N" headings followed by "Ver. N." notes; notes become verse
sections, "#Ps 101:2" cross references become links, {See Trapp on "Col 4:17"} too.
"""
import html, json, re, sys, zipfile
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_modules as E  # noqa: E402

RAW = Path(__file__).resolve().parents[2] / "data-raw" / "trapp"
VER = re.compile(r"^(?:Ver|Vers|Verse)\.?\s*(\d+)(?:\s*[-–,]\s*(\d+))*[.,]?\s*(.*)$", re.S)


def link(m, label=None):
    found = E.bibleref.find_refs(re.sub(r"^Jud\.? (\d+):", lambda x: ("Judg " if x.group(1) != "1" else "Jude ") + x.group(1) + ":", m))
    if not found:
        return html.escape(label or m)
    b, c, v, _ = found[0]
    return f'<a data-ref="{E.vid(b, c, max(v, 1))}">{html.escape(label or m)}</a>'


def para_html(t):
    t = html.escape(t, quote=False)
    t = re.sub(r'\{See Trapp on (?:&quot;|")([^"&]+)(?:&quot;|")\}', lambda m: "(see Trapp on " + link(html.unescape(m.group(1))) + ")", t)
    t = re.sub(r"#((?:[1-3] ?)?[A-Z][a-z]{1,3}\.? \d+:\d+(?:[-–]\d+)?)", lambda m: link(m.group(1)), t)
    # the lemma (the words of the text) up to "]" in italics
    t = re.sub(r"^([^\]]{1,160})\]", r"<i>\1</i>]", t)
    return f"<p>{t}</p>"


def book_text(path):
    z = zipfile.ZipFile(path)
    t = "".join(z.read(n).decode("utf-8", "replace") for n in sorted(x for x in z.namelist() if x.startswith("index_split")))
    t = re.sub(r"<(p|h\d|div|br)[^>]*>", "\n", t)
    t = html.unescape(re.sub(r"<[^>]+>", "", t))
    return [re.sub(r"[ \t ]+", " ", l).strip() for l in t.split("\n")]


KJV = None


def kjv_words(vid):
    global KJV
    if KJV is None:
        verses = json.load(open(Path(__file__).resolve().parents[2] / "data" / "bible-kjv.json", encoding="utf-8"))["verses"]
        KJV = {v: set(re.findall(r"[a-z]+", re.sub(r"\{[^}]*\}", "", t).lower())) for v, t in verses}
    return KJV.get(vid, set())


def best_chapter(b, label, notes):
    """The EPUB's chapter labels drift in places (Psalms): pick the chapter whose KJV text
    matches the quoted words (the lemma before "]") of the first notes."""
    def score(c):
        tot = 0.0
        for v0, _, paras in notes[:6]:
            lem = set(re.findall(r"[a-z]+", (paras[0].split("]")[0] if paras else "").lower()))
            kw = kjv_words(E.vid(b, c, v0))
            if lem and kw:
                tot += len(lem & kw) / len(lem)
        return tot
    cands = [c for c in range(max(1, label - 3), label + 4)]
    best = max(cands, key=lambda c: (score(c), -abs(c - label)))
    return best if score(best) > score(label) + 0.5 else label


def main():
    secs, books, moved = [], 0, 0
    for b in range(1, 67):
        f = RAW / f"{b:02d}.epub"
        if not f.exists():
            print(f"missing {f.name}"); continue
        blocks, label, notes, intro, cur = [], 0, [], [], None
        for line in book_text(f):
            if not line or line == "unnamed":
                continue
            m = re.match(r"^Chapter (\d+)$", line)
            if m:
                if label:
                    blocks.append((label, intro, notes))
                label, notes, intro, cur = int(m.group(1)), [], [], None
                continue
            if not label:
                continue
            line = re.sub(r"^(Ver\.?\s*)([\dIl]{1,3})(?=[\s.,\-–])", lambda m: m.group(1) + m.group(2).replace("I", "1").replace("l", "1"), line)
            m = VER.match(line)
            if m:
                head = line[:line.find(m.group(3))] if m.group(3) else line
                nums = [int(x) for x in re.findall(r"\d+", head)]
                v0, v1 = nums[0], max(nums[0], nums[-1])
                cur = [v0, v1 if v1 - v0 < 30 else v0, [m.group(3)] if m.group(3) else []]
                notes.append(cur)
            elif cur:
                cur[2].append(line)
            else:
                intro.append(line)
        if label:
            blocks.append((label, intro, notes))
        used = set()
        for label, intro, notes in blocks:
            ch = best_chapter(b, label, notes)
            if ch in used and label not in used:
                ch = label
            used.add(ch)
            moved += ch != label
            if intro:
                secs.append([E.vid(b, ch, 1), E.vid(b, ch, 999), "".join(para_html(p) for p in intro), "Trapp, chapter"])
            for v0, v1, paras in notes:
                if paras:
                    secs.append([E.vid(b, ch, v0), E.vid(b, ch, v1), "".join(para_html(p) for p in paras), f"Trapp on {b}:{ch}"])
        books += 1
    print(f"{moved} chapters relabelled")
    meta = {"name": "John Trapp, A Commentary upon the Old and New Testaments", "short": "Trapp", "author": "John Trapp",
            "kind": "verse", "era": "Puritans", "year": 1662, "lang": "en", "titles": ["A Commentary or Exposition upon the Old and New Testaments"],
            "license": "Public domain", "source": "EPUB edition on archive.org (JohnTrappsBibleCommentaries)"}
    m = E.write_module("trapp", meta, secs)
    reg_path = E.OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    reg["modules"] = [x for x in reg["modules"] if x["abbr"] != m["abbr"]] + [m]
    reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"trapp: {len(secs)} sections from {books} books, {len(m['books'])} books in module, {m['size'] / 1e6:.1f} MB")


if __name__ == "__main__":
    main()

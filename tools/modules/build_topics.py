"""Topical index: Nave's Topical Bible + Torrey's New Topical Textbook (CrossWire, public domain).

    python -I tools/modules/build_topics.py

Output in rust-sword-modules/topics/:
  index.json              [[name, source, letter], ...]
  t-<letter>.json.gz      {"<name>|<source>": html}
  v-<BB>.json.gz          {"<verse id>": [name, ...]}   (topics that cite the verse)
"""
import gzip, json, re, sys
from collections import defaultdict
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import export_modules as E  # noqa: E402
import import_sword as IS  # noqa: E402
import sword_reader as R  # noqa: E402

RAW = E.ROOT / "data-raw" / "sword"
OUT = E.OUT / "topics"
SOURCES = [("Nave", "Nave/modules/lexdict/zld/nave/dict", True), ("Torrey", "Torrey/modules/lexdict/rawld/torrey/torrey", False)]

def html_of(t):
    t = re.sub(r"</?entryFree[^>]*>|</?def>", "", t)
    t = re.sub(r"<lb\s*/>\s*→?", "<br>", t)
    t = re.sub(r"<list>", "<ul>", t); t = re.sub(r"</list>", "</ul>", t)
    t = re.sub(r"<item>", "<li>", t); t = re.sub(r"</item>", "</li>", t)
    t = re.sub(r"<title>(.*?)</title>", r"<b>\1</b>", t, flags=re.S)
    keep = {}
    def stash(m):
        keep[f"\x00{len(keep)}\x00"] = m.group(0); return f"\x00{len(keep) - 1}\x00"
    t = IS.to_html(t, "TEI")
    t = re.sub(r"</?p>", "", t)
    for tag in ("ul", "li"):
        pass
    return t.strip()

def verse_ids(t):
    out = []
    for m in re.finditer(r'osisRef="([^"]+)"', t):
        v = IS.osis_vid(m.group(1).split("-")[0])
        if v: out.append(v)
    for m in re.finditer(r'passage="([^"]+)"', t):
        for b, c, v, _ in E.bibleref.find_refs(m.group(1)):
            if c: out.append(E.vid(b, c, max(v, 1)))
    return out

# Torrey abbreviations the reference finder does not know
TORREY_ABBR = {"Lu": 42, "Joh": 43, "Mr": 41, "So": 22, "Ec": 21}


def scrip_refs(body):
    """ThML <scripRef> text with carried book/chapter ("Joh 10:7,9; 14:6; Ro 5:2") -> [(text, verse id)]."""
    out, book, ch = [], 0, 0
    for seg in re.split(r"(;\s*)", body):
        if re.fullmatch(r";\s*", seg) or not seg.strip():
            out.append((seg, 0)); continue
        m = re.match(r"\s*((?:[1-3]\s?)?[A-Za-z][A-Za-z.]*)?\s*(\d+)(?::(\d+))?", seg)
        if m and m.group(1):
            name = m.group(1).rstrip(".")
            b = E.bibleref._book(name)
            book = b[0] if b else TORREY_ABBR.get(name, 0)
        if not m or not book:
            out.append((seg, 0)); continue
        if m.group(3):
            ch, v = int(m.group(2)), int(m.group(3))
        elif m.group(1):  # "Jude 3", "Ob 1" (one-chapter books) or a whole chapter
            ch, v = (1, int(m.group(2))) if book in (31, 57, 63, 64, 65) else (int(m.group(2)), 1)
        elif ch:  # "; 14" after a chapter: another verse of it is unusual, read as a chapter
            ch, v = int(m.group(2)), 1
        else:
            out.append((seg, 0)); continue
        out.append((seg, E.vid(book, ch, v)))
    return out


def main():
    index, letters, verses = [], defaultdict(dict), defaultdict(lambda: defaultdict(list))
    for src, path, z in SOURCES:
        # Torrey is plain RawLD (16-bit entry sizes); reading it as RawLD4 ran every topic on to the end of the book
        for key, text in R.ld_entries(RAW / path, compressed=z, rawld4=False):
            name = key.strip().title() if key.isupper() else key.strip()
            if not name or not text.strip():
                continue
            # keep ul/li/br through to_html: protect them first
            t = re.sub(r"</?entryFree[^>]*>|</?def>", "", text)
            t = re.sub(r"<lb\s*/>\s*→?\s*", "[[BR]]", t)
            # Torrey (ThML): <br />, and <scripRef> lists with carried book/chapter
            t = re.sub(r"<br\s*/?>", "[[BR]]", t)
            tagged = []
            def scrip(m):
                parts = scrip_refs(m.group(1))
                tagged.extend(v for _, v in parts if v)
                return "".join(f"[[A{v}]]{x}[[/A]]" if v else x for x, v in parts)
            t = re.sub(r"<scripRef[^>]*>(.*?)</scripRef>", scrip, t, flags=re.S)
            t = t.replace("<list>", "[[UL]]").replace("</list>", "[[/UL]]").replace("<item>", "[[LI]]").replace("</item>", "[[/LI]]")
            def ref(m):
                v = IS.osis_vid(m.group(1).split("-")[0].split(" ")[0])
                return f"[[A{v}]]{m.group(2)}[[/A]]" if v else m.group(2)
            t = re.sub(r'<ref[^>]*osisRef="([^"]+)"[^>]*>(.*?)</ref>', ref, t, flags=re.S)
            h = IS.to_html(t, "TEI")
            h = re.sub(r"</?p>", "", h)
            h = re.sub(r"\[\[A(\d+)\]\]", lambda m: f'<a data-ref="{m.group(1)}">', h).replace("[[/A]]", "</a>")
            h = h.replace("[[BR]]", "<br>").replace("[[UL]]", "<ul>").replace("[[/UL]]", "</ul>").replace("[[LI]]", "<li>").replace("[[/LI]]", "</li>")
            h = re.sub(r"^(\s*<br>)+", "", h).strip()
            letter = (re.sub(r"[^A-Za-z]", "", name)[:2] or "_").upper().ljust(2, "_")
            letters[letter][f"{name}|{src}"] = h
            index.append([name, src, letter])
            for v in dict.fromkeys(verse_ids(text) + tagged):
                lst = verses[v // 1_000_000][str(v)]
                if name not in lst: lst.append(name)
    OUT.mkdir(parents=True, exist_ok=True)
    size = 0
    for L, d in letters.items():
        b = gzip.compress(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode(), 9); size += len(b)
        (OUT / f"t-{L}.json.gz").write_bytes(b)
    for bk, d in verses.items():
        b = gzip.compress(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode(), 9); size += len(b)
        (OUT / f"v-{bk:02d}.json.gz").write_bytes(b)
    index.sort(key=lambda x: x[0].lower())
    (OUT / "index.json").write_text(json.dumps({"v": int(__import__("time").time()), "topics": index}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(index)} topics, {sum(len(d) for d in verses.values())} verses tagged, {size / 1e6:.1f} MB")

if __name__ == "__main__":
    main()

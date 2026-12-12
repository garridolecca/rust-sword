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

def main():
    index, letters, verses = [], defaultdict(dict), defaultdict(lambda: defaultdict(list))
    for src, path, z in SOURCES:
        for key, text in R.ld_entries(RAW / path, compressed=z):
            name = key.strip().title() if key.isupper() else key.strip()
            if not name or not text.strip():
                continue
            # keep ul/li/br through to_html: protect them first
            t = re.sub(r"</?entryFree[^>]*>|</?def>", "", text)
            t = re.sub(r"<lb\s*/>\s*→?\s*", "[[BR]]", t)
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
            for v in dict.fromkeys(verse_ids(text)):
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

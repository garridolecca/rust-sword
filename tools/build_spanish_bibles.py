"""More public-domain Spanish Bibles.

    python -I tools/build_spanish_bibles.py

  RV1865  La Santa Biblia Reina-Valera (1865), CrossWire SWORD module SpaRV1865 (public domain)
  RV1858  Reina-Valera Nuevo Testamento (1858), CrossWire SpaVNT (public domain; NT only)
  BLL     Santa Biblia libre Latinoamericano, eBible.org spabll (public domain)

Writes data/bible-<abbr>.json and adds them to data/manifest.json.
"""
import html, json, re, sys, urllib.request, zipfile
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data-raw"
sys.path.insert(0, str(ROOT / "tools" / "modules"))
sys.path.insert(0, str(ROOT / "tools"))
import sword_reader as R  # noqa: E402

SWORD = [("RV1865", "Reina-Valera (1865)", "SpaRV1865", "sparv1865"), ("RV1858", "Reina-Valera Nuevo Testamento (1858)", "SpaVNT", "spavnt")]
EBIBLE = [("BLL", "Santa Biblia Libre Latinoamericana", "spabll")]


def fetch(url, dest):
    if not dest.exists():
        print(f"  downloading {url}")
        urllib.request.urlretrieve(url, dest)
    return dest


def verse_counts():
    counts = {}
    for vid, _ in json.load(open(ROOT / "data" / "bible-kjv.json", encoding="utf-8"))["verses"]:
        b, c, v = vid // 1_000_000, vid // 1000 % 1000, vid % 1000
        counts.setdefault(b, {}).setdefault(c, 0)
        counts[b][c] = max(counts[b][c], v)
    return {b: [cs[c] for c in sorted(cs)] for b, cs in counts.items()}


def osis_plain(t):
    t = re.sub(r"<note\b.*?</note>", "", t, flags=re.S)
    t = re.sub(r"<title\b.*?</title>", "", t, flags=re.S)
    t = re.sub(r"<[^>]+>", "", t)
    return re.sub(r"\s+", " ", html.unescape(t)).strip()


def sword_bible(module, folder):
    d = RAW / "sword" / module
    if not d.exists():
        z = fetch(f"https://www.crosswire.org/ftpmirror/pub/sword/packages/rawzip/{module}.zip", RAW / "sword" / f"{module}.zip")
        with zipfile.ZipFile(z) as zf:
            zf.extractall(d)
    path = d / "modules" / "texts" / "ztext" / folder
    counts = verse_counts()
    verses = []
    for testament, books in (("ot", range(1, 40)), ("nt", range(40, 67))):
        if not R.has_testament(path, testament):
            continue
        for vid, _, text in R.entries(path, testament, list(books), counts, wide=False):
            t = osis_plain(text)
            if t:
                verses.append([vid, t])
    return verses


def main():
    import build_data as B
    manifest_path = ROOT / "data" / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    out = []
    for abbr, name, module, folder in SWORD:
        out.append((abbr, name, sword_bible(module, folder)))
    for abbr, name, eid in EBIBLE:
        d = RAW / abbr.lower()
        if not d.exists():
            z = fetch(f"https://ebible.org/Scriptures/{eid}_usfm.zip", RAW / f"{abbr.lower()}.zip")
            with zipfile.ZipFile(z) as zf:
                zf.extractall(d)
        out.append((abbr, name, B.parse_usfm_dir(d, False)))
    for abbr, name, verses in out:
        books = sorted({v[0] // 1_000_000 for v in verses})
        f = f"bible-{abbr.lower()}.json"
        (ROOT / "data" / f).write_text(json.dumps({"abbr": abbr, "name": name, "strongs": False, "verses": verses}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        manifest["bibles"] = [b for b in manifest["bibles"] if b["abbr"] != abbr] + [{"abbr": abbr, "name": name, "strongs": False, "lang": "es", "file": f}]
        print(f"{abbr}: {len(verses)} verses in {len(books)} books; sample: {verses[0][1][:80]} | {[v for v in verses if v[0] == 43003016][0][1][:120] if any(v[0] == 43003016 for v in verses) else ''}")
    # keep the Spanish Bibles together after the RV1909
    order = ["KJV", "RV1909", "RV1865", "RV1858", "BES", "BLM", "BLL"]
    manifest["bibles"].sort(key=lambda b: order.index(b["abbr"]) if b["abbr"] in order else 99)
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()

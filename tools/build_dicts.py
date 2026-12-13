"""More Bible dictionaries from CrossWire SWORD modules (all public domain):
Smith's Bible Dictionary (ThML, RawLD), the International Standard Bible Encyclopedia
(1915, TEI, zLD) and Hitchcock's Bible Names (TEI, zLD).

    python -I tools/build_dicts.py     # writes data/dict-*.json and adds them to data/manifest.json

The SWORD zips are fetched into data-raw/sword/ by tools/modules/import_sword.py's fetch().
"""
import html, json, re, sys
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools" / "modules"))
import sword_reader as R  # noqa: E402
import export_modules as E  # noqa: E402

OSIS = ("Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam "
        "Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col "
        "1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev").split()
OSIS_IDX = {o: i + 1 for i, o in enumerate(OSIS)}
DICTS = [
    ("SBD", "Smith's Bible Dictionary (1863)", "dict-smith.json", "Smith/modules/lexdict/rawld/smith/smith", False),
    ("ISBE", "International Standard Bible Encyclopedia (1915)", "dict-isbe.json", "ISBE/modules/lexdict/zld/isbe/isbe", True),
    ("HBN", "Hitchcock's Bible Names (1869)", "dict-hitchcock.json", "Hitchcock/modules/lexdict/zld/hitchcock/dict", True),
    ("ATS", "American Tract Society Bible Dictionary (1859)", "dict-ats.json", "AmTract/modules/lexdict/rawld/amtract/amtract", False),
    ("W1828", "Webster's Dictionary of the English Language (1828)", "dict-webster1828.json", "Webster1828/modules/lexdict/zld/webster1828/dict", True),
]


def osis_vid(ref):
    m = re.match(r"(?:Bible:)?(\w+)\.(\d+)(?:\.(\d+))?", ref)
    if not m or m.group(1) not in OSIS_IDX:
        return None
    return E.vid(OSIS_IDX[m.group(1)], int(m.group(2)), int(m.group(3) or 1))


def to_html(t):
    t = re.sub(r"<note\b.*?</note>", "", t, flags=re.S)
    def osis(m):
        v = osis_vid(m.group(1).split("-")[0].split(" ")[0])
        return f'<a data-ref="{v}">{m.group(2)}</a>' if v else m.group(2)
    t = re.sub(r'<(?:ref|reference)[^>]*osisRef="([^"]+)"[^>]*>(.*?)</(?:ref|reference)>', osis, t, flags=re.S)
    def thml(m):
        found = E.bibleref.find_refs(m.group(1))
        if not found:
            return m.group(2)
        b, c, v, _ = found[0]
        return f'<a data-ref="{E.vid(b, c, max(v, 1))}">{m.group(2)}</a>'
    t = re.sub(r'<scripRef[^>]*passage="([^"]+)"[^>]*>(.*?)</scripRef>', thml, t, flags=re.S)
    t = re.sub(r'<hi rend="(?:italic|ital)"[^>]*>(.*?)</hi>', r"<i>\1</i>", t, flags=re.S)
    t = re.sub(r'<hi rend="bold"[^>]*>(.*?)</hi>', r"<b>\1</b>", t, flags=re.S)
    t = re.sub(r"<def\b[^>]*>(.*?)</def>", r"<p>\1</p>", t, flags=re.S)
    t = re.sub(r"<(lb|br)\b[^>]*/?>", "</p><p>", t)
    t = re.sub(r"</?(div|p|lg|l|sense|entryFree)\b[^>]*>", "</p><p>", t)
    t = re.sub(r"<(?!/?(?:p|b|i|a)\b)[^>]+>", "", t)
    t = re.sub(r"\s+", " ", t)
    t = re.sub(r"(<p>\s*</p>)+", "", "<p>" + t + "</p>")
    return re.sub(r"<p>\s*", "<p>", t).replace(" </p>", "</p>")


def title_case(k):
    return " ".join(w.capitalize() if w.isupper() else w for w in re.split(r"(\s+|-)", k.title() if k.isupper() else k)).replace("  ", " ")


def main():
    manifest_path = ROOT / "data" / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for abbr, name, fname, rel, z in DICTS:
        base = ROOT / "data-raw" / "sword" / rel
        entries = []
        enc = "cp1252" if abbr == "SBD" else "utf-8"  # Smith's module is Latin-1 encoded
        for key, text in R.ld_entries(base, compressed=z, rawld4=False, encoding=enc):
            key = html.unescape(key).strip()
            body = to_html(text)
            if key and len(re.sub(r"<[^>]+>", "", body)) > 1:
                entries.append([title_case(key) if key.isupper() else key, body])
        (ROOT / "data" / fname).write_text(json.dumps({"abbr": abbr, "name": name, "entries": entries}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        manifest["dictionaries"] = [d for d in manifest["dictionaries"] if d["abbr"] != abbr] + [{"abbr": abbr, "name": name, "file": fname}]
        print(f"{abbr}: {len(entries)} entries, {(ROOT / 'data' / fname).stat().st_size / 1e6:.1f} MB")
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()

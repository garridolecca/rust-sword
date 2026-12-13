"""Import public-domain SWORD commentary modules (CrossWire) as Rust-Sword modules.

    python -I tools/modules/import_sword.py            # all in SWORD_MODULES
    python -I tools/modules/import_sword.py MHC Burkitt

Each SWORD entry is attached to a verse; consecutive verses that share one entry
become one section [first verse, last verse]. Markup (OSIS / ThML / GBF) is
reduced to the app's small HTML subset, with Scripture references linked.
"""
import html as htmlmod
import json
import re
import sys
import urllib.request
import zipfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import export_modules as E  # noqa: E402
import sword_reader  # noqa: E402

RAW = E.ROOT / "data-raw" / "sword"
OSIS = ("Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam "
        "Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col "
        "1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev").split()
OSIS_IDX = {o: i + 1 for i, o in enumerate(OSIS)}
URL = "https://www.crosswire.org/ftpmirror/pub/sword/packages/rawzip/{}.zip"

# SWORD name -> (module id, name, tab label, author, year, era)
SWORD_MODULES = {
    "MHC": ("henry-complete", "Matthew Henry's Complete Commentary on the Whole Bible", "Henry (complete)", "Matthew Henry", 1710, "Puritans"),
    "Burkitt": ("burkitt", "Burkitt's Expository Notes on the New Testament", "Burkitt", "William Burkitt", 1700, "Puritans"),
    "Lightfoot": ("lightfoot-hebraica", "John Lightfoot, Commentary from the Talmud and Hebraica", "Lightfoot", "John Lightfoot", 1658, "Puritans"),
    "Wesley": ("wesley-notes", "John Wesley's Notes on the Bible", "Wesley", "John Wesley", 1765, "18th century"),
    "Clarke": ("clarke", "Adam Clarke's Commentary on the Bible", "Clarke", "Adam Clarke", 1831, "19th century"),
    "KD": ("keil-delitzsch", "Keil & Delitzsch, Commentary on the Old Testament", "Keil-Delitzsch", "C. F. Keil & F. Delitzsch", 1866, "19th century"),
    "Barnes": ("barnes-notes", "Albert Barnes, Notes on the New Testament", "Barnes", "Albert Barnes", 1834, "19th century"),
    "RWP": ("robertson-word-pictures", "A. T. Robertson, Word Pictures in the New Testament", "Robertson", "A. T. Robertson", 1933, "20th century"),
    "TFG": ("fourfold-gospel", "J. W. McGarvey & P. Y. Pendleton, The Fourfold Gospel and Commentary on Acts", "Fourfold Gospel", "J. W. McGarvey & P. Y. Pendleton", 1914, "20th century"),
    "JFB": ("jfb", "Jamieson, Fausset & Brown, Commentary Critical and Explanatory on the Whole Bible", "JFB", "R. Jamieson, A. R. Fausset & D. Brown", 1871, "19th century"),
    "Geneva": ("geneva-notes", "Geneva Bible notes (1599)", "Geneva notes", "Beza, Tomson, Junius and the Geneva translators", 1599, "Reformers"),
    "Scofield": ("scofield", "Scofield Reference Notes (1917)", "Scofield", "C. I. Scofield", 1917, "20th century"),
    "PNT": ("peoples-nt", "The People's New Testament with Notes", "People's NT", "B. W. Johnson", 1891, "19th century"),
    "Abbott": ("abbott-nt", "Abbott's Illustrated New Testament", "Abbott", "Lyman Abbott", 1878, "19th century"),
    "Luther": ("luther-passages", "Luther's Commentary on Selected Bible Passages", "Luther", "Martin Luther", 1535, "Reformers"),
    "Family": ("family-notes", "Family Bible Notes (American Tract Society)", "Family Bible", "Justin Edwards", 1851, "19th century"),
    "Catena": ("catena-aurea", "Catena Aurea: the Gospels from the Church Fathers (Thomas Aquinas)", "Catena Aurea", "Thomas Aquinas (compiler)", 1264, "Church Fathers & Medieval"),
}


def fetch(name):
    d = RAW / name
    if not d.exists():
        z = RAW / f"{name}.zip"
        if not z.exists():
            urllib.request.urlretrieve(URL.format(name), z)
        with zipfile.ZipFile(z) as zf:
            zf.extractall(d)
    conf = next((d / "mods.d").glob("*.conf")).read_text(encoding="utf-8", errors="replace")
    get = lambda k, default="": (re.search(rf"^{k}=(.*)$", conf, re.M) or [None, default])[1].strip()
    path = d / get("DataPath").lstrip("./")
    return path, get("ModDrv"), get("SourceType", "Plain"), get("DistributionLicense", "?")


def osis_vid(ref):
    m = re.match(r"(\w+)\.(\d+)(?:\.(\d+))?", ref)
    if not m or m.group(1) not in OSIS_IDX:
        return None
    return E.vid(OSIS_IDX[m.group(1)], int(m.group(2)), int(m.group(3) or 1))


def to_html(t, source):
    t = re.sub(r"<note\b.*?</note>", "", t, flags=re.S)
    # Scripture links
    def osis_ref(m):
        v = osis_vid(m.group(1).split("-")[0].split(":")[-1])
        return f'<a data-ref="{v}">{m.group(2)}</a>' if v else m.group(2)
    t = re.sub(r'<reference[^>]*osisRef="([^"]+)"[^>]*>(.*?)</reference>', osis_ref, t, flags=re.S)
    def thml_ref(m):
        found = E.bibleref.find_refs(m.group(1))
        if not found:
            return m.group(2)
        b, c, v, _ = found[0]
        return f'<a data-ref="{E.vid(b, c, max(v, 1))}">{m.group(2)}</a>'
    t = re.sub(r'<scripRef[^>]*passage="([^"]+)"[^>]*>(.*?)</scripRef>', thml_ref, t, flags=re.S)
    # e-Sword-style references "#Joh 3:1-21|" (Fourfold Gospel)
    def hash_ref(m):
        found = E.bibleref.find_refs(m.group(1).replace("Joh ", "John ").replace("Ac ", "Acts "))
        if not found:
            return m.group(1)
        b, c, v, _ = found[0]
        return f'<a data-ref="{E.vid(b, c, max(v, 1))}">{m.group(1)}</a>'
    ABBR = {"Joh": "John", "Ac": "Acts", "Ro": "Rom", "Lu": "Luke", "Mt": "Matt", "Mr": "Mark", "De": "Deut", "Ps": "Ps", "Re": "Rev", "Ga": "Gal", "Php": "Phil"}
    def hash_refs(m):  # "#Mt 28:19 Ac 2:38 19:1-7|": several references, book carried over
        out, book = [], None
        for tok in re.finditer(r"((?:[1-3] ?)?[A-Z][a-z]*\.?)?\s*(\d+(?::[\d,\-–]+)?)", m.group(1)):
            if tok.group(1):
                book = tok.group(1)
            if not book:
                continue
            label = f"{book} {tok.group(2)}" if tok.group(1) else tok.group(2)
            found = E.bibleref.find_refs(f"{ABBR.get(book.rstrip('.'), book)} {tok.group(2)}")
            if found:
                b, c, v, _ = found[0]
                out.append(f'<a data-ref="{E.vid(b, c, max(v, 1))}">{label}</a>')
            else:
                out.append(label)
        return " ".join(out) or m.group(1)
    t = re.sub(r"#([^|#<]{2,200})\|", hash_refs, t)
    # emphasis and headings
    t = re.sub(r'<hi type="(italic|emphasis)"[^>]*>(.*?)</hi>', r"<i>\2</i>", t, flags=re.S)
    t = re.sub(r'<hi type="bold"[^>]*>(.*?)</hi>', r"<b>\1</b>", t, flags=re.S)
    t = re.sub(r"<title\b[^>]*>(.*?)</title>", r"</p><p><b>\1</b></p><p>", t, flags=re.S)
    t = re.sub(r"<(lb|br)\b[^>]*/?>", "</p><p>", t)
    t = re.sub(r"</?(div|p|lg|l)\b[^>]*>", "</p><p>", t)
    t = re.sub(r"<(?!/?(?:p|b|i|a)\b)[^>]+>", "", t)  # drop the rest
    t = re.sub(r"\s+", " ", t)
    t = re.sub(r"(<p>\s*</p>)+", "", "<p>" + t + "</p>")
    t = re.sub(r"<p>\s*", "<p>", t).replace(" </p>", "</p>")
    return t


def import_module(name, counts):
    mid, title, short, author, year, era = SWORD_MODULES[name]
    path, drv, source, lic = fetch(name)
    PD_BY_AGE = {"Geneva", "Family", "RWP"}  # RWP: CrossWire "free non-commercial distribution" (Rust-Sword is free)
    if "Public Domain" not in lic and name not in PD_BY_AGE:
        print(f"{name}: skipped (license: {lic})")
        return None
    wide = drv.endswith("4")
    secs = []
    for testament, books in (("ot", range(1, 40)), ("nt", range(40, 67))):
        if not sword_reader.has_testament(path, testament):
            continue
        prev_key, cur = None, None
        for v, key, text in sword_reader.entries(path, testament, books, counts, wide=wide):
            if key == prev_key and cur and cur[0] // 1000 == v // 1000:
                cur[1] = v  # same entry continues over the next verse
                continue
            if cur:
                secs.append(cur)
            cur = [v, v, text]
            prev_key = key
        if cur:
            secs.append(cur)
    out = []
    for start, end, text in secs:
        h = to_html(text, source)
        if len(re.sub(r"<[^>]+>", "", h).strip()) < 3:
            continue
        out.append([start, end, h, f"{title}"])
    meta = {"name": title, "short": short, "author": author, "kind": "verse", "era": era, "year": year,
            "titles": [title], "license": "Public domain",
            "source": f"CrossWire SWORD module {name} (public domain)"}
    m = E.write_module(mid, meta, out)
    print(f"{name} -> {mid}: {len(out)} sections, {len(m['books'])} books, {m['size'] / 1e6:.1f} MB")
    return m


if __name__ == "__main__":
    want = [a for a in sys.argv[1:] if not a.startswith("--")] or list(SWORD_MODULES)
    kjv, counts = E.load_kjv()
    counts = {b: [counts[b][c] for c in sorted(counts[b])] for b in counts}
    reg_path = E.OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    for name in want:
        m = import_module(name, counts)
        if m:
            reg["modules"] = [x for x in reg["modules"] if x["abbr"] != m["abbr"]] + [m]
            reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")

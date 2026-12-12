"""Felipe Scío de San Miguel, notes on the Gospels (1790, public domain), from the
e-Sword module in the user's Drive, split into verse-by-verse sections.

    python -I tools/modules/import_scio.py <path to Scío.cmtx>

Each chapter entry carries notes marked {\\cf5 N a.} (verse N, note a); notes on
the same verse are joined. The italic chapter summary becomes a chapter section.
"""
import html, json, re, sqlite3, sys
from collections import defaultdict
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_modules as E  # noqa: E402

MARK = re.compile(r"\{\\cf5 (\d+) ?([a-z]*)\.?\}")


def rtf_text(r):
    r = re.sub(r"\\'([0-9a-f]{2})", lambda m: bytes([int(m.group(1), 16)]).decode("cp1252", "replace"), r)
    r = re.sub(r"\\u(-?\d+) ?\??", lambda m: chr(int(m.group(1)) % 65536), r)
    r = re.sub(r"\\par\b ?", "\n", r)
    r = re.sub(r"\\[a-z]+-?\d* ?", "", r)
    r = r.replace("{", "").replace("}", "")
    return re.sub(r"[ \t]+", " ", r).strip()


def main(path):
    db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    secs = []
    for book, ch, comments in db.execute("SELECT Book, ChapterBegin, Comments FROM Verses ORDER BY Book, ChapterBegin"):
        parts = MARK.split(comments)
        intro = rtf_text(parts[0])
        if intro:
            secs.append([E.vid(book, ch, 1), E.vid(book, ch, 999), f"<p><i>{html.escape(intro)}</i></p>", "Scío, resumen del capítulo"])
        notes = defaultdict(list)
        for i in range(1, len(parts) - 2, 3):
            v, text = int(parts[i]), rtf_text(parts[i + 2])
            text = re.sub(rf"^{v}\s+", "", text)  # notes repeat the verse number
            if text:
                notes[v].append(text)
        for v, lst in sorted(notes.items()):
            body = "".join(f"<p>{html.escape(t)}</p>" for t in lst)
            secs.append([E.vid(book, ch, v), E.vid(book, ch, v), body, "Scío de San Miguel, notas a los Evangelios (1790)"])
    meta = {"name": "Felipe Scío de San Miguel: Notas a los Santos Evangelios (1790)", "short": "Scío", "author": "Felipe Scío de San Miguel",
            "kind": "verse", "era": "18th century", "year": 1790, "lang": "es", "titles": ["Notas a los Santos Evangelios"],
            "license": "Public domain", "source": "e-Sword module prepared by VE Multimedios (public domain text)"}
    m = E.write_module("scio-evangelios", meta, secs)
    reg_path = E.OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    reg["modules"] = [x for x in reg["modules"] if x["abbr"] != m["abbr"]] + [m]
    reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"scio-evangelios: {len(secs)} sections, books {m['books']}, {m['size'] / 1e3:.0f} KB")


if __name__ == "__main__":
    main(sys.argv[1])

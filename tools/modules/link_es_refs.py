"""Link the Scripture references in the Spanish (machine-translated) commentaries.

    python -I tools/modules/link_es_refs.py [module ids...]     (default: every modules/*-es)

The translations kept references as text in mixed styles ("Éx 17:14", "Génesis 1:2", "1 Juan 5:20",
even English "Joh 6:48"). A reference becomes a link only when its book is recognised and the
verse exists (KJV or RV1909 numbering), so wrong guesses stay plain text. Bumps the module's
version in registry.json so installed copies show "Update".
"""
import gzip, json, re, sys, unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import export_modules as E  # noqa: E402
import translate_library_es as TL  # noqa: E402  (BOOKS_ES)

MODS = E.OUT / "modules"


def norm(s):
    s = unicodedata.normalize("NFD", s.lower())
    return re.sub(r"[^a-z0-9]", "", "".join(c for c in s if unicodedata.category(c) != "Mn"))


# Spanish names and abbreviations -> book number
ES = {}
for i, n in enumerate(TL.BOOKS_ES, 1):
    ES[norm(n)] = i
EXTRA = {
    1: "gn gen ge genesis", 2: "ex exo exod", 3: "lv lev levit", 4: "nm num", 5: "dt deut deu", 6: "jos josue", 7: "jue jueces",
    8: "rt rut", 9: "1s 1sam 1sa", 10: "2s 2sam 2sa", 11: "1r 1re 1rey 1reyes", 12: "2r 2re 2rey 2reyes", 13: "1cr 1cro 1cron",
    14: "2cr 2cro 2cron", 15: "esd", 16: "neh", 17: "est", 18: "job", 19: "sal salmo sl", 20: "pr prov pro", 21: "ec ecl ecle",
    22: "cnt cant cantar cantardeloscantares", 23: "is isa", 24: "jr jer", 25: "lm lam", 26: "ez eze ezeq", 27: "dn dan",
    28: "os ose", 29: "jl joe", 30: "am amo", 31: "abd", 32: "jon jonas", 33: "mi miq", 34: "nah nahum", 35: "hab",
    36: "sof", 37: "hag", 38: "zac", 39: "mal", 40: "mt mat", 41: "mr mc mar marc", 42: "lc luc", 43: "jn juan",
    44: "hch hech hechos", 45: "ro rom", 46: "1co 1cor", 47: "2co 2cor", 48: "ga gal", 49: "ef efe", 50: "fil flp",
    51: "col", 52: "1ts 1tes", 53: "2ts 2tes", 54: "1ti 1tim", 55: "2ti 2tim", 56: "tit", 57: "flm filem", 58: "heb he",
    59: "stg sant", 60: "1p 1pe 1ped", 61: "2p 2pe 2ped", 62: "1jn 1juan", 63: "2jn 2juan", 64: "3jn 3juan", 65: "jud",
    66: "ap apoc apocalipsis revelacion",
}
for b, names in EXTRA.items():
    for n in names.split():
        ES.setdefault(n, b)


def book_of(name):
    k = norm(name)
    if k in ES:
        return ES[k]
    if len(re.sub(r"^\d", "", k)) >= 3:  # English names/abbreviations the translation left ("Joh", "Rom")
        b = E.bibleref._book(name.rstrip("."))
        if b:
            return b[0]
    return 0


def verse_set():
    ids = set()
    for f in ("bible-kjv.json", "bible-rv1909.json"):
        p = E.ROOT / "data" / f
        if p.exists():
            ids.update(v[0] for v in json.loads(p.read_text(encoding="utf-8"))["verses"])
    return ids


REF = re.compile(r"(?<![\w>])((?:[1-3]\s?)?[A-ZÁÉÍÓÚ][a-záéíóúñü]{0,14}\.?)\s?(\d{1,3}):(\d{1,3})(?:\s?[-–]\s?\d{1,3})?")


def link(html, ids):
    n = 0
    def rep(m):
        nonlocal n
        b = book_of(m.group(1))
        v = b * 1_000_000 + int(m.group(2)) * 1000 + int(m.group(3)) if b else 0
        if v not in ids:
            return m.group(0)
        n += 1
        return f'<a data-ref="{v}">{m.group(0)}</a>'
    # only in text, never inside a tag or an existing link
    parts = re.split(r"(<a\b.*?</a>|<[^>]+>)", html, flags=re.S)
    return "".join(p if p.startswith("<") else REF.sub(rep, p) for p in parts), n


def main(ids_wanted):
    ids = verse_set()
    reg_path = E.OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    for d in sorted(MODS.glob("*-es")):
        if ids_wanted and d.name not in ids_wanted:
            continue
        total, size = 0, 0
        for f in sorted(d.glob("*.json.gz")):
            data = json.loads(gzip.decompress(f.read_bytes()))
            for secs in data["chapters"].values():
                for s in secs:
                    s[2], n = link(re.sub(r'<a data-ref="\d+">(.*?)</a>', r"\1", s[2]), ids)  # idempotent: relink from plain text
                    total += n
            gz = gzip.compress(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0)
            f.write_bytes(gz)
            size += len(gz)
        for m in reg["modules"]:
            if m["abbr"] == d.name:
                m["version"] = int(m.get("version") or 1) + 1
                m["size"] = size
        print(f"{d.name}: {total} Scripture links")
    reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1:])

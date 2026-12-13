"""Church Fathers by verse: every Scripture reference in Schaff's Ante-Nicene Fathers
(10 vols) and Nicene & Post-Nicene Fathers (series 1 and 2), public domain, becomes an
excerpt anchored to that verse (same method as the Works shelf).

    python -I tools/modules/build_fathers.py
"""
import json, re, sys
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_modules as E  # noqa: E402


def main():
    c = E.db()
    vols = [(bid, t) for bid, t in c.execute("select id, title from books where kind='full' and (title like 'Ante-Nicene Fathers %' or title like 'Nicene and Post-Nicene Fathers %')")
            if "Catholic Edition" not in t]
    print(f"{len(vols)} volumes")
    secs, report = [], []
    for bid, title in sorted(vols, key=lambda x: x[1]):
        secs += E.export_refs_volume(c, bid, report)
    print("\n".join(report))
    # the volume's subject reads better than the series number in the source line
    secs = E.cap_refs(secs, per_verse=30)
    meta = {"name": "Church Fathers: Ante-Nicene and Nicene & Post-Nicene Fathers (by passage)", "short": "Church Fathers",
            "author": "Ante-Nicene and Nicene Fathers (ed. Schaff and Wace)", "kind": "refs", "era": "Church Fathers & Medieval", "year": 400,
            "lang": "en", "titles": [t for _, t in vols], "license": "Public domain",
            "source": "Schaff & Wace, Ante-Nicene Fathers and Nicene and Post-Nicene Fathers (1885-1900)"}
    m = E.write_module("church-fathers", meta, secs)
    reg_path = E.OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    reg["modules"] = [x for x in reg["modules"] if x["abbr"] != m["abbr"]] + [m]
    reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"church-fathers: {len(secs)} excerpts, {len(m['books'])} books, {m['size'] / 1e6:.1f} MB")


if __name__ == "__main__":
    main()

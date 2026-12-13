"""More public-domain English Bibles.

    python -I tools/build_more_bibles.py

  JPS     Jewish Publication Society Old Testament (1917)         eBible engjps
  RV      Revised Version (1885/1895)                             eBible eng-rv
  LXXE    Brenton's English Septuagint (1851)                     eBible eng-Brenton (Septuagint numbering)
  WBS     Noah Webster's Bible (1833)                             eBible engwebster
  BBE     Bible in Basic English (1949/1964)                      eBible engBBE
  WNT     Weymouth New Testament (1912)                           CrossWire Weymouth
  MURD    James Murdock's New Testament from the Syriac (1852)    CrossWire Murdock

Writes data/bible-<abbr>.json and adds them to data/manifest.json (lang "en").
"""
import json, sys, zipfile
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import build_spanish_bibles as SB  # noqa: E402  (fetch, sword_bible)

SWORD = [("WNT", "Weymouth New Testament (1912)", "Weymouth", "weymouth"),
         ("MURD", "Murdock's New Testament from the Syriac Peshitta (1852)", "Murdock", "murdock")]
EBIBLE = [("JPS", "Jewish Publication Society Old Testament (1917)", "engjps"),
          ("RV", "Revised Version (1885)", "eng-rv"),
          ("LXXE", "Brenton's English Septuagint (1851)", "eng-Brenton"),
          ("WBS", "Noah Webster's Bible (1833)", "engwebster"),
          ("BBE", "Bible in Basic English (1949/1964)", "engBBE")]
ORDER = ["KJV", "ASV", "WEB", "GNV", "YLT", "DBY", "DRA", "RV", "WBS", "JPS", "LXXE", "BBE", "WNT", "MURD"]


def main():
    import build_data as B
    manifest_path = ROOT / "data" / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    out = []
    for abbr, name, module, folder in SWORD:
        out.append((abbr, name, SB.sword_bible(module, folder)))
    for abbr, name, eid in EBIBLE:
        d = SB.RAW / "sword" / f"ebible-{eid}"
        if not d.exists():
            z = SB.fetch(f"https://ebible.org/Scriptures/{eid}_usfm.zip", SB.RAW / "sword" / f"ebible-{eid}.zip")
            with zipfile.ZipFile(z) as zf:
                zf.extractall(d)
        out.append((abbr, name, B.parse_usfm_dir(d, False)))
    for abbr, name, verses in out:
        verses = [v for v in verses if v[0] < 67_000_000]  # the 66 books (apocrypha left out)
        if not verses:
            print(f"{abbr}: NO VERSES"); continue
        f = f"bible-{abbr.lower()}.json"
        (ROOT / "data" / f).write_text(json.dumps({"abbr": abbr, "name": name, "strongs": False, "verses": verses}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        manifest["bibles"] = [b for b in manifest["bibles"] if b["abbr"] != abbr] + [{"abbr": abbr, "name": name, "strongs": False, "lang": "en", "file": f}]
        jn = next((v[1] for v in verses if v[0] == 43003016), next((v[1] for v in verses if v[0] == 19023001), ""))
        print(f"{abbr}: {len(verses)} verses, {len({v[0] // 1_000_000 for v in verses})} books | {jn[:110]}")
    es = [b for b in manifest["bibles"] if b.get("lang") == "es"]
    en = [b for b in manifest["bibles"] if b.get("lang") != "es"]
    en.sort(key=lambda b: ORDER.index(b["abbr"]) if b["abbr"] in ORDER else 99)
    manifest["bibles"] = en[:1] + es + en[1:]  # KJV, then the Spanish Bibles (as before), then the other English ones
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()

"""Full Hebrew and Greek lexicons keyed to Strong's numbers, shown in the Lexicon tab.

    python -I tools/modules/build_lexicons.py

  Greek:  G. Abbott-Smith, A Manual Greek Lexicon of the New Testament (1922), public domain
          (CrossWire SWORD module AbbottSmithStrongs, TEI; fetched into data-raw/sword/)
  Hebrew: Brown, Driver & Briggs, Hebrew and English Lexicon (1906), public domain text;
          digitization by the Open Scriptures Hebrew Bible Project, CC BY 4.0
          (github.com/openscriptures/HebrewLexicon: BrownDriverBriggs.xml + LexicalIndex.xml
          in data-raw/hebrewlexicon/)

Writes rust-sword-modules/lexicons/: index.json and lx-<G|H><n//200>.json.gz = {"G26": html}.
"""
import gzip, html, json, re, sys
from collections import defaultdict
from pathlib import Path
import xml.etree.ElementTree as ET
sys.stdout.reconfigure(encoding="utf-8")
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(ROOT / "tools"))
import sword_reader as R  # noqa: E402
import build_dicts as BD  # noqa: E402

OUT = ROOT.parent / "rust-sword-modules" / "lexicons"
NS = "{http://openscriptures.github.com/morphhb/namespace}"


def greek():
    base = ROOT / "data-raw" / "sword" / "AbbottSmithStrongs" / "modules" / "lexdict" / "zld" / "abbottsmithstrongs" / "dict"
    out = {}
    for _, t in R.ld_entries(base, compressed=True, rawld4=False):
        for n in re.findall(r'<entry n="[^"|]*\|(\d+)"', t):
            key = f"G{int(n)}"
            h = BD.to_html(t)
            out[key] = out[key] + h if key in out and h not in out[key] else h
    return out


def bdb_html(el):
    """BDB entry element -> small HTML (Hebrew words, linked references, senses)."""
    def walk(e):
        tag = e.tag.replace(NS, "")
        inner = html.escape(e.text or "") + "".join(walk(c) + html.escape(c.tail or "") for c in e)
        if tag == "status":
            return ""
        if tag == "w":
            return f'<span class="heb" lang="he">{inner}</span>'
        if tag == "ref":
            v = BD.osis_vid(e.get("r", "").split("-")[0])
            return f'<a data-ref="{v}">{inner}</a>' if v else inner
        if tag == "def":
            return f"<b>{inner}</b>"
        if tag in ("pos", "em", "foreign"):
            return f"<i>{inner}</i>"
        if tag == "sense":
            return f'</p><p>{html.escape(e.get("n", "") + ". ") if e.get("n") else ""}{inner}'
        return inner
    body = walk(el)
    body = re.sub(r"\s+", " ", body).strip()
    body = re.sub(r"(<p>\s*</p>)+", "", "<p>" + body + "</p>")
    return body.replace("<p> ", "<p>")


def hebrew():
    src = ROOT / "data-raw" / "hebrewlexicon"
    bdb = {}
    for e in ET.parse(src / "BrownDriverBriggs.xml").getroot().iter(f"{NS}entry"):
        bdb[e.get("id")] = e
    by_strong = defaultdict(list)
    for e in ET.parse(src / "LexicalIndex.xml").getroot().iter(f"{NS}entry"):
        x = e.find(f"{NS}xref")
        if x is not None and x.get("strong") and x.get("bdb") in bdb:
            for s in re.findall(r"\d+", x.get("strong")):
                if x.get("bdb") not in by_strong[int(s)]:
                    by_strong[int(s)].append(x.get("bdb"))
    out = {}
    for s, ids in by_strong.items():
        h = "".join(bdb_html(bdb[i]) for i in ids)
        if len(re.sub(r"<[^>]+>", "", h)) > 3:
            out[f"H{s}"] = h
    return out


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("lx-*.json.gz"):
        old.unlink()
    entries = {**greek(), **hebrew()}
    buckets = defaultdict(dict)
    for k, h in entries.items():
        buckets[f"lx-{k[0]}{int(k[1:]) // 200}.json.gz"][k] = h
    size = 0
    for f, m in sorted(buckets.items()):
        gz = gzip.compress(json.dumps(m, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0)
        (OUT / f).write_bytes(gz)
        size += len(gz)
    ix = {"v": 1, "files": sorted(buckets), "bucket": 200,
          "lex": {"G": {"name": "Abbott-Smith, Manual Greek Lexicon of the NT (1922)", "license": "Public domain (CrossWire)"},
                  "H": {"name": "Brown-Driver-Briggs Hebrew Lexicon (1906)", "license": "Public domain text; digitization © Open Scriptures Hebrew Bible Project, CC BY 4.0"}}}
    (OUT / "index.json").write_text(json.dumps(ix, ensure_ascii=False, indent=1), encoding="utf-8")
    g = sum(1 for k in entries if k[0] == "G")
    print(f"lexicons: {g} Greek, {len(entries) - g} Hebrew entries, {len(buckets)} files, {size / 1e6:.1f} MB")
    print("G26:", re.sub(r"<[^>]+>", "", entries.get("G26", ""))[:160])
    print("H430:", re.sub(r"<[^>]+>", "", entries.get("H430", ""))[:300])


if __name__ == "__main__":
    main()

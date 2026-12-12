"""Per-verse index of Spurgeon illustrations (from the spurgeon-illustrations bank).

    python -I tools/modules/build_illustrations.py

Each illustration is attached to its sermon's text and to any verses it cites.
Output: rust-sword-modules/illus/<BB>.json.gz = {"<verse id>": [[title, point, passage, citation, title_es, sermon], ...]}
"""
import ast, gzip, json, sys
from collections import defaultdict
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import export_modules as E  # noqa: E402

SRC = E.ROOT.parent / "spurgeon-illustrations" / "data" / "items_tagged.jsonl"
OUT = E.OUT / "illus"
PER_VERSE = 8

def lit(v):
    try:
        return ast.literal_eval(v) if isinstance(v, str) and v[:1] in "[{" else v
    except Exception:
        return v

def refs(text):
    out = []
    for b, c, v, v2 in E.bibleref.find_refs(text or ""):
        if c:
            out.append(E.vid(b, c, max(v, 1)))
    return out

def main():
    by_verse = defaultdict(list)
    n = 0
    for line in open(SRC, encoding="utf-8"):
        o = json.loads(line)
        targets = []
        st = refs(o.get("sermon_text") or "")
        targets += st[:1]
        for r in lit(o.get("scripture")) or []:
            targets += refs(r)[:1]
        targets = list(dict.fromkeys(targets))
        if not targets:
            continue
        es = lit(o.get("es")) or {}
        passage = (o.get("passage") or o.get("summary") or "").strip()
        if len(passage) > 900:
            passage = passage[:passage.rfind(" ", 0, 900)] + "…"
        rec = [o.get("title") or "", o.get("point") or "", passage, o.get("citation") or "",
               es.get("title", "") if isinstance(es, dict) else "", o.get("sermon") or ""]
        rank = 0 if o.get("passage_quality") == "exact" else 1
        for t in targets:
            by_verse[t].append((rank, rec))
        n += 1
    books = defaultdict(dict)
    for v, lst in by_verse.items():
        lst.sort(key=lambda x: x[0])
        books[v // 1_000_000][str(v)] = [r for _, r in lst[:PER_VERSE]]
    OUT.mkdir(parents=True, exist_ok=True)
    total = 0
    for b, d in books.items():
        data = gzip.compress(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9)
        (OUT / f"{b:02d}.json.gz").write_bytes(data)
        total += len(data)
    (OUT / "index.json").write_text(json.dumps({"v": int(__import__("time").time()), "books": sorted(books), "verses": len(by_verse), "illustrations": n,
        "source": "C. H. Spurgeon's sermons (public domain), via the Spurgeon Illustration Bank"}), encoding="utf-8")
    print(f"{n} illustrations on {len(by_verse)} verses, {len(books)} books, {total / 1e6:.1f} MB")

if __name__ == "__main__":
    main()

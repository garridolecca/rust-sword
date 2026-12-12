"""Which classic Puritan / Reformed commentaries are in library.db, and in which form."""
import json, sqlite3, sys
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
DB = r"C:\Users\rdpuser\ClaudeProject\logos-research\library.db"
c = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
reg = json.loads(Path(r"C:\Users\rdpuser\ClaudeProject\rust-sword-modules\registry.json").read_text(encoding="utf-8"))["modules"]
in_modules = {t for m in reg for t in m.get("titles", [])}
WANT = [  # (author surname, what to look for in the title or None for any commentary-like title)
    ("Henry, Matthew", None), ("Poole", None), ("Gill, John", None), ("Trapp", None), ("Manton", None),
    ("Goodwin, Thomas", None), ("Burroughs", None), ("Greenhill", None), ("Caryl", None), ("Dickson, David", None),
    ("Durham", None), ("Hutcheson", None), ("Gouge", None), ("Owen, John", "Hebrews"), ("Sibbes", None),
    ("Jenkyn", None), ("Perkins", None), ("Byfield", None), ("Burgess", None), ("Bayne", None), ("Hildersham", None),
    ("Brooks, Thomas", None), ("Watson, Thomas", None), ("Charnock", None), ("Flavel", None), ("Calvin", None),
    ("Luther", None), ("Henry, Philip", None), ("Bunyan", None), ("Edwards, Jonathan", None), ("Spurgeon", "Treasury"),
    ("Ryle", None), ("Hodge", None), ("Brown, John", None), ("Haldane", None), ("Lightfoot, John", None),
]
KEYS = ("Exposition", "Commentary", "Commentaries", "Notes", "Lectures", "Sermons on", "Treasury", "Annotations", "Expository", "Psalm", "Epistle", "Gospel", "Book of")
for author, must in WANT:
    rows = c.execute("select title, kind, npages from books where authors like ? order by title", (f"%{author}%",)).fetchall()
    rows = [r for r in rows if (must and must in r[0]) or (not must and any(k in r[0] for k in KEYS))]
    if not rows:
        print(f"## {author}: — none"); continue
    print(f"## {author}: {len(rows)}")
    for title, kind, n in rows[:14]:
        tag = "MODULE" if title in in_modules else ("full" if kind == "full" else "excerpt")
        print(f"   [{tag:7s}] {title[:95]} ({n} pp)")
    if len(rows) > 14: print(f"   … {len(rows) - 14} more")

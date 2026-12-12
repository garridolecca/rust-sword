"""Debug helper: print sample pages (heading, refs, text) of a library.db book."""
import sqlite3, sys
sys.stdout.reconfigure(encoding="utf-8")
DB = r"C:\Users\rdpuser\ClaudeProject\logos-research\library.db"
c = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
bid, n, skip = int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])
chars = int(sys.argv[4]) if len(sys.argv) > 4 else 500
print("=====", bid, c.execute("select title,authors,category,npages from books where id=?", (bid,)).fetchone())
for rowid, page, heading, text in c.execute(
        "select rowid,page,heading,text from pages where book_id=? order by rowid limit ? offset ?", (bid, n, skip)):
    refs = c.execute("select book,chapter,v1,v2 from refs where page_rowid=? limit 10", (rowid,)).fetchall()
    print(f"-- page {page} | heading: {heading!r:.160} | refs: {refs}")
    print(text[:chars].replace("\n", " / "))

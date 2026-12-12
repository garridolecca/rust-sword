"""Find free online copies (Internet Archive) of the books behind each module
and record them in module.json / registry.json as  "links": {short title: url}.

    python -I tools/modules/find_links.py            # all modules
    python -I tools/modules/find_links.py owen-works # only some

A link is kept only when the archive item's title shares most of its words
with the book title and the author's surname appears in the item's creator.
"""
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from export_modules import OUT, short_title  # noqa: E402

API = "https://archive.org/advancedsearch.php"
UA = {"User-Agent": "rust-sword-modules/1.0 (open-source Bible app; link finder)"}
STOP = set("the a an of and on in to with by for or his their being upon unto vol volume part".split())


def words(t):
    return [w for w in re.findall(r"[a-z]+", t.lower().replace("’", "'")) if w not in STOP and len(w) > 2]


def main_title(t):
    t = re.sub(r"\(.*?\)", " ", t)
    t = re.split(r"[:;]", t)[0]
    return re.sub(r",?\s*(Volume|Vol\.|Part)\s+\w+.*$", "", t).strip()


def search(title, surname, rows=8):
    q = f'title:({" ".join(words(main_title(title))[:8])}) AND mediatype:texts'
    if surname:
        q += f" AND creator:({surname})"
    params = [("q", q), ("fl[]", "identifier"), ("fl[]", "title"), ("fl[]", "creator"), ("fl[]", "downloads"),
              ("rows", str(rows)), ("output", "json"), ("sort[]", "downloads desc")]
    url = API + "?" + urllib.parse.urlencode(params)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return json.load(r)["response"]["docs"]


def best_match(title, surname):
    want = set(words(main_title(title)))
    if len(want) < 2:
        return None
    for attempt in range(3):
        try:
            docs = search(title, surname, 50 if re.search(r"(Volume|Vol[.])", title) else 8)
            break
        except Exception:
            time.sleep(2 + attempt * 3)
    else:
        return None
    vol = re.search(r"(?:Volume|Vol\.)\s+(\d+|[IVXL]+)", title)
    vol = vol.group(1) if vol else None
    good = []
    for d in docs:
        t = d.get("title", "")
        t = t if isinstance(t, str) else " ".join(t)
        have = set(words(t))
        creator = d.get("creator", "")
        creator = " ".join(creator) if isinstance(creator, list) else str(creator)
        if not have:
            continue
        cover = len(want & have) / len(want)          # the book's words found in the item title
        precision = len(want & have) / len(have)      # the item title isn't about something else
        if cover >= 0.75 and precision >= 0.5 and (not surname or surname.lower() in creator.lower()):
            good.append((d, t))
    if not good:
        return None
    if vol:
        n = vol if vol.isdigit() else None
        for d, t in good:
            ident = d["identifier"].lower()
            if n and (re.search(rf"(v|vol|volume)\.?\s*0*{n}", t, re.I) or re.search(rf"(?<!\d)0*{n}(?!\d)", ident)):
                return f"https://archive.org/details/{d['identifier']}"
    return f"https://archive.org/details/{good[0][0]['identifier']}"


def main(only):
    reg_path = OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    total = found = 0
    for m in reg["modules"]:
        if only and m["abbr"] not in only:
            continue
        surname = re.split(r"[ ,]", (m.get("author") or "").strip())[-1] if m.get("author") else ""
        if m["abbr"] == "jfb":
            surname = "Jamieson"
        links = {} if "--fresh" in sys.argv else dict(m.get("links") or {})
        for title in m.get("titles", []):
            key = short_title(title)
            if key in links:
                continue
            total += 1
            url = best_match(title, surname)
            if url:
                links[key] = url
                found += 1
            time.sleep(0.4)
        m["links"] = links
        m["version"] = max(int(m.get("version") or 1), 2)
        mod_json = OUT / "modules" / m["abbr"] / "module.json"
        if mod_json.exists():
            mj = json.loads(mod_json.read_text(encoding="utf-8"))
            mj["links"], mj["version"] = links, m["version"]
            mod_json.write_text(json.dumps(mj, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{m['abbr']}: {len(links)}/{len(m.get('titles', []))} volumes linked")
        reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"looked up {total} volumes, found {found}")


if __name__ == "__main__":
    main({a for a in sys.argv[1:] if not a.startswith("--")})

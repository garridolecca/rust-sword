"""Matthew Poole, Annotations upon the Holy Bible (1683-85), public domain, from the
chapter pages of Bible Hub's "Matthew Poole's Commentary".

    python -I tools/modules/import_poole.py fetch    # polite crawl (1.5 s apart), cached in data-raw/poole/
    python -I tools/modules/import_poole.py build    # module "poole"

Pages are followed by their "next chapter" link from Genesis 1 to Revelation 22; the book
number advances whenever the book part of the address changes. Each verse block starts
at <div class="versenum">.
"""
import html, json, re, sys, time, urllib.request
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_modules as E  # noqa: E402

RAW = Path(__file__).resolve().parents[2] / "data-raw" / "poole"
RAW.mkdir(parents=True, exist_ok=True)
BASE = "https://biblehub.com/commentaries/poole/"


def get(url):
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Rust-Sword public-domain importer)"})
            return urllib.request.urlopen(req, timeout=40).read().decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001
            wait = 10 * (attempt + 1)
            print(f"  retry {url} in {wait}s ({e})", flush=True)
            time.sleep(wait)
    raise RuntimeError(url)


def fetch():
    order = RAW / "order.json"
    pages = json.loads(order.read_text()) if order.exists() else []
    path = pages[-1][2] if pages else "genesis/1.htm"
    book, last_slug = (pages[-1][0], pages[-1][2].split("/")[0]) if pages else (0, None)
    if pages:  # resume after the last saved page
        h = (RAW / pages[-1][2].replace("/", "_")).read_text(encoding="utf-8")
        nxt = re.search(r'title="[^"]+">&#9658;</a>', h)
        path = re.search(r'href="\.\./([^"]+)" title="[^"]+">&#9658;', h).group(1) if nxt else None
    while path:
        slug = path.split("/")[0]
        if slug != last_slug:
            book += 1; last_slug = slug
            if book > 66:
                break
        ch = int(re.search(r"(\d+)\.htm", path).group(1))
        f = RAW / path.replace("/", "_")
        h = f.read_text(encoding="utf-8") if f.exists() else get(BASE + path)
        if not f.exists():
            f.write_text(h, encoding="utf-8"); time.sleep(1.5)
        pages.append([book, ch, path])
        order.write_text(json.dumps(pages))
        if len(pages) % 50 == 0:
            print(f"  {len(pages)} pages · {path}", flush=True)
        m = re.search(r'href="\.\./([^"]+)" title="[^"]+">&#9658;', h)
        path = m.group(1) if m else None
        if path and path.startswith("genesis/1.htm"):
            break
    print(f"fetched {len(pages)} chapters", flush=True)


def clean(fragment):
    t = re.sub(r'<span class="p">.*?</span>', "\n", fragment, flags=re.S)
    t = re.sub(r"<br\s*/?>", "\n", t)
    t = re.sub(r'<span class="bld">(.*?)</span>', lambda m: m.group(1) if REF.search(m.group(1)) else f"<b>{m.group(1).strip()}</b> ", t, flags=re.S)
    t = re.sub(r'<span class="ital">(.*?)</span>', r"<i>\1</i>", t, flags=re.S)
    t = re.sub(r"<(?!/?[ib]\b)[^>]+>", "", t)
    t = html.unescape(t)
    paras = [re.sub(r"\s+", " ", p).strip() for p in t.split("\n")]
    out = []
    for p in paras:
        if not p:
            continue
        p = html.escape(p, quote=False)
        for tg in "ib":
            p = p.replace(f"&lt;{tg}&gt;", f"<{tg}>").replace(f"&lt;/{tg}&gt;", f"</{tg}>")
        p = REF.sub(lambda m: linkref(m.group(0)), p)
        out.append(f"<p>{p}</p>")
    return "".join(out)


REF = re.compile(r"\b(?:[1-3] ?)?[A-Z][a-z]{1,6} \d+:\d+(?:-\d+)?")


def linkref(s):
    found = E.bibleref.find_refs(re.sub(r"^([1-3])([A-Z])", r"\1 \2", s))
    if not found:
        return s
    b, c, v, _ = found[0]
    return f'<a data-ref="{E.vid(b, c, max(v, 1))}">{s}</a>'


def build():
    pages = json.loads((RAW / "order.json").read_text())
    secs = []
    for book, ch, path in pages:
        h = (RAW / path.replace("/", "_")).read_text(encoding="utf-8")
        i = h.find('<div class="chap">')
        j = h.find('<div id="botbox"', i)
        body = h[i:j if j > 0 else None]
        blocks = re.split(r'<div class="versenum"><a href="[^"]*">[^<]*?(\d+):(\d+)(?:-(\d+))?</a></div>', body)
        for k in range(1, len(blocks) - 3, 4):
            v0 = int(blocks[k + 1]); v1 = int(blocks[k + 2] or v0)
            content = re.sub(r'^\s*<div class="verse">.*?</div>', "", blocks[k + 3], flags=re.S)
            content = re.split(r'<div class="(?:cmt|copy|vheading|padbot)|<script|<div id="', content)[0]
            text = clean(content)
            if len(re.sub(r"<[^>]+>", "", text)) > 3 and "No notes from Poole" not in text:
                secs.append([E.vid(book, ch, v0), E.vid(book, ch, v1), text, f"Poole on {book}:{ch}"])
    meta = {"name": "Matthew Poole, Annotations upon the Holy Bible", "short": "Poole", "author": "Matthew Poole",
            "kind": "verse", "era": "Puritans", "year": 1685, "lang": "en", "titles": ["Annotations upon the Holy Bible"],
            "license": "Public domain", "source": "Text of the 1685 Annotations as published on Bible Hub"}
    m = E.write_module("poole", meta, secs)
    reg_path = E.OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    reg["modules"] = [x for x in reg["modules"] if x["abbr"] != m["abbr"]] + [m]
    reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"poole: {len(secs)} sections, {len(m['books'])} books, {m['size'] / 1e6:.1f} MB")


if __name__ == "__main__":
    fetch() if sys.argv[1:] == ["fetch"] else build()

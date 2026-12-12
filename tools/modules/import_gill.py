"""Import John Gill, Exposition of the Entire Bible (public domain) from
sacred-texts.com as a verse-by-verse Rust-Sword module.

    python -I tools/modules/import_gill.py          # download (cached, polite) + build

Each chapter page marks every verse with <a id="an_NNN">; text up to the next
marker belongs to that verse. Text before the first marker (Gill's chapter
introduction) and the book introductions become whole-chapter sections.
"""
import html as htmlmod
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import export_modules as E  # noqa: E402

SITEMAP = "https://sacred-texts.com/sitemaps/legacy-3.xml"
BASE = "https://sacred-texts.com/book/exposition-of-the-old-and-new-testament/"
UA = {"User-Agent": "rust-sword-modules/1.0 (open-source Bible app; one-time import of a public-domain text)"}
CACHE = E.ROOT / "data-raw" / "gill"
CACHE.mkdir(parents=True, exist_ok=True)


def get(url, path=None):
    """Cached, polite GET: 2 s between requests; on HTTP 429 wait as the site asks."""
    if path and path.exists():
        return path.read_text(encoding="utf-8")
    err = None
    for attempt in range(8):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                t = r.read().decode("utf-8", "replace")
            if path:
                path.write_text(t, encoding="utf-8")
            time.sleep(2.0)
            return t
        except urllib.error.HTTPError as e:
            err = e
            wait = int(e.headers.get("Retry-After") or 0) or 60 * (attempt + 1)
            print(f"  {e.code} on {url.rsplit('/', 1)[1]}; waiting {wait}s", flush=True)
            time.sleep(min(wait, 600))
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"{url}: {err}")


SPECIAL = {"1-kings-1-samuel": 9, "2-kings-2-samuel": 10, "3-kings-1-kings": 11, "4-kings-2-kings": 12,
           "song-of-solomon-canticles": 22}  # the site uses the old Vulgate-style names


def book_of_slug(slug):
    if slug in SPECIAL:
        return SPECIAL[slug]
    name = slug.replace("-", " ")
    name = {"song of solomon": "song of songs", "song of songs": "song of songs"}.get(name, name)
    b = E.bibleref._book(name)
    if b:
        return b[0]
    for i, full in enumerate(E.BOOK_NAMES):
        if full.lower().replace(" ", "") == name.replace(" ", ""):
            return i + 1
    return None


def pages():
    xml = get(SITEMAP, CACHE / "sitemap.xml")
    urls = re.findall(r"<loc>(https://sacred-texts\.com/book/exposition-of-the-old-and-new-testament/[^<]+)</loc>", xml)
    out = []
    for u in urls:
        slug = u.rsplit("/", 1)[1]
        m = re.match(r"(.+?)-\1-(chapter-(\d+)|introduction)$", slug)
        if not m:
            continue
        b = book_of_slug(m.group(1))
        if not b:
            print("  ? unknown book slug", slug)
            continue
        ch = int(m.group(3)) if m.group(3) else 0
        out.append((b, ch, u, slug))
    return sorted(set(out))


MARK = re.compile(r'<p><a href="/book/king-james-version-bible/[^"#]+#(\d+)">[^<]*</a></p>\s*<p><span><a id="an_\d+"[^>]*>[^<]*</a></span></p>')


def clean(fragment):
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", fragment, flags=re.S)
    t = re.sub(r"</p>\s*<p[^>]*>", "\n\n", t)
    t = htmlmod.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"[ \t]+", " ", t)
    paras = [p.strip() for p in re.split(r"\n\s*\n", t) if p.strip()]
    return "\n\n".join(paras)


def main_content(page):
    i = page.find("<p>")
    j = max(page.rfind("</p>"), i)
    for stop in ("<nav", "<footer", 'class="pagination', "Read the full"):
        k = page.find(stop, i + 1)
        if 0 < k < j:
            j = k
    return page[i:j]


def build():
    secs = []
    plist = pages()
    print(f"{len(plist)} pages")
    for n, (b, ch, url, slug) in enumerate(plist, 1):
        page = get(url, CACHE / f"{slug}.html")
        body = main_content(page)
        if ch == 0:  # book introduction
            text = clean(body)
            if text:
                secs.append([E.vid(b, 1, 1), E.vid(b, 1, 999), E.to_html(text), "Gill, introduction"])
            continue
        marks = list(MARK.finditer(body))
        intro = clean(body[: marks[0].start()] if marks else body)
        if intro and len(intro) > 120:
            secs.append([E.vid(b, ch, 1), E.vid(b, ch, 999), E.to_html(intro), f"Gill, introduction to chapter {ch}"])
        for k, m in enumerate(marks):
            v = int(m.group(1))
            end = marks[k + 1].start() if k + 1 < len(marks) else len(body)
            text = clean(body[m.end():end])
            if text:
                secs.append([E.vid(b, ch, v), E.vid(b, ch, v), E.to_html(text), "Gill, Exposition of the Entire Bible"])
        if n % 100 == 0:
            print(f"  {n}/{len(plist)} pages, {len(secs)} sections", flush=True)
    meta = {"name": "John Gill, Exposition of the Entire Bible", "short": "Gill", "author": "John Gill", "kind": "verse",
            "era": "18th century", "year": 1763, "titles": ["Exposition of the Entire Bible"], "license": "Public domain",
            "source": "sacred-texts.com (public domain)"}
    m = E.write_module("gill-exposition", meta, secs)
    reg_path = E.OUT / "registry.json"
    reg = json.loads(reg_path.read_text(encoding="utf-8"))
    reg["modules"] = [x for x in reg["modules"] if x["abbr"] != m["abbr"]] + [m]
    reg_path.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"gill-exposition: {len(secs)} sections, {len(m['books'])} books, {m['size'] / 1e6:.1f} MB")


if __name__ == "__main__":
    build()

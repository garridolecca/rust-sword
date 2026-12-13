"""Word-study index + Spanish glosses for the interlinear.

    python -I tools/modules/build_wordstudy.py      (after build_interlinear.py)

1. Spanish glosses: the Reina-Valera 1909 has no Strong's numbers, so each Hebrew/Greek
   word is aligned to the RV1909 wording of the same verse statistically: the Dice
   association between a Strong's number and a Spanish word over all 31,000 verses, then
   in each verse the Spanish word most associated with that Strong's number (if strong
   enough). Stored as the 5th field of each interlinear word.
2. Word study: for every Strong's number, its count, inflected forms, English (KJV) and
   Spanish renderings, distribution by book and the verses where it occurs.

Output: interlinear/<BB>.json.gz rewritten with [word, strong, morph, gloss, gloss_es]
        interlinear/ws-<H|G><n // 100>.json.gz = {"H7225": {n, forms, en, es, books, refs}}
        interlinear/index.json gains "es" and "ws"
"""
import gzip, json, re, sys, time, unicodedata
from collections import Counter, defaultdict
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[2]
IL = ROOT.parent / "rust-sword-modules" / "interlinear"
STOP = set(("el la los las lo un una unos unas de del al y e o u a en por para con sin que se su sus mi mis tu tus le les me te nos os "
            "es son fue era ser como mas más pero ni ya no si sí este esta estos estas ese esa aquel aquella cual cuales quien "
            "porque pues cuando donde entonces así tambien también todo toda todos todas").split())


NOGLOSS = {"G3588", "H853"}  # the article and the object marker have no Spanish word of their own


def norm(w):
    return unicodedata.normalize("NFC", w.lower())


def main():
    t0 = time.time()
    rv = {v: [norm(w) for w in re.findall(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+", re.sub(r"\{[^}]*\}", "", t))]
          for v, t in json.load(open(ROOT / "data" / "bible-rv1909.json", encoding="utf-8"))["verses"]}
    cased = Counter()
    for v, t in json.load(open(ROOT / "data" / "bible-rv1909.json", encoding="utf-8"))["verses"]:
        for i, w in enumerate(re.findall(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+", re.sub(r"\{[^}]*\}", "", t))):
            if i:  # the first word of a verse is capitalised anyway
                cased[unicodedata.normalize("NFC", w)] += 1
    CASE = {}
    for w, n in cased.most_common():
        CASE.setdefault(norm(w), w)
    books = {}
    for b in range(1, 67):
        books[b] = json.loads(gzip.decompress((IL / f"{b:02d}.json.gz").read_bytes()))
    # association counts
    cs, cw, csw = Counter(), Counter(), Counter()
    for b, verses in books.items():
        for vid, words in verses.items():
            toks = {w for w in rv.get(int(vid), []) if w not in STOP and len(w) > 1}
            strongs = {w[1] for w in words if w[1]}
            for w in toks:
                cw[w] += 1
            for s in strongs:
                cs[s] += 1
                for w in toks:
                    csw[(s, w)] += 1
    print(f"counted {len(csw)} pairs in {time.time() - t0:.0f}s", flush=True)
    dice = lambda s, w: 2 * csw[(s, w)] / (cs[s] + cw[w])
    best_by_strong = defaultdict(list)
    for (s, w), n in csw.items():
        if n >= 2:
            best_by_strong[s].append((dice(s, w), w))
    top = {s: sorted(lst, reverse=True)[:3] for s, lst in best_by_strong.items()}
    # contextual Spanish gloss per word + word-study tables
    ws = defaultdict(lambda: {"n": 0, "forms": Counter(), "en": Counter(), "es": Counter(), "books": Counter(), "refs": []})
    aligned = 0
    for b, verses in books.items():
        for vid, words in verses.items():
            toks = [w for w in rv.get(int(vid), []) if w not in STOP and len(w) > 1]
            # competitive linking: strongest (word, Spanish token) pairs first, each token used once
            avail = Counter(toks)
            pairs = sorted(((dice(w[1], t), i, t) for i, w in enumerate(words) if w[1] and w[1] not in NOGLOSS for t in avail), reverse=True)
            got = {}
            for sc, i, t in pairs:
                if sc < 0.12:
                    break
                if i in got or avail[t] <= 0:
                    continue
                got[i] = t
                avail[t] -= 1
            for i, w in enumerate(words):
                s = w[1]
                es = got.get(i, "")
                es = CASE.get(es, es)
                w[4:] = [es]
                aligned += bool(es)
                if s:
                    e = ws[s]
                    e["n"] += 1
                    e["forms"][w[0]] += 1
                    if w[3]:
                        e["en"][w[3].lower()] += 1
                    if es:
                        e["es"][es] += 1
                    e["books"][b] += 1
                    if not e["refs"] or e["refs"][-1] != int(vid):
                        e["refs"].append(int(vid))
        (IL / f"{b:02d}.json.gz").write_bytes(gzip.compress(json.dumps(verses, ensure_ascii=False, separators=(",", ":")).encode(), 9))
    total = sum(len(ws_["refs"]) for ws_ in ws.values())
    print(f"aligned {aligned} words to Spanish; {len(ws)} lemmas, {total} verse refs", flush=True)
    buckets = defaultdict(dict)
    for s, e in ws.items():
        buckets[f"{s[0]}{int(s[1:]) // 100}"][s] = {"n": e["n"], "forms": e["forms"].most_common(30), "en": e["en"].most_common(15),
                                                    "es": e["es"].most_common(15), "books": sorted(e["books"].items()), "refs": e["refs"]}
    for k, m in buckets.items():
        (IL / f"ws-{k}.json.gz").write_bytes(gzip.compress(json.dumps(m, ensure_ascii=False, separators=(",", ":")).encode(), 9))
    ix = json.loads((IL / "index.json").read_text(encoding="utf-8"))
    ix.update({"v": int(time.time()), "wsFiles": sorted(f"ws-{k}.json.gz" for k in buckets), "es": "Spanish from the Reina-Valera 1909, aligned statistically (may miss or misplace a word)", "ws": True})
    (IL / "index.json").write_text(json.dumps(ix, ensure_ascii=False), encoding="utf-8")
    print(f"done in {time.time() - t0:.0f}s; {len(buckets)} word-study files")


if __name__ == "__main__":
    main()

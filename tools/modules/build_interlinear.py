"""Interlinear data: every Hebrew and Greek word with its Strong's number, parsing and the
English the KJV uses for it in that verse.

    python -I tools/modules/build_interlinear.py

Sources (both free to redistribute):
  Hebrew  Open Scriptures Hebrew Bible (WLC + lemma/morphology), CC BY 4.0
          data-raw/morphhb/morphhb-master/wlc/*.xml   (github.com/openscriptures/morphhb)
  Greek   Robinson-Pierpont Byzantine Textform 2018 (2023 adjustments), public domain
          data-raw/byz/... strongs/*.BP5 + editions csv (github.com/byztxt/byzantine-majority-text)

The Hebrew uses Masoretic verse numbers; verses are aligned to the KJV numbering the app uses
by matching the Strong's numbers of each verse with the KJV's (a monotone alignment per book),
so Psalm titles, Joel 2/3, Malachi 4 and the other known differences land on the right verse.

Output: rust-sword-modules/interlinear/<BB>.json.gz = {"<vid>": [[word, strong, morph, gloss], ...]}
        rust-sword-modules/interlinear/index.json
"""
import csv, gzip, json, re, sys, time
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data-raw"
OUT = ROOT.parent / "rust-sword-modules" / "interlinear"
OSIS = ("Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam "
        "Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal").split()
NT = "MAT MAR LUK JOH ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAM 1PE 2PE 1JO 2JO 3JO JUD REV".split()
PREFIX = {"b": "in", "c": "and", "d": "the", "k": "like", "l": "to", "m": "from", "s": "that", "i": "?"}
CANTILLATION = re.compile("[֑-ֽ֯]")
TAG = re.compile(r"\{([HG]\d+)\}")


def kjv():
    verses = json.load(open(ROOT / "data" / "bible-kjv.json", encoding="utf-8"))["verses"]
    out = {}
    for vid, text in verses:
        gl, last = {}, 0
        for m in TAG.finditer(text):
            seg = re.sub(r"[^\w' -]", " ", text[last:m.start()]).strip()
            seg = re.sub(r"\s+", " ", seg)
            if seg:
                gl.setdefault(m.group(1), []).append(seg)
            elif m.group(1) not in gl:
                gl[m.group(1)] = []
            last = m.end()
        out[vid] = gl
    return out


def hebrew_book(b):
    """[(mt_chapter, mt_verse, words)] in order."""
    x = (RAW / "morphhb" / "morphhb-master" / "wlc" / f"{OSIS[b - 1]}.xml").read_text(encoding="utf-8")
    x = re.sub(r"<note\b.*?</note>", "", x, flags=re.S)
    out = []
    for m in re.finditer(r'<verse osisID="[^.]+\.(\d+)\.(\d+)">(.*?)</verse>', x, re.S):
        words = []
        for w in re.finditer(r'<w\b([^>]*)>(.*?)</w>', m.group(3), re.S):
            attrs = dict(re.findall(r'(\w+)="([^"]*)"', w.group(1)))
            parts = attrs.get("lemma", "").split("/")
            nums = [re.match(r"\d+", p).group() for p in parts if re.match(r"\d+", p)]
            pre = [PREFIX.get(p, "") for p in parts if p in PREFIX]
            text = CANTILLATION.sub("", re.sub(r"<[^>]+>", "", w.group(2))).replace("/", "")
            words.append([text, f"H{nums[-1]}" if nums else "", attrs.get("morph", ""), " ".join(p for p in pre if p)])
        out.append((int(m.group(1)), int(m.group(2)), words))
    return out


def align(book, mt, kjv_ids, kjvgl):
    """Monotone alignment of MT verses to KJV verse ids by Strong's overlap (+ same-number bonus)."""
    ks = [set(kjvgl.get(v, {})) for v in kjv_ids]
    n, m = len(mt), len(kjv_ids)
    NEG = -1e9
    best = [[NEG] * m for _ in range(n)]
    back = [[0] * m for _ in range(n)]
    sim = lambda i, j: (lambda a, b: len(a & b) / (len(a | b) or 1))({w[1] for w in mt[i][2] if w[1]}, ks[j]) + \
        (0.15 if (mt[i][0], mt[i][1]) == (kjv_ids[j] // 1000 % 1000, kjv_ids[j] % 1000) else 0)
    for i in range(n):
        c0 = round(i * m / n); lo, hi = max(0, c0 - 80), min(m, c0 + 80)
        for j in range(lo, hi):
            s = sim(i, j)
            if i == 0:
                best[i][j] = s - 0.05 * j
                continue
            # previous MT verse on the same KJV verse (merge), the one before (normal) or two before (KJV split)
            cand = [(best[i - 1][j] - 0.2, j), (best[i - 1][j - 1] if j else NEG, j - 1), (best[i - 1][j - 2] - 0.1 if j > 1 else NEG, j - 2)]
            v, pj = max(cand)
            best[i][j], back[i][j] = v + s, pj
    j = max(range(m), key=lambda j: best[n - 1][j])
    res = [0] * n
    for i in range(n - 1, -1, -1):
        res[i] = j
        j = back[i][j]
    return [kjv_ids[j] for j in res]


def greek_book(code):
    base = next((RAW / "byz").glob("*/data/raw/repo/rp2018-2023"))
    bp5 = next(base.glob(f"strongs/*_{code}.BP5")).read_text(encoding="utf-8", errors="replace")
    acc_path = next((RAW / "byz").glob(f"*/editions/rp2018-2023/csv/accented/no-variants/{code}.csv"))
    acc = {(int(r["chapter"]), int(r["verse"])): r["text"] for r in csv.DictReader(open(acc_path, encoding="utf-8"))}
    out, mismatch = [], 0
    for m in re.finditer(r"^(\d+)\.(\d+)\s+(.*?)(?=^\d+\.\d+\s|\Z)", bp5, re.M | re.S):
        c, v = int(m.group(1)), int(m.group(2))
        toks = re.findall(r"([a-z]+)((?:\s+\d+)+)\s+\{([^}]+)\}", m.group(3))
        words = [[beta(w), "G" + nums.split()[0], morph, ""] for w, nums, morph in toks]
        real = [re.sub(r"[^\wͰ-Ͽἀ-῿]", "", t) for t in acc.get((c, v), "").replace("¶", " ").split()]
        real = [t for t in real if t]
        if len(real) == len(words):
            for wd, r in zip(words, real):
                wd[0] = r
        else:
            mismatch += 1
        out.append((c, v, words))
    return out, mismatch


GK = dict(zip("abgdezhqiklmncoprstufxyw", "αβγδεζηθικλμνξοπρστυφχψω"))


def beta(w):
    s = "".join(GK.get(ch, ch) for ch in w)
    return re.sub(r"σ\b", "ς", s)


def main():
    t0 = time.time()
    gl = kjv()
    by_book = {}
    for vid in gl:
        by_book.setdefault(vid // 1_000_000, []).append(vid)
    OUT.mkdir(parents=True, exist_ok=True)
    total = 0
    for b in range(1, 67):
        kjv_ids = sorted(by_book.get(b, []))
        if b <= 39:
            mt = hebrew_book(b)
            target = align(b, mt, kjv_ids, gl)
            note = ""
        else:
            mt, mis = greek_book(NT[b - 40])
            target = [b * 1_000_000 + c * 1000 + v for c, v, _ in mt]
            note = f" ({mis} verses without accents)" if mis else ""
        verses = {}
        for (c, v, words), vid in zip(mt, target):
            g, seen = gl.get(vid, {}), {}
            same = {}
            for w in words:
                same[w[1]] = same.get(w[1], 0) + 1
            for w in words:
                segs = g.get(w[1]) or []
                k = seen[w[1]] = seen.get(w[1], -1) + 1
                if segs and len(segs) == same[w[1]]:
                    w[3] = segs[k]
                elif segs:
                    w[3] = " … ".join(dict.fromkeys(segs))
            verses.setdefault(str(vid), []).extend(words)
        (OUT / f"{b:02d}.json.gz").write_bytes(gzip.compress(json.dumps(verses, ensure_ascii=False, separators=(",", ":")).encode(), 9))
        total += sum(len(w) for w in verses.values())
        moved = sum(1 for (c, v, _), vid in zip(mt, target) if (c, v) != (vid // 1000 % 1000, vid % 1000))
        print(f"{b:02d} {len(verses)} verses{note}{f', {moved} renumbered' if moved else ''}", flush=True)
    (OUT / "index.json").write_text(json.dumps({"v": int(time.time()), "words": total,
        "ot": "Open Scriptures Hebrew Bible (WLC, morphology), CC BY 4.0",
        "nt": "Robinson-Pierpont Byzantine Textform 2018, public domain",
        "gloss": "English from the KJV words tagged with the same Strong's number"}), encoding="utf-8")
    print(f"done: {total} words in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()

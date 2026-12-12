"""Places (OpenBible.info Bible Geocoding Data, CC-BY 4.0) and dated events
(Theographic Bible Metadata, CC-BY-SA 4.0) for the Map and Timeline tabs.

    python -I tools/modules/build_geo.py
Output: rust-sword-modules/geo/places.json  {"<id>": [name, lon, lat, type, confidence]}
        geo/v-<BB>.json.gz {"<verse id>": [place ids]}, geo/events.json [[year, title, verse id], ...]
"""
import gzip, json, sys, time
from collections import defaultdict
from pathlib import Path
sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data-raw" / "geo"
OUT = ROOT.parent / "rust-sword-modules" / "geo"

def lonlat(o):
    for idf in o.get("identifications") or []:
        for r in idf.get("resolutions") or []:
            ll = r.get("lonlat")
            if ll:
                lon, lat = map(float, ll.split(","))
                return round(lon, 4), round(lat, 4), idf.get("score", {}).get("vote_average", 0) if isinstance(idf.get("score"), dict) else 0
    return None

def main():
    places, by_verse = {}, defaultdict(lambda: defaultdict(list))
    for line in open(RAW / "ancient.jsonl", encoding="utf-8"):
        o = json.loads(line)
        ll = lonlat(o)
        if not ll:
            continue
        pid = o["id"]
        places[pid] = [o.get("friendly_id", pid), ll[0], ll[1], (o.get("types") or ["place"])[0], ll[2]]
        for v in o.get("verses") or []:
            s = v.get("sort")
            if s and len(s) == 8:
                vid = int(s[:2]) * 1_000_000 + int(s[2:5]) * 1000 + int(s[5:])
                lst = by_verse[int(s[:2])][str(vid)]
                if pid not in lst: lst.append(pid)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "places.json").write_text(json.dumps(places, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    for b, d in by_verse.items():
        (OUT / f"v-{b:02d}.json.gz").write_bytes(gzip.compress(json.dumps(d, separators=(",", ":")).encode(), 9))
    events = []
    for e in json.load(open(RAW / "events.json", encoding="utf-8")):
        f = e.get("fields", e)
        try:
            year = int(float(f.get("startDate")))
        except (TypeError, ValueError):
            continue
        vs = str(f.get("verseSort") or "")
        if len(vs) != 8:
            continue
        events.append([year, f.get("title", ""), int(vs[:2]) * 1_000_000 + int(vs[2:5]) * 1000 + int(vs[5:])])
    events.sort()
    (OUT / "events.json").write_text(json.dumps(events, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "index.json").write_text(json.dumps({"v": int(time.time()), "places": len(places), "events": len(events), "books": sorted(by_verse),
        "credits": "Places: OpenBible.info Bible Geocoding Data (CC-BY 4.0). Events: Theographic Bible Metadata (CC-BY-SA 4.0)."}), encoding="utf-8")
    print(f"{len(places)} places on {sum(len(d) for d in by_verse.values())} verses; {len(events)} dated events")

if __name__ == "__main__":
    main()

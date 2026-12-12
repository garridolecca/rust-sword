"""Cache-busting for the web build: give every deploy new script/style URLs
(app.js?v=<stamp>, import "./api.js?v=<stamp>", ...) so browsers never mix
old and new files.   python tools/stamp_dist.py <stamp>"""
import re
import sys
from pathlib import Path

stamp = sys.argv[1]
dist = Path(__file__).resolve().parent.parent / "dist"

index = dist / "index.html"
s = index.read_text(encoding="utf-8")
s = re.sub(r'(src|href)="(app\.js|styles\.css)"', lambda m: f'{m.group(1)}="{m.group(2)}?v={stamp}"', s)
index.write_text(s, encoding="utf-8")

for js in dist.glob("*.js"):
    t = js.read_text(encoding="utf-8")
    t = re.sub(r'from "\./([\w/-]+\.js)"', lambda m: f'from "./{m.group(1)}?v={stamp}"', t)
    t = re.sub(r'import\("\./([\w/-]+\.js)"\)', lambda m: f'import("./{m.group(1)}?v={stamp}")', t)
    js.write_text(t, encoding="utf-8")
print(f"stamped dist with v={stamp}")

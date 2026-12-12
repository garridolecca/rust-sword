#!/usr/bin/env bash
# Build the web app (WASM engine + UI + data) into dist/ for GitHub Pages.
set -euo pipefail
cd "$(dirname "$0")/.."
wasm-pack build crates/rsword-wasm --release --target web --out-dir ../../ui/pkg --no-typescript
mkdir -p dist   # CI starts from a clean checkout; locally files are overwritten in place
cp -r ui/* dist/
mkdir -p dist/data && cp -r data/. dist/data/
touch dist/.nojekyll
# cache-busting: every deploy gets new script/style URLs, so browsers never mix old and new files
STAMP=$(git rev-parse --short HEAD 2>/dev/null || date +%s)
python3 tools/stamp_dist.py "$STAMP" 2>/dev/null || python tools/stamp_dist.py "$STAMP"
echo "dist/ ready: $(du -sh dist | cut -f1)"

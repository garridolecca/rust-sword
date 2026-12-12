#!/usr/bin/env bash
# Build the web app (WASM engine + UI + data) into dist/ for GitHub Pages.
set -euo pipefail
cd "$(dirname "$0")/.."
wasm-pack build crates/rsword-wasm --release --target web --out-dir ../../ui/pkg --no-typescript
mkdir -p dist   # CI starts from a clean checkout; locally files are overwritten in place
cp -r ui/* dist/
mkdir -p dist/data && cp -r data/. dist/data/
touch dist/.nojekyll
echo "dist/ ready: $(du -sh dist | cut -f1)"

#!/usr/bin/env bash
# Build the web app (WASM engine + UI + data) into dist/ for GitHub Pages.
set -euo pipefail
cd "$(dirname "$0")/.."
wasm-pack build crates/rsword-wasm --release --target web --out-dir ../../ui/pkg --no-typescript
rm -rf dist && mkdir -p dist
cp -r ui/* dist/
rm -f dist/pkg/.gitignore dist/pkg/package.json
cp -r data dist/data
touch dist/.nojekyll
echo "dist/ ready: $(du -sh dist | cut -f1)"

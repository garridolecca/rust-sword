# Rust-Sword

A free Bible study app written in Rust, with a clean, modern study layout. The same Rust engine runs as a **native desktop app** (Windows / macOS, via Tauri) and as a **web app** (WebAssembly, hosted on GitHub Pages).

**Web app:** https://garridolecca.github.io/rust-sword/

## Features
- **Bibles:** KJV with Strong's numbers and red letter, ASV, WEB. Parallel columns and a compare-all view.
- **Strong's lexicon:** hover any KJV word for the Hebrew/Greek entry, click it for the full definition, KJV renderings chart, and every occurrence.
- **Commentary:** Matthew Henry's Concise, synced to the verse you select.
- **Dictionary:** Easton's Bible Dictionary, with the topics in the current chapter suggested automatically.
- **Cross references:** about 340k links (OpenBible.info), ranked by votes, with previews.
- **Search:** all words, any word, exact phrase, wildcards (`believ*`), and Strong's numbers (`G26`), scoped to the whole Bible, OT, NT or one book, with a per-book distribution chart.
- **Your study:** five highlight colours, verse notes, bookmarks, a one-year reading plan, export/import.
- Light, sepia and dark themes. Back/forward history. Keyboard driven (`Ctrl K` go to a passage, `[` `]` chapters, `↑` `↓` verses).

## Architecture
```
crates/rsword-core   pure-Rust engine: reference parser, verse markup, search, lexicon, commentary, dictionary
crates/rsword-wasm   wasm-bindgen wrapper  -> web app
src-tauri            Tauri 2 shell         -> desktop app (notes saved to the app-data folder)
ui/                  shared HTML/CSS/JS front end (no bundler)
data/                generated JSON data (python -I tools/build_data.py)
```
Both front ends call one JSON API, `Library::rpc(cmd, args)`. In the browser the engine reports `{"need": file}` and the page fetches that data file lazily.

## Build
```bash
# desktop (needs Rust + platform WebView build tools)
cargo install tauri-cli --version "^2" --locked
cargo tauri dev            # run
cargo tauri build          # installers in target/release/bundle

# web
cargo install wasm-pack
./tools/build_web.sh       # -> dist/  (serve it with any static server)

# tests
cargo test -p rsword-core
```
Pushing to `main` deploys the web app. Pushing a `v*` tag builds Windows and macOS installers into a GitHub Release.

## Data sources
| Resource | Source | Licence |
|---|---|---|
| KJV (with Strong's), ASV, WEB | eBible.org | Public domain |
| Strong's Hebrew & Greek | Open Scriptures | CC-BY-SA |
| Matthew Henry's Concise Commentary | CCEL | Public domain |
| Easton's Bible Dictionary | CCEL | Public domain |
| Cross references | OpenBible.info | CC-BY |

Code: MIT.

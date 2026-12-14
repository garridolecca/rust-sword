# Rust-Sword

**A free, open-source Bible study app written in Rust**, with a clean, modern study layout. One Rust engine runs everywhere: as a **native desktop app** for Windows and macOS (Tauri 2) and as a **web app** in any browser (WebAssembly).

## Install

| | |
|---|---|
| **Windows** | [**Download Rust-Sword-Windows-Setup.exe**](https://github.com/garridolecca/rust-sword/releases/latest/download/Rust-Sword-Windows-Setup.exe), open it, click *Install*. If Windows says "Windows protected your PC", click **More info → Run anyway**. |
| **Mac** | [**Download Rust-Sword-Mac.dmg**](https://github.com/garridolecca/rust-sword/releases/latest/download/Rust-Sword-Mac.dmg), drag Rust-Sword to Applications. The first time, open it, then go to **System Settings → Privacy & Security → Open Anyway**. |
| **Android** | [**Download Rust-Sword-Android.apk**](https://github.com/garridolecca/rust-sword/releases/latest/download/Rust-Sword-Android.apk), open it, allow *install unknown apps* for your browser, tap *Install*. |
| **iPad / iPhone** | Open **https://garridolecca.github.io/rust-sword/** in Safari → **Share → Add to Home Screen**. It runs full screen and offline like any app. |
| **Browser** | Nothing to install: **https://garridolecca.github.io/rust-sword/** |

Step-by-step install page: **https://garridolecca.github.io/rust-sword/download.html**

## What you can do

### Read
- **Bibles:** King James Version (1769) with Strong's numbers and words of Christ in red, American Standard Version (1901), World English Bible.
- **My Bibles:** import a Bible you own (e-Sword `.bbli` or unprotected `.bblx`, MySword, MyBible, USFM, OSIS, Zefania XML or plain text). It stays on your device only: never uploaded or synced. Protected (encrypted) modules can't be opened.
- **Parallel view:** put two or three translations side by side, verse aligned. **Compare** shows one verse in every translation.
- Paragraph or verse-per-line layout, serif or sans text, light, sepia and dark themes.
- **Show or hide panels:** read the Bible alone, the commentary alone, or both side by side (drag the divider to resize).
- **Text size:** one control (A− / A+ in the toolbar, or Settings) scales *everything*: Bible, commentaries, dictionary, lexicon, compare, notes, search results. The commentary panel has its own extra A− / A+.

### Commentaries (public domain)
| Commentary | Coverage |
|---|---|
| **Matthew Henry**, *Concise Commentary* (1706) | whole Bible |
| **John Calvin**, *Commentaries* (Calvin Translation Society, 45 vols) | Genesis–Joshua, Psalms, the Prophets, Gospels (Harmony), John, Acts, Epistles |
| **J. C. Ryle**, *Expository Thoughts on the Gospels* (1856–73) | Matthew, Mark, Luke, John |

Click any verse and the commentary follows it. Filter by **Chapter** (whole chapter, with the comment on your verse highlighted) or by **Verse** (only what comments on that verse), like e-Sword. **All** shows every commentary on the selected verse, one after another.

### Add more commentaries (modules)
**Library → Get commentaries** opens a catalogue of **77 public-domain modules**, pre-indexed by verse
([rust-sword-modules](https://github.com/garridolecca/rust-sword-modules)):
- **Verse-by-verse commentaries:** Gill, Owen on Hebrews (6 vols), Manton on James, Spurgeon's *Treasury of David*,
  Jamieson-Fausset-Brown, Barnes, Gouge on Hebrews, Luther on Galatians, Hodge, Expositor's Greek Testament, Ryle,
  Augustine, Gregory the Great on Job and more.
- **Puritans & Reformers by passage:** Owen, Goodwin, Manton, Watson, Baxter, Bunyan, Brooks, Boston, Edwards,
  Howe, Gurnall, Luther, Calvin, plus Spurgeon's sermons. Every verse they expound or cite is indexed, and sermons
  preached on the verse come first.

Installed modules become **tabs** in the Commentary panel, as in e-Sword. Click a verse and move across the
tabs: each one shows only that author's comment on the verse. A dot marks the tabs that have one. Drag tabs
to reorder them, `,` / `.` switch tabs, `1`–`9` jump to a tab. **Verse | Chapter | Book** widens the view: the
Book filter shows an outline of every section in the book, loaded as you open it. The desktop app keeps an
offline copy of installed modules. The web app downloads one Bible book at a time and caches it.

### Study tools
- **Strong's lexicon:** hover any KJV word for the Hebrew or Greek lemma and gloss. Click it for the full entry, a chart of how the KJV translates the word, and *find all occurrences*.
- **Easton's Bible Dictionary** (1897): topics in the current chapter are suggested automatically. Type-ahead lookup.
- **Cross references:** about 340,000 links from OpenBible.info, ranked by votes, with verse previews.
- **Reverse interlinear:** the Hebrew or Greek word under each tagged English word (Settings → Layout); tap a word for the lexicon. Grammar descriptions follow the interface language.
- **Search:** all words, any word, exact phrase, words near each other (`faith works /3`), exclusions (`faith -works`), wildcards (`believ*`) or Strong's numbers (`G26`, `H430`); or the full text of the dictionaries and the history & classics books. Scope it to the whole Bible, OT, NT or one book. A per-book distribution chart lets you click a bar to narrow the search.

### Your study
- Five highlight colours, verse notes, bookmarks.
- One-year reading plan with progress.
- Export / import your notes, highlights and bookmarks as JSON (move them between the web and desktop apps).
- Back / forward history and deep links (`…/rust-sword/#rom8:28`).

### Keyboard
`Ctrl K` go to a passage or search · `Ctrl Shift F` search panel · `[` / `]` previous/next chapter · `↑` / `↓` previous/next verse · `Alt ←/→` back/forward · right-click a verse for highlight, note, bookmark, copy.

## Architecture
```
crates/rsword-core   pure-Rust engine: reference parser, verse markup, search, lexicon,
                     commentaries (per-book, lazily loaded), dictionary, cross references
crates/rsword-wasm   wasm-bindgen wrapper            -> web app (GitHub Pages)
src-tauri            Tauri 2 desktop shell           -> Windows .msi/.exe, macOS .dmg
ui/                  shared HTML/CSS/JS front end (no bundler)
tools/               data pipeline (Python): sources -> data/*.json
data/                generated data shipped with both apps
```
Both front ends talk to one JSON API, `Library::rpc(cmd, args)`. On the desktop the engine reads data files from disk. In the browser it answers `{"need": file}` and the page downloads just that file (for example one book of Calvin), then retries.

## Build it yourself
```bash
# desktop (Rust + platform build tools; on Windows: VS 2022 C++ Build Tools)
cargo install tauri-cli --version "^2" --locked
cargo tauri dev              # run
cargo tauri build            # installers -> target/release/bundle

# web
cargo install wasm-pack
./tools/build_web.sh         # -> dist/  (serve with any static server)

# tests
cargo test -p rsword-core
# on a Windows PC where Smart App Control blocks local Rust builds, run them in WSL instead:
wsl -d Ubuntu-24.04 -- bash tools/test_rust_wsl.sh

# regenerate data (sources go in data-raw/, see tools/build_data.py)
python -I tools/build_data.py
```
**CI:** pushing to `main` deploys the web app. Pushing a `v*` tag builds Windows and macOS installers and attaches them to a GitHub Release.

## Data sources & licences
| Resource | Source | Licence |
|---|---|---|
| KJV (with Strong's), ASV, WEB | eBible.org | Public domain |
| Strong's Hebrew & Greek dictionaries | Open Scriptures | CC-BY-SA |
| Matthew Henry's Concise Commentary | CCEL | Public domain |
| Calvin's Commentaries | CCEL | Public domain |
| Ryle's Expository Thoughts: Matthew | CCEL | Public domain |
| Ryle's Expository Thoughts: Mark, Luke, John | Internet Archive scans (1857–59 editions), OCR | Public domain |
| Easton's Bible Dictionary | CCEL | Public domain |
| Cross references | OpenBible.info | CC-BY |

Code is MIT licensed. Ryle's Mark/Luke/John text comes from OCR of 19th-century printings, so expect occasional scanning typos.

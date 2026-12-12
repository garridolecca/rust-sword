# Rust-Sword modules: plan

Goal: let users add open-source books (Puritans, Reformers, classic commentaries) as
**commentary and dictionary modules** that are **pre-indexed by verse**, and browse them through
**e-Sword-style commentary tabs** that always show the commentary for the selected verse.

## 1. Experience (UI)

```
┌ Bible ───────────────────────┐┌ Commentary ─────────────────────────────────────────────┐
│ John 3   KJV  +Parallel      ││ [Henry•][Calvin•][Ryle•][Gill][Owen][Manton•][All]  ⋯   │  ← tabs (• = has comment on this verse)
│                              ││ John 3:16           ( Verse | Chapter | Book )  A− A+  │  ← filter
│ 16 For God so loved…  ◀ sel  ││ ┌ JOHN 3:16 ──────────────────────────────────────────┐ │
│                              ││ │ 16. For God so loved the world. Christ opens up …    │ │
│                              ││ └ Calvin, Commentary on John, vol. 1, p. 123 ─────────┘ │
└──────────────────────────────┘└─────────────────────────────────────────────────────────┘
```
* **Tabs = installed commentary modules**, in the user's order (drag to reorder, right-click to hide).
  Switching tabs is instant: when a verse is selected every tab's book file is prefetched, and a dot
  marks tabs that comment on that verse (tabs without one are dimmed, never hidden by default).
* **Filter:** *Verse* (only sections covering the verse), *Chapter* (whole chapter, the verse's section
  highlighted), *Book* (an outline of every section in the book; click to expand, loaded on demand).
* Keyboard: `,` / `.` previous/next commentary tab; `1`–`9` jump to tab.
* **Module manager** (Library drawer): browse the online catalogue, filter by type, author or era
  (Reformer, Puritan, …), see size and coverage, install, update or remove. Installed modules work
  offline on the desktop; in the web app they are fetched per Bible book and cached.

## 2. Module format
```
modules/<id>/module.json     {id, type: commentary|dictionary, kind: verse|refs, title, author, year,
                              era, license, source, books:[…], sizes:{book: bytes}, confidence, version}
modules/<id>/<BB>.json       {"chapters": {"<book*1000+chapter>": [[start, end, html, source?], …]}}
registry.json                [module.json summaries] (catalogue the app reads)
```
* `start`/`end` are verse ids `BBCCCVVV` (the same as the engine), so lookups are binary searches.
* `kind: verse` = expository commentary anchored to verse ranges. `kind: refs` = sermons/treatises,
  indexed by the passages they expound (sermon texts) and the verses they cite (excerpt + page).
* Hosted in the public repo **garridolecca/rust-sword-modules** and served from raw.githubusercontent.com
  (CORS-enabled), with jsDelivr as a fallback. Per-book files keep each download small.

## 3. Pre-indexing pipeline (`tools/modules/`)
Source: `logos-research/library.db`, **public-domain "full" books only** (copyrighted excerpts are
never exported). The exported text has no reliable structure markup, so anchors come from text signals:

1. **Target book**: from the title plus the majority of in-book references.
2. **Chapter anchors**: `CHAPTER n`, `CHAP. n`, `PSALM n`, `LECTURE n` with a passage, and running headers.
3. **Verse anchors**: `VERSE(S) n–m`, `Ver. n`, `v. n` at the start of a paragraph, and printed Bible
   lines (`9 Will ye steal…`) fuzzy-matched against the KJV text of that verse (very strong signal).
4. **Monotonic alignment**: commentaries move forward through the text, so anchors that go backwards
   are dropped. Gaps are filled by matching quoted phrases against KJV verse wording.
5. **Confidence score** per book (anchor density, KJV-match rate). Below the threshold, the book
   falls back to `kind: refs` (page-level, labelled as such).
6. Sermons/treatises (`kind: refs`): the sermon's text (title or heading reference) becomes a section
   anchored to that passage. Other citations become short excerpts with book and page.
7. Grouping: one module per work series (for example Owen *Hebrews*, 7 vols → `owen-hebrews`) and one
   per author for works (for example `goodwin-works`), so tabs stay meaningful.

Later: embeddings (already computed in emb.npy) for "related passages" and semantic search per module.

## 4. Engine
* Built-in commentaries and installed modules share one code path (`commentary` rpc + `coverage` rpc).
* Files are requested through the existing `{"need": file}` protocol: `mod/<id>/<BB>.json`.
  Desktop reads the modules folder; the web fetches from the module's base URL and caches it.
* `commentary` filters: `verse | chapter | book` (book returns an outline; `commentary_section`
  returns one section's HTML on demand).

## 5. Phases
1. **Tabs + Verse/Chapter/Book filter + coverage + generic module engine** (built-ins as modules).
2. **Module manager + install (web cache, desktop download) + registry client.**
3. **Exporter pilot** on 5 books (Owen Hebrews, Gill, Calvin Jeremiah, Manton James, Spurgeon
   *Treasury of David*), measure anchor accuracy by spot checks, then tune.
4. **Full export** (255 commentaries grouped + Puritan/Reformer works), publish rust-sword-modules,
   release v0.3.0.

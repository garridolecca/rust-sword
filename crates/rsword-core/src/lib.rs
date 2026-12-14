//! Rust-Sword core engine.
//!
//! Everything the UI needs goes through [`Library::rpc`], a JSON-in/JSON-out
//! dispatcher. The desktop app (Tauri) and the web app (WASM) both expose this
//! single entry point, so the UI talks to one API on both platforms.
//!
//! Data files are loaded lazily. Natively the library reads them from a data
//! directory; in the browser `rpc` returns `{"need": "<file>"}` and the JS
//! side fetches that file, calls [`Library::load_file`], and retries.

pub mod markup;
pub mod refs;
mod search;

use refs::{book_of, chapter_of, label, verse_of, vid};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;

pub use search::SearchOptions;

// ------------------------------------------------------------------ data model

#[derive(Deserialize, Serialize, Clone, Default)]
pub struct ResourceMeta {
    pub abbr: String,
    pub name: String,
    #[serde(default)]
    pub file: String,
    /// tab label ("Gill", "Owen")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub short: Option<String>,
    /// language of a Bible ("en", "es")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
    #[serde(default)]
    pub strongs: bool,
    /// commentaries: one file per book, `<stem>-<BB>.json`
    #[serde(default)]
    pub split: bool,
    /// books covered (split resources)
    #[serde(default)]
    pub books: Vec<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub year: Option<u32>,
    /// installed module: where its files come from (URL or folder); None = built in
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
    /// "verse" (expository, anchored to verse ranges) or "refs" (sermons/treatises by passage)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub era: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confidence: Option<f32>,
}

impl ResourceMeta {
    fn book_file(&self, book: u32) -> String {
        if self.base.is_some() {
            format!("mod/{}/{:02}.json", self.abbr, book)
        } else {
            format!("{}-{:02}.json", self.file.trim_end_matches(".json"), book)
        }
    }
}

#[derive(Deserialize)]
struct Manifest {
    bibles: Vec<ResourceMeta>,
    commentaries: Vec<ResourceMeta>,
    dictionaries: Vec<ResourceMeta>,
    lexicon: String,
    xrefs: String,
    /// daily readings (Spurgeon, Morning and Evening)
    #[serde(default)]
    devotional: Option<String>,
    /// hymns anchored to Scripture (Watts, Olney)
    #[serde(default)]
    hymns: Option<String>,
}

#[derive(Deserialize)]
struct BibleFile {
    abbr: String,
    verses: Vec<(u32, String)>,
}

pub struct Bible {
    pub abbr: String,
    /// sorted by id
    pub verses: Vec<(u32, String)>,
    /// lowercase plain text, parallel to `verses` (search)
    pub plain_lc: Vec<String>,
    index: HashMap<u32, usize>,
}

impl Bible {
    fn from_json(text: &str) -> Result<Self, String> {
        let f: BibleFile = serde_json::from_str(text).map_err(|e| e.to_string())?;
        Ok(Self::from_verses(f.abbr, f.verses))
    }
    /// A Bible from (verse id, text) pairs, e.g. one the user imported.
    pub fn from_verses(abbr: String, verses: Vec<(u32, String)>) -> Self {
        let mut verses = verses;
        verses.sort_by_key(|v| v.0);
        let plain_lc = verses.iter().map(|(_, t)| markup::plain(t).to_lowercase()).collect();
        let index = verses.iter().enumerate().map(|(i, v)| (v.0, i)).collect();
        Bible { abbr, verses, plain_lc, index }
    }
    pub fn get(&self, id: u32) -> Option<&str> {
        self.index.get(&id).map(|&i| self.verses[i].1.as_str())
    }
    /// Index range of verses inside [from, to].
    fn range(&self, from: u32, to: u32) -> std::ops::Range<usize> {
        let a = self.verses.partition_point(|v| v.0 < from);
        let b = self.verses.partition_point(|v| v.0 <= to);
        a..b
    }
    pub fn chapter(&self, book: u32, chapter: u32) -> &[(u32, String)] {
        &self.verses[self.range(vid(book, chapter, 0), vid(book, chapter, 999))]
    }
}

#[derive(Deserialize, Serialize, Clone)]
pub struct LexEntry {
    pub lemma: String,
    pub xlit: String,
    pub pron: String,
    pub derivation: String,
    pub def: String,
    pub kjv: String,
}

/// One commentary section: verse range, HTML, and an optional source line
/// ("Owen, Hebrews vol. 4, p. 233"). Stored as `[start, end, html]` or
/// `[start, end, html, source]`.
#[derive(Deserialize, Clone)]
#[serde(from = "RawSec")]
struct Sec {
    start: u32,
    end: u32,
    html: String,
    src: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum RawSec {
    Plain(u32, u32, String),
    Sourced(u32, u32, String, String),
}

impl From<RawSec> for Sec {
    fn from(r: RawSec) -> Self {
        match r {
            RawSec::Plain(start, end, html) => Sec { start, end, html, src: None },
            RawSec::Sourced(start, end, html, src) => Sec { start, end, html, src: Some(src) },
        }
    }
}

#[derive(Deserialize)]
struct CommentaryFile {
    chapters: HashMap<String, Vec<Sec>>,
}

#[derive(Deserialize)]
struct DictionaryFile {
    entries: Vec<(String, String)>,
}

struct Dictionary {
    entries: Vec<(String, String)>,
    by_term: HashMap<String, usize>,
}

// ------------------------------------------------------------------ library

#[derive(Default)]
pub struct Library {
    data_dir: Option<std::path::PathBuf>,
    manifest: Option<Manifest>,
    bibles: HashMap<String, Bible>,
    lexicon: Option<HashMap<String, LexEntry>>,
    xrefs: Option<HashMap<String, Vec<Vec<u32>>>>,
    devotional: Option<HashMap<String, Value>>,
    hymns: Option<Vec<Value>>,
    commentaries: HashMap<(String, u32), CommentaryFile>,
    dictionaries: HashMap<String, Dictionary>,
    /// installed modules (commentaries for now), registered by the front end
    modules: Vec<ResourceMeta>,
    modules_dir: Option<std::path::PathBuf>,
    /// chapters per book, from the first loaded Bible
    chapter_counts: Vec<u32>,
}

/// Returned by internal lookups when a data file must be loaded first.
struct Need(String);
type R<T> = Result<T, Need>;

impl Library {
    /// Web: start empty and feed files with [`load_file`].
    pub fn new() -> Self {
        Self::default()
    }

    /// Native: read files on demand from `dir`.
    pub fn with_data_dir(dir: impl Into<std::path::PathBuf>) -> Self {
        Library { data_dir: Some(dir.into()), ..Default::default() }
    }

    /// Native: folder that holds installed modules (`<dir>/<id>/<BB>.json`).
    pub fn set_modules_dir(&mut self, dir: impl Into<std::path::PathBuf>) {
        self.modules_dir = Some(dir.into());
    }

    /// All commentaries: built-in ones first, then installed modules.
    fn all_commentaries(&self) -> Vec<&ResourceMeta> {
        let mut v: Vec<&ResourceMeta> = self.manifest.iter().flat_map(|m| m.commentaries.iter()).collect();
        for m in &self.modules {
            if !v.iter().any(|b| b.abbr == m.abbr) {
                v.push(m);
            }
        }
        v
    }

    /// Load one data file (by its file name in the manifest).
    pub fn load_file(&mut self, name: &str, text: &str) -> Result<(), String> {
        if name == "manifest.json" {
            self.manifest = Some(serde_json::from_str(text).map_err(|e| e.to_string())?);
            return Ok(());
        }
        let m = self.manifest.as_ref().ok_or("manifest.json must be loaded first")?;
        if let Some(b) = m.bibles.iter().find(|b| b.file == name) {
            let abbr = b.abbr.clone();
            let bible = Bible::from_json(text)?;
            if self.chapter_counts.is_empty() {
                let mut counts = vec![0u32; 66];
                for (id, _) in &bible.verses {
                    let bk = book_of(*id) as usize;
                    if (1..=66).contains(&bk) {
                        counts[bk - 1] = counts[bk - 1].max(chapter_of(*id));
                    }
                }
                self.chapter_counts = counts;
            }
            let _ = &bible.abbr;
            self.bibles.insert(abbr, bible);
        } else if let Some((c, book)) = m
            .commentaries
            .iter()
            .chain(self.modules.iter())
            .find_map(|c| c.books.iter().find(|b| c.book_file(**b) == name).map(|b| (c, *b)))
        {
            let key = (c.abbr.clone(), book);
            self.commentaries.insert(key, serde_json::from_str(text).map_err(|e| e.to_string())?);
        } else if let Some(d) = m.dictionaries.iter().find(|d| d.file == name) {
            let abbr = d.abbr.clone();
            let f: DictionaryFile = serde_json::from_str(text).map_err(|e| e.to_string())?;
            let by_term = f.entries.iter().enumerate().map(|(i, e)| (e.0.to_lowercase(), i)).collect();
            self.dictionaries.insert(abbr, Dictionary { entries: f.entries, by_term });
        } else if name == m.lexicon {
            self.lexicon = Some(serde_json::from_str(text).map_err(|e| e.to_string())?);
        } else if m.hymns.as_deref() == Some(name) {
            self.hymns = Some(serde_json::from_str(text).map_err(|e| e.to_string())?);
        } else if m.devotional.as_deref() == Some(name) {
            self.devotional = Some(serde_json::from_str(text).map_err(|e| e.to_string())?);
        } else if name == m.xrefs {
            self.xrefs = Some(serde_json::from_str(text).map_err(|e| e.to_string())?);
        } else {
            return Err(format!("unknown data file {name}"));
        }
        Ok(())
    }

    /// Try to satisfy a `Need` from the data directory (native only).
    fn fetch(&mut self, need: &Need) -> bool {
        let path = match need.0.strip_prefix("mod/") {
            Some(rest) => match &self.modules_dir {
                Some(d) => d.join(rest),
                None => return false,
            },
            None => match &self.data_dir {
                Some(d) => d.join(&need.0),
                None => return false,
            },
        };
        match std::fs::read_to_string(path) {
            Ok(text) => self.load_file(&need.0, &text).is_ok(),
            Err(_) => false,
        }
    }

    /// JSON-in / JSON-out API used by both front ends.
    /// Returns `{"ok": ...}`, `{"need": file}` or `{"error": msg}`.
    pub fn rpc(&mut self, cmd: &str, args: &Value) -> Value {
        if cmd == "set_lang" {
            refs::set_lang(args.get("lang").and_then(Value::as_str).unwrap_or("en"));
            return json!({ "ok": true });
        }
        if cmd == "modules_set" {
            // the front end registers the user's installed modules
            // one malformed entry must not drop the others
            let list: Vec<ResourceMeta> = args
                .get("modules")
                .and_then(Value::as_array)
                .map(|v| v.iter().filter_map(|m| serde_json::from_value(m.clone()).ok()).collect())
                .unwrap_or_default();
            let keep: std::collections::HashSet<String> = list.iter().map(|m| m.abbr.clone()).collect();
            let builtin: std::collections::HashSet<String> =
                self.manifest.iter().flat_map(|m| m.commentaries.iter().map(|c| c.abbr.clone())).collect();
            self.commentaries.retain(|(abbr, _), _| keep.contains(abbr) || builtin.contains(abbr));
            self.modules = list.into_iter().map(|mut m| { m.base.get_or_insert_with(|| "installed".into()); m }).collect();
            return json!({ "ok": self.modules.len() });
        }
        if cmd == "bible_add" || cmd == "bible_remove" {
            // a Bible the user imported on this device (kept by the front end, never uploaded)
            if self.manifest.is_none() && !self.fetch(&Need("manifest.json".into())) {
                return json!({ "need": "manifest.json" });
            }
            let abbr = args.get("abbr").and_then(Value::as_str).unwrap_or("").trim().to_string();
            if abbr.is_empty() {
                return json!({ "error": "missing abbr" });
            }
            let m = self.manifest.as_mut().expect("manifest loaded");
            if m.bibles.iter().any(|b| b.abbr == abbr && b.base.as_deref() != Some("user")) {
                return json!({ "error": format!("{abbr} is already a built-in Bible; choose another abbreviation") });
            }
            m.bibles.retain(|b| b.abbr != abbr);
            self.bibles.remove(&abbr);
            if cmd == "bible_remove" {
                return json!({ "ok": true });
            }
            let verses: Vec<(u32, String)> = match args.get("verses").map(|v| serde_json::from_value(v.clone())) {
                Some(Ok(v)) => v,
                _ => return json!({ "error": "verses must be [[id, text], ...]" }),
            };
            let verses: Vec<(u32, String)> = verses.into_iter().filter(|(id, _)| (1..=66).contains(&book_of(*id))).collect();
            if verses.is_empty() {
                return json!({ "error": "no verses" });
            }
            let count = verses.len();
            let s = |k: &str| args.get(k).and_then(Value::as_str).map(str::to_string);
            m.bibles.push(ResourceMeta {
                abbr: abbr.clone(),
                name: s("name").unwrap_or_else(|| abbr.clone()),
                file: format!("user:{abbr}"),
                lang: s("lang"),
                strongs: args.get("strongs").and_then(Value::as_bool).unwrap_or(false),
                base: Some("user".into()),
                ..Default::default()
            });
            self.bibles.insert(abbr.clone(), Bible::from_verses(abbr, verses));
            return json!({ "ok": count });
        }
        // a coverage check may need one file per installed module
        for _ in 0..256 {
            match self.dispatch(cmd, args) {
                Ok(Ok(v)) => return json!({ "ok": v }),
                Ok(Err(e)) => return json!({ "error": e }),
                Err(need) => {
                    if !self.fetch(&need) {
                        return json!({ "need": need.0 });
                    }
                }
            }
        }
        json!({ "error": "data files could not be loaded" })
    }

    // -------------------------------------------------------------- lookups

    fn manifest(&self) -> R<&Manifest> {
        self.manifest.as_ref().ok_or(Need("manifest.json".into()))
    }
    fn bible(&self, abbr: &str) -> R<&Bible> {
        if let Some(b) = self.bibles.get(abbr) {
            return Ok(b);
        }
        let m = self.manifest()?;
        let meta = m.bibles.iter().find(|b| b.abbr.eq_ignore_ascii_case(abbr)).unwrap_or(&m.bibles[0]);
        match self.bibles.get(&meta.abbr) {
            Some(b) => Ok(b),
            None => Err(Need(meta.file.clone())),
        }
    }
    fn any_bible(&self) -> R<&Bible> {
        let m = self.manifest()?;
        self.bible(&m.bibles[0].abbr)
    }
    fn lexicon(&self) -> R<&HashMap<String, LexEntry>> {
        match &self.lexicon {
            Some(l) => Ok(l),
            None => Err(Need(self.manifest()?.lexicon.clone())),
        }
    }
    fn xref_table(&self) -> R<&HashMap<String, Vec<Vec<u32>>>> {
        match &self.xrefs {
            Some(x) => Ok(x),
            None => Err(Need(self.manifest()?.xrefs.clone())),
        }
    }
    /// `Ok(None)` when the commentary has nothing on this book.
    fn commentary(&self, abbr: &str, book: u32) -> R<(ResourceMeta, Option<&CommentaryFile>)> {
        let m = self.manifest()?;
        let all = self.all_commentaries();
        let meta = all.iter().copied().find(|c| c.abbr == abbr).unwrap_or(&m.commentaries[0]);
        if !meta.books.contains(&book) {
            return Ok((meta.clone(), None));
        }
        match self.commentaries.get(&(meta.abbr.clone(), book)) {
            Some(c) => Ok((meta.clone(), Some(c))),
            None => Err(Need(meta.book_file(book))),
        }
    }
    fn dictionary(&self, abbr: &str) -> R<&Dictionary> {
        if let Some(d) = self.dictionaries.get(abbr) {
            return Ok(d);
        }
        let m = self.manifest()?;
        let meta = m.dictionaries.iter().find(|c| c.abbr == abbr).unwrap_or(&m.dictionaries[0]);
        self.dictionaries.get(&meta.abbr).ok_or(Need(meta.file.clone()))
    }

    // -------------------------------------------------------------- dispatch

    fn dispatch(&self, cmd: &str, a: &Value) -> R<Result<Value, String>> {
        let s = |k: &str| a.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        let n = |k: &str| a.get(k).and_then(Value::as_u64).unwrap_or(0) as u32;

        Ok(Ok(match cmd {
            "info" => {
                let m = self.manifest()?;
                self.any_bible()?;
                let books: Vec<Value> = refs::BOOKS
                    .iter()
                    .enumerate()
                    .map(|(i, b)| json!({ "id": i + 1, "osis": b.0, "name": b.1, "name_es": refs::BOOKS_ES[i], "chapters": self.chapter_counts[i] }))
                    .collect();
                json!({
                    // one version for the whole workspace (engine, desktop, web, Android)
                    "version": env!("CARGO_PKG_VERSION"),
                    "books": books,
                    "bibles": m.bibles,
                    "commentaries": self.all_commentaries(),
                    "dictionaries": m.dictionaries,
                })
            }
            "parse" => match refs::parse(&s("text")) {
                Some(r) => json!(r),
                None => Value::Null,
            },
            "label" => json!(label(n("start"), a.get("end").and_then(Value::as_u64).map(|e| e as u32))),
            "chapter" => {
                // { bibles: ["KJV","WEB"], book, chapter } -> rows of verses
                let list: Vec<String> = a
                    .get("bibles")
                    .and_then(Value::as_array)
                    .map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                    .unwrap_or_else(|| vec![s("bible")]);
                let (book, ch) = (n("book"), n("chapter"));
                let mut cols = Vec::new();
                for abbr in &list {
                    let b = self.bible(abbr)?;
                    let map: HashMap<u32, Vec<markup::Seg>> =
                        b.chapter(book, ch).iter().map(|(id, t)| (*id, markup::segments(t))).collect();
                    cols.push((b.abbr.clone(), map));
                }
                let mut ids: Vec<u32> = cols.iter().flat_map(|c| c.1.keys().copied()).collect();
                ids.sort_unstable();
                ids.dedup();
                let rows: Vec<Value> = ids
                    .iter()
                    .map(|id| {
                        let texts: Vec<Value> = cols.iter().map(|c| json!(c.1.get(id))).collect();
                        json!({ "id": id, "v": verse_of(*id), "texts": texts })
                    })
                    .collect();
                json!({
                    "title": format!("{} {}", refs::book_name(book), ch),
                    "bibles": cols.iter().map(|c| c.0.clone()).collect::<Vec<_>>(),
                    "chapters": self.chapter_counts.get(book.wrapping_sub(1) as usize).copied().unwrap_or(0),
                    "rows": rows,
                })
            }
            "verses" => {
                // plain text for a list of ids or ranges (tooltips, xref previews)
                let b = self.bible(&s("bible"))?;
                let empty = vec![];
                let items = a.get("refs").and_then(Value::as_array).unwrap_or(&empty);
                let out: Vec<Value> = items
                    .iter()
                    .map(|r| {
                        let (st, en) = match r {
                            Value::Array(v) => (
                                v.first().and_then(Value::as_u64).unwrap_or(0) as u32,
                                v.get(1).and_then(Value::as_u64).map(|x| x as u32),
                            ),
                            v => (v.as_u64().unwrap_or(0) as u32, None),
                        };
                        let text: Vec<String> = b.verses[b.range(st, en.unwrap_or(st))]
                            .iter()
                            .take(6)
                            .map(|(_, t)| markup::plain(t))
                            .collect();
                        json!({ "start": st, "end": en, "label": label(st, en), "text": text.join(" ") })
                    })
                    .collect();
                json!(out)
            }
            "compare" => {
                // one verse in every Bible
                let id = n("id");
                let metas: Vec<ResourceMeta> = self.manifest()?.bibles.clone();
                let mut out = Vec::new();
                for meta in metas {
                    let b = self.bible(&meta.abbr)?;
                    out.push(json!({ "abbr": meta.abbr, "name": meta.name, "segs": b.get(id).map(markup::segments) }));
                }
                json!({ "label": label(id, None), "items": out })
            }
            "xrefs" => {
                let id = n("id");
                let links = self.xref_table()?.get(&id.to_string()).cloned().unwrap_or_default();
                let b = self.bible(&s("bible"))?;
                let out: Vec<Value> = links
                    .iter()
                    .map(|l| {
                        let (st, en) = (l[0], l.get(1).copied());
                        let text: Vec<String> =
                            b.verses[b.range(st, en.unwrap_or(st))].iter().take(3).map(|(_, t)| markup::plain(t)).collect();
                        json!({ "start": st, "end": en, "label": label(st, en), "text": text.join(" ") })
                    })
                    .collect();
                json!({ "label": label(id, None), "items": out })
            }
            "commentary" => {
                // filter: "verse" (only what comments on the selected verse),
                // "chapter" (whole chapter, the verse's section focused) or
                // "book" (outline of every section in the book; text on demand)
                let (book, ch, verse) = (n("book"), n("chapter"), n("verse"));
                let filter = match s("filter").as_str() {
                    "verse" => "verse",
                    "book" => "book",
                    _ => "chapter",
                };
                let (meta, file) = self.commentary(&s("abbr"), book)?;
                let target = vid(book, ch, verse.max(1));
                let refs_kind = meta.kind.as_deref() == Some("refs");
                let head = |items: Vec<Value>, approx: bool| {
                    json!({
                        "title": match filter {
                            "verse" => label(target, None),
                            "book" => refs::book_name(book).to_string(),
                            _ => format!("{} {}", refs::book_name(book), ch),
                        },
                        "filter": filter,
                        "abbr": meta.abbr,
                        "name": meta.name,
                        "author": meta.author,
                        "kind": meta.kind,
                        "covers_book": meta.books.contains(&book),
                        "approx": approx,
                        "items": items,
                    })
                };
                let Some(file) = file else { return Ok(Ok(head(vec![], false))) };
                if filter == "book" {
                    let mut keys: Vec<u32> = file.chapters.keys().filter_map(|k| k.parse().ok()).collect();
                    keys.sort_unstable();
                    let mut seen = std::collections::HashSet::new();
                    let mut items = Vec::new();
                    for k in keys {
                        let c = k % 1000;
                        for sec in &file.chapters[&k.to_string()] {
                            // multi-chapter sections are stored under every chapter they span
                            if !seen.insert((sec.start, sec.end, sec.html.len())) {
                                continue;
                            }
                            items.push(json!({
                                "chapter": c, "start": sec.start, "end": sec.end,
                                "label": sec_label(sec, book), "src": sec.src,
                                "words": sec.html.len() / 6,
                                "focus": chapter_of(sec.start) <= ch && ch <= chapter_of(sec.end) && sec.start <= target && target <= sec.end,
                            }));
                        }
                    }
                    return Ok(Ok(head(items, false)));
                }
                let secs: &[Sec] = file.chapters.get(&(book * 1000 + ch).to_string()).map(Vec::as_slice).unwrap_or(&[]);
                let (hits, approx) = verse_hits(secs, target, refs_kind);
                let focus: Option<usize> = if verse == 0 { None } else { hits.first().copied() };
                let items: Vec<Value> = secs
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| filter == "chapter" || hits.contains(i))
                    .map(|(i, sec)| {
                        json!({
                            "start": sec.start, "end": sec.end, "label": sec_label(sec, book),
                            "html": sec.html, "src": sec.src, "focus": Some(i) == focus,
                        })
                    })
                    .collect();
                head(items, approx && filter == "verse")
            }
            "hymns" => {
                // hymns on the verse, then others on the same chapter
                let (book, ch, verse) = (n("book"), n("chapter"), n("verse"));
                let m = self.manifest()?;
                let Some(file) = m.hymns.clone() else { return Ok(Ok(json!({ "verse": [], "chapter": [] }))) };
                let Some(all) = &self.hymns else { return Err(Need(file)) };
                let target = vid(book, ch, verse.max(1));
                let (mut on_verse, mut on_chapter) = (Vec::new(), Vec::new());
                for h in all {
                    let st = h.get("start").and_then(Value::as_u64).unwrap_or(0) as u32;
                    let en = h.get("end").and_then(Value::as_u64).unwrap_or(0) as u32;
                    if book_of(st) != book || chapter_of(st) > ch || chapter_of(en) < ch {
                        continue;
                    }
                    let mut h = h.clone();
                    h["label"] = json!(if verse_of(en) >= 999 { format!("{} {}", refs::book_name(book), chapter_of(st)) } else { label(st, Some(en)) });
                    if target >= st && target <= en { on_verse.push(h) } else { on_chapter.push(h) }
                }
                json!({ "verse": on_verse, "chapter": on_chapter })
            }
            "devotional" => {
                // key "MM-DD-am" / "MM-DD-pm"
                let m = self.manifest()?;
                let Some(file) = m.devotional.clone() else { return Ok(Err("no devotional installed".into())) };
                let Some(d) = &self.devotional else { return Err(Need(file)) };
                match d.get(&s("key")) {
                    Some(e) => {
                        let mut e = e.clone();
                        let rid = e.get("ref").and_then(Value::as_u64).unwrap_or(0) as u32;
                        if rid > 0 {
                            e["label"] = json!(label(rid, None));
                        }
                        e
                    }
                    None => Value::Null,
                }
            }
            "commentary_section" => {
                // one section's text, for the Book outline
                let (book, start, end) = (n("book"), n("start"), n("end"));
                let (_, file) = self.commentary(&s("abbr"), book)?;
                let sec = file.and_then(|f| {
                    f.chapters
                        .get(&(book * 1000 + chapter_of(start)).to_string())
                        .and_then(|v| v.iter().find(|x| x.start == start && x.end == end))
                });
                match sec {
                    Some(x) => json!({ "html": x.html, "src": x.src, "label": sec_label(x, book) }),
                    None => Value::Null,
                }
            }
            "coverage" => {
                // which commentaries say something on this verse / chapter / book
                let (book, ch, verse) = (n("book"), n("chapter"), n("verse"));
                let target = vid(book, ch, verse.max(1));
                let wanted: Vec<String> = a
                    .get("abbrs")
                    .and_then(Value::as_array)
                    .map(|v| v.iter().filter_map(|x| x.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let mut out = serde_json::Map::new();
                for abbr in wanted {
                    let (_, file) = self.commentary(&abbr, book)?;
                    let level = match file {
                        None => "none",
                        Some(f) => match f.chapters.get(&(book * 1000 + ch).to_string()) {
                            None => "book",
                            Some(secs) => {
                                // any section that includes the verse (a whole-chapter comment counts)
                                let exact = secs.iter().any(|x| target >= x.start && target <= x.end);
                                if exact { "verse" } else { "chapter" }
                            }
                        },
                    };
                    out.insert(abbr, json!(level));
                }
                Value::Object(out)
            }
            "strongs" => {
                let num = normalize_strongs(&s("num"));
                let entry = self.lexicon()?.get(&num).cloned();
                let kjv = self.bible("KJV")?;
                let mut count = 0usize;
                let mut first: Vec<u32> = Vec::new();
                for (id, t) in &kjv.verses {
                    if markup::strongs(t).iter().any(|x| *x == num) {
                        count += 1;
                        if first.len() < 400 {
                            first.push(*id);
                        }
                    }
                }
                // collect KJV renderings of the word
                let mut renderings: HashMap<String, usize> = HashMap::new();
                for id in &first {
                    for seg in markup::segments(kjv.get(*id).unwrap_or("")) {
                        if seg.s.as_deref() == Some(num.as_str()) {
                            *renderings.entry(seg.t.to_lowercase()).or_default() += 1;
                        }
                    }
                }
                let mut rend: Vec<(String, usize)> = renderings.into_iter().collect();
                rend.sort_by(|a, b| b.1.cmp(&a.1));
                rend.truncate(12);
                json!({ "num": num, "entry": entry, "verses": count, "renderings": rend })
            }
            "lexicon_search" => {
                // search Strong's by English gloss / lemma / transliteration
                let q = s("q").to_lowercase();
                let lex = self.lexicon()?;
                let mut hits: Vec<(&String, &LexEntry)> = lex
                    .iter()
                    .filter(|(k, e)| {
                        k.eq_ignore_ascii_case(&q)
                            || e.xlit.to_lowercase().contains(&q)
                            || e.kjv.to_lowercase().split(|c: char| !c.is_alphanumeric()).any(|w| w == q)
                            || e.lemma.contains(&q)
                    })
                    .collect();
                hits.sort_by_key(|(k, _)| (k.as_bytes()[0], k[1..].parse::<u32>().unwrap_or(0)));
                hits.truncate(100);
                json!(hits.iter().map(|(k, e)| json!({ "num": k, "lemma": e.lemma, "xlit": e.xlit, "def": e.def })).collect::<Vec<_>>())
            }
            "dictionary" => {
                let d = self.dictionary(&s("abbr"))?;
                let term = s("term").to_lowercase();
                match d.by_term.get(&term) {
                    Some(&i) => json!({ "term": d.entries[i].0, "html": d.entries[i].1 }),
                    None => Value::Null,
                }
            }
            "dictionary_terms" => {
                let d = self.dictionary(&s("abbr"))?;
                let q = s("q").to_lowercase();
                let starts: Vec<&String> =
                    d.entries.iter().map(|e| &e.0).filter(|t| t.to_lowercase().starts_with(&q)).take(200).collect();
                json!(starts)
            }
            "dictionary_search" => {
                // full text: entries of one dictionary whose text has every query word (title matches first)
                let d = self.dictionary(&s("abbr"))?;
                let q = s("q").to_lowercase();
                let terms: Vec<&str> = q.split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() > 1).collect();
                if terms.is_empty() {
                    return Ok(Ok(json!({ "total": 0, "items": [] })));
                }
                let limit = match n("limit") { 0 => 30, x => x as usize };
                let mut hits: Vec<(u8, usize, String)> = Vec::new();
                for (i, (term, html)) in d.entries.iter().enumerate() {
                    let plain = markup::strip_html(html).to_lowercase();
                    let tl = term.to_lowercase();
                    if !terms.iter().all(|w| plain.contains(w) || tl.contains(w)) {
                        continue;
                    }
                    let rank = if tl == q { 0 } else if terms.iter().all(|w| tl.contains(w)) { 1 } else { 2 };
                    let at = terms.iter().filter_map(|w| plain.find(w)).min().unwrap_or(0);
                    let from = plain[..at].char_indices().rev().nth(60).map(|(k, _)| k).unwrap_or(0);
                    let snippet: String = plain[from..].chars().take(200).collect();
                    hits.push((rank, i, snippet));
                }
                hits.sort_by_key(|h| (h.0, h.1));
                let total = hits.len();
                let items: Vec<Value> = hits.into_iter().take(limit).map(|(_, i, sn)| json!({ "term": d.entries[i].0, "snippet": sn })).collect();
                json!({ "total": total, "items": items })
            }
            "dictionary_for_chapter" => {
                // terms from the dictionary that occur as words in the current chapter
                let (book, ch) = (n("book"), n("chapter"));
                let words: std::collections::HashSet<String> = {
                    // the open Bible (a Spanish dictionary needs the Spanish text's words)
                    let b = if s("bible").is_empty() { self.any_bible()? } else { self.bible(&s("bible"))? };
                    b.chapter(book, ch)
                        .iter()
                        .flat_map(|(_, t)| {
                            markup::plain(t)
                                .split(|c: char| !c.is_alphanumeric())
                                .filter(|w| w.len() > 2 && w.chars().next().is_some_and(char::is_uppercase))
                                .map(|w| w.to_lowercase())
                                .collect::<Vec<_>>()
                        })
                        .collect()
                };
                let d = self.dictionary(&s("abbr"))?;
                let mut terms: Vec<&String> =
                    d.entries.iter().map(|e| &e.0).filter(|t| words.contains(&t.to_lowercase())).collect();
                terms.sort();
                terms.dedup();
                json!(terms)
            }
            "search" => {
                let opts: SearchOptions = serde_json::from_value(a.clone()).unwrap_or_default();
                let b = self.bible(&opts.bible)?;
                match search::run(b, &opts) {
                    Ok(v) => v,
                    Err(e) => return Ok(Err(e)),
                }
            }
            _ => return Ok(Err(format!("unknown command {cmd}"))),
        }))
    }
}

fn is_whole(x: &Sec) -> bool {
    verse_of(x.start) <= 1 && verse_of(x.end) >= 999 && chapter_of(x.start) == chapter_of(x.end)
}

fn sec_label(x: &Sec, book: u32) -> String {
    if is_whole(x) {
        format!("{} {} (whole chapter)", refs::book_name(book), chapter_of(x.start))
    } else {
        label(x.start, Some(x.end))
    }
}

/// Sections that comment on `target`, most specific first. For expository
/// commentaries whose range under-states the text, fall back to the nearest
/// preceding section (`approx` = true).
fn verse_hits(secs: &[Sec], target: u32, refs_kind: bool) -> (Vec<usize>, bool) {
    let mut exact: Vec<usize> =
        (0..secs.len()).filter(|&i| target >= secs[i].start && target <= secs[i].end && !is_whole(&secs[i])).collect();
    // sermons preached on the verse first, then the most specific sections
    let sermon = |i: usize| !secs[i].src.as_deref().is_some_and(|x| x.starts_with("Sermon"));
    exact.sort_by_key(|&i| (refs_kind && sermon(i), secs[i].end - secs[i].start, i));
    if !exact.is_empty() {
        return (exact, false);
    }
    let whole: Vec<usize> = (0..secs.len()).filter(|&i| is_whole(&secs[i])).collect();
    if refs_kind {
        return (whole, false);
    }
    if let Some(i) = secs.iter().rposition(|x| x.start <= target && !is_whole(x)) {
        return (vec![i], true);
    }
    (whole, false)
}

fn normalize_strongs(s: &str) -> String {
    let s = s.trim().to_uppercase();
    let (p, rest) = s.split_at(s.chars().next().map(|c| c.len_utf8()).unwrap_or(0));
    let num: String = rest.chars().filter(char::is_ascii_digit).collect();
    format!("{}{}", p, num.trim_start_matches('0'))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn lib() -> Library {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../data");
        Library::with_data_dir(dir)
    }

    #[test]
    fn end_to_end() {
        let mut l = lib();
        let info = l.rpc("info", &json!({}));
        assert_eq!(info["ok"]["books"][18]["chapters"], 150, "{info}");
        let ch = l.rpc("chapter", &json!({ "bibles": ["KJV", "WEB"], "book": 43, "chapter": 3 }));
        assert_eq!(ch["ok"]["rows"].as_array().unwrap().len(), 36);
        let st = l.rpc("strongs", &json!({ "num": "G26" }));
        assert!(st["ok"]["entry"]["lemma"].as_str().unwrap().contains("γάπη"), "{st}");
        assert!(st["ok"]["verses"].as_u64().unwrap() > 100);
        let x = l.rpc("xrefs", &json!({ "id": 43003016, "bible": "KJV" }));
        assert!(x["ok"]["items"].as_array().unwrap().len() > 5);
        let c = l.rpc("commentary", &json!({ "abbr": "MHCC", "book": 1, "chapter": 1, "verse": 3 }));
        assert!(c["ok"]["items"].as_array().unwrap().iter().any(|i| i["focus"] == true));
        let ds = l.rpc("dictionary_search", &json!({ "abbr": "EBD", "q": "father of the faithful" }));
        assert!(ds["ok"]["total"].as_u64().unwrap() >= 1, "{ds}");
        let d = l.rpc("dictionary", &json!({ "abbr": "EBD", "term": "Abraham" }));
        assert!(d["ok"]["html"].as_str().unwrap().len() > 100);
        let s = l.rpc("search", &json!({ "bible": "KJV", "query": "faith hope charity", "mode": "all" }));
        assert!(s["ok"]["total"].as_u64().unwrap() >= 1, "{s}");
        let s = l.rpc("search", &json!({ "bible": "KJV", "query": "\"God so loved\"", "mode": "phrase" }));
        assert_eq!(s["ok"]["hits"][0]["id"], 43003016, "{s}");
        let s = l.rpc("search", &json!({ "bible": "KJV", "query": "H430", "mode": "strongs" }));
        assert!(s["ok"]["total"].as_u64().unwrap() > 2000);
        // near: "God" and "loved" within 2 words (John 3:16 "God so loved"), and exclusion
        let s = l.rpc("search", &json!({ "bible": "KJV", "query": "god loved /2", "mode": "near", "scope": "book:43" }));
        assert!(s["ok"]["hits"].as_array().unwrap().iter().any(|h| h["id"] == 43003016), "{s}");
        let all = l.rpc("search", &json!({ "bible": "KJV", "query": "faith", "mode": "all" }))["ok"]["total"].as_u64().unwrap();
        let without = l.rpc("search", &json!({ "bible": "KJV", "query": "faith -works", "mode": "all" }))["ok"]["total"].as_u64().unwrap();
        assert!(without < all && without > 0);
    }

    #[test]
    fn user_bible_import() {
        let mut l = lib();
        let r = l.rpc("bible_add", &json!({ "abbr": "MINE", "name": "My Bible", "lang": "es", "verses": [[43003016, "Porque de tal manera amó Dios al mundo"], [70001001, "apocrypha dropped"]] }));
        assert_eq!(r["ok"], 1, "{r}");
        let info = l.rpc("info", &json!({}));
        assert!(info["ok"]["bibles"].as_array().unwrap().iter().any(|b| b["abbr"] == "MINE" && b["lang"] == "es"));
        let ch = l.rpc("chapter", &json!({ "bibles": ["MINE"], "book": 43, "chapter": 3 }));
        assert!(ch.to_string().contains("amó Dios"), "{ch}");
        let s = l.rpc("search", &json!({ "bible": "MINE", "query": "mundo", "mode": "all" }));
        assert_eq!(s["ok"]["total"], 1, "{s}");
        assert!(l.rpc("bible_add", &json!({ "abbr": "KJV", "verses": [[1001001, "x"]] }))["error"].is_string());
        assert_eq!(l.rpc("bible_remove", &json!({ "abbr": "MINE" }))["ok"], true);
        let info = l.rpc("info", &json!({}));
        assert!(!info["ok"]["bibles"].as_array().unwrap().iter().any(|b| b["abbr"] == "MINE"));
    }

    #[test]
    fn web_mode_reports_need() {
        let mut l = Library::new();
        assert_eq!(l.rpc("info", &json!({}))["need"], "manifest.json");
    }
}

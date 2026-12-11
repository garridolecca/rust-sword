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

#[derive(Deserialize, Serialize, Clone)]
pub struct ResourceMeta {
    pub abbr: String,
    pub name: String,
    pub file: String,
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
}

impl ResourceMeta {
    fn book_file(&self, book: u32) -> String {
        format!("{}-{:02}.json", self.file.trim_end_matches(".json"), book)
    }
}

#[derive(Deserialize)]
struct Manifest {
    bibles: Vec<ResourceMeta>,
    commentaries: Vec<ResourceMeta>,
    dictionaries: Vec<ResourceMeta>,
    lexicon: String,
    xrefs: String,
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
        let mut verses = f.verses;
        verses.sort_by_key(|v| v.0);
        let plain_lc = verses.iter().map(|(_, t)| markup::plain(t).to_lowercase()).collect();
        let index = verses.iter().enumerate().map(|(i, v)| (v.0, i)).collect();
        Ok(Bible { abbr: f.abbr, verses, plain_lc, index })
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

#[derive(Deserialize)]
struct CommentaryFile {
    chapters: HashMap<String, Vec<(u32, u32, String)>>,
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
    commentaries: HashMap<(String, u32), CommentaryFile>,
    dictionaries: HashMap<String, Dictionary>,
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
        } else if name == m.xrefs {
            self.xrefs = Some(serde_json::from_str(text).map_err(|e| e.to_string())?);
        } else {
            return Err(format!("unknown data file {name}"));
        }
        Ok(())
    }

    /// Try to satisfy a `Need` from the data directory (native only).
    fn fetch(&mut self, need: &Need) -> bool {
        let Some(dir) = &self.data_dir else { return false };
        match std::fs::read_to_string(dir.join(&need.0)) {
            Ok(text) => self.load_file(&need.0, &text).is_ok(),
            Err(_) => false,
        }
    }

    /// JSON-in / JSON-out API used by both front ends.
    /// Returns `{"ok": ...}`, `{"need": file}` or `{"error": msg}`.
    pub fn rpc(&mut self, cmd: &str, args: &Value) -> Value {
        for _ in 0..8 {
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
        let meta = m.commentaries.iter().find(|c| c.abbr == abbr).unwrap_or(&m.commentaries[0]);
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
                    .map(|(i, b)| json!({ "id": i + 1, "osis": b.0, "name": b.1, "chapters": self.chapter_counts[i] }))
                    .collect();
                json!({
                    "books": books,
                    "bibles": m.bibles,
                    "commentaries": m.commentaries,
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
                // filter: "chapter" (whole chapter, verse's section focused) or
                // "verse" (only what comments on the selected verse)
                let (book, ch, verse) = (n("book"), n("chapter"), n("verse"));
                let by_verse = s("filter") == "verse";
                let (meta, file) = self.commentary(&s("abbr"), book)?;
                let secs = file
                    .and_then(|c| c.chapters.get(&(book * 1000 + ch).to_string()).cloned())
                    .unwrap_or_default();
                let target = vid(book, ch, verse.max(1));
                let covers = |st: u32, en: u32| target >= st && target <= en;
                let whole = |st: u32, en: u32| verse_of(st) <= 1 && verse_of(en) >= 999 && chapter_of(st) == chapter_of(en);
                // focus: most specific covering section; the source sometimes
                // under-states a range, so fall back to the nearest preceding one
                let focus_idx = if verse == 0 {
                    None
                } else {
                    secs.iter()
                        .enumerate()
                        .filter(|(_, (st, en, _))| covers(*st, *en) && !whole(*st, *en))
                        .min_by_key(|(_, (st, en, _))| en - st)
                        .map(|(i, _)| i)
                        .or_else(|| secs.iter().rposition(|(st, en, _)| *st <= target && !whole(*st, *en)))
                        .or_else(|| secs.iter().position(|(st, en, _)| covers(*st, *en)))
                };
                let items: Vec<Value> = secs
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| !by_verse || Some(*i) == focus_idx)
                    .map(|(i, (st, en, html))| {
                        let lbl = if whole(*st, *en) {
                            format!("{} {} (introduction)", refs::book_name(book), chapter_of(*st))
                        } else {
                            label(*st, Some(*en))
                        };
                        json!({ "start": st, "end": en, "label": lbl, "html": html, "focus": Some(i) == focus_idx })
                    })
                    .collect();
                json!({
                    "title": if by_verse { label(target, None) } else { format!("{} {}", refs::book_name(book), ch) },
                    "abbr": meta.abbr,
                    "name": meta.name,
                    "author": meta.author,
                    "covers_book": meta.books.contains(&book),
                    "items": items,
                })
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
            "dictionary_for_chapter" => {
                // terms from the dictionary that occur as words in the current chapter
                let (book, ch) = (n("book"), n("chapter"));
                let words: std::collections::HashSet<String> = {
                    let b = self.any_bible()?;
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
        let d = l.rpc("dictionary", &json!({ "abbr": "EBD", "term": "Abraham" }));
        assert!(d["ok"]["html"].as_str().unwrap().len() > 100);
        let s = l.rpc("search", &json!({ "bible": "KJV", "query": "faith hope charity", "mode": "all" }));
        assert!(s["ok"]["total"].as_u64().unwrap() >= 1, "{s}");
        let s = l.rpc("search", &json!({ "bible": "KJV", "query": "\"God so loved\"", "mode": "phrase" }));
        assert_eq!(s["ok"]["hits"][0]["id"], 43003016, "{s}");
        let s = l.rpc("search", &json!({ "bible": "KJV", "query": "H430", "mode": "strongs" }));
        assert!(s["ok"]["total"].as_u64().unwrap() > 2000);
    }

    #[test]
    fn web_mode_reports_need() {
        let mut l = Library::new();
        assert_eq!(l.rpc("info", &json!({}))["need"], "manifest.json");
    }
}

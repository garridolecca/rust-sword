//! Bible word / phrase / Strong's search.

use crate::markup;
use crate::refs::{book_of, label};
use crate::Bible;
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
pub struct SearchOptions {
    pub bible: String,
    pub query: String,
    /// "all" (every word), "any", "phrase", "strongs"
    pub mode: String,
    /// "all", "ot", "nt", "book:<n>"
    pub scope: String,
    pub limit: usize,
    pub offset: usize,
}

enum Term {
    Exact(String),
    Prefix(String),
}

impl Term {
    fn parse(w: &str) -> Term {
        match w.strip_suffix('*') {
            Some(p) => Term::Prefix(p.to_string()),
            None => Term::Exact(w.to_string()),
        }
    }
    fn matches_word(&self, word: &str) -> bool {
        match self {
            Term::Exact(t) => word == t,
            Term::Prefix(p) => word.starts_with(p.as_str()),
        }
    }
}

fn words(s: &str) -> impl Iterator<Item = &str> {
    s.split(|c: char| !(c.is_alphanumeric() || c == '\'')).filter(|w| !w.is_empty())
}

pub fn run(b: &Bible, o: &SearchOptions) -> Result<Value, String> {
    let q = o.query.trim().to_lowercase();
    if q.is_empty() {
        return Err("empty query".into());
    }
    let mode = if o.mode.is_empty() {
        if q.starts_with('"') {
            "phrase"
        } else if is_strongs(&q) {
            "strongs"
        } else {
            "all"
        }
    } else {
        o.mode.as_str()
    };
    let (lo, hi) = match o.scope.as_str() {
        "ot" => (1, 39),
        "nt" => (40, 66),
        s if s.starts_with("book:") => {
            let n = s[5..].parse().unwrap_or(1);
            (n, n)
        }
        _ => (1, 66),
    };
    let limit = if o.limit == 0 { 500 } else { o.limit.min(5000) };

    let phrase = q.trim_matches('"').split_whitespace().collect::<Vec<_>>().join(" ");
    let terms: Vec<Term> = words(&q).map(Term::parse).collect();
    let strong = q.to_uppercase().trim_start_matches(['H', 'G']).trim_start_matches('0').to_string();
    let strong = format!("{}{}", q.chars().next().unwrap_or('G').to_ascii_uppercase(), strong);

    let mut hits = Vec::new();
    let mut total = 0usize;
    let mut per_book = vec![0u32; 66];
    for (i, (id, raw)) in b.verses.iter().enumerate() {
        let bk = book_of(*id);
        if bk < lo || bk > hi {
            continue;
        }
        let text = &b.plain_lc[i];
        let ok = match mode {
            "phrase" => contains_phrase(text, &phrase),
            "strongs" => markup::strongs(raw).iter().any(|s| *s == strong),
            "any" => words(text).any(|w| terms.iter().any(|t| t.matches_word(w))),
            _ => terms.iter().all(|t| words(text).any(|w| t.matches_word(w))),
        };
        if ok {
            total += 1;
            per_book[bk as usize - 1] += 1;
            if total > o.offset && hits.len() < limit {
                hits.push(json!({ "id": id, "label": label(*id, None), "segs": markup::segments(raw) }));
            }
        }
    }
    let highlight: Vec<String> = match mode {
        "phrase" => vec![phrase.clone()],
        "strongs" => vec![],
        _ => words(&q).map(String::from).collect(),
    };
    Ok(json!({
        "mode": mode,
        "total": total,
        "hits": hits,
        "perBook": per_book,
        "highlight": highlight,
        "strong": if mode == "strongs" { Some(strong) } else { None },
    }))
}

fn is_strongs(q: &str) -> bool {
    let mut c = q.chars();
    matches!(c.next(), Some('h' | 'g')) && c.clone().next().is_some() && c.all(|x| x.is_ascii_digit())
}

fn contains_phrase(text: &str, phrase: &str) -> bool {
    let mut start = 0;
    while let Some(pos) = text[start..].find(phrase) {
        let a = start + pos;
        let e = a + phrase.len();
        let before_ok = a == 0 || !text[..a].chars().next_back().is_some_and(char::is_alphanumeric);
        let after_ok = e >= text.len() || !text[e..].chars().next().is_some_and(char::is_alphanumeric);
        if before_ok && after_ok {
            return true;
        }
        start = a + phrase.chars().next().map(char::len_utf8).unwrap_or(1);
    }
    false
}

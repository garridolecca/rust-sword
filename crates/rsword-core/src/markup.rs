//! Verse markup -> render segments.
//!
//! Stored markup: `word{G976}` Strong's tag on preceding word, `[word]`
//! translator-supplied (italic), `‹ … ›` words of Christ.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct Seg {
    /// text
    pub t: String,
    /// Strong's number, e.g. "G2316"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub s: Option<String>,
    /// italic (supplied word)
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub i: bool,
    /// red letter
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub r: bool,
}

/// Split markup into segments; every Strong's-tagged word is its own segment.
pub fn segments(src: &str) -> Vec<Seg> {
    let mut out: Vec<Seg> = Vec::new();
    let (mut italic, mut red) = (false, false);
    let mut buf = String::new();

    fn flush(out: &mut Vec<Seg>, buf: &mut String, i: bool, r: bool) {
        if buf.is_empty() {
            return;
        }
        if let Some(last) = out.last_mut() {
            if last.s.is_none() && last.i == i && last.r == r {
                last.t.push_str(buf);
                buf.clear();
                return;
            }
        }
        out.push(Seg { t: std::mem::take(buf), s: None, i, r });
    }

    let mut chars = src.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '[' | ']' => {
                flush(&mut out, &mut buf, italic, red);
                italic = c == '[';
            }
            '‹' | '›' => {
                flush(&mut out, &mut buf, italic, red);
                red = c == '‹';
            }
            '{' => {
                let mut num = String::new();
                for d in chars.by_ref() {
                    if d == '}' {
                        break;
                    }
                    num.push(d);
                }
                // detach the trailing word from buf and tag it
                let split = buf
                    .char_indices()
                    .rev()
                    .find(|(_, ch)| !(ch.is_alphanumeric() || *ch == '\'' || *ch == '’' || *ch == '-'))
                    .map(|(idx, ch)| idx + ch.len_utf8())
                    .unwrap_or(0);
                let word = buf.split_off(split);
                flush(&mut out, &mut buf, italic, red);
                if word.is_empty() {
                    // tag lands on a word already emitted (e.g. "[are]{H..}")
                    if let Some(last) = out.last_mut() {
                        if last.s.is_none() {
                            last.s = Some(num);
                        }
                    }
                } else {
                    out.push(Seg { t: word, s: Some(num), i: italic, r: red });
                }
            }
            _ => buf.push(c),
        }
    }
    flush(&mut out, &mut buf, italic, red);
    out
}

/// Plain text without any markup.
pub fn plain(src: &str) -> String {
    let mut s = String::with_capacity(src.len());
    let mut skip = false;
    for c in src.chars() {
        match c {
            '{' => skip = true,
            '}' => skip = false,
            '[' | ']' | '‹' | '›' | '¶' => {}
            _ if !skip => s.push(c),
            _ => {}
        }
    }
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// All Strong's numbers in a verse.
pub fn strongs(src: &str) -> Vec<&str> {
    let mut v = Vec::new();
    let mut rest = src;
    while let Some(a) = rest.find('{') {
        if let Some(b) = rest[a..].find('}') {
            v.push(&rest[a + 1..a + b]);
            rest = &rest[a + b + 1..];
        } else {
            break;
        }
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tokenises() {
        let s = segments("‹Blessed{G3107} [are] the poor{G4434} in spirit{G4151}.›");
        assert_eq!(s[0], Seg { t: "Blessed".into(), s: Some("G3107".into()), i: false, r: true });
        assert!(s.iter().any(|x| x.t == "are" && x.i && x.r));
        assert_eq!(plain("In the beginning{H7225} God{H430} [is]."), "In the beginning God is.");
        assert_eq!(strongs("a{H1} b{G2}"), vec!["H1", "G2"]);
    }
}

/// HTML (dictionary entries) -> plain text: tags removed, common entities decoded.
pub fn strip_html(src: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let mut in_tag = false;
    for c in src.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    let out = out.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&nbsp;", " ");
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

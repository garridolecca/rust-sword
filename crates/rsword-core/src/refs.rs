//! Book table and human-friendly reference parsing ("jn 3:16", "1 Cor 13", "Ps23").

use serde::Serialize;

/// (osis, name, extra aliases)
pub const BOOKS: [(&str, &str, &[&str]); 66] = [
    ("Gen", "Genesis", &["ge", "gn"]),
    ("Exod", "Exodus", &["ex", "exo"]),
    ("Lev", "Leviticus", &["le", "lv"]),
    ("Num", "Numbers", &["nu", "nm", "nb"]),
    ("Deut", "Deuteronomy", &["dt", "de"]),
    ("Josh", "Joshua", &["jos", "jsh"]),
    ("Judg", "Judges", &["jdg", "jg", "jdgs"]),
    ("Ruth", "Ruth", &["ru", "rth"]),
    ("1Sam", "1 Samuel", &["1sa", "1s", "isam", "isamuel"]),
    ("2Sam", "2 Samuel", &["2sa", "2s", "iisam", "iisamuel"]),
    ("1Kgs", "1 Kings", &["1ki", "1k", "1kin", "ikings"]),
    ("2Kgs", "2 Kings", &["2ki", "2k", "2kin", "iikings"]),
    ("1Chr", "1 Chronicles", &["1ch", "1chron", "ichronicles"]),
    ("2Chr", "2 Chronicles", &["2ch", "2chron", "iichronicles"]),
    ("Ezra", "Ezra", &["ezr"]),
    ("Neh", "Nehemiah", &["ne"]),
    ("Esth", "Esther", &["es", "est"]),
    ("Job", "Job", &["jb"]),
    ("Ps", "Psalms", &["psa", "psalm", "pss", "psm", "pslm"]),
    ("Prov", "Proverbs", &["pr", "prv", "pro"]),
    ("Eccl", "Ecclesiastes", &["ec", "ecc", "qoh"]),
    ("Song", "Song of Solomon", &["so", "sos", "songofsongs", "canticles", "sng"]),
    ("Isa", "Isaiah", &["is"]),
    ("Jer", "Jeremiah", &["je", "jr"]),
    ("Lam", "Lamentations", &["la"]),
    ("Ezek", "Ezekiel", &["eze", "ezk"]),
    ("Dan", "Daniel", &["da", "dn"]),
    ("Hos", "Hosea", &["ho"]),
    ("Joel", "Joel", &["jl", "joe"]),
    ("Amos", "Amos", &["am"]),
    ("Obad", "Obadiah", &["ob", "oba"]),
    ("Jonah", "Jonah", &["jnh", "jon"]),
    ("Mic", "Micah", &["mi"]),
    ("Nah", "Nahum", &["na"]),
    ("Hab", "Habakkuk", &["hb"]),
    ("Zeph", "Zephaniah", &["zep", "zp"]),
    ("Hag", "Haggai", &["hg"]),
    ("Zech", "Zechariah", &["zec", "zc"]),
    ("Mal", "Malachi", &["ml"]),
    ("Matt", "Matthew", &["mt", "mat"]),
    ("Mark", "Mark", &["mk", "mr", "mrk"]),
    ("Luke", "Luke", &["lk", "lu", "luk"]),
    ("John", "John", &["jn", "jhn", "joh"]),
    ("Acts", "Acts", &["ac", "act"]),
    ("Rom", "Romans", &["ro", "rm"]),
    ("1Cor", "1 Corinthians", &["1co", "icor", "icorinthians"]),
    ("2Cor", "2 Corinthians", &["2co", "iicor", "iicorinthians"]),
    ("Gal", "Galatians", &["ga"]),
    ("Eph", "Ephesians", &["ephes"]),
    ("Phil", "Philippians", &["php", "pp", "phi"]),
    ("Col", "Colossians", &["co"]),
    ("1Thess", "1 Thessalonians", &["1th", "1thes", "ithess"]),
    ("2Thess", "2 Thessalonians", &["2th", "2thes", "iithess"]),
    ("1Tim", "1 Timothy", &["1ti", "1tm", "itim"]),
    ("2Tim", "2 Timothy", &["2ti", "2tm", "iitim"]),
    ("Titus", "Titus", &["tit", "ti"]),
    ("Phlm", "Philemon", &["phm", "philem", "pm"]),
    ("Heb", "Hebrews", &["he"]),
    ("Jas", "James", &["jm", "ja", "jam"]),
    ("1Pet", "1 Peter", &["1pe", "1pt", "1p", "ipet"]),
    ("2Pet", "2 Peter", &["2pe", "2pt", "2p", "iipet"]),
    ("1John", "1 John", &["1jn", "1jo", "1j", "ijohn"]),
    ("2John", "2 John", &["2jn", "2jo", "2j", "iijohn"]),
    ("3John", "3 John", &["3jn", "3jo", "3j", "iiijohn"]),
    ("Jude", "Jude", &["jud", "jd"]),
    ("Rev", "Revelation", &["re", "rv", "apocalypse", "revelations"]),
];

/// Spanish book names (Reina-Valera tradition).
pub const BOOKS_ES: [&str; 66] = [
    "Génesis", "Éxodo", "Levítico", "Números", "Deuteronomio", "Josué", "Jueces", "Rut", "1 Samuel", "2 Samuel",
    "1 Reyes", "2 Reyes", "1 Crónicas", "2 Crónicas", "Esdras", "Nehemías", "Ester", "Job", "Salmos", "Proverbios",
    "Eclesiastés", "Cantares", "Isaías", "Jeremías", "Lamentaciones", "Ezequiel", "Daniel", "Oseas", "Joel", "Amós",
    "Abdías", "Jonás", "Miqueas", "Nahúm", "Habacuc", "Sofonías", "Hageo", "Zacarías", "Malaquías", "Mateo",
    "Marcos", "Lucas", "Juan", "Hechos", "Romanos", "1 Corintios", "2 Corintios", "Gálatas", "Efesios", "Filipenses",
    "Colosenses", "1 Tesalonicenses", "2 Tesalonicenses", "1 Timoteo", "2 Timoteo", "Tito", "Filemón", "Hebreos", "Santiago", "1 Pedro",
    "2 Pedro", "1 Juan", "2 Juan", "3 Juan", "Judas", "Apocalipsis",
];

/// Extra Spanish abbreviations and alternative names.
const ALIASES_ES: [(&str, u32); 22] = [
    ("gn", 1), ("ex", 2), ("lv", 3), ("nm", 4), ("dt", 5), ("jos", 6), ("jue", 7), ("sal", 19), ("pr", 20),
    ("ec", 21), ("cantardeloscantares", 22), ("cnt", 22), ("is", 23), ("jr", 24), ("mt", 40), ("mr", 41),
    ("mc", 41), ("lc", 42), ("jn", 43), ("hch", 44), ("ap", 66), ("stg", 59),
];

static SPANISH: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Language for labels produced by the engine ("es" or anything else = English).
pub fn set_lang(lang: &str) {
    SPANISH.store(lang.starts_with("es"), std::sync::atomic::Ordering::Relaxed);
}

/// Pack a reference into one integer: BBCCCVVV.
pub fn vid(book: u32, chapter: u32, verse: u32) -> u32 {
    book * 1_000_000 + chapter * 1000 + verse
}
pub fn book_of(id: u32) -> u32 {
    id / 1_000_000
}
pub fn chapter_of(id: u32) -> u32 {
    (id / 1000) % 1000
}
pub fn verse_of(id: u32) -> u32 {
    id % 1000
}

pub fn book_name(book: u32) -> &'static str {
    let i = book.wrapping_sub(1) as usize;
    if SPANISH.load(std::sync::atomic::Ordering::Relaxed) {
        return BOOKS_ES.get(i).copied().unwrap_or("?");
    }
    BOOKS.get(i).map(|b| b.1).unwrap_or("?")
}

/// "John 3:16" / "John 3:16-18" / "Ps 23" style label.
pub fn label(start: u32, end: Option<u32>) -> String {
    let base = format!("{} {}:{}", book_name(book_of(start)), chapter_of(start), verse_of(start));
    match end {
        Some(e) if e != start && book_of(e) == book_of(start) => {
            if chapter_of(e) == chapter_of(start) {
                if verse_of(e) >= 999 {
                    format!("{} {}", book_name(book_of(start)), chapter_of(start))
                } else {
                    format!("{}-{}", base, verse_of(e))
                }
            } else if verse_of(e) >= 999 {
                format!("{}-{}", base, chapter_of(e))
            } else {
                format!("{}-{}:{}", base, chapter_of(e), verse_of(e))
            }
        }
        _ => base,
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ParsedRef {
    pub book: u32,
    pub chapter: u32,
    /// 0 = whole chapter
    pub verse: u32,
    pub verse_end: u32,
}

fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ñ' => 'n',
            c => c,
        })
        .collect()
}

/// Resolve a (normalised) book token to a book number.
pub fn find_book(token: &str) -> Option<u32> {
    let t = norm(token);
    if t.is_empty() {
        return None;
    }
    // exact: osis, full name, alias
    for (i, (osis, name, aliases)) in BOOKS.iter().enumerate() {
        if norm(osis) == t || norm(name) == t || aliases.iter().any(|a| *a == t) {
            return Some(i as u32 + 1);
        }
    }
    // Spanish names and abbreviations
    for (i, name) in BOOKS_ES.iter().enumerate() {
        if norm(name) == t {
            return Some(i as u32 + 1);
        }
    }
    if let Some((_, b)) = ALIASES_ES.iter().find(|(a, _)| *a == t) {
        return Some(*b);
    }
    // unique-ish prefix of the full name (canonical order wins), English then Spanish
    for (i, (_, name, _)) in BOOKS.iter().enumerate() {
        if norm(name).starts_with(&t) && t.len() >= 2 {
            return Some(i as u32 + 1);
        }
    }
    for (i, name) in BOOKS_ES.iter().enumerate() {
        if norm(name).starts_with(&t) && t.len() >= 3 {
            return Some(i as u32 + 1);
        }
    }
    None
}

/// Parse free text such as "jn 3:16", "1 cor 13:4-7", "Psalm 23", "gen1.1".
pub fn parse(input: &str) -> Option<ParsedRef> {
    let s = input.trim();
    if s.is_empty() {
        return None;
    }
    // split into book part and numeric part: book may start with a digit ("1 John")
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    // leading ordinal
    while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == ' ') && i < 2 {
        i += 1;
    }
    // book letters
    while i < chars.len() && !chars[i].is_ascii_digit() {
        i += 1;
    }
    let (book_part, nums) = chars.split_at(i);
    let book_str: String = book_part.iter().collect();
    let book = find_book(&book_str)?;
    let nums: String = nums.iter().collect();
    let mut parts = nums
        .split(|c: char| !c.is_ascii_digit())
        .filter(|p| !p.is_empty())
        .map(|p| p.parse::<u32>().unwrap_or(0));
    let chapter = parts.next().unwrap_or(1).max(1);
    let verse = parts.next().unwrap_or(0);
    let verse_end = parts.next().unwrap_or(verse).max(verse);
    // single-chapter books: "Jude 5" means verse 5
    let single = matches!(book, 31 | 57 | 63 | 64 | 65);
    if single && verse == 0 && nums.trim().chars().all(|c| c.is_ascii_digit()) && chapter > 1 {
        return Some(ParsedRef { book, chapter: 1, verse: chapter, verse_end: chapter });
    }
    Some(ParsedRef { book, chapter, verse, verse_end })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_common_forms() {
        assert_eq!(parse("jn 3:16"), Some(ParsedRef { book: 43, chapter: 3, verse: 16, verse_end: 16 }));
        assert_eq!(parse("1 Cor 13:4-7").unwrap().book, 46);
        assert_eq!(parse("1cor13").unwrap().chapter, 13);
        assert_eq!(parse("Psalm 23").unwrap(), ParsedRef { book: 19, chapter: 23, verse: 0, verse_end: 0 });
        assert_eq!(parse("gen1.1").unwrap().verse, 1);
        assert_eq!(parse("Jude 5").unwrap().verse, 5);
        assert_eq!(parse("rev").unwrap().book, 66);
        assert_eq!(parse("phil 4:13").unwrap().book, 50);
        assert_eq!(parse("Song of Solomon 2:4").unwrap().book, 22);
        assert!(parse("xyz 1").is_none());
        // Spanish
        assert_eq!(parse("Juan 3:16").unwrap().book, 43);
        assert_eq!(parse("Génesis 1:1").unwrap().book, 1);
        assert_eq!(parse("genesis 1").unwrap().book, 1);
        assert_eq!(parse("Apocalipsis 22").unwrap().book, 66);
        assert_eq!(parse("1 Corintios 13").unwrap().book, 46);
        assert_eq!(parse("Santiago 1:5").unwrap().book, 59);
        assert_eq!(parse("Hechos 2").unwrap().book, 44);
        assert_eq!(parse("Salmos 23").unwrap().book, 19);
    }
    #[test]
    fn labels() {
        assert_eq!(label(43003016, None), "John 3:16");
        assert_eq!(label(43003016, Some(43003018)), "John 3:16-18");
        assert_eq!(label(19023001, Some(19023999)), "Psalms 23");
    }
}

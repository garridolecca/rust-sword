// "My Bibles": Bibles the user imports from files they own. They are kept only in this
// browser / app on this device (IndexedDB), never uploaded and never synced.
//
// Formats: e-Sword .bbli / unprotected .bblx, MySword .bbl.mybible, MyBible .SQLite3,
// USFM (.usfm/.sfm, several files at once), OSIS and Zefania XML, and plain text
// ("Genesis 1:1 In the beginning…" or "1<TAB>1<TAB>1<TAB>text" per line).
// Protected (encrypted) modules cannot be opened: only files the user can read freely.
import { rtfToHtml, loadSql } from "./esword.js";

const DB = "rust-sword-user-bibles", STORE = "bibles";
const vid = (b, c, v) => b * 1_000_000 + c * 1000 + v;

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "abbr" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode), st = t.objectStore(STORE);
    const out = fn(st);
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
}
export async function listUserBibles() {
  try { return (await tx("readonly", (s) => s.getAll())) || []; } catch { return []; }
}
export const saveUserBible = (b) => tx("readwrite", (s) => s.put(b));
export const deleteUserBible = (abbr) => tx("readwrite", (s) => s.delete(abbr));

// ------------------------------------------------------------------ readers

// English and Spanish names/abbreviations -> book number (for text and USFM ids)
const USFM_IDS = "GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV".split(" ");
const OSIS_IDS = "Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev".split(" ");
// MyBible numbers its books 10, 20, … (gaps for deuterocanonical books)
const MYBIBLE = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 190, 220, 230, 240, 250, 260, 290, 300, 310, 330, 340, 350, 360, 370, 380, 390, 400, 410, 420, 430, 440, 450, 460,
  470, 480, 490, 500, 510, 520, 530, 540, 550, 560, 570, 580, 590, 600, 610, 620, 630, 640, 650, 660, 670, 680, 690, 700, 710, 720, 730];

const decodeEntities = (s) => s.replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
const tidy = (s) => s.replace(/\s+/g, " ").replace(/\s+([,.;:!?])/g, "$1").trim();
/** HTML-ish verse text -> the app's markup: Strong's as word{G123}, the rest plain. */
function toMarkup(html, book) {
  const t = book >= 40 ? "G" : "H";
  return tidy(decodeEntities(String(html || "")
    .replace(/<(?:W|S)\s*([GH]?)(\d+)\s*>/gi, (_, p, n) => `\u0001${(p || t).toUpperCase()}${+n}\u0002`)   // MySword <WG123>, <S>123</S> handled below
    .replace(/<S>\s*(\d+)\s*<\/S>/gi, (_, n) => `\u0001${t}${+n}\u0002`)
    .replace(/<(?:br|\/p)\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")).replace(/[{}]/g, ""))
    .replace(/\s*\u0001([GH]\d+)\u0002/g, "{$1}");
}
/** e-Sword RTF verse -> markup; superscript Strong's numbers become tags. */
function rtfVerse(rtf, book) {
  const t = book >= 40 ? "G" : "H";
  const marked = String(rtf || "").replace(/\\super\s*([GH]?)(\d+)\s*\\nosupersub/g, (_, p, n) => `\u0001${p || t}${+n}\u0002`);
  return toMarkup(rtfToHtml(marked), book);
}

async function readSqlite(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(buf.slice(0, 15)) !== "SQLite format 3") {
    throw new Error("this file is protected (encrypted) or is not a Bible database. Only unprotected files can be imported.");
  }
  const SQL = await loadSql();
  const d = new SQL.Database(buf);
  const rows = (sql) => { const r = d.exec(sql)[0]; return r ? r.values.map((v) => Object.fromEntries(r.columns.map((c, i) => [c.toLowerCase(), v[i]]))) : []; };
  try {
    const tables = rows("SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name.toLowerCase());
    const meta = { name: file.name.replace(/(\.bbl)?\.[^.]+$/i, ""), abbr: "", lang: "" };
    if (tables.includes("details")) {
      const x = rows("SELECT * FROM Details LIMIT 1")[0] || {};
      meta.name = x.title || x.description || meta.name; meta.abbr = x.abbreviation || ""; meta.lang = x.language || "";
    }
    if (tables.includes("info")) { // MyBible: name/value pairs
      for (const r of rows("SELECT * FROM info")) {
        if (r.name === "description") meta.name = r.value || meta.name;
        if (r.name === "language") meta.lang = r.value || "";
      }
    }
    const verses = [];
    const protectedText = (list) => list.length && list.filter((x) => x != null && typeof x !== "string").length > list.length / 2;
    if (tables.includes("bible")) { // e-Sword, MySword
      if (protectedText(rows("SELECT Scripture FROM Bible LIMIT 50").map((r) => r.scripture))) throw new Error("this Bible is a protected module (its text is encrypted), so it can't be opened here. Only unprotected files can be imported.");
      for (const r of rows("SELECT Book, Chapter, Verse, Scripture FROM Bible")) {
        if (r.book >= 1 && r.book <= 66 && r.scripture) verses.push([vid(r.book, r.chapter, r.verse), /\\[a-z]/.test(r.scripture) ? rtfVerse(r.scripture, r.book) : toMarkup(r.scripture, r.book)]);
      }
    } else if (tables.includes("verses")) { // MyBible
      if (protectedText(rows("SELECT text FROM verses LIMIT 50").map((r) => r.text))) throw new Error("this Bible is a protected module (its text is encrypted), so it can't be opened here.");
      for (const r of rows("SELECT book_number, chapter, verse, text FROM verses")) {
        const b = MYBIBLE.indexOf(r.book_number) + 1;
        if (b && r.text) verses.push([vid(b, r.chapter, r.verse), toMarkup(r.text, b)]);
      }
    } else throw new Error("no Bible text found in this database (is it a commentary? use “Import from e-Sword” for those).");
    return { ...meta, verses };
  } finally { d.close(); }
}

function readUsfm(text, name) {
  const id = /\\id\s+(\w{3})/.exec(text)?.[1]?.toUpperCase();
  const b = USFM_IDS.indexOf(id) + 1;
  if (!b) return { verses: [] };
  const verses = [];
  let c = 0;
  const clean = (s) => tidy(s
    .replace(/\\f\s.*?\\f\*/gs, "").replace(/\\x\s.*?\\x\*/gs, "")                      // footnotes, cross references
    .replace(/\\w\s+([^|\\]*?)\|[^\\]*?strong="([HG]\d+)"[^\\]*?\\w\*/g, "$1{$2}")       // \w word|strong="H123"\w*
    .replace(/\\w\s+([^|\\]*?)(\|[^\\]*?)?\\w\*/g, "$1")
    .replace(/\\\+?[a-z]+\d*\*?/g, " "));
  for (const part of text.split(/(?=\\c\s+\d+)|(?=\\v\s+\d+)/)) {
    let m;
    if ((m = /^\\c\s+(\d+)/.exec(part))) { c = +m[1]; continue; }
    if ((m = /^\\v\s+(\d+)(?:-\d+)?\s*([\s\S]*)/.exec(part)) && c) {
      const t = clean(m[2]);
      if (t) verses.push([vid(b, c, +m[1]), t]);
    }
  }
  return { name: (/\\(?:toc1|h)\s+(.+)/.exec(text)?.[1] || name).trim(), verses };
}

function readXml(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("the XML could not be read.");
  const verses = [];
  const textOf = (el, b) => {
    const c = el.cloneNode(true);
    c.querySelectorAll("note, NOTE, rdg, title").forEach((n) => n.remove());
    c.querySelectorAll("w[lemma], gr[str], GR[str]").forEach((w) => {
      const s = /strong:([HG]\d+)/.exec(w.getAttribute("lemma") || "")?.[1] || (w.getAttribute("str") ? (b >= 40 ? "G" : "H") + +w.getAttribute("str") : "");
      if (s) w.textContent = `${w.textContent}{${s}}`;
    });
    return tidy(c.textContent);
  };
  // Zefania
  const zb = doc.querySelectorAll("BIBLEBOOK");
  if (zb.length) {
    for (const book of zb) {
      const b = +book.getAttribute("bnumber");
      if (b < 1 || b > 66) continue;
      for (const ch of book.querySelectorAll("CHAPTER")) for (const v of ch.querySelectorAll("VERS"))
        verses.push([vid(b, +ch.getAttribute("cnumber"), +v.getAttribute("vnumber")), textOf(v, b)]);
    }
    return { name: doc.querySelector("INFORMATION > title, title")?.textContent?.trim(), lang: doc.querySelector("INFORMATION > language")?.textContent?.trim(), verses };
  }
  // OSIS: <verse osisID="Gen.1.1">…</verse>, or milestones <verse sID/> … <verse eID/>
  const osisVid = (id) => { const [bk, c, v] = String(id).split(" ")[0].split("."); const b = OSIS_IDS.indexOf(bk) + 1; return b && +c && +v ? vid(b, +c, +v) : 0; };
  const milestones = doc.querySelectorAll("verse[sID]");
  if (milestones.length) {
    const walker = doc.createTreeWalker(doc.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let cur = 0, buf = "";
    const skip = (n) => { for (let p = n.parentNode; p; p = p.parentNode) if (p.nodeName === "note" || p.nodeName === "title") return true; return false; };
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 1 && n.nodeName === "verse") {
        if (n.getAttribute("sID")) { cur = osisVid(n.getAttribute("osisID")); buf = ""; }
        else if (n.getAttribute("eID") && cur) { if (tidy(buf)) verses.push([cur, tidy(buf)]); cur = 0; }
      } else if (n.nodeType === 1 && n.nodeName === "w" && cur) {
        const s = /strong:([HG]\d+)/.exec(n.getAttribute("lemma") || "")?.[1];
        if (s && !skip(n)) { buf += n.textContent + `{${s}}`; for (let k = n.childNodes.length; k > 0; k--) walker.nextNode(); }
      } else if (n.nodeType === 3 && cur && !skip(n)) buf += n.textContent;
    }
  } else {
    for (const v of doc.querySelectorAll("verse[osisID]")) {
      const id = osisVid(v.getAttribute("osisID"));
      if (id) verses.push([id, textOf(v, Math.floor(id / 1e6))]);
    }
  }
  const work = doc.querySelector("work");
  return { name: work?.querySelector("title")?.textContent?.trim(), lang: work?.querySelector("language")?.textContent?.trim(), verses };
}

/** Plain text: "1<TAB>1<TAB>1<TAB>text", "Gen 1:1 text" or "Genesis 1:1<TAB>text". parseRef = the engine's reference parser. */
async function readText(text, parseRef) {
  const verses = [];
  const cache = new Map();
  for (const line of text.split(/\r?\n/)) {
    let m;
    if ((m = /^\s*(\d{1,2})[\t,;|](\d{1,3})[\t,;|](\d{1,3})[\t,;|]\s*(.+)$/.exec(line))) {
      if (+m[1] >= 1 && +m[1] <= 66) verses.push([vid(+m[1], +m[2], +m[3]), tidy(m[4])]);
    } else if ((m = /^\s*((?:[1-3]\s?)?[^\d\s:]+\.?\s?\d{1,3}[:.]\d{1,3})[\s\t]+(.+)$/.exec(line))) {
      const key = m[1].replace(/\s*\d{1,3}[:.]\d{1,3}$/, "");
      let book = cache.get(key);
      if (book === undefined) { book = (await parseRef(`${key} 1:1`).catch(() => null))?.book || 0; cache.set(key, book); }
      const [, c, v] = /(\d{1,3})[:.](\d{1,3})$/.exec(m[1]);
      if (book) verses.push([vid(book, +c, +v), tidy(m[2])]);
    }
  }
  return { verses };
}

/** Read one or more files into { name, abbr, lang, verses } (USFM files are merged). */
export async function readBibleFiles(files, parseRef) {
  let out = { name: "", abbr: "", lang: "", verses: [] };
  for (const f of files) {
    const low = f.name.toLowerCase();
    let r;
    if (/\.(bbli|bblx|bbl|mybible|sqlite3?|db)$/.test(low)) r = await readSqlite(f);
    else {
      const text = await f.text();
      if (/\\id\s+\w{3}/.test(text.slice(0, 2000))) r = readUsfm(text, f.name);
      else if (/^\s*(<\?xml|<osis|<XMLBIBLE)/i.test(text)) r = readXml(text);
      else r = await readText(text, parseRef);
    }
    out = { name: out.name || r.name || "", abbr: out.abbr || r.abbr || "", lang: out.lang || r.lang || "", verses: out.verses.concat(r.verses || []) };
  }
  const seen = new Map();
  for (const [id, t] of out.verses) if (t && !seen.has(id)) seen.set(id, t);
  out.verses = [...seen].sort((a, b) => a[0] - b[0]);
  if (!out.verses.length) throw new Error("no verses were found. Supported: e-Sword .bbli (or unprotected .bblx), MySword, MyBible, USFM, OSIS, Zefania XML or a text file with one verse per line.");
  out.lang = /^(es|spa|span|españ)/i.test(out.lang) ? "es" : /^(en|eng)/i.test(out.lang) ? "en" : "";
  if (!out.name) out.name = files[0].name.replace(/\.[^.]+$/, "");
  return out;
}

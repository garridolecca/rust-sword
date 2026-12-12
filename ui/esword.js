// Import e-Sword files (SQLite): commentaries (.cmti / .cmtx) and personal notes
// (.notx, or a user "my commentary" .cmtx). Text is stored as RTF; it is turned
// into the app's small HTML subset. Bibles and dictionaries are not imported yet.
const SQLJS = "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/";
let sqlPromise = null;

function loadSql() {
  sqlPromise ||= new Promise((res, rej) => {
    if (window.initSqlJs) return res(window.initSqlJs({ locateFile: (f) => SQLJS + f }));
    const sc = document.createElement("script");
    sc.src = SQLJS + "sql-wasm.js";
    sc.onload = () => res(window.initSqlJs({ locateFile: (f) => SQLJS + f }));
    sc.onerror = () => { sqlPromise = null; rej(new Error("Could not load the e-Sword reader (needs internet once).")); };
    document.head.appendChild(sc);
  });
  return sqlPromise;
}

const CP1252 = { 128: "€", 130: "‚", 131: "ƒ", 132: "„", 133: "…", 134: "†", 135: "‡", 136: "ˆ", 137: "‰", 138: "Š", 139: "‹", 140: "Œ", 142: "Ž", 145: "‘", 146: "’", 147: "“", 148: "”", 149: "•", 150: "–", 151: "—", 152: "˜", 153: "™", 154: "š", 155: "›", 156: "œ", 158: "ž", 159: "Ÿ" };
const NAMED = { rquote: "’", lquote: "‘", rdblquote: "”", ldblquote: "“", emdash: "—", endash: "–", bullet: "•", emspace: " ", enspace: " " };
const escHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** RTF (as e-Sword stores it) -> simple HTML: paragraphs, bold, italic, verse links. */
export function rtfToHtml(rtf) {
  if (!rtf) return "";
  if (!/^\s*\{?\\rtf/.test(rtf) && !/\\(par|b|i|f\d|cf\d)\b/.test(rtf)) return `<p>${escHtml(rtf).replace(/\n{2,}/g, "</p><p>").replace(/\n/g, "<br>")}</p>`;
  let out = "", b = false, i = false, depth = 0, skipDepth = -1;
  const open = [];
  const setFmt = (nb, ni) => {
    if (nb !== b) { out += nb ? "<b>" : "</b>"; b = nb; }
    if (ni !== i) { out += ni ? "<i>" : "</i>"; i = ni; }
  };
  for (let k = 0; k < rtf.length; k++) {
    const c = rtf[k];
    if (c === "{") { depth++; open.push([b, i]); continue; }
    if (c === "}") { const [pb, pi] = open.pop() || [false, false]; if (skipDepth === depth) skipDepth = -1; depth--; if (skipDepth < 0) setFmt(pb, pi); continue; }
    if (skipDepth >= 0 && depth >= skipDepth) { if (c === "\\") { const m = /^\\[a-z]+-?\d* ?|^\\./i.exec(rtf.slice(k)); if (m) k += m[0].length - 1; } continue; }
    if (c === "\\") {
      const rest = rtf.slice(k);
      let m;
      if ((m = /^\\'([0-9a-f]{2})/i.exec(rest))) { const n = parseInt(m[1], 16); out += escHtml(CP1252[n] || String.fromCharCode(n)); k += 3; continue; }
      if ((m = /^\\u(-?\d+) ?\??/.exec(rest))) { let n = +m[1]; if (n < 0) n += 65536; out += escHtml(String.fromCharCode(n)); k += m[0].length - 1; continue; }
      if ((m = /^\\([a-z]+)(-?\d+)? ?/i.exec(rest))) {
        const w = m[1], arg = m[2];
        if (/^(fonttbl|colortbl|stylesheet|info|pict|object|header|footer|\*)$/.test(w)) skipDepth = depth;
        else if (w === "par" || w === "line") out += w === "par" ? "</p><p>" : "<br>";
        else if (w === "tab") out += " ";
        else if (NAMED[w]) out += NAMED[w];
        else if (w === "b") setFmt(arg !== "0", i);
        else if (w === "i") setFmt(b, arg !== "0");
        else if (w === "plain") setFmt(false, false);
        k += m[0].length - 1; continue;
      }
      if (rest[1] === "*") { skipDepth = depth; k++; continue; }
      if ("\\{}".includes(rest[1])) { out += escHtml(rest[1]); k++; continue; }
      k++; continue;
    }
    if (c === "\r" || c === "\n") continue;
    out += escHtml(c);
  }
  setFmt(false, false);
  return ("<p>" + out + "</p>").replace(/<p>\s*<\/p>/g, "").replace(/\s+/g, " ").trim();
}

const vid = (b, c, v) => b * 1_000_000 + c * 1000 + v;
const cols = (db, t) => { try { return db.exec(`PRAGMA table_info(${t})`)[0]?.values.map((r) => String(r[1]).toLowerCase()) || []; } catch { return []; } };
const rows = (db, sql) => { const r = db.exec(sql)[0]; return r ? r.values.map((v) => Object.fromEntries(r.columns.map((c, i) => [c.toLowerCase(), v[i]]))) : []; };

/** Read an e-Sword file. Returns { kind: "commentary"|"notes", title, abbr, sections:[[start,end,html]] } */
export async function readEsword(file) {
  const SQL = await loadSql();
  const db = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
  try {
    const tables = rows(db, "SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name.toLowerCase());
    let title = file.name.replace(/\.[^.]+$/, ""), abbr = "";
    if (tables.includes("details")) {
      const d = rows(db, "SELECT * FROM Details LIMIT 1")[0] || {};
      title = d.title || d.description || title; abbr = d.abbreviation || "";
    }
    if (tables.includes("bible")) throw new Error("This is an e-Sword Bible. Bibles can't be imported yet; commentaries and notes can.");
    const sections = [];
    if (tables.includes("verses") && cols(db, "verses").includes("versebegin")) {
      for (const r of rows(db, "SELECT * FROM Verses")) sections.push([vid(r.book, r.chapterbegin, r.versebegin), vid(r.book, r.chapterend || r.chapterbegin, r.verseend || r.versebegin), rtfToHtml(r.comments)]);
    }
    if (tables.includes("chapters")) for (const r of rows(db, "SELECT * FROM Chapters")) if (r.comments) sections.push([vid(r.book, r.chapter, 1), vid(r.book, r.chapter, 999), rtfToHtml(r.comments)]);
    if (tables.includes("books")) for (const r of rows(db, "SELECT * FROM Books")) if (r.comments && r.book) sections.push([vid(r.book, 1, 1), vid(r.book, 1, 999), rtfToHtml(r.comments)]);
    // personal notes (.notx): VerseNotes / ChapterNotes / BookNotes
    const notes = [];
    if (tables.includes("versenotes")) for (const r of rows(db, "SELECT * FROM VerseNotes")) notes.push([vid(r.book, r.chapter, r.verse), r.comments]);
    if (tables.includes("chapternotes")) for (const r of rows(db, "SELECT * FROM ChapterNotes")) notes.push([vid(r.book, r.chapter, 1), r.comments]);
    if (notes.length || /\.notx$/i.test(file.name)) {
      return { kind: "notes", title, notes: notes.map(([id, rtf]) => [id, htmlToText(rtfToHtml(rtf))]).filter(([, t]) => t) };
    }
    if (!sections.length) throw new Error("No commentary or notes found in this file.");
    return { kind: "commentary", title, abbr, sections: sections.filter((s) => s[2] && s[0] > 1_000_000).sort((a, b) => a[0] - b[0] || a[1] - b[1]) };
  } finally {
    db.close();
  }
}

const htmlToText = (h) => h.replace(/<\/p><p>|<br>/g, "\n").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();

/** Per-book files in the module format: { "<BB>": {"chapters": {"<B><CCC>": [[start,end,html,src],…]}} } */
export function toModuleFiles(sections, srcLabel) {
  const books = {};
  for (const [start, end, html] of sections) {
    const b = Math.floor(start / 1e6), c0 = Math.floor(start / 1000) % 1000, c1 = Math.floor(end / 1000) % 1000;
    const book = (books[b] ||= { chapters: {} });
    for (let ch = c0; ch <= Math.max(c0, c1); ch++) (book.chapters[String(b * 1000 + ch)] ||= []).push([start, end, html, srcLabel]);
  }
  return books;
}

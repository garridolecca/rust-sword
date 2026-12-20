import { rpc, platform, loadUser, saveUser, setLoadingHandler, setModuleInfo, fetchModuleFile, dropModuleCache, invokeDesktop, fetchJsonCached } from "./api.js";
import * as Sync from "./sync.js";
import { readEsword, toModuleFiles } from "./esword.js";
import { setLang, t, getLang } from "./i18n.js";
import { listUserBibles, saveUserBible, deleteUserBible, readBibleFiles } from "./userbibles.js";

// ======================================================================== state
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const vid = (b, c, v) => b * 1_000_000 + c * 1000 + v;
const bookOf = (id) => Math.floor(id / 1_000_000);
const chapOf = (id) => Math.floor(id / 1000) % 1000;
const verseOf = (id) => id % 1000;

const GENRES = [
  [1, 5, "law"], [6, 17, "hist"], [18, 22, "poetry"], [23, 27, "major"], [28, 39, "minor"],
  [40, 43, "gospel"], [44, 44, "acts"], [45, 57, "paul"], [58, 65, "general"], [66, 66, "rev"],
];
const genreOf = (b) => GENRES.find(([a, z]) => b >= a && b <= z)[2];
const HL_COLORS = ["yellow", "green", "blue", "pink", "orange"];

const DEFAULT_SETTINGS = {
  theme: "light", fontSize: 19, font: "serif", redLetter: true, strongs: "hover",
  lang: /^es\b/i.test(navigator.language || "") ? "es" : "en", citeStyle: "simple",
  layout: "paragraph", studyWidth: 440,
  studyScale: 1, showBible: true, showStudy: true, commFilter: "chapter", comm: "MHCC",
};
const SIZES = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 26, 28, 30, 32, 36];
const STUDY_SCALES = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.7];

const S = {
  info: null,
  book: 43, chapter: 3, verse: 16,
  bibles: ["KJV"],
  comm: "MHCC", dict: "EBD",
  tab: "commentary",
  drawer: null,
  strongNum: "G26",
  dictTerm: null,
  history: [], hpos: -1,
  chapterData: null,
  search: { query: "", mode: "all", scope: "all", bible: "KJV", result: null },
};
let U = { highlights: {}, notes: {}, bookmarks: [], modules: [], plan: { done: {} }, settings: { ...DEFAULT_SETTINGS } };
const persist = () => {
  U.last = { book: S.book, chapter: S.chapter, verse: S.verse, bibles: S.bibles, tab: S.tab };
  Sync.track(U); // stamps changed notes/highlights/settings for Drive sync
  saveUser(U);
  syncSoon(4000);
};

// ======================================================================== Google Drive sync
const SYNC = { account: null, state: "off", last: 0, error: "", timer: null, running: null };

function syncSoon(ms) {
  if (!SYNC.account) return;
  clearTimeout(SYNC.timer);
  SYNC.timer = setTimeout(runSync, ms);
}

function setSyncState(state, error = "") {
  SYNC.state = state; SYNC.error = error;
  const b = $("#sync-btn");
  if (!b) return;
  b.hidden = !SYNC.account;
  b.dataset.state = state;
  b.title = { syncing: "Syncing with Google Drive…", ok: `Synced with Google Drive${SYNC.last ? " at " + new Date(SYNC.last).toLocaleTimeString() : ""}`,
    error: `Sync problem: ${error}. Click to retry.`, offline: "Offline: changes will sync when you're back online",
    auth: "Click to sync with Google Drive" }[state] || "Google Drive sync";
  if (S.drawer === "settings") renderSyncSection();
}

async function runSync({ restore = false } = {}) {
  if (!SYNC.account) return;
  if (SYNC.running) return SYNC.running;
  if (!navigator.onLine) return setSyncState("offline");
  setSyncState("syncing");
  SYNC.running = (async () => {
    try {
      const { changedLocal, restored } = await Sync.syncNow(U, { restore });
      saveUser(U);
      SYNC.last = Date.now();
      setSyncState("ok");
      if (restored) { await applyRemoteChanges({ quiet: true, moveTo: true }); toast(restoredMessage(restored)); }
      else if (restore) toast("Connected. Your notes and settings are now backed up to Google Drive.");
      else if (changedLocal) await applyRemoteChanges();
    } catch (e) {
      if (e.needsClick) { setSyncState("auth"); return; }
      console.warn("sync", e);
      setSyncState(navigator.onLine ? "error" : "offline", e.message);
    } finally {
      SYNC.running = null;
    }
  })();
  return SYNC.running;
}

function restoredMessage(n) {
  const parts = [[n.notes, "note"], [n.highlights, "highlight"], [n.bookmarks, "bookmark"], [n.modules, "module"], [n.sermons, "sermon"], [n.prayers, "prayer"]]
    .filter(([c]) => c).map(([c, w]) => `${c} ${w}${c === 1 ? "" : "s"}`);
  if (n.settings) parts.push("your settings");
  return parts.length ? `Restored from Google Drive: ${parts.join(", ")}.` : "Connected. Nothing was saved in Google Drive yet; your data is backed up from now on.";
}

/** Another device changed something (or a restore): refresh what is on screen. */
async function applyRemoteChanges({ quiet = false, moveTo = false } = {}) {
  applySettings();
  await applyLanguage();
  await registerModules();
  if (moveTo && U.last?.book) {
    const bibles = (U.last.bibles || []).filter((b) => langBibles().some((x) => x.abbr === b));
    if (bibles.length) S.bibles = bibles;
    await go(U.last.book, U.last.chapter || 1, U.last.verse || 1);
  } else {
    await renderChapter();
    selectVerse(S.verse);
  }
  if (S.drawer && S.drawer !== "search") openDrawer(S.drawer), openDrawer(S.drawer);
  if (!quiet) toast("Updated from your other devices.");
}

/** First launch on a device with nothing saved: offer to bring everything back. */
function offerRestore() {
  if (!Sync.syncConfigured() || SYNC.account || U.settings.welcomeSeen) return;
  const empty = !Object.keys(U.notes || {}).length && !Object.keys(U.highlights || {}).length && !(U.bookmarks || []).length && !(U.modules || []).length;
  U.settings.welcomeSeen = true; persist();
  if (!empty) return;
  toast("Already use Rust-Sword? Connect Google Drive to bring back your notes, highlights, modules and settings.", { label: "Restore", run: () => syncAction("connect") });
}

async function showBackups() {
  const el = $("#sync-backups");
  if (!el) return;
  el.innerHTML = `<small class="muted">Loading backups…</small>`;
  try {
    const list = await Sync.backups();
    el.innerHTML = list.length
      ? `<small class="muted">Daily copies of your Drive data (last 14 days). Restoring replaces notes, highlights, bookmarks, modules and settings on all your devices.</small>` +
        list.map((b) => `<div class="backup-row"><span>${esc(new Date(b.date + "T12:00").toLocaleDateString())}</span><button class="link-btn" data-restore-backup="${esc(b.id)}" data-date="${esc(b.date)}">Restore</button></div>`).join("")
      : `<small class="muted">No backups yet. A copy is kept each day your data changes.</small>`;
  } catch (e) {
    el.innerHTML = `<small class="muted">${esc(e.needsClick ? "Click Sync now first, then try again." : e.message)}</small>`;
  }
}

async function restoreBackup(id) {
  try {
    const n = await Sync.restoreBackup(U, id);
    saveUser(U);
    await applyRemoteChanges({ quiet: true });
    toast(restoredMessage(n).replace("from Google Drive", "from the backup"));
  } catch (e) {
    toast(`Could not restore: ${e.needsClick ? "click Sync now first" : e.message}`);
  }
}

async function initSync({ restore = false } = {}) {
  if (!Sync.syncSupported()) return;
  Sync.preloadWeb();
  SYNC.account = await Sync.account();
  setSyncState(SYNC.account ? "ok" : "off");
  if (!SYNC.account) return setTimeout(offerRestore, 2500);
  runSync({ restore });
  if (initSync.listening) return;
  initSync.listening = true;
  addEventListener("focus", () => syncSoon(800));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) syncSoon(800); });
  addEventListener("online", () => syncSoon(500));
  setInterval(() => syncSoon(0), 5 * 60 * 1000);
}

function renderSyncSection() {
  const el = $("#sync-section");
  if (!el) return;
  if (!Sync.syncSupported()) {
    el.innerHTML = `<label>Google Drive sync<small>Not available in this build. Use Export / Import.</small></label>`;
    return;
  }
  Sync.preloadWeb();
  if (!Sync.syncConfigured()) {
    el.innerHTML = `<label>Google Drive sync<small>Not configured in this build yet.</small></label>`;
    return;
  }
  if (!SYNC.account) {
    el.innerHTML = `<label>Google Drive sync<small>Keep notes, highlights, bookmarks, reading plan, settings and installed modules safe and the same on all your devices. Uses a private app folder in your Drive.</small></label>
      <button class="btn" data-sync="connect">${SYNC.state === "connecting" ? "Waiting for Google…" : "Connect Google Drive"}</button>`;
    return;
  }
  const when = SYNC.last ? new Date(SYNC.last).toLocaleString() : "not yet";
  el.innerHTML = `<label>Google Drive sync<small>Connected${SYNC.account.email ? " as " + esc(SYNC.account.email) : ""} · last synced ${esc(when)}${SYNC.state === "error" ? " · <b>" + esc(SYNC.error) + "</b>" : ""}${platform === "web" ? "<br>In the browser, Google asks you to click the cloud icon to sync again after about an hour." : ""}</small></label>
    <span style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn ghost" data-sync="now">${SYNC.state === "syncing" ? "Syncing…" : "Sync now"}</button><button class="btn ghost" data-sync="backups">Backups</button><button class="btn ghost" data-sync="disconnect">Disconnect</button></span>
    <div id="sync-backups"></div>`;
}

async function syncAction(what) {
  if (what === "now") {
    if (SYNC.state === "auth") { try { await Sync.reauth(); } catch (e) { return toast(e.message); } }
    return runSync();
  }
  if (what === "backups") return showBackups();
  if (what === "disconnect") {
    await Sync.disconnect();
    SYNC.account = null; setSyncState("off");
    return toast("Disconnected from Google Drive. Your data stays on this device.");
  }
  if (what === "connect") {
    try {
      setSyncState("connecting"); renderSyncSection();
      toast("Sign in with Google in your browser, then come back here.");
      const a = await Sync.connect(openExternal);
      SYNC.account = { email: a.email };
      toast(`Connected${a.email ? " as " + a.email : ""}. Restoring from Google Drive…`);
      await initSync({ restore: true });
    } catch (e) {
      setSyncState("off");
      toast(`Could not connect: ${e.message}`);
    }
  }
}

const bookName = (b) => (getLang() === "es" ? S.info?.books[b - 1]?.name_es : S.info?.books[b - 1]?.name) ?? "";
const refLabel = (id) => `${bookName(bookOf(id))} ${chapOf(id)}:${verseOf(id)}`;

// ---- one language at a time: in Spanish only Spanish content is listed, in English only English
const langOf = (r) => String(r?.lang || "en").slice(0, 2).toLowerCase();
const inLang = (r) => langOf(r) === getLang();
const langBibles = () => { const l = (S.info?.bibles || []).filter(inLang); return l.length ? l : S.info?.bibles || []; };
// study tabs whose content exists only in English (hidden while the interface is in Spanish)
const EN_ONLY_TABS = ["dictionary"]; // topics, illustrations and hymns have machine-translated Spanish sets
const tabAllowed = (t) => getLang() !== "es" || !EN_ONLY_TABS.includes(t) || (t === "dictionary" && (S.info?.dictionaries || []).some(inLang));
/** Keep the open Bibles, tabs and study tab within the interface language. */
function enforceLanguage() {
  $$("#study-tabs button[data-tab]").forEach((b) => (b.hidden = !tabAllowed(b.dataset.tab)));
  if (!tabAllowed(S.tab)) S.tab = "verse";
  if (!S.info) return;
  const ok = langBibles().map((b) => b.abbr);
  S.bibles = S.bibles.filter((b) => ok.includes(b));
  if (!S.bibles.length) S.bibles = [ok.includes(getLang() === "es" ? "RV1909" : "KJV") ? (getLang() === "es" ? "RV1909" : "KJV") : ok[0]];
}
/** Spanish counterparts of modules (catalogue entries with lang "es"); installed when switching to Spanish
 *  on web/mobile, where installing only records where the files are. */
async function ensureSpanishModules() {
  if (getLang() !== "es" || platform === "desktop") return;
  await loadCatalog();
  const have = new Set((U.modules || []).map((m) => m.abbr));
  if ((U.modules || []).some((m) => langOf(m) === "es")) return; // the user already chose
  const todo = (CATALOG.list || []).filter((m) => langOf(m) === "es" && catKind(m) === "verse" && !have.has(m.abbr));
  for (const m of todo) await installModule(m, { quiet: true });
  if (todo.length) { status(`${todo.length} comentarios en español instalados`); if (S.tab === "commentary" || S.tab === "verse") renderStudy(); }
}

function status(msg) {
  $("#status-msg").textContent = msg;
  clearTimeout(status.t);
  status.t = setTimeout(() => ($("#status-msg").textContent = ""), 3000);
}

/** Short message bubble; optional action button. */
function toast(msg, action) {
  $(".toast")?.remove();
  const el = document.createElement("div");
  el.className = "toast";
  el.setAttribute("role", "status");
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="btn ghost">${esc(action.label)}</button>` : ""}`;
  if (action) el.querySelector("button").onclick = () => { el.remove(); action.run(); };
  document.body.appendChild(el);
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.remove(), action ? 12000 : 5000);
}

function showModuleTab(abbr) {
  const c = S.info.commentaries.find((x) => x.abbr === abbr);
  if (!c) return;
  const shelf = shelfOf(c);
  S.tab = shelf; setSel(shelf, abbr); persist();
  if (S.drawer) openDrawer(S.drawer);
  if (isPhone()) setMobileView("study"); else renderStudy();
}

function alreadyInstalled(meta) {
  const shelf = SHELF[shelfOf(meta)];
  toast(`${meta.name} is already installed. Find it in the ${shelf === SHELF.works ? "Works" : "Commentary"} tabs.`,
    { label: "Show it", run: () => showModuleTab(meta.abbr) });
}

setLoadingHandler((on, msg) => {
  clearTimeout(setLoadingHandler.t);
  if (on) {
    $("#loading-msg").textContent = msg;
    setLoadingHandler.t = setTimeout(() => ($("#loading").hidden = false), 150);
  } else {
    $("#loading").hidden = true;
  }
});

// ======================================================================== settings
/** Language change: interface, engine labels, and a matching Bible. */
async function applyLanguage(prev) {
  const l = U.settings.lang;
  setLang(l);
  await rpc("set_lang", { lang: l });
  enforceLanguage();
  if (prev && prev !== l && S.info) {
    // only content in the new language: Bibles, commentaries, works, tabs
    S.bibles = [];
    enforceLanguage();
    ensureSpanishModules();
    await renderChapter(); selectVerse(S.verse);
    if (S.drawer) { const d = S.drawer; S.drawer = null; openDrawer(d); }
  }
}

function applySettings() {
  const st = U.settings;
  document.documentElement.dataset.theme = st.theme;
  document.documentElement.style.setProperty("--bible-size", st.fontSize + "px");
  document.documentElement.style.setProperty("--study-w", st.studyWidth + "px");
  // one text-size control drives everything: Bible, commentaries, lexicon,
  // dictionary, compare, notes, search results, tooltips
  const scale = st.fontSize / 19;
  document.documentElement.style.setProperty("--s", scale.toFixed(3));
  document.documentElement.style.setProperty("--ss", (scale * st.studyScale).toFixed(3));
  if (!st.showBible && !st.showStudy) st.showBible = true;
  $("#app").classList.toggle("hide-bible", !st.showBible);
  $("#app").classList.toggle("hide-study", !st.showStudy);
  $("#tog-bible").classList.toggle("on", st.showBible);
  $("#tog-study").classList.toggle("on", st.showStudy);
  const bt = $("#bible-text");
  bt.classList.toggle("sans", st.font === "sans");
  document.documentElement.classList.toggle("font-readable", st.font === "readable");
  if (st.font === "readable" && !$("#font-readable")) {
    const l = document.createElement("link"); l.id = "font-readable"; l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&display=swap";
    document.head.appendChild(l);
  }
  bt.classList.toggle("red-letter", st.redLetter);
  bt.classList.toggle("strongs-hover", st.strongs === "hover");
  bt.classList.toggle("strongs-inline", st.strongs === "inline");
  $$("#strongs-toggle button").forEach((b) => b.classList.toggle("on", b.dataset.v === st.strongs));
  $("#btn-theme use").setAttribute("href", st.theme === "dark" ? "#i-sun" : "#i-moon");
}

// ======================================================================== rendering helpers
function segsHtml(segs, highlight) {
  if (!segs) return '<span class="muted">—</span>';
  let html = "";
  for (const s of segs) {
    let t = esc(s.t).replace(/¶\s?/g, "");
    if (highlight?.length) t = markMatches(t, highlight);
    const cls = [s.r && "r", s.i && "it", s.s && "sw"].filter(Boolean).join(" ");
    if (s.s) html += `<span class="${cls}" data-s="${s.s}">${t}</span><sup class="sn" data-s="${s.s}">${s.s}</sup>`;
    else html += cls ? `<span class="${cls}">${t}</span>` : t;
  }
  return html;
}

function markMatches(t, terms) {
  for (const term of terms) {
    const pat = term.endsWith("*") ? esc(term.slice(0, -1)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\w*"
      : "\\b" + esc(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b";
    try { t = t.replace(new RegExp(`(${pat})(?![^<]*>)`, "gi"), '<mark class="match">$1</mark>'); } catch {}
  }
  return t;
}

const plainOf = (segs) => (segs || []).map((s) => s.t).join("").replace(/¶\s?/g, "").trim();

// ======================================================================== navigation
async function go(book, chapter, verse = 0, { push = true, scroll = true } = {}) {
  const info = S.info.books[book - 1];
  if (!info) return;
  chapter = Math.max(1, Math.min(chapter, info.chapters));
  const changed = book !== S.book || chapter !== S.chapter || !S.chapterData;
  S.book = book; S.chapter = chapter; S.verse = verse || (changed ? 1 : S.verse);
  if (push) {
    S.history = S.history.slice(0, S.hpos + 1);
    const last = S.history[S.history.length - 1];
    if (!last || last.book !== book || last.chapter !== chapter || last.verse !== S.verse) S.history.push({ book, chapter, verse: S.verse });
    if (S.history.length > 200) S.history.shift();
    S.hpos = S.history.length - 1;
  }
  updateNavButtons();
  if (changed) await renderChapter();
  selectVerse(S.verse, { scroll: scroll && (verse > 0 || changed), fromNav: true });
  persist();
}

function updateNavButtons() {
  $("#btn-back").disabled = S.hpos <= 0;
  $("#btn-fwd").disabled = S.hpos >= S.history.length - 1;
}

function historyStep(d) {
  const p = S.hpos + d;
  if (p < 0 || p >= S.history.length) return;
  S.hpos = p;
  const h = S.history[p];
  go(h.book, h.chapter, h.verse, { push: false });
}

function nextChapter(d) {
  let b = S.book, c = S.chapter + d;
  if (c < 1) { b = b > 1 ? b - 1 : 66; c = S.info.books[b - 1].chapters; }
  else if (c > S.info.books[b - 1].chapters) { b = b < 66 ? b + 1 : 1; c = 1; }
  go(b, c, 0);
  $("#bible-scroll").scrollTop = 0;
}

// ======================================================================== bible panel
async function renderChapter() {
  const data = await rpc("chapter", { bibles: S.bibles, book: S.book, chapter: S.chapter });
  S.chapterData = data;
  $("#ref-label").textContent = data.title;
  $("#status-ref").textContent = `${data.title} · ${S.bibles.join(" | ")}`;
  renderChips();

  const bt = $("#bible-text");
  const parallel = data.bibles.length > 1;
  bt.classList.toggle("parallel", parallel);
  const head = `<div class="chapter-sub">${esc(S.info.bibles.find((b) => b.abbr === data.bibles[0])?.name ?? "")}</div>
    <h1 class="chapter-title">${esc(data.title)}</h1>`;
  let body = "";
  const vClass = (id) => {
    const hl = U.highlights[id];
    return hl ? ` hl-${hl}` : "";
  };
  const vn = (r) => `<span class="vn${U.notes[r.id]?.text ? " has-note" : ""}" data-v="${r.v}">${r.v}</span>`;

  if (parallel) {
    const n = data.bibles.length;
    body = `<div class="ptable" style="grid-template-columns:repeat(${n},minmax(0,1fr))">`;
    body += data.bibles.map((b) => `<div class="phead">${esc(b)}</div>`).join("");
    for (const r of data.rows) {
      body += r.texts.map((segs) => `<div class="pcell verse${vClass(r.id)}" data-v="${r.v}">${vn(r)}${segsHtml(segs)}</div>`).join("");
    }
    body += "</div>";
  } else if (U.settings.layout === "paragraph") {
    body = '<p class="para">';
    data.rows.forEach((r, i) => {
      const segs = r.texts[0];
      const startsPara = segs?.[0]?.t?.trimStart().startsWith("¶") || segs?.[1]?.t?.trimStart().startsWith("¶");
      if (startsPara && i > 0) body += '</p><p class="para">';
      body += `<span class="verse${vClass(r.id)}" data-v="${r.v}">${vn(r)}${segsHtml(segs)}</span> `;
    });
    body += "</p>";
  } else if (U.settings.layout === "reverse") {
    // reverse interlinear: the English (or Spanish) text with the Hebrew / Greek word under each tagged word
    const il = await interlinearChapter(S.book).catch(() => null);
    const tagged = data.rows.some((r) => r.texts[0]?.some((x) => x.s));
    if (!tagged) body += `<p class="muted">${getLang() === "es" ? "Esta Biblia no tiene números Strong. El interlineal inverso usa una Biblia etiquetada (por ejemplo la KJV)." : "This Bible has no Strong's numbers. The reverse interlinear needs a tagged Bible such as the KJV."}</p>`;
    for (const r of data.rows) body += `<div class="verse line rev-verse${vClass(r.id)}" data-v="${r.v}">${vn(r)}${reverseHtml(r.texts[0], il?.[r.id], S.book)}</div>`;
    if (!il) body = `<p class="muted">The interlinear needs an internet connection the first time.</p>` + body;
  } else if (U.settings.layout === "interlinear") {
    const il = await interlinearChapter(S.book).catch(() => null);
    for (const r of data.rows) {
      const ws = il?.[r.id];
      body += `<div class="verse line il-verse${vClass(r.id)}" data-v="${r.v}">${vn(r)}${segsHtml(r.texts[0])}${ws ? interlinearHtml(ws, S.book) : ""}</div>`;
    }
    if (!il) body = `<p class="muted">The interlinear needs an internet connection the first time.</p>` + body;
  } else {
    for (const r of data.rows) body += `<span class="verse line${vClass(r.id)}" data-v="${r.v}">${vn(r)}${segsHtml(r.texts[0])}</span>`;
  }
  const prevB = S.chapter > 1 || S.book > 1, nextB = true;
  body += `<div class="chapter-footer">
      <button data-nav="-1" ${prevB ? "" : "hidden"}>${t("← Previous chapter")}</button>
      <button data-nav="1" ${nextB ? "" : "hidden"}>${t("Next chapter →")}</button></div>`;
  bt.innerHTML = head + body;
}

function renderChips() {
  const el = $("#bible-chips");
  el.innerHTML = S.bibles.map((b, i) =>
    `<span class="chip on" data-b="${b}" title="${esc(S.info.bibles.find((x) => x.abbr === b)?.name)}">${b}${i > 0 ? '<svg class="x" data-remove="' + b + '"><use href="#i-x"/></svg>' : ""}</span>`
  ).join("") + (S.bibles.length < langBibles().length ? `<button class="chip add" id="add-bible" title="Add a parallel Bible"><svg><use href="#i-plus"/></svg>Parallel</button>` : "");
}

function selectVerse(v, { scroll = false, fromNav = false } = {}) {
  // clicking a verse leaves the Book outline and shows that verse's / chapter's comments
  if (!fromNav && U.settings.commFilter === "book") U.settings.commFilter = U.settings.commFilterPrev || "verse";
  S.verse = v;
  $$("#bible-text .verse.sel").forEach((e) => e.classList.remove("sel"));
  const els = $$(`#bible-text .verse[data-v="${v}"]`);
  els.forEach((e) => e.classList.add("sel"));
  if (scroll && els[0] && v > 1) {
    const sc = $("#bible-scroll");
    const top = els[0].getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 90;
    sc.scrollTo({ top, behavior: "smooth" });
  } else if (scroll && v <= 1) {
    $("#bible-scroll").scrollTop = 0;
  }
  $("#status-ref").textContent = `${refLabel(vid(S.book, S.chapter, v))} · ${S.bibles.join(" | ")}`;
  renderStudy();
  persist();
  if (LIVE.host) liveSend();
}

// ======================================================================== book picker
function openBookPicker() {
  const p = $("#book-picker");
  const btn = $("#ref-btn").getBoundingClientRect();
  p.style.left = btn.left + "px";
  p.style.top = btn.bottom + 6 + "px";
  const grid = (from, to) => S.info.books.slice(from - 1, to).map((b) =>
    `<button style="--g:var(--g-${genreOf(b.id)})" data-book="${b.id}" class="${b.id === S.book ? "cur" : ""}" title="${esc(b.name)}">${esc(shortName(b))}</button>`).join("");
  p.innerHTML = `<h5>Old Testament</h5><div class="book-grid">${grid(1, 39)}</div>
    <h5>New Testament</h5><div class="book-grid">${grid(40, 66)}</div>`;
  p.hidden = false;
}

function shortName(b) {
  if (getLang() === "es") {
    const n = b.name_es.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const m = n.match(/^(\d)\s(.+)$/);
    return m ? m[1] + m[2].slice(0, 3) : n.slice(0, 4);
  }
  const special = { "Song of Solomon": "Song", Philemon: "Phlm", Philippians: "Phil", Judges: "Judg", Jude: "Jude" };
  if (special[b.name]) return special[b.name];
  const m = b.name.match(/^(\d)\s(.+)$/);
  return m ? m[1] + m[2].slice(0, 3) : b.name.slice(0, 4);
}

function openChapterPicker(book) {
  const p = $("#book-picker");
  const b = S.info.books[book - 1];
  const chs = Array.from({ length: b.chapters }, (_, i) => i + 1);
  p.innerHTML = `<div class="picker-head"><button class="icon-btn sm" data-back-books><svg><use href="#i-chev-left"/></svg></button><b>${esc(b.name)}</b></div>
    <div class="ch-grid">${chs.map((c) => `<button data-ch="${c}" data-book="${book}" class="${book === S.book && c === S.chapter ? "cur" : ""}">${c}</button>`).join("")}</div>`;
}

// ======================================================================== study panel
async function renderStudy() {
  $$("#study-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === S.tab));
  const head = $("#study-head"), body = $("#study-body");
  const id = vid(S.book, S.chapter, S.verse);
  const token = (renderStudy.token = (renderStudy.token || 0) + 1);
  const stale = () => token !== renderStudy.token;
  if (!tabAllowed(S.tab)) { S.tab = "verse"; $$("#study-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === S.tab)); }
  try {
    switch (S.tab) {
      case "verse": await renderVerseStudy(stale); break;
      case "guide": await renderGuide(stale); break;
      case "commentary": case "works": await renderCommentary(stale); break;
      case "hymns": await renderHymns(stale); break;
      case "topics": await renderTopics(stale); break;
      case "illus": await renderIllustrations(stale); break;
      case "map": await renderMap(stale); break;
      case "xrefs": {
        const d = await rpc("xrefs", { id, bible: S.bibles[0] });
        if (stale()) return;
        head.innerHTML = `<h3>Cross references · ${esc(d.label)}</h3>`;
        body.innerHTML = d.items.length ? d.items.map((x) =>
          `<button class="xref" data-goto="${x.start}"><b>${esc(x.label)}</b><span>${esc(x.text)}</span></button>`).join("")
          + `<p class="muted" style="font-size:12px;margin-top:14px">Cross references: OpenBible.info (CC-BY), ranked by votes.</p>`
          : `<p class="muted">No cross references for ${esc(d.label)}.</p>`;
        body.scrollTop = 0;
        break;
      }
      case "lexicon": await renderLexicon(stale); break;
      case "dictionary": await renderDictionary(stale); break;
      case "compare": {
        const d = await rpc("compare", { id });
        if (stale()) return;
        head.innerHTML = `<h3>Compare · ${esc(d.label)}</h3>`;
        body.innerHTML = d.items.filter((it) => inLang(S.info.bibles.find((b) => b.abbr === it.abbr))).map((it) =>
          `<div class="cmp-item"><b>${esc(it.abbr)}</b><small>${esc(it.name)}</small><div class="${U.settings.redLetter ? "red-letter" : ""}">${segsHtml(it.segs)}</div></div>`).join("");
        break;
      }
      case "notes": renderNoteEditor(); break;
    }
  } catch (e) {
    body.innerHTML = `<p class="muted">Could not load: ${esc(e.message)}</p>`;
  }
}

// ---- "This verse": everything on the selected verse on one page
const clip = (html, n = 420) => {
  const t = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return esc(t.length > n ? t.slice(0, t.lastIndexOf(" ", n)) + "…" : t);
};
async function renderVerseStudy(stale) {
  const head = $("#study-head"), body = $("#study-body");
  const id = vid(S.book, S.chapter, S.verse);
  head.innerHTML = `<div class="comm-row"><h3 class="grow">Study · ${esc(refLabel(id))}</h3>
    <span class="vs-actions"><button class="btn ghost sm" data-speak-verse title="Read aloud">🔊</button><button class="btn ghost sm" data-listen title="Listen to the chapter (narrated audio Bible)">🎧</button><button class="btn ghost sm" data-verse-card title="Share as an image">🖼</button><button class="btn ghost sm" data-present title="Present full screen">⛶</button><button class="btn ghost sm" data-to-sermon="${id}" title="Add to sermon / lesson">＋ Sermon</button></span></div>`;
  body.innerHTML = '<p class="muted">Gathering everything on this verse…</p>';
  const [cmp, xr, hy] = await Promise.all([
    rpc("compare", { id }), rpc("xrefs", { id, bible: S.bibles[0] }).catch(() => ({ items: [] })),
    hymnsAt({ book: S.book, chapter: S.chapter, verse: S.verse }).catch(() => ({ verse: [] })),
  ]);
  if (stale()) return;
  const want = [...new Set([...S.bibles, getLang() === "es" ? "RV1909" : "KJV"])];
  const texts = cmp.items.filter((it) => want.includes(it.abbr) && inLang(S.info.bibles.find((b) => b.abbr === it.abbr))).sort((a, b) => want.indexOf(a.abbr) - want.indexOf(b.abbr));
  // original-language words (from the KJV with Strong's numbers)
  const kjv = cmp.items.find((it) => it.abbr === "KJV");
  const words = [];
  for (const sg of kjv?.segs || []) if (sg.s) for (const n of String(sg.s).split(/\s+/)) if (n && !words.some((w) => w.n === n)) words.push({ n, en: sg.t.trim() });
  const lex = await Promise.all(words.slice(0, 14).map((w) => rpc("strongs", { num: w.n }).then((d) => ({ ...w, e: d.entry })).catch(() => null)));
  if (stale()) return;
  // commentaries and works that speak to this verse
  const tabs = [...commTabs("commentary"), ...commTabs("works")];
  const cov = await coverageFor(tabs);
  if (stale()) return;
  const speak = [];
  for (const c of tabs.filter((c) => cov[c.abbr] === "verse")) {
    try {
      const d = await rpc("commentary", { abbr: c.abbr, book: S.book, chapter: S.chapter, verse: S.verse, filter: "verse" });
      if (stale()) return;
      if (d.items.length) speak.push({ c, x: d.items[0], approx: d.approx });
    } catch {}
  }
  const note = U.notes[id]?.text;
  const hl = U.highlights[id];
  let html = `<section class="vs-sec"><h4>Text</h4>${texts.map((it) => `<div class="vs-text"><b>${esc(it.abbr)}</b><div class="${U.settings.redLetter ? "red-letter" : ""}">${segsHtml(it.segs)}</div></div>`).join("")}</section>`;
  const lx = lex.filter((w) => w?.e);
  const ilw = (await interlinearChapter(S.book).catch(() => null))?.[id];
  if (stale()) return;
  if (ilw) html += `<section class="vs-sec"><h4>Interlinear <small>${S.book < 40 ? "Hebrew (WLC)" : "Greek (Byzantine)"} · tap a word</small></h4>${interlinearHtml(ilw, S.book, true)}</section>`;
  else if (lx.length) html += `<section class="vs-sec"><h4>Original words</h4><div class="vs-words">${lx.map((w) =>
    `<button class="vs-word" data-strong="${esc(w.n)}"><span class="lemma">${esc(w.e.lemma)}</span><small>${esc(w.e.xlit || "")} · ${esc(w.n)}</small><span class="en">“${esc(w.en)}”</span><span class="def">${esc((w.e.def || w.e.kjv || "").slice(0, 90))}</span></button>`).join("")}</div></section>`;
  html += `<section class="vs-sec"><h4>Commentaries &amp; works <small>${speak.length} speak to this verse</small></h4>${speak.length ? speak.map(({ c, x }) =>
    `<article class="vs-comm"><header><b>${esc(shortComm(c))}</b><small>${esc(c.author || c.name)}${c.year ? " · " + c.year : ""}</small></header><p>${clip(x.html)}</p><button class="age-open" data-comm-open="${esc(c.abbr)}" data-shelf="${shelfOf(c)}">Read in full →</button></article>`).join("")
    : `<p class="muted">No installed commentary speaks to this verse. <a href="#" data-open-modules="commentary">Add commentaries</a>.</p>`}
    ${speak.length > 1 ? `<button class="btn ghost sm" data-compare-comms>Compare side by side</button>` : ""}</section>`;
  if (xr.items?.length) html += `<section class="vs-sec"><h4>Cross references</h4>${xr.items.slice(0, 8).map((x) => `<button class="xref" data-goto="${x.start}"><b>${esc(x.label)}</b><span>${esc(x.text)}</span></button>`).join("")}${xr.items.length > 8 ? `<button class="link-btn" data-tab-go="xrefs">All ${xr.items.length} cross references →</button>` : ""}</section>`;
  const es = getLang() === "es";
  if (hy.verse?.length) html +=`<section class="vs-sec"><h4>Hymns on this verse</h4>${hy.verse.map((h) => `<div class="vs-hymn"><b>${esc(h.verses[0][0] || h.title)}</b><small>${esc(h.author)}</small></div>`).join("")}<button class="link-btn" data-tab-go="hymns">Open hymns →</button></section>`;
  const ill = await illustrationsFor(id).catch(() => []);
  if (stale()) return;
  if (ill.length) html += `<section class="vs-sec"><h4>Illustrations <small>Spurgeon</small></h4>${ill.slice(0, 4).map((x) => `<article class="vs-comm"><header><b>${esc(x.title)}</b><small>${esc(x.source || "")}</small></header><p>${esc(x.text.length > 360 ? x.text.slice(0, x.text.lastIndexOf(" ", 360)) + "…" : x.text)}</p></article>`).join("")}</section>`;
  const topics = await topicsFor(id).catch(() => []);
  if (stale()) return;
  const conf = await confessionsFor(id).catch(() => []);
  if (stale()) return;
  if (conf.length) html += `<section class="vs-sec"><h4>In the creeds &amp; confessions <small>${conf.length}</small></h4>${conf.slice(0, 6).map((c) =>
    `<button class="xref" data-conf-open="${esc(c.doc)}" data-conf-unit="${c.i}"><b>${esc(c.title)} ${esc(c.label)}</b><span>${esc(c.snip)}</span></button>`).join("")}${conf.length > 6 ? `<button class="link-btn" data-conf-verse="${id}">All ${conf.length} →</button>` : ""}</section>`;
  const inBooks = await booksFor(id).catch(() => []);
  if (stale()) return;
  // one entry per book (opening its first chapter that cites the verse), with how many chapters cite it
  const byDoc = [];
  for (const x of inBooks) { const g = byDoc.find((y) => y.doc === x.doc); if (g) g.n++; else byDoc.push({ ...x, n: 1 }); }
  if (byDoc.length) html += `<section class="vs-sec"><h4>In books <small>${byDoc.length}</small></h4>${byDoc.slice(0, 8).map((x) =>
    `<button class="xref" data-open-book-ch="${esc(x.doc)}" data-ch="${x.i}" data-range="${id}"><b>${esc(x.d.title)}</b><span>${esc(x.d.author)}${x.n > 1 ? ` · ${x.n} ${es ? "capítulos" : "chapters"}` : ""}</span></button>`).join("")}</section>`;
  if (topics.length) html += `<section class="vs-sec"><h4>Topics</h4><div class="term-chips">${topics.map((t) => `<button data-topic="${esc(t)}">${esc(t)}</button>`).join("")}</div></section>`;
  html += `<section class="vs-sec"><h4>Your study</h4>
    <div class="hl-row">${HL_COLORS.map((c) => `<button class="hl-${c}${hl === c ? " on" : ""}" data-hl="${c}" title="Highlight ${c}"></button>`).join("")}<button class="clear" data-hl="" title="Remove highlight"><svg><use href="#i-x"/></svg></button></div>
    ${note ? `<div class="vs-note">${noteHtml(note)}</div>` : ""}<button class="btn ghost sm" data-tab-go="notes">${note ? "Edit note" : "Write a note"}</button></section>`;
  body.innerHTML = html;
  body.scrollTop = 0;
}

// ---- commentary panel: e-Sword-style tabs, Verse | Chapter | Book filter
// Two shelves share one panel design: "commentary" = verse-by-verse
// commentaries, "works" = sermons & treatises indexed by passage.
const isWork = (c) => c.kind === "refs";
const shelfOf = (c) => (isWork(c) ? "works" : "commentary");
const curShelf = () => (S.tab === "works" ? "works" : "commentary");
const SHELF = {
  commentary: { order: "commTabs", sel: "comm", label: "commentary", plural: "commentaries" },
  works: { order: "workTabs", sel: "work", label: "work", plural: "works" },
};
const getSel = (shelf) => S[SHELF[shelf].sel];
function setSel(shelf, v) {
  S[SHELF[shelf].sel] = v;
  if (v !== "ALL" && v !== "AGES") U.settings[SHELF[shelf].sel] = v;
}

function commTabs(shelf = curShelf()) {
  // user's tab order; newly installed ones are appended
  const mine = S.info.commentaries.filter((c) => shelfOf(c) === shelf && inLang(c));
  const all = mine.map((c) => c.abbr);
  const order = (U.settings[SHELF[shelf].order] || []).filter((a) => all.includes(a));
  for (const a of all) if (!order.includes(a) && !(U.settings.hiddenTabs || []).includes(a)) order.push(a);
  return order.map((a) => mine.find((c) => c.abbr === a));
}

async function renderCommentary(stale) {
  const head = $("#study-head"), body = $("#study-body");
  const st = U.settings;
  const shelf = curShelf();
  const sh = SHELF[shelf];
  const tabs = commTabs(shelf);
  if (!tabs.length) {
    head.innerHTML = `<h3>${shelf === "works" ? "Works & sermons" : "Commentaries"}</h3>`;
    body.innerHTML = `<div class="empty-shelf"><p>${shelf === "works"
      ? "No works installed yet. Add Puritan and Reformer works (Owen, Goodwin, Manton, Watson, Baxter, Bunyan, Luther, Calvin…) and Spurgeon's sermons, indexed by the passages they expound."
      : "No commentaries installed."}</p><button class="btn" data-open-modules="${shelf}"><svg><use href="#i-plus"/></svg>Browse ${sh.plural}</button></div>`;
    return;
  }
  let sel = getSel(shelf);
  if (!tabs.some((c) => c.abbr === sel) && sel !== "ALL" && sel !== "AGES") { sel = tabs[0].abbr; setSel(shelf, sel); }
  if (sel === "AGES") return renderAges(stale, tabs, shelf);
  // which commentaries speak to this verse? (computed before drawing the tabs)
  head.innerHTML = head.innerHTML || '<p class="muted">Loading…</p>';
  const cov = await coverageFor(tabs);
  if (stale()) return;
  const has = (c) => cov[c.abbr] === "verse";
  const showAll = !!st.showAllTabs;
  if (!showAll && sel !== "ALL" && tabs.some(has) && !has(tabs.find((c) => c.abbr === sel) || {})) {
    sel = tabs.find(has).abbr; // the open tab has nothing here: move to one that does
    S[SHELF[shelf].sel] = sel;
  }
  const visibleTabs = showAll ? tabs : tabs.filter((c) => has(c) || c.abbr === sel);
  const hiddenTabs = tabs.filter((c) => !visibleTabs.includes(c));
  const why = (c) => ({ chapter: "chapter only", book: "nothing on this chapter", none: `nothing on ${bookName(S.book)}` }[cov[c.abbr]] || "");
  const all = sel === "ALL";
  const filter = all ? "verse" : st.commFilter;
  const id = vid(S.book, S.chapter, S.verse);
  const ref = filter === "verse" ? refLabel(id) : filter === "book" ? bookName(S.book) : `${bookName(S.book)} ${S.chapter}`;
  head.innerHTML = `<div class="comm-bar">
      <div class="ctabs" id="ctabs" role="tablist" aria-label="${sh.plural}">${visibleTabs.map((c) =>
        `<button role="tab" draggable="true" data-comm="${c.abbr}" data-cov="${cov[c.abbr] || "none"}" class="ctab${sel === c.abbr ? " on" : ""}${c.books.includes(S.book) ? "" : " none"}" title="${esc(c.name)}${c.author ? " · " + esc(c.author) : ""}${c.year ? " (" + c.year + ")" : ""}"><i class="cov"></i>${esc(shortComm(c))}</button>`).join("")}
        ${!tabs.some(has) && !showAll ? `<span class="ctab-empty">No commentary on this verse</span>` : ""}
        <button role="tab" data-comm="ALL" class="ctab all${all ? " on" : ""}" title="Every ${sh.label} on the selected verse">All</button>
        ${shelf === "commentary" ? `<button role="tab" data-comm="AGES" class="ctab all" title="How the church has read this verse, era by era">Through the ages</button>` : ""}
        ${hiddenTabs.length || showAll ? `<button class="ctab more" data-more-tabs title="Commentaries with nothing on this verse"><span>${showAll ? "Fewer tabs" : `More (${hiddenTabs.length})`}</span> ▾</button>` : ""}
        <button class="ctab add" data-open-modules="${shelf}" title="Add ${sh.plural} from the library"><svg><use href="#i-plus"/></svg></button>
      </div>
      <div class="more-pop" id="more-pop" hidden>
        ${hiddenTabs.map((c) => `<button data-comm="${c.abbr}"><b>${esc(shortComm(c))}</b><small>${esc(why(c))}</small></button>`).join("")}
        <label class="more-all"><input type="checkbox" data-show-all-tabs ${showAll ? "checked" : ""}/> Show all tabs</label>
      </div>
      <div class="comm-row">
        <h3 class="grow">${esc(ref)}</h3>
        <div class="seg mini-seg" title="Verse: only comments on the selected verse · Chapter: the whole chapter · Book: outline of the whole book">
          <button data-commfilter="verse" class="${filter === "verse" ? "on" : ""}">Verse</button><button data-commfilter="chapter" class="${filter === "chapter" ? "on" : ""}" ${all ? "disabled" : ""}>Chapter</button><button data-commfilter="book" class="${filter === "book" ? "on" : ""}" ${all ? "disabled" : ""}>Book</button>
        </div>
        <div class="seg mini-seg" title="Commentary text size"><button data-ss="-1">A−</button><button data-ss="1">A+</button></div>
      </div></div>`;
  $("#ctabs .ctab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (!all && !tabs.some((c) => c.abbr === sel)) return;

  const list = all ? tabs.filter(has) : [tabs.find((c) => c.abbr === sel) || tabs[0]];
  if (all && !list.length) { body.innerHTML = `<p class="muted">No installed ${sh.plural} on ${esc(refLabel(id))}.</p>`; return; }
  const results = [];
  for (const c of list) {
    results.push(await rpc("commentary", { abbr: c.abbr, book: S.book, chapter: S.chapter, verse: S.verse, filter }));
    if (stale()) return;
  }
  const srcLine = (x) => sourceLine(x.src, results[0]?.abbr, `${x.start}-${x.end}`);
  S.lastComm = results[0] || null;
  const sec = (x) => `<div class="comm-sec${x.focus && filter === "chapter" ? " focus" : ""}" data-start="${x.start}"><h4 data-goto="${x.start}">${esc(x.label)}</h4>${x.html}${srcLine(x)}</div>`;
  let html = "";
  const side = all && U.settings.commSide && results.length > 1;
  if (all && results.length > 1) html += `<div class="side-toggle"><label><input type="checkbox" data-comm-side ${side ? "checked" : ""}/> Side by side</label></div>`;
  if (side) {
    html += `<div class="comm-side">${results.map((d) => `<div class="side-col"><div class="comm-src"><span>${esc(shortComm(S.info.commentaries.find((c) => c.abbr === d.abbr) || d))}</span><span>${esc(d.author ?? "")}</span></div>${d.items.map((x) => `<div class="comm-sec">${x.html}</div>`).join("") || '<p class="muted">—</p>'}</div>`).join("")}</div>`;
    body.innerHTML = html; body.scrollTop = 0; return;
  }
  for (const d of results) {
    if (all) html += `<div class="comm-src"><span>${esc(d.name)}</span><span>${esc(d.author ?? "")}</span></div>`;
    if (!d.covers_book) {
      const alt = tabs.filter((c) => c.books.includes(S.book)).map(shortComm);
      html += `<p class="muted">${esc(d.name)} has no comments on ${esc(bookName(S.book))}.${alt.length ? " Try " + esc(alt.slice(0, 4).join(", ")) + "." : ""}</p>`;
    } else if (!d.items.length) {
      html += `<p class="muted">No comment on ${esc(ref)}${filter === "verse" ? ' — switch to <a href="#" data-commfilter="chapter">Chapter</a> to read around it' : ""}.</p>`;
    } else if (filter === "book") {
      html += bookOutline(d);
    } else {
      if (d.approx) html += `<p class="approx">No section is labelled for ${esc(refLabel(id))}; showing the comment that runs up to it.</p>`;
      html += d.items.map(sec).join("");
    }
  }
  if (!all && results[0]?.covers_book) html += `<p class="muted" style="font-size:12px;margin-top:14px">${esc(results[0].name)}${results[0].author ? " · " + esc(results[0].author) : ""} · public domain</p>`;
  body.innerHTML = html;
  if (filter === "book") {
    const f = $(".outline-item.focus", body);
    if (f) { f.scrollIntoView({ block: "center" }); toggleOutline(f, true); }
    else body.scrollTop = 0;
    return;
  }
  const f = filter === "chapter" && $(".comm-sec.focus", body);
  if (f) body.scrollTo({ top: f.offsetTop - body.offsetTop - 8, behavior: "smooth" });
  else body.scrollTop = 0;
}

function bookOutline(d) {
  let html = "", lastCh = 0;
  for (const x of d.items) {
    if (x.chapter !== lastCh) { html += `<div class="outline-ch">${esc(bookName(S.book))} ${x.chapter}</div>`; lastCh = x.chapter; }
    html += `<div class="outline-item${x.focus ? " focus" : ""}" data-abbr="${esc(d.abbr)}" data-start="${x.start}" data-end="${x.end}">
      <button class="outline-head"><svg><use href="#i-chev-right"/></svg><b>${esc(x.label)}</b>${x.src ? `<span>${esc(x.src)}</span>` : ""}<small>${x.words > 1000 ? Math.round(x.words / 100) / 10 + "k" : x.words} words</small></button>
      <div class="outline-body" hidden></div></div>`;
  }
  return html;
}

async function toggleOutline(item, open) {
  const bodyEl = $(".outline-body", item);
  const show = open ?? bodyEl.hidden;
  item.classList.toggle("open", show);
  bodyEl.hidden = !show;
  if (show && !bodyEl.dataset.loaded) {
    bodyEl.innerHTML = '<p class="muted">Loading…</p>';
    const x = await rpc("commentary_section", { abbr: item.dataset.abbr, book: S.book, start: +item.dataset.start, end: +item.dataset.end });
    bodyEl.innerHTML = x ? `${x.html}${sourceLine(x.src, item.dataset.abbr, `${item.dataset.start}-${item.dataset.end}`)}<p><a href="#" data-goto="${item.dataset.start}">Go to ${esc(x.label)} →</a></p>` : '<p class="muted">Not found.</p>';
    bodyEl.dataset.loaded = "1";
  }
}

const COV = new Map(); // "shelf|book|chapter|verse|modules" -> coverage map
async function coverageFor(tabs) {
  const key = `${S.book}|${S.chapter}|${S.verse}|${tabs.map((c) => c.abbr).join(",")}`;
  if (COV.has(key)) return COV.get(key);
  const inBook = tabs.filter((c) => c.books.includes(S.book));
  // web: download this Bible book of every installed module in parallel first
  if (platform !== "desktop") {
    const file = `${String(S.book).padStart(2, "0")}.json`;
    const mods = inBook.filter((c) => (U.modules || []).some((m) => m.abbr === c.abbr));
    let i = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (i < mods.length) { const m = mods[i++]; try { await fetchModuleFile(m.abbr, file); } catch {} }
    }));
  }
  let cov = {};
  try { cov = await rpc("coverage", { abbrs: inBook.map((c) => c.abbr), book: S.book, chapter: S.chapter, verse: S.verse }); } catch (e) { console.warn("coverage", e); }
  if (COV.size > 200) COV.clear();
  COV.set(key, cov);
  return cov;
}

async function updateCoverage(tabs, stale) {
  try {
    const cov = await rpc("coverage", { abbrs: tabs.filter((c) => c.books.includes(S.book)).map((c) => c.abbr), book: S.book, chapter: S.chapter, verse: S.verse });
    if (stale()) return;
    for (const b of $$("#ctabs .ctab[data-comm]")) {
      const lvl = cov[b.dataset.comm] || (b.dataset.comm === "ALL" ? "" : "none");
      b.dataset.cov = lvl;
      const what = { verse: "comments on this verse", chapter: "comments on this chapter, not this verse", book: "nothing on this chapter", none: "nothing on this book" }[lvl];
      if (what) b.setAttribute("aria-description", what);
    }
  } catch (e) { console.warn("coverage", e); }
}

// ---- Hymns for this text (Watts, Olney)
/** Hymns on a passage; in Spanish the Watts / Olney texts are replaced by their Spanish translation (lexicons/hymns-es). */
let HYMNS_ES = null;
async function hymnsAt(args) {
  const d = await rpc("hymns", args);
  if (getLang() !== "es") return d;
  const ix = await dataIndex("lexicons");
  if (!ix?.hymns_es) return { verse: [], chapter: [] };
  HYMNS_ES ||= dataFile("lexicons", ix.hymns_es.file).catch(() => (HYMNS_ES = null, {}));
  const m = await HYMNS_ES;
  const tr = (h) => { const x = m?.[`${h.collection}|${h.title}|${h.meter || ""}|${h.argument || ""}`]; return x ? { ...h, title: x.title, argument: x.argument, verses: x.verses, es: true } : null; };
  return { verse: (d.verse || []).map(tr).filter(Boolean), chapter: (d.chapter || []).map(tr).filter(Boolean) };
}
const hymnCard = (h, open) => `<article class="hymn${open ? " open" : ""}" data-hymn-title="${esc(h.title)}" data-hymn-author="${esc(h.author)}" data-hymn-coll="${esc(h.collection)}">
  <header data-hymn-toggle><b>${esc(h.verses[0][0] || h.title)}</b><small>${esc(h.author)} · ${esc(h.collection)}, ${esc(h.title)}${h.meter ? " · " + esc(h.meter) : ""}</small>
    <span class="hymn-ref"><a href="#" data-goto="${h.start}">${esc(h.label)}</a>${h.argument ? ` · <i data-noi18n>${esc(h.argument)}</i>` : ""}</span></header>
  <div class="hymn-verses" data-noi18n>${h.verses.map((v, i) => `<p><span class="hv">${i + 1}</span>${v.map(esc).join("<br>")}</p>`).join("")}
    <button class="age-more" data-hymn-speak>Read aloud</button></div>
</article>`;

async function renderHymns(stale) {
  const head = $("#study-head"), body = $("#study-body");
  const id = vid(S.book, S.chapter, S.verse);
  head.innerHTML = `<h3>Hymns · ${esc(refLabel(id))}</h3>`;
  const d = await hymnsAt({ book: S.book, chapter: S.chapter, verse: S.verse });
  if (stale()) return;
  let html = "";
  if (d.verse.length) html += d.verse.map((h, i) => hymnCard(h, i === 0)).join("");
  else html += `<p class="muted">No hymn is written on ${esc(refLabel(id))}.</p>`;
  if (d.chapter.length) html += `<div class="res-type">Also on ${esc(bookName(S.book))} ${S.chapter}</div>` + d.chapter.map((h) => hymnCard(h, false)).join("");
  html += `<p class="muted" style="font-size:12px;margin-top:14px">Isaac Watts, <i>Psalms and Hymns</i> (1707–1719); John Newton &amp; William Cowper, <i>Olney Hymns</i> (1779). Public domain.${getLang() === "es" ? " Traducción automática del sentido (no para cantar)." : ""}</p>`;
  body.innerHTML = html;
  body.scrollTop = 0;
}

// ---- "Through the ages": every commentary and work on the verse, grouped by era
const ERAS = ["Church Fathers & Medieval", "Reformers", "Puritans", "18th century", "19th century", "20th century", "Other"];
function eraOf(c) {
  if (c.era) return c.era;
  const y = +c.year || 0;
  return !y ? "Other" : y < 1520 ? "Church Fathers & Medieval" : y < 1600 ? "Reformers" : y < 1720 ? "Puritans" : y < 1800 ? "18th century" : y < 1900 ? "19th century" : "20th century";
}

async function renderAges(stale, tabs, shelf) {
  const head = $("#study-head"), body = $("#study-body");
  const id = vid(S.book, S.chapter, S.verse);
  head.innerHTML = `<div class="comm-bar">
      <div class="ctabs" id="ctabs" role="tablist">${tabs.map((c) => `<button role="tab" data-comm="${c.abbr}" class="ctab${c.books.includes(S.book) ? "" : " none"}"><i class="cov"></i>${esc(shortComm(c))}</button>`).join("")}
        <button role="tab" data-comm="ALL" class="ctab all">All</button>
        <button role="tab" data-comm="AGES" class="ctab all on">Through the ages</button>
        <button class="ctab add" data-open-modules="${shelf}" title="Add commentaries from the library"><svg><use href="#i-plus"/></svg></button></div>
      <div class="comm-row"><h3 class="grow">${esc(refLabel(id))}</h3><span class="muted" style="font-size:12px">How the church has read this verse</span>
        <div class="seg mini-seg" title="Commentary text size"><button data-ss="-1">A−</button><button data-ss="1">A+</button></div></div></div>`;
  body.innerHTML = '<p class="muted">Gathering every commentary and work on this verse…</p>';
  const all = S.info.commentaries.filter((c) => c.books.includes(S.book) && inLang(c));
  const found = [];
  for (const c of all) {
    try {
      const d = await rpc("commentary", { abbr: c.abbr, book: S.book, chapter: S.chapter, verse: S.verse, filter: "verse" });
      if (stale()) return;
      if (d.items.length && !d.approx) found.push({ c, d });
    } catch {}
  }
  if (!found.length) { body.innerHTML = `<p class="muted">No installed commentary or work comments on ${esc(refLabel(id))}. <a href="#" data-open-modules="commentary">Add more</a>.</p>`; return; }
  let html = "";
  for (const era of ERAS) {
    const group = found.filter(({ c }) => eraOf(c) === era).sort((a, b) => (+a.c.year || 9999) - (+b.c.year || 9999));
    if (!group.length) continue;
    html += `<div class="age-era"><span>${esc(era)}</span></div>`;
    for (const { c, d } of group) {
      const x = d.items[0];
      html += `<article class="age-card">
        <header><b>${esc(c.author || c.name)}</b>${c.year ? ` <small>${esc(String(c.year))}</small>` : ""}<small class="age-src">${esc(c.name)}${d.items.length > 1 ? ` · ${d.items.length} passages` : ""}</small></header>
        <div class="age-text">${x.html}</div>
        ${sourceLine(x.src, c.abbr, `${x.start}-${x.end}`)}
        <button class="age-more" data-age-more>Read more</button>
        <button class="age-open" data-comm-open="${esc(c.abbr)}" data-shelf="${shelfOf(c)}">Open in ${esc(shortComm(c))} tab →</button>
      </article>`;
    }
  }
  body.innerHTML = html;
  body.scrollTop = 0;
}

function cycleCommTab(d) {
  const shelf = curShelf();
  const tabs = [...commTabs(shelf).map((c) => c.abbr), "ALL"];
  const i = tabs.indexOf(getSel(shelf));
  setSel(shelf, tabs[(i + d + tabs.length) % tabs.length]);
  S.tab = shelf; persist(); renderStudy();
}

const baseShort = (c) => c.short || ({ MHCC: "Henry", CALVIN: "Calvin", RYLE: "Ryle" }[c.abbr]) || (c.author ? c.author.split(/[ ,]/).filter(Boolean).pop() : c.abbr);
/** Tab label; when two commentaries share a name (two Ryles), add the year. */
function shortComm(c) {
  const base = baseShort(c);
  const twins = (S.info?.commentaries || []).filter((x) => baseShort(x) === base);
  return twins.length > 1 && c.year ? `${base} ${c.year}` : base;
}

function select(kind, list, cur) {
  if (list.length < 2) return `<span class="muted" style="font-size:12px">${esc(list[0]?.name ?? "")}</span>`;
  return `<select data-select="${kind}">${list.map((r) => `<option value="${r.abbr}" ${r.abbr === cur ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select>`;
}

async function renderLexicon(stale) {
  const head = $("#study-head"), body = $("#study-body");
  head.innerHTML = `<input class="field" id="lex-q" placeholder="Strong's number or English word (love, G26, H7225)…" />`;
  const d = await rpc("strongs", { num: S.strongNum });
  if (stale()) return;
  let e = d.entry;
  if (!e) { body.innerHTML = `<p class="muted">No entry for ${esc(d.num)}.</p>`; return; }
  const es = getLang() === "es";
  // Spanish interface: Strong's definitions in Spanish (machine translation in the modules repo), English as fallback
  const esEntry = es ? await strongsEs(d.num).catch(() => null) : null;
  if (stale()) return;
  if (esEntry) e = { ...e, ...esEntry };
  const L = es ? { def: "Definición", der: "Derivación", kjv: esEntry?.kjv ? "En español" : "Uso en la KJV", as: "Traducida en la KJV como", find: `Buscar los ${d.verses} versículos`, what: "Lo que dicen los comentaristas sobre",
    src: `Concordancia exhaustiva de Strong (1890/1894)${esEntry ? " · traducción automática al español; puede contener errores" : ""}.` }
    : { def: "Definition", der: "Derivation", kjv: "KJV usage", as: "Translated in the KJV as", find: `Find all ${d.verses} verses`, what: "What the commentators say about", src: "Strong's Exhaustive Concordance (1890/1894) · JSON by Open Scriptures, CC-BY-SA." };
  const max = d.renderings[0]?.[1] || 1;
  body.innerHTML = `
    <div class="lex-head"><span class="lemma">${esc(e.lemma)}</span><span class="lex-num">${esc(d.num)}</span></div>
    <div class="lex-xlit">${esc(e.xlit)} ${e.pron ? `· <span>${esc(e.pron)}</span>` : ""}</div>
    ${e.def ? `<div class="lex-row"><label>${L.def}</label><div>${linkStrongs(esc(e.def))}</div></div>` : ""}
    ${e.derivation ? `<div class="lex-row"><label>${L.der}</label><div>${linkStrongs(esc(e.derivation))}</div></div>` : ""}
    ${e.kjv ? `<div class="lex-row"><label>${L.kjv}</label><div>${esc(e.kjv)}</div></div>` : ""}
    <div class="lex-row"><label>${L.as}</label>
      <div class="bars">${d.renderings.map(([w, n]) => `<div class="bar-row"><span>${esc(w)}</span><span class="b" style="width:${(n / max) * 100}%"></span><span class="n">${n}</span></div>`).join("")}</div></div>
    <div class="lex-row" style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn" data-find-strong="${esc(d.num)}"><svg><use href="#i-search"/></svg>${L.find}</button>${e.xlit ? `<button class="btn ghost" data-word-works="${esc(e.xlit)}">${L.what} “${esc(e.xlit)}”</button>` : ""}</div>
    <div id="full-lex"></div>
    <div id="word-study"></div>
    <p class="muted" style="font-size:12px">${L.src}</p>`;
  fullLexicon(d.num, stale).catch(() => {});
  wordStudy(d.num, stale).catch(() => {});
}

/** Spanish Strong's entry {def, kjv, derivation} (rust-sword-modules/lexicons/strongs-es.json.gz), or null. */
let STRONGS_ES = null;
async function strongsEs(num) {
  const ix = await dataIndex("lexicons");
  if (!ix?.es) return null;
  STRONGS_ES ||= dataFile("lexicons", ix.es.file).catch(() => (STRONGS_ES = null, {}));
  const k = String(num).toUpperCase().replace(/^([GH])0*/, "$1");
  return (await STRONGS_ES)?.[k] || null;
}

// ---- full lexicons keyed to Strong's: Abbott-Smith (Greek) and Brown-Driver-Briggs (Hebrew), English only
async function fullLexicon(num, stale) {
  if (getLang() === "es") return;
  const ix = await dataIndex("lexicons");
  const k = String(num).toUpperCase().replace(/^([GH])0*/, "$1");
  if (!ix?.lex?.[k[0]]) return;
  const m = await dataFile("lexicons", `lx-${k[0]}${Math.floor(+k.slice(1) / (ix.bucket || 200))}.json.gz`).catch(() => null);
  const el = $("#full-lex");
  if (!m?.[k] || !el || stale()) return;
  el.innerHTML = `<details class="lex-full" open><summary>${esc(ix.lex[k[0]].name)}</summary><div class="lex-full-body">${m[k]}</div>
    <p class="muted" style="font-size:12px">${esc(ix.lex[k[0]].license)}</p></details>`;
}

// ---- word study: forms, renderings (KJV + RV1909), where the word is used, key verses
async function wordStudyEntry(num) {
  const ix = await dataIndex("interlinear");
  if (!ix?.ws) return null;
  const m = await dataFile("interlinear", `ws-${num[0]}${Math.floor(+num.slice(1) / 100)}.json.gz`);
  return m[num] || null;
}
async function wordStudy(num, stale) {
  const w = await wordStudyEntry(num);
  const el = $("#word-study");
  if (!w || !el || stale()) return;
  const bars = (list) => { const mx = list[0]?.[1] || 1; return `<div class="bars">${list.map(([t, n]) => `<div class="bar-row"><span>${esc(t)}</span><span class="b" style="width:${(n / mx) * 100}%"></span><span class="n">${n}</span></div>`).join("")}</div>`; };
  const heb = num[0] === "H";
  const byBook = Object.fromEntries(w.books);
  const range = heb ? [1, 39] : [40, 66];
  const mx = Math.max(...w.books.map(([, n]) => n));
  const chart = `<div class="ws-chart" title="Occurrences by book">${Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i).map((b) =>
    `<button class="ws-col" data-ws-book="${b}" title="${esc(bookName(b))}: ${byBook[b] || 0}"><span style="height:${byBook[b] ? Math.max(4, (byBook[b] / mx) * 100) : 0}%"></span><small>${esc(shortName(S.info.books[b - 1]))}</small></button>`).join("")}</div>`;
  const key = w.refs.slice(0, 12);
  const vs = await rpc("verses", { bible: S.bibles[0], refs: key }).catch(() => []);
  if (stale() || !$("#word-study")) return;
  el.innerHTML = `<div class="ws">
    <h4 class="ws-h">Word study <small>${w.n} occurrences in ${w.refs.length} verses</small></h4>
    <div class="lex-row"><label>Where it is used</label><div>${chart}</div></div>
    <div class="lex-row"><label>Forms in the ${heb ? "Hebrew" : "Greek"} text</label><div class="ws-forms" dir="${heb ? "rtl" : "ltr"}">${w.forms.map(([f, n]) => `<span>${esc(f)} <small>${n}</small></span>`).join("")}</div></div>
    <div class="lex-row"><label>English (KJV)</label>${bars(w.en.slice(0, 8))}</div>
    ${w.es.length ? `<div class="lex-row"><label>Español (RV1909)</label>${bars(w.es.slice(0, 8))}</div>` : ""}
    <div class="lex-row"><label>Verses <small>first ${key.length} of ${w.refs.length}</small></label><div>${key.map((id, i) => `<button class="xref" data-goto="${id}"><b>${esc(refLabel(id))}</b><span>${esc((vs[i]?.text || "").replace(/¶\s?/g, ""))}</span></button>`).join("")}</div></div>
  </div>`;
}

// ---- grammar search over the interlinear: Robinson (Greek) and OSHB (Hebrew) parsing codes
const GRAMMAR_PRESETS = [["V-AAM-*", "Greek aorist imperatives"], ["V-PAP-*", "Greek present participles"], ["V-?P?-*", "Greek passive verbs"], ["V-RAI-*", "Greek perfect indicatives"],
  ["HVp*", "Hebrew Piel verbs"], ["HVh*", "Hebrew Hiphil verbs"], ["HVqv*", "Hebrew Qal imperatives"], ["HVNp*", "Hebrew Niphal perfects"]];
function grammarHelp() {
  return `<div class="gram-help"><p class="muted" style="font-size:12.5px">Type a parsing code, optionally with a Strong's number: <code>V-AAM-2S</code>, <code>V-AAM-* G4100</code>, <code>HVh* H3467</code>. <code>*</code> matches anything, <code>?</code> one letter.</p>
    <div class="term-chips">${GRAMMAR_PRESETS.map(([c, l]) => `<button data-gram="${esc(c)}">${esc(l)}</button>`).join("")}</div></div>`;
}
async function searchGrammar(query, out, scope = "all") {
  const toks = query.trim().split(/\s+/).filter(Boolean);
  const strong = toks.find((t) => /^[HG]\d+$/i.test(t))?.toUpperCase();
  const pats = toks.filter((t) => !/^[HG]\d+$/i.test(t));
  if (!pats.length && !strong) { out.innerHTML = grammarHelp(); return; }
  const rx = pats.map((p) => new RegExp("^" + p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i"));
  const isHeb = pats.some((p) => /^[HA]/.test(p) && !p.includes("-"));
  const inScope = (b) => scope === "ot" ? b < 40 : scope === "nt" ? b >= 40 : scope?.startsWith("book:") ? b === +scope.slice(5) : true;
  let books = Array.from({ length: 66 }, (_, i) => i + 1).filter(inScope);
  if (pats.length) books = books.filter((b) => isHeb ? b < 40 : pats.some((p) => p.includes("-")) ? b >= 40 : true);
  if (strong) books = books.filter((b) => (strong[0] === "H") === (b < 40));
  const token = (searchGrammar.token = (searchGrammar.token || 0) + 1);
  const hits = [];
  const match = (m) => !rx.length || rx.some((r) => r.test(m) || (/^[HA]/.test(m) && m.slice(1).split("/").some((part) => r.test(m[0] + part))));
  for (const b of books) {
    if (token !== searchGrammar.token) return;
    out.innerHTML = `<p class="muted">Searching ${esc(bookName(b))}… ${hits.length} found</p>`;
    const il = await interlinearChapter(b).catch(() => null);
    if (!il) continue;
    for (const [id, words] of Object.entries(il)) {
      const ws = words.filter((w) => (!strong || w[1] === strong) && match(w[2]));
      if (ws.length) hits.push([+id, ws]);
      if (hits.length >= 2000) break;
    }
    if (hits.length >= 2000) break;
  }
  hits.sort((a, b) => a[0] - b[0]);
  const shown = hits.slice(0, 300);
  const vs = await rpc("verses", { bible: S.bibles[0], refs: shown.map(([id]) => id) }).catch(() => []);
  if (token !== searchGrammar.token) return;
  out.innerHTML = `<div class="res-type">${hits.length}${hits.length >= 2000 ? "+" : ""} verses · ${esc(query)}</div>${hits.length > 300 ? `<p class="muted" style="font-size:12px">Showing the first 300.</p>` : ""}` +
    shown.map(([id, ws], i) => `<button class="xref" data-goto="${id}"><b>${esc(refLabel(id))} · <span class="gram-w">${ws.map((w) => esc(w[0])).join(", ")}</span></b><span>${esc(ws.map((w) => `${w[3] || w[1]} (${parseMorph(w[2], bookOf(id) < 40)})`).join("; "))}</span><span class="muted">${esc((vs[i]?.text || "").replace(/¶\s?/g, "").slice(0, 160))}</span></button>`).join("") +
    (hits.length ? "" : grammarHelp());
}

// ---- passage guide: one page per chapter
async function renderGuide(stale) {
  const head = $("#study-head"), body = $("#study-body");
  const title = `${bookName(S.book)} ${S.chapter}`;
  head.innerHTML = `<h3>Passage guide · ${esc(title)}</h3>`;
  body.innerHTML = '<p class="muted">Gathering the guide to this chapter…</p>';
  const rows = S.chapterData?.rows || [];
  const ids = rows.map((r) => r.id);
  let html = "";
  // key words: original words frequent here and rare elsewhere
  const il = await interlinearChapter(S.book).catch(() => null);
  if (stale()) return;
  if (il) {
    const tf = {};
    // content words only: nouns, verbs, adjectives (not articles, particles, conjunctions, prepositions, pronouns)
    const content = (m) => (/^[HA]/.test(m) ? m.slice(1).split("/").some((seg) => /^[NVA]/.test(seg) && !/^Np/.test(seg)) : /^[NVA](-|$)/.test(m));
    for (const id of ids) for (const w of il[id] || []) if (w[1] && content(w[2])) tf[w[1]] = (tf[w[1]] || 0) + 1;
    const cand = Object.entries(tf).filter(([, n]) => n >= 2);
    const scored = [];
    for (const [num, n] of cand) { const e = await wordStudyEntry(num).catch(() => null); if (e && e.n < 3000) scored.push([num, n, n * Math.log(445000 / e.n)]); }
    scored.sort((a, b) => b[2] - a[2]);
    const top = scored.slice(0, 10);
    const lex = await Promise.all(top.map(([num]) => rpc("strongs", { num }).then((d) => d.entry).catch(() => null)));
    if (stale()) return;
    if (top.length) html += `<section class="vs-sec"><h4>Key words <small>frequent here, rare elsewhere</small></h4><div class="vs-words">${top.map(([num, n], i) =>
      `<button class="vs-word" data-strong="${num}"><span class="lemma">${esc(lex[i]?.lemma || num)}</span><small>${esc(lex[i]?.xlit || "")} · ${num} · ${n}× here</small><span class="def">${esc((lex[i]?.def || lex[i]?.kjv || "").slice(0, 80))}</span></button>`).join("")}</div></section>`;
  }
  // outline from the section headings of the commentaries on this chapter
  const tabs = [...commTabs("commentary")];
  const lens = [];
  for (const c of tabs.slice(0, 20)) {
    try {
      const d = await rpc("commentary", { abbr: c.abbr, book: S.book, chapter: S.chapter, verse: 1, filter: "chapter" });
      const len = (d.items || []).reduce((a, x) => a + String(x.html || "").length, 0);
      if (len) lens.push({ c, len, items: d.items });
    } catch {}
    if (stale()) return;
  }
  lens.sort((a, b) => b.len - a.len);
  const outlineSrc = lens.find((x) => x.items.length >= 3 && x.items.length <= 30 && x.items.some((it) => it.start % 1000 !== it.end % 1000));
  if (outlineSrc) {
    const plain = (h) => String(h).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    html += `<section class="vs-sec"><h4>Outline <small>sections of ${esc(shortComm(outlineSrc.c))}</small></h4><ol class="guide-outline">${outlineSrc.items.filter((it) => it.start % 1000 && it.start % 1000 < 999).map((it) => {
      const t = plain(it.html); const first = t.split(/(?<=[.;:!?])\s/)[0].slice(0, 140);
      return `<li><a data-goto="${it.start}">${it.start % 1000}${it.end !== it.start && it.end % 1000 < 999 ? "–" + (it.end % 1000) : ""}</a> ${esc(first)}</li>`;
    }).join("")}</ol></section>`;
  }
  if (lens.length) html += `<section class="vs-sec"><h4>Who treats it at length</h4>${(() => { const mx = lens[0].len; return `<div class="bars">${lens.slice(0, 10).map((x) => `<div class="bar-row"><span><a href="#" data-comm-open="${esc(x.c.abbr)}" data-shelf="commentary">${esc(shortComm(x.c))}</a></span><span class="b" style="width:${(x.len / mx) * 100}%"></span><span class="n">${Math.round(x.len / 1000)}k</span></div>`).join("")}</div>`; })()}</section>`;
  // parallel passages: the cross references most often shared by the chapter's verses
  const xs = {};
  await Promise.all(ids.slice(0, 40).map(async (id) => { const d = await rpc("xrefs", { id, bible: S.bibles[0] }).catch(() => ({ items: [] })); for (const x of d.items.slice(0, 6)) { if (Math.floor(x.start / 1000) === Math.floor(id / 1000)) continue; const k = Math.floor(x.start / 1000); (xs[k] ||= { n: 0, start: x.start, label: x.label, text: x.text }).n++; } }));
  if (stale()) return;
  const par = Object.values(xs).sort((a, b) => b.n - a.n).slice(0, 8);
  if (par.length) html += `<section class="vs-sec"><h4>Parallel passages <small>chapters its cross references point to most</small></h4>${par.map((x) => `<button class="xref" data-goto="${x.start}"><b>${esc(bookName(bookOf(x.start)))} ${Math.floor(x.start / 1000) % 1000} <small>${x.n} links</small></b><span>${esc(x.label)}: ${esc(x.text)}</span></button>`).join("")}</section>`;
  // confessions citing this chapter
  const ix = await dataIndex("confessions");
  if (ix?.books?.includes(S.book)) {
    const v = await dataFile("confessions", `v-${pad2(S.book)}.json.gz`).catch(() => ({}));
    const cites = ids.flatMap((id) => (v[id] || []).map((x) => [id, ...x]));
    if (cites.length) {
      const docs = {}; for (const [id, doc] of cites) (docs[doc] ||= new Set()).add(id);
      const meta = Object.fromEntries(ix.docs.map((d) => [d.id, d.title]));
      html += `<section class="vs-sec"><h4>In the creeds &amp; confessions <small>${cites.length} citations</small></h4>${Object.entries(docs).sort((a, b) => b[1].size - a[1].size).slice(0, 8).map(([doc, set]) =>
        `<div class="guide-conf"><b>${esc(meta[doc] || doc)}</b> <span class="muted">cites</span> ${[...set].sort((a, b) => a - b).map((id) => `<a href="#" data-conf-verse="${id}">v.${id % 1000}</a>`).join(", ")}</div>`).join("")}</section>`;
    }
  }
  if (stale()) return;
  body.innerHTML = html || '<p class="muted">Nothing to show for this chapter yet.</p>';
  body.scrollTop = 0;
}

const linkStrongs = (html) => html.replace(/\b([HG])(\d{1,4})\b/g, '<a href="#" data-strong="$1$2">$1$2</a>');

async function lexiconSearch(q) {
  q = q.trim();
  if (!q) return;
  if (/^[hg]\d+$/i.test(q)) { S.strongNum = q.toUpperCase(); return renderStudy(); }
  const hits = await rpc("lexicon_search", { q });
  $("#study-body").innerHTML = hits.length
    ? hits.map((h) => `<button class="xref" data-strong="${h.num}"><b>${h.num} · <span style="font-family:serif;font-size:15px">${esc(h.lemma)}</span> ${esc(h.xlit)}</b><span>${esc(h.def)}</span></button>`).join("")
    : `<p class="muted">No lexicon entries for “${esc(q)}”.</p>`;
}

async function renderDictionary(stale) {
  const head = $("#study-head"), body = $("#study-body");
  const dicts = (S.info.dictionaries || []).filter(inLang);
  if (!dicts.some((d) => d.abbr === S.dict)) S.dict = dicts[0]?.abbr || "EBD";
  head.innerHTML = `<div class="dict-head"><input class="field" id="dict-q" placeholder="Look up a topic, person or place…" />${dicts.length > 1 ? `<select id="dict-pick" title="Dictionary">${dicts.map((d) => `<option value="${esc(d.abbr)}" ${d.abbr === S.dict ? "selected" : ""}>${esc(d.name.replace(/ \(\d+\)$/, ""))}</option>`).join("")}</select>` : ""}</div>`;
  $("#dict-pick")?.addEventListener("change", (e) => { S.dict = e.target.value; persist(); renderStudy(); });
  body.innerHTML = '<p class="muted">Opening the dictionary…</p>';
  const terms = await rpc("dictionary_for_chapter", { abbr: S.dict, book: S.book, chapter: S.chapter, bible: S.bibles[0] });
  if (stale()) return;
  if (!S.dictTerm || !terms.includes(S.dictTerm)) S.dictTerm = S.dictTerm || terms[0] || null;
  let entry = null;
  if (S.dictTerm) entry = await rpc("dictionary", { abbr: S.dict, term: S.dictTerm }).catch(() => null);
  if (!entry && terms[0] && S.dictTerm !== terms[0]) { S.dictTerm = terms[0]; entry = await rpc("dictionary", { abbr: S.dict, term: S.dictTerm }).catch(() => null); }
  if (stale()) return;
  body.innerHTML = `
    ${terms.length ? `<div class="muted" style="font-size:12px">Topics in ${esc(S.chapterData?.title ?? "")}</div>
    <div class="term-chips">${terms.map((t) => `<button data-term="${esc(t)}" class="${t === S.dictTerm ? "on" : ""}">${esc(t)}</button>`).join("")}</div>` : ""}
    <div class="dict-entry">${entry ? `<h2>${esc(entry.term)}</h2>${entry.html}` : '<p class="muted">Search for a term above.</p>'}</div>
    <p class="muted" style="font-size:12px;margin-top:16px">${esc(dicts.find((d) => d.abbr === S.dict)?.name || "Easton's Bible Dictionary (1897)")}, public domain.</p>`;
}

function renderNoteEditor() {
  const id = vid(S.book, S.chapter, S.verse);
  const note = U.notes[id];
  $("#study-head").innerHTML = `<h3>Note · ${esc(refLabel(id))}</h3><span class="saved" id="note-saved">${note?.updated ? "Saved " + new Date(note.updated).toLocaleString() : ""}</span>`;
  const chapterNotes = Object.entries(U.notes)
    .filter(([k, n]) => n.text && bookOf(+k) === S.book && chapOf(+k) === S.chapter && +k !== id)
    .sort((a, b) => a[0] - b[0]);
  $("#study-body").innerHTML = `
    <textarea class="note" id="note-text" placeholder="Write your study notes for ${esc(refLabel(id))}…">${esc(note?.text ?? "")}</textarea>
    <p class="muted note-help">**bold**, *italic*, “- ” lists, #tags, and [[Rom 8:28]] to link a verse.</p>
    ${note?.text ? `<div class="vs-note">${noteHtml(note.text)}</div>` : ""}
    ${chapterNotes.length ? `<div class="res-type">Other notes in this chapter</div>` + chapterNotes.map(([k, n]) =>
      `<div class="list-item"><div class="grow" data-goto="${k}"><b>${esc(refLabel(+k))}</b><p>${esc(n.text)}</p></div></div>`).join("") : ""}`;
}

// ======================================================================== drawer
async function openDrawer(name) {
  if (S.drawer === name) name = null;
  S.drawer = name;
  $$("#rail button").forEach((b) => b.classList.toggle("active", name ? b.dataset.drawer === name : b.dataset.mview === ($("#app").classList.contains("m-study") ? "study" : "bible")));
  $("#drawer").hidden = !name;
  if (!name) return;
  const titles = { search: "Search", library: "Library", bookmarks: "Bookmarks", notes: "Notes & highlights", plan: "Today", about: "About Rust-Sword", settings: "Settings", sermon: "Sermon builder", prayer: "Prayer list", live: "Live: share with the congregation", confessions: "Creeds & confessions", memory: "Scripture memory", family: "Family devotions" };
  $("#drawer-title").textContent = titles[name];
  const body = $("#drawer-body");
  switch (name) {
    case "search": renderSearchDrawer(); break;
    case "library": renderLibrary(body); break;
    case "bookmarks": renderBookmarks(body); break;
    case "notes": renderNotesList(body); break;
    case "plan": renderPlan(body); break;
    case "sermon": renderSermon(body); break;
    case "prayer": renderPrayer(body); break;
    case "live": renderLive(body); break;
    case "confessions": renderConfessions(body); break;
    case "memory": renderMemory(body); break;
    case "family": renderFamily(body); break;
    case "settings": renderSettings(body); break;
    case "about": renderAbout(body); break;
  }
}

function renderSearchDrawer() {
  const q = S.search;
  if (!langBibles().some((b) => b.abbr === q.bible)) q.bible = S.bibles[0];
  $("#drawer-body").innerHTML = `
    <form id="search-form">
      <input class="field" id="search-q" placeholder="Words, &quot;a phrase&quot;, believ*, -exclude, faith works /3, or G2316" value="${esc(q.query)}" />
      <div class="form-row">
        <select id="search-mode">
          ${[["all", "All words"], ["any", "Any word"], ["phrase", "Exact phrase"], ["near", "Words near each other"], ["strongs", "Strong's #"], ["meaning", "By meaning"], ["ask", "Ask the library (question)"], ["grammar", "Hebrew / Greek grammar"], ["works", "In commentaries & works"], ...(getLang() === "es" ? [] : [["library", "In books & dictionaries"]])].map(([v, l]) => `<option value="${v}" ${q.mode === v ? "selected" : ""}>${l}</option>`).join("")}
        </select>
        <select id="search-scope">
          ${[["all", "Whole Bible"], ["ot", "Old Testament"], ["nt", "New Testament"], [`book:${S.book}`, bookName(S.book)]].map(([v, l]) => `<option value="${v}" ${q.scope === v ? "selected" : ""}>${esc(l)}</option>`).join("")}
        </select>
        <select id="search-bible">${langBibles().map((b) => `<option ${q.bible === b.abbr ? "selected" : ""}>${b.abbr}</option>`).join("")}</select>
      </div>
      <button class="btn" style="width:100%;justify-content:center">Search</button>
    </form>
    <div id="search-results"></div>`;
  if (q.result) renderSearchResults();
  setTimeout(() => $("#search-q")?.focus(), 30);
}

async function runSearch() {
  const q = S.search;
  if (!q.query.trim()) return;
  $("#search-results").innerHTML = '<p class="muted">Searching…</p>';
  if (q.mode === "works") { q.result = null; return searchWorks(q.query, $("#search-results")); }
  if (q.mode === "library") { q.result = null; return searchLibraryText(q.query, $("#search-results")); }
  if (q.mode === "ask") { q.result = null; return askLibrary(q.query, $("#search-results"), q.scope); }
  if (q.mode === "grammar") { q.result = null; return searchGrammar(q.query, $("#search-results"), q.scope); }
  if (q.mode === "meaning") {
    q.result = null;
    $("#search-results").innerHTML = `<p class="muted">${SEM.ready ? "Searching by meaning…" : "Preparing search by meaning (first time: about 40 MB download)…"}</p>`;
    try {
      const ids = await searchMeaning(q.query, q.scope);
      const vs = await rpc("verses", { bible: q.bible, refs: ids });
      $("#search-results").innerHTML = `<div class="res-type">Verses closest in meaning to “${esc(q.query)}”</div>` +
        ids.map((id, i) => `<button class="xref" data-goto="${id}"><b>${esc(refLabel(id))}</b><span>${esc(vs[i]?.text || "")}</span></button>`).join("");
    } catch (e) { $("#search-results").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    return;
  }
  try {
    q.result = await rpc("search", { bible: q.bible, query: q.query, mode: q.mode, scope: q.scope, limit: 1000 });
    renderSearchResults();
  } catch (e) {
    $("#search-results").innerHTML = `<p class="muted">${esc(e.message)}</p>`;
  }
}

/** Full text of the dictionaries and the history books (English), ranked: dictionary titles first. */
const BOOK_TEXT = new Map(); // book id -> [{title, text}] (chapters, plain text)
async function bookChapters(doc) {
  if (BOOK_TEXT.has(doc.id)) return BOOK_TEXT.get(doc.id);
  const meta = await fetchJsonCached(await bookUrl(doc.id, `meta.json`));
  const n = Math.ceil(meta.pages.length / (meta.chunk || 4));
  const chunks = await Promise.all(Array.from({ length: n }, async (_, k) => fetchJsonCached(await bookUrl(doc.id, `${String(k).padStart(4, "0")}.json.gz`), { gz: true })));
  const out = chunks.flat().map((h, i) => ({ title: meta.pages[i], text: h.replace(/<[^>]+>/g, " ").replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ") }));
  BOOK_TEXT.set(doc.id, out);
  return out;
}
async function searchLibraryText(query, out) {
  const terms = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
  if (!terms.length) return;
  const snip = (text, at) => { const a = Math.max(0, at - 70); return (a ? "…" : "") + text.slice(a, at + 150) + "…"; };
  const mark = (t) => markMatches(esc(t), terms);
  out.innerHTML = '<p class="muted">Searching the dictionaries…</p>';
  let html = "";
  for (const d of S.info.dictionaries.filter(inLang)) {
    const r = await rpc("dictionary_search", { abbr: d.abbr, q: query, limit: 8 }).catch(() => null);
    if (!r?.total) continue;
    html += `<div class="res-type">${esc(d.name)} <small>${r.total} entr${r.total === 1 ? "y" : "ies"}</small></div>` +
      r.items.map((x) => `<button class="xref" data-dict-hit="${esc(d.abbr)}" data-term="${esc(x.term)}"><b>${esc(x.term)}</b><span>${mark(x.snippet)}</span></button>`).join("");
    out.innerHTML = html + '<p class="muted">Searching the books…</p>';
  }
  const ix = await dataIndex("books");
  for (const doc of (ix?.docs || []).filter((x) => inLang(x))) {
    out.innerHTML = html + `<p class="muted">Searching ${esc(doc.title)}…</p>`;
    const chs = await bookChapters(doc).catch(() => []);
    const hits = [];
    chs.forEach((c, i) => {
      const low = c.text.toLowerCase();
      if (!terms.every((w) => low.includes(w))) return;
      hits.push({ i, c, at: Math.min(...terms.map((w) => low.indexOf(w))) });
    });
    if (!hits.length) continue;
    html += `<div class="res-type">${esc(doc.title)} <small>${esc(doc.author)} · ${hits.length} chapter${hits.length === 1 ? "" : "s"}</small></div>` +
      hits.slice(0, 10).map((h) => `<button class="xref" data-open-book-ch="${esc(doc.id)}" data-ch="${h.i}"><b>${esc(h.c.title)}</b><span>${mark(snip(h.c.text, h.at))}</span></button>`).join("");
  }
  out.innerHTML = html || `<p class="muted">Nothing found in the dictionaries or books for “${esc(query)}”.</p>`;
}

function renderSearchResults() {
  const r = S.search.result;
  const el = $("#search-results");
  if (!el) return;
  const max = Math.max(1, ...r.perBook);
  const dist = r.perBook.map((n, i) =>
    `<i class="${i >= 39 ? "nt" : ""}" style="height:${(n / max) * 100}%" title="${esc(bookName(i + 1))}: ${n}" data-dist="${i + 1}"></i>`).join("");
  el.innerHTML = `
    <div class="result-meta"><span><b>${r.total.toLocaleString()}</b> verse${r.total === 1 ? "" : "s"}${r.strong ? ` with ${r.strong}` : ""}</span>${r.total > r.hits.length ? `<span class="muted">showing ${r.hits.length}</span>` : ""}</div>
    ${r.total ? `<div class="dist" title="Distribution by book (OT · NT)">${dist}</div>` : ""}
    ${r.hits.map((h) => `<button class="hit" data-goto="${h.id}"><b>${esc(h.label)}</b><div>${hitHtml(h.segs, r)}</div></button>`).join("")}`;
}

function hitHtml(segs, r) {
  if (r.strong) {
    return (segs || []).map((s) => s.s === r.strong ? `<mark class="match">${esc(s.t)}</mark>` : esc(s.t)).join("").replace(/¶\s?/g, "");
  }
  return markMatches(esc(plainOf(segs)), r.highlight);
}

// ======================================================================== modules
const MODULES_REPO = new URLSearchParams(location.search).get("modules") || "https://raw.githubusercontent.com/garridolecca/rust-sword-modules/main";
const CATALOG = { list: null, error: null, q: "", type: "verse", era: "all", busy: {} };

async function registerModules() {
  // de-duplicate (one entry per module id)
  const seen = new Set();
  U.modules = (U.modules || []).filter((m) => m && !seen.has(m.abbr) && seen.add(m.abbr));
  const mods = U.modules;
  setModuleInfo(mods.map(modInfo));
  await rpc("modules_set", { modules: mods });
  S.info = await rpc("info");
}

async function loadCatalog(force) {
  if (CATALOG.list && !force) return;
  try {
    const res = await fetch(`${MODULES_REPO}/registry.json`, { cache: force ? "reload" : "default" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const reg = await res.json();
    CATALOG.list = reg.modules || reg;
    CATALOG.error = null;
    syncInstalled();
  } catch (e) {
    CATALOG.error = `Module catalogue unavailable (${e.message}).`;
  }
}

const stampOf = (m) => `${m.size || 0}-${m.version || 1}`;
const modInfo = (m) => ({ abbr: m.abbr, base: m.base, gz: m.gz, title: m.name, stamp: stampOf(m) });

/** After the catalogue loads: newer exports of installed modules. Web switches
 *  to them (files are fetched per book anyway); desktop offers an Update. */
async function syncInstalled() {
  if (!CATALOG.list || !(U.modules || []).length) return;
  let changed = false;
  for (const m of U.modules) {
    const fresh = CATALOG.list.find((x) => x.abbr === m.abbr);
    if (!fresh || stampOf(fresh) === stampOf(m)) continue;
    if (platform === "desktop" && fresh.size !== m.size) { CATALOG.updates = { ...(CATALOG.updates || {}), [m.abbr]: true }; continue; }
    Object.assign(m, { ...fresh, base: m.base });
    delete m.path;
    changed = true;
  }
  if (changed) { persist(); await registerModules(); if (S.tab === "commentary" || S.tab === "works") renderStudy(); }
}

async function updateModule(abbr) {
  const fresh = CATALOG.list.find((x) => x.abbr === abbr);
  await removeModule(abbr, { quiet: true });
  delete (CATALOG.updates || {})[abbr];
  await installModule(fresh);
}

const fmtSize = (b) => (b > 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1e3)) + " KB");

async function installModule(meta, { quiet = false } = {}) {
  if (!meta) return;
  // one copy per module: never install twice, and ignore repeat clicks while downloading
  if ((U.modules || []).some((m) => m.abbr === meta.abbr) || S.info.commentaries.some((c) => c.abbr === meta.abbr)) {
    return alreadyInstalled(meta);
  }
  if (CATALOG.busy[meta.abbr]) return toast(`${meta.name} is already being installed. Please wait.`);
  const mod = { ...meta, base: `${MODULES_REPO}/${meta.path || "modules/" + meta.abbr}` };
  delete mod.path;
  CATALOG.busy[meta.abbr] = "Installing…";
  renderLibrary($("#drawer-body"));
  try {
    setModuleInfo([...(U.modules || []), mod].map(modInfo));
    if (platform === "desktop") {
      // the desktop keeps a full offline copy
      let done = 0;
      for (const b of mod.books) {
        const file = `${String(b).padStart(2, "0")}.json`;
        const text = await fetchModuleFile(mod.abbr, file, { cache: false });
        await invokeDesktop("module_save", { id: mod.abbr, name: file, data: text });
        CATALOG.busy[meta.abbr] = `Downloading ${++done}/${mod.books.length}…`;
        const el = $(`[data-busy="${CSS.escape(meta.abbr)}"]`);
        if (el) el.textContent = CATALOG.busy[meta.abbr];
      }
    }
    U.modules = [...(U.modules || []), mod];
    const key = SHELF[shelfOf(mod)].order;
    U.settings[key] = [...commTabs(shelfOf(mod)).map((c) => c.abbr).filter((a) => a !== mod.abbr), mod.abbr];
    persist();
    await registerModules();
    status(`Installed ${mod.name}`);
    if (!quiet) toast(`Installed ${mod.name}.`, { label: "Open it", run: () => showModuleTab(mod.abbr) });
  } catch (e) {
    status(`Install failed: ${e.message}`);
    toast(`Could not install ${meta.name}: ${e.message}`);
    U.modules = (U.modules || []).filter((m) => m.abbr !== meta.abbr);
    if (platform === "desktop") await invokeDesktop("module_remove", { id: mod.abbr }).catch(() => {});
  } finally {
    delete CATALOG.busy[meta.abbr];
    if (!quiet && S.drawer === "library") renderLibrary($("#drawer-body"));
    if (!quiet && (S.tab === "commentary" || S.tab === "works")) renderStudy();
  }
}

/** Install every module of a catalogue section (asks once to confirm). */
async function installAll(kind, btn) {
  const todo = (CATALOG.list || []).filter((m) => catKind(m) === kind && inLang(m) && !(U.modules || []).some((x) => x.abbr === m.abbr));
  if (!todo.length) return toast("Everything in this section is already installed.");
  if (btn.dataset.confirm !== "1") {
    const mb = todo.reduce((a, m) => a + (m.size || 0), 0) / 1e6;
    btn.dataset.confirm = "1";
    btn.textContent = platform === "desktop" ? `Confirm: download ${todo.length} (${Math.round(mb)} MB)` : `Confirm: install ${todo.length}`;
    setTimeout(() => { if (btn.isConnected) { btn.dataset.confirm = ""; renderLibrary($("#drawer-body")); } }, 6000);
    return;
  }
  let n = 0;
  for (const m of todo) {
    btn.textContent = `Installing ${++n}/${todo.length}…`;
    await installModule(m, { quiet: true });
  }
  toast(`Installed ${todo.length} modules. Click a verse: only the ones that comment on it appear as tabs.`);
  renderLibrary($("#drawer-body"));
  if (S.tab === "commentary" || S.tab === "works") renderStudy();
}

/** Ask once, then remove (used by tabs, the catalogue and the installed list). */
function confirmRemove(abbr) {
  const m = (U.modules || []).find((x) => x.abbr === abbr);
  if (!m) return;
  toast(`Remove ${m.name}?`, { label: "Remove", run: () => removeModule(abbr) });
}

async function removeAll(shelf) {
  const list = (U.modules || []).filter((m) => shelfOf(m) === shelf);
  for (const m of list) await removeModule(m.abbr, { quiet: true });
  toast(`Removed ${list.length} modules.`);
  if (S.drawer === "library") renderLibrary($("#drawer-body"));
  if (S.tab === "commentary" || S.tab === "works") renderStudy();
}

async function removeModule(abbr, { quiet = false } = {}) {
  await dropModuleCache(abbr);
  if (platform === "desktop") await invokeDesktop("module_remove", { id: abbr }).catch(() => {});
  U.modules = (U.modules || []).filter((m) => m.abbr !== abbr);
  if (S.comm === abbr) S.comm = "MHCC";
  if (S.work === abbr) S.work = null;
  persist();
  await registerModules();
  if (!quiet) toast("Removed.");
  if (S.drawer === "library") renderLibrary($("#drawer-body"));
  if (S.tab === "commentary" || S.tab === "works") renderStudy();
}

const CAT_SECTIONS = [
  ["verse", "Commentaries", "Verse-by-verse commentaries. They appear as tabs under Commentary."],
  ["refs", "Works & sermons", "Puritan and Reformer works and Spurgeon's sermons, indexed by the passages they expound or cite. They appear as tabs under Works."],
  ["dictionary", "Dictionaries", "Bible dictionaries and encyclopedias. They appear under Dictionary."],
];
const catKind = (m) => (m.type === "dictionary" ? "dictionary" : m.kind === "refs" ? "refs" : "verse");

function renderLibrary(body) {
  if (!CAT_SECTIONS.some(([k]) => k === CATALOG.type)) CATALOG.type = "verse";
  const installed = new Set((U.modules || []).map((m) => m.abbr));
  const card = (r, kind, active) => `<div class="res-card"><b>${esc(r.name)}</b><small>${esc(r.author || r.abbr)}${r.year ? " · " + r.year : ""}${active ? " · open" : ""}${r.base === "user" ? " · yours, on this device only" : installed.has(r.abbr) ? "" : r.base ? "" : " · built in"}</small>
    ${kind === "bible" ? `<div style="margin-top:8px;display:flex;gap:6px"><button class="btn ghost" data-open-bible="${r.abbr}">Open</button><button class="btn ghost" data-parallel="${r.abbr}">Add as parallel</button>${r.base === "user" ? `<button class="btn ghost" data-remove-user-bible="${esc(r.abbr)}"><svg><use href="#i-trash"/></svg>Remove</button>` : ""}</div>` : ""}
    ${installed.has(r.abbr) ? `<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn ghost" data-remove-module="${esc(r.abbr)}"><svg><use href="#i-trash"/></svg>Remove</button>${platform !== "desktop" ? `<button class="btn ghost" data-keep-offline="${esc(r.abbr)}" ${(U.modules || []).find((m) => m.abbr === r.abbr)?.offline ? "disabled" : ""}>${(U.modules || []).find((m) => m.abbr === r.abbr)?.offline ? "✓ Offline" : "Keep offline"}</button>` : ""}</div>` : ""}</div>`;
  const q = CATALOG.q.toLowerCase();
  const inSection = (CATALOG.list || []).filter((m) => catKind(m) === CATALOG.type && inLang(m));
  const eras = [...new Set(inSection.map((m) => m.era).filter(Boolean))].sort();
  const rows = inSection.filter((m) =>
    (CATALOG.era === "all" || m.era === CATALOG.era) &&
    (!q || `${m.name} ${m.author} ${m.era} ${(m.titles || []).join(" ")}`.toLowerCase().includes(q)));
  const counts = Object.fromEntries(CAT_SECTIONS.map(([k]) => [k, (CATALOG.list || []).filter((m) => catKind(m) === k && inLang(m)).length]));
  const books = (m) => !m.books ? "" : m.books.length === 66 ? "whole Bible" : m.books.length > 3 ? `${m.books.length} books` : m.books.map((b) => bookName(b)).join(", ");
  const [, secTitle, secHelp] = CAT_SECTIONS.find(([k]) => k === CATALOG.type);
  const mine = (shelf) => S.info.commentaries.filter((c) => shelfOf(c) === shelf && inLang(c));
  const dictsHere = S.info.dictionaries.filter(inLang);
  body.innerHTML = `
    <div class="cat-tabs" role="tablist">${CAT_SECTIONS.map(([k, label]) =>
      `<button role="tab" data-cat-type="${k}" class="${CATALOG.type === k ? "on" : ""}">${label}${CATALOG.list ? ` <span>${counts[k]}</span>` : ""}</button>`).join("")}</div>
    <p class="muted" style="margin:8px 0;font-size:12.5px">${esc(secHelp)}</p>
    ${CATALOG.list && inSection.some((m) => !installed.has(m.abbr)) ? `<button class="btn ghost install-all" data-install-all="${CATALOG.type}">Install all ${inSection.filter((m) => !installed.has(m.abbr)).length}</button>` : ""}
    <input class="field" id="cat-q" placeholder="Search ${esc(secTitle.toLowerCase())} (author or title)" value="${esc(CATALOG.q)}" />
    ${eras.length > 1 ? `<div class="form-row"><select id="cat-era"><option value="all">All eras</option>${eras.map((e) => `<option ${CATALOG.era === e ? "selected" : ""}>${esc(e)}</option>`).join("")}</select></div>` : ""}
    <div id="catalog">${CATALOG.error ? `<p class="muted">${esc(CATALOG.error)} <a href="#" data-reload-catalog>Retry</a></p>`
      : !CATALOG.list ? '<p class="muted">Loading catalogue…</p>'
      : rows.length ? rows.slice(0, 200).map((m) => `<div class="mod-row">
          <div class="grow"><b>${esc(m.name)}</b><small>${esc(m.author || "")}${m.year ? " · " + m.year : ""}${m.era ? " · " + esc(m.era) : ""}</small>
          <small>${[m.kind === "refs" ? `${(m.titles || []).length} volumes` : books(m), fmtSize(m.size || 0)].filter(Boolean).map(esc).join(" · ")}</small></div>
          ${CATALOG.busy[m.abbr] ? `<span class="muted" data-busy="${esc(m.abbr)}">${esc(CATALOG.busy[m.abbr])}</span>`
            : installed.has(m.abbr) && (CATALOG.updates || {})[m.abbr] ? `<span class="mod-actions"><button class="btn" data-update-module="${esc(m.abbr)}">Update</button><button class="btn ghost" data-remove-module="${esc(m.abbr)}">Remove</button></span>`
            : installed.has(m.abbr) ? `<span class="mod-actions"><button class="installed-badge" data-installed="${esc(m.abbr)}" title="Already installed">✓ Installed</button><button class="btn ghost" data-remove-module="${esc(m.abbr)}">Remove</button></span>`
            : `<button class="btn" data-install-module="${esc(m.abbr)}">Install</button>`}</div>`).join("") + (rows.length > 200 ? `<p class="muted">${rows.length - 200} more; refine the search.</p>` : "")
      : CATALOG.type === "dictionary" && !counts.dictionary ? '<p class="muted">Built in: Easton\'s, Smith\'s, the International Standard Bible Encyclopedia (1915) and Hitchcock\'s Bible Names. Choose one at the top of the Dictionary tab.</p>'
      : '<p class="muted">Nothing matches.</p>'}</div>
    <div class="res-head">On this device</div>
    <button class="btn ghost sm" data-import-esword style="margin:4px 0 8px">Import from e-Sword (.cmti, .cmtx, .notx)</button>
    ${platform !== "desktop" && (U.modules || []).length ? `<button class="btn ghost sm" data-keep-all-offline style="margin:4px 0 8px">Keep every installed module offline</button>` : ""}
    <button class="btn ghost sm" data-offline-pack style="margin:4px 0 8px" title="Interlinear, word study, confessions, topics, illustrations, maps, dictionaries, search by meaning and your installed modules">⬇ Download for offline use…</button><div id="offline-choose"></div>
    <div class="res-type res-type-row"><span>Commentaries (${mine("commentary").length})</span>${(U.modules || []).some((m) => shelfOf(m) === "commentary") ? `<button class="link-btn" data-remove-all="commentary">Remove all</button>` : ""}</div>${mine("commentary").map((c) => card(c, "comm")).join("")}
    <div class="res-type res-type-row"><span>Works &amp; sermons (${mine("works").length})</span>${(U.modules || []).some((m) => shelfOf(m) === "works") ? `<button class="link-btn" data-remove-all="works">Remove all</button>` : ""}</div>${mine("works").map((c) => card(c, "work")).join("") || '<p class="muted" style="font-size:12.5px">None installed yet.</p>'}
    <div class="res-type">Dictionaries (${dictsHere.length})</div>${dictsHere.map((c) => card(c, "dict")).join("")}
    <div class="res-type res-type-row"><span>Bibles</span><button class="link-btn" data-import-bible title="e-Sword .bbli or unprotected .bblx, MySword, MyBible, USFM, OSIS, Zefania XML or text. Kept only on this device.">＋ Import a Bible</button></div>
    <div id="import-bible-form"></div>
    ${langBibles().map((b) => card(b, "bible", S.bibles.includes(b.abbr))).join("")}
    <div id="lib-books"></div>
    <div class="res-type">Lexicon &amp; tools</div>
    <div class="res-card"><b>Strong's Hebrew &amp; Greek Dictionaries</b><small>14,197 entries, keyed to the KJV text</small></div>
    <div class="res-card"><b>Cross references</b><small>340,000 links from OpenBible.info, ranked by votes</small></div>`;
  if (!CATALOG.list && !CATALOG.error) loadCatalog().then(() => S.drawer === "library" && renderLibrary($("#drawer-body")));
  renderLibraryBooks();
}

/** History, background and classic books (Josephus, Edersheim, Augustine…), read in the full-book reader; Spanish editions where translated. */
async function renderLibraryBooks() {
  const el = $("#lib-books");
  if (!el) return;
  const ix = await dataIndex("books");
  const docs = (ix?.docs || []).filter(inLang);
  if (!docs.length || !el.isConnected) return;
  el.innerHTML = `<div class="res-type">${getLang() === "es" ? "Libros: historia, trasfondo y clásicos" : "Books: history, background &amp; classics"} (${docs.length})</div>` + docs.map((d) =>
    `<button class="xref" data-open-book="${esc(d.id)}" data-page=""><b>${esc(d.title)}</b><span>${esc([d.author, d.year, `${d.units} ${getLang() === "es" ? "capítulos" : "chapters"}`].filter(Boolean).join(" · "))}</span></button>`).join("");
}
async function booksFor(id) {
  const ix = await dataIndex("books");
  if (!ix?.books?.includes(bookOf(id))) return [];
  const v = (await dataFile("books", `v-${pad2(bookOf(id))}.json.gz`))[id] || [];
  return v.map(([doc, i]) => ({ doc, i, d: ix.docs.find((x) => x.id === doc) })).filter((x) => x.d && inLang(x.d));
}

function renderBookmarks(body) {
  const list = [...U.bookmarks].sort((a, b) => a.id - b.id);
  body.innerHTML = `<button class="btn" id="add-bookmark" style="width:100%;justify-content:center;margin-bottom:8px"><svg><use href="#i-bookmark"/></svg>Bookmark ${esc(refLabel(vid(S.book, S.chapter, S.verse)))}</button>
    ${list.length ? list.map((b) => `<div class="list-item"><div class="grow" data-goto="${b.id}"><b>${esc(refLabel(b.id))}</b><p>${esc(b.text || "")}</p></div>
      <button class="icon-btn sm" data-del-bookmark="${b.id}" title="Remove"><svg><use href="#i-trash"/></svg></button></div>`).join("")
    : '<p class="muted">No bookmarks yet. Click a verse number to bookmark it.</p>'}`;
}

async function renderNotesList(body) {
  const notes = Object.entries(U.notes).filter(([, n]) => n.text).sort((a, b) => a[0] - b[0]);
  const hls = Object.entries(U.highlights).sort((a, b) => a[0] - b[0]);
  let previews = [];
  if (hls.length) previews = await rpc("verses", { bible: S.bibles[0], refs: hls.slice(0, 300).map(([k]) => +k) });
  const tags = [...new Set(notes.flatMap(([, n]) => noteTags(n.text)))].sort();
  const shown = S.noteTag ? notes.filter(([, n]) => noteTags(n.text).includes(S.noteTag)) : notes;
  body.innerHTML = `<div class="notes-tools"><button class="btn ghost sm" data-export-notes>Export to Word</button>${notes.length ? `<button class="btn ghost sm" data-notes-share title="A link with your notes inside it (the ones with the selected #tag, or all)">Share link${S.noteTag ? " #" + esc(S.noteTag) : ""}</button>` : ""}</div>
    ${tags.length ? `<div class="term-chips">${tags.map((tg) => `<button data-tag="${esc(tg)}" class="${S.noteTag === tg ? "on" : ""}">#${esc(tg)}</button>`).join("")}</div>` : ""}
    <div class="res-type">Notes (${shown.length}${S.noteTag ? " · #" + esc(S.noteTag) : ""})</div>
    ${shown.length ? shown.map(([k, n]) => `<div class="list-item"><div class="grow" data-goto="${k}" data-tab-open="notes"><b>${esc(refLabel(+k))}</b><div class="note-prev">${noteHtml(n.text)}</div></div>
      <button class="icon-btn sm" data-del-note="${k}" title="Delete note"><svg><use href="#i-trash"/></svg></button></div>`).join("") : '<p class="muted">No notes yet.</p>'}
    <div class="res-type">Highlights (${hls.length})</div>
    ${hls.length ? hls.slice(0, 300).map(([k, c], i) => `<div class="list-item"><span class="swatch hl-${c}"></span><div class="grow" data-goto="${k}"><b>${esc(refLabel(+k))}</b><p>${esc(previews[i]?.text ?? "")}</p></div></div>`).join("") : '<p class="muted">No highlights yet.</p>'}`;
}

// ---- reading plan: whole Bible in a year, chapters spread evenly
function planDays() {
  const plan = PLANS[U.plan.kind] || PLANS.year;
  if (plan.custom) return plan.custom();
  const chs = plan.chapters(), n = plan.days;
  const days = [];
  for (let d = 0; d < n; d++) days.push(chs.slice(Math.round((d * chs.length) / n), Math.round(((d + 1) * chs.length) / n)));
  return days;
}
function planLabel(list) {
  const groups = [];
  for (const [b, c] of list) {
    const g = groups[groups.length - 1];
    if (g && g.b === b && g.to === c - 1) g.to = c;
    else groups.push({ b, from: c, to: c });
  }
  return groups.map((g) => `${bookName(g.b)} ${g.from}${g.to > g.from ? "–" + g.to : ""}`).join("; ");
}
// ---- Today: Spurgeon's Morning and Evening + the reading plan
const DEVO = { date: null, time: null };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

async function renderDevotional() {
  const el = $("#devo");
  if (!el) return;
  const es = getLang() === "es";
  // Spanish: "Mañana y tarde" (machine translation in lexicons/devotional-es); hidden if it is not available
  const esDevo = es ? await devotionalEs().catch(() => null) : null;
  el.hidden = es && !esDevo;
  if (el.hidden) return;
  if (!DEVO.date) { DEVO.date = new Date(); DEVO.time = DEVO.date.getHours() < 15 ? "am" : "pm"; }
  const d = DEVO.date;
  const key = `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}-${DEVO.time}`;
  let e = null;
  try { e = await rpc("devotional", { key }); } catch {}
  if (e && esDevo) e = esDevo[key] ? { ...e, ...esDevo[key], label: refLabel(e.ref) } : null;
  const dayLabel = getLang() === "es" ? `${d.getDate()} de ${MESES[d.getMonth()]}` : `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  el.innerHTML = `<div class="devo-head">
      <button class="icon-btn sm" data-devo="-1" title="Previous reading"><svg><use href="#i-chev-left"/></svg></button>
      <div class="devo-when"><b>${esc(dayLabel)}</b>
        <span class="seg mini-seg"><button data-devo-time="am" class="${DEVO.time === "am" ? "on" : ""}">${es ? "Mañana" : "Morning"}</button><button data-devo-time="pm" class="${DEVO.time === "pm" ? "on" : ""}">${es ? "Tarde" : "Evening"}</button></span></div>
      <button class="icon-btn sm" data-devo="1" title="Next reading"><svg><use href="#i-chev-right"/></svg></button>
    </div>
    ${e ? `<blockquote class="devo-quote" data-noi18n>${esc(e.quote)}</blockquote>
      ${e.ref ? `<a href="#" class="devo-ref" data-goto="${e.ref}">${esc(e.label || refLabel(e.ref))}</a>` : ""}
      <div class="devo-text" data-noi18n>${e.html}</div>
      <div class="devo-actions"><button class="btn ghost" data-devo-speak><svg><use href="#i-speaker"/></svg>Read aloud</button></div>
      <p class="muted" style="font-size:12px">${es ? "C. H. Spurgeon, <i>Mañana y tarde</i> (1865) · traducción automática; versículo de la Reina-Valera 1909" : "C. H. Spurgeon, <i>Morning and Evening</i> (1865) · public domain"}</p>` : '<p class="muted">Loading…</p>'}`;
  el.dataset.title = e ? `${DEVO.time === "am" ? "Morning" : "Evening"}, ${MONTHS[d.getMonth()]} ${d.getDate()}` : "";
}

let DEVO_ES = null;
async function devotionalEs() {
  const ix = await dataIndex("lexicons");
  if (!ix?.devotional_es) return null;
  DEVO_ES ||= dataFile("lexicons", ix.devotional_es.file).catch(() => (DEVO_ES = null));
  return DEVO_ES;
}

function devoStep(n) {
  if (DEVO.time === "am" && n > 0) DEVO.time = "pm";
  else if (DEVO.time === "pm" && n < 0) DEVO.time = "am";
  else { DEVO.date = new Date(DEVO.date.getTime() + n * 864e5); DEVO.time = n > 0 ? "am" : "pm"; }
  renderDevotional();
}

function speakText(text, langCode = "en") {
  if (!window.speechSynthesis) return toast("Read aloud is not available on this device.");
  stopSpeaking();
  for (const chunk of text.match(/[^.!?]+[.!?]*\s*/g) || [text]) {
    const u = new SpeechSynthesisUtterance(chunk);
    u.lang = langCode === "es" ? "es-ES" : "en-US"; u.rate = 0.95;
    speechSynthesis.speak(u);
  }
}

function renderPlan(body) {
  const days = planDays();
  const done = U.plan.done;
  const count = Object.keys(done).length;
  const start = U.plan.start ? new Date(U.plan.start) : null;
  const N = days.length;
  const today = start ? Math.min(N - 1, Math.max(0, Math.floor((Date.now() - start) / 864e5))) : 0;
  body.innerHTML = `<section class="devo" id="devo"></section>
    <div class="res-type">Reading plan</div>
    <select data-plan-kind style="width:100%;margin-bottom:8px">${Object.entries(PLANS).map(([k, p]) => `<option value="${k}" ${(U.plan.kind || "year") === k ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
    <div style="display:flex;justify-content:space-between;font-size:12.5px"><span><b>${count}</b> of ${N} days</span><span class="muted">${Math.round((count / N) * 100)}%</span></div>
    <div class="progress"><div style="width:${(count / N) * 100}%"></div></div>
    ${start ? planStats(done, today) : ""}
    ${start ? "" : '<button class="btn" id="plan-start" style="width:100%;justify-content:center;margin-bottom:8px">Start today</button>'}
    ${days.map((list, i) => `<div class="plan-day" ${i === today && start ? 'id="plan-today"' : ""}><input type="checkbox" data-plan-day="${i}" ${done[i] ? "checked" : ""}/>
      <div class="grow"><div style="font-size:11px;color:var(--text-3)">Day ${i + 1}${i === today && start ? " · today" : ""}</div><a data-goto="${vid(list[0][0], list[0][1], 1)}">${esc(planLabel(list))}</a></div></div>`).join("")}`;
  body.querySelector(".progress").insertAdjacentHTML("afterend", `<details class="remind"><summary>⏰ Daily reminder</summary>
    <div class="form-row" style="align-items:center"><label style="font-size:12.5px">Time <input type="time" id="remind-time" value="${esc(U.settings.remindTime || "07:00")}" /></label></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><button class="btn ghost sm" data-remind="google">Google Calendar</button><button class="btn ghost sm" data-remind="ics">Apple / Outlook (.ics)</button>${"Notification" in window && platform !== "android" ? `<button class="btn ghost sm" data-remind="app">${U.settings.remindApp ? "✓ " : ""}Notify me in this app</button>` : ""}</div>
    <p class="muted" style="font-size:12px">The calendar reminder works on every phone, even when Rust-Sword is closed. It links back to today's reading.</p></details>`);
  renderDevotional();
}

/** Streak (days in a row up to today) and how far behind the plan is, with a link to the first missed day. */
function planStats(done, today) {
  let streak = 0;
  for (let i = done[today] ? today : today - 1; i >= 0 && done[i]; i--) streak++;
  const missed = [];
  for (let i = 0; i < today; i++) if (!done[i]) missed.push(i);
  const parts = [];
  if (streak) parts.push(`🔥 ${streak} day${streak === 1 ? "" : "s"} in a row`);
  if (missed.length) parts.push(`<a href="#" data-plan-catchup="${missed[0]}">${missed.length} day${missed.length === 1 ? "" : "s"} behind: catch up</a>`);
  else if (today > 0 || done[0]) parts.push("✓ On track");
  return parts.length ? `<div class="plan-stats">${parts.join(" · ")}</div>` : "";
}

// ---- reading reminders: a daily calendar event (works everywhere, even with the app closed)
// plus an in-app notification while the app is open.
function remindEvent() {
  const [h, m] = (U.settings.remindTime || "07:00").split(":").map(Number);
  const d = new Date(); d.setHours(h, m, 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1);
  const end = new Date(d.getTime() + 15 * 60000);
  const plan = PLANS[U.plan.kind || "year"]?.name || "Bible reading";
  return { d, end, title: "📖 Bible reading: Rust-Sword", text: `Time for today's reading (${plan}). Open Rust-Sword: ${WEB_APP}?today=1` };
}
function remind(kind) {
  U.settings.remindTime = $("#remind-time")?.value || U.settings.remindTime || "07:00";
  persist();
  const e = remindEvent();
  const utc = (x) => x.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const local = (x) => `${x.getFullYear()}${pad2(x.getMonth() + 1)}${pad2(x.getDate())}T${pad2(x.getHours())}${pad2(x.getMinutes())}00`;
  if (kind === "google") {
    const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(e.title)}&details=${encodeURIComponent(e.text)}&dates=${local(e.d)}/${local(e.end)}&recur=${encodeURIComponent("RRULE:FREQ=DAILY")}`;
    return openExternal(url);
  }
  if (kind === "ics") {
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Rust-Sword//Reading reminder//EN", "BEGIN:VEVENT", `UID:rust-sword-reading-${Date.now()}@rust-sword`, `DTSTAMP:${utc(new Date())}`,
      `DTSTART:${local(e.d)}`, `DTEND:${local(e.end)}`, "RRULE:FREQ=DAILY", `SUMMARY:${e.title}`, `DESCRIPTION:${e.text.replace(/[,;]/g, "\\$&")}`, `URL:${WEB_APP}?today=1`,
      "BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", "DESCRIPTION:Bible reading", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    downloadBlob(new Blob([ics], { type: "text/calendar" }), "rust-sword-reading-reminder.ics");
    return status("Open the downloaded file to add the daily reminder to your calendar");
  }
  if (kind === "app") {
    if (U.settings.remindApp) { U.settings.remindApp = false; persist(); status("In-app reminder off"); return renderPlan($("#drawer-body")); }
    Notification.requestPermission().then((p) => {
      U.settings.remindApp = p === "granted"; persist();
      status(p === "granted" ? `You'll be reminded at ${U.settings.remindTime} while Rust-Sword is open` : "Notifications are blocked for this app");
      if (S.drawer === "plan") renderPlan($("#drawer-body"));
    });
  }
}
function remindTick() {
  if (!U.settings.remindApp || !("Notification" in window) || Notification.permission !== "granted") return;
  const now = new Date(), key = now.toDateString();
  const [h, m] = (U.settings.remindTime || "07:00").split(":").map(Number);
  if (U.settings.remindLast === key || now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
  const start = U.plan.start ? new Date(U.plan.start) : null;
  const day = start ? Math.floor((Date.now() - start) / 864e5) : -1;
  if (day >= 0 && U.plan.done[day]) return;
  U.settings.remindLast = key; persist();
  const n = new Notification("📖 Time for today's Bible reading", { body: day >= 0 && planDays()[day] ? planLabel(planDays()[day]) : "Open today's reading", tag: "rust-sword-reading" });
  n.onclick = () => { window.focus(); openDrawerFresh("plan"); };
}

function renderSettings(body) {
  setTimeout(renderSyncSection, 0);
  const st = U.settings;
  const opt = (k, pairs) => `<select data-setting="${k}">${pairs.map(([v, l]) => `<option value="${v}" ${String(st[k]) === String(v) ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  body.innerHTML = `
    <div class="setting"><label>Language<small>Interface language</small></label>${opt("lang", [["en", "English"], ["es", "Español"]])}</div>
    <div class="setting"><label>Theme</label>${opt("theme", [["light", "Light"], ["sepia", "Sepia"], ["dark", "Dark"], ["contrast", "High contrast"]])}</div>
    <div class="setting"><label>Text size<small>Everything: Bible, commentaries, dictionary, lexicon, notes, search</small></label>${opt("fontSize", SIZES.map((n) => [n, n + " px"]))}</div>
    <div class="setting"><label>Study panel size<small>Extra scaling for commentaries &amp; tools</small></label>${opt("studyScale", STUDY_SCALES.map((n) => [n, Math.round(n * 100) + "%"]))}</div>
    <div class="setting"><label>Panels</label><span style="display:flex;gap:10px"><label><input type="checkbox" data-panel="showBible" ${st.showBible ? "checked" : ""}/> Bible</label><label><input type="checkbox" data-panel="showStudy" ${st.showStudy ? "checked" : ""}/> Commentary &amp; study</label></span></div>
    <div class="setting"><label>Commentary shows</label>${opt("commFilter", [["chapter", "Whole chapter"], ["verse", "Selected verse only"]])}</div>
    <div class="setting"><label>Bible font</label>${opt("font", [["serif", "Serif"], ["sans", "Sans-serif"], ["readable", "Easy to read (dyslexia-friendly)"]])}</div>
    <div class="setting"><label>Layout<small>For a single Bible</small></label>${opt("layout", [["paragraph", "Paragraphs"], ["verse", "Verse per line"], ["interlinear", "Interlinear (Hebrew / Greek)"], ["reverse", "Reverse interlinear (original under each word, KJV)"]])}</div>
    <div class="setting"><label>Words of Christ in red</label>${opt("redLetter", [["true", "On"], ["false", "Off"]])}</div>
    <div class="setting"><label>Strong's numbers<small>KJV only</small></label>${opt("strongs", [["off", "Hidden"], ["hover", "On hover"], ["inline", "Always shown"]])}</div>
    <div class="setting" id="sync-section"></div>
    ${platform !== "web" ? `<div class="setting"><label>Updates<small>Rust-Sword ${esc(S.info.version)}</small></label><span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">${platform === "desktop" ? `<label style="font-size:12.5px"><input type="checkbox" data-auto-update ${U.settings.autoUpdate !== false ? "checked" : ""}/> Install automatically</label>` : ""}<button class="btn ghost" data-check-update>Check for updates</button></span></div>` : ""}
    <div class="setting"><label>Citation style<small>Used by "Copy with citation"</small></label>${opt("citeStyle", [["simple", "Simple"], ["turabian", "Turabian footnote"]])}</div>
    <div class="setting"><label>Your data<small>Notes, highlights, bookmarks</small></label><span style="display:flex;gap:6px"><button class="btn ghost" id="export-user">Export</button><button class="btn ghost" id="import-user">Import</button></span></div>
    <p class="muted" style="font-size:12px">${platform === "desktop" ? "Saved in your app-data folder." : platform === "android" || platform === "ios" ? "Saved on this device. Export it to keep a backup or move it to another device." : "Saved in this browser (local storage). Export it to keep a backup or move it to the desktop app."}</p>
    <p class="settings-foot">Rust-Sword v${esc(S.info.version)} · ${{ desktop: "Desktop", android: "Android", ios: "iPad / iPhone", web: "Web" }[platform]} · <a href="#" data-drawer-open="about">About</a> · <a href="#" data-external="https://github.com/garridolecca/rust-sword/releases">What's new</a></p>`;
}

function renderAbout(body) {
  body.innerHTML = `<div class="about">
    <p><b>Rust-Sword</b> is a free, open-source Bible study app written in Rust. The same engine runs natively on the desktop (Tauri) and in the browser (WebAssembly).</p>
    <p><b>Keyboard</b><br>Ctrl K: go to a passage · Ctrl Shift F: search · Alt ←/→: back/forward · [ and ]: previous/next chapter · ↑/↓: previous/next verse</p>
    <p><b>Texts &amp; data</b><br>KJV (1769, with Strong's numbering), ASV (1901) and WEB from eBible.org, public domain.<br>
    Spanish: Reina-Valera 1909, Biblia en Español Sencillo, Biblia Libre para el Mundo and Biblia Libre Latinoamericana (eBible.org); Reina-Valera 1865 and the 1858 New Testament (CrossWire SWORD), all public domain.<br>
    Strong's Hebrew &amp; Greek dictionaries, Open Scriptures JSON, CC-BY-SA.<br>
    Interlinear: Open Scriptures Hebrew Bible (WLC, lemmas and morphology), CC BY 4.0; Robinson-Pierpont Byzantine Textform 2018, public domain.<br>
    Lexicons: G. Abbott-Smith, <i>Manual Greek Lexicon of the NT</i> (1922), public domain (CrossWire); Brown-Driver-Briggs Hebrew Lexicon (1906), public-domain text, digitization © Open Scriptures Hebrew Bible Project, CC BY 4.0.<br>
    More Bibles: JPS (1917), Revised Version (1885), Brenton's Septuagint (1851), Webster (1833), Bible in Basic English, Weymouth NT, Murdock NT (eBible.org and CrossWire, public domain).<br>
    Dictionaries: American Tract Society Bible Dictionary (1859), public domain; Webster's 1828 Dictionary (CrossWire, CC BY-SA 4.0).<br>
    Books: Josephus (Whiston), Foxe, Augustine (Pusey, Dods), Thomas à Kempis (Benham) and Brother Lawrence from Project Gutenberg; Edersheim from the Christian Classics Ethereal Library; Bruce and Ramsay scanned by the Internet Archive (scanning errors repaired automatically). All public domain.<br>
    Spanish: Strong's definitions, Easton's dictionary, the topics of Nave and Torrey, the Spurgeon/Puritan illustrations, the Watts and Olney hymns (meaning, not singable), Spurgeon's <i>Morning and Evening</i> and Edersheim's <i>Sketches</i> and <i>The Temple</i> are machine translations (Qwen3-4B on a local GPU) of the public-domain English texts and may contain errors.<br>
    My Bibles: Bibles you import stay only on your device; they are never uploaded or synced.<br>
    Dictionaries: Easton (1897), Smith (1863), ISBE (1915), Hitchcock (1869), public domain, from CrossWire SWORD modules.<br>
    Creeds, confessions &amp; catechisms: public-domain texts via Creeds.json (Unlicense). Church Fathers: Schaff &amp; Wace, ANF and NPNF, public domain.<br>
    Narrated audio: World English Bible read by David Williams, public domain (archive.org). Slides: PptxGenJS (MIT).<br>
    Matthew Henry's Concise Commentary and Easton's Bible Dictionary from CCEL, public domain.<br>
    Cross references from OpenBible.info, CC-BY.</p>
    <p><b>Version ${esc(S.info.version)}</b> · ${{ desktop: "desktop app", android: "Android app", ios: "iPad / iPhone app", web: "web app (WebAssembly)" }[platform]}<br>
    <a href="#" data-external="https://github.com/garridolecca/rust-sword/releases">What's new / all versions</a> · <a href="#" data-external="${DOWNLOAD_PAGE}">Download page</a></p></div>`;
}

// ======================================================================== updates
const RELEASES_API = "https://api.github.com/repos/garridolecca/rust-sword/releases/latest";
const DOWNLOAD_PAGE = "https://garridolecca.github.io/rust-sword/download.html";
const newer = (a, b) => {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

function openExternal(url) {
  const t = window.__TAURI__;
  if (t) return t.core.invoke("plugin:opener|open_url", { url }).catch(() => window.open(url, "_blank"));
  window.open(url, "_blank");
}

const ANDROID_APK = "https://github.com/garridolecca/rust-sword/releases/latest/download/Rust-Sword-Android.apk";

/**
 * Updates.
 * Desktop: Tauri's updater downloads the signed release, installs it and restarts
 * (automatically when "Install updates automatically" is on).
 * Android: downloads the new APK and opens the system installer (one tap).
 */
async function checkForUpdate({ manual = false } = {}) {
  if (platform === "web" || !window.__TAURI__) return;
  const current = S.info.version;
  const updater = window.__TAURI__.updater;
  try {
    if (platform === "desktop" && updater?.check) {
      const upd = await updater.check();
      if (!upd) { if (manual) toast(`Rust-Sword ${current} is up to date.`); return; }
      if (U.settings.autoUpdate !== false && !manual) return installDesktopUpdate(upd, true);
      return showUpdateBar(upd.version, current, () => installDesktopUpdate(upd, false));
    }
    // Android (and desktop builds without the updater): compare with the latest GitHub release
    const res = await fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return;
    const latest = String((await res.json()).tag_name || "").replace(/^v/, "");
    if (!latest || !newer(latest, current)) { if (manual) toast(`Rust-Sword ${current} is up to date.`); return; }
    if (!manual && U.settings.skipVersion === latest) return;
    showUpdateBar(latest, current, () => {
      if (platform === "android") { toast("Downloading the update… When it finishes, tap it and choose Install."); return openExternal(ANDROID_APK); }
      if (platform === "ios") { toast("A new version is out. Install the new Rust-Sword-iPad.ipa from the release page with Sideloadly; your notes stay."); return openExternal("https://github.com/garridolecca/rust-sword/releases/latest"); }
      openExternal(`${DOWNLOAD_PAGE}#${/Mac/.test(navigator.userAgent) ? "mac" : "windows"}`);
    });
  } catch (e) {
    console.warn("update check", e);
    if (manual) toast(`Could not check for updates: ${e.message || e}`);
  }
}

function showUpdateBar(latest, current, onUpdate) {
  $(".update-bar")?.remove();
  const bar = document.createElement("div");
  bar.className = "update-bar";
  bar.innerHTML = `<b>Rust-Sword ${esc(latest)} is available</b><span>You have ${esc(current)}.</span>
    <button class="btn" data-update-go>Update now</button><button class="btn ghost" data-update-skip>Later</button>`;
  document.body.appendChild(bar);
  bar.querySelector("[data-update-go]").onclick = () => { bar.remove(); onUpdate(); };
  bar.querySelector("[data-update-skip]").onclick = () => { U.settings.skipVersion = latest; persist(); bar.remove(); };
}

async function installDesktopUpdate(upd, automatic) {
  let total = 0, got = 0;
  const bar = document.createElement("div");
  bar.className = "update-bar";
  bar.innerHTML = `<b>Updating to Rust-Sword ${esc(upd.version)}…</b><span id="upd-progress">${automatic ? "Downloading in the background" : "Downloading"}</span>`;
  document.body.appendChild(bar);
  try {
    await upd.downloadAndInstall((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength || 0;
      if (ev.event === "Progress") { got += ev.data.chunkLength; if (total) $("#upd-progress").textContent = `${Math.round((got / total) * 100)}%`; }
      if (ev.event === "Finished") $("#upd-progress").textContent = "Installing…";
    });
    saveUser(U);
    await window.__TAURI__.process.relaunch();
  } catch (e) {
    bar.remove();
    toast(`Update failed: ${e.message || e}`);
  }
}

// ======================================================================== sources
/** "Cited · Works of John Owen: Volume 5, p. 109" + a link to a free copy of the original, when known. */
function sourceLine(src, abbr, range) {
  if (!src) return "";
  const mod = (U.modules || []).find((m) => m.abbr === abbr);
  const title = src.replace(/^(Cited|Sermon on this text)\s*·\s*/, "").replace(/,\s*p\.\s*\S+?(–\S+)?\s*$/, "").trim();
  const page = (src.match(/,\s*p\.\s*([^–\s]+)/) || [])[1] || "";
  const book = mod?.volumes?.[title];
  const url = mod?.links?.[title];
  return `<div class="comm-srcline">${esc(src)}${book ? ` · <a href="#" class="open-book" data-open-book="${esc(book)}" data-page="${esc(page)}" data-range="${range || ""}" title="Read the whole book here, opened at this page">Open the full book</a>` : ""}${url ? ` · <a href="#" data-external="${esc(url)}" title="Free scan of the original book (Internet Archive)">scan ↗</a>` : ""}</div>`;
}

// ======================================================================== full-book reader
const READER = { id: null, meta: null, chunks: new Map(), loaded: new Set(), range: null, observer: null };
const bookBase = (id) => `${MODULES_REPO}/books/${id}`;
/** A book file's URL with the books index version, so a rebuilt book replaces the cached copy. */
const bookUrl = async (id, file) => `${bookBase(id)}/${file}?v=${(await dataIndex("books"))?.v || 1}`;

async function openBook(id, pageLabel, range) {
  const r = $("#reader");
  try {
    if (READER.id !== id) {
      READER.meta = await fetchJsonCached(await bookUrl(id, `meta.json`));
      READER.id = id; READER.chunks.clear(); READER.loaded.clear();
    }
  } catch (e) { return toast(`Could not open the book: ${e.message}`); }
  const m = READER.meta;
  READER.range = range ? range.split("-").map(Number) : null;
  $("#reader-title").textContent = m.title;
  $("#reader-author").textContent = [m.author, m.year].filter(Boolean).join(" · ");
  $("#reader-of").textContent = `/ ${m.pages.length}`;
  r.hidden = false;
  const body = $("#reader-body");
  body.innerHTML = m.pages.map((label, i) => `<section class="reader-page" data-i="${i}" data-label="${esc(label)}"><div class="pg">${/^\d+$/.test(label) ? "p. " : ""}${esc(label)}</div><div class="reader-more">…</div></section>`).join("");
  let idx = m.pages.indexOf(String(pageLabel));
  if (idx < 0 && /^\d+$/.test(pageLabel)) idx = m.pages.findIndex((l) => /^\d+$/.test(l) && +l >= +pageLabel);
  if (idx < 0) idx = 0;
  // load the pages around the target, then lazily as the reader scrolls
  READER.observer?.disconnect();
  READER.observer = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) loadChunkFor(+en.target.dataset.i);
    const top = entries.find((en) => en.isIntersecting);
    if (top) $("#reader-page").value = m.pages[+top.target.dataset.i];
  }, { root: body, rootMargin: "600px 0px" });
  $$(".reader-page", body).forEach((el) => READER.observer.observe(el));
  await loadChunkFor(idx);
  const target = body.querySelector(`.reader-page[data-i="${idx}"]`);
  target.classList.add("target");
  body.scrollTop = target.offsetTop - body.offsetTop - 8;
  const hit = target.querySelector("a.hit");
  if (hit) body.scrollTop = Math.max(0, hit.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 120);
  $("#reader-page").value = m.pages[idx];
}

async function loadChunkFor(i) {
  const m = READER.meta;
  const k = Math.floor(i / m.chunk);
  if (READER.loaded.has(k)) return;
  READER.loaded.add(k);
  let pages;
  try { pages = await fetchJsonCached(await bookUrl(READER.id, `${String(k).padStart(4, "0")}.json.gz`), { gz: true }); }
  catch (e) { READER.loaded.delete(k); return; }
  pages.forEach((html, j) => {
    const el = $(`#reader-body .reader-page[data-i="${k * m.chunk + j}"]`);
    if (!el) return;
    el.querySelector(".reader-more")?.remove();
    el.insertAdjacentHTML("beforeend", html || "<p></p>");
    if (READER.range) {
      for (const a of el.querySelectorAll("a[data-ref]")) {
        const v = +a.dataset.ref;
        if (v >= READER.range[0] && v <= (READER.range[1] || READER.range[0])) a.classList.add("hit");
      }
    }
  });
}

/** Open a book at a chapter by position (the books dataset indexes verses by chapter number). */
async function openBookAt(id, i, range) {
  try { const m = await fetchJsonCached(await bookUrl(id, `meta.json`)); return openBook(id, m.pages[i] ?? m.pages[0], range); }
  catch (e) { toast(`Could not open the book: ${e.message}`); }
}

function readerGoto(delta, label) {
  const m = READER.meta; if (!m) return;
  const cur = m.pages.indexOf($("#reader-page").value);
  let i = label !== undefined ? m.pages.indexOf(String(label)) : Math.max(0, Math.min(m.pages.length - 1, (cur < 0 ? 0 : cur) + delta));
  if (i < 0 && /^\d+$/.test(label)) i = m.pages.findIndex((l) => /^\d+$/.test(l) && +l >= +label);
  if (i < 0) return;
  loadChunkFor(i).then(() => {
    const el = $(`#reader-body .reader-page[data-i="${i}"]`);
    $("#reader-body").scrollTop = el.offsetTop - $("#reader-body").offsetTop - 8;
    $("#reader-page").value = m.pages[i];
  });
}
const closeReader = () => { $("#reader").hidden = true; READER.observer?.disconnect(); };

// ======================================================================== copy & cite
async function copyText(text, what) {
  try { await navigator.clipboard.writeText(text); toast(t(`Copied ${what}`)); }
  catch { toast(t("Clipboard unavailable")); }
}

const bibleName = (abbr) => S.info.bibles.find((b) => b.abbr === abbr)?.name || abbr;
function rangeLabel(a, b) {
  if (a === b) return refLabel(a);
  if (bookOf(a) === bookOf(b) && chapOf(a) === chapOf(b)) return `${refLabel(a)}-${verseOf(b)}`;
  return `${refLabel(a)} – ${refLabel(b)}`;
}

/** “text” (John 3:16, KJV)  or a Turabian-style note. */
function citeBible(text, from, to, abbr) {
  const ref = rangeLabel(from, to);
  const q = text.trim().replace(/\s+/g, " ");
  if (U.settings.citeStyle === "turabian") return `“${q}” (${ref} ${abbr}).\n\n${ref} (${bibleName(abbr)}).`;
  return `“${q}” (${ref}, ${abbr})`;
}

/** Quote from a commentary, work or dictionary with its source. */
function citeSource(text, { author, title, section, src, kind }) {
  const q = text.trim().replace(/\s+/g, " ");
  const page = src ? src.replace(/^(Cited|Sermon on this text)\s*·\s*/, "") : "";
  if (U.settings.citeStyle === "turabian") {
    const on = section ? (kind === "dict" ? `, s.v. “${section}”` : `, on ${section}`) : "";
    return `“${q}”\n\n${author ? author + ", " : ""}${page || title}${on}.`;
  }
  const where = kind === "dict" ? `${title}, “${section}”` : [author, page || title, section].filter(Boolean).join(", ");
  return `“${q}” (${where})`;
}

/** What the current selection is in: Bible verses, a commentary section or a dictionary entry. */
function selectionContext() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.toString().trim()) return null;
  const node = (n) => (n?.nodeType === 3 ? n.parentElement : n);
  const a = node(sel.anchorNode), f = node(sel.focusNode);
  const text = sel.toString();
  if (a?.closest("#bible-text") && f?.closest("#bible-text")) {
    const va = a.closest(".verse"), vf = f.closest(".verse");
    const vs = [va, vf].filter(Boolean).map((e) => +e.dataset.v);
    if (!vs.length) return null;
    const cell = va?.closest(".pcell");
    let abbr = S.bibles[0];
    if (cell) {
      const cols = S.chapterData.bibles.length;
      const idx = [...cell.parentElement.querySelectorAll(".pcell")].indexOf(cell) % cols;
      abbr = S.chapterData.bibles[idx];
    }
    const from = vid(S.book, S.chapter, Math.min(...vs)), to = vid(S.book, S.chapter, Math.max(...vs));
    return { text, cite: () => citeBible(text.replace(/\b\d{1,3}(?=[A-Z“‘])/g, "").replace(/[GH]\d{1,4}/g, ""), from, to, abbr), label: rangeLabel(from, to) };
  }
  const sec = a?.closest(".comm-sec, .outline-item");
  if (sec && sec.contains(f)) {
    const d = S.lastComm || {};
    const section = sec.querySelector("h4, .outline-head b")?.textContent || "";
    const src = sec.querySelector(".comm-srcline")?.textContent || "";
    return { text, cite: () => citeSource(text, { author: d.author, title: d.name, section, src }), label: section };
  }
  const hymn = a?.closest(".hymn");
  if (hymn && hymn.contains(f)) {
    const ds = hymn.dataset;
    return { text, cite: () => citeSource(text, { author: ds.hymnAuthor, title: ds.hymnColl, section: ds.hymnTitle }), label: ds.hymnTitle };
  }
  const devo = a?.closest("#devo");
  if (devo && devo.contains(f)) {
    const when = devo.dataset.title || "";
    return { text, cite: () => citeSource(text, { author: "C. H. Spurgeon", title: "Morning and Evening", section: when }), label: when };
  }
  const page = a?.closest(".reader-page");
  if (page && $("#reader").contains(f) && READER.meta) {
    const m = READER.meta, label = page.dataset.label;
    return { text, cite: () => citeSource(text, { author: m.author, title: m.title, src: `${m.title}, p. ${label}` }), label: `${m.title}, p. ${label}` };
  }
  const dict = a?.closest(".dict-entry");
  if (dict && dict.contains(f)) {
    const term = dict.querySelector("h2")?.textContent || "";
    const name = S.info.dictionaries.find((x) => x.abbr === S.dict)?.name || "Bible Dictionary";
    return { text, cite: () => citeSource(text, { title: name, section: term, kind: "dict" }), label: term };
  }
  return null;
}

function updateSelectionBar() {
  const bar = $("#sel-bar");
  const ctx = selectionContext();
  if (!ctx) { bar.hidden = true; return; }
  const r = window.getSelection().getRangeAt(0).getBoundingClientRect();
  bar.hidden = false;
  const w = bar.offsetWidth || 220;
  bar.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  bar.style.top = (r.top > 60 ? r.top - 44 : r.bottom + 8) + "px";
  bar._ctx = ctx;
}

// ---- read aloud (Web Speech API; voices from the system)
const speaking = () => !!(window.speechSynthesis && (speechSynthesis.speaking || speechSynthesis.pending));
function stopSpeaking() { window.speechSynthesis?.cancel(); $$("#bible-text .verse.reading").forEach((e) => e.classList.remove("reading")); }
function speakFrom(v) {
  if (!window.speechSynthesis) return toast("Read aloud is not available on this device.");
  stopSpeaking();
  const abbr = S.bibles[0];
  const langCode = S.info.bibles.find((b) => b.abbr === abbr)?.lang === "es" ? "es" : "en";
  const voice = speechSynthesis.getVoices().find((x) => x.lang.toLowerCase().startsWith(langCode));
  for (const r of S.chapterData.rows.filter((r) => r.v >= v)) {
    const u = new SpeechSynthesisUtterance(plainOf(r.texts[0]));
    u.lang = langCode === "es" ? "es-ES" : "en-US";
    if (voice) u.voice = voice;
    u.rate = 0.95;
    u.onstart = () => { $$("#bible-text .verse.reading").forEach((e) => e.classList.remove("reading")); $$(`#bible-text .verse[data-v="${r.v}"]`).forEach((e) => e.classList.add("reading")); };
    u.onend = () => { if (r === S.chapterData.rows[S.chapterData.rows.length - 1]) stopSpeaking(); };
    speechSynthesis.speak(u);
  }
}

// ======================================================================== phone layout
const isPhone = () => matchMedia("(max-width: 860px)").matches;
function setMobileView(v) {
  $("#app").classList.toggle("m-study", v === "study");
  $$("[data-mview]").forEach((b) => b.classList.toggle("active", b.dataset.mview === v && !S.drawer));
  if (v === "study") renderStudy();
}

// ======================================================================== verse menu
function openVerseMenu(v, x, y) {
  selectVerse(v);
  const id = vid(S.book, S.chapter, v);
  const m = $("#verse-menu");
  const marked = U.bookmarks.some((b) => b.id === id);
  m.innerHTML = `<div class="vm-title">${esc(refLabel(id))}</div>
    <div class="hl-row">${HL_COLORS.map((c) => `<button class="hl-${c}" data-hl="${c}" title="Highlight ${c}"></button>`).join("")}<button class="clear" data-hl="" title="Remove highlight"><svg><use href="#i-x"/></svg></button></div>
    <button class="mi" data-act="note"><svg><use href="#i-note"/></svg>${U.notes[id]?.text ? "Edit note" : "Add note"}</button>
    <button class="mi" data-act="bookmark"><svg><use href="#i-bookmark"/></svg>${marked ? "Remove bookmark" : "Bookmark"}</button>
    <button class="mi" data-act="copy"><svg><use href="#i-copy"/></svg>Copy verse</button>
    <button class="mi" data-act="cite"><svg><use href="#i-copy"/></svg>Copy with citation</button>
    <button class="mi" data-act="speak"><svg><use href="#i-speaker"/></svg>${speaking() ? "Stop reading" : "Read aloud"}</button>
    <button class="mi" data-act="commentary"><svg><use href="#i-panel"/></svg>Commentary on this verse</button>
    <button class="mi" data-act="works"><svg><use href="#i-library"/></svg>Works &amp; sermons on this verse</button>
    <button class="mi" data-act="compare"><svg><use href="#i-library"/></svg>Compare translations</button>
    <button class="mi" data-act="xrefs"><svg><use href="#i-search"/></svg>Cross references</button>`;
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 8) + "px";
  m.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
  m.dataset.id = id;
}

async function verseAction(act, id) {
  const v = verseOf(id);
  switch (act) {
    case "note": S.tab = "notes"; renderStudy(); setTimeout(() => $("#note-text")?.focus(), 50); break;
    case "bookmark": toggleBookmark(id); break;
    case "copy": case "cite": {
      const row = S.chapterData.rows.find((r) => r.v === v);
      const verse = plainOf(row?.texts[0]);
      const text = act === "cite" ? citeBible(verse, id, id, S.bibles[0]) : verse;
      await copyText(text, refLabel(id));
      break;
    }
    case "speak": speaking() ? stopSpeaking() : speakFrom(v); break;
    case "commentary": case "works": S.tab = act; if (isPhone()) setMobileView("study"); else renderStudy(); break;
    case "compare": S.tab = "compare"; if (isPhone()) setMobileView("study"); else renderStudy(); break;
    case "xrefs": S.tab = "xrefs"; renderStudy(); break;
  }
}

function toggleBookmark(id) {
  const i = U.bookmarks.findIndex((b) => b.id === id);
  if (i >= 0) { U.bookmarks.splice(i, 1); status("Bookmark removed"); }
  else {
    const row = S.chapterData?.rows.find((r) => r.id === id);
    U.bookmarks.push({ id, text: plainOf(row?.texts[0]).slice(0, 160), added: Date.now() });
    status("Bookmarked " + refLabel(id));
  }
  persist();
  if (S.drawer === "bookmarks") renderBookmarks($("#drawer-body"));
}

function setHighlight(id, color) {
  if (color) U.highlights[id] = color; else delete U.highlights[id];
  $$(`#bible-text .verse[data-v="${verseOf(id)}"]`).forEach((el) => {
    HL_COLORS.forEach((c) => el.classList.remove("hl-" + c));
    if (color) el.classList.add("hl-" + color);
  });
  persist();
}

// ======================================================================== tooltips
const tipCache = new Map();
let tipTimer = null;
async function showTip(target, x, y) {
  const tip = $("#tooltip");
  let html = "";
  if (target.dataset.s) {
    const n = target.dataset.s;
    if (!tipCache.has(n)) tipCache.set(n, rpc("strongs", { num: n }));
    const d = await tipCache.get(n);
    if (!d.entry) return;
    html = `<div><span class="tt-lemma">${esc(d.entry.lemma)}</span><b>${esc(d.num)}</b> <i>${esc(d.entry.xlit)}</i></div>
      <div class="tt-text">${esc((d.entry.def || d.entry.kjv).slice(0, 220))}</div>
      <div class="tt-hint">Double-click a word to open it in the Lexicon</div>`;
  } else if (target.dataset.ref) {
    const id = +target.dataset.ref;
    const key = S.bibles[0] + id;
    if (!tipCache.has(key)) tipCache.set(key, rpc("verses", { bible: S.bibles[0], refs: [id] }));
    const [d] = await tipCache.get(key);
    html = `<b>${esc(d.label)}</b><div class="tt-text">${esc(d.text)}</div>`;
  }
  if (!html || tip.dataset.for !== tipKey(target)) return;
  tip.innerHTML = html;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(x + 12, innerWidth - r.width - 8)) + "px";
  tip.style.top = (y + 18 + r.height > innerHeight ? y - r.height - 12 : y + 18) + "px";
}
const tipKey = (el) => el.dataset.s || el.dataset.ref || "";

// ======================================================================== events
function bindEvents() {
  $("#gobox").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("#go-input").value.trim();
    if (!text) return;
    const ref = /^[hg]\d+$/i.test(text) ? null : await rpc("parse", { text });
    if (ref && ref.book) {
      await go(ref.book, ref.chapter, ref.verse);
      $("#go-input").value = "";
      $("#go-input").blur();
    } else {
      S.search.query = text;
      S.search.mode = /^[hg]\d+$/i.test(text) ? "strongs" : text.startsWith('"') ? "phrase" : "all";
      S.drawer = null;
      openDrawer("search");
      runSearch();
    }
  });

  $("#btn-back").onclick = () => historyStep(-1);
  $("#btn-fwd").onclick = () => historyStep(1);
  $("#prev-ch").onclick = () => nextChapter(-1);
  $("#next-ch").onclick = () => nextChapter(1);
  $("#ref-btn").onclick = (e) => { e.stopPropagation(); $("#book-picker").hidden ? openBookPicker() : ($("#book-picker").hidden = true); };
  $("#btn-theme").onclick = () => {
    const order = ["light", "sepia", "dark"];
    U.settings.theme = order[(order.indexOf(U.settings.theme) + 1) % 3];
    applySettings(); persist();
  };
  $("#btn-settings").onclick = () => openDrawer("settings");
  const bump = (d) => {
    const i = SIZES.indexOf(U.settings.fontSize);
    U.settings.fontSize = SIZES[Math.max(0, Math.min(SIZES.length - 1, (i < 0 ? 6 : i) + d))];
    applySettings(); persist(); status(`Text size ${U.settings.fontSize}px`);
  };
  $("#size-down").onclick = () => bump(-1);
  $("#size-up").onclick = () => bump(1);
  $("#tog-bible").onclick = () => {
    U.settings.showBible = !U.settings.showBible;
    if (!U.settings.showBible) U.settings.showStudy = true;
    applySettings(); persist();
  };
  $("#tog-study").onclick = () => {
    U.settings.showStudy = !U.settings.showStudy;
    if (!U.settings.showStudy) U.settings.showBible = true;
    applySettings(); persist();
    if (U.settings.showStudy) renderStudy();
  };
  $("#drawer-close").onclick = () => openDrawer(S.drawer);
  $$("#rail button[data-drawer]").forEach((b) => (b.onclick = () => openDrawer(b.dataset.drawer)));
  $$("#rail button[data-mview]").forEach((b) => (b.onclick = () => {
    if (S.drawer) openDrawer(S.drawer); // close any open drawer
    setMobileView(b.dataset.mview);
  }));
  $$("#study-tabs button").forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; renderStudy(); persist(); }));
  $$("#strongs-toggle button").forEach((b) => (b.onclick = () => { U.settings.strongs = b.dataset.v; applySettings(); persist(); }));

  // book picker
  $("#book-picker").addEventListener("click", (e) => {
    e.stopPropagation();
    const t = e.target.closest("button");
    if (!t) return;
    if (t.hasAttribute("data-back-books")) return openBookPicker();
    if (t.dataset.ch) { $("#book-picker").hidden = true; go(+t.dataset.book, +t.dataset.ch, 0); $("#bible-scroll").scrollTop = 0; return; }
    if (t.dataset.book) {
      const b = +t.dataset.book;
      if (S.info.books[b - 1].chapters === 1) { $("#book-picker").hidden = true; go(b, 1, 0); }
      else openChapterPicker(b);
    }
  });

  // bible text interactions
  const bt = $("#bible-text");
  bt.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-nav]");
    if (nav) return nextChapter(+nav.dataset.nav);
    const vn = e.target.closest(".vn");
    if (vn) { e.stopPropagation(); return openVerseMenu(+vn.dataset.v, e.clientX, e.clientY); }
    const ilw = e.target.closest(".il-w[data-strong], .rv-w[data-strong]");
    if (ilw) { // interlinear word: its verse, then the word in the Lexicon
      e.stopPropagation();
      const v = ilw.closest(".verse");
      S.strongNum = ilw.dataset.strong; S.tab = "lexicon";
      if (v && +v.dataset.v !== S.verse) selectVerse(+v.dataset.v); else renderStudy();
      if (isPhone()) setMobileView("study");
      return persist();
    }
    // a single click only selects the verse; the Study tab stays as it is
    // (double-click a word to open it in the Lexicon)
    const v = e.target.closest(".verse");
    if (v && !window.getSelection().toString()) selectVerse(+v.dataset.v);
  });
  bt.addEventListener("dblclick", (e) => {
    const sw = e.target.closest("[data-s]");
    if (!sw || U.settings.strongs === "off") return;
    window.getSelection()?.removeAllRanges(); // the double-click selected the word
    $("#sel-bar").hidden = true;
    S.strongNum = sw.dataset.s; S.tab = "lexicon";
    const v = e.target.closest(".verse");
    if (v && +v.dataset.v !== S.verse) selectVerse(+v.dataset.v);
    if (isPhone()) setMobileView("study"); else renderStudy();
    persist();
  });
    bt.addEventListener("contextmenu", (e) => {
    const v = e.target.closest(".verse");
    if (!v) return;
    e.preventDefault();
    openVerseMenu(+v.dataset.v, e.clientX, e.clientY);
  });

  $("#bible-chips").addEventListener("click", (e) => {
    const rm = e.target.closest("[data-remove]");
    if (rm) { S.bibles = S.bibles.filter((b) => b !== rm.dataset.remove); return renderChapter().then(() => selectVerse(S.verse)); }
    if (e.target.closest("#add-bible")) {
      const next = langBibles().find((b) => !S.bibles.includes(b.abbr));
      if (next) { S.bibles.push(next.abbr); renderChapter().then(() => selectVerse(S.verse)); }
      return;
    }
    const chip = e.target.closest(".chip[data-b]");
    if (chip && S.bibles.length === 1) {
      // cycle the primary translation
      const all = langBibles().map((b) => b.abbr);
      S.bibles = [all[(all.indexOf(chip.dataset.b) + 1) % all.length]];
      renderChapter().then(() => selectVerse(S.verse));
      status(`Switched to ${S.bibles[0]}`);
    }
  });

  // verse menu
  $("#verse-menu").addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    const id = +$("#verse-menu").dataset.id;
    $("#verse-menu").hidden = true;
    if (t.dataset.hl !== undefined) setHighlight(id, t.dataset.hl);
    else verseAction(t.dataset.act, id);
  });

  // generic delegated clicks (study panel + drawer)
  document.addEventListener("click", async (e) => {
    $("#tooltip").hidden = true; $("#tooltip").dataset.for = "";
    if (!e.target.closest("#book-picker, #ref-btn")) $("#book-picker").hidden = true;
    if (!e.target.closest("#verse-menu")) $("#verse-menu").hidden = true;
    const dv = e.target.closest("[data-devo],[data-devo-time],[data-devo-speak]");
    if (dv) {
      if (dv.dataset.devo) return devoStep(+dv.dataset.devo);
      if (dv.dataset.devoTime) { DEVO.time = dv.dataset.devoTime; return renderDevotional(); }
      if (speaking()) return stopSpeaking();
      return speakText(($(".devo-quote")?.textContent || "") + ". " + ($(".devo-text")?.innerText || ""), getLang());
    }
    const ht = e.target.closest("[data-hymn-toggle]");
    if (ht && !e.target.closest("a")) { ht.closest(".hymn").classList.toggle("open"); return; }
    const hs = e.target.closest("[data-hymn-speak]");
    if (hs) { if (speaking()) return stopSpeaking(); return speakText(hs.closest(".hymn").querySelector(".hymn-verses").innerText.replace(/^\d+/gm, "").replace(/Read aloud$/, "")); }
    if (e.target.closest("[data-more-tabs]")) { $("#more-pop").hidden = !$("#more-pop").hidden; return; }
    if (!e.target.closest("#more-pop") && $("#more-pop")) $("#more-pop").hidden = true;
    const am = e.target.closest("[data-age-more]");
    if (am) { const card = am.closest(".age-card"); card.classList.toggle("open"); am.textContent = t(card.classList.contains("open") ? "Show less" : "Read more"); return; }
    const tp = e.target.closest("[data-topic]");
    if (tp) { e.preventDefault(); S.topic = tp.dataset.topic; S.topicQ = ""; S.tab = "topics"; persist(); if (isPhone()) setMobileView("study"); return renderStudy(); }
    if (e.target.closest("[data-topic-back]")) { S.topic = null; return renderTopicsBody(); }
    const rt = e.target.closest("[data-reftext]");
    if (rt) { e.preventDefault(); const r = await rpc("parse", { text: rt.dataset.reftext }).catch(() => null); if (r?.book) go(r.book, r.chapter, r.verse || 1); else toast(`“${rt.dataset.reftext}” is not a Bible reference.`); return; }
    const tgt = e.target.closest("[data-tag]");
    if (tgt) { e.preventDefault(); S.noteTag = S.noteTag === tgt.dataset.tag ? null : tgt.dataset.tag; S.drawer = null; return openDrawer("notes"); }
    if (e.target.closest("[data-export-notes]")) return exportNotesWord();
    if (e.target.closest("[data-import-esword]")) return importEsword();
    if (e.target.closest("[data-import-bible]")) return importBible();
    const rub = e.target.closest("[data-remove-user-bible]");
    if (rub) return removeUserBible(rub.dataset.removeUserBible);
    if (e.target.closest("[data-save-user-bible]")) return saveImportedBible();
    if (e.target.closest("[data-cancel-user-bible]")) { PENDING_BIBLE = null; $("#import-bible-form").innerHTML = ""; return; }
    if (e.target.closest("[data-speak-verse]")) { if (READ.on) return stopReading(); return readChapter(S.verse); }
    if (e.target.closest("[data-read-stop]")) return stopReading();
    if (e.target.closest("[data-verse-card]")) return verseCard();
    if (e.target.closest("[data-present]")) return present();
    const ts = e.target.closest("[data-to-sermon]");
    if (ts) return addVerseToSermon(+ts.dataset.toSermon);
    if (e.target.closest("[data-mem-start]")) { U.memory ||= {}; MEM.queue = Object.keys(U.memory).map(Number).filter((id) => U.memory[id].due <= today()); MEM.i = 0; MEM.shown = false; return renderMemory($("#drawer-body")); }
    if (e.target.closest("[data-mem-show]")) { MEM.shown = true; return renderMemory($("#drawer-body")); }
    const mg = e.target.closest("[data-mem-grade]");
    if (mg) { const id = MEM.queue[MEM.i]; memGrade(id, +mg.dataset.memGrade); if (+mg.dataset.memGrade === 0) MEM.queue.push(id); MEM.i++; MEM.shown = false; return renderMemory($("#drawer-body")); }
    const ma = e.target.closest("[data-mem-add]");
    if (ma) { memAdd([+ma.dataset.memAdd]); return S.drawer === "memory" && renderMemory($("#drawer-body")); }
    if (e.target.closest("[data-mem-add-hl]")) { memAdd(Object.keys(U.highlights || {}).map(Number)); return renderMemory($("#drawer-body")); }
    const md = e.target.closest("[data-mem-del]");
    if (md) { delete U.memory[md.dataset.memDel]; persist(); return renderMemory($("#drawer-body")); }
    const fs = e.target.closest("[data-family-shift]");
    if (fs) { U.settings.familyShift = (U.settings.familyShift || 0) + +fs.dataset.familyShift; return renderFamily($("#drawer-body")); }
    if (e.target.closest("[data-family-read]")) { const t = $(".family-text")?.innerText || ""; if ("speechSynthesis" in window) { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t.replace(/^\d+\s|\s\d+\s/g, " ")); u.lang = getLang() === "es" ? "es-ES" : "en-US"; speechSynthesis.speak(u); } return; }
    if (e.target.closest("[data-family-present]")) { const el = $(".family"); el?.requestFullscreen?.().catch(() => {}); return; }
    const gp = e.target.closest("[data-gram]");
    if (gp) { S.search.query = gp.dataset.gram; S.search.mode = "grammar"; const qi = $("#search-q"); if (qi) qi.value = gp.dataset.gram; return runSearch(); }
    const wb = e.target.closest("[data-ws-book]");
    if (wb) { Object.assign(S.search, { query: S.strongNum, mode: "strongs", bible: "KJV", scope: `book:${wb.dataset.wsBook}` }); S.drawer = null; openDrawer("search"); return runSearch(); }
    if (e.target.closest("[data-audio-stop]")) return stopListening();
    if (e.target.closest("[data-listen]")) return listenChapter();
    const cfo = e.target.closest("[data-conf-open]");
    if (cfo) { Object.assign(CONF, { doc: cfo.dataset.confOpen, unit: cfo.dataset.confUnit != null ? +cfo.dataset.confUnit : null, verse: null }); S.drawer = null; return openDrawer("confessions"); }
    const cv = e.target.closest("[data-conf-verse]");
    if (cv) { Object.assign(CONF, { doc: null, unit: null, verse: +cv.dataset.confVerse }); S.drawer = null; return openDrawer("confessions"); }
    if (e.target.closest("[data-conf-back]")) { Object.assign(CONF, { doc: null, unit: null, verse: null }); return renderConfessions($("#drawer-body")); }
    const pf = e.target.closest("sup.proof[data-proof]");
    if (pf) { const id = +pf.dataset.proof.split(",")[0]; return go(bookOf(id), Math.floor(id / 1000) % 1000, id % 1000); }
    const rm = e.target.closest("[data-remind]");
    if (rm) return remind(rm.dataset.remind);
    if (e.target.closest("[data-live-start]")) { liveStart(); return renderLive($("#drawer-body")); }
    if (e.target.closest("[data-live-stop]")) return liveStop();
    if (e.target.closest("[data-live-leave]")) return liveLeave();
    const lc = e.target.closest("[data-live-copy]");
    if (lc) { navigator.clipboard?.writeText(lc.dataset.liveCopy).then(() => status("Link copied")); return; }
    if (e.target.closest("[data-live-present]")) {
      const svg = $("#live-qr")?.innerHTML || "";
      document.body.insertAdjacentHTML("beforeend", `<div class="live-full" data-live-close><div>${svg}</div><p>Scan to follow along</p><b>${esc(LIVE.host.toUpperCase())}</b><small>${esc(liveLink(LIVE.host))}</small></div>`);
      return;
    }
    const lfc = e.target.closest("[data-live-close]");
    if (lfc) return lfc.remove();
    const isr = e.target.closest("[data-illus-sermon]");
    if (isr) { const x = JSON.parse(isr.dataset.illusSermon); return addToSermon({ type: "illus", text: `${x.t}: ${x.x}`, src: x.s, ref: vid(S.book, S.chapter, S.verse) }); }
    const oc = e.target.closest("[data-open-comm]");
    if (oc) { const m = [...(U.modules || []), ...commTabs("commentary"), ...commTabs("works")].find((x) => x.abbr === oc.dataset.openComm); if (m) { S.tab = shelfOf(m); setSel(S.tab, m.abbr); U.settings.commFilter = "verse"; persist(); } }
    const ko = e.target.closest("[data-keep-offline]");
    if (ko) { ko.disabled = true; return keepOffline(ko.dataset.keepOffline, ko); }
    if (e.target.closest("[data-offline-pack]")) return offlineChooser(e.target.closest("[data-offline-pack]"));
    if (e.target.closest("[data-offline-go]")) {
      const sel = new Set([...document.querySelectorAll("[data-off]:checked")].map((x) => x.dataset.off));
      const b = $("[data-offline-pack]"); $("#offline-choose").innerHTML = "";
      if (b) b.disabled = true;
      return offlinePack(b, sel);
    }
    if (e.target.closest("[data-keep-all-offline]")) {
      const b = e.target.closest("[data-keep-all-offline]"); b.disabled = true;
      for (const m of U.modules || []) { b.textContent = `Downloading ${m.short || m.abbr}…`; await keepOffline(m.abbr); }
      b.textContent = "✓ All modules are offline"; return;
    }
    // sermon builder
    const sa = e.target.closest("[data-si-add]");
    if (sa) {
      if (sa.dataset.siAdd === "verse") return addVerseToSermon(vid(S.book, S.chapter, S.verse));
      return addToSermon({ type: sa.dataset.siAdd, text: "" }, true);
    }
    const sm = e.target.closest("[data-si-move],[data-si-del]");
    if (sm) {
      const sr = curSermon(), i = sr.items.findIndex((x) => x.id === sm.closest("[data-si]").dataset.si);
      if (sm.dataset.siDel !== undefined) sr.items.splice(i, 1);
      else { const j = i + +sm.dataset.siMove; [sr.items[i], sr.items[j]] = [sr.items[j], sr.items[i]]; }
      sr.updated = Date.now(); persist(); return renderSermon($("#drawer-body"));
    }
    if (e.target.closest("[data-si-research]")) return researchVerseToSermon(vid(S.book, S.chapter, S.verse));
    if (e.target.closest("[data-sermon-slides]")) { sermonSlides(curSermon()).catch((er) => toast(er.message)); return; }
    if (e.target.closest("[data-sermon-share]")) { const sr = curSermon(); return shareLink({ kind: "sermon", title: sr.title, sermon: { title: sr.title, items: sr.items } }, "this sermon"); }
    if (e.target.closest("[data-notes-share]")) { return shareLink(await notesShareObj(), "these notes"); }
    if (e.target.closest("[data-shared-close]")) { $(".shared-view")?.remove(); history.replaceState(null, "", location.pathname + location.search); return; }
    if (e.target.closest("[data-shared-save]") && SHARED) {
      if (SHARED.kind === "sermon") { U.sermons ||= []; const sr = { id: newId(), title: SHARED.sermon.title + " (shared)", items: SHARED.sermon.items, updated: Date.now() }; U.sermons.push(sr); U.settings.sermon = sr.id; }
      else for (const [id, t] of SHARED.notes) { const cur = U.notes[id]?.text; U.notes[id] = { text: cur && cur !== t ? cur + "\n\n— shared —\n" + t : t, updated: Date.now() }; }
      persist(); $(".shared-view")?.remove(); history.replaceState(null, "", location.pathname + location.search);
      return toast(SHARED.kind === "sermon" ? "Saved to your sermons." : "Saved to your notes.");
    }
    if (e.target.closest("[data-sermon-export]")) { const sr = curSermon(); downloadBlob(new Blob(["\ufeff" + sermonHtml(sr)], { type: "application/msword" }), `${sr.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Sermon"}.doc`); return toast("Sermon exported for Word (opens in Word or Google Docs)."); }
    if (e.target.closest("[data-sermon-copy]")) return copyText(sermonText(curSermon()), curSermon().title);
    if (e.target.closest("[data-sermon-delete]")) {
      const sr = curSermon();
      return toast(`Delete “${sr.title}”?`, { label: "Delete", run: () => { U.sermons = U.sermons.filter((x) => x.id !== sr.id); U.settings.sermon = U.sermons[0]?.id; persist(); renderSermon($("#drawer-body")); } });
    }
    // prayer list
    const pd = e.target.closest("[data-pray-del]");
    if (pd) { U.prayers = U.prayers.filter((x) => x.id !== pd.dataset.prayDel); persist(); return renderPrayer($("#drawer-body")); }
    const wg = e.target.closest("[data-works-go]");
    if (wg) { S.search.scope = wg.dataset.worksGo; return searchWorks(S.search.query, $("#search-results"), wg.dataset.worksGo, true); }
    const ww = e.target.closest("[data-word-works]");
    if (ww) { Object.assign(S.search, { query: ww.dataset.wordWorks, mode: "works" }); openDrawerFresh("search"); return runSearch(); }
    const mp = e.target.closest("[data-map-place]");
    if (mp && MAPSTATE.map) { const m = MAPSTATE.markers[mp.dataset.mapPlace]; if (m) { MAPSTATE.map.setView(m.getLatLng(), 9); m.openTooltip(); } return; }
    const tg = e.target.closest("[data-tab-go]");
    if (tg) { e.preventDefault(); S.tab = tg.dataset.tabGo; persist(); return renderStudy(); }
    if (e.target.closest("[data-compare-comms]")) { S.tab = "commentary"; setSel("commentary", "ALL"); U.settings.commSide = true; persist(); return renderStudy(); }
    const csd = e.target.closest("[data-comm-side]");
    if (csd) { U.settings.commSide = csd.checked; persist(); return renderStudy(); }
    const co = e.target.closest("[data-comm-open]");
    if (co) { S.tab = co.dataset.shelf; setSel(co.dataset.shelf, co.dataset.commOpen); persist(); return renderStudy(); }
    const ob = e.target.closest("[data-open-book]");
    if (ob) { e.preventDefault(); return openBook(ob.dataset.openBook, ob.dataset.page, ob.dataset.range); }
    const pc = e.target.closest("[data-plan-catchup]");
    if (pc) { e.preventDefault(); const row = document.querySelectorAll(".plan-day")[+pc.dataset.planCatchup]; row?.scrollIntoView({ block: "center" }); row?.classList.add("flash"); return; }
    const dh = e.target.closest("[data-dict-hit]");
    if (dh) { e.preventDefault(); S.dict = dh.dataset.dictHit; S.dictTerm = dh.dataset.term; S.tab = "dictionary"; persist(); if (isPhone()) setMobileView("study"); return renderStudy(); }
    const obc = e.target.closest("[data-open-book-ch]");
    if (obc) { e.preventDefault(); return openBookAt(obc.dataset.openBookCh, +obc.dataset.ch, obc.dataset.range); }
    const rd = e.target.closest("[data-reader]");
    if (rd) {
      if (rd.dataset.reader === "close") return closeReader();
      return readerGoto(rd.dataset.reader === "next" ? 1 : -1);
    }
    if (e.target.closest("#reader a[data-ref]") && isPhone()) closeReader();
    const dop = e.target.closest("[data-drawer-open]");
    if (dop) { e.preventDefault(); S.drawer = null; return openDrawer(dop.dataset.drawerOpen); }
    if (e.target.closest("[data-check-update]")) { toast("Checking for updates…"); return checkForUpdate({ manual: true }); }
    const rb = e.target.closest("[data-restore-backup]");
    if (rb) {
      const d = new Date(rb.dataset.date + "T12:00").toLocaleDateString();
      return toast(`Replace your current notes and settings on all devices with the backup from ${d}?`, { label: "Restore", run: () => restoreBackup(rb.dataset.restoreBackup) });
    }
    const sy = e.target.closest("[data-sync]");
    if (sy) { e.preventDefault(); return syncAction(sy.dataset.sync); }
    if (e.target.closest("#sync-btn")) {
      if (SYNC.state === "auth") return Sync.reauth().then(runSync).catch((err) => toast(err.message));
      return SYNC.state === "error" || SYNC.state === "offline" ? runSync() : openDrawer("settings");
    }
    const ext = e.target.closest("[data-external]");
    if (ext) { e.preventDefault(); return openExternal(ext.dataset.external); }
    const oh = e.target.closest(".outline-head");
    if (oh) return toggleOutline(oh.closest(".outline-item"));
    const om = e.target.closest("[data-open-modules]");
    if (om) {
      CATALOG.type = { works: "refs", dictionary: "dictionary" }[om.dataset.openModules] || "verse";
      S.drawer = null; return openDrawer("library");
    }
    const cs = e.target.closest("[data-cat-type]");
    if (cs) { CATALOG.type = cs.dataset.catType; CATALOG.era = "all"; return renderLibrary($("#drawer-body")); }
    const ib = e.target.closest("[data-installed]");
    if (ib) return alreadyInstalled(CATALOG.list.find((m) => m.abbr === ib.dataset.installed));
    const ra = e.target.closest("[data-remove-all]");
    if (ra) {
      const shelf = ra.dataset.removeAll, n = (U.modules || []).filter((m) => shelfOf(m) === shelf).length;
      return toast(`Remove all ${n} installed ${shelf === "works" ? "works" : "commentaries"}?`, { label: "Remove all", run: () => removeAll(shelf) });
    }
    const ia = e.target.closest("[data-install-all]");
    if (ia) return installAll(ia.dataset.installAll, ia);
    const um = e.target.closest("[data-update-module]");
    if (um) return updateModule(um.dataset.updateModule);
    const im = e.target.closest("[data-install-module],[data-remove-module],[data-reload-catalog]");
    if (im) {
      e.preventDefault();
      if (im.dataset.installModule) return installModule(CATALOG.list.find((m) => m.abbr === im.dataset.installModule));
      if (im.dataset.removeModule) return confirmRemove(im.dataset.removeModule);
      CATALOG.error = null; CATALOG.list = null; return renderLibrary($("#drawer-body"));
    }
    const ct = e.target.closest("[data-comm],[data-commfilter],[data-ss]");
    if (ct) {
      if (ct.dataset.comm) setSel(curShelf(), ct.dataset.comm);
      if (ct.dataset.commfilter) {
        if (ct.dataset.commfilter !== "book") U.settings.commFilterPrev = ct.dataset.commfilter;
        U.settings.commFilter = ct.dataset.commfilter;
      }
      if (ct.dataset.ss) {
        const i = STUDY_SCALES.indexOf(U.settings.studyScale);
        U.settings.studyScale = STUDY_SCALES[Math.max(0, Math.min(STUDY_SCALES.length - 1, (i < 0 ? 2 : i) + +ct.dataset.ss))];
        applySettings(); persist(); return;
      }
      persist(); return renderStudy();
    }
    const t = e.target.closest("[data-goto],[data-ref],[data-strong],[data-term],[data-find-strong],[data-dist],[data-del-bookmark],[data-del-note],[data-open-bible],[data-parallel],#add-bookmark,#plan-start,#export-user,#import-user");
    if (!t || t.closest("#bible-text")) return;
    e.preventDefault();
    if (t.dataset.goto || t.dataset.ref) {
      const id = +(t.dataset.goto || t.dataset.ref);
      if (t.dataset.tabOpen) S.tab = t.dataset.tabOpen;
      $("#tooltip").hidden = true;
      if (isPhone()) { if (S.drawer) openDrawer(S.drawer); setMobileView("bible"); }
      return go(bookOf(id), chapOf(id), verseOf(id) || 1);
    }
    if (t.dataset.strong) { S.strongNum = t.dataset.strong; S.tab = "lexicon"; return renderStudy(); }
    if (t.dataset.term) { S.dictTerm = t.dataset.term; return renderStudy(); }
    if (t.dataset.findStrong) {
      Object.assign(S.search, { query: t.dataset.findStrong, mode: "strongs", bible: "KJV", scope: "all" });
      S.drawer = null; openDrawer("search"); return runSearch();
    }
    if (t.dataset.dist) {
      S.search.scope = "book:" + t.dataset.dist;
      renderSearchDrawer();
      const sel = $("#search-scope");
      if (![...sel.options].some((o) => o.value === S.search.scope)) sel.add(new Option(bookName(+t.dataset.dist), S.search.scope, true, true));
      return runSearch();
    }
    if (t.dataset.delBookmark) { U.bookmarks = U.bookmarks.filter((b) => b.id !== +t.dataset.delBookmark); persist(); return renderBookmarks($("#drawer-body")); }
    if (t.dataset.delNote) { delete U.notes[t.dataset.delNote]; persist(); renderNotesList($("#drawer-body")); return renderChapter().then(() => selectVerse(S.verse)); }
    if (t.dataset.openBible) { S.bibles = [t.dataset.openBible]; await renderChapter(); selectVerse(S.verse); return renderLibrary($("#drawer-body")); }
    if (t.dataset.parallel) { if (!S.bibles.includes(t.dataset.parallel)) S.bibles.push(t.dataset.parallel); await renderChapter(); selectVerse(S.verse); return renderLibrary($("#drawer-body")); }
    if (t.id === "add-bookmark") return toggleBookmark(vid(S.book, S.chapter, S.verse));
    if (t.id === "plan-start") { U.plan.start = new Date().toDateString(); persist(); return renderPlan($("#drawer-body")); }
    if (t.id === "export-user") return exportUser();
    if (t.id === "import-user") return importUser();
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.dataset.autoUpdate !== undefined) { U.settings.autoUpdate = t.checked; persist(); return; }
    if (t.dataset.showAllTabs !== undefined) { U.settings.showAllTabs = t.checked; persist(); return renderStudy(); }
    if (t.dataset.setting) {
      let v = t.value;
      if (t.dataset.setting === "fontSize" || t.dataset.setting === "studyScale") v = +v;
      const prevLang = U.settings.lang;
      if (t.dataset.setting === "redLetter") v = v === "true";
      U.settings[t.dataset.setting] = v;
      applySettings(); persist();
      if (t.dataset.setting === "layout") renderChapter().then(() => selectVerse(S.verse));
      if (t.dataset.setting === "commFilter") renderStudy();
      if (t.dataset.setting === "lang") applyLanguage(prevLang);
    }
    if (t.dataset.panel) {
      U.settings[t.dataset.panel] = t.checked;
      applySettings(); persist();
      if (S.drawer === "settings") renderSettings($("#drawer-body"));
    }
    if (t.dataset.planDay !== undefined) {
      if (t.checked) U.plan.done[t.dataset.planDay] = Date.now(); else delete U.plan.done[t.dataset.planDay];
      persist();
    }
    if (t.id === "cat-era") { CATALOG.era = t.value; renderLibrary($("#drawer-body")); }
    if (t.dataset.planKind !== undefined) {
      const change = () => { U.plan = { kind: t.value, done: {} }; persist(); renderPlan($("#drawer-body")); };
      if (Object.keys(U.plan.done || {}).length) { toast(`Switch plans? Your progress (${Object.keys(U.plan.done).length} days) starts again.`, { label: "Switch", run: change }); t.value = U.plan.kind || "year"; }
      else change();
    }
    if (t.dataset.readOn !== undefined) { U.settings.readOn = t.checked; persist(); }
    if (t.dataset.readRate !== undefined) { U.settings.readRate = +t.value; persist(); }
    if (t.dataset.prayDone !== undefined) { const pr = U.prayers.find((x) => x.id === t.dataset.prayDone); if (pr) { pr.answered = t.checked ? Date.now() : 0; persist(); renderPrayer($("#drawer-body")); } }
    if (t.dataset.sermonPick !== undefined) {
      if (t.value === "__new") { const ns = { id: newId(), title: "New sermon", items: [], updated: Date.now() }; U.sermons.push(ns); U.settings.sermon = ns.id; }
      else U.settings.sermon = t.value;
      persist(); renderSermon($("#drawer-body"));
    }
    if (t.matches?.("[data-audio-on]")) { U.settings.audioOn = t.checked; persist(); }
    if (t.id === "search-mode") { S.search.mode = t.value; if (t.value === "grammar" && !S.search.query.trim()) $("#search-results").innerHTML = grammarHelp(); }
    if (t.id === "search-scope") S.search.scope = t.value;
    if (t.id === "search-bible") S.search.bible = t.value;
  });

  document.addEventListener("submit", (e) => {
    if (e.target.id === "live-join") { e.preventDefault(); return liveJoin($("#live-code").value); }
    if (e.target.id === "pray-form") {
      e.preventDefault();
      const txt = $("#pray-text").value.trim();
      if (!txt) return;
      U.prayers ||= [];
      U.prayers.unshift({ id: newId(), text: txt, added: Date.now(), ref: $("#pray-ref").checked ? vid(S.book, S.chapter, S.verse) : 0, answered: 0 });
      persist(); return renderPrayer($("#drawer-body"));
    }
    if (e.target.id === "search-form") {
      e.preventDefault();
      S.search.query = $("#search-q").value;
      runSearch();
    }
  });

  // inputs in the study panel
  let dictTimer = null;
  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.id === "note-text") {
      const id = vid(S.book, S.chapter, S.verse);
      if (t.value.trim()) U.notes[id] = { text: t.value, updated: Date.now() }; else delete U.notes[id];
      persist();
      $("#note-saved").textContent = "Saved";
      $$(`#bible-text .vn[data-v="${S.verse}"]`).forEach((el) => el.classList.toggle("has-note", !!t.value.trim()));
    }
    if (t.id === "topic-q") { S.topicQ = t.value; S.topic = null; clearTimeout(dictTimer); dictTimer = setTimeout(() => renderTopicsBody(), 150); }
    if (t.dataset.sermonTitle !== undefined) { const sr = curSermon(); sr.title = t.value || "Untitled"; sr.updated = Date.now(); persist(); const o = $(`[data-sermon-pick] option[value="${sr.id}"]`); if (o) o.textContent = sr.title; }
    if (t.dataset.siText !== undefined) { const sr = curSermon(); const it = sr.items.find((x) => x.id === t.closest("[data-si]").dataset.si); if (it) { it.text = t.value; sr.updated = Date.now(); persist(); } }
    if (t.id === "cat-q") {
      CATALOG.q = t.value;
      clearTimeout(CATALOG.t);
      CATALOG.t = setTimeout(() => { renderLibrary($("#drawer-body")); const i = $("#cat-q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200);
    }
    if (t.id === "dict-q") {
      clearTimeout(dictTimer);
      dictTimer = setTimeout(async () => {
        const q = t.value.trim();
        if (!q) return renderStudy();
        const terms = await rpc("dictionary_terms", { abbr: S.dict, q });
        $("#study-body").innerHTML = terms.length ? `<div class="suggest">${terms.map((x) => `<button data-term="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : `<p class="muted">No entries start with “${esc(q)}”.</p>`;
      }, 150);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.id === "lex-q" && e.key === "Enter") lexiconSearch(e.target.value);
    if (e.target.id === "reader-page" && e.key === "Enter") readerGoto(0, e.target.value.trim());
    if (e.key === "Escape" && !$("#reader").hidden) closeReader();
  });

  // tooltips
  document.addEventListener("mouseover", (e) => {
    const t = e.target.closest("[data-s],a[data-ref]");
    const tip = $("#tooltip");
    clearTimeout(tipTimer);
    if (!t || (t.dataset.s && (U.settings.strongs === "off" || !t.closest("#bible-text")))) { tip.hidden = true; tip.dataset.for = ""; return; }
    tip.dataset.for = tipKey(t);
    tipTimer = setTimeout(() => showTip(t, e.clientX, e.clientY), 280);
  });

  // keyboard
  document.addEventListener("keydown", (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); return openPalette(); }
    if ($("#present") && !$("#present").hidden) {
      if (e.key === "Escape") { e.preventDefault(); return closePresent(); }
      if (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === " " || e.key === "PageDown") { e.preventDefault(); return presentStep(1); }
      if (e.key === "ArrowLeft" || e.key === "ArrowUp" || e.key === "PageUp") { e.preventDefault(); return presentStep(-1); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") { e.preventDefault(); S.drawer = null; openDrawer("search"); return; }
    if (e.key === "Escape") { $("#book-picker").hidden = true; $("#verse-menu").hidden = true; if (typing) document.activeElement.blur(); return; }
    if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); return historyStep(-1); }
    if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); return historyStep(1); }
    if (typing) return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "v") return setStudyTab("verse");
      if (k === "c") return setStudyTab("commentary");
      if (k === "t") return setStudyTab("topics");
      if (k === "r") return READ.on ? stopReading() : readChapter(S.verse);
      if (k === "p") return present();
      if (k === "s") return addVerseToSermon(vid(S.book, S.chapter, S.verse));
      if (k === "i") return toggleInterlinear();
      if (e.key === "?") return showShortcuts();
    }
    if (e.key === ",") return cycleCommTab(-1);
    if (e.key === ".") return cycleCommTab(1);
    if (/^[1-9]$/.test(e.key) && (S.tab === "commentary" || S.tab === "works")) {
      const t = commTabs()[+e.key - 1];
      if (t) { setSel(curShelf(), t.abbr); persist(); renderStudy(); }
      return;
    }
    if (e.key === "[") nextChapter(-1);
    if (e.key === "]") nextChapter(1);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const rows = S.chapterData?.rows || [];
      const i = rows.findIndex((r) => r.v === S.verse);
      const n = rows[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (n) { e.preventDefault(); selectVerse(n.v, { scroll: true }); }
    }
  });

  // selection toolbar: Copy | Copy with citation
  document.addEventListener("selectionchange", () => { clearTimeout(updateSelectionBar.t); updateSelectionBar.t = setTimeout(updateSelectionBar, 250); });
  $("#sel-bar").addEventListener("mousedown", (e) => e.preventDefault()); // keep the selection
  $("#sel-bar").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); const ctx = $("#sel-bar")._ctx;
    if (!b || !ctx) return;
    if (b.dataset.cp === "sermon") { addToSermon({ type: "quote", text: ctx.text.trim(), src: ctx.cite().split("\n").pop() }); $("#sel-bar").hidden = true; return; }
    await copyText(b.dataset.cp === "cite" ? ctx.cite() : ctx.text.trim(), ctx.label);
    $("#sel-bar").hidden = true;
  });

  // right-click (or long-press) a commentary / works tab to remove that module
  document.addEventListener("contextmenu", (e) => {
    const tab = e.target.closest?.("#ctabs .ctab[data-comm], #more-pop [data-comm]");
    if (!tab) return;
    const abbr = tab.dataset.comm;
    if (!(U.modules || []).some((m) => m.abbr === abbr)) return; // built-ins (Henry Concise, Calvin) stay
    e.preventDefault();
    confirmRemove(abbr);
  });

  // drag commentary tabs to reorder them
  let dragAbbr = null;
  document.addEventListener("dragstart", (e) => {
    const t = e.target.closest?.(".ctab[data-comm]");
    if (!t || t.dataset.comm === "ALL") return;
    dragAbbr = t.dataset.comm;
    e.dataTransfer.effectAllowed = "move";
  });
  document.addEventListener("dragover", (e) => { if (dragAbbr && e.target.closest?.(".ctab[data-comm]")) e.preventDefault(); });
  document.addEventListener("drop", (e) => {
    const t = e.target.closest?.(".ctab[data-comm]");
    if (!dragAbbr || !t || t.dataset.comm === "ALL") return;
    e.preventDefault();
    const order = commTabs().map((c) => c.abbr).filter((a) => a !== dragAbbr);
    order.splice(order.indexOf(t.dataset.comm), 0, dragAbbr);
    U.settings[SHELF[curShelf()].order] = order; dragAbbr = null; persist(); renderStudy();
  });
  document.addEventListener("dragend", () => (dragAbbr = null));
  // horizontal wheel scrolling on the tab strip
  document.addEventListener("wheel", (e) => {
    const strip = e.target.closest?.("#ctabs");
    if (strip && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });

  // splitter
  const sp = $("#splitter");
  sp.addEventListener("pointerdown", (e) => {
    sp.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const w = Math.max(300, Math.min(innerWidth * 0.6, innerWidth - ev.clientX - 8));
      U.settings.studyWidth = Math.round(w);
      document.documentElement.style.setProperty("--study-w", w + "px");
    };
    const up = () => { sp.removeEventListener("pointermove", move); sp.removeEventListener("pointerup", up); persist(); };
    sp.addEventListener("pointermove", move);
    sp.addEventListener("pointerup", up);
  });
}

function exportUser() {
  const blob = new Blob([JSON.stringify(U, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rust-sword-notes-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function importUser() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".json,application/json";
  inp.onchange = async () => {
    try {
      const data = JSON.parse(await inp.files[0].text());
      U.notes = { ...U.notes, ...(data.notes || {}) };
      U.highlights = { ...U.highlights, ...(data.highlights || {}) };
      const ids = new Set(U.bookmarks.map((b) => b.id));
      U.bookmarks.push(...(data.bookmarks || []).filter((b) => !ids.has(b.id)));
      persist();
      await renderChapter(); selectVerse(S.verse);
      status("Imported notes, highlights and bookmarks");
    } catch (e) { status("Import failed: " + e.message); }
  };
  inp.click();
}

// ======================================================================== boot
// ======================================================================== interlinear
// interlinear/<BB>.json.gz: {"<vid>": [[word, strong, morph, gloss], ...]} (OSHB Hebrew, Byzantine Greek)
function toggleInterlinear() {
  const on = U.settings.layout === "interlinear";
  if (!on) U.settings.layoutPrev = U.settings.layout;
  U.settings.layout = on ? (U.settings.layoutPrev && U.settings.layoutPrev !== "interlinear" ? U.settings.layoutPrev : "paragraph") : "interlinear";
  persist();
  renderChapter().then(() => selectVerse(S.verse));
  status(on ? "Interlinear off" : "Interlinear on: Hebrew / Greek under each verse (press I to turn off)");
}
async function interlinearChapter(book) {
  const ix = await dataIndex("interlinear");
  if (!ix) throw new Error("offline");
  return dataFile("interlinear", `${pad2(book)}.json.gz`);
}
/** Reverse interlinear: each Strong's-tagged word with the original word (matched by Strong's number) beneath. */
function reverseHtml(segs, words, book) {
  if (!segs) return '<span class="muted">—</span>';
  const heb = book < 40, norm = (n) => String(n || "").toUpperCase().replace(/^([GH])0*/, "$1");
  const pool = (words || []).map(([w, n, m]) => ({ w, n: norm(n), m, used: false }));
  let html = "";
  for (const sg of segs) {
    const t = esc(sg.t).replace(/¶\s?/g, "");
    if (!sg.s) { html += sg.r || sg.i ? `<span class="${[sg.r && "r", sg.i && "it"].filter(Boolean).join(" ")}">${t}</span>` : t; continue; }
    const hit = pool.find((x) => !x.used && x.n === norm(sg.s)) || pool.find((x) => x.n === norm(sg.s));
    if (hit) hit.used = true;
    const lead = t.match(/^\s*/)[0];
    html += `${lead}<button class="rv-w${sg.r ? " r" : ""}" data-strong="${esc(sg.s)}" title="${esc(sg.s + (hit?.m ? " · " + parseMorph(hit.m, heb) : ""))}"><span class="rv-t">${t.trim()}</span><span class="rv-o" dir="${heb ? "rtl" : "ltr"}">${esc(hit?.w || sg.s)}</span></button>`;
  }
  return html;
}

function interlinearHtml(words, book, big = false) {
  const heb = book < 40;
  const es = getLang() === "es";
  return `<div class="il ${heb ? "il-heb" : "il-grk"}${big ? " il-big" : ""}" dir="${heb ? "rtl" : "ltr"}">${words.map(([w, n, m, en, sp]) => [w, n, m, es ? sp || "" : en]).map(([w, n, m, g]) =>
    `<button class="il-w" ${n ? `data-strong="${esc(n)}"` : ""} title="${esc(parseMorph(m, heb))}"><span class="il-o" dir="${heb ? "rtl" : "ltr"}">${esc(w)}</span><span class="il-g" dir="ltr">${esc(g || "·")}</span><span class="il-m" dir="ltr">${esc(n)}${m ? " · " + esc(shortMorph(m, heb)) : ""}</span></button>`).join("")}</div>`;
}
const shortMorph = (m, heb) => heb ? m.replace(/^H/, "").replace(/\//g, "+") : m;
const GRK_POS = { N: "noun", V: "verb", A: "adjective", T: "article", P: "pronoun", R: "relative pronoun", C: "reciprocal pronoun", D: "demonstrative pronoun", K: "correlative pronoun", I: "interrogative pronoun", X: "indefinite pronoun", Q: "correlative", F: "reflexive pronoun", S: "possessive pronoun", ADV: "adverb", CONJ: "conjunction", PREP: "preposition", PRT: "particle", INJ: "interjection", COND: "conditional", HEB: "Hebrew word", ARAM: "Aramaic word" };
const G_CASE = { N: "nominative", G: "genitive", D: "dative", A: "accusative", V: "vocative" }, G_NUM = { S: "singular", P: "plural" }, G_GEN = { M: "masculine", F: "feminine", N: "neuter" };
const G_TENSE = { P: "present", I: "imperfect", F: "future", A: "aorist", R: "perfect", L: "pluperfect", "2A": "2nd aorist", "2F": "2nd future", "2R": "2nd perfect", "2L": "2nd pluperfect" };
const G_VOICE = { A: "active", M: "middle", P: "passive", E: "middle/passive", D: "deponent", O: "passive deponent", N: "middle deponent", X: "no voice" };
const G_MOOD = { I: "indicative", S: "subjunctive", O: "optative", M: "imperative", N: "infinitive", P: "participle", R: "imperative participle" };
const H_POS = { A: "adjective", C: "conjunction", D: "adverb", N: "noun", P: "pronoun", R: "preposition", S: "suffix", T: "particle", V: "verb" };
const H_STEM = { q: "qal", N: "niphal", p: "piel", P: "pual", h: "hiphil", H: "hophal", t: "hithpael", o: "polel", O: "polal", r: "hithpolel", m: "poel", M: "poal", k: "palel", K: "pulal", Q: "qal passive", l: "pilpel", L: "polpal", f: "hithpalpel", D: "nithpael", j: "pealal", i: "pilel", u: "hothpaal", c: "tiphil", v: "hishtaphel", w: "nithpalel", y: "nithpoel", z: "hithpoel" };
const A_STEM = { q: "peal", Q: "peil", u: "hithpeel", p: "pael", P: "ithpaal", M: "hithpaal", a: "aphel", h: "haphel", s: "saphel", e: "shaphel", H: "hophal", i: "ithpeel", t: "hishtaphel", v: "ishtaphel", w: "hithaphel", o: "polel", z: "ithpoel", r: "hithpolel", f: "hithpalpel", b: "hephal", c: "tiphel", m: "poel", l: "palpel", L: "ithpalpel", O: "ithpolel", G: "ittaphal" };
const H_TYPE = { p: "perfect", q: "sequential perfect", i: "imperfect", w: "sequential imperfect", h: "cohortative", j: "jussive", v: "imperative", r: "participle active", s: "participle passive", a: "infinitive absolute", c: "infinitive construct" };
const H_PGN = { 1: "1st", 2: "2nd", 3: "3rd", m: "masc.", f: "fem.", b: "common", c: "common", s: "sing.", p: "plural", d: "dual", a: "absolute", ...{} };
const GRAM_ES = { "2nd aorist": "aoristo 2.º", "2nd future": "futuro 2.º", "2nd perfect": "perfecto 2.º", "2nd pluperfect": "pluscuamperfecto 2.º",
  "relative pronoun": "pronombre relativo", "reciprocal pronoun": "pronombre recíproco", "demonstrative pronoun": "pronombre demostrativo", "correlative pronoun": "pronombre correlativo",
  "interrogative pronoun": "pronombre interrogativo", "indefinite pronoun": "pronombre indefinido", "reflexive pronoun": "pronombre reflexivo", "possessive pronoun": "pronombre posesivo",
  "Hebrew word": "palabra hebrea", "Aramaic word": "palabra aramea", "middle/passive": "media/pasiva", "passive deponent": "deponente pasiva", "middle deponent": "deponente media",
  "no voice": "sin voz", "imperative participle": "participio imperativo", "proper name": "nombre propio", "definite article": "artículo definido", "direct object marker": "marca de objeto directo",
  "sequential perfect": "perfecto consecutivo", "sequential imperfect": "imperfecto consecutivo", "participle active": "participio activo", "participle passive": "participio pasivo",
  "infinitive absolute": "infinitivo absoluto", "infinitive construct": "infinitivo constructo", "qal passive": "qal pasivo", "(Aramaic)": "(arameo)",
  noun: "sustantivo", verb: "verbo", adjective: "adjetivo", article: "artículo", pronoun: "pronombre", correlative: "correlativo", adverb: "adverbio", conjunction: "conjunción",
  preposition: "preposición", particle: "partícula", interjection: "interjección", conditional: "condicional", suffix: "sufijo", nominative: "nominativo", genitive: "genitivo",
  dative: "dativo", accusative: "acusativo", vocative: "vocativo", singular: "singular", plural: "plural", masculine: "masculino", feminine: "femenino", neuter: "neutro",
  present: "presente", imperfect: "imperfecto", future: "futuro", aorist: "aoristo", perfect: "perfecto", pluperfect: "pluscuamperfecto", active: "activa", middle: "media",
  passive: "pasiva", deponent: "deponente", indicative: "indicativo", subjunctive: "subjuntivo", optative: "optativo", imperative: "imperativo", infinitive: "infinitivo",
  participle: "participio", person: "persona", negative: "negativo", "1st": "1.ª", "2nd": "2.ª", "3rd": "3.ª", "masc.": "masc.", "fem.": "fem.", "sing.": "sing.", common: "común",
  both: "ambos", dual: "dual", absolute: "absoluto", construct: "constructo", determined: "determinado", gentilic: "gentilicio", affirmation: "afirmación", exhortation: "exhortación",
  interrogative: "interrogativo", demonstrative: "demostrativo", relative: "relativo", cohortative: "cohortativo", jussive: "yusivo" };
const GRAM_ES_RX = new RegExp(Object.keys(GRAM_ES).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|"), "g");
function parseMorph(m, heb) {
  const en = parseMorphEn(m, heb);
  return getLang() === "es" ? en.replace(GRAM_ES_RX, (w) => GRAM_ES[w]) : en;
}
function parseMorphEn(m, heb) {
  if (!m) return "";
  if (!heb) {
    const [pos, ...rest] = m.split("-");
    const out = [GRK_POS[pos] || pos];
    if (pos === "V" && rest[0]) {
      const t = /^(2?[A-Z])([A-Z])([A-Z])$/.exec(rest[0]);
      if (t) out.push(G_TENSE[t[1]] || t[1], G_VOICE[t[2]] || t[2], G_MOOD[t[3]] || t[3]);
      const pn = rest[1] || "";
      if (/^[123][SP]$/.test(pn)) out.push(`${pn[0]}${["", "st", "nd", "rd"][pn[0]]} person ${G_NUM[pn[1]]}`);
      else if (/^[NGDAV][SP][MFN]$/.test(pn)) out.push(G_CASE[pn[0]], G_NUM[pn[1]], G_GEN[pn[2]]);
    } else if (rest[0]) {
      const c = rest.join("-").replace(/^[123]/, (d) => `${d} person `);
      const k = /([NGDAV])([SP])([MFN])?$/.exec(c);
      if (k) out.push(G_CASE[k[1]], G_NUM[k[2]], G_GEN[k[3]] || ""); else if (rest[0] === "N") out.push("negative");
    }
    return out.filter(Boolean).join(" · ");
  }
  const aram = m[0] === "A";
  return m.slice(1).split("/").map((p) => {
    const pos = p[0], out = [H_POS[pos] || pos];
    if (pos === "V") {
      out.push((aram ? A_STEM : H_STEM)[p[1]] || p[1], H_TYPE[p[2]] || p[2]);
      const pgn = p.slice(3).split("").map((c) => H_PGN[c]).filter(Boolean).join(" ");
      if (pgn) out.push(pgn);
    } else if (pos === "N") {
      out.push({ c: "common", g: "gentilic", p: "proper name", x: "" }[p[1]] ?? "");
      out.push(p.slice(2).split("").map((c) => ({ m: "masc.", f: "fem.", b: "both", c: "common", s: "sing.", p: "plural", d: "dual", a: "absolute", c2: "", d2: "" }[c] || (c === "c" ? "construct" : c === "d" ? "determined" : ""))).filter(Boolean).join(" "));
    } else if (pos === "T") out.push({ a: "affirmation", d: "definite article", e: "exhortation", i: "interrogative", j: "interjection", m: "demonstrative", n: "negative", o: "direct object marker", r: "relative" }[p[1]] || "");
    else if (pos === "S") out.push(p.slice(2).split("").map((c) => H_PGN[c]).filter(Boolean).join(" "));
    return out.filter(Boolean).join(" ");
  }).join(" + ") + (aram ? " (Aramaic)" : "");
}

// ======================================================================== shared data (modules repo)
// illus/ (Spurgeon illustrations by verse), topics/ (Nave + Torrey), semantic/ (verse vectors)
const DATA_IDX = {};
function dataIndex(name) {
  const file = name === "semantic" ? "meta.json" : "index.json";
  DATA_IDX[name] ||= fetch(`${MODULES_REPO}/${name}/${file}`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return DATA_IDX[name];
}
async function dataFile(name, file) {
  const ix = await dataIndex(name);
  if (!ix) throw new Error("This needs an internet connection the first time.");
  return fetchJsonCached(`${MODULES_REPO}/${name}/${file}?v=${ix.v || 1}`, { gz: file.endsWith(".gz") });
}
const pad2 = (b) => String(b).padStart(2, "0");

/** Spurgeon / Puritan illustrations: illus/ in English, illus-es/ (machine-translated) in Spanish. */
const illusSet = () => (getLang() === "es" ? "illus-es" : "illus");
async function illustrationsFor(id) {
  const ix = await dataIndex(illusSet());
  if (!ix?.books?.includes(bookOf(id))) return [];
  const d = await dataFile(illusSet(), `${pad2(bookOf(id))}.json.gz`);
  return (d[id] || []).map(([title, point, text, source, titleEs, sermon]) => ({ title: getLang() === "es" && titleEs ? titleEs : title, point, text, source, sermon }));
}
/** Nave + Torrey: topics/ in English, topics-es/ (names and headings machine-translated) in Spanish. */
const topicsSet = () => (getLang() === "es" ? "topics-es" : "topics");
async function topicsFor(id) {
  const d = await dataFile(topicsSet(), `v-${pad2(bookOf(id))}.json.gz`).catch(() => ({}));
  return (d[id] || []).slice(0, 18);
}

// ---- Topics tab: Nave's Topical Bible + Torrey's Topical Textbook
const TOPIC_SRC = { Nave: "Nave's Topical Bible (1896)", Torrey: "Torrey's New Topical Textbook (1897)" };
const TOPIC_SRC_ES = { Nave: "Biblia temática de Nave (1896) · traducción automática", Torrey: "Libro temático de Torrey (1897) · traducción automática" };
async function renderTopics(stale) {
  const head = $("#study-head"), body = $("#study-body");
  head.innerHTML = `<input class="field" id="topic-q" placeholder="Search 5,900 topics: faith, prayer, Abraham, temptation…" value="${esc(S.topicQ || "")}" />`;
  body.innerHTML = '<p class="muted">Loading topics…</p>';
  const ix = await dataIndex(topicsSet());
  if (stale()) return;
  if (!ix) { body.innerHTML = '<p class="muted">Topics need an internet connection the first time.</p>'; return; }
  await renderTopicsBody(stale);
}
async function renderTopicsBody(stale = () => false) {
  const body = $("#study-body");
  const ix = await dataIndex(topicsSet());
  const fold = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = fold((S.topicQ || "").trim());
  if (q) {
    const seen = new Set();
    const hits = ix.topics.filter(([n]) => fold(n).includes(q) && !seen.has(n) && seen.add(n))
      .sort((a, b) => (fold(a[0]).startsWith(q) ? 0 : 1) - (fold(b[0]).startsWith(q) ? 0 : 1)).slice(0, 120);
    body.innerHTML = hits.length ? `<div class="term-chips">${hits.map(([n]) => `<button data-topic="${esc(n)}">${esc(n)}</button>`).join("")}</div>` : `<p class="muted">No topic matches “${esc(S.topicQ)}”.</p>`;
    return;
  }
  if (S.topic) {
    const rows = ix.topics.filter(([n]) => n === S.topic);
    let html = `<button class="link-btn" data-topic-back>← Topics on ${esc(refLabel(vid(S.book, S.chapter, S.verse)))}</button><h2 class="topic-title">${esc(S.topic)}</h2>`;
    for (const [n, src, letters] of rows) {
      const d = await dataFile(topicsSet(), `t-${letters}.json.gz`).catch(() => ({}));
      if (stale()) return;
      const h = d[`${n}|${src}`];
      if (h) html += `<div class="topic-src">${esc((getLang() === "es" ? TOPIC_SRC_ES : TOPIC_SRC)[src] || src)}</div><div class="topic-body">${h}</div>`;
    }
    body.innerHTML = html;
    body.scrollTop = 0;
    return;
  }
  const id = vid(S.book, S.chapter, S.verse);
  const ts = await topicsFor(id);
  if (stale()) return;
  body.innerHTML = ts.length
    ? `<div class="muted" style="font-size:12px;margin-bottom:6px">Topics that cite ${esc(refLabel(id))}</div><div class="term-chips">${ts.map((n) => `<button data-topic="${esc(n)}">${esc(n)}</button>`).join("")}</div>`
    : `<p class="muted">No topic cites ${esc(refLabel(id))}. Search above.</p>`;
}

// ---- Illustrations tab: Spurgeon's illustrations on this verse
async function renderIllustrations(stale) {
  const head = $("#study-head"), body = $("#study-body");
  const id = vid(S.book, S.chapter, S.verse);
  head.innerHTML = `<h3>Illustrations · ${esc(refLabel(id))}</h3>`;
  body.innerHTML = '<p class="muted">Loading…</p>';
  let list = await illustrationsFor(id).catch(() => []);
  let near = false;
  if (!list.length) {
    // nothing on the verse: show the chapter's
    near = true;
    const ix = await dataIndex(illusSet());
    if (ix?.books?.includes(S.book)) {
      const d = await dataFile(illusSet(), `${pad2(S.book)}.json.gz`);
      const lo = vid(S.book, S.chapter, 0), hi = vid(S.book, S.chapter, 999);
      list = Object.entries(d).filter(([k]) => +k > lo && +k < hi).flatMap(([k, arr]) => arr.slice(0, 2).map(([title, point, text, source, titleEs]) => ({ title: getLang() === "es" && titleEs ? titleEs : title, point, text, source, at: +k }))).slice(0, 20);
    }
  }
  if (stale()) return;
  body.innerHTML = (list.length ? (near ? `<p class="approx">No illustration is tied to ${esc(refLabel(id))}; these are from ${esc(bookName(S.book))} ${S.chapter}.</p>` : "") +
    list.map((x) => `<article class="illus"><header><b>${esc(x.title)}</b>${x.at ? ` <a href="#" data-goto="${x.at}">${esc(refLabel(x.at))}</a>` : ""}</header>
      ${x.point ? `<p class="illus-point">${esc(x.point)}</p>` : ""}<blockquote>${esc(x.text)}</blockquote><small class="muted">${esc(x.source || "")}</small>
      <button class="link-btn" data-illus-sermon="${esc(JSON.stringify({ t: x.title, x: x.text, s: x.source }))}">＋ Add to sermon</button></article>`).join("")
    : `<p class="muted">No Spurgeon illustration on ${esc(bookName(S.book))} ${S.chapter}.</p>`) +
    `<p class="muted" style="font-size:12px;margin-top:14px">From C. H. Spurgeon's sermons (public domain), via the <a href="#" data-external="https://garridolecca.github.io/spurgeon-illustrations/">Spurgeon Illustration Bank</a>.</p>`;
  body.scrollTop = 0;
}

// ---- notes: light formatting, #tags, [[Rom 8:28]] links
function noteHtml(text) {
  let h = esc(text || "");
  h = h.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>");
  h = h.replace(/\[\[([^\]]+)\]\]/g, '<a href="#" data-reftext="$1">$1</a>');
  h = h.replace(/(^|\s)#([\p{L}\d_-]+)/gu, '$1<span class="tag" data-tag="$2">#$2</span>');
  h = h.replace(/^(?:[-•] .*(?:\n|$))+/gm, (blk) => `<ul>${blk.trim().split("\n").map((l) => `<li>${l.replace(/^[-•] /, "")}</li>`).join("")}</ul>`);
  return h.replace(/\n/g, "<br>");
}
const noteTags = (text) => [...(text || "").matchAll(/(?:^|\s)#([\p{L}\d_-]+)/gu)].map((m) => m[1].toLowerCase());

// ---- read aloud, verse by verse, highlighting the verse being read
const READ = { on: false };
const plainSegs = (segs) => (segs || []).map((s) => s.t).join("").replace(/¶\s?/g, "").replace(/\s+/g, " ").trim();
function readChapter(fromVerse = 1) {
  if (!window.speechSynthesis) return toast("Read aloud is not available on this device.");
  stopReading();
  const bible = S.info.bibles.find((b) => b.abbr === S.chapterData.bibles[0]);
  const lang = (bible?.lang || "en").startsWith("es") ? "es-ES" : "en-US";
  const rows = S.chapterData.rows.filter((r) => r.v >= fromVerse);
  READ.on = true;
  showReadBar();
  rows.forEach((r, i) => {
    const u = new SpeechSynthesisUtterance(plainSegs(r.texts[0]));
    u.lang = lang; u.rate = U.settings.readRate || 0.95;
    u.onstart = () => {
      $$("#bible-text .verse.reading").forEach((e) => e.classList.remove("reading"));
      const el = $(`#bible-text .verse[data-v="${r.v}"]`);
      if (el) { el.classList.add("reading"); el.scrollIntoView({ block: "center", behavior: "smooth" }); }
    };
    if (i === rows.length - 1) u.onend = () => { stopReading(); if (U.settings.readOn) nextChapterAndRead(); };
    speechSynthesis.speak(u);
  });
}
async function nextChapterAndRead() {
  const b = S.info.books[S.book - 1];
  if (S.chapter < b.chapters) await go(S.book, S.chapter + 1, 1); else if (S.book < 66) await go(S.book + 1, 1, 1); else return;
  readChapter(1);
}
// ---- narrated audio Bible: the World English Bible read by David Williams (public domain, archive.org),
// one file per chapter; the verse being read is estimated from the length of the WEB verses.
const AUDIO_BASE = "https://archive.org/download/whetstone-web-david-williams/";
const AUD = { el: null, marks: [], book: 0, chapter: 0 };
async function listenChapter() {
  stopReading();
  const b = S.info.books[S.book - 1];
  const url = `${AUDIO_BASE}${b.usfm}_${String(S.chapter).padStart(3, "0")}.mp3`;
  const web = await rpc("chapter", { bibles: ["WEB"], book: S.book, chapter: S.chapter }).catch(() => null);
  const lens = (web?.rows || []).map((r) => ({ v: r.v, n: plainSegs(r.texts[0]).length + 12 }));
  const total = lens.reduce((a, x) => a + x.n, 0) + 40; // the narrator announces the chapter first
  let acc = 40; AUD.marks = lens.map((x) => { const m = { v: x.v, at: acc / total }; acc += x.n; return m; });
  AUD.book = S.book; AUD.chapter = S.chapter;
  $("#audio-bar")?.remove();
  const bar = document.createElement("div");
  bar.id = "audio-bar";
  bar.innerHTML = `<span>🎧 ${esc(bookName(S.book))} ${S.chapter} <small>WEB · read by David Williams</small></span><audio controls autoplay preload="auto" src="${url}"></audio><label><input type="checkbox" data-audio-on ${U.settings.audioOn !== false ? "checked" : ""}/> Next chapter</label><button class="btn sm" data-audio-stop>Close</button>`;
  document.body.appendChild(bar);
  const a = AUD.el = bar.querySelector("audio");
  a.playbackRate = U.settings.audioRate || 1;
  a.ontimeupdate = () => {
    if (AUD.book !== S.book || AUD.chapter !== S.chapter || !a.duration) return;
    const f = a.currentTime / a.duration;
    const cur = [...AUD.marks].reverse().find((m) => m.at <= f);
    if (!cur) return;
    const el = $(`#bible-text .verse[data-v="${cur.v}"]`);
    if (el && !el.classList.contains("reading")) {
      $$("#bible-text .verse.reading").forEach((e) => e.classList.remove("reading"));
      el.classList.add("reading"); el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  };
  a.onended = async () => {
    $$("#bible-text .verse.reading").forEach((e) => e.classList.remove("reading"));
    if (U.settings.audioOn === false) return;
    const bk = S.info.books[S.book - 1];
    if (S.chapter < bk.chapters) await go(S.book, S.chapter + 1, 1); else if (S.book < 66) await go(S.book + 1, 1, 1); else return;
    listenChapter();
  };
  a.onerror = () => toast("The narration could not be loaded (it needs an internet connection).");
}
function stopListening() { AUD.el?.pause(); $("#audio-bar")?.remove(); $$("#bible-text .verse.reading").forEach((e) => e.classList.remove("reading")); }

function stopReading() {
  READ.on = false;
  try { speechSynthesis.cancel(); } catch {}
  $$("#bible-text .verse.reading").forEach((e) => e.classList.remove("reading"));
  $("#read-bar")?.remove();
}
function showReadBar() {
  $("#read-bar")?.remove();
  const bar = document.createElement("div");
  bar.id = "read-bar";
  bar.innerHTML = `<span>🔊 ${esc(bookName(S.book))} ${S.chapter}</span><label><input type="checkbox" data-read-on ${U.settings.readOn ? "checked" : ""}/> Keep reading</label>
    <select data-read-rate>${[0.8, 0.95, 1.1, 1.3].map((r) => `<option value="${r}" ${(U.settings.readRate || 0.95) == r ? "selected" : ""}>${r}×</option>`).join("")}</select><button class="btn sm" data-read-stop>Stop</button>`;
  document.body.appendChild(bar);
}

// ---- verse image card (share or save)
async function verseCard(id = vid(S.book, S.chapter, S.verse)) {
  const abbr = S.bibles[0];
  const [v] = await rpc("verses", { bible: abbr, refs: [id] });
  const text = (v?.text || "").replace(/\s+/g, " ").trim();
  const W = 1080, H = 1080, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const themes = [["#1e3a5f", "#3b6ea5"], ["#3a2f1f", "#9a5b13"], ["#14342b", "#2f7d5d"], ["#2d1b3d", "#6b3fa0"]];
  const [a, b2] = themes[id % themes.length];
  const grd = g.createLinearGradient(0, 0, W, H); grd.addColorStop(0, a); grd.addColorStop(1, b2);
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  g.fillStyle = "rgba(255,255,255,.08)"; g.font = "bold 420px Georgia, serif"; g.fillText("“", 40, 400);
  g.fillStyle = "#fff"; g.textAlign = "center";
  let size = 64, lines;
  const wrap = (sz) => {
    g.font = `${sz}px Georgia, 'Times New Roman', serif`;
    const out = [], words = text.split(" "); let line = "";
    for (const w of words) { const t2 = line ? line + " " + w : w; if (g.measureText(t2).width > W - 180) { out.push(line); line = w; } else line = t2; }
    if (line) out.push(line);
    return out;
  };
  do { lines = wrap(size); size -= 4; } while (lines.length * size * 1.35 > H - 360 && size > 28);
  size += 4;
  const lh = size * 1.35, top = (H - lines.length * lh) / 2 - 20;
  lines.forEach((l, i) => g.fillText(l, W / 2, top + i * lh + size));
  g.font = "600 40px system-ui, sans-serif"; g.fillStyle = "rgba(255,255,255,.92)";
  g.fillText(`${refLabel(id)} · ${abbr}`, W / 2, H - 150);
  g.font = "28px system-ui, sans-serif"; g.fillStyle = "rgba(255,255,255,.55)";
  g.fillText("Rust-Sword", W / 2, H - 90);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const name = `${refLabel(id).replace(/[^\w]+/g, "-")}.png`;
  const file = new File([blob], name, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], text: `${refLabel(id)}` }); return; } catch (e) { if (e.name === "AbortError") return; } }
  downloadBlob(blob, name);
  toast("Image saved.");
}
function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---- presentation mode: big verse text for church or class (← → to move, Esc to leave)
async function present(id = vid(S.book, S.chapter, S.verse)) {
  let el = $("#present");
  if (!el) {
    el = document.createElement("div"); el.id = "present";
    el.innerHTML = `<div class="pr-text" id="pr-text"></div><div class="pr-ref" id="pr-ref"></div><div class="pr-help">← → verse · Esc to close</div>`;
    document.body.appendChild(el);
    el.addEventListener("click", (e) => { if (e.target === el) closePresent(); });
  }
  PRESENT.id = id;
  const [v] = await rpc("verses", { bible: S.bibles[0], refs: [id] });
  $("#pr-text").textContent = (v?.text || "").replace(/\s+/g, " ").trim();
  $("#pr-ref").textContent = `${refLabel(id)} · ${S.bibles[0]}`;
  const len = $("#pr-text").textContent.length;
  $("#pr-text").style.fontSize = `clamp(22px, ${len > 300 ? 3.4 : len > 160 ? 4.4 : 5.6}vw, 88px)`;
  el.hidden = false;
  try { if (!document.fullscreenElement) await el.requestFullscreen?.(); } catch {}
}
const PRESENT = { id: 0 };
function closePresent() { $("#present")?.setAttribute("hidden", ""); try { if (document.fullscreenElement) document.exitFullscreen(); } catch {} }
async function presentStep(d) {
  const b = bookOf(PRESENT.id), c = chapOf(PRESENT.id), v = verseOf(PRESENT.id) + d;
  const counts = S.chapterData && S.chapterData.rows && chapOf(PRESENT.id) === S.chapter && bookOf(PRESENT.id) === S.book ? S.chapterData.rows.length : 176;
  if (v < 1 || v > counts) return;
  present(vid(b, c, v));
}

// ---- sermon / lesson builder
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function curSermon(create = true) {
  U.sermons ||= [];
  let s = U.sermons.find((x) => x.id === U.settings.sermon);
  if (!s && create) {
    s = U.sermons[0] || { id: newId(), title: "New sermon", items: [], updated: Date.now() };
    if (!U.sermons.includes(s)) U.sermons.push(s);
    U.settings.sermon = s.id;
  }
  return s;
}
async function addToSermon(item, quiet) {
  const s = curSermon();
  s.items.push({ id: newId(), ...item });
  s.updated = Date.now();
  persist();
  if (!quiet) toast(`Added to “${s.title}”.`, { label: "Open", run: () => { S.drawer = null; openDrawer("sermon"); } });
  if (S.drawer === "sermon") renderSermon($("#drawer-body"));
}
async function addVerseToSermon(id) {
  const [v] = await rpc("verses", { bible: S.bibles[0], refs: [id] });
  addToSermon({ type: "verse", ref: id, text: (v?.text || "").trim(), bible: S.bibles[0] });
}
const SERMON_TYPES = { heading: "Point", verse: "Scripture", quote: "Quote", note: "Note", illus: "Illustration" };
/** Gather study material on one verse into the sermon: the verse, key words (lexicon), cross references,
    what the commentators say (first paragraph of each), and illustrations. Everything stays editable. */
async function researchVerseToSermon(id) {
  toast(getLang() === "es" ? "Reuniendo el material…" : "Gathering the material…");
  const es = getLang() === "es";
  const b = bookOf(id), c = chapOf(id), v = verseOf(id);
  const items = [{ type: "heading", text: `${es ? "Estudio" : "Study"}: ${refLabel(id)}` }];
  const [verse] = await rpc("verses", { bible: S.bibles[0], refs: [id] }).catch(() => []);
  items.push({ type: "verse", ref: id, text: (verse?.text || "").trim(), bible: S.bibles[0] });
  // key words: the Strong's-tagged words of the verse (KJV), rarest first
  try {
    const ch = await rpc("chapter", { bibles: ["KJV"], book: b, chapter: c });
    const row = ch.rows.find((r) => r.v === v);
    const nums = [...new Set((row?.texts[0] || []).filter((x) => x.s).map((x) => x.s))];
    const entries = [];
    for (const n of nums) {
      const d = await rpc("strongs", { num: n }).catch(() => null);
      if (!d?.entry) continue;
      const esE = es ? await strongsEs(d.num).catch(() => null) : null;
      entries.push({ n: d.num, uses: d.verses, e: { ...d.entry, ...(esE || {}) }, word: row.texts[0].find((x) => x.s === n)?.t.trim() });
    }
    entries.sort((x, y) => x.uses - y.uses);
    const key = entries.filter((x) => !/^(the|and|of|that|for|a|in|to|is|be|was|he|it)$/i.test(x.word || "")).slice(0, 4);
    if (key.length) items.push({ type: "note", text: (es ? "Palabras clave:\n" : "Key words:\n") + key.map((x) => `• ${x.word} — ${x.e.lemma} (${x.e.xlit}, ${x.n}): ${String(x.e.def || "").trim()}`).join("\n") });
  } catch {}
  // cross references
  const xr = await rpc("xrefs", { id, bible: S.bibles[0] }).catch(() => null);
  if (xr?.items?.length) items.push({ type: "note", text: (es ? "Referencias cruzadas: " : "Cross references: ") + xr.items.slice(0, 8).map((x) => x.label).join("; ") });
  // commentators: the section on this verse, first paragraph, from each commentary in the interface language
  const comms = S.info.commentaries.filter((m) => inLang(m) && shelfOf(m) === "commentary").slice(0, 6);
  for (const m of comms) {
    const r = await rpc("commentary", { abbr: m.abbr, book: b, chapter: c, verse: v, filter: "verse" }).catch(() => null);
    const sec = r?.items?.find((x) => x.focus) || r?.items?.[0];
    if (!sec?.html) continue;
    const text = sec.html.split(/<\/p>/i).map((p) => p.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim()).find((p) => p.length > 60);
    if (text) items.push({ type: "quote", text: text.length > 700 ? text.slice(0, text.lastIndexOf(" ", 680)) + "…" : text, src: `${m.author ? m.author + ", " : ""}${m.name} · ${sec.label || refLabel(id)}`, ref: id });
  }
  // illustrations (English collection)
  for (const x of (await illustrationsFor(id).catch(() => [])).slice(0, 2)) items.push({ type: "illus", text: `${x.title}: ${x.text}`, src: x.source, ref: id });
  const sr = curSermon();
  for (const it of items) sr.items.push({ id: newId(), ...it });
  sr.updated = Date.now();
  persist();
  toast(es ? `Se añadieron ${items.length} elementos a “${sr.title}”.` : `Added ${items.length} items to “${sr.title}”.`, { label: es ? "Abrir" : "Open", run: () => { S.drawer = null; openDrawer("sermon"); } });
  if (S.drawer === "sermon") renderSermon($("#drawer-body"));
}
function renderSermon(body) {
  const s = curSermon();
  body.innerHTML = `<div class="sermon-top">
      <select data-sermon-pick>${U.sermons.map((x) => `<option value="${x.id}" ${x.id === s.id ? "selected" : ""}>${esc(x.title)}</option>`).join("")}<option value="__new">＋ New sermon…</option></select>
      <input class="field" data-sermon-title value="${esc(s.title)}" placeholder="Title" />
    </div>
    <div class="sermon-items">${s.items.map((it, i) => `<div class="sermon-item t-${it.type}" data-si="${it.id}">
      <div class="si-head"><span class="si-type">${esc(SERMON_TYPES[it.type] || it.type)}</span>${it.ref ? `<a href="#" data-goto="${it.ref}">${esc(refLabel(it.ref))}</a>` : ""}
        <span class="si-btns"><button data-si-move="-1" ${i ? "" : "disabled"} title="Move up">↑</button><button data-si-move="1" ${i < s.items.length - 1 ? "" : "disabled"} title="Move down">↓</button><button data-si-del title="Remove">✕</button></span></div>
      <textarea data-si-text rows="${it.type === "heading" ? 1 : 3}">${esc(it.text || "")}</textarea>${it.src ? `<small class="muted">${esc(it.src)}</small>` : ""}</div>`).join("") || '<p class="muted">Empty. Add points and notes below, or use “＋ Sermon” on a verse, a commentary selection or an illustration.</p>'}</div>
    <div class="sermon-add"><button class="btn ghost sm" data-si-add="heading">＋ Point</button><button class="btn ghost sm" data-si-add="verse">＋ This verse</button><button class="btn ghost sm" data-si-research title="The verse, key words, cross references, commentators and illustrations">＋ Research this verse</button><button class="btn ghost sm" data-si-add="note">＋ Note</button></div>
    <div class="sermon-actions"><button class="btn" data-sermon-export>Export to Word</button><button class="btn ghost" data-sermon-slides>Slides (PowerPoint)</button><button class="btn ghost" data-sermon-share>Share link</button><button class="btn ghost" data-sermon-copy>Copy text</button>${U.sermons.length > 1 ? `<button class="btn ghost" data-sermon-delete>Delete</button>` : ""}</div>`;
}
function sermonHtml(s) {
  const p = (t) => esc(t || "").replace(/\n/g, "<br>");
  let n = 0;
  const body = s.items.map((it) => {
    if (it.type === "heading") return `<h2>${p(it.text)}</h2>`;
    if (it.type === "verse") return `<p style="margin-left:24px"><b>${esc(refLabel(it.ref))}</b> (${esc(it.bible || "")}) — ${p(it.text)}</p>`;
    if (it.type === "quote" || it.type === "illus") { n++; return `<blockquote style="margin-left:24px;font-style:italic">${p(it.text)}<sup>${n}</sup></blockquote>`; }
    return `<p>${p(it.text)}</p>`;
  }).join("\n");
  const notes = s.items.filter((it) => it.type === "quote" || it.type === "illus").map((it, i) => `<p style="font-size:10pt">${i + 1}. ${esc(it.src || "")}</p>`).join("");
  return `<html><head><meta charset="utf-8"><title>${esc(s.title)}</title></head><body style="font-family:Georgia,serif;font-size:12pt"><h1>${esc(s.title)}</h1>${body}${notes ? `<hr><h3>Notes</h3>${notes}` : ""}</body></html>`;
}
// ---- sermon -> PowerPoint slides (PptxGenJS, loaded on first use): one slide per heading, verse and quote
let pptxLib = null;
const loadPptx = () => (pptxLib ||= new Promise((res, rej) => { if (window.PptxGenJS) return res(window.PptxGenJS); const sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js"; sc.onload = () => res(window.PptxGenJS); sc.onerror = () => { pptxLib = null; rej(new Error("Slides need an internet connection the first time.")); }; document.head.appendChild(sc); }));
async function sermonSlides(sr) {
  toast("Making the slides…");
  const P = await loadPptx();
  const pptx = new P();
  pptx.layout = "LAYOUT_WIDE"; pptx.title = sr.title;
  const BG = "1B2230", FG = "FFFFFF", ACC = "E7C46A";
  pptx.defineSlideMaster({ title: "RS", background: { color: BG }, objects: [{ text: { text: sr.title, options: { x: 0.5, y: 7.0, w: 9, h: 0.35, fontSize: 11, color: "8A93A6", fontFace: "Georgia" } } }] });
  const fit = (t, big, small) => (t.length > 420 ? small - 4 : t.length > 220 ? small : big);
  const title = pptx.addSlide({ masterName: "RS" });
  title.addText(sr.title, { x: 0.7, y: 2.4, w: 11.9, h: 1.6, fontSize: 48, bold: true, color: FG, fontFace: "Georgia", align: "center" });
  const firstVerse = sr.items.find((it) => it.type === "verse");
  if (firstVerse) title.addText(refLabel(firstVerse.ref), { x: 0.7, y: 4.1, w: 11.9, h: 0.6, fontSize: 24, color: ACC, align: "center", fontFace: "Georgia" });
  let point = 0;
  for (const it of sr.items) {
    const t = String(it.text || "").trim();
    if (!t) continue;
    const sl = pptx.addSlide({ masterName: "RS" });
    if (it.type === "heading") {
      point++;
      sl.addText(String(point), { x: 0.7, y: 2.1, w: 11.9, h: 1, fontSize: 28, color: ACC, align: "center", fontFace: "Georgia" });
      sl.addText(t, { x: 0.7, y: 3.0, w: 11.9, h: 1.8, fontSize: 40, bold: true, color: FG, align: "center", fontFace: "Georgia" });
    } else if (it.type === "verse") {
      sl.addText(t, { x: 0.8, y: 0.8, w: 11.7, h: 5.0, fontSize: fit(t, 36, 28), color: FG, fontFace: "Georgia", valign: "middle", align: "center" });
      sl.addText(`${refLabel(it.ref)}${it.bible ? " (" + it.bible + ")" : ""}`, { x: 0.8, y: 5.9, w: 11.7, h: 0.6, fontSize: 22, color: ACC, align: "center", fontFace: "Georgia" });
    } else if (it.type === "quote" || it.type === "illus") {
      sl.addText(`“${t}”`, { x: 0.9, y: 0.8, w: 11.5, h: 5.0, fontSize: fit(t, 30, 24), italic: true, color: FG, fontFace: "Georgia", valign: "middle" });
      if (it.src) sl.addText(`— ${it.src}`, { x: 0.9, y: 5.9, w: 11.5, h: 0.6, fontSize: 16, color: ACC, align: "right" });
    } else {
      sl.addText(t, { x: 0.9, y: 0.8, w: 11.5, h: 5.6, fontSize: fit(t, 30, 24), color: FG, valign: "middle" });
    }
  }
  const blob = await pptx.write({ outputType: "blob" });
  downloadBlob(blob, `${sr.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Sermon"}.pptx`);
  toast("Slides saved: open them in PowerPoint, Keynote or Google Slides.");
}

// ---- share a sermon or notes as a link: the content travels compressed in the link itself
// (#share=… after the "#", which browsers never send to a server), so nothing is uploaded.
async function packShare(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  const cs = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const buf = new Uint8Array(await new Response(cs).arrayBuffer());
  let bin = ""; for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function unpackShare(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const buf = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const ds = new Blob([buf]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(ds).text());
}
async function shareLink(obj, what) {
  const link = `${WEB_APP}#share=${await packShare(obj)}`;
  if (link.length > 60000) return toast("This is too long to share as a link. Export it to Word instead.");
  if (navigator.share && isPhone()) { try { await navigator.share({ title: obj.title || "Rust-Sword", url: link }); return; } catch {} }
  await navigator.clipboard?.writeText(link);
  toast(`Link to ${what} copied. Anyone who opens it can read it and save a copy; nothing is uploaded.`);
}
async function notesShareObj() {
  const ids = Object.keys(U.notes || {}).filter((id) => U.notes[id]?.text && (!S.noteTag || noteTags(U.notes[id].text).includes(S.noteTag))).map(Number).sort((a, b) => a - b);
  return { kind: "notes", title: `Notes${S.noteTag ? " #" + S.noteTag : ""}`, notes: ids.map((id) => [id, U.notes[id].text]) };
}
async function openShared(hash) {
  try {
    const d = await unpackShare(hash);
    const body = d.kind === "sermon" ? sermonHtml(d.sermon).replace(/^.*<body[^>]*>|<\/body>.*$/gs, "")
      : `<h1>${esc(d.title)}</h1>${d.notes.map(([id, t]) => `<p><a data-goto="${id}"><b>${esc(refLabel(id))}</b></a><br>${esc(t).replace(/\n/g, "<br>")}</p>`).join("")}`;
    document.body.insertAdjacentHTML("beforeend", `<div class="shared-view"><div class="shared-card"><div class="shared-bar"><b>Shared with you</b><span class="grow"></span><button class="btn" data-shared-save>Save a copy</button><button class="btn ghost" data-shared-close>Close</button></div><div class="shared-body">${body}</div></div></div>`);
    SHARED = d;
  } catch { toast("This shared link is damaged or incomplete."); }
}
let SHARED = null;

const sermonText = (s) => [s.title, "", ...s.items.map((it) => it.type === "heading" ? `\n${it.text}` : it.type === "verse" ? `  ${refLabel(it.ref)} — ${it.text}` : (it.type === "quote" || it.type === "illus") ? `  “${it.text}” (${it.src || ""})` : it.text)].join("\n");

// ---- prayer list
function renderPrayer(body) {
  U.prayers ||= [];
  const open = U.prayers.filter((p) => !p.answered), done = U.prayers.filter((p) => p.answered);
  const row = (p) => `<div class="list-item prayer${p.answered ? " answered" : ""}"><input type="checkbox" data-pray-done="${p.id}" ${p.answered ? "checked" : ""} title="Answered"/>
    <div class="grow"><p>${noteHtml(p.text)}</p><small class="muted">${new Date(p.added).toLocaleDateString()}${p.ref ? ` · <a href="#" data-goto="${p.ref}">${esc(refLabel(p.ref))}</a>` : ""}${p.answered ? ` · answered ${new Date(p.answered).toLocaleDateString()}` : ""}</small></div>
    <button class="icon-btn sm" data-pray-del="${p.id}" title="Delete"><svg><use href="#i-trash"/></svg></button></div>`;
  body.innerHTML = `<form id="pray-form"><textarea class="field" id="pray-text" rows="2" placeholder="Prayer request…"></textarea>
      <label style="font-size:12.5px"><input type="checkbox" id="pray-ref" checked/> Link to ${esc(refLabel(vid(S.book, S.chapter, S.verse)))}</label>
      <button class="btn" style="width:100%;justify-content:center;margin-top:6px">Add</button></form>
    <div class="res-type">Praying (${open.length})</div>${open.map(row).join("") || '<p class="muted">Nothing here yet.</p>'}
    ${done.length ? `<div class="res-type">Answered (${done.length})</div>${done.map(row).join("")}` : ""}`;
}

// ---- reading plans
const PLANS = {
  year: { name: "Whole Bible in a year", days: 365, chapters: () => allChapters() },
  two: { name: "Whole Bible in two years", days: 730, chapters: () => allChapters() },
  nt90: { name: "New Testament in 90 days", days: 90, chapters: () => allChapters().filter(([b]) => b >= 40) },
  gospels: { name: "The Gospels in 30 days", days: 30, chapters: () => allChapters().filter(([b]) => b >= 40 && b <= 43) },
  pp: { name: "Psalms & Proverbs monthly", days: 31, custom: () => Array.from({ length: 31 }, (_, d) => [...Array.from({ length: 5 }, (_, k) => [19, d * 5 + k + 1]).filter(([, c]) => c <= 150), [20, d + 1]]) },
  chrono: { name: "Chronological Bible in a year", days: 365, chapters: () => chronoChapters() },
  otnt: { name: "Old and New Testament together (a year)", days: 365, custom: () => zipDays([allChapters().filter(([b]) => b < 40 && b !== 19), allChapters().filter(([b]) => b >= 40), allChapters().filter(([b]) => b === 19)], 365) },
  ot: { name: "Old Testament in a year", days: 365, chapters: () => allChapters().filter(([b]) => b < 40) },
  wisdom: { name: "Psalms and wisdom books in 60 days", days: 60, chapters: () => allChapters().filter(([b]) => b >= 18 && b <= 22) },
  paul: { name: "Paul's letters in 30 days", days: 30, chapters: () => allChapters().filter(([b]) => b >= 45 && b <= 57) },
};
/** Several streams read side by side: each spread evenly over the days. */
function zipDays(streams, n) {
  return Array.from({ length: n }, (_, d) => streams.flatMap((chs) => chs.slice(Math.round((d * chs.length) / n), Math.round(((d + 1) * chs.length) / n))));
}
/** The Bible in the order its events happened (by book and section; a common reading order, not a scholarly date list). */
function chronoChapters() {
  const r = (b, a, z) => Array.from({ length: z - a + 1 }, (_, k) => [b, a + k]);
  const whole = (b) => r(b, 1, S.info.books[b - 1].chapters);
  return [
    ...r(1, 1, 11), ...whole(18), ...r(1, 12, 50), ...whole(2), ...whole(3), ...whole(4), ...whole(5), ...r(19, 90, 90), ...whole(6), ...whole(7), ...whole(8),
    ...r(9, 1, 31), ...r(13, 1, 10), ...whole(10), ...r(19, 1, 41), ...r(13, 11, 29), ...r(19, 42, 89), ...r(19, 91, 150),
    ...r(11, 1, 4), ...whole(20), ...whole(21), ...whole(22), ...r(11, 5, 22), ...r(14, 1, 9), ...whole(29), ...whole(30), ...whole(32), ...whole(28), ...whole(23),
    ...whole(33), ...whole(36), ...whole(34), ...whole(35), ...r(12, 1, 25), ...r(14, 10, 36), ...whole(24), ...whole(25), ...whole(31), ...whole(26), ...whole(27),
    ...r(15, 1, 6), ...whole(37), ...whole(38), ...r(15, 7, 10), ...whole(17), ...whole(16), ...whole(39),
    ...whole(40), ...whole(41), ...whole(42), ...whole(43), ...r(44, 1, 14), ...whole(59), ...r(44, 15, 18), ...whole(48), ...whole(52), ...whole(53),
    ...r(44, 19, 20), ...whole(46), ...whole(47), ...whole(45), ...r(44, 21, 28), ...whole(49), ...whole(51), ...whole(57), ...whole(50),
    ...whole(54), ...whole(56), ...whole(60), ...whole(61), ...whole(55), ...whole(58), ...whole(65), ...whole(62), ...whole(63), ...whole(64), ...whole(66),
  ];
}
function allChapters() { const chs = []; for (const b of S.info.books) for (let c = 1; c <= b.chapters; c++) chs.push([b.id, c]); return chs; }

// ---- command palette (Ctrl+K) and shortcuts (?)
const COMMANDS = () => [
  ["This verse: study everything on it", () => setStudyTab("verse")],
  ["Commentary", () => setStudyTab("commentary")], ["Works & sermons", () => setStudyTab("works")],
  ["Topics", () => setStudyTab("topics")], ["Illustrations", () => setStudyTab("illus")],
  ["Cross references", () => setStudyTab("xrefs")], ["Hymns", () => setStudyTab("hymns")], ["Lexicon", () => setStudyTab("lexicon")],
  ["Compare translations", () => setStudyTab("compare")], ["Note on this verse", () => setStudyTab("notes")],
  ["Interlinear: Hebrew / Greek under each verse (on / off)", () => toggleInterlinear()],
  ["Reverse interlinear: original word under each English word (KJV)", () => { U.settings.layout = U.settings.layout === "reverse" ? "paragraph" : "reverse"; persist(); renderChapter().then(() => selectVerse(S.verse)); }],
  ["Read this chapter aloud", () => readChapter(1)], ["Listen: narrated audio Bible (this chapter)", () => listenChapter()], ["Stop reading", stopReading],
  ["Present this verse full screen", () => present()], ["Share this verse as an image", () => verseCard()],
  ["Add this verse to my sermon", () => addVerseToSermon(vid(S.book, S.chapter, S.verse))],
  ["Research this verse into my sermon (key words, cross references, commentators, illustrations)", () => researchVerseToSermon(vid(S.book, S.chapter, S.verse))],
  ["Creeds, confessions & catechisms", () => { Object.assign(CONF, { doc: null, unit: null, verse: null }); openDrawerFresh("confessions"); }],
  ["Scripture memory (flashcards)", () => openDrawerFresh("memory")], ["Family devotions", () => openDrawerFresh("family")],
  ["Open sermon builder", () => openDrawerFresh("sermon")], ["Live: share the verse with the congregation", () => openDrawerFresh("live")], ["Prayer list", () => openDrawerFresh("prayer")],
  ["Search", () => openDrawerFresh("search")], ["Search by meaning", () => { S.search.mode = "meaning"; openDrawerFresh("search"); }],
  ["Search commentaries & works", () => { S.search.mode = "works"; openDrawerFresh("search"); }],
  ["Ask the library a question", () => { S.search.mode = "ask"; openDrawerFresh("search"); }],
  ["Library", () => openDrawerFresh("library")], ["Notes & highlights", () => openDrawerFresh("notes")], ["Today & reading plans", () => openDrawerFresh("plan")],
  ["Settings", () => openDrawerFresh("settings")],
  ["Theme: light", () => setSetting("theme", "light")], ["Theme: sepia", () => setSetting("theme", "sepia")], ["Theme: dark", () => setSetting("theme", "dark")], ["Theme: high contrast", () => setSetting("theme", "contrast")],
  ["Keyboard shortcuts", showShortcuts],
];
function openDrawerFresh(name) { S.drawer = null; openDrawer(name); }
function setStudyTab(tab) { S.tab = tab; persist(); if (isPhone()) setMobileView("study"); renderStudy(); }
function setSetting(k, v) { U.settings[k] = v; persist(); applySettings(); }
function openPalette() {
  let el = $("#palette");
  if (!el) {
    el = document.createElement("div"); el.id = "palette";
    el.innerHTML = `<div class="pal-box"><input id="pal-q" placeholder="Type a passage (Rom 8:28), a command, or words to search…" autocomplete="off"/><div id="pal-list"></div></div>`;
    document.body.appendChild(el);
    el.addEventListener("click", (e) => { if (e.target === el) closePalette(); const it = e.target.closest("[data-pal]"); if (it) runPalette(+it.dataset.pal); });
    $("#pal-q").addEventListener("input", updatePalette);
    $("#pal-q").addEventListener("keydown", (e) => {
      const n = PAL.items.length;
      if (e.key === "ArrowDown") { PAL.i = (PAL.i + 1) % n; drawPalette(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { PAL.i = (PAL.i - 1 + n) % n; drawPalette(); e.preventDefault(); }
      else if (e.key === "Enter") { runPalette(PAL.i); e.preventDefault(); }
      else if (e.key === "Escape") closePalette();
    });
  }
  el.hidden = false; $("#pal-q").value = ""; updatePalette(); $("#pal-q").focus();
}
const PAL = { items: [], i: 0 };
function closePalette() { $("#palette")?.setAttribute("hidden", ""); }
async function updatePalette() {
  const q = $("#pal-q").value.trim();
  const ql = q.toLowerCase();
  const items = [];
  if (q) {
    const r = await rpc("parse", { text: q }).catch(() => null);
    if (r?.book) items.push([`Go to ${bookName(r.book)} ${r.chapter}${r.verse ? ":" + r.verse : ""}`, () => go(r.book, r.chapter, r.verse || 1)]);
  }
  const t2 = (s) => t(s).toLowerCase();
  for (const [label, run] of COMMANDS()) if (!ql || label.toLowerCase().includes(ql) || t2(label).includes(ql)) items.push([label, run]);
  if (q) {
    items.push([`Search the Bible for “${q}”`, () => { Object.assign(S.search, { query: q, mode: "all" }); openDrawerFresh("search"); runSearch(); }]);
    items.push([`Search by meaning: “${q}”`, () => { Object.assign(S.search, { query: q, mode: "meaning" }); openDrawerFresh("search"); runSearch(); }]);
  }
  PAL.items = items.slice(0, 12); PAL.i = 0; drawPalette();
}
function drawPalette() { $("#pal-list").innerHTML = PAL.items.map(([l], i) => `<button data-pal="${i}" class="${i === PAL.i ? "on" : ""}">${esc(t(l))}</button>`).join(""); }
function runPalette(i) { const it = PAL.items[i]; closePalette(); it?.[1](); }
function showShortcuts() {
  const rows = [["Ctrl+K", "Command palette: go to a passage, open anything"], ["Ctrl+Shift+F", "Search"], ["← →", "Previous / next chapter"], ["↑ ↓", "Previous / next verse"],
    ["V", "This verse"], ["C", "Commentary"], ["T", "Topics"], ["R", "Read aloud / stop"], ["P", "Present the verse"], ["S", "Add the verse to your sermon"], ["I", "Interlinear on / off"], ["?", "This list"]];
  toast(rows.map(([k, v]) => `${k} — ${v}`).join(" · "));
}

// ---- offline: keep every file of a module on this device (web, phone)
async function keepOffline(abbr, btn) {
  const m = (U.modules || []).find((x) => x.abbr === abbr);
  if (!m) return;
  let done = 0;
  for (const b of m.books) {
    try { await fetchModuleFile(m.abbr, `${pad2(b)}.json`); } catch {}
    if (btn) btn.textContent = `${++done}/${m.books.length}…`;
  }
  m.offline = true; persist();
  if (btn) btn.textContent = "✓ Offline";
  return true;
}

// ---- offline pack: every shared data set + every installed module, for church or travel without internet
// approximate download sizes (MB), so the reader can leave out the big ones
const DICT_MB = { EBD: 3.3, SBD: 3.3, ISBE: 26, HBN: 0.1, ATS: 1.9, W1828: 17, "EBD-ES": 3.5 };
/** The offline chooser: pick what to keep on this device, then download it. */
function offlineChooser(btn) {
  const box = $("#offline-choose");
  if (!box) return offlinePack(btn);
  if (box.innerHTML) { box.innerHTML = ""; return; }
  const es = getLang() === "es";
  const dicts = (S.info.dictionaries || []).filter(inLang);
  const opt = (key, label, mb, on = true) => `<label class="off-opt"><input type="checkbox" data-off="${esc(key)}" ${on ? "checked" : ""}> ${label}${mb ? ` <small class="muted">about ${mb} MB</small>` : ""}</label>`;
  box.innerHTML = `<div class="res-card off-choose">
    ${opt("study", es ? "Interlineal, estudio de palabras, léxicos, confesiones, temas, ilustraciones y mapas" : "Interlinear, word study, lexicons, confessions, topics, illustrations and maps", 30)}
    ${opt("meaning", es ? "Buscar por significado" : "Search by meaning", 40)}
    ${es ? "" : opt("books", "The full text of the history & classics books (Library → Books)", 15, false)}
    ${dicts.map((d) => opt("dict:" + d.abbr, esc(d.name), DICT_MB[d.abbr], (DICT_MB[d.abbr] || 0) < 10)).join("")}
    ${(U.modules || []).length ? opt("modules", `${es ? "Tus módulos instalados" : "Your installed modules"} (${U.modules.length})`, Math.round((U.modules || []).reduce((a, m) => a + (m.size || 0), 0) / 1e6) || "") : ""}
    <button class="btn" data-offline-go style="margin-top:8px">${es ? "Descargar lo seleccionado" : "Download selected"}</button></div>`;
}
async function offlinePack(btn, sel) {
  sel ||= new Set(["study", "meaning", "modules", ...(S.info.dictionaries || []).map((d) => "dict:" + d.abbr)]);
  const say = (t) => { if (btn) btn.textContent = t; };
  const jobs = [];
  const add = (name, files) => files.forEach((f) => jobs.push([name, f]));
  const ix = {};
  for (const n of ["interlinear", "confessions", "geo", "lexicons", "books"]) ix[n] = await dataIndex(n);
  ix.illus = await dataIndex(illusSet());
  ix.topics = await dataIndex(topicsSet());
  if (sel.has("study")) {
    if (ix.lexicons) add("lexicons", [...(ix.lexicons.files || []), ...(getLang() === "es" ? [ix.lexicons.es?.file, ix.lexicons.hymns_es?.file].filter(Boolean) : [])]);
    if (ix.books) add("books", ix.books.books.map((b) => `v-${pad2(b)}.json.gz`));
    if (ix.interlinear) add("interlinear", [...Array.from({ length: 66 }, (_, i) => `${pad2(i + 1)}.json.gz`), ...(ix.interlinear.wsFiles || [])]);
    if (ix.confessions) add("confessions", [...ix.confessions.docs.filter(inLang).map((d) => `${d.id}.json`), ...ix.confessions.books.map((b) => `v-${pad2(b)}.json.gz`)]);
    if (ix.topics) add(topicsSet(), [...new Set(ix.topics.topics.map((t) => `t-${t[2]}.json.gz`)), ...Array.from({ length: 66 }, (_, i) => `v-${pad2(i + 1)}.json.gz`)]);
    if (ix.illus) add(illusSet(), ix.illus.books.map((b) => `${pad2(b)}.json.gz`));
    if (ix.geo) add("geo", ["places.json", "events.json", ...ix.geo.books.map((b) => `v-${pad2(b)}.json.gz`)]);
  }
  if (sel.has("books")) {
    for (const d of (ix.books?.docs || []).filter(inLang)) {
      try {
        const meta = await fetchJsonCached(await bookUrl(d.id, `meta.json`));
        add("url", await Promise.all(Array.from({ length: Math.ceil(meta.pages.length / (meta.chunk || 4)) }, (_, k) => bookUrl(d.id, `${String(k).padStart(4, "0")}.json.gz`)))); // the reader's own URLs
      } catch {}
    }
  }
  let done = 0, failed = 0;
  const total = jobs.length;
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < jobs.length) {
      const [n, f] = jobs[i++];
      try { await (n === "url" ? fetchJsonCached(f, { gz: true }) : dataFile(n, f)); } catch { failed++; }
      if (++done % 10 === 0) say(`Study data ${done}/${total}…`);
    }
  }));
  if (sel.has("meaning")) { say("Search by meaning…"); try { await semanticReady(); } catch { failed++; } }
  say("Dictionaries…");
  for (const d of S.info.dictionaries || []) if (sel.has("dict:" + d.abbr)) { try { await rpc("dictionary_terms", { abbr: d.abbr, q: "a" }); } catch {} }
  if (sel.has("modules")) for (const m of U.modules || []) { say(`Downloading ${m.short || m.abbr}…`); try { await keepOffline(m.abbr); } catch { failed++; } }
  say(failed ? `✓ Done (${failed} files could not be fetched)` : "✓ Everything is available offline");
  toast("Offline pack ready. The narrated audio Bible still streams from the internet.");
}

// ---- Map & timeline: OpenBible.info places + Theographic dated events
const ERAS_TL = [[-4004, "Creation"], [-2100, "Patriarchs"], [-1450, "Exodus"], [-1400, "Judges"], [-1050, "Kingdom"], [-930, "Divided kingdom"], [-586, "Exile"], [-538, "Return"], [-400, "Between the Testaments"], [-5, "Christ"], [30, "Church"], [100, ""]];
let LEAFLET = null;
function loadLeaflet() {
  LEAFLET ||= new Promise((res, rej) => {
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"; document.head.appendChild(css);
    const sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
    sc.onload = () => res(window.L); sc.onerror = () => { LEAFLET = null; rej(new Error("The map needs an internet connection.")); };
    document.head.appendChild(sc);
  });
  return LEAFLET;
}
const yearLabel = (y) => (y < 0 ? `${-y} BC` : `AD ${y}`);
async function renderMap(stale) {
  const head = $("#study-head"), body = $("#study-body");
  const id = vid(S.book, S.chapter, S.verse);
  head.innerHTML = `<h3>Map &amp; timeline · ${esc(bookName(S.book))} ${S.chapter}</h3>`;
  body.innerHTML = `<div id="bible-map"></div><div id="map-list" class="muted" style="font-size:12.5px;margin:6px 0 14px">Loading places…</div><div id="timeline"></div>
    <p class="muted" style="font-size:11.5px;margin-top:12px">Places: OpenBible.info Bible Geocoding Data (CC-BY 4.0). Events and dates: Theographic Bible Metadata (CC-BY-SA 4.0); dates are approximate. Map © OpenStreetMap contributors.</p>`;
  let places, perVerse = {}, events;
  try {
    [places, events] = await Promise.all([dataFile("geo", "places.json"), dataFile("geo", "events.json")]);
    perVerse = await dataFile("geo", `v-${pad2(S.book)}.json.gz`).catch(() => ({}));
  } catch (e) { body.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  if (stale()) return;
  // places in this chapter (the selected verse's first)
  const lo = vid(S.book, S.chapter, 0), hi = vid(S.book, S.chapter, 999);
  const inCh = new Map();
  for (const [k, ids] of Object.entries(perVerse)) if (+k > lo && +k < hi) for (const p of ids) if (!inCh.has(p)) inCh.set(p, +k);
  const here = new Set(perVerse[id] || []);
  const list = [...inCh.entries()].map(([p, v]) => ({ p, v, d: places[p] && [places[p][0].replace(/ \d+$/, ""), ...places[p].slice(1)] })).filter((x) => x.d);
  $("#map-list").innerHTML = list.length
    ? list.sort((a, b) => (here.has(b.p) - here.has(a.p)) || a.v - b.v).map((x) => `<button class="map-chip${here.has(x.p) ? " on" : ""}" data-map-place="${esc(x.p)}">${esc(x.d[0])} <small>${esc(refLabel(x.v).split(" ").pop())}</small></button>`).join(" ")
    : `No places are named in ${esc(bookName(S.book))} ${S.chapter}.`;
  if (list.length) {
    try {
      const L = await loadLeaflet();
      if (stale()) return;
      const map = L.map("bible-map", { scrollWheelZoom: false, attributionControl: true });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 12, attribution: "© OpenStreetMap" }).addTo(map);
      const pts = [];
      MAPSTATE.markers = {};
      for (const x of list) {
        const [name, lon, lat] = x.d;
        const m = L.circleMarker([lat, lon], { radius: here.has(x.p) ? 9 : 6, color: here.has(x.p) ? "#d97706" : "#2563eb", weight: 2, fillOpacity: 0.6 })
          .addTo(map).bindTooltip(name, { permanent: list.length <= 8 || here.has(x.p), direction: "top" });
        m.on("click", () => go(bookOf(x.v), chapOf(x.v), verseOf(x.v)));
        MAPSTATE.markers[x.p] = m;
        pts.push([lat, lon]);
      }
      if (pts.length === 1) map.setView(pts[0], 8); else map.fitBounds(pts, { padding: [24, 24], maxZoom: 9 });
      MAPSTATE.map = map;
    } catch (e) { $("#bible-map").innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  } else $("#bible-map").remove();
  // timeline: date this chapter from the nearest dated event in the same book
  const inBook = events.filter((e) => bookOf(e[2]) === S.book);
  let near = null;
  for (const e of inBook) if (e[2] <= hi) near = e;
  near ||= inBook[0];
  const y = near ? near[0] : null;
  const span = [-4004, 100], pos = (yr) => ((Math.max(span[0], Math.min(span[1], yr)) - span[0]) / (span[1] - span[0])) * 100;
  // the 12 events closest in time (this chapter's own events first), shown in order
  const around = y == null ? [] : events.map((e, i) => [e, (e[2] >= lo && e[2] <= hi ? -1 : 0) + Math.abs(e[0] - y) + i * 1e-6])
    .sort((a, b) => a[1] - b[1]).slice(0, 12).map(([e]) => e).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  $("#timeline").innerHTML = `<div class="tl-title">${y == null ? "No dated events in this book" : `Around ${esc(yearLabel(y))}`}</div>
    <div class="tl-strip">${ERAS_TL.slice(0, -1).map(([yr, name], i) => `<div class="tl-era" style="left:${pos(yr)}%;width:${pos(ERAS_TL[i + 1][0]) - pos(yr)}%" title="${esc(name)}: ${esc(yearLabel(yr))}"><span>${esc(name)}</span></div>`).join("")}
      ${y == null ? "" : `<div class="tl-mark" style="left:${pos(y)}%"></div>`}</div>
    ${around.map((e) => `<button class="xref${e[2] >= lo && e[2] <= hi ? " tl-here" : ""}" data-goto="${e[2]}"><b>${esc(yearLabel(e[0]))} · ${esc(e[1])}</b><span>${esc(refLabel(e[2]))}</span></button>`).join("")}`;
}
const MAPSTATE = { map: null, markers: {} };

// ---- import e-Sword commentaries and notes
// ---- My Bibles: imported from the user's own files, kept on this device only (never synced or uploaded)
let PENDING_BIBLE = null;
async function registerUserBibles() {
  for (const b of await listUserBibles()) {
    try { await rpc("bible_add", { abbr: b.abbr, name: b.name, lang: b.lang, strongs: b.strongs, verses: b.verses }); }
    catch (e) { console.warn("user Bible", b.abbr, e); }
  }
  S.info = await rpc("info");
}
function importBible() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.multiple = true;
  inp.accept = ".bbli,.bblx,.mybible,.sqlite3,.sqlite,.usfm,.sfm,.xml,.osis,.txt,.tsv,.csv";
  inp.onchange = async () => {
    if (!inp.files.length) return;
    try {
      toast(`Reading ${inp.files.length > 1 ? inp.files.length + " files" : inp.files[0].name}…`);
      const d = await readBibleFiles([...inp.files], (text) => rpc("parse", { text }));
      d.strongs = d.verses.some(([, t]) => /\{[GH]\d+\}/.test(t));
      PENDING_BIBLE = d;
      const books = new Set(d.verses.map(([id]) => Math.floor(id / 1e6))).size;
      const abbr = (d.abbr || d.name.split(/\s+/).map((w) => w[0]).join("")).toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 10) || "MINE";
      if (S.drawer !== "library") openDrawerFresh("library");
      const el = $("#import-bible-form");
      el.innerHTML = `<div class="res-card import-bible"><b>${d.verses.length.toLocaleString()} verses in ${books} books${d.strongs ? " · with Strong's numbers" : ""}</b>
        <small>Kept only in this ${platform === "web" ? "browser" : "app"} on this device: it is not uploaded or synced.</small>
        <label>Name<input class="field" id="ub-name" value="${esc(d.name)}"></label>
        <label>Abbreviation<input class="field" id="ub-abbr" value="${esc(abbr)}" maxlength="12"></label>
        <label>Language<select id="ub-lang"><option value="en" ${d.lang !== "es" ? "selected" : ""}>English</option><option value="es" ${d.lang === "es" ? "selected" : ""}>Español</option></select></label>
        <p class="muted" style="font-size:12px">Sample: ${esc((d.verses.find(([id]) => id === 43003016) || d.verses[0])[1].replace(/\{[GH]\d+\}/g, "").slice(0, 140))}</p>
        <div style="display:flex;gap:6px"><button class="btn" data-save-user-bible>Add to my Bibles</button><button class="btn ghost" data-cancel-user-bible>Cancel</button></div></div>`;
      el.scrollIntoView({ block: "nearest" });
    } catch (e) {
      toast(`Could not import: ${e.message}`);
    }
  };
  inp.click();
}
async function saveImportedBible() {
  const d = PENDING_BIBLE;
  if (!d) return;
  const abbr = $("#ub-abbr").value.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const b = { abbr, name: $("#ub-name").value.trim() || abbr, lang: $("#ub-lang").value, strongs: d.strongs, verses: d.verses, added: Date.now() };
  if (!abbr) return toast("Give it an abbreviation.");
  if (S.info.bibles.some((x) => x.abbr === abbr && x.base !== "user")) return toast(`${abbr} is already a built-in Bible; choose another abbreviation.`);
  try {
    await rpc("bible_add", b);
    await saveUserBible(b);
  } catch (e) { return toast(`Could not save: ${e.message}`); }
  PENDING_BIBLE = null;
  S.info = await rpc("info");
  if (b.lang !== getLang()) toast(`${b.name} added. It shows when the interface is in ${b.lang === "es" ? "Spanish" : "English"}.`);
  else { S.bibles = [abbr]; await renderChapter(); toast(`${b.name} added to your Bibles (this device only).`); }
  renderLibrary($("#drawer-body"));
}
async function removeUserBible(abbr) {
  await deleteUserBible(abbr).catch(() => {});
  await rpc("bible_remove", { abbr }).catch(() => {});
  S.info = await rpc("info");
  enforceLanguage();
  await renderChapter();
  if (S.drawer === "library") renderLibrary($("#drawer-body"));
  toast(`Removed ${abbr} from this device.`);
}

function importEsword() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".cmti,.cmtx,.notx,.cmt,.not"; inp.multiple = true;
  inp.onchange = async () => {
    for (const f of inp.files) {
      try {
        toast(`Reading ${f.name}…`);
        const d = await readEsword(f);
        if (d.kind === "notes") {
          let n = 0;
          for (const [id, text] of d.notes) {
            const cur = U.notes[id]?.text;
            if (cur?.includes(text)) continue;
            U.notes[id] = { text: cur ? `${cur}

${text}` : text, updated: Date.now() }; n++;
          }
          persist(); await renderChapter(); selectVerse(S.verse);
          toast(`Imported ${n} notes from ${f.name}.`);
          continue;
        }
        const abbr = "esword-" + (d.abbr || d.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
        if ((U.modules || []).some((m) => m.abbr === abbr)) await removeModule(abbr, { quiet: true });
        const files = toModuleFiles(d.sections, `${d.title} (e-Sword)`);
        const base = `https://local.rust-sword/${abbr}`;
        let size = 0;
        const store = platform === "desktop" ? null : await caches.open("rust-sword-modules-v1");
        const texts = Object.entries(files).map(([b, data]) => [`${pad2(b)}.json`, JSON.stringify(data)]);
        size = texts.reduce((a, [, t]) => a + t.length, 0);
        const mod = { abbr, name: d.title, short: (d.abbr || d.title).slice(0, 18), author: "", kind: "verse", era: "Other", books: Object.keys(files).map(Number).sort((a, b) => a - b),
          base, gz: false, size, version: 1, local: true, titles: [d.title] };
        for (const [name, text] of texts) {
          if (platform === "desktop") await invokeDesktop("module_save", { id: abbr, name, data: text });
          else await store.put(`${base}/${name}?v=${encodeURIComponent(stampOf(mod))}`, new Response(text, { headers: { "Content-Type": "application/json" } }));
        }
        U.modules = [...(U.modules || []), mod];
        persist();
        await registerModules();
        toast(`Imported ${d.title}: ${d.sections.length} comments on ${mod.books.length} books.`, { label: "Open", run: () => { S.tab = "commentary"; setSel("commentary", abbr); renderStudy(); } });
      } catch (e) {
        toast(`${f.name}: ${e.message}`);
      }
    }
    if (S.drawer === "library") renderLibrary($("#drawer-body"));
  };
  inp.click();
}

// ---- notes to Word
async function exportNotesWord() {
  const ids = Object.keys(U.notes).filter((k) => U.notes[k]?.text).map(Number).sort((a, b) => a - b);
  if (!ids.length) return toast("No notes yet.");
  const verses = await rpc("verses", { bible: S.bibles[0], refs: ids });
  let lastBook = 0, html = "";
  ids.forEach((id, i) => {
    if (bookOf(id) !== lastBook) { html += `<h2>${esc(bookName(bookOf(id)))}</h2>`; lastBook = bookOf(id); }
    html += `<h3>${esc(refLabel(id))}</h3><p style="color:#555;font-style:italic">${esc(verses[i]?.text || "")}</p><p>${noteHtml(U.notes[id].text).replace(/ data-[a-z]+="[^"]*"/g, "")}</p>`;
  });
  const doc = `<html><head><meta charset="utf-8"><title>My Bible notes</title></head><body style="font-family:Georgia,serif;font-size:12pt"><h1>My Bible notes</h1><p>${ids.length} notes · exported ${new Date().toLocaleDateString()} from Rust-Sword</p>${html}</body></html>`;
  downloadBlob(new Blob(["﻿" + doc], { type: "application/msword" }), `Bible notes ${new Date().toISOString().slice(0, 10)}.doc`);
  toast("Notes exported for Word. Upload the file to Google Drive to open it in Google Docs.");
}

// ---- search inside installed commentaries and works
async function searchWorks(query, out, scope = S.search.scope, confirmed = false) {
  const inScope = (b) => scope === "ot" ? b < 40 : scope === "nt" ? b >= 40 : scope?.startsWith("book:") ? b === +scope.slice(5) : true;
  if (!confirmed && platform !== "desktop" && !String(scope).startsWith("book:")) {
    const mb = (U.modules || []).reduce((a, m) => a + (m.offline ? 0 : (m.size || 0) * m.books.filter(inScope).length / Math.max(1, m.books.length)), 0) / 1e6;
    if (mb > 25) {
      out.innerHTML = `<p class="muted">Searching every installed commentary over ${scope === "all" ? "the whole Bible" : scope === "ot" ? "the Old Testament" : "the New Testament"} downloads about ${Math.round(mb)} MB the first time (then it is kept on this device).</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn" data-works-go="book:${S.book}">Search ${esc(bookName(S.book))} only</button><button class="btn ghost" data-works-go="${esc(scope)}">Download and search all</button></div>`;
      return;
    }
  }
  const words = query.toLowerCase().replace(/["“”]/g, "").split(/\s+/).filter(Boolean);
  const phrase = /^".+"$|^“.+”$/.test(query.trim()) ? query.trim().slice(1, -1).toLowerCase() : null;
  const mods = (U.modules || []).filter(inLang);
  if (!mods.length) { out.innerHTML = '<p class="muted">Install commentaries or works from the Library first.</p>'; return; }
  const hits = [];
  const token = (searchWorks.token = (searchWorks.token || 0) + 1);
  let scanned = 0;
  for (const m of mods) {
    for (const b of m.books.filter(inScope)) {
      if (token !== searchWorks.token) return;
      let d;
      try { d = JSON.parse(await fetchModuleFile(m.abbr, `${pad2(b)}.json`)); } catch { continue; }
      for (const secs of Object.values(d.chapters || d)) for (const x of secs) {
        const txt = String(x[2] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
        const low = txt.toLowerCase();
        if (phrase ? low.includes(phrase) : words.every((w) => low.includes(w))) {
          const at = low.indexOf(phrase || words[0]);
          hits.push({ m, start: x[0], snip: txt.slice(Math.max(0, at - 90), at + 200) });
        }
      }
      if (hits.length >= 400) break;
    }
    scanned++;
    out.innerHTML = `<p class="muted">${hits.length} passages · searched ${scanned} of ${mods.length} modules…</p>`;
    if (hits.length >= 400) break;
  }
  const mark = (s) => { let h = esc(s); for (const w of phrase ? [phrase] : words) h = h.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"), '<mark class="match">$1</mark>'); return h; };
  out.innerHTML = `<div class="res-type">${hits.length}${hits.length >= 400 ? "+" : ""} passages in ${new Set(hits.map((h) => h.m.abbr)).size} commentaries &amp; works</div>` +
    hits.map((h) => `<button class="xref" data-goto="${h.start}" data-open-comm="${esc(h.m.abbr)}"><b>${esc(shortComm(h.m))} · ${esc(refLabel(h.start))}</b><span>…${mark(h.snip)}…</span></button>`).join("");
}

// ---- search by meaning: verse vectors (multilingual-e5-small) + the query embedded in the browser
const SEM = { ready: null };
function semanticReady() {
  SEM.ready ||= (async () => {
    const meta = await dataIndex("semantic");
    if (!meta) throw new Error("Search by meaning needs an internet connection the first time.");
    const [ids, buf] = await Promise.all([
      dataFile("semantic", "ids.json"),
      (async () => {
        const url = `${MODULES_REPO}/semantic/verses.i8.gz?v=${meta.v}`;
        let res = null, store = null;
        try { store = await caches.open("rust-sword-modules-v1"); res = await store.match(url); } catch {}
        if (!res) { res = await fetch(url); if (!res.ok) throw new Error(`HTTP ${res.status}`); try { await store?.put(url, res.clone()); } catch {} }
        return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      })(),
    ]);
    const tf = await import("https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2");
    tf.env.allowLocalModels = false;
    const pipe = await tf.pipeline("feature-extraction", meta.model, { quantized: true });
    return { ids, vec: new Int8Array(buf), dims: meta.dims, prefix: meta.query_prefix, pipe };
  })();
  SEM.ready.catch(() => { SEM.ready = null; });
  return SEM.ready;
}
// keyword side of the hybrid: BM25 over WEB + KJV + RV1909 (so Spanish words match too)
const STOP = new Set(("a an the of and or to in on for is are be i me my you your he his him she her we our us it its that this these those with as at by from will not no do does did shall " +
  "el la los las un una de del y o en por para con que se su sus mi me te tu es no lo le al como más pero ya").split(" "));
const bmTokens = (t) => (t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").match(/[a-zñ]+/g) || []).filter((w) => w.length > 1 && !STOP.has(w));
async function keywordIndex(ids) {
  SEM.bm ||= (async () => {
    const texts = ids.map(() => "");
    for (const b of ["WEB", "KJV", "RV1909"]) {
      if (!S.info.bibles.some((x) => x.abbr === b)) continue;
      for (let i = 0; i < ids.length; i += 4000) {
        const vs = await rpc("verses", { bible: b, refs: ids.slice(i, i + 4000) });
        vs.forEach((v, k) => { texts[i + k] += " " + (v?.text || ""); });
      }
    }
    const inv = new Map(), len = new Uint16Array(ids.length);
    texts.forEach((t, i) => {
      const tk = bmTokens(t); len[i] = tk.length;
      const c = new Map(); for (const w of tk) c.set(w, (c.get(w) || 0) + 1);
      for (const [w, n] of c) { let l = inv.get(w); if (!l) inv.set(w, (l = [])); l.push(i, n); }
    });
    return { inv, len, avg: len.reduce((a, b) => a + b, 0) / ids.length };
  })();
  return SEM.bm;
}
async function bm25(query, ids) {
  const { inv, len, avg } = await keywordIndex(ids);
  const N = ids.length, sc = new Map();
  for (const w of new Set(bmTokens(query))) {
    const l = inv.get(w); if (!l) continue;
    const df = l.length / 2, idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    for (let k = 0; k < l.length; k += 2) { const i = l[k], c = l[k + 1]; sc.set(i, (sc.get(i) || 0) + idf * (c * 2.2) / (c + 1.2 * (0.25 + 0.75 * len[i] / avg))); }
  }
  return [...sc.keys()].sort((a, b) => sc.get(b) - sc.get(a)).slice(0, 500);
}
async function searchMeaning(query, scope) {
  const s = await semanticReady();
  const q = (await s.pipe(s.prefix + query, { pooling: "mean", normalize: true })).data;
  const n = s.ids.length, D = s.dims, scores = new Float32Array(n);
  for (let i = 0; i < n; i++) { let acc = 0; const o = i * D; for (let k = 0; k < D; k++) acc += q[k] * s.vec[o + k]; scores[i] = acc; }
  const inScope = (id) => scope === "ot" ? bookOf(id) < 40 : scope === "nt" ? bookOf(id) >= 40 : scope?.startsWith("book:") ? bookOf(id) === +scope.slice(5) : true;
  const sem = [...scores.keys()].sort((a, b) => scores[b] - scores[a]).slice(0, 500);
  // reciprocal-rank fusion of meaning and keywords
  const fused = new Map();
  sem.forEach((i, r) => fused.set(i, 1 / (60 + r)));
  (await bm25(query, s.ids)).forEach((i, r) => fused.set(i, (fused.get(i) || 0) + 1 / (60 + r)));
  return [...fused.keys()].filter((i) => inScope(s.ids[i])).sort((a, b) => fused.get(b) - fused.get(a)).slice(0, 60).map((i) => s.ids[i]);
}

// ---- ask the library: the verses closest in meaning to the question, then the passages of the
// installed commentaries on those verses, ranked by meaning against the question. Nothing is
// generated: every line shown is quoted from a book, with its source.
async function askLibrary(question, out, scope = "all") {
  const token = (askLibrary.token = (askLibrary.token || 0) + 1);
  const live = () => token === askLibrary.token;
  out.innerHTML = `<p class="muted">${SEM.ready ? "Finding the passages on your question…" : "Preparing search by meaning (first time: about 40 MB download)…"}</p>`;
  try {
    const s = await semanticReady();
    const ids = (await searchMeaning(question, scope)).slice(0, 8);
    if (!live()) return;
    const tabs = commTabs("commentary").concat(commTabs("works"));
    const pieces = [];
    for (const id of ids.slice(0, 6)) {
      const [b, c, v] = [bookOf(id), Math.floor(id / 1000) % 1000, id % 1000];
      out.innerHTML = `<p class="muted">Reading the commentaries on ${esc(refLabel(id))}…</p>`;
      await Promise.all(tabs.slice(0, 14).map(async (t) => {
        try {
          const d = await rpc("commentary", { abbr: t.abbr, book: b, chapter: c, verse: v, filter: "verse" });
          for (const x of (d.items || []).slice(0, 2)) {
            const txt = String(x.html || "").replace(/<\/p>\s*<p[^>]*>/g, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
            for (const para of txt.split(/\n+/)) for (const chunk of chunkText(para.replace(/\s+/g, " ").trim(), 420)) if (chunk.length > 80) pieces.push({ id, t, text: chunk });
          }
        } catch {}
      }));
      if (!live()) return;
    }
    if (!pieces.length) {
      out.innerHTML = `<p class="muted">None of your installed commentaries speaks to the verses on this question. <a href="#" data-open-modules="commentary">Add commentaries</a>.</p>`;
      return;
    }
    const uniq = [...new Map(pieces.map((p) => [p.text, p])).values()].slice(0, 160);
    out.innerHTML = `<p class="muted">Weighing ${uniq.length} passages from your library…</p>`;
    const q = (await s.pipe(s.prefix + question, { pooling: "mean", normalize: true })).data;
    const words = new Set(bmTokens(question));
    for (let i = 0; i < uniq.length; i += 16) {
      const batch = uniq.slice(i, i + 16);
      const emb = await s.pipe(batch.map((p) => "passage: " + p.text), { pooling: "mean", normalize: true });
      const D = s.dims;
      batch.forEach((p, k) => {
        let acc = 0; for (let d = 0; d < D; d++) acc += q[d] * emb.data[k * D + d];
        const hit = bmTokens(p.text).filter((w) => words.has(w)).length;
        p.score = acc + Math.min(hit, 4) * 0.01;
      });
      if (!live()) return;
    }
    uniq.sort((a, b) => b.score - a.score);
    const top = [], perBook = {};
    for (const p of uniq) { if ((perBook[p.t.abbr] = (perBook[p.t.abbr] || 0) + 1) > 2) continue; top.push(p); if (top.length >= 8) break; }
    const vs = await rpc("verses", { bible: S.bibles[0], refs: ids });
    if (!live()) return;
    const mark = (t) => { let h = esc(t); for (const w of words) h = h.replace(new RegExp(`\b(${w})`, "gi"), '<mark class="match">$1</mark>'); return h; };
    out.innerHTML = `<div class="ask-head"><b>“${esc(question)}”</b><small>What your library says: passages quoted from your commentaries on the verses closest to your question. Nothing here is made up; tap a source to read it in full.</small></div>
      ${top.map((p) => `<article class="ask-card"><p>${mark(p.text)}</p><footer><button class="link-btn" data-goto="${p.id}" data-open-comm="${esc(p.t.abbr)}">${esc(shortComm(p.t))}${p.t.year ? " (" + p.t.year + ")" : ""} on ${esc(refLabel(p.id))} →</button></footer></article>`).join("")}
      <div class="res-type">Key verses</div>
      ${ids.map((id, i) => `<button class="xref" data-goto="${id}"><b>${esc(refLabel(id))}</b><span>${esc(vs[i]?.text || "")}</span></button>`).join("")}`;
  } catch (e) { if (live()) out.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}
function chunkText(text, limit) {
  if (text.length <= limit) return [text];
  const out = []; let cur = "";
  for (const sent of text.split(/(?<=[.;:!?])\s+/)) {
    if (cur && cur.length + sent.length > limit) { out.push(cur); cur = sent; } else cur = cur ? cur + " " + sent : sent;
  }
  if (cur) out.push(cur);
  return out;
}

// ---- creeds, confessions & catechisms (confessions/ in the modules repo), linked both ways
const CONF = { doc: null, unit: null, verse: null };
const confText = (h) => h.replace(/<ol class="proofs">.*$/s, "").replace(/<sup[^>]*>.*?<\/sup>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
async function confessionsFor(id) {
  const ix = await dataIndex("confessions");
  if (!ix?.books?.includes(bookOf(id))) return [];
  const v = (await dataFile("confessions", `v-${pad2(bookOf(id))}.json.gz`))[id] || [];
  const out = [];
  for (const [doc0, i] of v) {
    const doc = confDoc(ix, doc0);
    if (getLang() === "es" && !doc.endsWith("-es")) continue; // no Spanish version yet
    const d = await dataFile("confessions", `${doc}.json`).catch(() => null);
    const u = d?.units[i];
    if (u) { const t = confText(u.html); out.push({ doc, i, title: d.title, label: u.label, snip: t.length > 180 ? t.slice(0, t.lastIndexOf(" ", 180)) + "…" : t }); }
  }
  return out;
}
// the Spanish (machine-translated) version of a document, when the interface is in Spanish and one exists
const confDoc = (ix, id) => (getLang() === "es" && ix?.docs?.some((d) => d.id === `${id}-es`) ? `${id}-es` : id);
async function renderConfessions(body) {
  const ix = await dataIndex("confessions");
  if (!ix) { body.innerHTML = '<p class="muted">The creeds and confessions need an internet connection the first time.</p>'; return; }
  if (CONF.verse) {
    const list = await confessionsFor(CONF.verse);
    body.innerHTML = `<button class="link-btn" data-conf-back>← All documents</button><div class="res-type">${esc(refLabel(CONF.verse))} in the creeds &amp; confessions</div>` +
      list.map((c) => `<button class="xref" data-conf-open="${esc(c.doc)}" data-conf-unit="${c.i}"><b>${esc(c.title)} ${esc(c.label)}</b><span>${esc(c.snip)}</span></button>`).join("");
    return;
  }
  if (CONF.doc) {
    const d = await dataFile("confessions", `${confDoc(ix, CONF.doc.replace(/-es$/, ""))}.json`);
    let lastTitle = "";
    body.innerHTML = `<button class="link-btn" data-conf-back>← All documents</button>
      <h3 class="conf-title">${esc(d.title)}</h3><p class="muted" style="font-size:12px">${esc([d.year, (d.authors || []).join(", ")].filter(Boolean).join(" · "))}</p>${d.lang === "es" ? `<p class="muted" style="font-size:12px">Traducción automática del texto inglés; puede contener errores.</p>` : ""}
      <div class="conf-doc">${d.units.map((u, i) => {
        const head = u.title && u.title !== lastTitle ? `<h4 class="conf-ch">${esc(u.label.split(".")[0] && /^\d/.test(u.label) && d.kind === "Confession" ? `Chapter ${u.label.split(".")[0]}. ` : "")}${esc(u.title)}</h4>` : "";
        lastTitle = u.title || lastTitle;
        return `${head}<article class="conf-unit" id="conf-u${i}">${u.label && !/^Q/.test(u.label) ? `<span class="conf-label">${esc(u.label)}</span>` : ""}${u.html}</article>`;
      }).join("")}</div>`;
    if (CONF.unit != null) setTimeout(() => { const el = $(`#conf-u${CONF.unit}`); el?.scrollIntoView({ block: "start" }); el?.classList.add("flash"); }, 50);
    return;
  }
  const groups = { Creed: "Ancient creeds", Confession: "Confessions", Canon: "Confessions & articles", Catechism: "Catechisms", HenrysCatechism: "Catechisms explained" };
  const by = {};
  const es = getLang() === "es";
  for (const d of ix.docs) {
    if (es ? d.lang !== "es" : d.lang === "es") continue; // only documents in the interface language
    (by[groups[d.kind] || "Other"] ||= []).push(d);
  }
  if (!Object.keys(by).length) { body.innerHTML = '<p class="muted">Los credos y confesiones en español se están traduciendo y aparecerán aquí pronto.</p>'; return; }
  body.innerHTML = `<p class="muted" style="font-size:12.5px">Historic creeds, confessions and catechisms. Proof texts open the verse; every verse's study page shows which articles cite it.</p>` +
    Object.entries(by).map(([g, ds]) => `<div class="res-type">${esc(g)}</div>${ds.map((d) => `<button class="xref" data-conf-open="${esc(d.id)}"><b>${esc(d.title)}</b><span>${esc([d.year, (d.authors || []).join(", "), `${d.units} ${d.kind === "Catechism" || d.kind === "HenrysCatechism" ? "questions" : "articles"}`].filter(Boolean).join(" · "))}</span></button>`).join("")}`).join("");
}

// ---- Scripture memory: spaced repetition (SM-2) over verses; cards sync via Drive ("mem:<vid>")
const today = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
const MEM = { queue: null, i: 0, shown: false };
function memAdd(ids, quiet) {
  U.memory ||= {};
  let n = 0;
  for (const id of ids) if (!U.memory[id]) { U.memory[id] = { added: Date.now(), due: today(), int: 0, ease: 2.5, reps: 0 }; n++; }
  persist();
  if (!quiet) status(n ? `${n} verse${n === 1 ? "" : "s"} added to Scripture memory` : "Already in Scripture memory");
  return n;
}
function memGrade(id, q) { // q: 0 again, 3 hard, 4 good, 5 easy
  const c = U.memory[id];
  if (q < 3) { c.reps = 0; c.int = 1; }
  else { c.reps++; c.int = c.reps === 1 ? 1 : c.reps === 2 ? 3 : Math.round(c.int * c.ease * (q === 3 ? 0.8 : q === 5 ? 1.3 : 1)); }
  c.ease = Math.max(1.3, c.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  c.due = today() + c.int;
  persist();
}
const hint = (t) => t.replace(/[A-Za-zÀ-ÿ']+/g, (w) => w[0] + "_".repeat(Math.min(6, w.length - 1)));
async function renderMemory(body) {
  U.memory ||= {};
  const ids = Object.keys(U.memory).map(Number);
  const due = ids.filter((id) => U.memory[id].due <= today()).sort((a, b) => U.memory[a].due - U.memory[b].due);
  if (MEM.queue) {
    const id = MEM.queue[MEM.i];
    if (id == null) { MEM.queue = null; status("Review done. Well done!"); return renderMemory(body); }
    const [v] = await rpc("verses", { bible: S.bibles[0], refs: [id] });
    const text = (v?.text || "").replace(/¶\s?/g, "");
    body.innerHTML = `<div class="mem-card"><div class="mem-ref">${esc(refLabel(id))}</div>
      <div class="mem-text ${MEM.shown ? "" : "hint"}">${esc(MEM.shown ? text : hint(text))}</div>
      ${MEM.shown ? `<div class="mem-grade"><button class="btn ghost" data-mem-grade="0">Again</button><button class="btn ghost" data-mem-grade="3">Hard</button><button class="btn" data-mem-grade="4">Good</button><button class="btn ghost" data-mem-grade="5">Easy</button></div>`
        : `<button class="btn" data-mem-show style="width:100%;justify-content:center">Show the verse</button><p class="muted" style="font-size:12px">Say it aloud from the first letters, then check.</p>`}
      <p class="muted" style="font-size:12px">${MEM.i + 1} of ${MEM.queue.length}</p></div>`;
    return;
  }
  const hl = Object.keys(U.highlights || {}).map(Number).filter((id) => !U.memory[id]);
  const vs = ids.length ? await rpc("verses", { bible: S.bibles[0], refs: ids.slice(0, 200) }) : [];
  body.innerHTML = `<div class="mem-summary"><b>${due.length}</b> verse${due.length === 1 ? "" : "s"} to review today · ${ids.length} in all</div>
    ${due.length ? `<button class="btn" data-mem-start style="width:100%;justify-content:center">Review now</button>` : `<p class="muted">Nothing due today. Add verses to start memorising.</p>`}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0"><button class="btn ghost sm" data-mem-add="${vid(S.book, S.chapter, S.verse)}">＋ ${esc(refLabel(vid(S.book, S.chapter, S.verse)))}</button>${hl.length ? `<button class="btn ghost sm" data-mem-add-hl>＋ My ${hl.length} highlighted verses</button>` : ""}</div>
    ${ids.sort((a, b) => a - b).map((id, i) => `<div class="mem-row"><a data-goto="${id}">${esc(refLabel(id))}</a><span class="muted">${U.memory[id].reps ? `next in ${Math.max(0, U.memory[id].due - today())} d` : "new"}</span><button class="icon-btn" data-mem-del="${id}" title="Remove"><svg><use href="#i-x"/></svg></button><small>${esc((vs[ids.indexOf(id)]?.text || "").replace(/¶\s?/g, "").slice(0, 90))}</small></div>`).join("")}`;
}

// ---- family devotions: a short passage a day, three questions, a prayer and a hymn, in large type
const FAMILY = ("1001001-1001031 1002007-1002025 1003001-1003024 1006009-1006022 1012001-1012009 1022001-1022019 1037002-1037036 1045001-1045015 " +
  "2002001-2002010 2003001-2003015 2012021-2012032 2014013-2014031 2016011-2016021 2020001-2020017 4021004-4021009 6006001-6006020 7006011-7006024 " +
  "8001001-8001022 9003001-9003021 9017032-9017050 11003005-11003014 11017008-11017024 11018030-11018039 12005001-12005014 16008001-16008012 " +
  "17004001-17004017 18001001-18001022 19001001-19001006 19008001-19008009 19019001-19019014 19023001-19023006 19034001-19034010 19046001-19046011 " +
  "19051001-19051012 19091001-19091016 19100001-19100005 19103001-19103014 19119009-19119016 19121001-19121008 19139001-19139014 19145001-19145021 " +
  "20003001-20003012 23006001-23006008 23040025-23040031 23053001-23053012 27003013-27003030 27006010-27006023 32001001-32001017 32003001-32003010 " +
  "40001018-40001025 40002001-40002012 40004001-40004011 40005001-40005016 40006005-40006015 40006025-40006034 40007024-40007029 40008023-40008027 " +
  "40013001-40013009 40014013-40014021 40014022-40014033 40018001-40018014 40022034-40022040 40025031-40025046 40028001-40028020 41002001-41002012 " +
  "41004035-41004041 41005021-41005043 41010013-41010016 41010046-41010052 42002001-42002020 42002041-42002052 42005001-42005011 42010025-42010037 " +
  "42010038-42010042 42015001-42015010 42015011-42015032 42019001-42019010 42024013-42024035 43001001-43001014 43002001-43002011 43003001-43003021 " +
  "43004007-43004026 43006001-43006014 43009001-43009012 43010001-43010018 43011017-43011044 43013001-43013017 43014001-43014006 43015001-43015011 " +
  "43019016-43019030 43020001-43020018 43021001-43021017 44001001-44001011 44002001-44002013 44003001-44003010 44009001-44009019 44012001-44012017 " +
  "44016016-44016034 45005001-45005011 45008028-45008039 45012009-45012021 46013001-46013013 48005016-48005026 49002001-49002010 49006001-49006009 " +
  "50004004-50004009 51003012-51003017 58011001-58011016 58012001-58012003 59001002-59001008 59003001-59003012 62001005-62001010 62004007-62004012 66021001-66021007").split(" ").map((r) => r.split("-").map(Number));
const FAMILY_Q = [["Who is God in this passage, and what is He like?", "What did the people in it do, and why?", "What does this teach our family to do or believe this week?"],
  ["What surprised you in this reading?", "How do we see Jesus, or our need of Him, here?", "Is there a promise to trust or a command to obey?"],
  ["What would you have felt if you were there?", "What does this show us about sin and about grace?", "What can we thank God for because of this passage?"]];
async function renderFamily(body) {
  const n = today() + (U.settings.familyShift || 0);
  const [a, z] = FAMILY[((n % FAMILY.length) + FAMILY.length) % FAMILY.length];
  const refs = []; for (let x = a; x <= z; x++) refs.push(x);
  const vs = await rpc("verses", { bible: S.bibles[0], refs });
  const qs = FAMILY_Q[n % FAMILY_Q.length];
  let hy = await hymnsAt({ book: bookOf(a), chapter: Math.floor(a / 1000) % 1000, verse: a % 1000 }).catch(() => null);
  let hymn = hy?.verse?.[0] || hy?.chapter?.[0];
  if (!hymn) { hy = await hymnsAt({ book: 19, chapter: (n % 150) + 1, verse: 1 }).catch(() => null); hymn = hy?.verse?.[0] || hy?.chapter?.[0]; }
  const label = `${refLabel(a)}–${z % 1000}`;
  body.innerHTML = `<div class="family">
    <div class="family-nav"><button class="btn ghost sm" data-family-shift="-1">‹ Yesterday</button><span>${new Date(Date.now() + (U.settings.familyShift || 0) * 864e5).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span><button class="btn ghost sm" data-family-shift="1">Tomorrow ›</button></div>
    <h3><a data-goto="${a}">${esc(label)}</a></h3>
    <div class="family-text">${vs.filter((v) => v?.text).map((v, i) => `<sup>${(refs[i] % 1000)}</sup> ${esc(v.text.replace(/¶\s?/g, ""))}`).join(" ")}</div>
    <h4>Talk about it</h4><ol class="family-q">${qs.map((q) => `<li>${esc(q)}</li>`).join("")}</ol>
    <h4>Pray</h4><p>Thank God for one thing in this passage, and ask Him to help each of you live it out today.</p>
    ${hymn ? `<h4>Sing</h4><div class="family-hymn"><b>${esc(hymn.title || hymn.verses?.[0]?.[0] || "")}</b><small>${esc(hymn.author || "")}</small><p>${(hymn.verses?.[0] || []).map(esc).join("<br>")}</p></div>` : ""}
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px"><button class="btn ghost sm" data-family-read>🔊 Read it aloud</button><button class="btn ghost sm" data-family-present>⛶ Full screen</button></div></div>`;
}

// ---- live church sharing: the preacher's verse appears on every phone that joined.
// Messages go through ntfy.sh (a free, open-source relay) on a random room name; only the
// verse reference and Bible abbreviation are sent, never notes or personal data.
const LIVE = { host: null, join: null, es: null, timer: 0, last: "" };
const LIVE_RELAY = "https://ntfy.sh";
const WEB_APP = "https://garridolecca.github.io/rust-sword/";
const liveTopic = (code) => `rust-sword-live-${code.toLowerCase()}`;
const liveLink = (code) => `${WEB_APP}?live=${code}`;
function liveCode() {
  const a = "abcdefghjkmnpqrstuvwxyz23456789", r = crypto.getRandomValues(new Uint8Array(8));
  return [...r].map((x) => a[x % a.length]).join("");
}
function liveStart() {
  LIVE.host = U.settings.liveCode ||= liveCode();
  persist();
  liveSend(true);
}
function liveSend(now = false) {
  clearTimeout(LIVE.timer);
  LIVE.timer = setTimeout(() => {
    const msg = JSON.stringify({ id: vid(S.book, S.chapter, S.verse || 1), bible: S.bibles[0] });
    if (msg === LIVE.last) return;
    LIVE.last = msg;
    fetch(`${LIVE_RELAY}/${liveTopic(LIVE.host)}`, { method: "POST", body: msg }).catch(() => status("Live: could not reach the relay (offline?)"));
  }, now ? 0 : 1200);
}
function liveStop() { LIVE.host = null; LIVE.last = ""; if (S.drawer === "live") renderLive($("#drawer-body")); }
async function liveJoin(code) {
  code = String(code).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!code) return;
  liveLeave(true);
  LIVE.join = code;
  const follow = (raw) => {
    try {
      const m = JSON.parse(raw);
      if (m.bible && langBibles().some((b) => b.abbr === m.bible) && S.bibles[0] !== m.bible && !S.bibles.includes(m.bible)) S.bibles = [m.bible];
      const id = +m.id;
      go(bookOf(id), Math.floor(id / 1000) % 1000, id % 1000);
    } catch {}
  };
  try { // where the preacher is now (last message in the past 2 hours)
    const t = await (await fetch(`${LIVE_RELAY}/${liveTopic(code)}/json?poll=1&since=2h`)).text();
    const last = t.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === "message").pop();
    if (last) follow(last.message);
  } catch {}
  LIVE.es = new EventSource(`${LIVE_RELAY}/${liveTopic(code)}/sse`);
  LIVE.es.onmessage = (e) => { try { const d = JSON.parse(e.data); if (d.event === "message") follow(d.message); } catch {} };
  showLiveBar();
  if (S.drawer === "live") renderLive($("#drawer-body"));
}
function liveLeave(quiet) {
  LIVE.es?.close(); LIVE.es = null; LIVE.join = null;
  $("#live-bar")?.remove();
  if (!quiet && S.drawer === "live") renderLive($("#drawer-body"));
}
function showLiveBar() {
  $("#live-bar")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div id="live-bar" class="live-bar"><span class="live-dot"></span>Following the preacher live <small>(${esc(LIVE.join)})</small><button class="btn ghost sm" data-live-leave>Stop</button></div>`);
}
let qrLib = null;
const loadQr = () => (qrLib ||= new Promise((res, rej) => { if (window.qrcode) return res(window.qrcode); const sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js"; sc.onload = () => res(window.qrcode); sc.onerror = () => { qrLib = null; rej(new Error("offline")); }; document.head.appendChild(sc); }));
async function renderLive(body) {
  if (LIVE.host) {
    const link = liveLink(LIVE.host);
    body.innerHTML = `<div class="live-host"><p><span class="live-dot"></span><b>You are sharing live.</b> Every verse you select now appears on the phones of those who joined.</p>
      <div id="live-qr" class="live-qr"></div>
      <p class="live-code">Room code <b>${esc(LIVE.host.toUpperCase())}</b></p>
      <p class="muted" style="font-size:12px;word-break:break-all">${esc(link)}</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn" data-live-copy="${esc(link)}">Copy link</button><button class="btn ghost" data-live-present>Show the code full screen</button><button class="btn ghost" data-live-stop>Stop sharing</button></div>
      <p class="muted" style="font-size:12px">Only the verse reference is sent, through the free ntfy.sh relay. Anyone with the code can follow; nobody can control your screen.</p></div>`;
    loadQr().then((qrcode) => { const q = qrcode(0, "M"); q.addData(link); q.make(); $("#live-qr").innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); }).catch(() => {});
    return;
  }
  body.innerHTML = `<section class="live-sec"><h4>Preaching or teaching?</h4><p class="muted">Share your place in the Bible: the congregation scans a code and their phones follow every verse you open.</p><button class="btn" data-live-start>Start sharing live</button></section>
    <section class="live-sec"><h4>Follow a preacher</h4>${LIVE.join ? `<p><span class="live-dot"></span>Following <b>${esc(LIVE.join.toUpperCase())}</b></p><button class="btn ghost" data-live-leave>Stop following</button>` :
    `<form id="live-join" class="form-row"><input class="field" id="live-code" placeholder="Room code" autocomplete="off" style="text-transform:uppercase" /><button class="btn">Join</button></form><p class="muted" style="font-size:12px">Or scan the preacher's QR code with your camera.</p>`}</section>`;
}

async function boot() {
  $("#status-platform").textContent = { desktop: "Desktop", android: "Android", ios: "iPad", web: "Web · WebAssembly" }[platform];
  if (platform !== "web") $("#get-app")?.remove();
  document.documentElement.classList.add(`platform-${platform}`);
  // installed web app (iPad / iPhone home screen): offline support
  if (platform === "web" && "serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("service worker", e));
  }
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) document.documentElement.classList.add("standalone");
  setMobileView("bible");
  if (isPhone()) $("#go-input").placeholder = "Passage (jn 3:16) or search…";
  const saved = await loadUser();
  U = { ...U, ...saved, settings: { ...DEFAULT_SETTINGS, ...(saved.settings || {}) }, plan: { done: {}, ...(saved.plan || {}) } };
  if (U.settings.commFilter === "book") U.settings.commFilter = U.settings.commFilterPrev || "verse"; // never start in Book
  applySettings();
  setLang(U.settings.lang);
  bindEvents();
  try {
    await rpc("set_lang", { lang: U.settings.lang });
    S.info = await rpc("info");
    if ((U.modules || []).length) { await registerModules(); loadCatalog(); /* picks up module updates */ }
    await registerUserBibles();
    const ver = `v${S.info.version}`;
    $("#status-platform").textContent = `${{ desktop: "Desktop", android: "Android", ios: "iPad", web: "Web · WebAssembly" }[platform]} · ${ver}`;
    $(".brand").title = `Rust-Sword ${ver}`;
    $(".brand").insertAdjacentHTML("beforeend", `<small class="brand-ver">${ver}</small>`);
    setTimeout(checkForUpdate, 4000);
    initSync();
    setInterval(remindTick, 60000); setTimeout(remindTick, 5000);
    if (new URLSearchParams(location.search).has("today")) setTimeout(() => openDrawerFresh("plan"), 600);
    if (location.hash.startsWith("#share=")) openShared(location.hash.slice(7));
    addEventListener("hashchange", () => { if (location.hash.startsWith("#share=")) { $(".shared-view")?.remove(); openShared(location.hash.slice(7)); } });
    const liveParam = new URLSearchParams(location.search).get("live");
    if (liveParam) liveJoin(liveParam);
  } catch (e) {
    $("#bible-text").innerHTML = `<p class="muted">Could not start the Bible engine: ${esc(e.message)}</p>`;
    return;
  }
  const last = U.last;
  if (last?.bibles?.length) S.bibles = last.bibles.filter((b) => langBibles().some((x) => x.abbr === b));
  if (last?.tab) S.tab = last.tab;
  enforceLanguage(); // only Bibles and tabs in the interface language
  ensureSpanishModules();
  if (S.info.commentaries.some((c) => c.abbr === U.settings.comm)) S.comm = U.settings.comm;
  if (S.info.commentaries.some((c) => c.abbr === U.settings.work)) S.work = U.settings.work;
  // deep link: #jn3:16
  const hash = decodeURIComponent(location.hash.slice(1));
  const fromHash = hash ? await rpc("parse", { text: hash }) : null;
  if (fromHash?.book) await go(fromHash.book, fromHash.chapter, fromHash.verse || 1);
  else await go(last?.book || 43, last?.chapter || 3, last?.verse || 16);
  addEventListener("hashchange", async () => {
    const r = await rpc("parse", { text: decodeURIComponent(location.hash.slice(1)) });
    if (r?.book) go(r.book, r.chapter, r.verse || 1);
  });
}

boot();

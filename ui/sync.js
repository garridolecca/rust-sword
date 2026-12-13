// Google Drive sync for notes, highlights, bookmarks, reading plan, settings
// and installed modules (desktop and Android).
//
// Every syncable item has a key ("n:43003016" = note, "h:…" highlight,
// "b:…" bookmark, "p:12" plan day, "m:owen-works" module, "s:theme" one
// setting each, "ps" plan start, "pos" reading position). `track()` stamps each key when its value changes and
// records a tombstone when it disappears, so two devices merge item by item:
// the newer change wins, deletions included.
import { GOOGLE } from "./config.js";

const FILE = "rust-sword-sync.json";
const SCOPE = "openid email https://www.googleapis.com/auth/drive.appdata";
// settings that belong to one device (screen size, panes) are not synced
const LOCAL_SETTINGS = ["fontSize", "studyWidth", "showBible", "showStudy", "skipVersion", "layout", "welcomeSeen"];
const BACKUP_PREFIX = "rust-sword-backup-";
const KEEP_BACKUPS = 14;

const tauri = () => window.__TAURI__;
const isWeb = () => !tauri();
export const syncSupported = () => !!tauri() || !!GOOGLE.webClientId;
export const syncConfigured = () => (tauri() ? !!(GOOGLE.clientId && GOOGLE.clientSecret) : !!GOOGLE.webClientId);

// ------------------------------------------------------------------ web sign-in
// Browsers use Google Identity Services (token pop-up). Tokens last an hour
// and a new pop-up needs a click, so the web app asks for one when needed.
const WEB_ACCOUNT = "rust-sword-google";
const WEB_TOKEN = "rust-sword-google-token";
let gisPromise = null;
export function preloadWeb() { if (isWeb() && GOOGLE.webClientId) loadGis().catch(() => {}); }
function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return (gisPromise ||= new Promise((res, rej) => {
    const sc = document.createElement("script");
    sc.src = "https://accounts.google.com/gsi/client";
    sc.async = true;
    sc.onload = () => res();
    sc.onerror = () => { gisPromise = null; rej(new Error("Could not load Google sign-in")); };
    document.head.appendChild(sc);
  }));
}
function webToken(prompt) {
  const acct = JSON.parse(localStorage.getItem(WEB_ACCOUNT) || "null");
  return new Promise((res, rej) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE.webClientId, scope: SCOPE, prompt, login_hint: acct?.email || undefined,
      callback: (r) => {
        if (r.error) return rej(new Error(r.error_description || r.error));
        const tok = { token: r.access_token, expires: Date.now() + (Number(r.expires_in) - 60) * 1000 };
        try { sessionStorage.setItem(WEB_TOKEN, JSON.stringify(tok)); } catch {}
        res(tok.token);
      },
      error_callback: (e) => rej(new Error(e?.type === "popup_closed" ? "Sign-in was cancelled." : e?.type === "popup_failed_to_open" ? "The browser blocked Google's sign-in pop-up; allow pop-ups for this site." : e?.message || e?.type || "sign-in failed")),
    });
    client.requestAccessToken();
  });
}
function webCachedToken() {
  try { const t = JSON.parse(sessionStorage.getItem(WEB_TOKEN) || "null"); if (t && Date.now() < t.expires) return t.token; } catch {}
  return null;
}
/** Web only: get a fresh token after a user click (the cloud button). */
export async function reauth() { await loadGis(); await webToken(""); }

// ------------------------------------------------------------------ items
function items(U) {
  const out = {};
  for (const [id, n] of Object.entries(U.notes || {})) if (n?.text) out[`n:${id}`] = { text: n.text };
  for (const [id, c] of Object.entries(U.highlights || {})) if (c) out[`h:${id}`] = c;
  for (const b of U.bookmarks || []) out[`b:${b.id}`] = { text: b.text || "", added: b.added || 0 };
  for (const [d, t] of Object.entries(U.plan?.done || {})) out[`p:${d}`] = t;
  if (U.plan?.start) out.ps = U.plan.start;
  if (U.plan?.kind) out.pk = U.plan.kind;
  for (const x of U.sermons || []) out[`sm:${x.id}`] = x;
  for (const x of U.prayers || []) out[`pr:${x.id}`] = x;
  for (const [id, c] of Object.entries(U.memory || {})) if (c) out[`mem:${id}`] = c;
  for (const m of U.modules || []) if (!m.local) out[`m:${m.abbr}`] = m;
  for (const [k, v] of Object.entries(U.settings || {})) if (!LOCAL_SETTINGS.includes(k) && v !== undefined) out[`s:${k}`] = v;
  if (U.last?.book) out.pos = { book: U.last.book, chapter: U.last.chapter, verse: U.last.verse, bibles: U.last.bibles };
  return out;
}

function applyItems(U, it) {
  const localMods = (U.modules || []).filter((m) => m.local);
  U.notes = {}; U.highlights = {}; U.bookmarks = []; U.modules = [...localMods]; U.sermons = []; U.prayers = []; U.memory = {};
  U.plan = { ...(U.plan || {}), done: {} };
  delete U.plan.start; delete U.plan.kind;
  const local = Object.fromEntries(LOCAL_SETTINGS.filter((k) => k in (U.settings || {})).map((k) => [k, U.settings[k]]));
  // settings: an older all-in-one "s" first, then one key per setting, then this device's own
  const synced = Object.fromEntries(Object.entries(it).filter(([k]) => k.startsWith("s:")).map(([k, v]) => [k.slice(2), v]));
  U.settings = { ...(it.s || {}), ...synced, ...local };
  for (const [k, v] of Object.entries(it)) {
    const [kind, id] = [k.slice(0, k.indexOf(":") >>> 0), k.slice(k.indexOf(":") + 1)];
    if (k === "s" || kind === "s") continue;
    else if (k === "pos") U.last = { ...(U.last || {}), ...v };
    else if (k === "ps") U.plan.start = v;
    else if (k === "pk") U.plan.kind = v;
    else if (kind === "sm") U.sermons.push(v);
    else if (kind === "pr") U.prayers.push(v);
    else if (kind === "mem") U.memory[id] = v;
    else if (kind === "n") U.notes[id] = { text: v.text, updated: Date.now() };
    else if (kind === "h") U.highlights[id] = v;
    else if (kind === "b") U.bookmarks.push({ id: +id, text: v.text, added: v.added });
    else if (kind === "p") U.plan.done[id] = v;
    else if (kind === "m") U.modules.push(v);
  }
}

const enc = (v) => JSON.stringify(v);

/** Stamp changed / deleted items. Call before every save. */
export function track(U) {
  const now = Date.now();
  const S = (U.sync ||= { ts: {}, dead: {}, last: {} });
  const cur = items(U);
  for (const [k, v] of Object.entries(cur)) {
    const e = enc(v);
    if (S.last[k] !== e) { S.ts[k] = now; delete S.dead[k]; S.last[k] = e; }
  }
  for (const k of Object.keys(S.last)) {
    if (!(k in cur)) { S.dead[k] = now; delete S.ts[k]; delete S.last[k]; }
  }
}

function snapshot(U) {
  track(U);
  return { version: 1, items: items(U), ts: { ...U.sync.ts }, dead: { ...U.sync.dead } };
}

/** Item-by-item merge: the newer change (edit or deletion) wins. */
function merge(a, b) {
  const out = { version: 1, items: {}, ts: {}, dead: {} };
  const keys = new Set([...Object.keys(a.ts), ...Object.keys(a.dead), ...Object.keys(b.ts), ...Object.keys(b.dead)]);
  for (const k of keys) {
    const ta = Math.max(a.ts[k] || 0, a.dead[k] || 0);
    const tb = Math.max(b.ts[k] || 0, b.dead[k] || 0);
    const w = tb > ta ? b : a;
    if ((w.dead[k] || 0) > (w.ts[k] || 0) || !(k in w.items)) out.dead[k] = w.dead[k] || Math.max(ta, tb);
    else { out.items[k] = w.items[k]; out.ts[k] = w.ts[k]; }
  }
  // forget tombstones after 180 days
  const old = Date.now() - 180 * 864e5;
  for (const [k, t] of Object.entries(out.dead)) if (t < old) delete out.dead[k];
  return out;
}

// ------------------------------------------------------------------ http
async function http(url, opts = {}) {
  try {
    return await fetch(url, opts);
  } catch (e) {
    // the web view may refuse a cross-origin call; Tauri's HTTP plugin does not
    const f = tauri()?.http?.fetch;
    if (!f) throw e;
    return f(url, opts);
  }
}

// ------------------------------------------------------------------ auth
let auth = null; // { refresh_token, access_token, expires, email }

async function loadAuth() {
  if (auth) return auth;
  try { auth = JSON.parse((await tauri().core.invoke("auth_load")) || "null"); } catch { auth = null; }
  return auth;
}
const saveAuth = () => tauri().core.invoke("auth_save", { data: auth ? JSON.stringify(auth) : "" });

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomString = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));

function emailFromIdToken(idToken) {
  try { return JSON.parse(atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).email || ""; } catch { return ""; }
}

async function tokenRequest(params) {
  const res = await http("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: GOOGLE.clientId, client_secret: GOOGLE.clientSecret, ...params }).toString(),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error_description || j.error || `HTTP ${res.status}`);
  return j;
}

/** Sign in with Google in the system browser (loopback + PKCE). */
export async function connect(openExternal) {
  if (!syncConfigured()) throw new Error("Google sign-in is not configured in this build.");
  if (isWeb()) {
    await loadGis();
    const token = await webToken("consent");
    let email = "";
    try { email = (await (await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: `Bearer ${token}` } })).json()).email || ""; } catch {}
    localStorage.setItem(WEB_ACCOUNT, JSON.stringify({ email }));
    return { email };
  }
  const t = tauri();
  const verifier = randomString(48);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const state = randomString(16);
  const port = await t.core.invoke("oauth_listen");
  const redirect = `http://127.0.0.1:${port}`;
  const url = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
    client_id: GOOGLE.clientId, redirect_uri: redirect, response_type: "code", scope: SCOPE,
    code_challenge: challenge, code_challenge_method: "S256", access_type: "offline", prompt: "consent", state,
  });
  await openExternal(url);
  const q = new URLSearchParams(await t.core.invoke("oauth_wait"));
  if (q.get("error")) throw new Error(q.get("error") === "access_denied" ? "Sign-in was cancelled." : q.get("error"));
  if (q.get("state") !== state) throw new Error("Sign-in response did not match; please try again.");
  const tok = await tokenRequest({ code: q.get("code"), code_verifier: verifier, grant_type: "authorization_code", redirect_uri: redirect });
  auth = { refresh_token: tok.refresh_token, access_token: tok.access_token, expires: Date.now() + (tok.expires_in - 60) * 1000, email: emailFromIdToken(tok.id_token) };
  await saveAuth();
  return auth;
}

export async function disconnect() {
  if (isWeb()) {
    const t = webCachedToken();
    try { if (t) window.google?.accounts?.oauth2?.revoke(t, () => {}); } catch {}
    localStorage.removeItem(WEB_ACCOUNT);
    try { sessionStorage.removeItem(WEB_TOKEN); } catch {}
    return;
  }
  await loadAuth();
  if (auth?.refresh_token) {
    try { await http("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(auth.refresh_token), { method: "POST" }); } catch {}
  }
  auth = null;
  await saveAuth();
}

export async function account() {
  if (isWeb()) return JSON.parse(localStorage.getItem(WEB_ACCOUNT) || "null");
  const a = await loadAuth();
  return a?.refresh_token ? { email: a.email } : null;
}

async function accessToken() {
  if (isWeb()) {
    const t = webCachedToken();
    if (t) return t;
    throw Object.assign(new Error("Click the cloud icon to sync with Google Drive"), { needsClick: true });
  }
  await loadAuth();
  if (!auth?.refresh_token) throw new Error("not connected");
  if (auth.access_token && Date.now() < auth.expires) return auth.access_token;
  const tok = await tokenRequest({ refresh_token: auth.refresh_token, grant_type: "refresh_token" });
  auth.access_token = tok.access_token;
  auth.expires = Date.now() + (tok.expires_in - 60) * 1000;
  await saveAuth();
  return auth.access_token;
}

// ------------------------------------------------------------------ drive
async function drive(path, opts = {}) {
  const token = await accessToken();
  const res = await http(`https://www.googleapis.com${path}`, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` } });
  if (res.status === 401) {
    if (auth) auth.access_token = null;
    if (isWeb()) { try { sessionStorage.removeItem(WEB_TOKEN); } catch {} throw Object.assign(new Error("Click the cloud icon to sync"), { needsClick: true }); }
  }
  if (!res.ok) throw new Error(`Google Drive: HTTP ${res.status}`);
  return res;
}

async function findFile() {
  const q = encodeURIComponent(`name='${FILE}'`);
  const res = await drive(`/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&pageSize=10`);
  return (await res.json()).files?.[0] || null;
}

async function upload(id, data) {
  const body = JSON.stringify(data);
  if (id) {
    await drive(`/upload/drive/v3/files/${id}?uploadType=media`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body });
    return id;
  }
  const boundary = "rs" + randomString(12);
  const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: FILE, parents: ["appDataFolder"] })}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
  const res = await drive("/upload/drive/v3/files?uploadType=multipart&fields=id", { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body: multipart });
  return (await res.json()).id;
}

/** What a set of items holds, for "Restored: 12 notes, …" messages. */
export function summarize(it) {
  const n = { notes: 0, highlights: 0, bookmarks: 0, modules: 0, settings: 0, plan: 0 };
  for (const k of Object.keys(it || {})) {
    const kind = k.split(":")[0];
    if (kind === "n") n.notes++; else if (kind === "h") n.highlights++; else if (kind === "b") n.bookmarks++;
    else if (kind === "m") n.modules++; else if (kind === "s") n.settings++; else if (kind === "p") n.plan++;
    else if (kind === "sm") n.sermons = (n.sermons || 0) + 1; else if (kind === "pr") n.prayers = (n.prayers || 0) + 1;
    else if (kind === "mem") n.memory = (n.memory || 0) + 1;
  }
  return n;
}

/** Merge for a device that is (re)connecting: what is in Drive wins over this
 *  device's copies, and anything only this device has is kept and uploaded. */
function restoreMerge(local, remote) {
  const l = { ...local, items: { ...local.items }, ts: { ...local.ts }, dead: {} };
  for (const k of Object.keys(remote.items)) if (k in l.ts) l.ts[k] = 0;
  for (const k of Object.keys(remote.dead)) delete l.ts[k], delete l.items[k];
  return merge(l, remote);
}

/** Older files kept all settings in one "s" item: split it into one item per
 *  setting (same timestamp) so it merges like everything else. */
function retireSettingsBlob(m) {
  if (!m?.items?.s) return m;
  const out = { ...m, items: { ...m.items }, ts: { ...m.ts }, dead: { ...m.dead } };
  for (const [k, v] of Object.entries(out.items.s)) {
    if (LOCAL_SETTINGS.includes(k) || `s:${k}` in out.items) continue;
    out.items[`s:${k}`] = v; out.ts[`s:${k}`] = out.ts.s || 1;
  }
  out.dead.s = Math.max(out.ts.s || 0, 1); delete out.items.s; delete out.ts.s;
  return out;
}

/**
 * Pull, merge and push. Returns { changedLocal, restored } so the app can re-render.
 * `U` is mutated in place when the merge brings in remote changes.
 * restore: true on the first sync after connecting (Drive wins).
 */
export async function syncNow(U, { restore = false } = {}) {
  const local = snapshot(U);
  const file = await findFile();
  let remote = null;
  if (file) remote = await (await drive(`/drive/v3/files/${file.id}?alt=media`)).json().catch(() => null);
  if (remote) remote = retireSettingsBlob(remote);
  const merged = remote ? (restore ? restoreMerge(local, remote) : merge(local, remote)) : local;
  const changedLocal = enc(merged.items) !== enc(local.items);
  if (changedLocal) {
    applyItems(U, merged.items);
    U.sync = { ts: merged.ts, dead: merged.dead, last: Object.fromEntries(Object.entries(items(U)).map(([k, v]) => [k, enc(v)])) };
  } else {
    U.sync.ts = merged.ts; U.sync.dead = merged.dead;
  }
  if (!remote || enc(remote.items) !== enc(merged.items) || enc(remote.dead) !== enc(merged.dead)) {
    if (remote) await backupOnce(remote).catch((e) => console.warn("backup", e));
    await upload(file?.id, { ...merged, updated: new Date().toISOString() });
  }
  return { changedLocal, restored: restore && remote ? summarize(remote.items) : null };
}

// ------------------------------------------------------------------ daily backups
// Before Drive's copy is changed, the previous version is kept once a day
// (the last 14 days), so a mistaken deletion on any device can be undone.
async function listBackups() {
  const q = encodeURIComponent(`name contains '${BACKUP_PREFIX}'`);
  const res = await drive(`/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,size)&pageSize=100`);
  return ((await res.json()).files || []).sort((a, b) => b.name.localeCompare(a.name));
}

async function backupOnce(remote) {
  const name = `${BACKUP_PREFIX}${new Date().toISOString().slice(0, 10)}.json`;
  const list = await listBackups();
  if (list.some((f) => f.name === name)) return;
  const boundary = "rs" + randomString(12);
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: ["appDataFolder"] })}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(remote)}\r\n--${boundary}--`;
  await drive("/upload/drive/v3/files?uploadType=multipart&fields=id", { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
  for (const old of list.slice(KEEP_BACKUPS - 1)) await drive(`/drive/v3/files/${old.id}`, { method: "DELETE" }).catch(() => {});
}

/** Backups in Drive, newest first: [{ id, date }]. */
export async function backups() {
  return (await listBackups()).map((f) => ({ id: f.id, date: f.name.slice(BACKUP_PREFIX.length, -5) }));
}

/** Replace everything with a backup, on this device and in Drive (other devices follow). */
export async function restoreBackup(U, id) {
  const data = retireSettingsBlob(await (await drive(`/drive/v3/files/${id}?alt=media`)).json());
  const file = await findFile();
  if (file) {
    const cur = await (await drive(`/drive/v3/files/${file.id}?alt=media`)).json().catch(() => null);
    if (cur) await backupOnce(cur).catch(() => {});
  }
  // newest stamps so the restored state wins on every device
  const now = Date.now(), cur = snapshot(U);
  const ts = Object.fromEntries(Object.keys(data.items).map((k) => [k, now]));
  const dead = Object.fromEntries(Object.keys(cur.items).filter((k) => !(k in data.items)).map((k) => [k, now]));
  const out = { version: 1, items: data.items, ts, dead };
  applyItems(U, out.items);
  U.sync = { ts, dead, last: Object.fromEntries(Object.entries(items(U)).map(([k, v]) => [k, enc(v)])) };
  await upload(file?.id, { ...out, updated: new Date().toISOString() });
  return summarize(out.items);
}
export const _test = { merge, snapshot, applyItems, items, restoreMerge, retireSettingsBlob };

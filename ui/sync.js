// Google Drive sync for notes, highlights, bookmarks, reading plan, settings
// and installed modules (desktop and Android).
//
// Every syncable item has a key ("n:43003016" = note, "h:…" highlight,
// "b:…" bookmark, "p:12" plan day, "m:owen-works" module, "s" settings,
// "ps" plan start). `track()` stamps each key when its value changes and
// records a tombstone when it disappears, so two devices merge item by item:
// the newer change wins, deletions included.
import { GOOGLE } from "./config.js";

const FILE = "rust-sword-sync.json";
const SCOPE = "openid email https://www.googleapis.com/auth/drive.appdata";
// settings that belong to one device (screen size, panes) are not synced
const LOCAL_SETTINGS = ["fontSize", "studyWidth", "showBible", "showStudy", "skipVersion"];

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
  for (const m of U.modules || []) out[`m:${m.abbr}`] = m;
  const s = { ...(U.settings || {}) };
  for (const k of LOCAL_SETTINGS) delete s[k];
  out.s = s;
  return out;
}

function applyItems(U, it) {
  U.notes = {}; U.highlights = {}; U.bookmarks = []; U.modules = [];
  U.plan = { ...(U.plan || {}), done: {} };
  delete U.plan.start;
  const local = Object.fromEntries(LOCAL_SETTINGS.filter((k) => k in (U.settings || {})).map((k) => [k, U.settings[k]]));
  for (const [k, v] of Object.entries(it)) {
    const [kind, id] = [k.slice(0, k.indexOf(":") >>> 0), k.slice(k.indexOf(":") + 1)];
    if (k === "s") U.settings = { ...U.settings, ...v, ...local };
    else if (k === "ps") U.plan.start = v;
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

/**
 * Pull, merge and push. Returns { changedLocal } so the app can re-render.
 * `U` is mutated in place when the merge brings in remote changes.
 */
export async function syncNow(U) {
  const local = snapshot(U);
  const file = await findFile();
  let remote = null;
  if (file) remote = await (await drive(`/drive/v3/files/${file.id}?alt=media`)).json().catch(() => null);
  const merged = remote ? merge(local, remote) : local;
  const changedLocal = enc(merged.items) !== enc(local.items);
  if (changedLocal) {
    applyItems(U, merged.items);
    U.sync = { ts: merged.ts, dead: merged.dead, last: Object.fromEntries(Object.entries(items(U)).map(([k, v]) => [k, enc(v)])) };
  } else {
    U.sync.ts = merged.ts; U.sync.dead = merged.dead;
  }
  if (!remote || enc(remote.items) !== enc(merged.items) || enc(remote.dead) !== enc(merged.dead)) {
    await upload(file?.id, { ...merged, updated: new Date().toISOString() });
  }
  return { changedLocal };
}
export const _test = { merge, snapshot, applyItems, items };

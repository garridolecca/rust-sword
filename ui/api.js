// Platform adapter: the same `rpc(cmd, args)` API on desktop (Tauri) and web (WASM).
// On Android the app runs the same WebAssembly engine as the web app, reading
// the data bundled with its web assets; only the desktop uses the native engine.
const isAndroid = /Android/i.test(navigator.userAgent);
// iPadOS reports itself as a Mac; a touch screen tells them apart
const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isMobile = isAndroid || isIOS;
const tauri = window.__TAURI__ && !isMobile ? window.__TAURI__ : null;
export const platform = window.__TAURI__ ? (isAndroid ? "android" : isIOS ? "ios" : "desktop") : "web";

let engine = null;
let enginePromise = null;
const pending = new Map();
let onLoading = () => {};
export function setLoadingHandler(fn) { onLoading = fn; }

async function ensureEngine() {
  if (engine) return engine;
  if (!enginePromise) {
    enginePromise = (async () => {
      const mod = await import("./pkg/rsword_wasm.js");
      await mod.default();
      engine = new mod.Engine();
      return engine;
    })();
  }
  return enginePromise;
}

const FILE_LABELS = {
  "manifest.json": "library index",
  "strongs.json": "Strong's lexicon",
  "xrefs.json": "cross references",
};

// ---------------------------------------------------------------- modules
// id -> { base, gz, title } for installed modules (set by the app)
const moduleInfo = new Map();
export function setModuleInfo(list) {
  moduleInfo.clear();
  for (const m of list) moduleInfo.set(m.abbr, m);
}

const MODULE_CACHE = "rust-sword-modules-v1";

/** Download one module file (`<BB>.json`), transparently un-gzipping. */
export async function fetchModuleFile(id, file, { cache = true } = {}) {
  const m = moduleInfo.get(id);
  if (!m) throw new Error(`module ${id} is not installed`);
  // the version stamp makes an updated module bypass old cached copies
  const url = `${m.base}/${file}${m.gz ? ".gz" : ""}?v=${encodeURIComponent(m.stamp || "1")}`;
  let res = null, store = null;
  if (cache && "caches" in window) {
    try { store = await caches.open(MODULE_CACHE); res = await store.match(url); } catch {}
  }
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error(`${id}/${file}: HTTP ${res.status}`);
    if (store) { try { await store.put(url, res.clone()); } catch {} }
  }
  if (!m.gz) return res.text();
  const stream = res.body.pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

/** Fetch JSON (optionally .gz) with the module cache; used by the book reader. */
export async function fetchJsonCached(url, { gz = false } = {}) {
  let res = null, store = null;
  if ("caches" in window) {
    try { store = await caches.open(MODULE_CACHE); res = await store.match(url); } catch {}
  }
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (store) { try { await store.put(url, res.clone()); } catch {} }
  }
  if (!gz) return res.json();
  return JSON.parse(await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text());
}

export async function dropModuleCache(id) {
  const m = moduleInfo.get(id);
  if (!m || !("caches" in window)) return;
  try {
    const store = await caches.open(MODULE_CACHE);
    for (const req of await store.keys()) if (req.url.startsWith(m.base + "/")) await store.delete(req);
  } catch {}
}

function loadFile(name) {
  if (!pending.has(name)) {
    pending.set(name, (async () => {
      const mod = name.match(/^mod\/([^/]+)\/(.+)$/);
      const what = mod ? (moduleInfo.get(mod[1])?.title || mod[1]) : (FILE_LABELS[name] || name.replace(/\.json$/, "").replace(/^(bible|comm|dict)-/, "").toUpperCase());
      onLoading(true, `Downloading ${what}…`);
      try {
        if (mod) {
          const text = await fetchModuleFile(mod[1], mod[2]);
          if (tauri) await tauri.core.invoke("module_save", { id: mod[1], name: mod[2], data: text });
          else engine.loadFile(name, text);
        } else {
          const res = await fetch(`data/${name}`);
          if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
          engine.loadFile(name, await res.text());
        }
      } finally {
        pending.delete(name);
        onLoading(false);
      }
    })());
  }
  return pending.get(name);
}

export async function rpc(cmd, args = {}) {
  let r;
  // on the desktop the engine reads files itself; it only asks for module
  // files that are not downloaded yet
  for (let i = 0; i < 300; i++) {
    if (tauri) {
      r = await tauri.core.invoke("rpc", { cmd, args });
    } else {
      await ensureEngine();
      r = JSON.parse(engine.rpc(cmd, JSON.stringify(args)));
    }
    if (!r.need) break;
    if (tauri && !r.need.startsWith("mod/")) break;
    await loadFile(r.need);
  }
  if (r.error) throw new Error(r.error);
  if (r.need) throw new Error(`could not load ${r.need}`);
  return r.ok;
}

// ---------------------------------------------------------------- user data
const LS_KEY = "rust-sword-user";

export function invokeDesktop(cmd, args) {
  return tauri ? tauri.core.invoke(cmd, args) : Promise.resolve(null);
}

export async function loadUser() {
  try {
    const text = tauri ? await tauri.core.invoke("user_load") : localStorage.getItem(LS_KEY);
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
}

let saveTimer = null;
export function saveUser(data) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const text = JSON.stringify(data);
    try {
      if (tauri) await tauri.core.invoke("user_save", { data: text });
      else localStorage.setItem(LS_KEY, text);
    } catch (e) {
      console.warn("could not save user data", e);
    }
  }, 400);
}

// Platform adapter: the same `rpc(cmd, args)` API on desktop (Tauri) and web (WASM).
const tauri = window.__TAURI__;
export const platform = tauri ? "desktop" : "web";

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

function loadFile(name) {
  if (!pending.has(name)) {
    pending.set(name, (async () => {
      onLoading(true, `Downloading ${FILE_LABELS[name] || name.replace(/\.json$/, "").replace(/^(bible|comm|dict)-/, "").toUpperCase()}…`);
      try {
        const res = await fetch(`data/${name}`);
        if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
        const text = await res.text();
        engine.loadFile(name, text);
      } finally {
        onLoading(false);
      }
    })());
  }
  return pending.get(name);
}

export async function rpc(cmd, args = {}) {
  let r;
  if (tauri) {
    r = await tauri.core.invoke("rpc", { cmd, args });
  } else {
    await ensureEngine();
    for (let i = 0; i < 10; i++) {
      r = JSON.parse(engine.rpc(cmd, JSON.stringify(args)));
      if (!r.need) break;
      await loadFile(r.need);
    }
  }
  if (r.error) throw new Error(r.error);
  if (r.need) throw new Error(`could not load ${r.need}`);
  return r.ok;
}

// ---------------------------------------------------------------- user data
const LS_KEY = "rust-sword-user";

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

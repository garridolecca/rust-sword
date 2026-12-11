//! WebAssembly façade: the browser gets the same `rpc` API as the desktop app.
use rsword_core::Library;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Engine {
    lib: Library,
}

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Engine {
        Engine { lib: Library::new() }
    }

    /// Feed a fetched data file into the engine.
    #[wasm_bindgen(js_name = loadFile)]
    pub fn load_file(&mut self, name: &str, text: &str) -> Result<(), JsError> {
        self.lib.load_file(name, text).map_err(|e| JsError::new(&e))
    }

    /// JSON string in, JSON string out (`{"ok"}`, `{"need"}` or `{"error"}`).
    pub fn rpc(&mut self, cmd: &str, args: &str) -> String {
        let args = serde_json::from_str(args).unwrap_or(serde_json::Value::Null);
        self.lib.rpc(cmd, &args).to_string()
    }
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

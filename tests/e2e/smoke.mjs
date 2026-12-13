// End-to-end smoke tests: drive the real web app (dist/) in Chromium through the main flows.
//
//   npm i --no-save playwright@1.47.2 && npx playwright install chromium   (once)
//   node tests/e2e/smoke.mjs [--modules=http://localhost:8791] [--chrome]
//
// Serves dist/ on a free port itself. Study data comes from the public modules repo unless
// --modules points elsewhere. Exits non-zero when a check fails.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import { chromium } from "playwright";

const DIST = fileURLToPath(new URL("../../dist/", import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")).map(([k, v]) => [k, v ?? true]));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "");
  try {
    const body = await readFile(join(DIST, path || "index.html"));
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/index.html${args.modules ? `?modules=${encodeURIComponent(args.modules)}` : ""}`;

const browser = await chromium.launch(args.chrome ? { channel: "chrome" } : {});
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error" && !/favicon|net::ERR|Failed to load resource/.test(m.text())) errors.push(m.text()); });

let failed = 0;
async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); console.log(`ok   ${name} (${Date.now() - t0} ms)`); }
  catch (e) { failed++; console.log(`FAIL ${name}: ${e.message.split("\n")[0]}`); }
}
const goTo = async (ref) => { await page.fill("#go-input", ref); await page.press("#go-input", "Enter"); await page.waitForTimeout(600); };
const key = async (k) => { await page.locator("body").click({ position: { x: 5, y: 300 } }).catch(() => {}); await page.keyboard.press(k); };

await check("boots and shows a chapter", async () => {
  await page.goto(base);
  await page.waitForSelector("#bible-text .verse", { timeout: 30000 });
});
await check("navigates to John 3:16", async () => {
  await goTo("John 3:16");
  await page.waitForFunction(() => document.querySelector("#ref-label")?.textContent.includes("John 3"));
  await page.waitForSelector('#bible-text .verse.sel[data-v="16"]');
});
await check("this verse study page", async () => {
  await page.click('#study-tabs [data-tab="verse"]');
  await page.waitForSelector("#study-body .vs-sec", { timeout: 20000 });
});
await check("interlinear (Greek) under each verse", async () => {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("i");
  await page.waitForSelector("#bible-text .il-w", { timeout: 30000 });
  await page.keyboard.press("i");
  await page.waitForFunction(() => !document.querySelector("#bible-text .il-w"));
});
await check("lexicon + word study", async () => {
  await page.click('#study-tabs [data-tab="lexicon"]');
  await page.fill("#lex-q", "G26"); await page.press("#lex-q", "Enter");
  await page.waitForSelector("#word-study .ws-chart", { timeout: 30000 });
});
await check("passage guide", async () => {
  await page.click('#study-tabs [data-tab="guide"]');
  await page.waitForSelector("#study-body .vs-sec", { timeout: 60000 });
});
await check("word search", async () => {
  await page.click('[data-drawer="search"]');
  await page.fill("#search-q", "love one another");
  await page.selectOption("#search-mode", "all");
  await page.click("#search-form .btn");
  await page.waitForSelector("#search-results .result-meta, #search-results .hit", { timeout: 20000 });
});
await check("grammar search (aorist imperatives in John)", async () => {
  await page.selectOption("#search-mode", "grammar");
  await page.fill("#search-q", "V-AAM-*");
  await page.selectOption("#search-scope", { index: 3 });
  await page.click("#search-form .btn");
  await page.waitForSelector("#search-results .xref", { timeout: 60000 });
});
await check("creeds & confessions", async () => {
  await key("Control+k");
  await page.fill("#palette input", "Creeds"); await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
  await page.waitForSelector('[data-conf-open="westminster_confession_of_faith"]', { timeout: 20000 });
  await page.click('[data-conf-open="westminster_confession_of_faith"]');
  await page.waitForSelector(".conf-unit sup.proof", { timeout: 20000 });
});
await check("scripture memory: add and review", async () => {
  await key("Control+k");
  await page.fill("#palette input", "Scripture memory"); await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
  await page.waitForSelector("[data-mem-add]");
  await page.click("[data-mem-add]");
  await page.waitForSelector("[data-mem-start]");
  await page.click("[data-mem-start]");
  await page.click("[data-mem-show]");
  await page.click('[data-mem-grade="4"]');
});
await check("family devotions", async () => {
  await key("Control+k");
  await page.fill("#palette input", "Family devotions"); await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
  await page.waitForSelector(".family-text sup", { timeout: 20000 });
});
await check("shared link opens", async () => {
  const obj = { kind: "notes", title: "Test", notes: [[43003016, "God so loved"]] };
  const packed = deflateRawSync(Buffer.from(JSON.stringify(obj))).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await page.goto("about:blank"); await page.goto(`${base}#share=${packed}`);
  await page.waitForSelector(".shared-view .shared-body", { timeout: 30000 });
  await page.click("[data-shared-close]");
});
await check("no script errors", async () => { if (errors.length) throw new Error(errors.slice(0, 3).join(" | ")); });

await browser.close();
server.close();
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);

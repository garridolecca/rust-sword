// node tests/sync_merge.test.mjs : item-by-item merge used by Drive sync
import assert from "node:assert/strict";
import { track, _test } from "../ui/sync.js";
const { merge, snapshot, applyItems } = _test;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const user = () => ({ notes: {}, highlights: {}, bookmarks: [], modules: [], plan: { done: {} }, settings: { theme: "light", fontSize: 19 } });

// two devices start from the same synced state
const pc = user(), phone = user();
pc.notes[43003016] = { text: "God's love" }; track(pc);
const base = snapshot(pc);
applyItems(phone, base.items); phone.sync = { ts: { ...base.ts }, dead: { ...base.dead }, last: {} }; track(phone);
await sleep(5);

// PC edits the note and highlights; phone adds a bookmark, changes theme and deletes nothing
pc.notes[43003016].text = "God's love — edited on PC"; pc.highlights[19023001] = "yellow"; track(pc);
await sleep(5);
phone.bookmarks.push({ id: 45008028, text: "Rom 8:28", added: 1 }); phone.settings.theme = "dark"; phone.settings.fontSize = 24; track(phone);
await sleep(5);
// PC deletes the highlight it made, later than everything else
delete pc.highlights[19023001]; track(pc);

const m = merge(snapshot(pc), snapshot(phone));
const out = user(); applyItems(out, m.items);
assert.equal(out.notes[43003016].text, "God's love — edited on PC", "newer note edit wins");
assert.equal(out.bookmarks.length, 1, "bookmark from phone kept");
assert.equal(out.settings.theme, "dark", "newer settings win");
assert.equal(out.highlights[19023001], undefined, "deletion syncs");
assert.equal(out.settings.fontSize, 19, "device-only setting (text size) not overwritten");
assert.deepEqual(merge(snapshot(pc), snapshot(phone)).items, merge(snapshot(phone), snapshot(pc)).items, "merge is symmetric");
console.log("sync merge tests passed");

// ---- a fresh install connecting to Drive: Drive's notes AND settings come back
{
  const { restoreMerge, retireSettingsBlob } = _test;
  const old = user(); old.settings = { theme: "dark", lang: "es", fontSize: 30, hiddenTabs: ["clarke"] };
  old.notes[1001001] = { text: "In the beginning" }; old.last = { book: 43, chapter: 3, verse: 16, bibles: ["RV1909"] };
  track(old); const drive = snapshot(old);
  await sleep(5);
  const fresh = user(); fresh.settings = { theme: "light", lang: "en", fontSize: 18 };
  fresh.notes[2001001] = { text: "written before connecting" }; track(fresh);
  const m = restoreMerge(snapshot(fresh), retireSettingsBlob(drive));
  const out = user(); out.settings = { fontSize: 18 }; applyItems(out, m.items);
  assert.equal(out.settings.theme, "dark", "restore: Drive settings beat fresh defaults");
  assert.equal(out.settings.lang, "es", "restore: language restored");
  assert.deepEqual(out.settings.hiddenTabs, ["clarke"], "restore: tab choices restored");
  assert.equal(out.settings.fontSize, 18, "restore: text size stays per device");
  assert.equal(out.notes[1001001].text, "In the beginning", "restore: notes restored");
  assert.equal(out.notes[2001001].text, "written before connecting", "restore: local-only note kept");
  assert.equal(out.last.verse, 16, "restore: reading position restored");
  // an older Drive file with the all-in-one settings item still restores
  const legacy = { version: 1, items: { s: { theme: "sepia" }, "n:5": { text: "x" } }, ts: { s: 1, "n:5": 1 }, dead: {} };
  const o2 = user(); applyItems(o2, restoreMerge(snapshot(user()), retireSettingsBlob(legacy)).items);
  assert.equal(o2.settings.theme, "sepia", "restore: legacy settings item");
  // one setting changed on each device: both survive
  const a = user(), b = user(); track(a); track(b); await sleep(5);
  a.settings.theme = "dark"; track(a); await sleep(5); b.settings.lang = "es"; track(b);
  const ab = user(); applyItems(ab, merge(snapshot(a), snapshot(b)).items);
  assert.equal(ab.settings.theme, "dark", "per-setting merge keeps A's change");
  assert.equal(ab.settings.lang, "es", "per-setting merge keeps B's change");
  console.log("restore tests passed");
}

// ---- sermons, prayers and the chosen plan travel too
{
  const a = user(); a.sermons = [{ id: "s1", title: "Romans 8", items: [{ id: "i1", type: "heading", text: "No condemnation" }] }];
  a.prayers = [{ id: "p1", text: "For the church", added: 1, answered: 0 }]; a.plan = { kind: "nt90", done: { 0: 5 } };
  track(a);
  const b = user(); applyItems(b, snapshot(a).items);
  assert.equal(b.sermons[0].items[0].text, "No condemnation", "sermon synced");
  assert.equal(b.prayers[0].text, "For the church", "prayer synced");
  assert.equal(b.plan.kind, "nt90", "plan kind synced");
  console.log("sermon/prayer sync tests passed");
}

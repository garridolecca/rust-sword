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

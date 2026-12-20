import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createPrivateMode } from "../src/private-mode.js";
import { initActivity, record, setQuiet } from "../src/activity.js";
import { forgetPrivateDays, parseArgs } from "../maintenance.js";

const gate = (state) => ({
  active: () => Boolean(state.on), everyone: () => Boolean(state.on), allow: () => state.allow || [],
  deleteFinished: () => Boolean(state.deleteFinished),
});

test("private mode: only allowed accounts, finished items deleted after the delay, nothing once it is off", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-"));
  const state = { on: true, allow: [1], deleteFinished: true };
  const removed = [];
  const pm = createPrivateMode({ ownersOnly: gate(state), queueFile: path.join(dir, "q.json"), remove: async (u, ids) => removed.push([u, ...ids]), log: { log() {}, warn() {} } });
  assert.equal(pm.allowed(1), true);
  assert.equal(pm.allowed(11), false);
  assert.equal(pm.finished(11, { ids: ["x"] }), false); // someone else: never
  assert.equal(pm.finished(1, { ids: ["a", "a2"], ref: "m:a" }), true);
  await pm.tick(Date.now()); // not due yet
  assert.equal(removed.length, 0);
  await pm.tick(Date.now() + 11 * 60 * 1000);
  assert.deepEqual(removed, [[1, "a", "a2"]]);
  assert.equal(pm.pending().length, 0);
  // rewatching: dropped without deleting
  const pm2 = createPrivateMode({ ownersOnly: gate(state), queueFile: path.join(dir, "q2.json"), rewatching: () => true, remove: async () => removed.push("no"), log: { log() {}, warn() {} } });
  pm2.finished(1, { ids: ["b"], ref: "m:b" });
  await pm2.tick(Date.now() + 11 * 60 * 1000);
  assert.equal(removed.includes("no"), false);
  // turned off: the queue is dropped, nothing deleted
  pm.finished(1, { ids: ["c"] });
  state.deleteFinished = false;
  await pm.tick(Date.now() + 11 * 60 * 1000);
  assert.equal(pm.pending().length, 0);
  assert.equal(removed.length, 1);
  state.on = false;
  assert.equal(pm.allowed(1), false);
  fs.rmSync(dir, { recursive: true });
});

test("off clears the allowed accounts watch log from the private days only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmdb-"));
  const file = path.join(dir, "t.db");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE watch_log (user_id INTEGER, day TEXT, ref TEXT, first_at INTEGER, last_at INTEGER)");
  const since = Date.parse("2026-12-17T12:00:00Z");
  const put = db.prepare("INSERT INTO watch_log VALUES (?, ?, ?, ?, ?)");
  put.run(1, "d", "old", since - 1000, since - 1000);
  put.run(1, "d", "new", since + 1000, since + 1000);
  put.run(11, "d", "hers", since + 1000, since + 1000);
  db.close();
  assert.equal(forgetPrivateDays({ everyone: true, allow: [1], privateSince: new Date(since).toISOString() }, file), 1);
  const check = new DatabaseSync(file);
  const left = check.prepare("SELECT ref FROM watch_log ORDER BY ref").all().map((r) => r.ref);
  check.close();
  assert.deepEqual(left, ["hers", "old"]);
  assert.equal(forgetPrivateDays({ everyone: true, allow: [] , since: new Date(since).toISOString() }, file), 0);
  assert.equal(parseArgs(["owners", "--delete-finished"]).deleteFinished, true);
  fs.rmSync(dir, { recursive: true });
});

test("activity keeps nothing for an allowed account, also lines Lilin writes for them itself", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lilin-quiet-"));
  initActivity({ dataDir: dir });
  setQuiet((email) => email === "me@example.com");
  try {
    record({ headers: {} }, "slow", "A Film (no seeders)", { user: "me@example.com" });
    record({ headers: {} }, "slow", "Other Film (no seeders)", { user: "you@example.com" });
    const text = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("");
    assert.doesNotMatch(text, /A Film/);
    assert.match(text, /Other Film/);
  } finally { setQuiet(null); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("DELETE_FINISHED while open: anyone's finish is queued, remove is told it's the open rule; off again = nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-"));
  const state = { on: false };
  let everyone = true;
  const removed = [];
  const pm = createPrivateMode({ ownersOnly: gate(state), queueFile: path.join(dir, "q.json"), everyone: () => everyone,
    remove: async (u, ids, opts) => removed.push([u, ids, opts]), log: { log() {}, warn() {} } });
  assert.equal(pm.deletesFor(7), true);
  assert.equal(pm.finished(7, { ids: ["b"], ref: "m:b" }), true);
  await pm.tick(Date.now() + 11 * 60 * 1000);
  assert.deepEqual(removed, [[7, ["b"], { open: true }]]);
  everyone = false;
  assert.equal(pm.deletesFor(7), false);
  assert.equal(pm.finished(7, { ids: ["c"] }), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClosedNotify, validEmail } from "../src/closed-notify.js";

test("sign-ups land in the main file and on every mounted backup disk, never on unmounted ones", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "closed-notify-"));
  const a = path.join(dir, "diskA"), b = path.join(dir, "diskB");
  fs.mkdirSync(a); fs.mkdirSync(b);
  const n = createClosedNotify({ file: path.join(dir, "main", "closed-notify.json"), backupRoots: [a, b], isMount: (r) => r === a });
  assert.equal(n.add("Someone@Example.com ", "sv"), "added");
  assert.equal(n.add("someone@example.com", "en"), "known");
  assert.equal(n.add("not-an-email", "en"), "invalid");
  const main = JSON.parse(fs.readFileSync(path.join(dir, "main", "closed-notify.json"), "utf8"));
  assert.deepEqual(main.emails.map((e) => [e.email, e.lang]), [["someone@example.com", "sv"]]);
  assert.ok(fs.existsSync(path.join(a, "lilin-backup", "closed-notify.json")));
  assert.ok(!fs.existsSync(path.join(b, "lilin-backup")));
  // main file gone: the list comes back from the copy
  fs.rmSync(path.join(dir, "main"), { recursive: true });
  assert.equal(n.load().emails.length, 1);
  fs.rmSync(dir, { recursive: true });
});

test("validEmail", () => {
  assert.ok(validEmail("a.b@c.se"));
  assert.ok(!validEmail("a@b"));
  assert.ok(!validEmail("a b@c.se"));
  assert.ok(!validEmail("<x>@c.se"));
});

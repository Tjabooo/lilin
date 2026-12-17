import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createOnceLinks, oncePage, ONCE_PATH } from "../src/once-link.js";

test("one-time sign-in links work once, expire, and store only a hash", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "once-"));
  const file = path.join(dir, "once-links.json");
  const links = createOnceLinks(file);
  const token = links.create(80);
  assert.match(`/c/once/${token}`, ONCE_PATH);
  assert.ok(!fs.readFileSync(file, "utf8").includes(token), "token itself is never written");
  assert.deepEqual(links.check(token), { ok: true, userId: 80 }); // looking doesn't spend it (link previews)
  assert.deepEqual(links.check(token), { ok: true, userId: 80 });
  assert.deepEqual(links.check(token, { spend: true }), { ok: true, userId: 80 });
  assert.deepEqual(links.check(token, { spend: true }), { ok: false, why: "used" });
  assert.deepEqual(links.check("x".repeat(43)), { ok: false, why: "unknown" });
  const old = links.create(80, -1000);
  assert.deepEqual(links.check(old, { spend: true }), { ok: false, why: "expired" });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the link page escapes names and only posts from its button", () => {
  const html = oncePage({ title: "Sign in as <b>", body: "x", button: "Sign in" });
  assert.ok(html.includes("&lt;b&gt;") && !html.includes("<b>"));
  assert.match(html, /<form method="post">/);
  assert.ok(!oncePage({ title: "t", body: "b" }).includes("<form"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeSnapshot, diffSnapshots, fetchSnapshot, SnapshotError }
  from "../src/snapshot-diff.js";

const page = (body, ts) => `<html><head><style>x{}</style>
<script>track(${ts})</script></head><body>
<nav>menu ${ts}</nav><header>head</header>
<main><h1>Launchpad</h1><p>${body}</p>
<p>Updated 2026-12-27T12:00:00Z · 12,345 views</p></main>
<footer>foot ${ts}</footer><!-- c ${ts} --></body></html>`;

test("HTML noise (script/nav/footer/timestamp/counter) -> zero change", () => {
  const a = makeSnapshot("html", page("Alpha round opens soon.", 111));
  const b = makeSnapshot("html", page("Alpha round opens soon.", 222));
  assert.equal(a.hash, b.hash);
  const d = diffSnapshots(a, b);
  assert.equal(d.status, "unchanged");
  assert.deepEqual(d.added, []); assert.deepEqual(d.removed, []);
});

test("HTML real change hits paragraph", () => {
  const a = makeSnapshot("html", page("Alpha round opens soon.", 1));
  const b = makeSnapshot("html", page("Alpha round is now live.", 1));
  const d = diffSnapshots(a, b);
  assert.equal(d.status, "changed");
  assert.ok(d.added.some((p) => p.includes("now live")));
  assert.ok(d.removed.some((p) => p.includes("opens soon")));
});

test("JSON key order irrelevant, volatile fields filtered", () => {
  const a = makeSnapshot("json",
    { b: 2, a: 1, timestamp: 111, nested: { updated_at: "x", v: 3 } });
  const b = makeSnapshot("json",
    { timestamp: 999, nested: { v: 3, updated_at: "y" }, a: 1, b: 2 });
  assert.equal(a.hash, b.hash);
  const c = makeSnapshot("json", { a: 1, b: 3 });
  const d = diffSnapshots(a, c);
  assert.equal(d.status, "changed");
  assert.ok(d.modified.some((m) => m.key === "b"));
});

test("threshold and maxChanges cap", () => {
  const prev = makeSnapshot("json", { a: "x".repeat(100) });
  const next = makeSnapshot("json",
    { a: "y".repeat(100), b: "tiny", c: "tiny2", d: "tiny3" });
  const d = diffSnapshots(prev, next, { minChangeChars: 50, maxChanges: 1 });
  assert.ok(d.added.length <= 1);
  assert.ok(!d.added.some((p) => p.includes("tiny")));
  const many = diffSnapshots(
    makeSnapshot("json", { a: 1 }),
    makeSnapshot("json", Object.fromEntries(
      Array.from({ length: 80 }, (_, i) => [`k${i}`, "v".repeat(60)]))),
    { maxChanges: 5 });
  assert.ok(many.added.length <= 5);
  assert.equal(many.truncated, true);
});

test("bad response / empty / malformed = BLOCKED, never unchanged", async () => {
  assert.throws(() => makeSnapshot("html", ""),
    (e) => e instanceof SnapshotError && e.status === "BLOCKED");
  assert.throws(() => makeSnapshot("html", "plain text no tags"),
    /html_bad_shape/);
  assert.throws(() => makeSnapshot("json", "{oops"), /json_bad_shape/);
  const fetchFn = async () => ({ ok: false, status: 503,
    text: async () => "down" });
  const r = await fetchSnapshot("https://example.invalid/x",
    { kind: "html", fetchFn });
  assert.equal(r.status, "BLOCKED"); assert.equal(r.http, 503);
  const empty = await fetchSnapshot("https://example.invalid/x",
    { kind: "html", fetchFn: async () => ({ ok: true, status: 200,
      text: async () => "  " }) });
  assert.equal(empty.status, "BLOCKED"); assert.equal(empty.error, "empty_body");
});

test("CLI: no args exit2 usage; bad kind exit2", () => {
  const script = fileURLToPath(new URL("../scripts/snapshot-diff.mjs",
    import.meta.url));
  const run = (args) => spawnSync(process.execPath, [script, ...args],
    { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(run([]).status, 2);
  assert.match(run([]).stdout, /usage/);
  assert.equal(run(["--url=https://example.invalid", "--kind=yolo"]).status, 2);
});

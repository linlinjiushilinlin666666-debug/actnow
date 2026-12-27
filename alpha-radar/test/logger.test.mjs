import { test } from "node:test";
import assert from "node:assert/strict";
import { logLine, redactValue, BlockedError, classifyError, backoffMs } from "../src/logger.js";
test("logLine structured + redacts secrets", () => {
  const s = logLine("info", "source.ok", { source: "bnb", api_key: "sk-real", nested: { token: "t" } }, new Date("2026-12-27T00:00:00Z"));
  const o = JSON.parse(s);
  assert.equal(o.ts, "2026-12-27T00:00:00.000Z"); assert.equal(o.api_key, "***"); assert.equal(o.nested.token, "***");
  assert.ok(!s.includes("sk-real"));
});
test("bad level/event rejected", () => { assert.throws(() => logLine("x", "e")); assert.throws(() => logLine("info", "")); });
test("BlockedError + classify network/429 as BLOCKED, other FAIL", () => {
  assert.equal(classifyError(new BlockedError("missing key")).status, "BLOCKED");
  assert.equal(classifyError(Object.assign(new Error("dns"), { code: "ENOTFOUND" })).status, "BLOCKED");
  assert.equal(classifyError(Object.assign(new Error("rl"), { status: 429 })).reason, "rate_limited");
  assert.equal(classifyError(new Error("bug")).status, "FAIL");
});
test("backoff exponential capped", () => {
  assert.equal(backoffMs(0), 1000); assert.equal(backoffMs(2), 4000); assert.equal(backoffMs(99), 60000);
  assert.throws(() => backoffMs(-1));
});
test("redactValue arrays/objects", () => assert.deepEqual(redactValue("", { a: [{ secret: 1 }] }), { a: [{ secret: "***" }] }));

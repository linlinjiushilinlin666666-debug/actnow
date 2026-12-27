import { test } from "node:test";
import assert from "node:assert/strict";
import { runSelfCheck, STAGE0_TASKS } from "../src/selfcheck.js";
import { createRegistry } from "../src/source-health.js";

const t0 = new Date("2026-12-27T08:00:00Z");
const fullEnv = {
  DATABASE_URL: "postgres://example.invalid/db",
  SUPABASE_URL: "https://example.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "probe-secret-value",
  BNB_RPC_WSS: "wss://example.invalid",
  BNB_RPC_HTTPS: "https://example.invalid",
};
function freshRegistry() {
  const r = createRegistry();
  r.register({ id: "bnb-blocks", kind: "wss", staleAfterMs: 60000 });
  r.success("bnb-blocks", t0);
  return r;
}

test("full config + fresh source => PASS, secret never echoed", () => {
  const out = runSelfCheck({ env: fullEnv, registry: freshRegistry(), now: t0 });
  assert.equal(out.status, "PASS");
  assert.ok(out.checks.every((c) => c.status === "PASS"));
  assert.ok(!JSON.stringify(out).includes("probe-secret-value"));
  assert.equal(out.config.SUPABASE_SERVICE_ROLE_KEY, "***");
});

test("missing env => BLOCKED listing keys, internal probes still PASS", () => {
  const out = runSelfCheck({ env: {}, registry: freshRegistry(), now: t0 });
  assert.equal(out.status, "BLOCKED");
  const cfg = out.checks.find((c) => c.id === "config");
  assert.equal(cfg.status, "BLOCKED");
  assert.match(cfg.detail, /DATABASE_URL/);
  assert.equal(out.checks.find((c) => c.id === "logger_redaction").status, "PASS");
});

test("no registry / stale source => BLOCKED, never no-news", () => {
  assert.equal(runSelfCheck({ env: fullEnv, now: t0 }).status, "BLOCKED");
  const stale = runSelfCheck({ env: fullEnv, registry: freshRegistry(), now: new Date(t0.getTime() + 61000) });
  assert.equal(stale.status, "BLOCKED");
  assert.match(stale.checks.find((c) => c.id === "source_health").detail, /bnb-blocks/);
});

test("stage0 manifest covers T00-T04 and checks are complete", () => {
  const out = runSelfCheck({ env: {}, now: t0 });
  assert.deepEqual(out.stage0Tasks, STAGE0_TASKS);
  assert.deepEqual(out.checks.map((c) => c.id),
    ["config", "logger_redaction", "error_taxonomy", "backoff", "source_health"]);
});

test("placeholder config is BLOCKED not ready", () => {
  const out = runSelfCheck({ env: { ...fullEnv, BNB_RPC_WSS: "<your-wss>" }, registry: freshRegistry(), now: t0 });
  assert.equal(out.status, "BLOCKED");
  assert.match(out.checks.find((c) => c.id === "config").detail, /BNB_RPC_WSS/);
});

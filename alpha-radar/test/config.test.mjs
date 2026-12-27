import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, redactConfig } from "../src/config.js";

const full = {
  DATABASE_URL: "postgres://u:p@host/db", SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "secret-value",
  BNB_RPC_WSS: "wss://example.invalid", BNB_RPC_HTTPS: "https://example.invalid",
};
test("full required config is ready, schema fallback applied", () => {
  const c = loadConfig(full);
  assert.equal(c.ready, true); assert.equal(c.values.ALPHA_RADAR_SCHEMA, "alpha_radar");
});
test("missing required => BLOCKED entries, not ready", () => {
  const c = loadConfig({});
  assert.equal(c.ready, false);
  assert.ok(c.blocked.some(b => b.key === "DATABASE_URL" && b.reason === "missing"));
});
test("placeholder values are blocked, not accepted", () => {
  const c = loadConfig({ ...full, BNB_RPC_WSS: "wss://<provider>" });
  assert.equal(c.ready, false);
  assert.ok(c.blocked.some(b => b.key === "BNB_RPC_WSS" && b.reason === "placeholder"));
});
test("bad URL format blocked", () => {
  const c = loadConfig({ ...full, BNB_RPC_HTTPS: "http://insecure" });
  assert.ok(c.blocked.some(b => b.reason === "invalid_format"));
});
test("redact never leaks secrets", () => {
  const r = redactConfig(loadConfig(full));
  assert.equal(r.SUPABASE_SERVICE_ROLE_KEY, "***");
  assert.equal(JSON.stringify(r).includes("secret-value"), false);
});

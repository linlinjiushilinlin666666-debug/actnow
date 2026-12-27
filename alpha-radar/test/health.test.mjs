import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { recordHealth, evaluateComponents, advanceCursor, planBackfill, HealthError } from "../src/health.js";

test("health record + evaluate ok/degraded/down/stale/never", async () => {
  const repo = createMemoryRepository();
  const now = "2026-12-27T09:00:00Z";
  await recordHealth(repo, { component: "bsc-wss", status: "ok", lastBlock: 100, lagSeconds: 1.2, now });
  await recordHealth(repo, { component: "github-poller", status: "degraded", error: "rate_limited", now });
  let v = await evaluateComponents(repo, [
    { component: "bsc-wss", maxAgeSec: 300 },
    { component: "github-poller", maxAgeSec: 300 },
    { component: "telegram", maxAgeSec: 300 },
  ], { now });
  assert.equal(v.status, "down");
  assert.equal(v.components[0].status, "ok");
  assert.equal(v.components[1].status, "degraded");
  assert.deepEqual(v.components[2].reasons, ["never_reported"]);
  assert.equal(v.components[2].blocked, true);
  v = await evaluateComponents(repo, [{ component: "bsc-wss", maxAgeSec: 60 }],
    { now: "2026-12-27T09:02:00Z" });
  assert.equal(v.components[0].status, "down");
  assert.deepEqual(v.components[0].reasons, ["stale_report"]);
});

test("bad health input rejected", async () => {
  const repo = createMemoryRepository();
  await assert.rejects(recordHealth(repo, { component: "Bad Name", status: "ok" }), HealthError);
  await assert.rejects(recordHealth(repo, { component: "x", status: "fine" }), HealthError);
  await assert.rejects(recordHealth(repo, { component: "x", status: "ok", error: "boom" }), HealthError);
  await assert.rejects(recordHealth(repo, { component: "x", status: "ok", lastBlock: -1 }), HealthError);
});

test("cursor monotonic + backfill plan", async () => {
  const repo = createMemoryRepository();
  await advanceCursor(repo, { sourceName: "bsc-wss", chain: "bnb", lastBlock: 100 });
  const c = await advanceCursor(repo, { sourceName: "bsc-wss", lastBlock: 100 });
  assert.equal(c.chain, "bnb");
  await assert.rejects(advanceCursor(repo, { sourceName: "bsc-wss", lastBlock: 99 }),
    (e) => e.reasons.includes("cursor_regression"));
  assert.deepEqual(planBackfill(100, 100), { ranges: [], totalBlocks: 0, upToDate: true });
  const plan = planBackfill(100, 5100, 2000);
  assert.equal(plan.totalBlocks, 5000);
  assert.deepEqual(plan.ranges, [
    { fromBlock: 101, toBlock: 2100 },
    { fromBlock: 2101, toBlock: 4100 },
    { fromBlock: 4101, toBlock: 5100 },
  ]);
  assert.throws(() => planBackfill(null, 10), HealthError);
});

test("postgrest health/cursor shape, key not leaked", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const body = url.includes("source_cursors") && init.method === "GET" ? []
      : [{ id: 1, source_name: "bsc-wss", component: "bsc-wss", status: "ok" }];
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const repo = createPostgrestRepository({ url: "https://x.supabase.co", serviceRoleKey: "SECRET", fetchImpl });
  await recordHealth(repo, { component: "bsc-wss", status: "ok" });
  await advanceCursor(repo, { sourceName: "bsc-wss", chain: "bnb", lastBlock: 5 });
  assert.ok(calls.some((c) => c.url.includes("/system_health")));
  assert.ok(calls.some((c) => c.url.includes("source_cursors?on_conflict=source_name")));
  for (const c of calls) assert.ok(!c.url.includes("SECRET") && !(c.init.body || "").includes("SECRET"));
});

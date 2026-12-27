import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository, createPostgrestRepository }
  from "../src/repository.js";
import { SNAPSHOT_TARGETS } from "../src/snapshot-targets.js";
import { collectTarget } from "../src/snapshot-collect.js";

const target = SNAPSHOT_TARGETS[0];
const html = (body) =>
  `<html><body><main><p>${body}</p></main></body></html>`;
const fetchOk = (body) => async () => ({ ok: true, status: 200,
  text: async () => html(body) });

test("fixed target list shape and unique ids", () => {
  assert.equal(SNAPSHOT_TARGETS.length, 3);
  assert.equal(new Set(SNAPSHOT_TARGETS.map((t) => t.id)).size, 3);
  for (const t of SNAPSHOT_TARGETS) {
    assert.match(t.url, /^https:\/\//);
    assert.equal(t.kind, "html");
    assert.equal(t.interval_sec, 3600);
    assert.equal(t.min_change_chars, 20);
    assert.equal(t.max_changes, 50);
    assert.equal(t.enabled, true);
    assert.match(t.measured_hash, /^[0-9a-f]{64}$/);
  }
});

test("baseline then unchanged then changed counts", async () => {
  const repo = createMemoryRepository();
  const body1 = "Alpha launch announcement paragraph one is here.";
  const r1 = await collectTarget(repo, target, { fetchFn: fetchOk(body1) });
  assert.equal(r1.baseline, true); assert.equal(r1.changed, false);
  const r2 = await collectTarget(repo, target, { fetchFn: fetchOk(body1) });
  assert.equal(r2.baseline, false); assert.equal(r2.changed, false);
  assert.equal(r2.changed_counts.total, 0);
  const r3 = await collectTarget(repo, target,
    { fetchFn: fetchOk("Beta launch announcement paragraph changed now.") });
  assert.equal(r3.changed, true);
  assert.equal(r3.changed_counts.added, 1);
  assert.equal(r3.changed_counts.removed, 1);
  const runs = await repo.listSnapshotRuns({ targetId: target.id });
  assert.equal(runs.length, 3);
  assert.ok(!JSON.stringify(runs).includes("Alpha launch")); // no body stored
  const latest = await repo.getLatestOkSnapshotRun(target.id);
  assert.equal(latest.hash, r3.hash);
});

test("blocked fetch writes blocked row, never fake unchanged", async () => {
  const repo = createMemoryRepository();
  const r = await collectTarget(repo, target, { fetchFn: async () =>
    ({ ok: false, status: 503, text: async () => "down" }) });
  assert.equal(r.status, "blocked"); assert.equal(r.http, 503);
  const runs = await repo.listSnapshotRuns({ targetId: target.id });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, "blocked");
  assert.equal(runs[0].changed, false);
  assert.equal(await repo.getLatestOkSnapshotRun(target.id), null);
  // next ok run after only-blocked history is still baseline
  const r2 = await collectTarget(repo, target,
    { fetchFn: fetchOk("First good paragraph after blocked run here.") });
  assert.equal(r2.baseline, true);
});

test("postgrest snapshot calls shape", async () => {
  const calls = [];
  const repo = createPostgrestRepository({ url: "https://db.example",
    serviceRoleKey: "k", schema: "alpha_radar",
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method,
        profile: init.headers["Accept-Profile"] ??
          init.headers["Content-Profile"] });
      return { ok: true, status: 200,
        text: async () => JSON.stringify([{ id: 7 }]) };
    } });
  await repo.insertSnapshotRun({ target_id: "x", status: "ok" });
  await repo.getLatestOkSnapshotRun("x");
  await repo.listSnapshotRuns({ targetId: "x", limit: 5 });
  assert.match(calls[0].url, /\/rest\/v1\/snapshot_runs$/);
  assert.equal(calls[0].method, "POST");
  assert.match(calls[1].url, /snapshot_runs\?target_id=eq\.x&status=eq\.ok/);
  assert.match(calls[1].url, /order=id\.desc&limit=1/);
  assert.match(calls[2].url, /limit=5/);
});

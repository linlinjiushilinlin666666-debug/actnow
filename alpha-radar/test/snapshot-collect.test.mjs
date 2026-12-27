import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository, createPostgrestRepository }
  from "../src/repository.js";
import { SNAPSHOT_TARGETS } from "../src/snapshot-targets.js";
import { collectTarget } from "../src/snapshot-collect.js";
import { orchestratePending } from "../src/orchestrate.js";
import { ingest } from "../src/ingest.js";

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

test("T32 changed over threshold ingests once, payload summary only", async () => {
  const repo = createMemoryRepository();
  const calls = [];
  const ingestFn = async (r, input) => { calls.push(input);
    return { status: "created", rawItemId: 11, eventId: 22 }; };
  await collectTarget(repo, target,
    { fetchFn: fetchOk("Alpha launch announcement paragraph one is here."),
      ingestFn });
  assert.equal(calls.length, 0); // baseline no ingest
  const r = await collectTarget(repo, target,
    { fetchFn: fetchOk("Beta launch announcement paragraph changed now."),
      ingestFn });
  assert.equal(calls.length, 1);
  const input = calls[0];
  assert.equal(input.sourceType, "official_api");
  assert.equal(input.sourceName, `snapshot:${target.id}`);
  assert.equal(input.externalId, `${target.id}:${r.hash}`);
  assert.equal(input.roundId, `snapshot-${r.hash.slice(0, 16)}`);
  assert.equal(input.projectName, undefined);
  assert.equal(input.module, "launch");
  assert.equal(input.eventType, "other");
  assert.deepEqual(Object.keys(input.payload).sort(),
    ["changed_counts", "hash", "paragraphs", "prev_hash", "target_id",
     "target_name", "truncated", "url"]);
  assert.ok(!JSON.stringify(input.payload).includes("Beta launch"));
  assert.deepEqual(r.ingest, { status: "created", rawItemId: 11, eventId: 22 });
  // rerun same hash: zero new ingest
  const r2 = await collectTarget(repo, target,
    { fetchFn: fetchOk("Beta launch announcement paragraph changed now."),
      ingestFn });
  assert.equal(r2.changed, false);
  assert.equal(calls.length, 1);
  const health = await repo.listHealth(`collector-snapshot-${target.id}`);
  assert.ok(health.length >= 3);
  assert.ok(health.every((h) => h.status === "ok"));
  assert.ok(health.every((h) => h.collect_latency_ms != null));
});

test("T32 below-threshold change: no ingest, health ok", async () => {
  const repo = createMemoryRepository();
  let calls = 0;
  const ingestFn = async () => { calls++;
    return { status: "created", rawItemId: 1, eventId: 1 }; };
  await collectTarget(repo, target,
    { fetchFn: fetchOk("Short one."), ingestFn });
  const r = await collectTarget(repo, target,
    { fetchFn: fetchOk("Short two."), ingestFn });
  assert.equal(r.changed, true);
  assert.equal(r.changed_counts.total, 0);
  assert.equal(r.below_threshold, true);
  assert.equal(calls, 0);
  const health = await repo.listHealth(`collector-snapshot-${target.id}`);
  assert.equal(health[health.length - 1].status, "ok");
});

test("T32 blocked: health down, no ingest", async () => {
  const repo = createMemoryRepository();
  let calls = 0;
  const r = await collectTarget(repo, target, {
    fetchFn: async () => ({ ok: false, status: 503,
      text: async () => "down" }),
    ingestFn: async () => { calls++; } });
  assert.equal(r.status, "blocked");
  assert.equal(calls, 0);
  const health = await repo.listHealth(`collector-snapshot-${target.id}`);
  assert.equal(health[health.length - 1].status, "down");
  assert.ok(health[health.length - 1].error.length <= 80);
});

test("T32 ingest error: degraded health, result returned not thrown", async () => {
  const repo = createMemoryRepository();
  await collectTarget(repo, target,
    { fetchFn: fetchOk("Alpha launch announcement paragraph one is here.") });
  const r = await collectTarget(repo, target, {
    fetchFn: fetchOk("Beta launch announcement paragraph changed now."),
    ingestFn: async () => { throw new Error("db exploded with details"); } });
  assert.ok(r.ingest_error);
  assert.equal(r.ingest, null);
  const health = await repo.listHealth(`collector-snapshot-${target.id}`);
  assert.equal(health[health.length - 1].status, "degraded");
  assert.ok(!health[health.length - 1].error.includes("exploded"));
});

test("T33 real ingest: two consecutive changes both created, project reused", async () => {
  const repo = createMemoryRepository(); // default ingestFn = real ingest
  const pages = [
    "Alpha launch announcement paragraph one is here.",
    "Beta launch announcement paragraph changed now.",
    "Gamma launch announcement paragraph changed again.",
  ];
  const base = await collectTarget(repo, target, { fetchFn: fetchOk(pages[0]) });
  assert.equal(base.baseline, true);
  const c1 = await collectTarget(repo, target, { fetchFn: fetchOk(pages[1]) });
  assert.equal(c1.ingest.status, "created");
  const c2 = await collectTarget(repo, target, { fetchFn: fetchOk(pages[2]) });
  assert.equal(c2.ingest.status, "created");
  assert.ok(c2.ingest.eventId > c1.ingest.eventId);
  const dump = repo._dump();
  assert.equal(dump.events.length, 2);
  assert.equal(dump.raw.length, 2);
  assert.equal(dump.projects.length, 1);
  const again = await collectTarget(repo, target,
    { fetchFn: fetchOk(pages[2]) });
  assert.equal(again.changed, false);
  assert.equal(again.ingest, null);
  assert.equal(repo._dump().events.length, 2);
  assert.equal(repo._dump().raw.length, 2);
});

test("T34 snapshot changes auto-orchestrate: score+queue, idempotent", async () => {
  const repo = createMemoryRepository();
  // unrelated pending event from another source must stay untouched
  const other = await ingest(repo, { sourceType: "github",
    sourceName: "github-releases", externalId: "other-1",
    sourceUrl: "https://github.com/x/y/releases/tag/v1",
    module: "launch", eventType: "other", title: "Other pending event",
    payload: { note: "unrelated" } });
  const pages = [
    "Alpha launch announcement paragraph one is here.",
    "Beta launch announcement paragraph changed now.",
    "Gamma launch announcement paragraph changed again.",
  ];
  for (const page of pages)
    await collectTarget(repo, target, { fetchFn: fetchOk(page) });
  const source = `snapshot:${target.id}`;
  const r = await orchestratePending(repo, { source, write: true,
    senderMissing: { telegram: ["TELEGRAM_BOT_TOKEN"],
      wxpusher: ["WXPUSHER_SPT"] } });
  assert.equal(r.scanned, 2);
  assert.equal(r.evaluated, 2);
  assert.equal(r.send.status, "BLOCKED");
  const dump = repo._dump();
  assert.equal(dump.scores.length, 2);
  assert.ok(dump.scores.every((s) => s.score_version === 1));
  assert.equal(new Set(dump.scores.map((s) => s.event_id)).size, 2);
  assert.ok(dump.notifications.length >= 2);
  assert.ok(dump.notifications.every((n) =>
    ["queued", "suppressed"].includes(n.status)));
  assert.ok(!dump.notifications.some((n) => n.status === "sent"));
  // source filter: other event not scored, still pending
  assert.ok(!dump.scores.some((s) => s.event_id === other.eventId));
  const otherEvent = dump.events.find((e) => e.id === other.eventId);
  assert.equal(otherEvent.state, "DETECTED");
  // rerun: no new score/notification
  const before = { s: dump.scores.length, n: dump.notifications.length };
  const r2 = await orchestratePending(repo, { source, write: true });
  assert.equal(r2.notificationsInserted, 0);
  assert.equal(repo._dump().scores.length, before.s);
  assert.equal(repo._dump().notifications.length, before.n);
});

test("T34 no pending snapshot events: scanned 0, zero writes, not error", async () => {
  const repo = createMemoryRepository();
  const r = await orchestratePending(repo,
    { source: "snapshot:bnb-chain-blog", write: false });
  assert.equal(r.scanned, 0);
  assert.equal(r.evaluated, 0);
  assert.equal(r.notificationsInserted, 0);
  assert.equal(repo._dump().scores.length, 0);
  assert.equal(repo._dump().notifications.length, 0);
});

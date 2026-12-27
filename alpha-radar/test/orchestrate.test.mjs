import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";
import { orchestratePending } from "../src/orchestrate.js";

let n = 0;
const raw = (over = {}) => { n++; return {
  sourceType: "exchange", sourceName: "binance-announcements",
  sourceGrade: "S", externalId: `orch-${n}`, payload: { n },
  projectName: `Orch ${n}`, chain: "bnb",
  contractAddress: `0x${String(3000 + n).padStart(40, "0")}`,
  module: "launch", eventType: "ido", title: `Orch ${n} IDO`, ...over }; };

test("dry-run zero writes, missing inputs reported not invented", async () => {
  const repo = createMemoryRepository();
  await ingest(repo, raw());
  const before = JSON.stringify(repo._dump());
  const r = await orchestratePending(repo, { write: false,
    senderMissing: { telegram: ["TELEGRAM_BOT_TOKEN"] } });
  assert.equal(r.mode, "dry-run");
  assert.equal(r.scanned, 1);
  assert.equal(r.results[0].action, "would_evaluate");
  assert.ok(r.results[0].missing.value.includes("safety"));
  assert.ok(r.results[0].missing.credibility.includes("codeEvidence"));
  assert.equal(r.send.status, "BLOCKED");
  assert.equal(JSON.stringify(repo._dump()), before);
});

test("run: scores+notifications persisted, second run zero new", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await ingest(repo, raw());
  const r1 = await orchestratePending(repo, { write: true });
  assert.equal(r1.evaluated, 1);
  assert.equal(r1.results[0].scoreVersion, 1);
  assert.ok(r1.notificationsInserted >= 1);
  assert.ok(r1.results[0].notifications.rows.every((x) => x.status === "queued"));
  assert.equal((await repo.listScores(eventId)).length, 1);
  const notifCount = repo._dump().notifications.length;
  const r2 = await orchestratePending(repo, { write: true });
  assert.equal(r2.evaluated, 0);
  assert.equal(r2.notificationsInserted, 0);
  assert.equal((await repo.listScores(eventId)).length, 1);
  assert.equal(repo._dump().notifications.length, notifCount);
});

test("skip already scored incl. old score_version never overwritten", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await ingest(repo, raw());
  await repo.addScore({ event_id: eventId, event_version: 1,
    credibility_score: 10, value_score: 10, score_version: 3 });
  const r = await orchestratePending(repo, { write: true });
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.results[0].scoreVersions, [3]);
  const scores = await repo.listScores(eventId);
  assert.equal(scores.length, 1);
  assert.equal(scores[0].credibility_score, 10);
  assert.equal(repo._dump().notifications.length, 0);
});

test("limit and source filter", async () => {
  const repo = createMemoryRepository();
  await ingest(repo, raw());
  await ingest(repo, raw({ sourceName: "x-binance", sourceType: "social",
    sourceGrade: "A" }));
  await ingest(repo, raw());
  assert.equal((await orchestratePending(repo, { limit: 1 })).scanned, 1);
  const bySource = await orchestratePending(repo, { source: "x-binance" });
  assert.equal(bySource.scanned, 1);
  assert.equal((await orchestratePending(repo,
    { source: "no-such-source" })).scanned, 0);
});

test("injected inputs can reach ACTIONABLE, human gate, no send", async () => {
  const repo = createMemoryRepository();
  await ingest(repo, raw());
  const r = await orchestratePending(repo, { write: true,
    senderMissing: { wxpusher: ["WXPUSHER_SPT"] },
    inputsFor: async () => ({
      credibilityInputs: { codeEvidence: 90, timeliness: 90 },
      valueInputs: { safety: 90, teamProject: 80, tokenomicsReward: 80,
        participationCost: 90, heatCompetition: 70 },
      risk: { checker: "manual", dangerFlags: [], warningFlags: [],
        positiveIndicators: ["a", "b", "c"], evidenceCount: 3 },
      actionWindowOpen: true }) });
  assert.equal(r.results[0].state, "ACTIONABLE");
  assert.equal(r.results[0].notifications.priority, "S");
  assert.deepEqual(r.results[0].notifications.rows.map((x) => x.channel),
    ["telegram", "wxpusher"]);
  assert.equal(r.results[0].humanDecisionRequired, true);
  assert.equal(r.send.status, "BLOCKED"); // queued only, never fake-sent
  assert.ok(repo._dump().notifications.every((x) => x.status === "queued"));
  assert.equal(repo._dump().executions.length, 0);
});

test("official with window closed: WATCHING + priority A not S", async () => {
  const repo = createMemoryRepository();
  await ingest(repo, raw());
  const r = await orchestratePending(repo, { write: true,
    inputsFor: async () => ({
      credibilityInputs: { codeEvidence: 90, timeliness: 90 },
      valueInputs: { safety: 90, teamProject: 80, tokenomicsReward: 80,
        participationCost: 90, heatCompetition: 70 },
      risk: { checker: "manual", dangerFlags: [], warningFlags: [],
        positiveIndicators: ["a", "b", "c"], evidenceCount: 3 },
      actionWindowOpen: false }) });
  // Existing state machine: ACTIONABLE needs the window open, so
  // closed window lands WATCHING; official evidence still routes A.
  assert.equal(r.results[0].state, "WATCHING");
  assert.equal(r.results[0].notifications.priority, "A");
  assert.deepEqual(r.results[0].notifications.rows.map((x) => x.channel),
    ["telegram", "wxpusher"]);
});

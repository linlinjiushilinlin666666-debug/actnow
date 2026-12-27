import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { runPipeline, STAGE1_TASKS, PipelineError } from "../src/pipeline.js";

let n = 0;
const raw = (over = {}) => { n++; return {
  sourceType: "official_api", sourceName: "official", sourceGrade: "S",
  externalId: `pl-${n}`, payload: { n }, projectName: `Pipe ${n}`,
  chain: "bnb", contractAddress: `0x${String(2000 + n).padStart(40, "0")}`,
  module: "launch", eventType: "ido", title: `Pipe ${n} IDO`, ...over }; };
const evaluation = {
  credibilityInputs: { officialSource: 100, onchainEvidence: 80, codeEvidence: null, multiSource: 50, timeliness: 90 },
  valueInputs: { safety: 80, teamProject: 70, tokenomicsReward: 60, participationCost: 90, heatCompetition: null },
  risk: { checker: "manual", dangerFlags: [], warningFlags: [],
    positiveIndicators: ["a", "b", "c"], evidenceCount: 3, flags: {}, evidence: {} },
  actionWindowOpen: true,
};

test("end-to-end: ingest->ACTIONABLE->S dual-channel queued, human gate flagged", async () => {
  const repo = createMemoryRepository();
  const r = await runPipeline(repo, { raw: raw(), evaluation,
    notify: { actionWindowOpen: true } });
  assert.equal(r.status, "processed");
  assert.equal(r.evaluated.state, "ACTIONABLE");
  assert.equal(r.notifications.priority, "S");
  assert.deepEqual(r.notifications.rows.map((x) => x.channel), ["telegram", "wxpusher"]);
  assert.ok(r.notifications.rows.every((x) => x.inserted && x.status === "queued"));
  assert.equal(r.humanDecisionRequired, true); // never auto-participates
  assert.equal(r.health.status, "ok");
  assert.deepEqual(r.stage1, STAGE1_TASKS);
  assert.equal(repo._dump().decisions?.length ?? 0, 0);
});

test("duplicate raw short-circuits: no re-evaluate, no duplicate alert", async () => {
  const repo = createMemoryRepository();
  const item = raw();
  await runPipeline(repo, { raw: item, evaluation, notify: { actionWindowOpen: true } });
  const again = await runPipeline(repo, { raw: item, evaluation,
    notify: { actionWindowOpen: true } });
  assert.equal(again.status, "duplicate_raw");
  assert.equal(again.evaluated, null);
  assert.equal((await repo.listNotifications(again.ingested.eventId)).length, 2);
});

test("UNKNOWN risk: WATCHING + A priority, no human gate, health ok", async () => {
  const repo = createMemoryRepository();
  const { risk, ...noRisk } = evaluation;
  const r = await runPipeline(repo, { raw: raw(), evaluation: noRisk,
    notify: { actionWindowOpen: true } });
  assert.equal(r.evaluated.state, "WATCHING");
  assert.equal(r.evaluated.riskStatus, "UNKNOWN");
  assert.equal(r.humanDecisionRequired, false);
  assert.ok(["A", "B"].includes(r.notifications.priority));
});

test("bad input rejected", async () => {
  const repo = createMemoryRepository();
  await assert.rejects(runPipeline(repo, {}), PipelineError);
  await assert.rejects(runPipeline(null, { raw: raw() }), PipelineError);
});

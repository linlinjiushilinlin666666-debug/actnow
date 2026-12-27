import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";
import { evaluateEvent, evidenceContext } from "../src/lifecycle.js";

let n = 0;
async function seed(repo, over = {}) {
  n++;
  const addr = `0x${String(n).padStart(40, "0")}`;
  return ingest(repo, {
    sourceType: "official_api", sourceName: "official", sourceGrade: "S",
    externalId: `lc-${n}`, payload: { n }, projectName: `Proj ${n}`,
    chain: "bnb", contractAddress: addr, module: "launch",
    eventType: "ido", title: `Proj ${n} IDO`, ...over,
  });
}
const inputs = {
  credibilityInputs: { officialSource: 100, onchainEvidence: 80, codeEvidence: null, multiSource: 50, timeliness: 90 },
  valueInputs: { safety: 80, teamProject: 70, tokenomicsReward: 60, participationCost: 90, heatCompetition: null },
};
const safeRisk = { checker: "manual", dangerFlags: [], warningFlags: [],
  positiveIndicators: ["a", "b", "c"], evidenceCount: 3, flags: {}, evidence: { note: "t" } };

test("official event walks DETECTED->ACTIONABLE with persisted score+risk", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo);
  const r = await evaluateEvent(repo, eventId, { ...inputs, risk: safeRisk, actionWindowOpen: true });
  assert.equal(r.state, "ACTIONABLE");
  assert.deepEqual(r.transitions, ["DETECTED->VERIFYING", "VERIFYING->CONFIRMED",
    "CONFIRMED->SCORING", "SCORING->ACTIONABLE"]);
  assert.equal(r.credibility.score, 66.5); // missing codeEvidence counts 0, listed
  assert.deepEqual(r.credibility.missing, ["codeEvidence"]);
  assert.equal(r.riskStatus, "SAFE_INDICATORS_FOUND");
  const scores = await repo.listScores(eventId);
  assert.equal(scores.length, 1); assert.equal(scores[0].score_version, 1);
  assert.equal((await repo.listRiskChecks(eventId)).length, 1);
  assert.equal(repo._dump().stateLogs.length, 5); // ingest + 4 moves
});

test("UNKNOWN risk without manual review stops at WATCHING, never ACTIONABLE", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo);
  const r = await evaluateEvent(repo, eventId, { ...inputs, actionWindowOpen: true });
  assert.equal(r.state, "WATCHING");
  assert.equal(r.riskStatus, "UNKNOWN");
  assert.ok(r.reasons.includes("risk_unknown_needs_manual_review"));
});

test("hard veto forces SUSPICIOUS regardless of scores", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo);
  const r = await evaluateEvent(repo, eventId, { ...inputs, risk: safeRisk,
    actionWindowOpen: true, vetoFlags: { honeypotConfirmed: true } });
  assert.equal(r.state, "SUSPICIOUS");
  assert.equal(r.veto.veto, true);
  assert.ok(r.reasons[0].startsWith("hard_veto:"));
});

test("single social source cannot confirm: stops VERIFYING with reason", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo, { sourceType: "social", sourceName: "x-kol", sourceGrade: "C" });
  const r = await evaluateEvent(repo, eventId, { ...inputs });
  assert.equal(r.state, "VERIFYING");
  assert.deepEqual(r.reasons, ["insufficient_confirmation_evidence"]);
  assert.equal((await repo.listScores(eventId)).length, 0);
});

test("PENDING onchain evidence does not count toward confirmation", async () => {
  const repo = createMemoryRepository();
  const a = await seed(repo, { sourceType: "onchain", sourceName: "chain", sourceGrade: null, confirmation: "PENDING" });
  const ctx = evidenceContext(await repo.listEventSources(a.eventId));
  assert.equal(ctx.hasOnchainEvidence, false);
  assert.equal(ctx.hasOfficialSource, false);
});

test("re-evaluation from WATCHING creates score_version 2, history kept", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo);
  await evaluateEvent(repo, eventId, { ...inputs, actionWindowOpen: true });
  const r2 = await evaluateEvent(repo, eventId,
    { ...inputs, risk: safeRisk, actionWindowOpen: true });
  assert.equal(r2.state, "ACTIONABLE");
  assert.equal(r2.scoreVersion, 2);
  assert.equal((await repo.listScores(eventId)).length, 2);
});

test("missing credibility inputs stop at SCORING entry, no score row", async () => {
  const repo = createMemoryRepository();
  const { eventId } = await seed(repo);
  const r = await evaluateEvent(repo, eventId, {});
  assert.equal(r.state, "CONFIRMED");
  assert.deepEqual(r.reasons, ["credibility_inputs_not_ready"]);
  assert.equal((await repo.listScores(eventId)).length, 0);
});

test("unknown event id rejects machine-readable", async () => {
  const repo = createMemoryRepository();
  await assert.rejects(() => evaluateEvent(repo, 999), /event_not_found/);
});

test("postgrest lifecycle reads/writes shape, key never in url/body", async () => {
  const calls = [];
  let state = "DETECTED", ver = 1;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("/rpc/")) { const b = JSON.parse(init.body); state = b.p_to; ver++; }
    const body = url.includes("/scores") && init.method === "POST"
      ? [{ id: 5 }] : url.includes("/rpc/") ? true
      : url.includes("/events?") ? [{ id: 1, state, state_version: ver, version: 1 }]
      : url.includes("/event_sources") ? [{ id: 1, event_id: 1, raw_item_id: 2, source_grade: "S" }]
      : url.includes("/raw_items") ? [{ id: 2, source_type: "official_api", source_name: "official", payload: {} }]
      : [];
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const repo = createPostgrestRepository({ url: "https://x.supabase.co", serviceRoleKey: "SECRETKEY", fetchImpl });
  const r = await evaluateEvent(repo, 1, { ...inputs, actionWindowOpen: true, manualReview: true });
  assert.equal(r.state, "ACTIONABLE"); // UNKNOWN risk allowed only via explicit manualReview
  assert.ok(calls.some((c) => c.url.includes("/rest/v1/scores")));
  assert.ok(calls.every((c) => !c.url.includes("SECRETKEY") &&
    !(c.init.body || "").includes("SECRETKEY")));
  assert.ok(calls.every((c) => c.init.headers["Accept-Profile"] === "alpha_radar"));
});

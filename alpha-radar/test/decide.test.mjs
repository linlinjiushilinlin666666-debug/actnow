import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository, createPostgrestRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";
import { evaluateEvent } from "../src/lifecycle.js";
import { recordDecision, createExecution, confirmExecution,
         recordExecutionResult, cancelExecution, expireExecutions,
         hashToken, DecideError } from "../src/decide.js";

let n = 100;
async function actionable(repo) {
  n++;
  const addr = `0x${String(n).padStart(40, "0")}`;
  const { eventId } = await ingest(repo, {
    sourceType: "official_api", sourceName: "official", sourceGrade: "S",
    externalId: `dc-${n}`, payload: { n }, projectName: `Proj ${n}`,
    chain: "bnb", contractAddress: addr, module: "launch", eventType: "ido",
    title: `Proj ${n} IDO`, officialDomain: "example.com",
  });
  const r = await evaluateEvent(repo, eventId, {
    credibilityInputs: { officialSource: 100, timeliness: 90 },
    valueInputs: { safety: 80, participationCost: 90 },
    risk: { checker: "manual", positiveIndicators: ["a", "b", "c"], evidenceCount: 3 },
    actionWindowOpen: true,
  });
  assert.equal(r.state, "ACTIONABLE");
  return eventId;
}

test("participate decision + execution order + one-time confirm + result", async () => {
  const repo = createMemoryRepository();
  const eventId = await actionable(repo);
  const d = await recordDecision(repo, eventId, { choice: "participate", note: "go" });
  const { execution, confirmToken } = await createExecution(repo, eventId, {
    decisionId: d.id, actionType: "subscribe", amountPlanned: 10,
    amountUnit: "USDT", maxCost: 12, officialUrl: "https://app.example.com/join",
  });
  assert.equal(execution.status, "pending_confirm");
  assert.equal(execution.confirm_token_hash, hashToken(confirmToken));
  assert.notEqual(execution.confirm_token_hash, confirmToken); // plaintext never stored
  await assert.rejects(() => confirmExecution(repo, execution.id, "wrong"),
    (e) => e instanceof DecideError && e.reasons.includes("bad_confirm_token"));
  const confirmed = await confirmExecution(repo, execution.id, confirmToken);
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.confirm_token_hash, null); // consumed
  await assert.rejects(() => confirmExecution(repo, execution.id, confirmToken),
    /not_pending_confirm/);
  const tx = `0x${"a".repeat(64)}`;
  const done = await recordExecutionResult(repo, execution.id, { txHash: tx });
  assert.equal(done.status, "executed"); assert.equal(done.tx_hash, tx);
});

test("participate on non-ACTIONABLE and execution without decision are rejected", async () => {
  const repo = createMemoryRepository();
  n++;
  const { eventId } = await ingest(repo, {
    sourceType: "social", sourceName: "x", sourceGrade: "C",
    externalId: `dc-${n}`, payload: {}, projectName: `P${n}`, module: "launch",
    eventType: "ido", title: "t",
  });
  await assert.rejects(() => recordDecision(repo, eventId, { choice: "participate" }),
    /participate_requires_actionable:DETECTED/);
  const watch = await recordDecision(repo, eventId, { choice: "watch" });
  assert.equal(watch.choice, "watch");
  await assert.rejects(() => createExecution(repo, eventId, {}),
    (e) => e.reasons.some((r) => r.startsWith("event_not_actionable")) &&
           e.reasons.includes("participate_decision_required"));
  await assert.rejects(() => recordDecision(repo, eventId, { choice: "yolo" }), /bad_choice/);
  await assert.rejects(() => recordDecision(repo, 99999, { choice: "watch" }), /event_not_found/);
});

test("execution guards: domain mismatch, amount>maxCost, bad contract, past deadline", async () => {
  const repo = createMemoryRepository();
  const eventId = await actionable(repo);
  await recordDecision(repo, eventId, { choice: "participate" });
  await assert.rejects(() => createExecution(repo, eventId,
    { officialUrl: "https://example.com.evil.io/join" }), /official_url_domain_mismatch/);
  await assert.rejects(() => createExecution(repo, eventId,
    { amountPlanned: 20, maxCost: 10 }), /amount_exceeds_max_cost/);
  await assert.rejects(() => createExecution(repo, eventId,
    { contractAddress: "0x123" }), /bad_contract_address/);
  await assert.rejects(() => createExecution(repo, eventId,
    { deadlineAt: "2020-01-01T00:00:00Z" }), /deadline_in_past/);
  await assert.rejects(() => createExecution(repo, eventId,
    { actionType: "yolo" }), /bad_action_type/);
});

test("expired confirm, cancel, and sweep", async () => {
  const repo = createMemoryRepository();
  const eventId = await actionable(repo);
  await recordDecision(repo, eventId, { choice: "participate" });
  const deadline = new Date(Date.now() + 3600e3).toISOString();
  const a = await createExecution(repo, eventId, { deadlineAt: deadline });
  const later = new Date(Date.now() + 7200e3).toISOString();
  await assert.rejects(() => confirmExecution(repo, a.execution.id, a.confirmToken, { now: later }),
    /execution_expired/);
  assert.equal((await repo.getExecution(a.execution.id)).status, "expired");
  const b = await createExecution(repo, eventId, { deadlineAt: deadline });
  assert.equal((await cancelExecution(repo, b.execution.id)).status, "cancelled");
  const c = await createExecution(repo, eventId, { deadlineAt: deadline });
  assert.equal(await expireExecutions(repo, eventId, { now: later }), 1);
  assert.equal((await repo.getExecution(c.execution.id)).status, "expired");
});

test("postgrest shapes for decisions/executions, key never leaks", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 201,
             text: async () => JSON.stringify([{ id: 7, event_id: 3 }]) };
  };
  const repo = createPostgrestRepository({
    url: "https://x.supabase.co", serviceRoleKey: "SECRETKEY", fetchImpl });
  await repo.addDecision({ event_id: 3, choice: "participate" });
  await repo.addExecution({ event_id: 3, action_type: "mint", status: "pending_confirm" });
  await repo.updateExecution(7, { status: "confirmed" });
  assert.match(calls[0].url, /\/rest\/v1\/decisions$/);
  assert.match(calls[1].url, /\/rest\/v1\/executions$/);
  assert.match(calls[2].url, /executions\?id=eq\.7/);
  for (const c of calls) {
    assert.ok(!c.url.includes("SECRETKEY"));
    assert.ok(!(c.init.body ?? "").includes("SECRETKEY"));
  }
});

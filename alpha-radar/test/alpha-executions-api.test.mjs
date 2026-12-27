// T44 executions HTTP API tests: memory repo injected, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { ingest } from "../src/ingest.js";
import { evaluateEvent } from "../src/lifecycle.js";
import { recordDecision } from "../src/decide.js";
import { handleExecutions, handleExecutionById,
  handleExecutionConfirm, handleExecutionResult,
  handleExecutionCancel, handleExecutionsExpire } from
  "../../functions/api/_alpha-executions-lib.js";

const ENV = { ALPHA_OWNER_TOKEN: "owner-secret" };
const req = (method, path, { body, token = "owner-secret" } = {}) =>
  new Request(`https://x.test${path}`, { method,
    headers: { "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
const ctx = (request, env = ENV, params = {}) =>
  ({ request, env, params });

async function seed(repo) {
  const { eventId } = await ingest(repo, {
    sourceType: "official_api", sourceName: "official", sourceGrade: "S",
    externalId: "api-1", payload: {}, projectName: "Proj",
    chain: "bnb", contractAddress: `0x${"1".padStart(40, "0")}`,
    module: "launch", eventType: "ido", title: "Proj IDO",
    officialDomain: "example.com" });
  await evaluateEvent(repo, eventId, {
    credibilityInputs: { officialSource: 100, timeliness: 90 },
    valueInputs: { safety: 80, participationCost: 90 },
    risk: { checker: "manual",
      positiveIndicators: ["a", "b", "c"], evidenceCount: 3 },
    actionWindowOpen: true });
  await recordDecision(repo, eventId, { choice: "participate" });
  return eventId;
}

test("auth: 401 missing/wrong, 503 unconfigured, fallback token, 405/CORS", async () => {
  const repo = createMemoryRepository();
  let r = await handleExecutions(ctx(
    req("GET", "/api/alpha/executions", { token: null })), { repo });
  assert.equal(r.status, 401);
  r = await handleExecutions(ctx(
    req("GET", "/api/alpha/executions", { token: "wrong" })), { repo });
  assert.equal(r.status, 401);
  assert.ok(!(await r.text()).includes("owner-secret"));
  r = await handleExecutions(ctx(req("GET", "/api/alpha/executions"), {}),
    { repo });
  assert.equal(r.status, 503);
  assert.match(await r.text(), /owner_token_not_configured/);
  r = await handleExecutions(ctx(req("GET", "/api/alpha/executions",
    { token: "agent-secret" }), { AGENT_TASK_TOKEN: "agent-secret" }),
    { repo });
  assert.equal(r.status, 200);
  r = await handleExecutions(ctx(req("DELETE", "/api/alpha/executions")),
    { repo });
  assert.equal(r.status, 405);
  r = await handleExecutions(ctx(req("OPTIONS", "/api/alpha/executions",
    { token: null })), { repo });
  assert.equal(r.status, 204);
  assert.match(r.headers.get("access-control-allow-headers"),
    /authorization/);
  // no DB env and no injected repo -> 503, nothing written
  r = await handleExecutions(ctx(req("POST", "/api/alpha/executions",
    { body: { eventId: 1 } })));
  assert.equal(r.status, 503);
  assert.match(await r.text(), /db_not_configured/);
});

test("create/confirm/result flow, whitelist, token once, repeat 409", async () => {
  const repo = createMemoryRepository();
  const eventId = await seed(repo);
  let r = await handleExecutions(ctx(req("POST", "/api/alpha/executions",
    { body: { eventId, actionType: "subscribe", amountPlanned: 10,
      amountUnit: "USDT", maxCost: 12 } })), { repo });
  assert.equal(r.status, 201);
  const created = await r.json();
  assert.ok(created.confirmToken);
  assert.ok(!JSON.stringify(created).includes("confirm_token_hash"));
  const id = created.execution.id;
  assert.equal(created.execution.status, "pending_confirm");
  // list + detail whitelist, no hash, no token
  r = await handleExecutions(ctx(req("GET",
    `/api/alpha/executions?event_id=${eventId}&status=pending_confirm`)),
    { repo });
  const list = await r.json();
  assert.equal(list.items.length, 1);
  assert.ok(!JSON.stringify(list).includes("confirm_token_hash"));
  assert.ok(!JSON.stringify(list).includes(created.confirmToken));
  r = await handleExecutionById(ctx(
    req("GET", `/api/alpha/executions/${id}`), ENV, { id: String(id) }),
    { repo });
  assert.equal(r.status, 200);
  // result before confirm -> 409, never executed
  r = await handleExecutionResult(ctx(req("POST",
    `/api/alpha/executions/${id}/result`, { body: {} }), ENV,
    { id: String(id) }), { repo });
  assert.equal(r.status, 409);
  // wrong token 403, query token ignored (body required)
  r = await handleExecutionConfirm(ctx(req("POST",
    `/api/alpha/executions/${id}/confirm?token=${created.confirmToken}`,
    { body: {} }), ENV, { id: String(id) }), { repo });
  assert.equal(r.status, 400);
  r = await handleExecutionConfirm(ctx(req("POST",
    `/api/alpha/executions/${id}/confirm`, { body: { token: "nope" } }),
    ENV, { id: String(id) }), { repo });
  assert.equal(r.status, 403);
  r = await handleExecutionConfirm(ctx(req("POST",
    `/api/alpha/executions/${id}/confirm`,
    { body: { token: created.confirmToken } }), ENV, { id: String(id) }),
    { repo });
  assert.equal(r.status, 200);
  assert.ok(!(await r.clone().text()).includes(created.confirmToken));
  // repeat confirm -> 409, row unchanged
  r = await handleExecutionConfirm(ctx(req("POST",
    `/api/alpha/executions/${id}/confirm`,
    { body: { token: created.confirmToken } }), ENV, { id: String(id) }),
    { repo });
  assert.equal(r.status, 409);
  r = await handleExecutionResult(ctx(req("POST",
    `/api/alpha/executions/${id}/result`,
    { body: { txHash: `0x${"ab".repeat(32)}`, note: "done" } }), ENV,
    { id: String(id) }), { repo });
  const done = await r.json();
  assert.equal(done.execution.status, "executed");
  assert.equal(done.execution.result_note, "done");
  // terminal cannot cancel/revive
  r = await handleExecutionCancel(ctx(req("POST",
    `/api/alpha/executions/${id}/cancel`, { body: {} }), ENV,
    { id: String(id) }), { repo });
  assert.equal(r.status, 409);
});

test("cancel + expire + db failure 503", async () => {
  const repo = createMemoryRepository();
  const eventId = await seed(repo);
  const mk = async (deadlineAt) => {
    const r = await handleExecutions(ctx(req("POST",
      "/api/alpha/executions", { body: { eventId, deadlineAt } })),
      { repo });
    return (await r.json()).execution.id;
  };
  const a = await mk(undefined);
  let r = await handleExecutionCancel(ctx(req("POST",
    `/api/alpha/executions/${a}/cancel`, { body: {} }), ENV,
    { id: String(a) }), { repo });
  assert.equal((await r.json()).execution.status, "cancelled");
  const b = await mk(new Date(Date.now() + 1000).toISOString());
  // force past deadline in memory, then sweep
  repo._dump().executions.find((x) => x.id === b).deadline_at =
    new Date(Date.now() - 1000).toISOString();
  r = await handleExecutionsExpire(ctx(req("POST",
    "/api/alpha/executions/expire", { body: {} })), { repo });
  assert.equal((await r.json()).expired, 1);
  const broken = { listAllExecutions: async () => {
    throw new Error("postgrest_500"); } };
  r = await handleExecutions(ctx(req("GET", "/api/alpha/executions")),
    { repo: broken });
  assert.equal(r.status, 503);
  assert.match(await r.text(), /db_unreachable/);
  assert.equal(r.headers.get("cache-control"), "no-store");
});

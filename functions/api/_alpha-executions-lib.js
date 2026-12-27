// T44 executions HTTP API (gap7 second half). Owner-only: Bearer
// ALPHA_OWNER_TOKEN, fallback AGENT_TASK_TOKEN (existing CF secret).
// Reuses alpha-radar decide.js + repository (WebCrypto, no
// nodejs_compat needed). Never holds keys/signs/trades: orders are
// for manual execution in the owner's own wallet. confirmToken
// plaintext returns once in create response; hash never leaves.
// Tokens are never logged or echoed.
import { createPostgrestRepository } from
  "../../alpha-radar/src/repository.js";
import { createExecution, confirmExecution, recordExecutionResult,
  cancelExecution, expireExecutions, DecideError } from
  "../../alpha-radar/src/decide.js";

export const EXECUTION_FIELDS = ["id", "event_id", "decision_id",
  "action_type", "chain", "contract_address", "official_url",
  "amount_planned", "amount_unit", "max_cost", "deadline_at",
  "status", "confirmed_at", "executed_at", "tx_hash", "result_note",
  "created_at", "updated_at"];
const STATUSES = ["draft", "pending_confirm", "confirmed", "executed",
  "failed", "cancelled", "expired"];
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
};
const json = (body, status = 200) => new Response(JSON.stringify(body),
  { status, headers: { "content-type": "application/json; charset=utf-8",
    ...CORS, "cache-control": "no-store" } });
const blocked = (error) => json({ status: "BLOCKED", error }, 503);

export function pickExecution(row) {
  const out = {};
  for (const f of EXECUTION_FIELDS) out[f] = row?.[f] ?? null;
  return out;
}
function timingSafeEqualStr(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++)
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
// Returns error Response or null when authorized.
export function authGate(request, env) {
  const expected = env?.ALPHA_OWNER_TOKEN || env?.AGENT_TASK_TOKEN;
  if (!expected) return blocked("owner_token_not_configured");
  const header = request.headers.get("authorization") || "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!given || !timingSafeEqualStr(given, String(expected)))
    return json({ status: "FAIL", error: "unauthorized" }, 401);
  return null;
}
function repoFor(env, deps) {
  if (deps.repo) return deps.repo;
  if (!env?.SUPABASE_URL || !env?.SUPABASE_SERVICE_ROLE_KEY) return null;
  return createPostgrestRepository({ url: env.SUPABASE_URL,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    schema: env.ALPHA_RADAR_SCHEMA || "alpha_radar",
    ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
}
async function bodyJson(request) {
  try { return await request.json(); } catch { return null; }
}
function decideFail(e) {
  const reasons = e.reasons || [];
  if (reasons.includes("execution_not_found") ||
      reasons.includes("event_not_found"))
    return json({ status: "FAIL", error: "not_found", reasons }, 404);
  if (reasons.some((r) => r.startsWith("not_pending_confirm") ||
      r.startsWith("not_confirmed") || r.startsWith("not_cancellable") ||
      r === "execution_expired"))
    return json({ status: "FAIL", error: "conflict", reasons }, 409);
  if (reasons.includes("bad_confirm_token"))
    return json({ status: "FAIL", error: "bad_confirm_token" }, 403);
  return json({ status: "FAIL", error: "invalid", reasons }, 400);
}
async function guard(ctx, deps, methods, fn) {
  const { request, env } = ctx;
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: CORS });
  if (!methods.includes(request.method))
    return json({ status: "FAIL", error: "method_not_allowed" }, 405);
  const authErr = authGate(request, env);
  if (authErr) return authErr;
  const repo = repoFor(env, deps);
  if (!repo) return blocked("db_not_configured");
  try { return await fn(repo); }
  catch (e) {
    if (e instanceof DecideError) return decideFail(e);
    return blocked("db_unreachable");
  }
}
const posInt = (v) => (/^[1-9]\d*$/.test(String(v ?? ""))
  ? Number(v) : null);

export function handleExecutions(ctx, deps = {}) {
  return guard(ctx, deps, ["GET", "POST"], async (repo) => {
    const url = new URL(ctx.request.url);
    if (ctx.request.method === "GET") {
      const eventId = url.searchParams.get("event_id");
      const status = url.searchParams.get("status");
      const limitRaw = url.searchParams.get("limit");
      if (eventId != null && !posInt(eventId))
        return json({ status: "FAIL", error: "bad_event_id" }, 400);
      if (status != null && !STATUSES.includes(status))
        return json({ status: "FAIL", error: "bad_status" }, 400);
      let limit = 20;
      if (limitRaw != null) {
        limit = posInt(limitRaw);
        if (!limit || limit > 100)
          return json({ status: "FAIL", error: "bad_limit" }, 400);
      }
      let rows = eventId != null
        ? await repo.listExecutions(Number(eventId))
        : await repo.listAllExecutions({ status, limit: 100 });
      if (status) rows = rows.filter((r) => r.status === status);
      rows = [...rows].sort((a, b) => b.id - a.id).slice(0, limit);
      return json({ status: "PASS", items: rows.map(pickExecution) });
    }
    const body = await bodyJson(ctx.request);
    if (!body || !posInt(body.eventId))
      return json({ status: "FAIL", error: "bad_event_id" }, 400);
    const { execution, confirmToken } =
      await createExecution(repo, Number(body.eventId), {
        decisionId: body.decisionId ?? undefined,
        actionType: body.actionType, amountPlanned: body.amountPlanned,
        amountUnit: body.amountUnit, maxCost: body.maxCost,
        contractAddress: body.contractAddress,
        officialUrl: body.officialUrl, deadlineAt: body.deadlineAt,
        chain: body.chain,
      });
    // Plaintext token exactly once, only in this response.
    return json({ status: "PASS", execution: pickExecution(execution),
      confirmToken }, 201);
  });
}
export function handleExecutionById(ctx, deps = {}) {
  return guard(ctx, deps, ["GET"], async (repo) => {
    const id = posInt(ctx.params?.id);
    if (!id) return json({ status: "FAIL", error: "bad_id" }, 400);
    const row = await repo.getExecution(id);
    if (!row) return json({ status: "FAIL", error: "not_found" }, 404);
    return json({ status: "PASS", execution: pickExecution(row) });
  });
}
export function handleExecutionConfirm(ctx, deps = {}) {
  return guard(ctx, deps, ["POST"], async (repo) => {
    const id = posInt(ctx.params?.id);
    if (!id) return json({ status: "FAIL", error: "bad_id" }, 400);
    const body = await bodyJson(ctx.request); // token from body only
    if (!body?.token)
      return json({ status: "FAIL", error: "token_required" }, 400);
    const row = await confirmExecution(repo, id, body.token);
    return json({ status: "PASS", execution: pickExecution(row) });
  });
}
export function handleExecutionResult(ctx, deps = {}) {
  return guard(ctx, deps, ["POST"], async (repo) => {
    const id = posInt(ctx.params?.id);
    if (!id) return json({ status: "FAIL", error: "bad_id" }, 400);
    const body = await bodyJson(ctx.request);
    if (!body) return json({ status: "FAIL", error: "bad_body" }, 400);
    const row = await recordExecutionResult(repo, id, {
      txHash: body.txHash ?? null, failed: Boolean(body.failed),
      resultNote: body.note ?? body.resultNote ?? null });
    return json({ status: "PASS", execution: pickExecution(row) });
  });
}
export function handleExecutionCancel(ctx, deps = {}) {
  return guard(ctx, deps, ["POST"], async (repo) => {
    const id = posInt(ctx.params?.id);
    if (!id) return json({ status: "FAIL", error: "bad_id" }, 400);
    const row = await cancelExecution(repo, id);
    return json({ status: "PASS", execution: pickExecution(row) });
  });
}
export function handleExecutionsExpire(ctx, deps = {}) {
  return guard(ctx, deps, ["POST"], async (repo) => {
    const body = await bodyJson(ctx.request);
    const eventId = body?.eventId ?? null;
    if (eventId != null && !posInt(eventId))
      return json({ status: "FAIL", error: "bad_event_id" }, 400);
    const expired = await expireExecutions(repo,
      eventId != null ? Number(eventId) : null);
    return json({ status: "PASS", expired });
  });
}

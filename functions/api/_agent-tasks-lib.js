// Agent 任务队列共享库（2026-12-26 整改二）：存储迁 Supabase 同项目 agent_queue schema，
// 废弃旧 kvdb 队列（不再读写旧 kvdb 队列 key，旧数据由主管留档）。
// 全部接口统一鉴权：Authorization: Bearer <AGENT_TASK_TOKEN>；无/错 token 401；
// env 未配置（AGENT_TASK_TOKEN 或 SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY）拒绝服务 503，不敞开放行。
// Supabase REST：Accept-Profile/Content-Profile: agent_queue（前提：主管在 Supabase
// API 设置暴露 agent_queue schema 并给 service_role 授权；未暴露时 PostgREST 返回
// PGRST106，结构化 502 抛出、不假成功）。密钥只走 env，绝不硬编码/进日志/进响应。
export const STATUSES = ["pending", "in_progress", "done", "failed", "pending_approval"];
export const OFFLINE_AFTER_SEC = 300;
const SCHEMA = "agent_queue";
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
  "access-control-max-age": "86400"
};
export function preflight() { return new Response(null, { status: 204, headers: { ...CORS_HEADERS } }); }
export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS_HEADERS } });
}
export function nowIso() { return new Date().toISOString(); }
export function newId() { return "task-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10); }
export function normalizeProgress(n) { const v = Number(n); if (!isFinite(v)) return 0; return Math.min(100, Math.max(0, Math.round(v))); }
export function computeDurationSec(task) {
  const start = task.claimedAt || task.createdAt; const end = task.finishedAt;
  if (!start || !end) return null;
  const ms = Date.parse(end) - Date.parse(start);
  if (!isFinite(ms) || ms < 0) return null;
  return Math.round(ms / 1000);
}
export function presenceLive(agent, nowIsoStr) {
  if (!agent || !agent.heartbeatAt) return false;
  const ms = Date.parse(nowIsoStr) - Date.parse(agent.heartbeatAt);
  return isFinite(ms) && ms <= OFFLINE_AFTER_SEC * 1000;
}
function safeEqual(a, b) {
  const x = String(a), y = String(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i % (x.length||1)) || 0) ^ (y.charCodeAt(i % (y.length||1)) || 0);
  return diff === 0 && x.length === y.length;
}
// 全部接口鉴权（OPTIONS 预检除外）。null=放行；Response=拒绝（401/503）。
export function checkAuth(context) {
  const env = context.env || {};
  const token = typeof env.AGENT_TASK_TOKEN === "string" ? env.AGENT_TASK_TOKEN.trim() : "";
  if (!token) return json({ ok: false, error: "auth_not_configured" }, 503);
  const auth = context.request.headers.get("authorization") || "";
  const m = /^Bearer\s+(.+)$/.exec(auth);
  if (!m || !safeEqual(m[1].trim(), token)) return json({ ok: false, error: "unauthorized" }, 401);
  if (!supabaseConfigured(env)) return json({ ok: false, error: "queue_store_not_configured" }, 503);
  return null;
}
export function supabaseConfigured(env) {
  return !!(env && typeof env.SUPABASE_URL === "string" && env.SUPABASE_URL.trim() &&
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" && env.SUPABASE_SERVICE_ROLE_KEY.trim());
}
export class QueueStoreError extends Error {
  constructor(status, pgCode, message) { super(message || "queue store error"); this.status = status ?? null; this.pgCode = pgCode || null; }
}
export function queueDb(env, fetchImpl) {
  const base = String(env.SUPABASE_URL).trim().replace(/\/+$/, "");
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY).trim();
  const doFetch = fetchImpl || globalThis.fetch;
  async function request(method, path, { body, prefer } = {}) {
    let res;
    try {
      res = await doFetch(base + "/rest/v1/" + path, {
        method,
        headers: { apikey: key, Authorization: "Bearer " + key,
          "Accept-Profile": SCHEMA, "Content-Profile": SCHEMA, "Content-Type": "application/json",
          ...(prefer ? { Prefer: prefer } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) { throw new QueueStoreError(null, null, "queue store unreachable: " + String(e && e.message || e).slice(0, 160)); }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    if (!res.ok) throw new QueueStoreError(res.status, data && data.code ? String(data.code) : null,
      ("queue store " + res.status + ": " + String((data && (data.message || data.hint)) || text || "").slice(0, 200)).trim());
    return data;
  }
  const rows = async (method, path, opts) => { const d = await request(method, path, opts); return Array.isArray(d) ? d : (d == null ? [] : [d]); };
  const one = async (method, path, opts) => (await rows(method, path, opts))[0] || null;
  const REP = "return=representation";
  const eq = (col, v) => col + "=eq." + encodeURIComponent(v);
  return {
    tasks: {
      list: (status) => rows("GET", "tasks?select=*&order=priority.desc,created_at.asc&limit=500" + (status ? "&" + eq("status", status) : "")),
      get: (id) => one("GET", "tasks?" + eq("id", id) + "&select=*&limit=1"),
      getByIdempotencyKey: (k) => one("GET", "tasks?" + eq("idempotency_key", k) + "&select=*&limit=1"),
      insert: (row) => one("POST", "tasks?on_conflict=idempotency_key&select=*",
        { prefer: "resolution=ignore-duplicates,return=representation", body: row }),
      claim: (id, claimedBy, at) => one("PATCH", "tasks?" + eq("id", id) + "&status=eq.pending&select=*",
        { prefer: REP, body: { status: "in_progress", claimed_by: claimedBy, claimed_at: at, updated_at: at, progress: 0, step: "" } }),
      update: (id, patch) => one("PATCH", "tasks?" + eq("id", id) + "&select=*", { prefer: REP, body: patch }),
    },
    presence: {
      list: () => rows("GET", "presence?select=*&order=heartbeat_at.desc&limit=200"),
      get: (agentId) => one("GET", "presence?" + eq("agent_id", agentId) + "&select=*&limit=1"),
      upsert: (row) => one("POST", "presence?on_conflict=agent_id&select=*",
        { prefer: "resolution=merge-duplicates,return=representation", body: row }),
    },
  };
}
export function taskOut(r) {
  if (!r) return null;
  const t = { id: r.id, source: r.source, title: r.title, description: r.description, context: r.context,
    expectedOutput: r.expected_output, resultLocation: r.result_location, deadline: r.deadline,
    priority: r.priority, status: r.status, idempotencyKey: r.idempotency_key,
    createdAt: r.created_at, updatedAt: r.updated_at, claimedBy: r.claimed_by, claimedAt: r.claimed_at,
    result: r.result, error: r.error, artifacts: Array.isArray(r.artifacts) ? r.artifacts : [],
    progress: r.progress, step: r.step, finishedAt: r.finished_at };
  return { ...t, durationSec: computeDurationSec(t) };
}
export function presenceOut(r, now) {
  if (!r) return null;
  const a = { agentId: r.agent_id, name: r.name, platform: r.platform, status: r.status,
    currentTaskId: r.current_task_id, progress: r.progress, step: r.step,
    completedCount: r.completed_count, failedCount: r.failed_count,
    heartbeatAt: r.heartbeat_at, updatedAt: r.updated_at };
  return now ? { ...a, live: presenceLive(a, now) } : a;
}
export function storeErrorResponse(e) {
  return json({ ok: false, error: String(e && e.message || e), ...(e && e.pgCode ? { pgCode: e.pgCode } : {}) }, 502);
}

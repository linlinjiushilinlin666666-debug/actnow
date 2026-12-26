// POST /api/agent-tasks 投递（idempotencyKey 幂等）；GET /api/agent-tasks?status= 列表
// 全部接口 Bearer 鉴权（checkAuth），存储 Supabase agent_queue schema。
import { queueDb, taskOut, json, checkAuth, nowIso, newId, STATUSES, preflight, storeErrorResponse } from "./_agent-tasks-lib.js";

export async function onRequest(context) {
  const req = context.request;
  if (req.method === "OPTIONS") return preflight();
  const denied = checkAuth(context); if (denied) return denied;
  const db = queueDb(context.env);
  try {
    if (req.method === "POST") {
      let body = {};
      try { body = await req.json(); } catch (e) {}
      const title = String(body.title || "").slice(0, 300);
      if (!title) return json({ ok: false, error: "title required" }, 400);
      const now = nowIso();
      const row = {
        id: newId(),
        source: String(body.source || "doubao").slice(0, 50),
        title,
        description: String(body.description || "").slice(0, 8000),
        context: String(body.context || "").slice(0, 8000),
        expected_output: String(body.expectedOutput || "").slice(0, 2000),
        result_location: String(body.resultLocation || "").slice(0, 1000),
        deadline: body.deadline || null,
        priority: Number.isFinite(+body.priority) ? +body.priority : 0,
        status: "pending",
        idempotency_key: body.idempotencyKey ? String(body.idempotencyKey).slice(0, 200) : null,
        created_at: now, updated_at: now,
        claimed_by: null, claimed_at: null,
        result: null, error: null, artifacts: [], finished_at: null,
        progress: 0, step: "",
      };
      const inserted = await db.tasks.insert(row);
      if (!inserted && row.idempotency_key) {
        const existing = await db.tasks.getByIdempotencyKey(row.idempotency_key);
        if (existing) return json({ ok: true, deduped: true, task: taskOut(existing) });
      }
      if (!inserted) return json({ ok: false, error: "insert failed" }, 502);
      return json({ ok: true, deduped: false, task: taskOut(inserted) }, 201);
    }
    if (req.method === "GET") {
      const status = new URL(req.url).searchParams.get("status");
      if (status && !STATUSES.includes(status)) return json({ ok: false, error: "bad status" }, 400);
      const list = await db.tasks.list(status);
      return json({ ok: true, count: list.length, tasks: list.map(taskOut) });
    }
    return json({ ok: false, error: "method not allowed" }, 405);
  } catch (e) { return storeErrorResponse(e); }
}

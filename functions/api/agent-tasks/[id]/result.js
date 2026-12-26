// POST /api/agent-tasks/:id/result 回写状态/结果/产物/错误；Bearer 鉴权
// status 可为 done/failed/pending_approval/in_progress；pending_approval=撞审批卡挂起等人工
import { queueDb, taskOut, json, checkAuth, nowIso, STATUSES, preflight, normalizeProgress, storeErrorResponse } from "../../_agent-tasks-lib.js";
export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  const denied = checkAuth(context); if (denied) return denied;
  if (context.request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    let body = {};
    try { body = await context.request.json(); } catch (e) {}
    const status = String(body.status || "");
    if (!STATUSES.includes(status) || status === "pending")
      return json({ ok: false, error: "bad status" }, 400);
    const db = queueDb(context.env);
    const existing = await db.tasks.get(context.params.id);
    if (!existing) return json({ ok: false, error: "not found" }, 404);
    const now = nowIso();
    const patch = { status, updated_at: now };
    if (body.result !== undefined) patch.result = body.result == null ? null : String(body.result);
    if (body.error !== undefined) patch.error = body.error ? String(body.error).slice(0, 4000) : null;
    if (Array.isArray(body.artifacts)) patch.artifacts = body.artifacts.slice(0, 50);
    if (body.resultLocation) patch.result_location = String(body.resultLocation).slice(0, 1000);
    if (body.progress !== undefined) patch.progress = normalizeProgress(body.progress);
    if (body.step !== undefined) patch.step = String(body.step).slice(0, 200);
    if (status === "done" || status === "failed") patch.finished_at = now;
    const updated = await db.tasks.update(context.params.id, patch);
    return json({ ok: true, task: taskOut(updated) });
  } catch (e) { return storeErrorResponse(e); }
}

// POST /api/agent-tasks/:id/progress 进度上报；Bearer 鉴权；不改动已 done/failed 终态
import { queueDb, taskOut, json, checkAuth, nowIso, normalizeProgress, preflight, storeErrorResponse } from "../../_agent-tasks-lib.js";
export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  const denied = checkAuth(context); if (denied) return denied;
  if (context.request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    let body = {};
    try { body = await context.request.json(); } catch (e) {}
    const db = queueDb(context.env);
    const existing = await db.tasks.get(context.params.id);
    if (!existing) return json({ ok: false, error: "not found" }, 404);
    if (existing.status === "done" || existing.status === "failed")
      return json({ ok: false, error: "terminal", status: existing.status }, 409);
    const now = nowIso();
    const patch = { progress: normalizeProgress(body.progress), updated_at: now };
    if (body.step !== undefined) patch.step = String(body.step).slice(0, 200);
    // 兜底：worker 未先 claim 就报进度且带 claimedBy，顺带原子认领
    if (existing.status === "pending" && body.claimedBy) {
      const claimed = await db.tasks.claim(context.params.id, String(body.claimedBy).slice(0, 50), now);
      if (!claimed) return json({ ok: false, error: "conflict" }, 409);
    }
    const updated = await db.tasks.update(context.params.id, patch);
    return json({ ok: true, task: taskOut(updated) });
  } catch (e) { return storeErrorResponse(e); }
}

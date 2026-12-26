// POST /api/agent-presence/heartbeat 节点心跳；Bearer 鉴权
// currentTaskId 省略=保留旧值，传 ""/null=清空（显式语义区分）
import { queueDb, presenceOut, json, checkAuth, preflight, nowIso, normalizeProgress, storeErrorResponse } from "../_agent-tasks-lib.js";

export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  const denied = checkAuth(context); if (denied) return denied;
  if (context.request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    let body = {};
    try { body = await context.request.json(); } catch (e) {}
    const agentId = String(body.agentId || "").slice(0, 50);
    if (!agentId) return json({ ok: false, error: "agentId required" }, 400);
    const db = queueDb(context.env);
    const now = nowIso();
    const old = (await db.presence.get(agentId)) || {};
    const status = ["online", "busy", "offline"].includes(body.status) ? body.status : "online";
    const hasTask = Object.prototype.hasOwnProperty.call(body, "currentTaskId");
    const row = {
      agent_id: agentId,
      name: String(body.name || old.name || agentId).slice(0, 80),
      platform: String(body.platform || old.platform || "").slice(0, 50),
      status,
      current_task_id: hasTask ? (body.currentTaskId ? String(body.currentTaskId).slice(0, 80) : null) : (old.current_task_id || null),
      progress: body.progress !== undefined ? normalizeProgress(body.progress) : (old.progress || 0),
      step: body.step !== undefined ? String(body.step).slice(0, 200) : (old.step || ""),
      completed_count: Number.isFinite(+body.completedCount) ? +body.completedCount : (old.completed_count || 0),
      failed_count: Number.isFinite(+body.failedCount) ? +body.failedCount : (old.failed_count || 0),
      heartbeat_at: now,
      updated_at: now,
    };
    const saved = await db.presence.upsert(row);
    return json({ ok: true, agent: presenceOut(saved || row, now) });
  } catch (e) { return storeErrorResponse(e); }
}

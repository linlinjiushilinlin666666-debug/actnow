// POST /api/agent-presence/heartbeat 节点心跳：上报在线状态、当前任务、进度、步骤与完成计数
import { readPresence, writePresence, json, preflight, nowIso, normalizeProgress, presenceLive } from "../_agent-tasks-lib.js";

export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  if (context.request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    let body = {};
    try { body = await context.request.json(); } catch (e) {}
    const agentId = String(body.agentId || "").slice(0, 50);
    if (!agentId) return json({ ok: false, error: "agentId required" }, 400);
    const now = nowIso();
    const map = await readPresence();
    const old = map[agentId] || {};
    const status = ["online", "busy", "offline"].includes(body.status) ? body.status : "online";
    const hasTask = Object.prototype.hasOwnProperty.call(body, "currentTaskId");
    const record = {
      agentId,
      name: String(body.name || old.name || agentId).slice(0, 80),
      platform: String(body.platform || old.platform || "").slice(0, 50),
      status,
      currentTaskId: hasTask ? (body.currentTaskId ? String(body.currentTaskId).slice(0, 80) : null) : (old.currentTaskId || null),
      progress: body.progress !== undefined ? normalizeProgress(body.progress) : (old.progress || 0),
      step: body.step !== undefined ? String(body.step).slice(0, 200) : (old.step || ""),
      completedCount: Number.isFinite(+body.completedCount) ? +body.completedCount : (old.completedCount || 0),
      failedCount: Number.isFinite(+body.failedCount) ? +body.failedCount : (old.failedCount || 0),
      heartbeatAt: now,
      updatedAt: now,
    };
    map[agentId] = record;
    await writePresence(map);
    return json({ ok: true, agent: { ...record, live: presenceLive(record, now) } });
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502); }
}

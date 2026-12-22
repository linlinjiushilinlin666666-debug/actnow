// POST /api/agent-tasks/:id/claim 领单：pending→in_progress，已领/非 pending 返回 409 防并发重复领
import { readTasks, writeTasks, json, checkAuth, nowIso } from "../../_agent-tasks-lib.js";
export async function onRequest(context) {
  if (context.request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  const denied = checkAuth(context); if (denied) return denied;
  try {
    let body = {};
    try { body = await context.request.json(); } catch (e) {}
    const map = await readTasks();
    const task = map[context.params.id];
    if (!task) return json({ ok: false, error: "not found" }, 404);
    if (task.status !== "pending")
      return json({ ok: false, error: "conflict", status: task.status, claimedBy: task.claimedBy }, 409);
    task.status = "in_progress";
    task.claimedBy = String(body.claimedBy || "muse").slice(0, 50);
    task.claimedAt = nowIso(); task.updatedAt = task.claimedAt;
    await writeTasks(map);
    // 回读校验：kvdb 无事务，写后回读确认领单者是自己，否则报冲突
    const back = (await readTasks())[task.id];
    if (!back || back.claimedBy !== task.claimedBy || back.claimedAt !== task.claimedAt)
      return json({ ok: false, error: "conflict", status: back && back.status, claimedBy: back && back.claimedBy }, 409);
    return json({ ok: true, task: back });
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502); }
}

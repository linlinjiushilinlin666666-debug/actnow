// POST /api/agent-tasks/:id/result 回写状态/结果/产物/错误
// status 可为 done/failed/pending_approval/in_progress；pending_approval=撞审批卡挂起等人工，不自动放行
import { readTasks, writeTasks, json, nowIso, STATUSES, preflight, normalizeProgress, computeDurationSec } from "../../_agent-tasks-lib.js";
export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  if (context.request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    let body = {};
    try { body = await context.request.json(); } catch (e) {}
    const status = String(body.status || "");
    if (!STATUSES.includes(status) || status === "pending")
      return json({ ok: false, error: "bad status" }, 400);
    const map = await readTasks();
    const task = map[context.params.id];
    if (!task) return json({ ok: false, error: "not found" }, 404);
    task.status = status;
    if (body.result !== undefined) task.result = body.result;
    if (body.error !== undefined) task.error = body.error ? String(body.error).slice(0, 4000) : null;
    if (Array.isArray(body.artifacts)) task.artifacts = body.artifacts.slice(0, 50);
    if (body.resultLocation) task.resultLocation = String(body.resultLocation).slice(0, 1000);
    if (body.progress !== undefined) task.progress = normalizeProgress(body.progress);
    if (body.step !== undefined) task.step = String(body.step).slice(0, 200);
    task.updatedAt = nowIso();
    if (status === "done" || status === "failed") task.finishedAt = task.updatedAt;
    await writeTasks(map);
    return json({ ok: true, task: { ...task, durationSec: computeDurationSec(task) } });
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502); }
}

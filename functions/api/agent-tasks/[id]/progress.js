// POST /api/agent-tasks/:id/progress 进度上报：progress 0-100、step 当前步骤；不改动已 done/failed 的终态
import { readTasks, writeTasks, json, nowIso, normalizeProgress, computeDurationSec, preflight } from "../../_agent-tasks-lib.js";

export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  if (context.request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    let body = {};
    try { body = await context.request.json(); } catch (e) {}
    const map = await readTasks();
    const task = map[context.params.id];
    if (!task) return json({ ok: false, error: "not found" }, 404);
    if (task.status === "done" || task.status === "failed")
      return json({ ok: false, error: "terminal", status: task.status }, 409);
    // 兜底：worker 未先 claim 就报进度，且带了 claimedBy，则顺带认领
    if (task.status === "pending" && body.claimedBy) {
      task.status = "in_progress";
      task.claimedBy = String(body.claimedBy).slice(0, 50);
      task.claimedAt = nowIso();
    }
    task.progress = normalizeProgress(body.progress);
    if (body.step !== undefined) task.step = String(body.step).slice(0, 200);
    task.updatedAt = nowIso();
    await writeTasks(map);
    return json({ ok: true, task: { ...task, durationSec: computeDurationSec(task) } });
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502); }
}

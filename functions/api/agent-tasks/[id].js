// GET /api/agent-tasks/:id 轮询单条
import { readTasks, json, preflight, computeDurationSec } from "../_agent-tasks-lib.js";
export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  if (context.request.method !== "GET") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    const map = await readTasks();
    const task = map[context.params.id];
    if (!task) return json({ ok: false, error: "not found" }, 404);
    return json({ ok: true, task: { ...task, durationSec: computeDurationSec(task) } });
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502); }
}

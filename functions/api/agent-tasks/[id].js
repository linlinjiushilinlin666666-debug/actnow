// GET /api/agent-tasks/:id 轮询单条；Bearer 鉴权
import { queueDb, taskOut, json, checkAuth, preflight, storeErrorResponse } from "../_agent-tasks-lib.js";
export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  const denied = checkAuth(context); if (denied) return denied;
  if (context.request.method !== "GET") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    const task = await queueDb(context.env).tasks.get(context.params.id);
    if (!task) return json({ ok: false, error: "not found" }, 404);
    return json({ ok: true, task: taskOut(task) });
  } catch (e) { return storeErrorResponse(e); }
}

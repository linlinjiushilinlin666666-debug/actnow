// GET /api/agent-presence 在线节点列表（含心跳超时掉线判定 live）；Bearer 鉴权
import { queueDb, presenceOut, json, checkAuth, preflight, nowIso, storeErrorResponse } from "./_agent-tasks-lib.js";

export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  const denied = checkAuth(context); if (denied) return denied;
  if (context.request.method !== "GET") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    const now = nowIso();
    const list = await queueDb(context.env).presence.list();
    return json({ ok: true, serverNow: now, count: list.length, agents: list.map((r) => presenceOut(r, now)) });
  } catch (e) { return storeErrorResponse(e); }
}

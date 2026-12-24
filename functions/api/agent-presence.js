// GET /api/agent-presence 在线节点列表（含心跳超时掉线判定 live）
import { readPresence, json, preflight, nowIso, presenceLive } from "./_agent-tasks-lib.js";

export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  if (context.request.method !== "GET") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    const now = nowIso();
    const agents = await readPresence();
    const list = Object.values(agents)
      .sort((a, b) => String(b.heartbeatAt || "").localeCompare(String(a.heartbeatAt || "")))
      .map((a) => ({ ...a, live: presenceLive(a, now) }));
    return json({ ok: true, serverNow: now, count: list.length, agents: list });
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502); }
}

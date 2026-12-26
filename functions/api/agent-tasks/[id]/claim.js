// POST /api/agent-tasks/:id/claim 原子领单：仅 pending 可领（PATCH 带 status=eq.pending 条件），
// 并发第二领返回 409。Bearer 鉴权。
import { queueDb, taskOut, json, checkAuth, nowIso, preflight, storeErrorResponse } from "../../_agent-tasks-lib.js";
export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return preflight();
  const denied = checkAuth(context); if (denied) return denied;
  if (context.request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405);
  try {
    let body = {};
    try { body = await context.request.json(); } catch (e) {}
    const db = queueDb(context.env);
    const claimedBy = String(body.claimedBy || "muse").slice(0, 50);
    const claimed = await db.tasks.claim(context.params.id, claimedBy, nowIso());
    if (claimed) return json({ ok: true, task: taskOut(claimed) });
    const existing = await db.tasks.get(context.params.id);
    if (!existing) return json({ ok: false, error: "not found" }, 404);
    return json({ ok: false, error: "conflict", status: existing.status, claimedBy: existing.claimed_by }, 409);
  } catch (e) { return storeErrorResponse(e); }
}

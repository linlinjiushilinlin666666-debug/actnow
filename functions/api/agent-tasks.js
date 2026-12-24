// POST /api/agent-tasks 投递（idempotencyKey 幂等）；GET /api/agent-tasks?status= 列表
import { readTasks, writeTasks, json, checkAuth, nowIso, newId, STATUSES, preflight, computeDurationSec } from "./_agent-tasks-lib.js";

export async function onRequest(context) {
  const req = context.request;
  if (req.method === "OPTIONS") return preflight();
  try {
    if (req.method === "POST") {
      const denied = checkAuth(context); if (denied) return denied;
      let body = {};
      try { body = await req.json(); } catch (e) {}
      const title = String(body.title || "").slice(0, 300);
      if (!title) return json({ ok: false, error: "title required" }, 400);
      const map = await readTasks();
      const idem = body.idempotencyKey ? String(body.idempotencyKey).slice(0, 200) : null;
      if (idem) {
        const existing = Object.values(map).find((t) => t.idempotencyKey === idem);
        if (existing) return json({ ok: true, deduped: true, task: existing });
      }
      const now = nowIso();
      const task = {
        id: newId(),
        source: String(body.source || "doubao").slice(0, 50),
        title,
        description: String(body.description || "").slice(0, 8000),
        context: String(body.context || "").slice(0, 8000),
        expectedOutput: String(body.expectedOutput || "").slice(0, 2000),
        resultLocation: String(body.resultLocation || "").slice(0, 1000),
        deadline: body.deadline || null,
        priority: Number.isFinite(+body.priority) ? +body.priority : 0,
        status: "pending",
        idempotencyKey: idem,
        createdAt: now, updatedAt: now,
        claimedBy: null, claimedAt: null,
        result: null, error: null, artifacts: [], finishedAt: null,
        progress: 0, step: "",
      };
      map[task.id] = task;
      await writeTasks(map);
      return json({ ok: true, deduped: false, task }, 201);
    }
    if (req.method === "GET") {
      const status = new URL(req.url).searchParams.get("status");
      if (status && !STATUSES.includes(status)) return json({ ok: false, error: "bad status" }, 400);
      const map = await readTasks();
      let list = Object.values(map).sort((a, b) =>
        (b.priority - a.priority) || String(a.createdAt).localeCompare(String(b.createdAt)));
      if (status) list = list.filter((t) => t.status === status);
      return json({ ok: true, count: list.length, tasks: list.map((t) => ({ ...t, durationSec: computeDurationSec(t) })) });
    }
    return json({ ok: false, error: "method not allowed" }, 405);
  } catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502); }
}

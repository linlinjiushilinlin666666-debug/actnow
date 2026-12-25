// 打新调度 V1 阶段2 · WAITING 对账定时任务骨架
// 由 GitHub Actions cron（.github/workflows/launchpad-reconcile.yml）或 CF scheduled 触发。
// 若配置 LAUNCHPAD_CRON_SECRET，请求必须带 x-launchpad-cron-secret 头（值只走 env）。
// 数据库未就位前如实返回 db_not_configured 与空动作，不假装已对账。
import { readDbConfig, createPostgresRepository } from "../../launchpad/src/db.js";
import { reconcileWaiting } from "../../launchpad/src/orchestration.js";
import { createAlerter } from "../../launchpad/src/alerts.js";
import { createNotifier, alertSink } from "../../launchpad/src/notify.js";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "POST" && request.method !== "GET") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }
  if (env && env.LAUNCHPAD_CRON_SECRET &&
      request.headers.get("x-launchpad-cron-secret") !== env.LAUNCHPAD_CRON_SECRET) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  const db = readDbConfig(env || {});
  if (!db.configured) {
    return json({ ok: true, configured: false, error: "db_not_configured", missing: db.missing, checked: 0, actions: [] });
  }
  try {
    const repo = createPostgresRepository({ env });
    const waiting = await repo.tasks.listWaiting();
    const alerter = createAlerter({ send: alertSink(createNotifier({ env })) });
    const result = await reconcileWaiting({ tasks: waiting, now: new Date().toISOString(), alerter });
    return json({ ok: true, configured: true, ...result });
  } catch (e) {
    return json({ ok: false, error: (e && e.code) || "reconcile_failed", checked: 0, actions: [] }, 503);
  }
}

// 信息调度层 S1 公开只读状态：GET /api/hub-status
// 只回汇总：最近每源运行状态（失败源名/原因可见）+ items 按 status 计数，无私有数据、无条目明细。
// 未配置 Supabase -> 503；hub schema 未建/未暴露 -> 502 如实报错，不假成功、不编计数。
import { hubConfigured, hubRest, summarizeSourceRuns } from "./_hub-lib.js";

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function onRequestGet(context) {
  const env = context.env || {};
  if (!hubConfigured(env)) return json({ ok: false, error: "hub_store_not_configured" }, 503);
  try {
    const db = hubRest(env);
    const [runs, active, expiring, expired, needsReview] = await Promise.all([
      db.latestSourceRuns(300),
      db.countByStatus("active"),
      db.countByStatus("expiring"),
      db.countByStatus("expired"),
      db.countByStatus("needs_review"),
    ]);
    const summary = summarizeSourceRuns(runs);
    return json({
      ok: true,
      generatedAt: new Date().toISOString(),
      counts: { active, expiring, expired, needs_review: needsReview },
      lastRunAt: summary.lastRunAt,
      latestRuns: summary.latestRuns.map((r) => ({
        runAt: r.run_at, key: r.source_key, name: r.source_name, state: r.state,
        count: r.item_count, error: r.error || "", note: r.note || "",
      })),
      failedSources: summary.failedSources,
      steps: summary.latestRuns
        .filter((r) => ["alpha-collect", "dog-outcomes"].includes(r.source_key))
        .map((r) => ({ runAt: r.run_at, key: r.source_key, state: r.state,
          count: r.item_count, error: r.error || "", note: r.note || "" })),
    });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e),
      ...(e && e.pgCode ? { pgCode: e.pgCode } : {}) }, 502);
  }
}

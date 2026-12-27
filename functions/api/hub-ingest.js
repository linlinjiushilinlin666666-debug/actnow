// 信息调度层 S1 落库接口：POST /api/hub-ingest
// 鉴权：Authorization: Bearer <AGENT_TASK_TOKEN>（与 agent 队列同 token，只走 env）。
// 未配置 token -> 503；无/错 token -> 401；Supabase 未配置 -> 503；建表/暴露 schema 未就绪 -> 502 如实报错。
// 口径：collectDeals(skipCrypto) 与公开流一致（币圈/游戏/账号交易/导购已过滤），
//       去重三级计划见 _hub-lib.planIngest，批量落库走 hub.apply_ingest 一次 RPC。
// 触发：现有 CF Worker scheduled 每轮调用（worker/push-cron-worker.js runHubIngest）。
import { collectDeals } from "./deals.js";
import { hubConfigured, hubRest, planIngest, sourceRunsFrom, toIso } from "./_hub-lib.js";
import { syncOpenOutcomes } from "./radar-dogs-outcomes.js";

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
function safeEqual(a, b) {
  const x = String(a), y = String(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) {
    diff |= (x.charCodeAt(i % (x.length || 1)) || 0) ^ (y.charCodeAt(i % (y.length || 1)) || 0);
  }
  return diff === 0 && x.length === y.length;
}

export async function onRequestPost(context) {
  const env = context.env || {};
  const token = typeof env.AGENT_TASK_TOKEN === "string" ? env.AGENT_TASK_TOKEN.trim() : "";
  if (!token) return json({ ok: false, error: "auth_not_configured" }, 503);
  const m = /^Bearer\s+(.+)$/.exec(context.request.headers.get("authorization") || "");
  if (!m || !safeEqual(m[1].trim(), token)) return json({ ok: false, error: "unauthorized" }, 401);
  if (!hubConfigured(env)) return json({ ok: false, error: "hub_store_not_configured" }, 503);

  const now = Date.now();
  try {
    const { sources, deals } = await collectDeals(now, { skipCrypto: true });
    const db = hubRest(env);
    const existing = await db.listExisting(1000);
    const plan = await planIngest(existing, deals, now);
    const result = await db.applyIngest({
      now: toIso(now),
      inserts: plan.inserts,
      updates: plan.updates,
      source_runs: sourceRunsFrom(sources, now),
    });
    // 打狗 A/B 结果跟踪定时采样搭车：Worker scheduled 每 15 分钟调本接口，
    // 顺带给未到期 outcomes 按 Dex 主池价回写 1/6/24h 样本（与信号是否
    // 还在队列无关）；失败不阻断落库，如实回 dogOutcomes.ok=false。
    let dogOutcomes = null;
    try {
      const o = await syncOpenOutcomes([]);
      dogOutcomes = { ok: o.ok, sampled: o.sampled, skipped: o.skipped,
        triggered: o.summary ? o.summary.triggered : null,
        open: o.summary ? o.summary.open : null, error: o.error };
    } catch (e) { dogOutcomes = { ok: false, error: String(e && e.message || e) }; }
    return json({
      ok: true,
      dogOutcomes,
      ingestedAt: toIso(now),
      collected: deals.length,
      plannedInserts: plan.inserts.length,
      plannedUpdates: plan.updates.length,
      skippedDuplicates: plan.skipped,
      inserted: result.inserted ?? null,
      updated: result.updated ?? null,
      sourceRuns: result.source_runs ?? null,
      refresh: result.refresh ?? null,
      failedSources: sources.filter((s) => s.state === "failed")
        .map((s) => ({ key: s.key, name: s.name, error: s.error || "抓取失败" })),
    });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e),
      ...(e && e.pgCode ? { pgCode: e.pgCode } : {}) }, 502);
  }
}

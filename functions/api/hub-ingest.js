// 信息调度层 S1 落库接口：POST /api/hub-ingest
// 鉴权：Authorization: Bearer <AGENT_TASK_TOKEN>（与 agent 队列同 token，只走 env）。
// 未配置 token -> 503；无/错 token -> 401；Supabase 未配置 -> 503；建表/暴露 schema 未就绪 -> 502 如实报错。
// 口径：collectDeals(skipCrypto) 与公开流一致（币圈/游戏/账号交易/导购已过滤），
//       去重三级计划见 _hub-lib.planIngest，批量落库走 hub.apply_ingest 一次 RPC。
// 触发：现有 CF Worker scheduled 每轮调用（worker/push-cron-worker.js runHubIngest）。
import { collectDeals } from "./deals.js";
import { hubConfigured, hubRest, planIngest, sourceRunsFrom, toIso } from "./_hub-lib.js";
import { syncOpenOutcomes } from "./radar-dogs-outcomes.js";
import { onRequest as dogsOnRequest } from "./radar-dogs.js";
import { selectOutcomeClaims } from "./_radar-dogs-outcomes-lib.js";
import { collectAlphaCf } from "./_alpha-collect-lib.js";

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
    // Alpha 换源搭车（2026-12-28）：Actions 采集停跑，改由本接口每轮轻量采
    // CF 公开源（币安 CMS/AlphaCoinLab/Foresight/MarsBit/PANews）写
    // alpha_radar health+raw_items，口径见 _alpha-collect-lib。必须排在打狗
    // 搭车之前：2026-12-28 02:30 轮 hub 已落库(lastRun 02:30:50)但打狗步
    // 久未返回，排其后的 alphaCollect 4分钟+未写 health，fresh险些过期。
    // 失败不阻断落库，如实回 alphaCollect.ok=false 与各源状态。
    let alphaCollect = null;
    try { alphaCollect = await collectAlphaCf({ env, now }); }
    catch (e) { alphaCollect = { ok: false, error: String(e && e.message || e) }; }
    // 打狗 A/B 结果跟踪搭车：Worker scheduled 每 15 分钟调本接口，每轮先
    // 拉当前信号队列自动 claim A/B（含付费推广、promoted 明示）入 outcomes
    // 去重建 episode（服务端 Dex 主池复核价/硬门槛，INFI 类 Boost B 不再
    // 靠人打开雷达页才入跟踪），无新 A/B 时 syncOpenOutcomes 只给未到期
    // 记录采样回写 1/6/24h；失败不阻断落库，如实回 dogOutcomes.ok=false。
    let dogOutcomes = null;
    try {
      let claims = [], claimError = null;
      try {
        const dogsResp = await dogsOnRequest({
          request: new Request("https://actnow.local/api/radar-dogs"),
          env, waitUntil: context.waitUntil ? context.waitUntil.bind(context) : () => {},
        });
        const dogsBody = await dogsResp.json().catch(() => null);
        claims = selectOutcomeClaims(dogsBody && dogsBody.signals);
      } catch (e) { claimError = String(e && e.message || e); }
      const o = await syncOpenOutcomes(claims, env,
        context.waitUntil ? context.waitUntil.bind(context) : null,
        { force: true }); // cron每15m一轮强制落库,savedAt/samples每轮刷新
      dogOutcomes = { ok: o.ok, claimed: o.claimed, added: o.added,
        verified: o.verified, sampled: o.sampled, skipped: o.skipped,
        source: o.source, stale: o.stale, degraded: o.degraded,
        savedAt: o.savedAt,
        triggered: o.summary ? o.summary.triggered : null,
        promotedTriggered: o.summary ? o.summary.promotedTriggered : null,
        open: o.summary ? o.summary.open : null,
        claimError, error: o.error };
    } catch (e) { dogOutcomes = { ok: false, error: String(e && e.message || e) }; }
    return json({
      ok: true,
      dogOutcomes,
      alphaCollect,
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

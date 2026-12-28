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

function withTimeout(promise, ms, label) {
  return Promise.race([promise, new Promise((_, rej) =>
    setTimeout(() => rej(new Error(label + "_timeout_" + ms + "ms")), ms))]);
}

export async function onRequestPost(context) {
  const env = context.env || {};
  const token = typeof env.AGENT_TASK_TOKEN === "string" ? env.AGENT_TASK_TOKEN.trim() : "";
  if (!token) return json({ ok: false, error: "auth_not_configured" }, 503);
  const m = /^Bearer\s+(.+)$/.exec(context.request.headers.get("authorization") || "");
  if (!m || !safeEqual(m[1].trim(), token)) return json({ ok: false, error: "unauthorized" }, 401);
  if (!hubConfigured(env)) return json({ ok: false, error: "hub_store_not_configured" }, 503);

  const now = Date.now();
  const stepRuns = [];
  try {
    // 顺序修复（2026-12-28 11:16轮只落deals）：alphaCollect+dogOutcomes
    // 挪到重活 collectDeals 之前，各自硬超时；结果写 source_runs 伪源行，
    // hub-status 可见，Worker 超时中止也能看出哪步跑没跑。
    let alphaCollect = null; const tA = Date.now();
    try { alphaCollect = await withTimeout(collectAlphaCf({ env, now }), 25000, "alphaCollect"); }
    catch (e) { alphaCollect = { ok: false, error: String(e && e.message || e) }; }
    stepRuns.push({ run_at: toIso(now), source_key: "alpha-collect",
      source_name: "Alpha CF采集(hub搭车)", state: alphaCollect.ok ? "ok" : "failed",
      item_count: alphaCollect.rawInserted ?? alphaCollect.healthWritten ?? 0,
      error: alphaCollect.ok ? "" : String(alphaCollect.error || "alpha_collect_failed"),
      note: "ms=" + (Date.now() - tA) + " freshOk=" + (alphaCollect.freshOk ?? "?") + "/" + (alphaCollect.sources?.length ?? "?") });
    let dogOutcomes = null; const tD = Date.now();
    try {
      let claims = [], claimError = null;
      try {
        const dogsResp = await withTimeout(dogsOnRequest({
          request: new Request("https://actnow.local/api/radar-dogs"),
          env, waitUntil: context.waitUntil ? context.waitUntil.bind(context) : () => {},
        }), 20000, "radarDogs");
        const dogsBody = await dogsResp.json().catch(() => null);
        claims = selectOutcomeClaims(dogsBody && dogsBody.signals);
      } catch (e) { claimError = String(e && e.message || e); }
      const o = await withTimeout(syncOpenOutcomes(claims, env,
        context.waitUntil ? context.waitUntil.bind(context) : null,
        { force: true }), 20000, "dogOutcomes");
      dogOutcomes = { ok: o.ok, claimed: o.claimed, added: o.added, backupHit: o.backupHit, priceSources: o.priceSources,
        verified: o.verified, sampled: o.sampled, throttled: o.throttled, carry: o.carry, skipped: o.skipped,
        source: o.source, stale: o.stale, degraded: o.degraded,
        savedAt: o.savedAt,
        triggered: o.summary ? o.summary.triggered : null,
        promotedTriggered: o.summary ? o.summary.promotedTriggered : null,
        open: o.summary ? o.summary.open : null,
        wanted: o.wanted, fetched: o.fetched, prices: o.prices, excludedStopped: o.excludedStopped,
        partial: !!o.partial, partialReason: o.partialReason || null,
        dexAttempts: o.dexAttempts, dex429: o.dex429,
        endpointHits: o.endpointHits,
        dexErr: o.dexErr, fallbackHit: o.fallbackHit,
        claimError, error: o.error };
    } catch (e) { dogOutcomes = { ok: false, error: String(e && e.message || e) }; }
    const dogDegraded = dogOutcomes.wanted > 0 && !(dogOutcomes.prices > 0);
    stepRuns.push({ run_at: toIso(now), source_key: "dog-outcomes",
      source_name: "打狗outcomes采样(hub搭车)",
      // DB state 仅 ok/empty/failed/filtered:prices=0 采样失败标 failed,
      // note 带 degraded=1 partial=1 明示,不被心跳 savedAt 掩盖成 ok。
      state: dogOutcomes.ok && !dogDegraded ? "ok" : "failed",
      item_count: dogOutcomes.sampled ?? 0,
      error: dogOutcomes.ok && !dogDegraded ? ""
        : String(dogOutcomes.error || dogOutcomes.dexErr ||
            "dog_outcomes_degraded_prices_zero"),
      note: "ms=" + (Date.now() - tD) + " claimed=" + (dogOutcomes.claimed ?? "?") +
        " wanted=" + (dogOutcomes.wanted ?? "?") + " fetched=" + (dogOutcomes.fetched ?? "?") +
        " prices=" + (dogOutcomes.prices ?? "?") + " sampled=" + (dogOutcomes.sampled ?? "?") +
        " fallbackHit=" + (dogOutcomes.fallbackHit ?? 0) + " backupHit=" + (dogOutcomes.backupHit ?? 0) +
        " attempts=" + (dogOutcomes.dexAttempts ?? "?") +
        " dex429=" + (dogOutcomes.dex429 ?? 0) +
        " degraded=" + (dogOutcomes.degraded || dogDegraded ? 1 : 0) +
        " partial=" + (dogOutcomes.partial ? 1 : 0) +
        (dogOutcomes.partialReason ? " partialReason=" + dogOutcomes.partialReason : "") +
        " excludedStopped=" + (dogOutcomes.excludedStopped ?? 0) +
        " throttled=" + (dogOutcomes.throttled ?? 0) + " carry=" + (dogOutcomes.carry ?? 0) +
        (dogOutcomes.dexErr ? " dexErr=" + dogOutcomes.dexErr : "") +
        " src=" + Object.entries(dogOutcomes.priceSources || {})
          .map(([k, v]) => k + ":" + v).join(",") +
        " savedAt=" + (dogOutcomes.savedAt || "?") });
    // steps 即时落库（不等 deals）：11:32轮 alpha/outcomes 已刷新但 deals
    // 久未完成，steps 若随 applyIngest 写则 hub-status 仍看不到。
    const db = hubRest(env);
    let stepsPersisted = false;
    try { await withTimeout(db.insertSourceRuns(stepRuns), 10000, "stepRuns"); stepsPersisted = true; }
    catch { /* 落库失败则随 applyIngest 兜底写 */ }
    let sources = [], deals = [], dealsError = null;
    try {
      ({ sources, deals } = await withTimeout(
        collectDeals(now, { skipCrypto: true }), 90000, "collectDeals"));
    } catch (e) { dealsError = String(e && e.message || e); }
    if (dealsError) return json({ ok: true, partial: true, stepsPersisted,
      dealsError, dogOutcomes, alphaCollect, ingestedAt: toIso(now) });
    const existing = await db.listExisting(1000);
    const plan = await planIngest(existing, deals, now);
    const result = await db.applyIngest({
      now: toIso(now),
      inserts: plan.inserts,
      updates: plan.updates,
      source_runs: [...(stepsPersisted ? [] : stepRuns), ...sourceRunsFrom(sources, now)],
    });
    return json({
      ok: true,
      stepsPersisted, dealsError,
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

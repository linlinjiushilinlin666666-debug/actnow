// 信息调度层 S1 单测：node --test hub/test/
// 覆盖：归一化链接/标题键/相似度、时效四态、priority 理由必填、去重三级、同批重跑不新增（mock DB）、
//       source_runs 汇总（失败源可见）、hub-ingest 鉴权 401/503、hub-status 未配置 503。
import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeUrl, titleKey, titleSimilarity, computeStatus, deadlineLabel,
  computePriority, planIngest, sourceRunsFrom, summarizeSourceRuns,
} from "../../functions/api/_hub-lib.js";
import { onRequestPost } from "../../functions/api/hub-ingest.js";
import { onRequestGet } from "../../functions/api/hub-status.js";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const H = 3600 * 1000, D = 24 * H;
const deal = (over = {}) => ({
  title: "京东PLUS会员年卡限时优惠活动", url: "https://example.com/deal/1?utm_source=share",
  source: "测试源", category: "话费会员", region: "国内",
  publishedAt: NOW - H, expiresAt: null, free: false, sourceTier: "aggregator",
  sourceCount: 1, discountText: "", note: "", ...over,
});

test("normalizeUrl 去跟踪参数/www/片段并统一 https", () => {
  assert.equal(normalizeUrl("http://www.Example.com/a/?utm_source=x&b=2&a=1#frag"),
    "https://example.com/a?a=1&b=2");
  assert.equal(normalizeUrl("https://example.com/a?spm=123"), "https://example.com/a");
  assert.equal(normalizeUrl("not a url"), "");
  assert.equal(normalizeUrl("javascript:alert(1)"), "");
});

test("titleKey 与相似度", () => {
  assert.equal(titleKey(" 京东 PLUS：会员年卡！"), "京东plus会员年卡");
  assert.equal(titleSimilarity("京东PLUS会员年卡限时优惠", "京东PLUS会员年卡限时优惠"), 1);
  assert.ok(titleSimilarity("京东PLUS会员年卡限时优惠活动", "京东PLUS会员年卡限时优惠活动开启") >= 0.82);
  assert.ok(titleSimilarity("京东PLUS会员年卡限时优惠活动", "淘宝88VIP年卡大促开启") < 0.82);
});

test("时效四态：48h内 expiring / 过后 expired / 无截止7天 needs_review / 时效未知", () => {
  assert.equal(computeStatus({ deadlineAt: NOW + 10 * H, firstSeenAt: NOW }, NOW), "expiring");
  assert.equal(computeStatus({ deadlineAt: NOW - H, firstSeenAt: NOW - D }, NOW), "expired");
  assert.equal(computeStatus({ deadlineAt: NOW + 5 * D, firstSeenAt: NOW }, NOW), "active");
  assert.equal(computeStatus({ deadlineAt: null, firstSeenAt: NOW - 8 * D }, NOW), "needs_review");
  assert.equal(computeStatus({ deadlineAt: null, firstSeenAt: NOW - D }, NOW), "active");
  assert.equal(computeStatus({ deadlineAt: NOW + 5 * D, firstSeenAt: NOW, duplicate: true }, NOW),
    "needs_review");
  assert.equal(deadlineLabel(null, NOW), "时效未知");
});

test("priority 高/中/低且理由必填、不算总分", () => {
  const high = computePriority(deal({ expiresAt: NOW + 10 * H }), NOW);
  assert.equal(high.priority, "高");
  assert.match(high.priorityReason, /48小时内截止/);
  const mid = computePriority(deal({ free: true }), NOW);
  assert.equal(mid.priority, "中");
  assert.match(mid.priorityReason, /免费/);
  const low = computePriority(deal(), NOW);
  assert.equal(low.priority, "低");
  assert.match(low.priorityReason, /时效未知/);
  for (const p of [high, mid, low]) assert.ok(p.priorityReason.trim().length > 0);
});

// mock DB：把 plan 应用成 existing 行（模拟 apply_ingest 的 id 分配与 duplicate_of_ref 解析）
function applyPlanToMock(existing, plan, nextId) {
  const refToId = new Map();
  const rows = [...existing];
  for (const ins of plan.inserts) {
    const id = nextId++;
    refToId.set(ins.client_ref, id);
    rows.push({ ...ins, id,
      duplicate_of: ins.duplicate_of ?? (ins.duplicate_of_ref ? refToId.get(ins.duplicate_of_ref) : null) });
  }
  return { rows, nextId };
}

test("去重三级 + 同批重跑不新增（mock）", async () => {
  const batch = [
    deal(),
    deal({ title: "淘宝88VIP年卡大促开启领取", url: "https://shop.example.com/vip" }),
  ];
  const plan1 = await planIngest([], batch, NOW);
  assert.equal(plan1.inserts.length, 2);
  const { rows, nextId } = applyPlanToMock([], plan1, 1);

  // 同批重跑：归一化链接相同（一级）-> 0 新增，只更新 last_seen
  const plan2 = await planIngest(rows, batch, NOW + H);
  assert.equal(plan2.inserts.length, 0, "同批重跑不得新增");
  assert.equal(plan2.updates.length, 2);
  assert.equal(plan2.skipped, 2);

  // 二级：链接不同但标题+域名相同 -> 不新增
  const plan3 = await planIngest(rows,
    [deal({ url: "https://example.com/other-path" })], NOW + H);
  assert.equal(plan3.inserts.length, 0);

  // 三级：标题相似、域名不同 -> 新增但 needs_review + duplicate_of 指向原条目，不自动合并
  const plan4 = await planIngest(rows,
    [deal({ title: "京东PLUS会员年卡限时优惠活动开启", url: "https://other.example.net/x" })], NOW + H);
  assert.equal(plan4.inserts.length, 1);
  assert.equal(plan4.inserts[0].status, "needs_review");
  assert.equal(plan4.inserts[0].duplicate_of, rows[0].id);
  assert.match(plan4.inserts[0].note, /未自动合并/);

  // 同批内相似：duplicate_of_ref 指向同批先插入行
  const plan5 = await planIngest([], [
    deal(),
    deal({ title: "京东PLUS会员年卡限时优惠活动开启", url: "https://other.example.net/x" }),
  ], NOW);
  assert.equal(plan5.inserts.length, 2);
  assert.equal(plan5.inserts[1].status, "needs_review");
  assert.equal(plan5.inserts[1].duplicate_of_ref, plan5.inserts[0].client_ref);
  const applied = applyPlanToMock([], plan5, nextId);
  assert.equal(applied.rows[1].duplicate_of, applied.rows[0].id);
});

test("source_runs：失败源名/原因保留，汇总取每源最新", () => {
  const runs = sourceRunsFrom([
    { key: "manmanbuy", name: "慢慢买好价", state: "failed", count: 0, error: "403 被拦(源站拒绝云端出口)" },
    { key: "v2ex-deals", name: "V2EX优惠信息", state: "ok", count: 5 },
    { key: "panews-wool", name: "PANews(活动过滤)", state: "filtered", count: 0, note: "币圈源·本轮未抓取" },
  ], NOW);
  assert.equal(runs[0].state, "failed");
  assert.match(runs[0].error, /403/);
  const summary = summarizeSourceRuns([
    ...runs,
    { run_at: new Date(NOW - H).toISOString(), source_key: "manmanbuy", source_name: "慢慢买好价",
      state: "ok", item_count: 40, error: "", note: "" },
  ]);
  assert.equal(summary.failedSources.length, 1);
  assert.equal(summary.failedSources[0].name, "慢慢买好价");
});

const ctx = (env, headers = {}) => ({
  env, request: new Request("https://actnow-cwi.pages.dev/api/hub-ingest",
    { method: "POST", headers }),
});

test("hub-ingest 鉴权：未配置 token 503 / 无错 token 401 / Supabase 未配置 503", async () => {
  assert.equal((await onRequestPost(ctx({}))).status, 503);
  assert.equal((await onRequestPost(ctx({ AGENT_TASK_TOKEN: "t" }))).status, 401);
  assert.equal((await onRequestPost(ctx({ AGENT_TASK_TOKEN: "t" },
    { authorization: "Bearer wrong" }))).status, 401);
  assert.equal((await onRequestPost(ctx({ AGENT_TASK_TOKEN: "t" },
    { authorization: "Bearer t" }))).status, 503);
});

test("hub-status 未配置 Supabase 如实 503，不假成功", async () => {
  const res = await onRequestGet({ env: {}, request: new Request("https://x/api/hub-status") });
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.ok, false);
});

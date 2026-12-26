// S2 单测：node --test hub/test/s2.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { planIngest, parseItemFilters, validateTaskDraft, templateTaskDraft,
  forceSensitiveSteps, isLegalTaskTransition, parseReviewBatch } from "../../functions/api/_hub-lib.js";
import { onRequestGet as itemsGet } from "../../functions/api/hub-items.js";
import { onRequestPost as reviewPost } from "../../functions/api/hub-items-review.js";
import { onRequestPost as tasksPost } from "../../functions/api/hub-tasks.js";

const NOW = Date.parse("2026-12-27T12:00:00Z"), H = 3600e3;
const deal = (o = {}) => ({ title: "京东PLUS会员年卡限时优惠活动",
  url: "https://example.com/deal/1", source: "测试源", category: "话费会员",
  region: "国内", publishedAt: NOW - H, expiresAt: null, free: false,
  sourceTier: "aggregator", sourceCount: 1, discountText: "", note: "", ...o });

test("人工终态不被采集改回；confirmed 接收新截止转临期", async () => {
  for (const manual of ["confirmed", "merged", "discarded"]) {
    const existing = [{ id: 7, normalized_url: "https://example.com/deal/1",
      title_key: "京东plus会员年卡限时优惠活动", domain: "example.com",
      title: deal().title, first_seen_at: new Date(NOW - 9 * 24 * H).toISOString(),
      deadline_at: null, status: manual === "confirmed" ? "active" : manual,
      manual_status: manual, duplicate_of: null }];
    const plan = await planIngest(existing,
      [deal({ expiresAt: NOW + 24 * H })], NOW);
    assert.equal(plan.inserts.length, 0, manual + " 不得复活新增");
    if (manual === "confirmed") {
      assert.equal(plan.updates[0].patch.status, "expiring", "确认条目临近截止须转临期");
      assert.equal(plan.updates[0].patch.deadline_at, new Date(NOW + 24 * H).toISOString());
    } else assert.deepEqual(Object.keys(plan.updates[0].patch), ["last_seen_at"]);
  }
});

test("条目筛选参数校验", () => {
  assert.equal(parseItemFilters(new URLSearchParams("status=active&priority=高")).status, "active");
  assert.equal(parseItemFilters(new URLSearchParams("status=bogus")).error, "bad_status");
  assert.equal(parseItemFilters(new URLSearchParams("priority=urgent")).error, "bad_priority");
  assert.equal(parseItemFilters(new URLSearchParams("limit=9999")).limit, 200);
});

test("敏感步骤强制 C + 草稿校验（依据同源/截止取条目）", () => {
  const item = { title: "甲活动", source_url: "https://example.com/a", domain: "example.com",
    deadline_at: "2027-01-01T00:00:00.000Z", note: "" };
  const { steps, forced } = forceSensitiveSteps([
    { seq: 1, action: "登录账号支付下单", automation: "A", evidence_url: item.source_url },
    { seq: 2, action: "整理记录", action_type: "organize", automation: "A", evidence_url: item.source_url }]);
  assert.equal(steps[0].automation, "C"); assert.deepEqual(forced, [1]);
  assert.equal(steps[1].automation, "A");
  const bad = validateTaskDraft({ goal: "g", skip_if: "s", deadline_at: "2099-01-01",
    steps: [{ seq: 1, action: "看", automation: "B", evidence_url: "https://evil.example.net/x" }] }, item);
  assert.equal(bad.ok, false); assert.match(bad.errors.join(), /不同源/);
  assert.equal(bad.draft.deadline_at, item.deadline_at, "截止只取条目不取模型");
  const good = validateTaskDraft(templateTaskDraft(item), item);
  assert.equal(good.ok, true, good.errors.join());
});

test("任务状态机合法/非法 + 重试上限", () => {
  assert.ok(isLegalTaskTransition("draft", "ready"));
  assert.ok(isLegalTaskTransition("running", "blocked"));
  assert.ok(!isLegalTaskTransition("draft", "done"));
  assert.ok(!isLegalTaskTransition("done", "ready"));
  assert.ok(isLegalTaskTransition("failed", "ready", 2));
  assert.ok(!isLegalTaskTransition("failed", "ready", 3));
});

const ctx = (env, url, method = "GET", body) => ({ env,
  request: new Request(url, { method, headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}) }) });
test("S2 接口鉴权：未配置 503 / 无 token 401 / 参数非法 400", async () => {
  assert.equal((await itemsGet(ctx({}, "https://x/api/hub-items"))).status, 503);
  assert.equal((await itemsGet(ctx({ AGENT_TASK_TOKEN: "t" }, "https://x/api/hub-items"))).status, 401);
  assert.equal((await reviewPost(ctx({ AGENT_TASK_TOKEN: "t" },
    "https://x/api/hub-items-review", "POST", { id: 1, action: "confirm" }))).status, 401);
  assert.equal((await tasksPost(ctx({ AGENT_TASK_TOKEN: "t" },
    "https://x/api/hub-tasks", "POST", { itemId: 1 }))).status, 401);
});

test("待复核批量入参：items/ids 两形态 + 逐条非法占位 + 整批上限", () => {
  const a = parseReviewBatch({ items: [
    { id: 1, action: "confirm" }, { id: 2, action: "merge", mergeIntoId: 1 },
    { id: 3, action: "discard", note: "过期" }] });
  assert.equal(a.batch, true); assert.equal(a.entries.length, 3);
  assert.ok(a.entries.every((e) => !e.error));
  const b = parseReviewBatch({ ids: [4, 5], action: "discard" });
  assert.deepEqual(b.entries.map((e) => [e.id, e.action]), [[4, "discard"], [5, "discard"]]);
  const c = parseReviewBatch({ items: [
    { id: 6, action: "confirm" }, { id: 6, action: "discard" },
    { id: 7, action: "merge" }, { id: 8, action: "merge", mergeIntoId: 8 },
    { id: -1, action: "confirm" }, { id: 9, action: "bogus" }] });
  assert.deepEqual(c.entries.map((e) => e.error),
    [null, "duplicate_id_in_batch", "merge_target_required", "merge_into_self", "bad_id", "bad_action"]);
  assert.equal(parseReviewBatch({ items: [] }).error, "empty_batch");
  assert.equal(parseReviewBatch({ ids: Array.from({ length: 101 }, (_, i) => i + 1),
    action: "confirm" }).error, "batch_too_large");
  assert.equal(parseReviewBatch({}).error, "bad_body");
  const single = parseReviewBatch({ id: 1, action: "confirm" });
  assert.equal(single.batch, false); assert.equal(single.entries.length, 1);
});

test("待复核批量执行：逐条结果、部分失败不回滚已成功条目", async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const args = JSON.parse(opts.body); calls.push(args.p_id);
    if (args.p_id === 2) return new Response(JSON.stringify(
      { code: "23514", message: "already reviewed" }), { status: 400,
      headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ id: args.p_id, manual_status: args.p_action }),
      { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const env = { AGENT_TASK_TOKEN: "t", SUPABASE_URL: "https://db.example.com",
      SUPABASE_SERVICE_ROLE_KEY: "k" };
    const req = (body) => ({ env, request: new Request("https://x/api/hub-items-review",
      { method: "POST", headers: { "content-type": "application/json",
        authorization: "Bearer t" }, body: JSON.stringify(body) }) });
    const res = await reviewPost(req({ items: [
      { id: 1, action: "confirm" }, { id: 2, action: "discard" },
      { id: 3, action: "merge", mergeIntoId: 1 }, { id: 4, action: "bogus" }] }));
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.batch, true); assert.equal(out.total, 4);
    assert.equal(out.succeeded, 2); assert.equal(out.failed, 2); assert.equal(out.ok, false);
    assert.deepEqual(out.results.map((r) => [r.id, r.ok]),
      [[1, true], [2, false], [3, true], [4, false]]);
    assert.equal(out.results[1].pgCode, "23514");
    assert.equal(out.results[3].error, "bad_action");
    assert.deepEqual(calls, [1, 2, 3], "非法条不打 DB，其余逐条执行不因失败中断");
    const one = await reviewPost(req({ id: 1, action: "confirm" }));
    assert.deepEqual(Object.keys(await one.json()).sort(), ["item", "ok"], "单条旧形状不变");
  } finally { globalThis.fetch = origFetch; }
});

test("漏洞2 A白名单按action_type：绑卡/续费/抢购/子串借名不得标A", () => {
  const { steps, forced } = forceSensitiveSteps([
    { seq: 1, action: "绑定银行卡并实名认证", automation: "A" },
    { seq: 2, action: "开通会员自动续费", automation: "A" },
    { seq: 3, action: "扫码抢购", automation: "A" },
    { seq: 4, action: "整理记录", action_type: "organize", automation: "A" },
    { seq: 5, action: "写文案并提醒站长", action_type: "copywriting", automation: "A" },
    { seq: 6, action: "打开原文核对", automation: "A" },
    { seq: 7, action: "整理资料后绑卡并开通自动续费", automation: "A" },
    { seq: 8, action: "整理资料后绑卡并开通自动续费", action_type: "organize", automation: "A" }]);
  // 7 无类型降B；8 借 organize 类型夹带绑卡/续费降B
  assert.deepEqual(steps.map((x) => x.automation), ["B", "B", "B", "A", "A", "B", "B", "B"]);
  assert.deepEqual(forced, [1, 2, 3, 6, 7, 8]);
  assert.equal(steps[6].action_type, "other");
});
test("漏洞3 ready直转running非法（只走claim）", () => {
  assert.ok(!isLegalTaskTransition("ready", "running"));
  assert.ok(isLegalTaskTransition("blocked", "running"));
});
test("漏洞5 模型草稿缺goal进待复核不报错；模型失败记录原因", async () => {
  const item = { title: "甲活动", source_url: "https://example.com/a", domain: "example.com",
    deadline_at: null, note: "" };
  const v = validateTaskDraft({ steps: [{ seq: 1, action: "整理", automation: "A",
    evidence_url: item.source_url }], skip_if: "s" }, item);
  assert.equal(v.ok, false); assert.match(v.errors.join(), /goal 缺失/);
  assert.ok(v.draft.goal.length > 0, "goal 兜底非空可落库待复核");
  // 接口层：模型返回缺 goal / 模型 500，两路都落 draft+review_needed 并记录
  const origFetch = globalThis.fetch; const inserted = [];
  let modelMode = "nogoal";
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("dashscope")) {
      if (modelMode === "fail") return new Response("err", { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content:
        JSON.stringify({ steps: [{ seq: 1, action: "整理", automation: "A",
          evidence_url: item.source_url }], skip_if: "s" }) } }] }),
        { status: 200, headers: { "content-type": "application/json" } });
    }
    if (u.includes("items?")) return new Response(JSON.stringify([item]),
      { status: 200, headers: { "content-type": "application/json" } });
    inserted.push(JSON.parse(opts.body));
    return new Response(JSON.stringify([{ id: 1, ...inserted[inserted.length - 1] }]),
      { status: 201, headers: { "content-type": "application/json" } });
  };
  try {
    const env = { AGENT_TASK_TOKEN: "t", SUPABASE_URL: "https://db.example.com",
      SUPABASE_SERVICE_ROLE_KEY: "k", DASHSCOPE_API_KEY: "d" };
    const req = () => ({ env, request: new Request("https://x/api/hub-tasks",
      { method: "POST", headers: { "content-type": "application/json",
        authorization: "Bearer t" }, body: JSON.stringify({ itemId: 1 }) }) });
    let res = await tasksPost(req()); assert.equal(res.status, 202);
    assert.equal(inserted[0].review_needed, true);
    assert.ok(inserted[0].goal.length > 0);
    modelMode = "fail";
    res = await tasksPost(req()); assert.equal(res.status, 202);
    assert.equal(inserted[1].review_needed, true);
    assert.match(inserted[1].validation_errors.join(), /model_http_500/);
  } finally { globalThis.fetch = origFetch; }
});

test("草稿编辑与复核通过入口（edit/approve 走 RPC，编辑步骤强制降级）", async () => {
  const origFetch = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ id: 9, status: "draft" }),
      { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const env = { AGENT_TASK_TOKEN: "t", SUPABASE_URL: "https://x.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "k" };
    const req = (body) => ({ env, request: new Request("https://site/api/hub-tasks",
      { method: "POST", headers: { authorization: "Bearer t", "content-type": "application/json" },
        body: JSON.stringify(body) }) });
    let res = await tasksPost(req({ action: "edit", id: 9, expectedVersion: 2,
      patch: { goal: "新目标", status: "ready", deadline_at: "2099-01-01",
        steps: [{ seq: 1, action: "整理资料后绑卡", automation: "A" }] } }));
    assert.equal(res.status, 200);
    assert.match(calls[0].url, /rpc\/update_task_draft/);
    assert.equal(calls[0].body.p_patch.steps[0].automation, "B", "编辑步骤同样强制降级");
    assert.equal(calls[0].body.p_patch.status, undefined, "编辑不许改 status");
    assert.equal(calls[0].body.p_patch.deadline_at, undefined, "编辑不许改截止");
    res = await tasksPost(req({ action: "approve", id: 9, note: "已核对" }));
    assert.equal(res.status, 200);
    assert.match(calls[1].url, /rpc\/approve_task_review/);
  } finally { globalThis.fetch = origFetch; }
});

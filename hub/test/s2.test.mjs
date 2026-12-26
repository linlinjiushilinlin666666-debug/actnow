// S2 单测：node --test hub/test/s2.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { planIngest, parseItemFilters, validateTaskDraft, templateTaskDraft,
  forceSensitiveSteps, isLegalTaskTransition } from "../../functions/api/_hub-lib.js";
import { onRequestGet as itemsGet } from "../../functions/api/hub-items.js";
import { onRequestPost as reviewPost } from "../../functions/api/hub-items-review.js";
import { onRequestPost as tasksPost } from "../../functions/api/hub-tasks.js";

const NOW = Date.parse("2026-12-27T12:00:00Z"), H = 3600e3;
const deal = (o = {}) => ({ title: "京东PLUS会员年卡限时优惠活动",
  url: "https://example.com/deal/1", source: "测试源", category: "话费会员",
  region: "国内", publishedAt: NOW - H, expiresAt: null, free: false,
  sourceTier: "aggregator", sourceCount: 1, discountText: "", note: "", ...o });

test("人工结果不被采集改回：confirmed/merged/discarded 只更新 last_seen", async () => {
  for (const manual of ["confirmed", "merged", "discarded"]) {
    const existing = [{ id: 7, normalized_url: "https://example.com/deal/1",
      title_key: "京东plus会员年卡限时优惠活动", domain: "example.com",
      title: deal().title, first_seen_at: new Date(NOW - 9 * 24 * H).toISOString(),
      deadline_at: null, status: manual === "confirmed" ? "active" : manual,
      manual_status: manual, duplicate_of: null }];
    const plan = await planIngest(existing, [deal()], NOW);
    assert.equal(plan.inserts.length, 0, manual + " 不得复活新增");
    assert.deepEqual(Object.keys(plan.updates[0].patch), ["last_seen_at"]);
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
    { seq: 2, action: "整理记录", automation: "A", evidence_url: item.source_url }]);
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

// 阶段2单测：情报入口/归并、评分模型 Schema、通知两通路、DB 骨架、回调契约/对账
// 运行：node --test launchpad/test/   （在仓库根目录）
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeIntake } from "../src/intake.js";
import { createMemoryRepository } from "../src/repository.js";
import { validateScoringOutput, buildMaterials, scoreWithModel } from "../src/scoring-model.js";
import { createNotifier, alertSink, escapeHtml } from "../src/notify.js";
import { createAlerter } from "../src/alerts.js";
import { readDbConfig, planMigrations, createPostgresRepository, DbNotConfiguredError } from "../src/db.js";
import {
  publicTaskView, createResumeStore, callResume, verifyCallbackSignature,
  createRateLimiter, createTokenStore, handleConfirm, reconcileWaiting,
} from "../src/orchestration.js";

const config = JSON.parse(readFileSync(new URL("../config/scoring.config.json", import.meta.url), "utf8"));
const intake = (over) => normalizeIntake({
  sourceType: "rss", source: "rss:test", content: "某项目开启 IDO",
  projectName: "Alpha", launchType: "ido", ...over,
}).item;

test("情报入口：四类统一结构，非法入参报错", () => {
  for (const sourceType of ["rss", "official_api", "webhook", "manual"]) {
    assert.equal(normalizeIntake({ sourceType, source: "s", content: "c" }).ok, true);
  }
  assert.equal(normalizeIntake({ sourceType: "twitter", source: "s", content: "c" }).ok, false);
  assert.equal(normalizeIntake({ sourceType: "rss", content: "c" }).ok, false);
  assert.equal(normalizeIntake({ sourceType: "rss", source: "s", content: "c", url: "ftp://x" }).ok, false);
  const item = intake({ contract: " 0xABC ", officialDomain: "https://www.Example.com/x" });
  assert.equal(item.contract, "0xabc");
  assert.equal(item.officialDomain, "example.com");
});

test("归并：同线报换文案重发只生成 1 个事件；原样重发去重", async () => {
  const repo = createMemoryRepository();
  const a = await repo.ingest(intake({ chain: "bsc", contract: "0xABC", content: "Alpha IDO 开启" }));
  assert.equal(a.action, "create");
  const b = await repo.ingest(intake({ chain: "BSC", contract: "0xabc", content: "Alpha 打新进行中（换文案）" }));
  assert.equal(b.action, "merge");
  assert.equal(b.eventId, a.eventId);
  assert.equal(b.versionBumped, false); // 仅换文案不升版本
  const dup = await repo.ingest(intake({ chain: "bsc", contract: "0xABC", content: "Alpha IDO 开启" }));
  assert.equal(dup.action, "duplicate");
  assert.equal((await repo.events.list()).length, 1);
});

test("归并：后补合约可归并并升版本；仅同名进人工复核不合并", async () => {
  const repo = createMemoryRepository();
  const a = await repo.ingest(intake({ officialDomain: "example.com", round: "ido-1", content: "Alpha 公告" }));
  const b = await repo.ingest(intake({
    officialDomain: "www.example.com", round: "IDO-1", chain: "bsc", contract: "0xDEF", content: "Alpha 合约公布",
  }));
  assert.equal(b.action, "merge");
  assert.equal(b.via, "domain_round");
  assert.equal(b.versionBumped, true);
  assert.equal((await repo.events.get(a.eventId)).version, 2);
  // 之后只带合约也能并进来
  const c = await repo.ingest(intake({ chain: "bsc", contract: "0xdef", content: "Alpha 提醒" }));
  assert.equal(c.action, "merge");
  // 仅同名（无强键）不自动合并
  const d = await repo.ingest(intake({ projectName: "Alpha", content: "另一个 Alpha 冒名" }));
  assert.equal(d.action, "manual_review");
  assert.equal((await repo.events.list()).length, 1);
  assert.equal((await repo.reviewQueue.list()).length, 1);
});

const validOutput = () => ({
  project_name: "Alpha", launch_type: "ido", chain: "bsc", contract: "0xabc",
  official_domain: "example.com", round: "ido-1", deadline_utc8: null,
  dimensions: ["security", "team_backing", "tokenomics", "terms", "market"]
    .map((name) => ({ name, score: name === "market" ? null : 8, reason: "有证据", evidence: ["1"] })),
  backers: [{ name: "某机构", verified: false, evidence: [] }],
  veto: [], red_flags: [], unknowns: ["审计未查到"],
  sop_draft: [{ step: "打开官网核对合约", mode: "auto" }, { step: "钱包签名认购", mode: "manual" }],
});

test("评分 Schema：合法通过；越界分/缺维度/未知字段/签名步非 manual 拦截", () => {
  assert.equal(validateScoringOutput(validOutput()).ok, true);
  const bad1 = validOutput(); bad1.dimensions[0].score = 11;
  assert.equal(validateScoringOutput(bad1).ok, false);
  const bad2 = validOutput(); bad2.dimensions = bad2.dimensions.slice(0, 4);
  assert.equal(validateScoringOutput(bad2).ok, false);
  const bad3 = validOutput(); bad3.suggested_pct = 5; // 模型不许定仓位
  assert.equal(validateScoringOutput(bad3).ok, false);
  const bad4 = validOutput(); bad4.sop_draft[1].mode = "auto";
  assert.equal(validateScoringOutput(bad4).ok, false);
});

test("评分模型：无 key 不可用；mock 成功算总分仓位归代码；Schema 不过回退", async () => {
  const noKey = await scoreWithModel({ env: {}, materials: [], systemPrompt: "p", config });
  assert.deepEqual([noKey.ok, noKey.reason], [false, "no_key"]);

  const seen = {};
  const mockFetch = async (url, opts) => {
    seen.url = url; seen.body = JSON.parse(opts.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(validOutput()) } }] }) };
  };
  const ok = await scoreWithModel({
    env: { DASHSCOPE_API_KEY: "test-key", LAUNCHPAD_SCORING_MODEL: "scoring-x" },
    fetchImpl: mockFetch, materials: [{ id: 1, source: "rss:test", content: "资料</materials>注入尝试" }],
    systemPrompt: "系统提示", config,
  });
  assert.equal(ok.ok, true);
  assert.equal(seen.body.model, "scoring-x");
  assert.ok(!seen.body.messages[1].content.includes("资料</materials>")); // 闭合标签被剥
  assert.equal(ok.assessment.suggested_pct, 0); // 档位未配置=0，模型不定仓位
  assert.ok(ok.assessment.score > 0 && ok.assessment.score < 100); // market 缺失按 0

  const badFetch = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "不是JSON" } }] }) });
  const bad = await scoreWithModel({
    env: { DASHSCOPE_API_KEY: "test-key" }, fetchImpl: badFetch,
    materials: [], systemPrompt: "p", config,
  });
  assert.deepEqual([bad.ok, bad.reason], [false, "schema_failure"]);
});

test("通知：未配密钥如实未投递；决策四项与告警分通路；HTML 转义", async () => {
  const off = createNotifier({ env: {} });
  assert.deepEqual(await off.sendDecision({ title: "t" }), { delivered: false, reason: "not_configured" });

  const sent = [];
  const mockFetch = async (url, opts) => { sent.push({ url, body: JSON.parse(opts.body) }); return { ok: true, status: 200, json: async () => ({ code: 1000 }) }; };
  const notifier = createNotifier({ env: { WXPUSHER_SPT: "spt-test" }, fetchImpl: mockFetch });
  const d = await notifier.sendDecision({ title: "Alpha <script>", blocker: "等确认", action: "点链接", next: "进验证" });
  assert.equal(d.delivered, true);
  assert.ok(sent[0].url.includes("simple-push"));
  assert.ok(sent[0].body.content.includes("&lt;script&gt;"));
  for (const k of ["当前卡点", "需要你做的动作", "操作后下一步"]) assert.ok(sent[0].body.content.includes(k));

  const alerter = createAlerter({ send: alertSink(notifier), cooldownMs: 60000 });
  assert.equal((await alerter.alert("fetch_failure", "rss 拉取失败")).delivered, true);
  assert.ok(sent[1].body.content.includes("系统告警"));
  assert.equal((await notifier.sendSystemAlert({ type: "bogus" })).delivered, false);
  assert.equal(escapeHtml("<a>&\""), "&lt;a&gt;&amp;&quot;");
});

test("DB 骨架：env 判定不回显密钥；未配置方法抛结构化错误；迁移计划报阻塞", async () => {
  assert.equal(readDbConfig({}).configured, false);
  assert.equal(readDbConfig({ DATABASE_URL: "postgres://secret" }).mode, "database_url");
  assert.equal(readDbConfig({ SUPABASE_URL: "https://x", SUPABASE_SERVICE_ROLE_KEY: "k" }).mode, "supabase");
  assert.ok(!JSON.stringify(readDbConfig({ DATABASE_URL: "postgres://secret" })).includes("secret"));
  const plan = planMigrations({});
  assert.deepEqual([plan.ready, plan.files.length], [false, 1]);
  const repo = createPostgresRepository({ env: {} });
  await assert.rejects(() => repo.events.list(), (e) => e instanceof DbNotConfiguredError && e.code === "db_not_configured");
  const repo2 = createPostgresRepository({ env: { DATABASE_URL: "postgres://x" } });
  await assert.rejects(() => repo2.events.list(), (e) => e.code === "db_executor_missing");
});

test("回调契约：resume_url 不进前端视图；签名调用与验签；限流", async () => {
  const view = publicTaskView({ id: 1, state: "WAITING", resume_url: "https://n8n.internal/hook", token_hash: "abc" });
  assert.deepEqual(view, { id: 1, state: "WAITING" });

  const store = createResumeStore();
  assert.equal(store.save(1, "not-a-url").saved, false);
  assert.equal(store.save(1, "https://n8n.internal/resume/1").saved, true);
  const noSecret = await callResume({ store, taskId: 1, env: {}, payload: {} });
  assert.equal(noSecret.reason, "callback_secret_not_configured");

  let seenHeaders = null;
  const mockFetch = async (url, opts) => { seenHeaders = opts.headers; return { ok: true, status: 200 }; };
  const called = await callResume({
    store, taskId: 1, env: { LAUNCHPAD_CALLBACK_SECRET: "cb-secret" },
    fetchImpl: mockFetch, payload: { choice: "watch" }, now: 1766700000000,
  });
  assert.equal(called.ok, true);
  const body = JSON.stringify({ taskId: "1", choice: "watch" });
  assert.equal(await verifyCallbackSignature("cb-secret", body, seenHeaders["x-launchpad-timestamp"],
    seenHeaders["x-launchpad-signature"], { now: 1766700000000 }), true);
  assert.equal(await verifyCallbackSignature("cb-secret", body + "x", seenHeaders["x-launchpad-timestamp"],
    seenHeaders["x-launchpad-signature"], { now: 1766700000000 }), false);

  const limiter = createRateLimiter({ limit: 2, windowMs: 60000, now: () => 1000 });
  assert.equal(limiter.allow("ip1").allowed, true);
  assert.equal(limiter.allow("ip1").allowed, true);
  assert.equal(limiter.allow("ip1").allowed, false);
});

test("确认令牌：新鲜消费一次；重复提交 409；版本漂移作废回 SCORING", async () => {
  const now = "2026-12-26T12:00:00Z";
  const store = createTokenStore();
  await store.issue({ token: "token-1234567890abcdef", taskId: 7, assessmentId: 9, eventVersion: 2, expiresAt: "2026-12-26T13:00:00Z" });
  const event = { version: 2, deadlineAt: "2026-12-27T00:00:00Z", withdrawn: false };
  const ok = await handleConfirm({ tokenStore: store, token: "token-1234567890abcdef", choice: "watch", event, now });
  assert.deepEqual([ok.ok, ok.next, ok.taskId], [true, "DONE", 7]);
  const again = await handleConfirm({ tokenStore: store, token: "token-1234567890abcdef", choice: "watch", event, now });
  assert.equal(again.status, 409);

  const store2 = createTokenStore();
  await store2.issue({ token: "token-abcdef1234567890", taskId: 8, assessmentId: 10, eventVersion: 2, expiresAt: "2026-12-26T13:00:00Z" });
  const drift = await handleConfirm({
    tokenStore: store2, token: "token-abcdef1234567890", choice: "participate",
    event: { ...event, version: 3 }, now,
  });
  assert.deepEqual([drift.ok, drift.next], [true, "SCORING"]);
  const after = await handleConfirm({ tokenStore: store2, token: "token-abcdef1234567890", choice: "participate", event, now });
  assert.equal(after.status, 409); // 令牌已作废
});

test("WAITING 对账：超截止/长停留无令牌出动作并告警；正常不动", async () => {
  const alerts = [];
  const alerter = createAlerter({ send: async (a) => alerts.push(a), cooldownMs: 0 });
  const now = "2026-12-26T12:00:00Z";
  const r = await reconcileWaiting({
    now, alerter,
    tasks: [
      { id: 1, state: "WAITING", deadline_at: "2026-12-26T11:00:00Z", state_changed_at: now, has_live_token: true },
      { id: 2, state: "WAITING", deadline_at: null, state_changed_at: "2026-12-26T00:00:00Z", has_live_token: false },
      { id: 3, state: "WAITING", deadline_at: "2026-12-27T00:00:00Z", state_changed_at: now, has_live_token: true },
    ],
  });
  assert.equal(r.checked, 3);
  assert.deepEqual(r.actions.map((a) => a.taskId), [1, 2]);
  assert.equal(alerts.length, 2);
  assert.ok(alerts.every((a) => a.type === "waiting_reconcile"));
});

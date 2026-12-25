// 阶段1单测：归一化/归并、评分仓位、状态机/Freshness、对账、告警接口
// 运行：node --test launchpad/test/   （在仓库根目录）
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeContract, normalizeDomain, eventKeysFor, mergeDecision } from "../src/normalize.js";
import { computeScore, suggestedPct, assess } from "../src/scoring.js";
import { canTransition, freshnessCheck, waitingNeedsReconcile } from "../src/state-machine.js";
import { createAlerter, createFailureCounter } from "../src/alerts.js";

const config = JSON.parse(readFileSync(new URL("../config/scoring.config.json", import.meta.url), "utf8"));

test("合约归一化：小写去空格", () => {
  assert.equal(normalizeContract("  0xABCdef0000000000000000000000000000000001 "), "0xabcdef0000000000000000000000000000000001");
  assert.equal(normalizeContract(""), null);
  assert.equal(normalizeContract(null), null);
});

test("域名归一化：去协议/www/路径/末尾斜杠", () => {
  assert.equal(normalizeDomain("https://www.Example.com/launch/?ref=x"), "example.com");
  assert.equal(normalizeDomain("http://example.com/"), "example.com");
  assert.equal(normalizeDomain("example.com"), "example.com");
  assert.equal(normalizeDomain("  "), null);
});

test("event_keys：合约带链、域名带轮次", () => {
  const keys = eventKeysFor({ chain: "BSC", contract: "0xABC", officialDomain: "https://www.Example.com/x", round: "IDO-1" });
  assert.deepEqual(keys, [
    { key_type: "contract", key_value: "bsc:0xabc" },
    { key_type: "domain_round", key_value: "example.com|ido-1" },
  ]);
});

test("归并：链+合约命中自动并；域名+轮次命中自动并", () => {
  const existing = { contractKeys: new Set(["bsc:0xabc"]), domainRoundKeys: new Set(["example.com|ido-1"]) };
  assert.equal(mergeDecision({ chain: "bsc", contract: "0xABC" }, existing).action, "merge");
  assert.equal(mergeDecision({ officialDomain: "example.com", round: "ido-1" }, existing).action, "merge");
});

test("归并：仅同名进人工复核；无轮次纯域名不自动并；全无命中新建", () => {
  const existing = { contractKeys: new Set(), domainRoundKeys: new Set(["example.com|ido-1"]) };
  assert.equal(mergeDecision({ nameMatch: true }, existing).action, "manual_review");
  assert.equal(mergeDecision({ officialDomain: "example.com" }, existing).action, "create");
  assert.equal(mergeDecision({ chain: "bsc", contract: "0x999" }, existing).action, "create");
});

test("评分：满分100、缺失维度按0、越界钳制", () => {
  const w = config.weightsByLaunchType.ido;
  const full = ["security", "team_backing", "tokenomics", "terms", "market"].map((name) => ({ name, score: 10 }));
  assert.equal(computeScore(full, w).score, 100);
  const partial = [{ name: "security", score: 10 }, { name: "market", score: null }];
  const r = computeScore(partial, w);
  assert.equal(r.score, 30); // 只有 security 满分权重30，其余缺失按0
  assert.deepEqual(r.missing.sort(), ["market", "team_backing", "terms", "tokenomics"]);
  assert.equal(computeScore([{ name: "security", score: 99 }], w).score, 30);
});

test("仓位：veto归0、未配置档位归0、配置后按档位", () => {
  assert.equal(suggestedPct({ score: 100, veto: ["domain_mismatch"], positionTiers: [{ minScore: 0, pct: 5 }] }), 0);
  assert.equal(suggestedPct({ score: 100, veto: [], positionTiers: null }), 0);
  assert.equal(suggestedPct({ score: 85, veto: [], positionTiers: [{ minScore: 80, pct: 2 }, { minScore: 60, pct: 1 }] }), 2);
  assert.equal(suggestedPct({ score: 50, veto: [], positionTiers: [{ minScore: 60, pct: 1 }] }), 0);
  // 出厂配置 positionTiers=null：assess 永远给 0，直到用户显式设定档位
  const a = assess([{ name: "security", score: 10 }], [], "ido", config);
  assert.equal(a.suggested_pct, 0);
});

test("状态机：合法边与非法边", () => {
  assert.equal(canTransition("PENDING", "SCORING"), true);
  assert.equal(canTransition("WAITING", "VERIFYING"), true);
  assert.equal(canTransition("DONE", "SCORING"), true); // 观察重开
  assert.equal(canTransition("PENDING", "DONE"), false);
  assert.equal(canTransition("EXPIRED", "SCORING"), false);
});

test("Freshness Check 分流：撤回/过期/版本漂移/参与/观察放弃", () => {
  const base = { now: "2026-12-26T00:00:00Z", deadlineAt: "2026-12-27T00:00:00Z", withdrawn: false, eventVersion: 2, tokenEventVersion: 2 };
  assert.equal(freshnessCheck({ ...base, withdrawn: true, choice: "participate" }).next, "CANCELLED");
  assert.equal(freshnessCheck({ ...base, now: "2026-12-28T00:00:00Z", choice: "participate" }).next, "EXPIRED");
  const drift = freshnessCheck({ ...base, eventVersion: 3, choice: "participate" });
  assert.equal(drift.next, "SCORING");
  assert.equal(drift.invalidateTokens, true);
  assert.equal(freshnessCheck({ ...base, choice: "participate" }).next, "EXECUTING");
  assert.equal(freshnessCheck({ ...base, choice: "watch" }).next, "DONE");
  assert.equal(freshnessCheck({ ...base, choice: "reject" }).next, "DONE");
});

test("WAITING 对账：超截止或长停留无有效令牌才处置", () => {
  const now = "2026-12-26T12:00:00Z";
  assert.equal(waitingNeedsReconcile({ state: "WAITING", now, deadlineAt: "2026-12-26T11:00:00Z", stateChangedAt: now, maxWaitMs: 6 * 3600e3, hasLiveToken: true }).needed, true);
  assert.equal(waitingNeedsReconcile({ state: "WAITING", now, deadlineAt: null, stateChangedAt: "2026-12-26T00:00:00Z", maxWaitMs: 6 * 3600e3, hasLiveToken: false }).needed, true);
  assert.equal(waitingNeedsReconcile({ state: "WAITING", now, deadlineAt: "2026-12-27T00:00:00Z", stateChangedAt: "2026-12-26T11:00:00Z", maxWaitMs: 6 * 3600e3, hasLiveToken: true }).needed, false);
  assert.equal(waitingNeedsReconcile({ state: "DONE", now, deadlineAt: null, stateChangedAt: now, maxWaitMs: 0, hasLiveToken: false }).needed, false);
});

test("告警：未配置通道如实返回未投递；冷却去重；连续失败阈值", async () => {
  const noChannel = createAlerter({});
  assert.equal((await noChannel.alert("fetch_failure", "x")).delivered, false);
  let sent = 0;
  const alerter = createAlerter({ send: async () => { sent += 1; }, cooldownMs: 60000 });
  assert.equal((await alerter.alert("schema_failure", "llm", "bad json")).delivered, true);
  assert.equal((await alerter.alert("schema_failure", "llm", "bad json")).reason, "cooldown");
  assert.equal(sent, 1);
  const counter = createFailureCounter({ threshold: 3 });
  assert.equal(counter.recordFailure().shouldAlert, false);
  counter.recordFailure();
  assert.equal(counter.recordFailure().shouldAlert, true);
  counter.recordSuccess();
  assert.equal(counter.recordFailure().shouldAlert, false);
});

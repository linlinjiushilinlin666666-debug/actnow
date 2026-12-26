import { test } from "node:test";
import assert from "node:assert/strict";
import { STATES, canTransition, validateTransition } from "../src/state-machine.js";
import { credibilityScore, valueScore, hardVeto, classifyRisk } from "../src/scoring.js";
import { mergeKeys, decideMerge, confirmationLevel, normalizeDomain } from "../src/merge.js";

test("11 状态齐全且终态无出边", () => {
  assert.equal(STATES.length, 11);
  assert.equal(canTransition("ARCHIVED", "DETECTED"), false);
  assert.equal(canTransition("EXPIRED", "ACTIONABLE"), false);
});
test("未核实不得跳级", () => {
  assert.equal(canTransition("DETECTED", "CONFIRMED"), false);
  assert.equal(canTransition("SUSPICIOUS", "ACTIONABLE"), false);
  assert.equal(validateTransition("DETECTED", "VERIFYING", { hasRawEvidence: true }).ok, true);
});
test("CONFIRMED 需官方或链上+双源", () => {
  assert.equal(validateTransition("VERIFYING", "CONFIRMED", { sourceCount: 1 }).ok, false);
  assert.equal(validateTransition("VERIFYING", "CONFIRMED", { hasOfficialSource: true }).ok, true);
  assert.equal(validateTransition("VERIFYING", "CONFIRMED", { hasOnchainEvidence: true, sourceCount: 2 }).ok, true);
});
test("ACTIONABLE 硬门：否决/危险/未知风险/过期", () => {
  const base = { credibilityScore: 80, valueScore: 70, actionWindowOpen: true };
  assert.equal(validateTransition("SCORING", "ACTIONABLE", base).ok, false); // risk UNKNOWN 未复核
  assert.equal(validateTransition("SCORING", "ACTIONABLE", { ...base, riskStatus: "WARNING" }).ok, true);
  assert.equal(validateTransition("SCORING", "ACTIONABLE", { ...base, riskStatus: "DANGEROUS" }).ok, false);
  assert.equal(validateTransition("SCORING", "ACTIONABLE", { ...base, riskStatus: "WARNING", veto: true }).ok, false);
});
test("双评分权重与缺失按0明示", () => {
  const c = credibilityScore({ officialSource: 100, onchainEvidence: 100, codeEvidence: null, multiSource: 50, timeliness: 100 });
  assert.equal(c.score, 72.5); assert.deepEqual(c.missing, ["codeEvidence"]);
  const v = valueScore({ safety: 100, teamProject: 100, tokenomicsReward: 100, participationCost: 100, heatCompetition: 100 });
  assert.equal(v.score, 100);
});
test("硬否决独立于分数", () => {
  assert.equal(hardVeto({ honeypotConfirmed: true }).veto, true);
  assert.equal(hardVeto({ honeypotConfirmed: null }).veto, false); // 未核实不触发也不当安全
});
test("第三方无异常不标安全", () => {
  assert.equal(classifyRisk({ evidenceCount: 1, positiveIndicators: ["a"] }), "UNKNOWN");
  assert.equal(classifyRisk({ evidenceCount: 3, positiveIndicators: ["a", "b", "c"] }), "SAFE_INDICATORS_FOUND");
  assert.equal(classifyRisk({ dangerFlags: ["honeypot"] }), "DANGEROUS");
});
test("归并优先级：强键合并、同名人工复核", () => {
  const addr = "0x" + "a".repeat(40);
  const ev = { chain: "bnb", contractAddress: addr, projectName: "Foo" };
  assert.equal(decideMerge({ chain: "bnb", contractAddress: addr.toUpperCase().replace("0X", "0x") }, ev).decision, "merge");
  assert.equal(decideMerge({ projectName: "foo" }, ev).decision, "manual_review");
  assert.equal(decideMerge({ projectName: "bar" }, ev).decision, "new_event");
  assert.equal(normalizeDomain("https://www.Example.com/path?x=1"), "example.com");
  assert.ok(mergeKeys({ officialDomain: "example.com", roundId: "R1" }).some((k) => k.type === "domain_round"));
});
test("确认等级 Pending 不当事实", () => {
  assert.equal(confirmationLevel({}), "PENDING");
  assert.equal(confirmationLevel({ blockNumber: 10, headBlock: 12 }), "CONFIRMED");
  assert.equal(confirmationLevel({ blockNumber: 10, headBlock: 12, finalizedBlock: 10 }), "FINALIZED");
});

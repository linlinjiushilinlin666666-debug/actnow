// DEX 429 攻坚单测(2026-12-28 12:01轮 wanted=10 fetched=0):
// 多端点轮换/批量/退避/限并发,全 mock fetch 无真请求。
import test from "node:test";
import assert from "node:assert/strict";
import { dexMainPools, dexBackoffMs }
  from "../../functions/api/radar-dogs-outcomes.js";

const A = "A".repeat(32), B = "B".repeat(32);
const pair = (addr, liq = 50000) => ({ chainId: "solana",
  pairAddress: "P" + addr[0], baseToken: { address: addr, symbol: "X" },
  priceUsd: "0.01", liquidity: { usd: liq }, volume: { h1: 20000 },
  txns: { h1: { buys: 10, sells: 5 } }, pairCreatedAt: Date.now() - 7200000,
  priceChange: { h1: 1, h24: 2, m5: 0 }, marketCap: 500000 });
const res = (body, status = 200, headers = {}) => new Response(
  typeof body === "string" ? body : JSON.stringify(body),
  { status, headers: { "content-type": "application/json", ...headers } });
const noSleep = async () => {};

test("退避:Retry-After封顶5s,指数递增", () => {
  assert.equal(dexBackoffMs(0, 2), 2000);
  assert.equal(dexBackoffMs(0, 99), 5000);
  assert.ok(dexBackoffMs(2) >= 1200 && dexBackoffMs(0) < 700); // 短退避
});

test("首429停DEX不轮换,靠备用价源", async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes("/tokens/v1/")) return res("rate", 429);
    return res({ pairs: [pair(A), pair(B)] });
  };
  const stats = { dexErr: null, fallbackHit: 0 };
  const pools = await dexMainPools("solana", [A, B], stats,
    { fetchImpl, sleepImpl: noSleep });
  assert.equal(pools.size, 0); // 首429即停,不自激
  assert.equal(stats.dex429, 1);
  assert.equal(urls.length, 1);
});

test("批量5xx后逐个单发恢复;串链pair被过滤", async () => {
  let singleCalls = 0;
  const fetchImpl = async (url) => {
    const last = url.split("/").pop();
    if (last.includes(",")) return res("err", 500); // 批量5xx才轮换
    singleCalls++;
    return res({ pairs: [pair(last),
      { ...pair(last), chainId: "bsc", liquidity: { usd: 999999 } }] }); // 串链高流动性不收
  };
  const addrs = Array.from({ length: 10 }, (_, i) =>
    String.fromCharCode(65 + i).repeat(32));
  const stats = { dexErr: null, fallbackHit: 0 };
  const pools = await dexMainPools("solana", addrs, stats,
    { fetchImpl, sleepImpl: noSleep });
  assert.equal(pools.size, 10);
  assert.equal(singleCalls, 10); // 逐个单发并发1
  assert.equal(pools.get(addrs[0]).liquidityUsd, 50000); // 非串链池
});

test("全429:prices空+attempts/dex429统计,不假成功", async () => {
  const fetchImpl = async () => res("rate", 429, { "retry-after": "1" });
  const stats = { dexErr: null, fallbackHit: 0 };
  const pools = await dexMainPools("solana", [A, B], stats,
    { fetchImpl, sleepImpl: noSleep });
  assert.equal(pools.size, 0);
  assert.equal(stats.dexAttempts, 1); // 首429停,只打一次
  assert.equal(stats.dex429, stats.dexAttempts);
  assert.match(stats.dexErr, /429/);
});

import { backupPrices } from "../../functions/api/radar-dogs-outcomes.js";
test("备用价源Jupiter+GT并行补价不判grade", async () => {
  const fetchImpl = async (url) => url.includes("jup.ag")
    ? res({ [A]: { usdPrice: 0.02, liquidity: 50000 } })
    : res({ data: { attributes: { token_prices: { [B]: "0.03" } } } });
  const stats = {};
  const out = await backupPrices("solana", [A, B], stats, { fetchImpl });
  assert.equal(out.size, 2);
  assert.equal(out.get(A).priceSource, "jupiter");
  assert.equal(out.get(B).priceUsd, 0.03);
  assert.equal(out.get(A).grade, null);
});

test("GT只单发不批量,429退避重试,miss原因记录", async () => {
  const urls = []; let gtCalls = 0;
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes("jup.ag")) return res({ [A]: { usdPrice: null } });
    if (url.includes("coingecko")) return res({});
    if (url.includes("geckoterminal")) { gtCalls++;
      if (gtCalls === 1) return res("rate", 429);
      return res({ data: { attributes: { token_prices: { [A]: "0.005" } } } }); }
    return res({}, 404);
  };
  const stats = {};
  const out = await backupPrices("solana", [A], stats,
    { fetchImpl, sleepImpl: noSleep });
  assert.equal(out.get(A).priceUsd, 0.005);
  assert.equal(out.get(A).priceSource, "geckoterminal");
  assert.ok(urls.filter((u) => u.includes("geckoterminal"))
    .every((u) => !u.includes(","))); // 单发无逗号批量
  assert.match(stats.missReasons[A.slice(0, 6)], /jupiter_null_price/);
  assert.match(stats.missReasons[A.slice(0, 6)], /gt_http_429/);
});

import { isStoppedOutRecord, summarizeOutcomes }
  from "../../functions/api/_radar-dogs-outcomes-lib.js";
test("已止损判定与paper open分母排除止损", () => {
  const now = Date.now();
  const dead = { symbol: "HED", grade: "B", chain: "solana", address: A,
    triggerPrice: 1, lastPrice: 0.001, triggeredAt: now - 3600000,
    horizons: { h24: { maxDrawdownPct: -99.9, lastPct: -99.9 } } };
  const alive = { symbol: "FCR", grade: "A", chain: "solana", address: B,
    triggerPrice: 1, lastPrice: 1.1, triggeredAt: now - 3600000,
    horizons: { h24: { maxDrawdownPct: -5, lastPct: 10 } } };
  assert.equal(isStoppedOutRecord(dead), true);
  assert.equal(isStoppedOutRecord(alive), false);
  const sum = summarizeOutcomes({ a: dead, b: alive }, now);
  assert.equal(sum.paperLedger.stoppedOut, 1);
  assert.equal(sum.paperLedger.closedStopped, 1);
  assert.equal(sum.paperLedger.open, 1); // 只剩活仓
});

import { applyOutcomeSamples } from "../../functions/api/_radar-dogs-outcomes-lib.js";
test("sampled只算实际写入:节流内不算,每active lastSampledAt推进", () => {
  const t0 = Date.now() - 3600000;
  const mk = (addr, sym) => ({ chain: "solana", address: addr, symbol: sym,
    grade: "B", priceUsd: 1, pairAddress: "P" });
  const C = "C".repeat(32), D = "D".repeat(32);
  let r = applyOutcomeSamples({}, [mk(A, "A1"), mk(C, "C1"), mk(D, "D1")], [], t0);
  const prices = [A, C, D].map((a) => ({ chain: "solana", address: a, priceUsd: 1.05 }));
  r = applyOutcomeSamples(r.records, [], prices, t0 + 10 * 60000);
  assert.equal(r.sampled, 3); // 三个active全实际写入
  Object.values(r.records).forEach((rec) =>
    assert.equal(rec.lastSampledAt, t0 + 10 * 60000));
  // 5分钟内再采:节流,sampled=0,lastSampledAt不推进
  r = applyOutcomeSamples(r.records, [], prices, t0 + 12 * 60000);
  assert.equal(r.sampled, 0);
  assert.equal(r.throttledKeys.length, 3);
  Object.values(r.records).forEach((rec) =>
    assert.equal(rec.lastSampledAt, t0 + 10 * 60000));
  // summary.open 与 paper open 同口径(未止损活仓)
  const sum = summarizeOutcomes(r.records, t0 + 12 * 60000);
  assert.equal(sum.open, sum.paperLedger.open);
  assert.equal(sum.open, 3);
});

test("主池抽干liq<=1判liquidityCrash止损移出open", () => {
  const now = Date.now();
  const drained = { symbol: "CHN", grade: "B", chain: "solana", address: A,
    triggerPrice: 0.05, lastPrice: 0.08, lastLiquidityUsd: 0,
    triggeredAt: now - 3600000,
    horizons: { h24: { maxDrawdownPct: 0, lastPct: 60 } } };
  assert.equal(isStoppedOutRecord(drained), true);
  const sum = summarizeOutcomes({ a: drained }, now);
  assert.equal(sum.open, 0);
  assert.equal(sum.paperLedger.closedStopped, 1);
});

test("死池同价carry_stale不刷时间,活池同价真采样", () => {
  const t0 = Date.now() - 3600000;
  let r = applyOutcomeSamples({}, [
    { chain: "solana", address: A, symbol: "CHN", grade: "B", priceUsd: 0.08275 },
    { chain: "base", address: "0x" + "1".repeat(40), symbol: "INFI", grade: "B", priceUsd: 0.01071 },
  ], [], t0);
  r = applyOutcomeSamples(r.records, [], [
    { chain: "solana", address: A, priceUsd: 0.08275, liquidityUsd: 0, priceSource: "dex" },
    { chain: "base", address: "0x" + "1".repeat(40), priceUsd: 0.01071, liquidityUsd: 270604, priceSource: "dex" },
  ], t0 + 10 * 60000);
  assert.equal(r.sampled, 1); // 只有INFI真写入
  assert.equal(r.carryKeys.length, 1);
  const chn = Object.values(r.records).find((x) => x.symbol === "CHN");
  assert.equal(chn.priceCarry, true);
  assert.equal(chn.lastSampledAt, t0); // 不刷时间
  assert.equal(chn.samples, 1);
  const infi = Object.values(r.records).find((x) => x.symbol === "INFI");
  assert.equal(infi.lastSampledAt, t0 + 10 * 60000);
  assert.equal(infi.lastPriceSource, "dex");
});

test("throttled计入partial:价抓全但冷却未采样=partial并说明冷却", async () => {
  const { outcomesPartialState } = await import("../../functions/api/radar-dogs-outcomes.js");
  const cooled = outcomesPartialState({ wanted: 3, prices: 3, sampled: 2, throttled: 1 });
  assert.equal(cooled.partial, true);
  assert.match(cooled.partialReason, /throttled_cooldown:1条在5分钟采样冷却内/);
  const full = outcomesPartialState({ wanted: 3, prices: 3, sampled: 3, throttled: 0 });
  assert.equal(full.partial, false); assert.equal(full.partialReason, null);
  const missing = outcomesPartialState({ wanted: 3, prices: 1, sampled: 1, throttled: 0 });
  assert.equal(missing.partial, true);
  assert.match(missing.partialReason, /prices_missing:1\/3/);
});

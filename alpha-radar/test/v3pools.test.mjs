// T15 PoolCreated tests: fake RPC fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { decodePoolCreatedLog, collectV3Pools,
  PANCAKE_V3_FACTORY, POOL_CREATED_TOPIC, ETH_UNISWAP_V3_FACTORY,
  V3_CHAINS } from "../src/v3pools.js";

const NOW = Date.parse("2026-12-27T11:15:00Z");
const HEAD = 141782000;
const hex = (n) => `0x${n.toString(16)}`;
const padAddr = (a) => `0x${"0".repeat(24)}${a.slice(2)}`;
const padUint = (n) => `0x${n.toString(16).padStart(64, "0")}`;
const TOKEN0 = "0x1111111111111111111111111111111111111111";
const TOKEN1 = "0x2222222222222222222222222222222222222222";
const POOL = "0x4444444444444444444444444444444444444444";
const TX = `0x${"ef".repeat(32)}`;

function poolLog(over = {}) {
  return {
    address: PANCAKE_V3_FACTORY,
    topics: [POOL_CREATED_TOPIC, padAddr(TOKEN0), padAddr(TOKEN1), padUint(2500)],
    data: `0x${(50).toString(16).padStart(64, "0")}${"0".repeat(24)}${POOL.slice(2)}`,
    blockNumber: hex(HEAD - 5), blockHash: `0x${"cd".repeat(32)}`,
    blockTimestamp: hex(NOW / 1000 - 3),
    transactionHash: TX, logIndex: "0x3", removed: false, ...over,
  };
}

function rpcFetch({ logs = [], failLogsTimes = 0 } = {}) {
  let logCalls = 0;
  return async (url, opts) => {
    const { method, params } = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    switch (method) {
      case "eth_chainId": return reply("0x38");
      case "eth_blockNumber": return reply(hex(HEAD));
      case "eth_getBlockByNumber": return reply({ number: hex(HEAD - 1) });
      case "eth_getLogs": {
        logCalls++;
        if (logCalls <= failLogsTimes)
          return { ok: false, status: 429,
            json: async () => ({ jsonrpc: "2.0", id: 1,
              error: { code: -32005, message: "Rate limit exceeded" } }) };
        assert.equal(params[0].address[0], PANCAKE_V3_FACTORY);
        assert.equal(params[0].topics[0], POOL_CREATED_TOPIC);
        const from = parseInt(params[0].fromBlock, 16);
        const to = parseInt(params[0].toBlock, 16);
        return reply(logs.filter((l) => {
          const b = parseInt(l.blockNumber, 16);
          return b >= from && b <= to;
        }));
      }
      default: throw new Error(`unexpected ${method}`);
    }
  };
}
const noSleep = async () => {};

test("decode PoolCreated: token0/token1/fee/tickSpacing/pool", () => {
  const d = decodePoolCreatedLog(poolLog());
  assert.equal(d.token0, TOKEN0);
  assert.equal(d.token1, TOKEN1);
  assert.equal(d.fee, 2500);
  assert.equal(d.tickSpacing, 50);
  assert.equal(d.pool, POOL);
  // negative tickSpacing sign extension
  const neg = decodePoolCreatedLog(poolLog({
    data: `0x${"f".repeat(62)}ce${"0".repeat(24)}${POOL.slice(2)}` }));
  assert.equal(neg.tickSpacing, -50);
});

test("non-target logs filtered: wrong factory/topic/fee overflow/removed", () => {
  assert.equal(decodePoolCreatedLog(poolLog(
    { address: "0xca143ce32fe78f1f7019d7d551a6402fc5350c73" })), null); // V2 factory
  assert.equal(decodePoolCreatedLog(poolLog(
    { topics: [POOL_CREATED_TOPIC, padAddr(TOKEN0), padAddr(TOKEN1)] })), null);
  assert.equal(decodePoolCreatedLog(poolLog(
    { topics: [POOL_CREATED_TOPIC, padAddr(TOKEN0), padAddr(TOKEN1), padUint(0x1000000)] })), null);
  assert.equal(decodePoolCreatedLog(poolLog({ removed: true })), null);
  assert.equal(decodePoolCreatedLog(poolLog({ data: "0x1234" })), null);
});

test("collect: ingest fields, rerun duplicate by tx+logIndex", async () => {
  const repo = createMemoryRepository();
  const fetchImpl = rpcFetch({ logs: [poolLog(),
    poolLog({ address: "0x9999999999999999999999999999999999999999" })] });
  const r = await collectV3Pools(repo, { fetchImpl, sleep: noSleep, now: NOW,
    lookbackBlocks: 100 });
  assert.equal(r.status, "ok");
  assert.equal(r.fetched, 2);
  assert.equal(r.kept, 1);
  assert.equal(r.filtered, 1);
  assert.equal(r.counts.created, 1);
  assert.deepEqual(r.cursor, { source_name: "chain-v3-pools", last_block: HEAD });
  const dump = repo._dump();
  assert.equal(dump.raw[0].source_name, "chain-v3-pools");
  assert.equal(dump.raw[0].source_type, "onchain");
  assert.equal(dump.raw[0].external_id, `${TX}:3`);
  assert.equal(dump.raw[0].source_url, `https://bscscan.com/tx/${TX}`);
  assert.equal(dump.events[0].contract_address, POOL);
  assert.match(dump.events[0].title, /PancakeSwap V3 新池子.*fee=2500 tickSpacing=50/);
  assert.equal(dump.projects[0].name, POOL);
  assert.equal(dump.health[0].component, "collector-chain-v3-pools");

  const again = await collectV3Pools(repo, { fetchImpl, sleep: noSleep, now: NOW,
    fromBlock: r.fromBlock, toBlock: r.toBlock });
  assert.equal(again.counts.duplicate_raw, 1);
  assert.equal(again.counts.created, 0);
});

test("rate limit: backoff retry succeeds; exhausted blocked, no cursor", async () => {
  const repo = createMemoryRepository();
  const sleeps = [];
  const r = await collectV3Pools(repo, {
    fetchImpl: rpcFetch({ logs: [poolLog()], failLogsTimes: 1 }),
    sleep: async (ms) => { sleeps.push(ms); }, now: NOW, lookbackBlocks: 100 });
  assert.equal(r.status, "ok");
  assert.deepEqual(sleeps, [2000]);

  const repo2 = createMemoryRepository();
  const blocked = await collectV3Pools(repo2, {
    fetchImpl: rpcFetch({ logs: [poolLog()], failLogsTimes: 99 }),
    sleep: noSleep, now: NOW, lookbackBlocks: 100 });
  assert.equal(blocked.status, "blocked");
  assert.match(blocked.error, /Rate limit/);
  assert.equal(blocked.cursor, null);
  assert.equal(repo2._dump().raw.length, 0);
  assert.equal(repo2._dump().health.at(-1).status, "down");
});

test("T42 eth v3: chainId 1, cross-chain rejection, independent cursor", async () => {
  assert.equal(V3_CHAINS.eth.chainId, 1);
  assert.equal(V3_CHAINS.bnb.sourceName, "chain-v3-pools");
  const ethLog = poolLog({ address: ETH_UNISWAP_V3_FACTORY });
  assert.ok(decodePoolCreatedLog(ethLog, "eth"));
  assert.equal(decodePoolCreatedLog(ethLog, "bnb"), null);
  assert.equal(decodePoolCreatedLog(poolLog(), "eth"), null);
  assert.ok(decodePoolCreatedLog(poolLog(), "bnb"));
  const ethFetch = (chainIdHex) => async (url, opts) => {
    const { method } = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    if (method === "eth_chainId") return reply(chainIdHex);
    if (method === "eth_blockNumber") return reply(hex(HEAD));
    if (method === "eth_getBlockByNumber")
      return reply({ number: hex(HEAD - 1) });
    if (method === "eth_getLogs") return reply([ethLog]);
    throw new Error(method);
  };
  const repo = createMemoryRepository();
  const wrong = await collectV3Pools(repo, { chain: "eth",
    fetchImpl: ethFetch("0x38"), lookbackBlocks: 10,
    chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(wrong.status, "blocked");
  assert.match(wrong.error, /chainId 0x38 != 0x1/);
  const ok = await collectV3Pools(repo, { chain: "eth",
    fetchImpl: ethFetch("0x1"), lookbackBlocks: 10,
    chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(ok.status, "ok");
  assert.equal(ok.counts.created, 1);
  assert.equal(ok.cursor.source_name, "eth-v3-pools");
  const again = await collectV3Pools(repo, { chain: "eth",
    fetchImpl: ethFetch("0x1"), fromBlock: ok.fromBlock,
    toBlock: ok.toBlock, chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(again.counts.duplicate_raw, 1);
  const dump = repo._dump();
  assert.equal(dump.events[0].chain, "eth");
  assert.match(dump.events[0].title, /^Ethereum Uniswap V3 新池子/);
  assert.ok(dump.health.some((h) => h.component === "collector-eth-v3-pools"));
});

test("T48 base: chainId 8453, independent cursor, cross-chain reject", async () => {
  assert.equal(V3_CHAINS.base.factory,
    "0x33128a8fc17869897dce68ed026d694621f6fdfd");
  const baseLog = poolLog({ address: V3_CHAINS.base.factory });
  assert.equal(decodePoolCreatedLog(baseLog, "base").pool, POOL);
  assert.equal(decodePoolCreatedLog(baseLog, "eth"), null);
  const fetchImpl = async (url, opts) => {
    const { method } = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    if (method === "eth_chainId") return reply("0x2105");
    if (method === "eth_blockNumber") return reply(hex(HEAD));
    if (method === "eth_getBlockByNumber")
      return reply({ number: hex(HEAD - 1) });
    if (method === "eth_getLogs") return reply([baseLog]);
    throw new Error(method);
  };
  const repo = createMemoryRepository();
  const ok = await collectV3Pools(repo, { chain: "base", fetchImpl,
    lookbackBlocks: 10, chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(ok.status, "ok");
  assert.equal(ok.counts.created, 1);
  assert.equal(ok.cursor.source_name, "base-v3-pools");
  assert.equal(repo._dump().events[0].chain, "base");
  assert.match(repo._dump().events[0].title, /^Base Uniswap V3 新池子/);
});

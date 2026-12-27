// T14 PairCreated tests: fake RPC fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { decodePairCreatedLog, collectPairs,
  PANCAKE_V2_FACTORY, PAIR_CREATED_TOPIC, BASE_PANCAKE_V2_FACTORY,
  PAIR_CHAINS, ETH_UNISWAP_V2_FACTORY } from "../src/pairs.js";

const NOW = Date.parse("2026-12-27T11:10:00Z");
const HEAD = 141781000;
const hex = (n) => `0x${n.toString(16)}`;
const padAddr = (a) => `0x${"0".repeat(24)}${a.slice(2)}`;
const TOKEN0 = "0x1111111111111111111111111111111111111111";
const TOKEN1 = "0x2222222222222222222222222222222222222222";
const PAIR = "0x3333333333333333333333333333333333333333";
const TX = `0x${"ab".repeat(32)}`;

function pairLog(over = {}) {
  return {
    address: PANCAKE_V2_FACTORY,
    topics: [PAIR_CREATED_TOPIC, padAddr(TOKEN0), padAddr(TOKEN1)],
    data: `0x${"0".repeat(24)}${PAIR.slice(2)}${(12345).toString(16).padStart(64, "0")}`,
    blockNumber: hex(HEAD - 5), blockHash: `0x${"cd".repeat(32)}`,
    blockTimestamp: hex(NOW / 1000 - 3),
    transactionHash: TX, logIndex: "0x7", removed: false, ...over,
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
        const from = parseInt(params[0].fromBlock, 16);
        const to = parseInt(params[0].toBlock, 16);
        assert.equal(params[0].address[0], PANCAKE_V2_FACTORY);
        assert.equal(params[0].topics[0], PAIR_CREATED_TOPIC);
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

test("decode PairCreated: token0/token1/pair/pairIndex", () => {
  const d = decodePairCreatedLog(pairLog());
  assert.equal(d.token0, TOKEN0);
  assert.equal(d.token1, TOKEN1);
  assert.equal(d.pair, PAIR);
  assert.equal(d.pairIndex, 12345);
  assert.equal(d.blockNumber, HEAD - 5);
  assert.equal(d.logIndex, 7);
});

test("non-target logs filtered: wrong factory/topic/removed/malformed", () => {
  assert.equal(decodePairCreatedLog(pairLog(
    { address: "0x9999999999999999999999999999999999999999" })), null);
  assert.equal(decodePairCreatedLog(pairLog(
    { topics: [`0x${"00".repeat(32)}`, padAddr(TOKEN0), padAddr(TOKEN1)] })), null);
  assert.equal(decodePairCreatedLog(pairLog({ removed: true })), null);
  assert.equal(decodePairCreatedLog(pairLog({ data: "0x1234" })), null);
  assert.equal(decodePairCreatedLog(null), null);
});

test("collect: ingest raw->Event->Project, rerun duplicate by tx+logIndex", async () => {
  const repo = createMemoryRepository();
  const fetchImpl = rpcFetch({ logs: [pairLog(),
    pairLog({ address: "0x9999999999999999999999999999999999999999" })] });
  const r = await collectPairs(repo, { fetchImpl, sleep: noSleep, now: NOW,
    lookbackBlocks: 20 });
  assert.equal(r.status, "ok");
  assert.equal(r.fetched, 2);
  assert.equal(r.kept, 1);
  assert.equal(r.filtered, 1);
  assert.equal(r.counts.created, 1);
  assert.deepEqual(r.cursor, { source_name: "chain-pairs", last_block: HEAD });
  const dump = repo._dump();
  assert.equal(dump.raw.length, 1);
  assert.equal(dump.events.length, 1);
  assert.equal(dump.projects.length, 1);
  assert.equal(dump.raw[0].source_name, "chain-pairs");
  assert.equal(dump.raw[0].source_type, "onchain");
  assert.equal(dump.raw[0].chain, "bnb");
  assert.equal(dump.raw[0].external_id, `${TX}:7`);
  assert.equal(dump.raw[0].source_url, `https://bscscan.com/tx/${TX}`);
  assert.equal(dump.events[0].contract_address, PAIR);
  assert.match(dump.events[0].title, /PancakeSwap V2 新交易对/);
  assert.equal(dump.projects[0].name, PAIR);

  const again = await collectPairs(repo, { fetchImpl, sleep: noSleep, now: NOW,
    fromBlock: r.fromBlock, toBlock: r.toBlock });
  assert.equal(again.counts.duplicate_raw, 1);
  assert.equal(again.counts.created, 0);
  assert.equal(repo._dump().raw.length, 1);
});

test("rate limit: retry with backoff succeeds; exhausted is blocked, no cursor", async () => {
  const repo = createMemoryRepository();
  const sleeps = [];
  const r = await collectPairs(repo, {
    fetchImpl: rpcFetch({ logs: [pairLog()], failLogsTimes: 2 }),
    sleep: async (ms) => { sleeps.push(ms); }, now: NOW, lookbackBlocks: 20 });
  assert.equal(r.status, "ok");
  assert.equal(r.counts.created, 1);
  assert.deepEqual(sleeps, [2000, 4000]); // exponential backoff

  const repo2 = createMemoryRepository();
  const blocked = await collectPairs(repo2, {
    fetchImpl: rpcFetch({ logs: [pairLog()], failLogsTimes: 99 }),
    sleep: noSleep, now: NOW, lookbackBlocks: 20 });
  assert.equal(blocked.status, "blocked");
  assert.match(blocked.error, /Rate limit/);
  assert.equal(blocked.cursor, null);
  assert.equal(repo2._dump().raw.length, 0);
  assert.equal(repo2._dump().health.at(-1).component, "collector-chain-pairs");
  assert.equal(repo2._dump().health.at(-1).status, "down");
});

test("T40 base: factory isolation, wrong chainId, independent cursor/health", async () => {
  assert.equal(PAIR_CHAINS.base.chainId, 8453);
  assert.equal(PAIR_CHAINS.bnb.sourceName, "chain-pairs");
  const baseLog = pairLog({ address: BASE_PANCAKE_V2_FACTORY });
  assert.ok(decodePairCreatedLog(baseLog, "base"));
  assert.equal(decodePairCreatedLog(baseLog, "bnb"), null);
  assert.equal(decodePairCreatedLog(pairLog(), "base"), null);
  assert.ok(decodePairCreatedLog(pairLog(), "bnb"));
  const baseFetch = (chainIdHex) => async (url, opts) => {
    const { method } = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    if (method === "eth_chainId") return reply(chainIdHex);
    if (method === "eth_blockNumber") return reply(hex(HEAD));
    if (method === "eth_getBlockByNumber")
      return reply({ number: hex(HEAD - 1) });
    if (method === "eth_getLogs") return reply([baseLog]);
    throw new Error(method);
  };
  const repo = createMemoryRepository();
  const wrong = await collectPairs(repo, { chain: "base",
    fetchImpl: baseFetch("0x38"), lookbackBlocks: 10,
    chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(wrong.status, "blocked");
  assert.match(wrong.error, /chainId 0x38 != 0x2105/);
  const ok = await collectPairs(repo, { chain: "base",
    fetchImpl: baseFetch("0x2105"), lookbackBlocks: 10,
    chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(ok.status, "ok");
  assert.equal(ok.counts.created, 1);
  assert.equal(ok.cursor.source_name, "base-pairs");
  const again = await collectPairs(repo, { chain: "base",
    fetchImpl: baseFetch("0x2105"), fromBlock: ok.fromBlock,
    toBlock: ok.toBlock, chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(again.counts.duplicate_raw, 1);
  const dump = repo._dump();
  assert.equal(dump.events[0].chain, "base");
  assert.match(dump.events[0].title, /^Base PancakeSwap V2 新交易对/);
  assert.ok(dump.health.some((h) => h.component === "collector-base-pairs"));
  assert.equal(dump.cursors[0].source_name, "base-pairs");
});

test("T41 eth: chainId 1, three-chain isolation, independent cursor", async () => {
  assert.equal(PAIR_CHAINS.eth.chainId, 1);
  assert.equal(PAIR_CHAINS.base.sourceName, "base-pairs");
  const ethLog = pairLog({ address: ETH_UNISWAP_V2_FACTORY });
  assert.ok(decodePairCreatedLog(ethLog, "eth"));
  assert.equal(decodePairCreatedLog(ethLog, "bnb"), null);
  assert.equal(decodePairCreatedLog(ethLog, "base"), null);
  assert.equal(decodePairCreatedLog(pairLog(), "eth"), null);
  assert.equal(decodePairCreatedLog(
    pairLog({ address: BASE_PANCAKE_V2_FACTORY }), "eth"), null);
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
  const wrong = await collectPairs(repo, { chain: "eth",
    fetchImpl: ethFetch("0x2105"), lookbackBlocks: 10,
    chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(wrong.status, "blocked");
  assert.match(wrong.error, /chainId 0x2105 != 0x1/);
  const ok = await collectPairs(repo, { chain: "eth",
    fetchImpl: ethFetch("0x1"), lookbackBlocks: 10,
    chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(ok.status, "ok");
  assert.equal(ok.counts.created, 1);
  assert.equal(ok.cursor.source_name, "eth-pairs");
  const again = await collectPairs(repo, { chain: "eth",
    fetchImpl: ethFetch("0x1"), fromBlock: ok.fromBlock,
    toBlock: ok.toBlock, chunkDelayMs: 0, sleep: noSleep, now: NOW });
  assert.equal(again.counts.duplicate_raw, 1);
  const dump = repo._dump();
  assert.equal(dump.events[0].chain, "eth");
  assert.match(dump.events[0].title, /^Ethereum Uniswap V2 新交易对/);
  assert.ok(dump.health.some((h) => h.component === "collector-eth-pairs"));
});

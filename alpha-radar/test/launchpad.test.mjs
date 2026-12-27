// T16 TokenCreate tests: fake RPC fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { decodeTokenCreateLog, collectLaunchpad,
  FOUR_MEME_TOKEN_MANAGER2, TOKEN_CREATE_TOPIC } from "../src/launchpad.js";

const NOW = Date.parse("2026-12-27T11:25:00Z");
const HEAD = 141783000;
const hex = (n) => `0x${n.toString(16)}`;
const word = (v) => BigInt(v).toString(16).padStart(64, "0");
const addrWord = (a) => `${"0".repeat(24)}${a.slice(2)}`;
const CREATOR = "0x17bb3f846ef1dd12d42a25475f75f2225f24039b";
const TOKEN = "0x0ab3110253d71b8b971b1a9c68d3ea4f4bf24444";
const TX = `0x${"12".repeat(32)}`;

function abiStringTail(s) {
  const bytes = Buffer.from(s, "utf8");
  const hexStr = bytes.toString("hex").padEnd(Math.ceil(bytes.length / 32) * 64, "0");
  return word(bytes.length) + hexStr;
}
function createLog(over = {}) {
  const nameTail = abiStringTail("测试币");
  const symbolTail = abiStringTail("4Cat");
  const head = [
    addrWord(CREATOR), addrWord(TOKEN), word(103497646),
    word(256), word(256 + nameTail.length / 2),
    word(1000000000000000000000000000n), word(0), word(0),
  ].join("");
  return {
    address: FOUR_MEME_TOKEN_MANAGER2,
    topics: [TOKEN_CREATE_TOPIC],
    data: `0x${head}${nameTail}${symbolTail}`,
    blockNumber: hex(HEAD - 5), blockHash: `0x${"cd".repeat(32)}`,
    blockTimestamp: hex(NOW / 1000 - 3),
    transactionHash: TX, logIndex: "0xcb", removed: false, ...over,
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
        assert.equal(params[0].address[0], FOUR_MEME_TOKEN_MANAGER2);
        assert.equal(params[0].topics[0], TOKEN_CREATE_TOPIC);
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

test("decode TokenCreate: creator/token/requestId/name/symbol/supply", () => {
  const d = decodeTokenCreateLog(createLog());
  assert.equal(d.creator, CREATOR);
  assert.equal(d.token, TOKEN);
  assert.equal(d.requestId, 103497646);
  assert.equal(d.name, "测试币");
  assert.equal(d.symbol, "4Cat");
  assert.equal(d.totalSupply, "1000000000000000000000000000");
  assert.equal(d.launchTime, 0);
  assert.equal(d.launchFee, 0);
});

test("non-target logs filtered: wrong contract/topic/topics>1/removed/bad string", () => {
  assert.equal(decodeTokenCreateLog(createLog(
    { address: "0x9999999999999999999999999999999999999999" })), null);
  assert.equal(decodeTokenCreateLog(createLog(
    { topics: [`0x${"00".repeat(32)}`] })), null);
  assert.equal(decodeTokenCreateLog(createLog(
    { topics: [TOKEN_CREATE_TOPIC, `0x${"00".repeat(32)}`] })), null);
  assert.equal(decodeTokenCreateLog(createLog({ removed: true })), null);
  assert.equal(decodeTokenCreateLog(createLog({ data: "0x1234" })), null);
});

test("collect: ingest fields token_create, rerun duplicate", async () => {
  const repo = createMemoryRepository();
  const fetchImpl = rpcFetch({ logs: [createLog(),
    createLog({ address: "0x9999999999999999999999999999999999999999" })] });
  const r = await collectLaunchpad(repo, { fetchImpl, sleep: noSleep, now: NOW,
    lookbackBlocks: 100 });
  assert.equal(r.status, "ok");
  assert.equal(r.fetched, 2);
  assert.equal(r.kept, 1);
  assert.equal(r.filtered, 1);
  assert.equal(r.counts.created, 1);
  assert.deepEqual(r.cursor, { source_name: "chain-launchpad", last_block: HEAD });
  const dump = repo._dump();
  assert.equal(dump.raw[0].source_name, "chain-launchpad");
  assert.equal(dump.raw[0].external_id, `${TX}:203`);
  assert.equal(dump.events[0].event_type, "token_create");
  assert.equal(dump.events[0].contract_address, TOKEN);
  assert.match(dump.events[0].title, /four\.meme 新代币创建 name=测试币 symbol=4Cat/);
  assert.equal(dump.projects[0].name, TOKEN);
  assert.equal(dump.health[0].component, "collector-chain-launchpad");

  const again = await collectLaunchpad(repo, { fetchImpl, sleep: noSleep, now: NOW,
    fromBlock: r.fromBlock, toBlock: r.toBlock });
  assert.equal(again.counts.duplicate_raw, 1);
  assert.equal(again.counts.created, 0);
});

test("rate limit: backoff retry succeeds; exhausted blocked, no cursor", async () => {
  const repo = createMemoryRepository();
  const sleeps = [];
  const r = await collectLaunchpad(repo, {
    fetchImpl: rpcFetch({ logs: [createLog()], failLogsTimes: 1 }),
    sleep: async (ms) => { sleeps.push(ms); }, now: NOW, lookbackBlocks: 100 });
  assert.equal(r.status, "ok");
  assert.deepEqual(sleeps, [2000]);

  const repo2 = createMemoryRepository();
  const blocked = await collectLaunchpad(repo2, {
    fetchImpl: rpcFetch({ logs: [createLog()], failLogsTimes: 99 }),
    sleep: noSleep, now: NOW, lookbackBlocks: 100 });
  assert.equal(blocked.status, "blocked");
  assert.match(blocked.error, /Rate limit/);
  assert.equal(blocked.cursor, null);
  assert.equal(repo2._dump().health.at(-1).status, "down");
});

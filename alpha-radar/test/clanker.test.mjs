import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { decodeLaunchedLog, collectClanker,
  LAUNCHED_TOPIC, CLANKER_FACTORY } from "../src/clanker.js";

// Real log captured 2026-12-28 via base-rpc.publicnode.com.
const REAL = {
  address: "0x572e88d3cd7f23e4241eb6cedd96667271bf09a0",
  topics: [LAUNCHED_TOPIC,
    "0x0000000000000000000000006256b02cf668a77378be9d0f3f7fcb521333cccc",
    "0xeb5b15c4f3b102b303fc55fd2cce64ddddf5b6f728470a4524d1116f6f944080",
    "0x0000000000000000000000003fa6db0bd9df07e5c21a1fe7ded2b8fefafa549f"],
  data: "0x000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000033b2e3c9fd0803ce80000000000000000000000000000000000000000000000000000000000000000000c8",
  blockHash: "0x3f0f1d2e01d58fde90027c9fa95e9712beabee9838b457cd90ba815441e9d96d",
  blockNumber: "0x48798b8",
  blockTimestamp: "0x6b313ebf",
  transactionHash:
    "0xd89d583d190a4270ba3a0fca2eb6e20d8b8fb7c804d1ead9d5241fcb403b87be",
  logIndex: "0xf", removed: false,
};

test("T53 decode real Launched log + topic0", () => {
  assert.equal(LAUNCHED_TOPIC,
    "0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c");
  const d = decodeLaunchedLog(REAL);
  assert.equal(d.token,
    "0x6256b02cf668a77378be9d0f3f7fcb521333cccc");
  assert.equal(d.originalCreator,
    "0x3fa6db0bd9df07e5c21a1fe7ded2b8fefafa549f");
  assert.equal(d.quoteToken,
    "0x0000000000000000000000000000000000000000");
  assert.equal(d.tickSpacing, 200);
  assert.equal(d.blockNumber, 0x48798b8);
  assert.equal(decodeLaunchedLog({ ...REAL,
    address: "0x0000000000000000000000000000000000000001" }), null);
});

function mockFetch(logsByRange) {
  return async (url, opts) => {
    const body = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: body.id, result }) });
    if (body.method === "eth_chainId") return reply("0x2105");
    if (body.method === "eth_blockNumber") return reply("0x4879900");
    if (body.method === "eth_getBlockByNumber")
      return reply({ number: "0x48798f0" });
    if (body.method === "eth_getLogs") {
      const from = parseInt(body.params[0].fromBlock, 16);
      return reply(logsByRange(from) || []);
    }
    return reply(null);
  };
}

test("T53 collect idempotent + cursor", async () => {
  const repo = createMemoryRepository();
  const fetchImpl = mockFetch((from) =>
    from <= 0x48798b8 && 0x48798b8 <= from + 99 ? [REAL] : []);
  const opts = { fetchImpl, fromBlock: 0x4879850,
    toBlock: 0x4879900, chunkDelayMs: 0, sleep: async () => {} };
  const r1 = await collectClanker(repo, opts);
  assert.equal(r1.status, "ok");
  assert.equal(r1.counts.created, 1);
  assert.equal(r1.cursor.last_block, 0x4879900);
  const r2 = await collectClanker(repo, opts);
  assert.equal(r2.counts.duplicate_raw, 1);
  assert.equal(r2.counts.created, 0);
  const dump = repo._dump();
  assert.equal(dump.events[0].chain, "base");
  assert.equal(dump.events[0].contract_address,
    "0x6256b02cf668a77378be9d0f3f7fcb521333cccc");
});

test("T53 RPC error degraded/blocked, no fake", async () => {
  const repo = createMemoryRepository();
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (body.method === "eth_chainId")
      return { ok: true, status: 200, json: async () =>
        ({ result: "0x2105" }) };
    if (body.method === "eth_blockNumber")
      return { ok: true, status: 200, json: async () =>
        ({ result: "0x4879900" }) };
    return { ok: false, status: 429,
      json: async () => ({ error: "rate" }) };
  };
  const r = await collectClanker(repo, { fetchImpl,
    fromBlock: 0x4879900, toBlock: 0x4879900,
    chunkDelayMs: 0, retries: 0, sleep: async () => {} });
  assert.equal(r.status, "blocked");
  assert.match(r.error, /429|http/);
  assert.equal(repo._dump().events.length, 0);
});

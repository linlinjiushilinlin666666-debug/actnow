// T13 chain probe tests: fake RPC fetch + fake WebSocket, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { probeHttps, probeWss, runChainProbe, rpcCall, ChainProbeError } from "../src/chain.js";

const NOW = Date.parse("2026-12-27T11:00:00Z");
const HEAD = 141780000;
const hex = (n) => `0x${n.toString(16)}`;

function rpcFetch(overrides = {}) {
  return async (url, opts) => {
    const { method, params } = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    const rpcError = (code, message) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, error: { code, message } }) });
    if (overrides[method]) return overrides[method](params, reply, rpcError, opts);
    switch (method) {
      case "eth_chainId": return reply("0x38");
      case "eth_blockNumber": return reply(hex(HEAD));
      case "eth_getBlockByNumber":
        return params[0] === "finalized"
          ? reply({ number: hex(HEAD - 15), timestamp: hex(NOW / 1000 - 8), hash: "0xfin" })
          : reply({ number: hex(HEAD), timestamp: hex(NOW / 1000 - 1), hash: "0xhead" });
      case "eth_getLogs": return reply([]);
      default: return rpcError(-32601, "method not found");
    }
  };
}

class FakeWS {
  static plan = [];
  constructor(url) {
    this.url = url;
    const step = FakeWS.plan.shift() || { result: "0x38" };
    queueMicrotask(() => {
      if (step.error === "socket") return this.onerror?.({ message: "connect refused" });
      this.onopen?.();
      if (step.error === "rpc")
        return this.onmessage?.({ data: JSON.stringify(
          { jsonrpc: "2.0", id: 1, error: { code: -32005, message: "Rate limit exceeded" } }) });
      this.onmessage?.({ data: JSON.stringify(
        { jsonrpc: "2.0", id: 1, result: step.result }) });
    });
  }
  send() {}
  close() {}
}

test("https probe ok: chainId/head/block age/finalized lag/getLogs", async () => {
  const r = await probeHttps("https://rpc.example.com/key123",
    { fetchImpl: rpcFetch(), now: NOW });
  assert.equal(r.status, "ok");
  assert.equal(r.host, "rpc.example.com"); // key path never reported
  assert.equal(r.chainId, 56);
  assert.equal(r.headBlock, HEAD);
  assert.equal(r.blockAgeSec, 1);
  assert.equal(r.finalizedLagBlocks, 15);
  assert.deepEqual(r.getLogs, { status: "ok", rangeBlocks: 1, count: 0 });
});

test("getLogs rate-limited is degraded capability, not blocked probe", async () => {
  const fetchImpl = rpcFetch({
    eth_getLogs: (p, reply, rpcError) => rpcError(-32005, "limit exceeded"),
  });
  const r = await probeHttps("https://bsc-dataseed.binance.org",
    { fetchImpl, now: NOW });
  assert.equal(r.status, "degraded");
  assert.equal(r.getLogs.status, "blocked");
  assert.match(r.error, /limit exceeded/);
  assert.equal(r.headBlock, HEAD);
});

test("wrong chain and timeout are blocked with kind", async () => {
  const wrong = await probeHttps("https://rpc.example.com", { now: NOW,
    fetchImpl: rpcFetch({ eth_chainId: (p, reply) => reply("0x1") }) });
  assert.equal(wrong.status, "blocked");
  assert.equal(wrong.errorKind, "wrong_chain");

  const hanging = (url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener("abort", () => {
      const e = new Error("aborted"); e.name = "AbortError"; reject(e);
    });
  });
  await assert.rejects(
    rpcCall(hanging, "https://rpc.example.com", "eth_chainId", [], { timeoutMs: 20 }),
    (e) => e instanceof ChainProbeError && e.kind === "timeout");
  const timed = await probeHttps("https://rpc.example.com",
    { fetchImpl: hanging, timeoutMs: 20, now: NOW });
  assert.equal(timed.status, "blocked");
  assert.equal(timed.errorKind, "timeout");
});

test("wss probe: reconnect after rate-limit attempt is degraded, both ok is ok", async () => {
  FakeWS.plan = [{ error: "rpc" }, { result: "0x38" }];
  const r = await probeWss("wss://bsc-rpc.publicnode.com", { webSocketImpl: FakeWS });
  assert.equal(r.status, "degraded");
  assert.equal(r.attempts.length, 2);
  assert.match(r.error, /Rate limit/);

  FakeWS.plan = [{ result: "0x38" }, { result: "0x38" }];
  const ok = await probeWss("wss://bsc-rpc.publicnode.com", { webSocketImpl: FakeWS });
  assert.equal(ok.status, "ok");

  FakeWS.plan = [{ error: "socket" }, { error: "socket" }];
  const down = await probeWss("wss://bsc-rpc.publicnode.com", { webSocketImpl: FakeWS });
  assert.equal(down.status, "blocked");
});

test("runChainProbe writes health+cursor only, no raw/Event/Project", async () => {
  const repo = createMemoryRepository();
  FakeWS.plan = [{ result: "0x38" }, { result: "0x38" }];
  const r = await runChainProbe(repo, { fetchImpl: rpcFetch(),
    webSocketImpl: FakeWS, now: NOW });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.health, { component: "chain-probe", status: "ok" });
  assert.deepEqual(r.cursor, { source_name: "chain-bnb", last_block: HEAD });
  const dump = repo._dump();
  assert.equal(dump.raw.length, 0);
  assert.equal(dump.events.length, 0);
  assert.equal(dump.projects.length, 0);
  assert.equal(dump.health[0].last_block, HEAD);
  assert.equal(dump.cursors[0].chain, "bnb");

  // Cursor regression (lagging RPC) is reported, probe still returns.
  const lagging = rpcFetch({
    eth_blockNumber: (p, reply) => reply(hex(HEAD - 100)),
  });
  FakeWS.plan = [{ result: "0x38" }, { result: "0x38" }];
  const r2 = await runChainProbe(repo, { fetchImpl: lagging,
    webSocketImpl: FakeWS, now: NOW });
  assert.equal(r2.cursor, null);
  assert.match(r2.cursorError, /cursor_regression/);
  assert.equal(repo._dump().cursors[0].last_block, HEAD);
});

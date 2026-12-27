// T18 testnet probe tests: fake RPC fetch, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import { runTestnetProbe, TESTNETS } from "../src/testnet.js";

const NOW = Date.parse("2026-12-27T11:45:00Z");
const hex = (n) => `0x${n.toString(16)}`;

// behavior per host: { chainId, head, failMethod, hang }
function rpcFetch(behaviors) {
  return async (url, opts) => {
    const host = new URL(url).host;
    const b = behaviors[host];
    if (!b) throw new Error(`unexpected host ${host}`);
    if (b.hang) return new Promise((_, reject) => {
      opts.signal.addEventListener("abort", () => {
        const e = new Error("aborted"); e.name = "AbortError"; reject(e);
      });
    });
    const { method, params } = JSON.parse(opts.body);
    const reply = (result) => ({ ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    if (b.failMethod === method)
      return { ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1,
        error: { code: -32000, message: "boom" } }) };
    switch (method) {
      case "eth_chainId": return reply(hex(b.chainId));
      case "eth_blockNumber": return reply(hex(b.head));
      case "eth_getBlockByNumber":
        return reply({ number: hex(b.head), timestamp: hex(NOW / 1000 - 2),
          hash: `0x${"ab".repeat(32)}` });
      case "eth_getLogs": return reply([]);
      default: throw new Error(`unexpected ${method}`);
    }
  };
}
const BSC_HOST = "bsc-testnet-rpc.publicnode.com";
const OPBNB_HOST = "opbnb-testnet-rpc.publicnode.com";
const okBehaviors = () => ({
  [BSC_HOST]: { chainId: 97, head: 150994164 },
  [OPBNB_HOST]: { chainId: 5611, head: 238273294 },
});

test("both testnets ok: health + cursors, no raw/Event/Project", async () => {
  const repo = createMemoryRepository();
  const r = await runTestnetProbe(repo, { fetchImpl: rpcFetch(okBehaviors()), now: NOW });
  assert.equal(r.status, "ok");
  assert.deepEqual(r.networks.map((n) => [n.network, n.probe.chainId, n.probe.headBlock]),
    [["bsc", 97, 150994164], ["opbnb", 5611, 238273294]]);
  const dump = repo._dump();
  assert.deepEqual(dump.health.map((h) => [h.component, h.status]),
    [["chain-probe-testnet-bsc", "ok"], ["chain-probe-testnet-opbnb", "ok"]]);
  assert.deepEqual(dump.cursors.map((c) => [c.source_name, c.chain, c.last_block]),
    [["testnet-bsc", "testnet:bsc", 150994164],
     ["testnet-opbnb", "testnet:opbnb", 238273294]]);
  assert.equal(dump.raw.length + dump.events.length + dump.projects.length, 0);
});

test("chainId mismatch: that network down with chainId_mismatch, other ok", async () => {
  const repo = createMemoryRepository();
  const b = okBehaviors(); b[BSC_HOST].chainId = 56; // mainnet endpoint by mistake
  const r = await runTestnetProbe(repo, { fetchImpl: rpcFetch(b), now: NOW });
  assert.equal(r.status, "degraded");
  const [bsc, opbnb] = r.networks;
  assert.equal(bsc.status, "blocked");
  assert.match(bsc.probe.error, /chainId_mismatch/);
  assert.equal(bsc.health.status, "down");
  assert.equal(bsc.cursor, null);
  assert.equal(opbnb.status, "ok");
  assert.equal(opbnb.cursor.last_block, 238273294);
});

test("rpc error and timeout: down, concurrent networks independent", async () => {
  const repo = createMemoryRepository();
  const b = okBehaviors();
  b[BSC_HOST].failMethod = "eth_blockNumber";
  b[OPBNB_HOST].hang = true;
  const r = await runTestnetProbe(repo, { fetchImpl: rpcFetch(b), now: NOW,
    timeoutMs: 30 });
  assert.equal(r.status, "blocked");
  assert.match(r.networks[0].probe.error, /rpc_error -32000/);
  assert.equal(r.networks[0].health.status, "down");
  assert.match(r.networks[1].probe.error, /timeout/);
  assert.equal(r.networks[1].health.status, "down");
  assert.equal(repo._dump().cursors.length, 0);
});

test("defaults: env keys and expected chainIds pinned", () => {
  assert.deepEqual(TESTNETS.map((n) => [n.envKey, n.expectedChainId]),
    [["BSC_TESTNET_RPC_HTTPS", 97], ["OPBNB_TESTNET_RPC_HTTPS", 5611]]);
});

test("--run without Supabase env: BLOCKED, no DB write claimed", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const env = { ...process.env,
    BSC_TESTNET_RPC_HTTPS: "https://127.0.0.1:1",
    OPBNB_TESTNET_RPC_HTTPS: "https://127.0.0.1:1" };
  delete env.SUPABASE_URL; delete env.SUPABASE_SERVICE_ROLE_KEY;
  const { stdout } = await promisify(execFile)("node",
    ["alpha-radar/scripts/testnet-probe.mjs", "--run"],
    { env, timeout: 60000 });
  const out = JSON.parse(stdout);
  assert.equal(out.status, "BLOCKED");
  assert.deepEqual(out.missing, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
});

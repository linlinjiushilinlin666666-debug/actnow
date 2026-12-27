// T18: testnet RPC read-only probes (BSC Testnet + opBNB Testnet).
// Verified 2026-12-27 (evidence in docs/22): publicnode endpoints return
// eth_chainId 0x61 (97) and 0x15eb (5611) with live heads. Reuses T13
// probeHttps with expectedChainId; chainId mismatch is down, never ok.
// Writes ONLY system_health + source_cursors per network; never
// raw_items/Event/Project, never evaluate/notify. Networks probe
// concurrently and independently: one down does not block the other.
import { probeHttps } from "./chain.js";
import { recordHealth, advanceCursor } from "./health.js";

export const TESTNETS = [
  { id: "bsc", label: "BSC Testnet", expectedChainId: 97,
    defaultUrl: "https://bsc-testnet-rpc.publicnode.com",
    envKey: "BSC_TESTNET_RPC_HTTPS",
    component: "chain-probe-testnet-bsc",
    cursorSource: "testnet-bsc", chain: "testnet:bsc" },
  { id: "opbnb", label: "opBNB Testnet", expectedChainId: 5611,
    defaultUrl: "https://opbnb-testnet-rpc.publicnode.com",
    envKey: "OPBNB_TESTNET_RPC_HTTPS",
    component: "chain-probe-testnet-opbnb",
    cursorSource: "testnet-opbnb", chain: "testnet:opbnb" },
];

export async function runTestnetProbe(repo, {
  urls = {}, fetchImpl = globalThis.fetch, timeoutMs = 10000, now = Date.now(),
} = {}) {
  const results = await Promise.all(TESTNETS.map(async (net) => {
    const url = urls[net.id] || net.defaultUrl;
    const probe = await probeHttps(url, { fetchImpl, timeoutMs, now,
      expectedChainId: net.expectedChainId });
    const status = probe.status; // ok | degraded | blocked
    const health = await recordHealth(repo, {
      component: net.component,
      status: status === "blocked" ? "down" : status,
      lastBlock: probe.headBlock, lagSeconds: probe.blockAgeSec,
      collectLatencyMs: probe.latenciesMs.blockNumber ?? null,
      ...(status === "ok" ? {} : { error: probe.error || status }),
      now,
    }).catch((e) => ({ error: String(e.message).slice(0, 200) }));
    let cursor = null, cursorError = null;
    if (probe.headBlock != null && probe.chainId === net.expectedChainId) {
      try {
        const c = await advanceCursor(repo, { sourceName: net.cursorSource,
          chain: net.chain, lastBlock: probe.headBlock,
          lastCursor: probe.blockHash ?? null, now });
        cursor = { source_name: c.source_name, chain: c.chain, last_block: c.last_block };
      } catch (e) { cursorError = String(e.message).slice(0, 200); }
    }
    return { network: net.id, label: net.label,
      expectedChainId: net.expectedChainId, status, probe,
      health: health?.component ? { component: health.component, status: health.status }
                                : health,
      cursor, cursorError };
  }));
  const status = results.every((r) => r.status === "ok") ? "ok"
    : results.every((r) => r.status === "blocked") ? "blocked" : "degraded";
  return { status, networks: results };
}

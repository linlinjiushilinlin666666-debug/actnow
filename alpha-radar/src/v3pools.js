// T15: PancakeSwap V3 PoolCreated new-pool collection (BNB Chain).
// Factory + ABI verified 2026-12-27 (evidence URLs in docs/19):
//  - PancakeSwap developer docs PancakeV3Factory (createPool, getPool,
//    feeAmountTickSpacing); IPancakeV3Factory interface:
//    event PoolCreated(address indexed token0, address indexed token1,
//    uint24 indexed fee, int24 tickSpacing, address pool)
//  - BscScan 0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865 PancakeSwap V3
//    Factory (same deterministic address across PancakeSwap chains).
// topic0 = keccak256("PoolCreated(address,address,uint24,int24,address)").
// Reuses T14 chunking/retry/cursor/idempotency pattern. Titles state
// addresses + fee/tickSpacing only; token names are never invented.
// Collect only, no evaluate/notify.
import { ChainProbeError, BNB_CHAIN_ID } from "./chain.js";
import { rpcWithRetry, sleepDefault, DEFAULT_PAIRS_HTTPS_URL,
  DEFAULT_ETH_PAIRS_HTTPS_URL, ETH_CHAIN_ID } from "./pairs.js";
import { ingest } from "./ingest.js";
import { recordHealth, advanceCursor } from "./health.js";
import { confirmationLevel } from "./merge.js";

export const PANCAKE_V3_FACTORY = "0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865";
export const POOL_CREATED_SIGNATURE = "PoolCreated(address,address,uint24,int24,address)";
export const POOL_CREATED_TOPIC =
  "0x783cca1c0412dd0d695e784568c96da2e9c22ff989357a2e8b1d9b2b4e6b7118";
export const ETH_UNISWAP_V3_FACTORY =
  "0x1f98431c8ad98523631ae4a59f267346ea31f984";
// T42: per-chain V3 config; default bnb unchanged, ETH factory
// supervisor-verified 2026-12-27 (docs/45), logs never cross chains.
export const V3_CHAINS = {
  bnb: { chain: "bnb", chainId: BNB_CHAIN_ID, factory: PANCAKE_V3_FACTORY,
    sourceName: "chain-v3-pools", component: "collector-chain-v3-pools",
    explorerTx: "https://bscscan.com/tx/",
    titlePrefix: "PancakeSwap V3 新池子" },
  eth: { chain: "eth", chainId: ETH_CHAIN_ID,
    factory: ETH_UNISWAP_V3_FACTORY, sourceName: "eth-v3-pools",
    component: "collector-eth-v3-pools",
    explorerTx: "https://etherscan.io/tx/",
    titlePrefix: "Ethereum Uniswap V3 新池子" },
  // T48 Base Uniswap V3 factory (supervisor-provided).
  base: { chain: "base", chainId: 8453,
    factory: "0x33128a8fc17869897dce68ed026d694621f6fdfd",
    sourceName: "base-v3-pools",
    component: "collector-base-v3-pools",
    explorerTx: "https://basescan.org/tx/",
    titlePrefix: "Base Uniswap V3 新池子" },
};

const ADDR_RE = /^0x[0-9a-f]{40}$/;
const topicAddress = (t) => {
  if (typeof t !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(t)) return null;
  const a = `0x${t.slice(-40).toLowerCase()}`;
  return ADDR_RE.test(a) ? a : null;
};
const hexInt = (v) => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) return null;
  const n = parseInt(v, 16);
  return Number.isSafeInteger(n) ? n : null;
};

// Returns decoded pool or null for non-target/malformed logs.
export function decodePoolCreatedLog(log, chainKey = "bnb") {
  if (!log || typeof log !== "object" || log.removed) return null;
  if (String(log.address || "").toLowerCase() !==
      (V3_CHAINS[chainKey] || V3_CHAINS.bnb).factory) return null;
  const topics = Array.isArray(log.topics) ? log.topics : [];
  if (topics.length !== 4) return null;
  if (String(topics[0]).toLowerCase() !== POOL_CREATED_TOPIC) return null;
  const token0 = topicAddress(topics[1]);
  const token1 = topicAddress(topics[2]);
  if (!token0 || !token1 || !/^0x[0-9a-fA-F]{64}$/.test(topics[3] || "")) return null;
  let fee;
  try {
    const v = BigInt(topics[3]);
    if (v > 0xffffffn) return null;
    fee = Number(v);
  } catch { return null; }
  const data = typeof log.data === "string" ? log.data.toLowerCase() : "";
  if (!/^0x[0-9a-f]{128}$/.test(data)) return null;
  let tickSpacing;
  try {
    let v = BigInt(`0x${data.slice(2, 66)}`);
    if (v >= 2n ** 255n) v -= 2n ** 256n; // int24 sign-extended to 256 bits
    if (v < -8388608n || v > 8388607n) return null;
    tickSpacing = Number(v);
  } catch { return null; }
  const pool = `0x${data.slice(2 + 64 + 24, 2 + 128)}`;
  if (!ADDR_RE.test(pool)) return null;
  const blockNumber = hexInt(log.blockNumber);
  const logIndex = hexInt(log.logIndex);
  if (blockNumber == null || logIndex == null ||
      typeof log.transactionHash !== "string" ||
      !/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash)) return null;
  const blockTs = hexInt(log.blockTimestamp);
  return {
    token0, token1, fee, tickSpacing, pool, blockNumber, logIndex,
    txHash: log.transactionHash.toLowerCase(),
    blockHash: typeof log.blockHash === "string" ? log.blockHash.toLowerCase() : null,
    blockTime: blockTs ? new Date(blockTs * 1000).toISOString() : null,
    topics, data,
  };
}

export async function collectV3Pools(repo, {
  chain = "bnb",
  httpsUrl = null, fetchImpl = globalThis.fetch,
  lookbackBlocks = 100, fromBlock = null, toBlock = null,
  chunkBlocks = 100, chunkDelayMs = 1100, limit = 100,
  timeoutMs = 15000, retries = 2, backoffMs = 2000,
  sleep = sleepDefault, now = Date.now(),
} = {}) {
  const cfgChain = V3_CHAINS[chain] || V3_CHAINS.bnb;
  httpsUrl = httpsUrl || (cfgChain.chain === "eth"
    ? DEFAULT_ETH_PAIRS_HTTPS_URL : DEFAULT_PAIRS_HTTPS_URL);
  const host = (() => { try { return new URL(httpsUrl).host; } catch { return "invalid-url"; } })();
  const base = { host, chain: cfgChain.chain, chainId: cfgChain.chainId,
    factory: cfgChain.factory, topic: POOL_CREATED_TOPIC,
    fromBlock: null, toBlock: null, headBlock: null, fetched: 0, kept: 0,
    filtered: 0, counts: { created: 0, merged: 0, duplicate_raw: 0, manual_review: 0, failed: 0 },
    failures: [], sample: [], status: "blocked", error: null, cursor: null };
  const rpcOpts = { timeoutMs, retries, backoffMs, sleep };
  let head, finalizedBlock = null;
  try {
    const cid = await rpcWithRetry(fetchImpl, httpsUrl, "eth_chainId", [], rpcOpts);
    if (hexInt(cid.result) !== cfgChain.chainId)
      throw new ChainProbeError("wrong_chain",
        `chainId ${cid.result} != 0x${cfgChain.chainId.toString(16)}`);
    const bn = await rpcWithRetry(fetchImpl, httpsUrl, "eth_blockNumber", [], rpcOpts);
    head = hexInt(bn.result);
    if (head == null) throw new ChainProbeError("bad_shape", `blockNumber ${bn.result}`);
    try {
      const fin = await rpcWithRetry(fetchImpl, httpsUrl,
        "eth_getBlockByNumber", ["finalized", false], rpcOpts);
      finalizedBlock = hexInt(fin.result?.number);
    } catch { /* confirmation stays PENDING/CONFIRMED, not fatal */ }
  } catch (e) {
    base.error = String(e?.message || e).slice(0, 300);
    await recordHealth(repo, { component: cfgChain.component, status: "down",
      error: base.error, now }).catch(() => null);
    return base;
  }
  base.headBlock = head;
  const to = toBlock ?? head;
  const from = fromBlock ?? Math.max(0, to - Math.max(1, lookbackBlocks) + 1);
  base.fromBlock = from; base.toBlock = to;

  let contiguousTo = from - 1, chunkError = null, truncated = false;
  for (let start = from; start <= to; start += chunkBlocks) {
    const end = Math.min(to, start + chunkBlocks - 1);
    if (start > from && chunkDelayMs > 0) await sleep(chunkDelayMs);
    let logs;
    try {
      const r = await rpcWithRetry(fetchImpl, httpsUrl, "eth_getLogs", [{
        fromBlock: `0x${start.toString(16)}`, toBlock: `0x${end.toString(16)}`,
        address: [cfgChain.factory], topics: [POOL_CREATED_TOPIC],
      }], rpcOpts);
      if (!Array.isArray(r.result))
        throw new ChainProbeError("bad_shape", "eth_getLogs non_array_result");
      logs = r.result;
    } catch (e) {
      chunkError = `blocks ${start}-${end}: ${String(e?.message || e).slice(0, 200)}`;
      break;
    }
    base.fetched += logs.length;
    for (const log of logs) {
      const d = decodePoolCreatedLog(log, cfgChain.chain);
      if (!d) { base.filtered++; continue; }
      if (base.kept >= limit) { truncated = true; continue; }
      base.kept++;
      try {
        const r = await ingest(repo, {
          sourceType: "onchain", sourceName: cfgChain.sourceName, sourceGrade: "A",
          externalId: `${d.txHash}:${d.logIndex}`,
          sourceUrl: `${cfgChain.explorerTx}${d.txHash}`,
          chain: cfgChain.chain, contractAddress: d.pool,
          blockNumber: d.blockNumber, blockHash: d.blockHash, logIndex: d.logIndex,
          blockTime: d.blockTime, sourceTime: d.blockTime,
          confirmation: confirmationLevel({ blockNumber: d.blockNumber,
            headBlock: head, finalizedBlock }),
          module: "onchain_radar", eventType: "liquidity",
          projectName: d.pool,
          title: `${cfgChain.titlePrefix} token0=${d.token0} token1=${d.token1} fee=${d.fee} tickSpacing=${d.tickSpacing} pool=${d.pool}`,
          payload: { factory: cfgChain.factory, chain: cfgChain.chain, event: "PoolCreated",
            signature: POOL_CREATED_SIGNATURE, topic0: POOL_CREATED_TOPIC,
            token0: d.token0, token1: d.token1, fee: d.fee,
            tickSpacing: d.tickSpacing, pool: d.pool,
            txHash: d.txHash, logIndex: d.logIndex,
            blockNumber: d.blockNumber, blockHash: d.blockHash,
            blockTime: d.blockTime, topics: d.topics, data: d.data },
        });
        base.counts[r.status] = (base.counts[r.status] ?? 0) + 1;
        if (base.sample.length < 3)
          base.sample.push({ pool: d.pool, token0: d.token0, token1: d.token1,
            fee: d.fee, tickSpacing: d.tickSpacing,
            blockNumber: d.blockNumber, txHash: d.txHash, status: r.status });
      } catch (e) {
        base.counts.failed++;
        base.failures.push(`${d.txHash}:${d.logIndex} ${String(e?.message || e).slice(0, 160)}`);
      }
    }
    contiguousTo = end;
    if (truncated) break;
  }

  base.status = chunkError
    ? (contiguousTo >= from ? "degraded" : "blocked")
    : (truncated || base.counts.failed ? "degraded" : "ok");
  base.error = chunkError || (truncated ? `limit ${limit} reached, range truncated` : null);
  base.truncated = truncated;
  await recordHealth(repo, { component: cfgChain.component,
    status: base.status === "blocked" ? "down" : base.status,
    lastBlock: contiguousTo >= from ? contiguousTo : null,
    ...(base.status === "ok" ? {} : { error: base.error || base.status }),
    now }).catch(() => null);
  if (contiguousTo >= from) {
    try {
      const c = await advanceCursor(repo, { sourceName: cfgChain.sourceName, chain: cfgChain.chain,
        lastBlock: contiguousTo, now });
      base.cursor = { source_name: c.source_name, last_block: c.last_block };
    } catch (e) { base.cursorError = String(e.message).slice(0, 200); }
  }
  return base;
}

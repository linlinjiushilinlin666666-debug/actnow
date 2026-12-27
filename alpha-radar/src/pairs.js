// T14: PancakeSwap V2 PairCreated new-pair collection (BNB Chain).
// Factory + ABI verified 2026-12-27 (evidence URLs in docs/18):
//  - PancakeSwap developer docs, Factory v2: PancakeFactory,
//    event PairCreated(address indexed token0, address indexed token1,
//    address pair, uint)
//  - BscScan 0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73 labelled
//    "PancakeSwap: Factory v2", verified PancakeFactory (solc 0.5.16),
//    ABI contains the same PairCreated event.
// topic0 = keccak256("PairCreated(address,address,address,uint256)").
// Read-only eth_getLogs, chunked small ranges with retry/backoff so the
// public endpoint is not hammered. Titles state addresses only; token
// names/symbols are never invented. Collect only, no evaluate/notify.
import { rpcCall, ChainProbeError, BNB_CHAIN_ID } from "./chain.js";
import { ingest } from "./ingest.js";
import { recordHealth, advanceCursor } from "./health.js";
import { confirmationLevel } from "./merge.js";

export const PANCAKE_V2_FACTORY = "0xca143ce32fe78f1f7019d7d551a6402fc5350c73";
export const PAIR_CREATED_SIGNATURE = "PairCreated(address,address,address,uint256)";
export const PAIR_CREATED_TOPIC =
  "0x0d3648bd0f6ba80134a33ba9275ac585d9d315f0ad8355cddefde31afa28d0e9";
export const DEFAULT_PAIRS_HTTPS_URL = "https://bsc-rpc.publicnode.com";
export const BASE_CHAIN_ID = 8453;
export const BASE_PANCAKE_V2_FACTORY =
  "0x02a84c1b3bbd7401a5f7fa98a384ebc70bb5749e";
export const DEFAULT_BASE_PAIRS_HTTPS_URL = "https://base-rpc.publicnode.com";
export const ETH_CHAIN_ID = 1;
export const ETH_UNISWAP_V2_FACTORY =
  "0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f";
export const DEFAULT_ETH_PAIRS_HTTPS_URL =
  "https://ethereum-rpc.publicnode.com";
// T40: per-chain config. Default bnb behavior unchanged; Base factory
// supervisor-verified 2026-12-27 (docs/43), logs never cross chains.
export const PAIR_CHAINS = {
  bnb: { chain: "bnb", chainId: BNB_CHAIN_ID, factory: PANCAKE_V2_FACTORY,
    sourceName: "chain-pairs", component: "collector-chain-pairs",
    explorerTx: "https://bscscan.com/tx/",
    titlePrefix: "PancakeSwap V2 新交易对" },
  base: { chain: "base", chainId: BASE_CHAIN_ID,
    factory: BASE_PANCAKE_V2_FACTORY, sourceName: "base-pairs",
    component: "collector-base-pairs",
    explorerTx: "https://basescan.org/tx/",
    titlePrefix: "Base PancakeSwap V2 新交易对" },
  eth: { chain: "eth", chainId: ETH_CHAIN_ID,
    factory: ETH_UNISWAP_V2_FACTORY, sourceName: "eth-pairs",
    component: "collector-eth-pairs",
    explorerTx: "https://etherscan.io/tx/",
    titlePrefix: "Ethereum Uniswap V2 新交易对" },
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

// Returns decoded pair or null for non-target/malformed logs.
export function decodePairCreatedLog(log, chainKey = "bnb") {
  if (!log || typeof log !== "object" || log.removed) return null;
  if (String(log.address || "").toLowerCase() !==
      (PAIR_CHAINS[chainKey] || PAIR_CHAINS.bnb).factory) return null;
  const topics = Array.isArray(log.topics) ? log.topics : [];
  if (topics.length !== 3) return null;
  if (String(topics[0]).toLowerCase() !== PAIR_CREATED_TOPIC) return null;
  const token0 = topicAddress(topics[1]);
  const token1 = topicAddress(topics[2]);
  const data = typeof log.data === "string" ? log.data.toLowerCase() : "";
  if (!token0 || !token1 || !/^0x[0-9a-f]{128}$/.test(data)) return null;
  const pair = `0x${data.slice(2 + 24, 2 + 64)}`;
  if (!ADDR_RE.test(pair)) return null;
  let pairIndex = null;
  try {
    const v = BigInt(`0x${data.slice(2 + 64)}`);
    pairIndex = v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
  } catch { return null; }
  const blockNumber = hexInt(log.blockNumber);
  const logIndex = hexInt(log.logIndex);
  if (blockNumber == null || logIndex == null ||
      typeof log.transactionHash !== "string" ||
      !/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash)) return null;
  const blockTs = hexInt(log.blockTimestamp);
  return {
    token0, token1, pair, pairIndex, blockNumber, logIndex,
    txHash: log.transactionHash.toLowerCase(),
    blockHash: typeof log.blockHash === "string" ? log.blockHash.toLowerCase() : null,
    blockTime: blockTs ? new Date(blockTs * 1000).toISOString() : null,
    topics, data,
  };
}

export const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));
const retryable = (e) => e instanceof ChainProbeError &&
  (e.kind === "timeout" || e.status === 429 || e.code === -32005 ||
   /rate limit|limit exceeded|beyond current head/i.test(e.message)); // head race: node lags blockNumber by 1

export async function rpcWithRetry(fetchImpl, url, method, params,
  { timeoutMs, retries, backoffMs, sleep }) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await rpcCall(fetchImpl, url, method, params, { timeoutMs });
      return { ...r, attempts: attempt + 1 };
    } catch (e) {
      lastErr = e;
      if (!retryable(e) || attempt === retries) throw e;
      await sleep(backoffMs * 2 ** attempt);
    }
  }
  throw lastErr;
}

export async function collectPairs(repo, {
  chain = "bnb",
  httpsUrl = null, fetchImpl = globalThis.fetch,
  lookbackBlocks = 20, fromBlock = null, toBlock = null,
  chunkBlocks = 100, chunkDelayMs = 1100, limit = 100,
  timeoutMs = 15000, retries = 2, backoffMs = 2000,
  sleep = sleepDefault, now = Date.now(),
} = {}) {
  const cfgChain = PAIR_CHAINS[chain] || PAIR_CHAINS.bnb;
  httpsUrl = httpsUrl || (cfgChain.chain === "base"
    ? DEFAULT_BASE_PAIRS_HTTPS_URL
    : cfgChain.chain === "eth" ? DEFAULT_ETH_PAIRS_HTTPS_URL
    : DEFAULT_PAIRS_HTTPS_URL);
  const host = (() => { try { return new URL(httpsUrl).host; } catch { return "invalid-url"; } })();
  const base = { host, chain: cfgChain.chain, chainId: cfgChain.chainId,
    factory: cfgChain.factory, topic: PAIR_CREATED_TOPIC,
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
        address: [cfgChain.factory], topics: [PAIR_CREATED_TOPIC],
      }], rpcOpts);
      if (!Array.isArray(r.result))
        throw new ChainProbeError("bad_shape", "eth_getLogs non_array_result");
      logs = r.result;
    } catch (e) {
      chunkError = `blocks ${start}-${end}: ${String(e?.message || e).slice(0, 200)}`;
      break; // cursor only advances over contiguous success
    }
    base.fetched += logs.length;
    for (const log of logs) {
      const d = decodePairCreatedLog(log, cfgChain.chain);
      if (!d) { base.filtered++; continue; }
      if (base.kept >= limit) { truncated = true; continue; }
      base.kept++;
      try {
        const r = await ingest(repo, {
          sourceType: "onchain", sourceName: cfgChain.sourceName, sourceGrade: "A",
          externalId: `${d.txHash}:${d.logIndex}`,
          sourceUrl: `${cfgChain.explorerTx}${d.txHash}`,
          chain: cfgChain.chain, contractAddress: d.pair,
          blockNumber: d.blockNumber, blockHash: d.blockHash, logIndex: d.logIndex,
          blockTime: d.blockTime, sourceTime: d.blockTime,
          confirmation: confirmationLevel({ blockNumber: d.blockNumber,
            headBlock: head, finalizedBlock }),
          module: "onchain_radar", eventType: "liquidity",
          projectName: d.pair,
          title: `${cfgChain.titlePrefix} token0=${d.token0} token1=${d.token1} pair=${d.pair}`,
          payload: { factory: cfgChain.factory, chain: cfgChain.chain, event: "PairCreated",
            signature: PAIR_CREATED_SIGNATURE, topic0: PAIR_CREATED_TOPIC,
            token0: d.token0, token1: d.token1, pair: d.pair,
            pairIndex: d.pairIndex, txHash: d.txHash, logIndex: d.logIndex,
            blockNumber: d.blockNumber, blockHash: d.blockHash,
            blockTime: d.blockTime, topics: d.topics, data: d.data },
        });
        base.counts[r.status] = (base.counts[r.status] ?? 0) + 1;
        if (base.sample.length < 3)
          base.sample.push({ pair: d.pair, token0: d.token0, token1: d.token1,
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

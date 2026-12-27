// T17: four.meme graduation/migration collection (BNB Chain).
// Verified 2026-12-27 (evidence URLs in docs/21):
//  - four-meme-community integration guide: after migration V2 emits
//    TradeStop(token) and LiquidityAdded(base, tokenAmountToLp, quote,
//    funds); second param is token amount added to LP. We collect
//    LiquidityAdded (carries token + LP amounts; TradeStop only token).
//  - topic0 = keccak256("LiquidityAdded(address,uint256,address,uint256)")
//    = 0xc18aa711..44b0, computed locally with a keccak implementation
//    validated against the known TokenCreate topic0, then confirmed by
//    a real log (block 141783593: base 0x793d2051..4444, quote=zero address
//    for native BNB, funds ~16.7 BNB in wei).
//  - Real log: topics=[topic0] only, data 4 words base/tokenAmount/quote/
//    funds. quote == address(0) means native BNB (integration guide).
// eventType "migration": graduation to PancakeSwap; "liquidity" is used
// for pair/pool creation (T14/T15). Collect only, no evaluate/notify.
import { ChainProbeError, BNB_CHAIN_ID } from "./chain.js";
import { rpcWithRetry, sleepDefault, DEFAULT_PAIRS_HTTPS_URL } from "./pairs.js";
import { ingest } from "./ingest.js";
import { recordHealth, advanceCursor } from "./health.js";
import { confirmationLevel } from "./merge.js";

export const FOUR_MEME_TOKEN_MANAGER2 = "0x5c952063c7fc8610ffdb798152d69f0b9550762b";
export const LIQUIDITY_ADDED_SIGNATURE =
  "LiquidityAdded(address,uint256,address,uint256)";
export const LIQUIDITY_ADDED_TOPIC =
  "0xc18aa71171b358b706fe3dd345299685ba21a5316c66ffa9e319268b033c44b0";

const ADDR_RE = /^0x[0-9a-f]{40}$/;
const hexInt = (v) => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) return null;
  const n = parseInt(v, 16);
  return Number.isSafeInteger(n) ? n : null;
};
const wordAddr = (w) => {
  const a = `0x${w.slice(-40)}`;
  return /^0{24}$/.test(w.slice(0, 24)) && ADDR_RE.test(a) ? a : null;
};
const wordUint = (w) => { try { return BigInt(`0x${w}`); } catch { return null; } };
const uintOut = (v) => (v == null ? null
  : v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString());

// Returns decoded graduation or null for non-target/malformed logs.
export function decodeLiquidityAddedLog(log) {
  if (!log || typeof log !== "object" || log.removed) return null;
  if (String(log.address || "").toLowerCase() !== FOUR_MEME_TOKEN_MANAGER2) return null;
  const topics = Array.isArray(log.topics) ? log.topics : [];
  if (topics.length !== 1) return null;
  if (String(topics[0]).toLowerCase() !== LIQUIDITY_ADDED_TOPIC) return null;
  const data = typeof log.data === "string" ? log.data.toLowerCase() : "";
  if (!/^0x[0-9a-f]{256}$/.test(data)) return null;
  const words = data.slice(2).match(/.{64}/g) || [];
  const base = wordAddr(words[0]);
  const quote = wordAddr(words[2]);
  if (!base || !quote) return null;
  const blockNumber = hexInt(log.blockNumber);
  const logIndex = hexInt(log.logIndex);
  if (blockNumber == null || logIndex == null ||
      typeof log.transactionHash !== "string" ||
      !/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash)) return null;
  const blockTs = hexInt(log.blockTimestamp);
  return {
    base, token: base, quote,
    tokenAmountToLp: uintOut(wordUint(words[1])),
    funds: uintOut(wordUint(words[3])),
    blockNumber, logIndex,
    txHash: log.transactionHash.toLowerCase(),
    blockHash: typeof log.blockHash === "string" ? log.blockHash.toLowerCase() : null,
    blockTime: blockTs ? new Date(blockTs * 1000).toISOString() : null,
    topics, data,
  };
}

export async function collectLaunchpadGrad(repo, {
  httpsUrl = DEFAULT_PAIRS_HTTPS_URL, fetchImpl = globalThis.fetch,
  lookbackBlocks = 5000, fromBlock = null, toBlock = null,
  chunkBlocks = 1000, chunkDelayMs = 1100, limit = 100,
  timeoutMs = 15000, retries = 2, backoffMs = 2000,
  sleep = sleepDefault, now = Date.now(),
} = {}) {
  const host = (() => { try { return new URL(httpsUrl).host; } catch { return "invalid-url"; } })();
  const base = { host, factory: FOUR_MEME_TOKEN_MANAGER2, topic: LIQUIDITY_ADDED_TOPIC,
    fromBlock: null, toBlock: null, headBlock: null, fetched: 0, kept: 0,
    filtered: 0, counts: { created: 0, merged: 0, duplicate_raw: 0, manual_review: 0, failed: 0 },
    failures: [], sample: [], status: "blocked", error: null, cursor: null };
  const rpcOpts = { timeoutMs, retries, backoffMs, sleep };
  let head, finalizedBlock = null;
  try {
    const cid = await rpcWithRetry(fetchImpl, httpsUrl, "eth_chainId", [], rpcOpts);
    if (hexInt(cid.result) !== BNB_CHAIN_ID)
      throw new ChainProbeError("wrong_chain", `chainId ${cid.result} != 0x38`);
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
    await recordHealth(repo, { component: "collector-chain-launchpad-grad", status: "down",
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
        address: [FOUR_MEME_TOKEN_MANAGER2], topics: [LIQUIDITY_ADDED_TOPIC],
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
      const d = decodeLiquidityAddedLog(log);
      if (!d) { base.filtered++; continue; }
      if (base.kept >= limit) { truncated = true; continue; }
      base.kept++;
      try {
        const r = await ingest(repo, {
          sourceType: "onchain", sourceName: "chain-launchpad-grad", sourceGrade: "A",
          externalId: `${d.txHash}:${d.logIndex}`,
          sourceUrl: `https://bscscan.com/tx/${d.txHash}`,
          chain: "bnb", contractAddress: d.base,
          blockNumber: d.blockNumber, blockHash: d.blockHash, logIndex: d.logIndex,
          blockTime: d.blockTime, sourceTime: d.blockTime,
          confirmation: confirmationLevel({ blockNumber: d.blockNumber,
            headBlock: head, finalizedBlock }),
          module: "onchain_radar", eventType: "migration",
          projectName: d.base,
          title: `four.meme 毕业迁移 LiquidityAdded base=${d.base} tokenAmountToLp=${d.tokenAmountToLp} quote=${d.quote} funds=${d.funds}`,
          payload: { launchpad: "four.meme", tokenManager: FOUR_MEME_TOKEN_MANAGER2,
            event: "LiquidityAdded", signature: LIQUIDITY_ADDED_SIGNATURE,
            topic0: LIQUIDITY_ADDED_TOPIC, base: d.base, token: d.base,
            tokenAmountToLp: d.tokenAmountToLp, quote: d.quote, funds: d.funds,
            txHash: d.txHash, logIndex: d.logIndex,
            blockNumber: d.blockNumber, blockHash: d.blockHash,
            blockTime: d.blockTime, topics: d.topics, data: d.data },
        });
        base.counts[r.status] = (base.counts[r.status] ?? 0) + 1;
        if (base.sample.length < 3)
          base.sample.push({ base: d.base, tokenAmountToLp: d.tokenAmountToLp,
            quote: d.quote, funds: d.funds,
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
  await recordHealth(repo, { component: "collector-chain-launchpad-grad",
    status: base.status === "blocked" ? "down" : base.status,
    lastBlock: contiguousTo >= from ? contiguousTo : null,
    ...(base.status === "ok" ? {} : { error: base.error || base.status }),
    now }).catch(() => null);
  if (contiguousTo >= from) {
    try {
      const c = await advanceCursor(repo, { sourceName: "chain-launchpad-grad", chain: "bnb",
        lastBlock: contiguousTo, now });
      base.cursor = { source_name: c.source_name, last_block: c.last_block };
    } catch (e) { base.cursorError = String(e.message).slice(0, 200); }
  }
  return base;
}

// T53: Clanker v5 Launched collection (Base 8453).
// Factory/ABI supervisor-verified 2026-12-27 (docs/57): official
// docs.clanker.world v5 Factory, Sourcify ABI Launched(address
// indexed token, bytes32 indexed poolId, address indexed
// originalCreator, address quoteToken, uint256 launchSupply,
// int24 tickSpacing). Real log verified 2026-12-28 (docs/57).
import { ChainProbeError } from "./chain.js";
import { rpcWithRetry, sleepDefault,
  DEFAULT_BASE_PAIRS_HTTPS_URL } from "./pairs.js";
import { ingest } from "./ingest.js";
import { recordHealth, advanceCursor } from "./health.js";
import { confirmationLevel } from "./merge.js";

export const CLANKER_FACTORY =
  "0x572e88d3cd7f23e4241eb6cedd96667271bf09a0";
export const LAUNCHED_SIGNATURE =
  "Launched(address,bytes32,address,address,uint256,int24)";
export const LAUNCHED_TOPIC =
  "0x207384e895174175cc774fe7f7457b37c382f27ebf53d37d5257b862f80eaf9c";
export const CLANKER_SOURCE = "base-clanker";
export const CLANKER_COMPONENT = "collector-base-clanker";

const ADDR_RE = /^0x[0-9a-f]{40}$/;
const topicAddress = (t) =>
  typeof t === "string" && /^0x[0-9a-fA-F]{64}$/.test(t)
    ? `0x${t.slice(-40).toLowerCase()}` : null;
const hexInt = (v) => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) return null;
  const n = parseInt(v, 16);
  return Number.isSafeInteger(n) ? n : null;
};

export function decodeLaunchedLog(log) {
  if (!log || typeof log !== "object" || log.removed) return null;
  if (String(log.address || "").toLowerCase() !== CLANKER_FACTORY)
    return null;
  const topics = Array.isArray(log.topics) ? log.topics : [];
  if (topics.length !== 4) return null;
  if (String(topics[0]).toLowerCase() !== LAUNCHED_TOPIC) return null;
  const token = topicAddress(topics[1]);
  const poolId = typeof topics[2] === "string" &&
    /^0x[0-9a-fA-F]{64}$/.test(topics[2])
    ? topics[2].toLowerCase() : null;
  const originalCreator = topicAddress(topics[3]);
  if (!token || !poolId || !originalCreator) return null;
  const data = typeof log.data === "string" ? log.data.toLowerCase() : "";
  if (!/^0x[0-9a-f]{192}$/.test(data)) return null;
  const quoteToken = `0x${data.slice(2 + 24, 2 + 64)}`;
  if (!ADDR_RE.test(quoteToken)) return null;
  let launchSupply, tickSpacing;
  try {
    launchSupply = BigInt(`0x${data.slice(2 + 64, 2 + 128)}`).toString();
    let v = BigInt(`0x${data.slice(2 + 128, 2 + 192)}`);
    if (v >= 2n ** 255n) v -= 2n ** 256n;
    if (v < -8388608n || v > 8388607n) return null;
    tickSpacing = Number(v);
  } catch { return null; }
  const blockNumber = hexInt(log.blockNumber);
  const logIndex = hexInt(log.logIndex);
  if (blockNumber == null || logIndex == null ||
      !/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash || "")) return null;
  const blockTs = hexInt(log.blockTimestamp);
  return { token, poolId, originalCreator, quoteToken, launchSupply,
    tickSpacing, blockNumber, logIndex,
    txHash: log.transactionHash.toLowerCase(),
    blockHash: typeof log.blockHash === "string"
      ? log.blockHash.toLowerCase() : null,
    blockTime: blockTs ? new Date(blockTs * 1000).toISOString() : null,
    topics, data };
}

export async function collectClanker(repo, {
  httpsUrl = DEFAULT_BASE_PAIRS_HTTPS_URL,
  fetchImpl = globalThis.fetch,
  lookbackBlocks = 2000, fromBlock = null, toBlock = null,
  chunkBlocks = 100, chunkDelayMs = 400, limit = 100,
  timeoutMs = 15000, retries = 2, backoffMs = 2000,
  sleep = sleepDefault, now = Date.now(),
} = {}) {
  const host = (() => { try { return new URL(httpsUrl).host; }
    catch { return "invalid-url"; } })();
  const base = { host, chain: "base", chainId: 8453,
    factory: CLANKER_FACTORY, topic: LAUNCHED_TOPIC,
    fromBlock: null, toBlock: null, headBlock: null,
    fetched: 0, kept: 0, filtered: 0,
    counts: { created: 0, merged: 0, duplicate_raw: 0,
      manual_review: 0, failed: 0 },
    failures: [], sample: [], status: "blocked",
    error: null, cursor: null };
  const rpcOpts = { timeoutMs, retries, backoffMs, sleep };
  let head, finalizedBlock = null;
  try {
    const cid = await rpcWithRetry(fetchImpl, httpsUrl,
      "eth_chainId", [], rpcOpts);
    if (hexInt(cid.result) !== 8453)
      throw new ChainProbeError("wrong_chain",
        `chainId ${cid.result} != 0x2105`);
    const bn = await rpcWithRetry(fetchImpl, httpsUrl,
      "eth_blockNumber", [], rpcOpts);
    head = hexInt(bn.result);
    if (head == null)
      throw new ChainProbeError("bad_shape", `blockNumber ${bn.result}`);
    try {
      const fin = await rpcWithRetry(fetchImpl, httpsUrl,
        "eth_getBlockByNumber", ["finalized", false], rpcOpts);
      finalizedBlock = hexInt(fin.result?.number);
    } catch { /* not fatal */ }
  } catch (e) {
    base.error = String(e?.message || e).slice(0, 300);
    await recordHealth(repo, { component: CLANKER_COMPONENT,
      status: "down", error: base.error, now }).catch(() => null);
    return base;
  }
  base.headBlock = head;
  const to = toBlock ?? head;
  // Cursor backtrack: resume after last contiguous block so a
  // missed window is rescanned instead of silently skipped.
  let from = fromBlock;
  if (from == null) {
    const cur = await repo.getCursor?.(CLANKER_SOURCE).catch(() => null);
    from = cur?.last_block != null && cur.last_block < to
      ? cur.last_block + 1
      : Math.max(0, to - Math.max(1, lookbackBlocks) + 1);
  }
  base.fromBlock = from; base.toBlock = to;
  let contiguousTo = from - 1, chunkError = null, truncated = false;
  for (let start = from; start <= to; start += chunkBlocks) {
    const end = Math.min(to, start + chunkBlocks - 1);
    if (start > from && chunkDelayMs > 0) await sleep(chunkDelayMs);
    let logs;
    try {
      const r = await rpcWithRetry(fetchImpl, httpsUrl, "eth_getLogs", [{
        fromBlock: `0x${start.toString(16)}`,
        toBlock: `0x${end.toString(16)}`,
        address: [CLANKER_FACTORY], topics: [LAUNCHED_TOPIC],
      }], rpcOpts);
      if (!Array.isArray(r.result))
        throw new ChainProbeError("bad_shape", "eth_getLogs non_array");
      logs = r.result;
    } catch (e) {
      chunkError = `blocks ${start}-${end}: ` +
        String(e?.message || e).slice(0, 200);
      break;
    }
    base.fetched += logs.length;
    for (const log of logs) {
      const d = decodeLaunchedLog(log);
      if (!d) { base.filtered++; continue; }
      if (base.kept >= limit) { truncated = true; continue; }
      base.kept++;
      try {
        const r = await ingest(repo, {
          sourceType: "onchain", sourceName: CLANKER_SOURCE,
          sourceGrade: "A",
          externalId: `${d.txHash}:${d.logIndex}`,
          sourceUrl: `https://basescan.org/tx/${d.txHash}`,
          chain: "base", contractAddress: d.token,
          blockNumber: d.blockNumber, blockHash: d.blockHash,
          logIndex: d.logIndex, blockTime: d.blockTime,
          sourceTime: d.blockTime,
          confirmation: confirmationLevel({
            blockNumber: d.blockNumber, headBlock: head,
            finalizedBlock }),
          module: "onchain_radar", eventType: "token_create",
          projectName: d.token,
          title: `Clanker v5 新代币 token=${d.token} ` +
            `creator=${d.originalCreator} quote=${d.quoteToken} ` +
            `tickSpacing=${d.tickSpacing}`,
          payload: { factory: CLANKER_FACTORY, chain: "base",
            event: "Launched", signature: LAUNCHED_SIGNATURE,
            topic0: LAUNCHED_TOPIC, token: d.token,
            poolId: d.poolId, originalCreator: d.originalCreator,
            quoteToken: d.quoteToken, launchSupply: d.launchSupply,
            tickSpacing: d.tickSpacing, txHash: d.txHash,
            logIndex: d.logIndex, blockNumber: d.blockNumber,
            blockHash: d.blockHash, blockTime: d.blockTime,
            topics: d.topics, data: d.data },
        });
        base.counts[r.status] = (base.counts[r.status] ?? 0) + 1;
        if (base.sample.length < 3)
          base.sample.push({ token: d.token,
            blockNumber: d.blockNumber, txHash: d.txHash,
            status: r.status });
      } catch (e) {
        base.counts.failed++;
        base.failures.push(`${d.txHash}:${d.logIndex} ` +
          String(e?.message || e).slice(0, 160));
      }
    }
    contiguousTo = end;
    if (truncated) break;
  }
  base.status = chunkError
    ? (contiguousTo >= from ? "degraded" : "blocked")
    : (truncated || base.counts.failed ? "degraded" : "ok");
  base.error = chunkError ||
    (truncated ? `limit ${limit} reached, range truncated` : null);
  base.truncated = truncated;
  await recordHealth(repo, { component: CLANKER_COMPONENT,
    status: base.status === "blocked" ? "down" : base.status,
    lastBlock: contiguousTo >= from ? contiguousTo : null,
    ...(base.status === "ok" ? {} :
      { error: base.error || base.status }),
    now }).catch(() => null);
  if (contiguousTo >= from) {
    try {
      const c = await advanceCursor(repo, {
        sourceName: CLANKER_SOURCE, chain: "base",
        lastBlock: contiguousTo, now });
      base.cursor = { source_name: c.source_name,
        last_block: c.last_block };
    } catch (e) {
      base.cursorError = String(e.message).slice(0, 200);
    }
  }
  return base;
}

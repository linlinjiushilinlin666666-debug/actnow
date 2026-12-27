// T16: four.meme TokenManager2 TokenCreate new-token collection (BNB Chain).
// Verified 2026-12-27 (evidence URLs in docs/20):
//  - four-meme-community/fourmeme-docs integration + create guides:
//    TokenManager2 (BSC) 0x5c952063c7fc8610FFDB798152D69F0B9550762b,
//    new tokens created on V2 only via createToken -> TokenCreate event,
//    requestId comes from the TokenCreate event.
//  - TokenCreate topic0 0x396d5e90..ad20, creator=data word0,
//    token=data word1 (multiple Dune decoders, real-log verified).
//  - Real log layout (2026-12-27): 8 head words + 2 ABI strings:
//    TokenCreate(address creator, address token, uint256 requestId,
//    string name, string symbol, uint256 totalSupply, uint256 launchTime,
//    uint256 launchFee), no indexed params (topics = [topic0] only).
// Reuses T14/T15 chunking/retry/cursor/idempotency. Title states on-chain
// name/symbol/token only. Collect only, no evaluate/notify.
// Note: eventType uses existing enum "token_create" (DDL comment + ingest
// EVENT_TYPES); "token_launch" is not in the schema and DDL is untouched.
import { ChainProbeError, BNB_CHAIN_ID } from "./chain.js";
import { rpcWithRetry, sleepDefault, DEFAULT_PAIRS_HTTPS_URL } from "./pairs.js";
import { ingest } from "./ingest.js";
import { recordHealth, advanceCursor } from "./health.js";
import { confirmationLevel } from "./merge.js";

export const FOUR_MEME_TOKEN_MANAGER2 = "0x5c952063c7fc8610ffdb798152d69f0b9550762b";
export const TOKEN_CREATE_SIGNATURE =
  "TokenCreate(address,address,uint256,string,string,uint256,uint256,uint256)";
export const TOKEN_CREATE_TOPIC =
  "0x396d5e902b675b032348d3d2e9517ee8f0c4a926603fbc075d3d282ff00cad20";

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

function abiString(words, offsetWord) {
  const off = wordUint(offsetWord);
  if (off == null || off % 32n !== 0n) return null;
  const idx = Number(off / 32n);
  if (idx < 8 || idx >= words.length) return null;
  const len = wordUint(words[idx]);
  if (len == null || len > 1024n) return null;
  const n = Number(len);
  const hex = words.slice(idx + 1).join("").slice(0, n * 2);
  if (hex.length < n * 2) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true })
      .decode(Uint8Array.from(hex.match(/../g) || [], (h) => parseInt(h, 16)));
  } catch { return null; }
}

// Returns decoded creation or null for non-target/malformed logs.
export function decodeTokenCreateLog(log) {
  if (!log || typeof log !== "object" || log.removed) return null;
  if (String(log.address || "").toLowerCase() !== FOUR_MEME_TOKEN_MANAGER2) return null;
  const topics = Array.isArray(log.topics) ? log.topics : [];
  if (topics.length !== 1) return null;
  if (String(topics[0]).toLowerCase() !== TOKEN_CREATE_TOPIC) return null;
  const data = typeof log.data === "string" ? log.data.toLowerCase() : "";
  if (!/^0x[0-9a-f]+$/.test(data) || (data.length - 2) % 64 !== 0) return null;
  const words = data.slice(2).match(/.{64}/g) || [];
  if (words.length < 10) return null;
  const creator = wordAddr(words[0]);
  const token = wordAddr(words[1]);
  if (!creator || !token) return null;
  const name = abiString(words, words[3]);
  const symbol = abiString(words, words[4]);
  if (name == null || symbol == null) return null;
  const blockNumber = hexInt(log.blockNumber);
  const logIndex = hexInt(log.logIndex);
  if (blockNumber == null || logIndex == null ||
      typeof log.transactionHash !== "string" ||
      !/^0x[0-9a-fA-F]{64}$/.test(log.transactionHash)) return null;
  const blockTs = hexInt(log.blockTimestamp);
  return {
    creator, token, name, symbol,
    requestId: uintOut(wordUint(words[2])),
    totalSupply: uintOut(wordUint(words[5])),
    launchTime: uintOut(wordUint(words[6])),
    launchFee: uintOut(wordUint(words[7])),
    blockNumber, logIndex,
    txHash: log.transactionHash.toLowerCase(),
    blockHash: typeof log.blockHash === "string" ? log.blockHash.toLowerCase() : null,
    blockTime: blockTs ? new Date(blockTs * 1000).toISOString() : null,
    topics, data,
  };
}

export async function collectLaunchpad(repo, {
  httpsUrl = DEFAULT_PAIRS_HTTPS_URL, fetchImpl = globalThis.fetch,
  lookbackBlocks = 100, fromBlock = null, toBlock = null,
  chunkBlocks = 100, chunkDelayMs = 1100, limit = 100,
  timeoutMs = 15000, retries = 2, backoffMs = 2000,
  sleep = sleepDefault, now = Date.now(),
} = {}) {
  const host = (() => { try { return new URL(httpsUrl).host; } catch { return "invalid-url"; } })();
  const base = { host, factory: FOUR_MEME_TOKEN_MANAGER2, topic: TOKEN_CREATE_TOPIC,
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
    await recordHealth(repo, { component: "collector-chain-launchpad", status: "down",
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
        address: [FOUR_MEME_TOKEN_MANAGER2], topics: [TOKEN_CREATE_TOPIC],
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
      const d = decodeTokenCreateLog(log);
      if (!d) { base.filtered++; continue; }
      if (base.kept >= limit) { truncated = true; continue; }
      base.kept++;
      try {
        const r = await ingest(repo, {
          sourceType: "onchain", sourceName: "chain-launchpad", sourceGrade: "A",
          externalId: `${d.txHash}:${d.logIndex}`,
          sourceUrl: `https://bscscan.com/tx/${d.txHash}`,
          chain: "bnb", contractAddress: d.token,
          blockNumber: d.blockNumber, blockHash: d.blockHash, logIndex: d.logIndex,
          blockTime: d.blockTime, sourceTime: d.blockTime,
          confirmation: confirmationLevel({ blockNumber: d.blockNumber,
            headBlock: head, finalizedBlock }),
          module: "onchain_radar", eventType: "token_create",
          projectName: d.token,
          title: `four.meme 新代币创建 name=${d.name} symbol=${d.symbol} token=${d.token} creator=${d.creator}`,
          payload: { launchpad: "four.meme", tokenManager: FOUR_MEME_TOKEN_MANAGER2,
            event: "TokenCreate", signature: TOKEN_CREATE_SIGNATURE,
            topic0: TOKEN_CREATE_TOPIC, creator: d.creator, token: d.token,
            requestId: d.requestId, name: d.name, symbol: d.symbol,
            totalSupply: d.totalSupply, launchTime: d.launchTime,
            launchFee: d.launchFee, txHash: d.txHash, logIndex: d.logIndex,
            blockNumber: d.blockNumber, blockHash: d.blockHash,
            blockTime: d.blockTime, topics: d.topics, data: d.data },
        });
        base.counts[r.status] = (base.counts[r.status] ?? 0) + 1;
        if (base.sample.length < 3)
          base.sample.push({ token: d.token, creator: d.creator, name: d.name,
            symbol: d.symbol, requestId: d.requestId,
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
  await recordHealth(repo, { component: "collector-chain-launchpad",
    status: base.status === "blocked" ? "down" : base.status,
    lastBlock: contiguousTo >= from ? contiguousTo : null,
    ...(base.status === "ok" ? {} : { error: base.error || base.status }),
    now }).catch(() => null);
  if (contiguousTo >= from) {
    try {
      const c = await advanceCursor(repo, { sourceName: "chain-launchpad", chain: "bnb",
        lastBlock: contiguousTo, now });
      base.cursor = { source_name: c.source_name, last_block: c.last_block };
    } catch (e) { base.cursorError = String(e.message).slice(0, 200); }
  }
  return base;
}

// T13: BNB Chain read-only RPC probe (stage 2 on-chain prerequisite).
// Verifies HTTPS/WSS endpoints only: eth_chainId, eth_blockNumber, latest
// + finalized block, small-range eth_getLogs capability, WSS connect /
// disconnect / reconnect. Writes ONLY system_health (component=chain-probe)
// and source_cursors (chain-bnb); never raw_items/Event/Project, never
// evaluate/notify. No factory/contract address or ABI is hardcoded here:
// the getLogs capability check uses the zero address as a filter (not a
// project contract), real log subscriptions wait for T14 verified addrs.
// Endpoint URLs may carry keys in env, so results report host only.
import { recordHealth, advanceCursor } from "./health.js";

export const BNB_CHAIN_ID = 56; // 0x38
export const DEFAULT_HTTPS_URL = "https://bsc-dataseed.binance.org";
export const DEFAULT_WSS_URL = "wss://bsc-rpc.publicnode.com";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export class ChainProbeError extends Error {
  constructor(kind, message, { code = null, status = null } = {}) {
    super(message);
    this.name = "ChainProbeError";
    this.kind = kind; // timeout | http | rpc_error | bad_shape | wrong_chain | ws_error
    this.code = code;
    this.status = status;
  }
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return "invalid-url"; } };
const hexToInt = (v) => {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) return null;
  const n = parseInt(v, 16);
  return Number.isSafeInteger(n) ? n : null;
};

export async function rpcCall(fetchImpl, url, method, params = [], { timeoutMs = 10000 } = {}) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: ctrl.signal,
    });
  } catch (e) {
    const timeout = e?.name === "AbortError" || e?.name === "TimeoutError";
    throw new ChainProbeError(timeout ? "timeout" : "http",
      `${method} ${timeout ? "timeout" : "fetch_failed"}: ${String(e?.message || e).slice(0, 160)}`);
  } finally { clearTimeout(timer); }
  const latencyMs = Date.now() - t0;
  let json = null;
  try { json = await res.json(); } catch { /* handled below */ }
  if (!res.ok)
    throw new ChainProbeError("http",
      `${method} http_${res.status}` + (json?.error
        ? ` rpc_error ${json.error.code ?? ""}: ${String(json.error.message || "").slice(0, 140)}` : ""),
      { status: res.status, code: json?.error?.code ?? null });
  if (!json || typeof json !== "object")
    throw new ChainProbeError("bad_shape", `${method} non_json_response`);
  if (json.error)
    throw new ChainProbeError("rpc_error",
      `${method} rpc_error ${json.error.code ?? ""}: ${String(json.error.message || "").slice(0, 160)}`,
      { code: json.error.code ?? null });
  if (!("result" in json))
    throw new ChainProbeError("bad_shape", `${method} missing_result`);
  return { result: json.result, latencyMs };
}

// T23: one bounded retry for the main probe flow only, on timeout or
// HTTP 429 / RPC rate-limit (-32005). wrong_chain/bad_shape/other http
// or rpc errors never retry. Backoff injectable for tests.
const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));
export function isRetryableProbeError(e) {
  return e?.kind === "timeout" ||
    (e?.kind === "http" && e?.status === 429) ||
    e?.code === -32005;
}
async function rpcCallMain(fetchImpl, url, method, params,
  { timeoutMs, retryBackoffMs, sleep, stats }) {
  stats.attempts++;
  try {
    return await rpcCall(fetchImpl, url, method, params, { timeoutMs });
  } catch (e) {
    if (!isRetryableProbeError(e)) throw e;
    stats.retries++;
    await sleep(retryBackoffMs);
    stats.attempts++;
    return await rpcCall(fetchImpl, url, method, params, { timeoutMs });
  }
}

export async function probeHttps(url, { fetchImpl = globalThis.fetch,
  timeoutMs = 10000, now = Date.now(), expectedChainId = BNB_CHAIN_ID,
  retryBackoffMs = 400, sleep = sleepDefault } = {}) {
  const stats = { attempts: 0, retries: 0 };
  const out = { host: hostOf(url), status: "blocked", chainId: null,
    headBlock: null, blockTime: null, blockAgeSec: null, finalizedBlock: null,
    finalizedLagBlocks: null, latenciesMs: {}, getLogs: null, error: null,
    attempts: 0, retries: 0 };
  const main = (method, params = []) => rpcCallMain(fetchImpl, url, method,
    params, { timeoutMs, retryBackoffMs, sleep, stats });
  try {
    const cid = await main("eth_chainId");
    out.latenciesMs.chainId = cid.latencyMs;
    out.chainId = hexToInt(cid.result);
    if (out.chainId !== expectedChainId)
      throw new ChainProbeError("wrong_chain",
        `chainId_mismatch: got ${cid.result} (${out.chainId}) expected ${expectedChainId}`);
    const bn = await main("eth_blockNumber");
    out.latenciesMs.blockNumber = bn.latencyMs;
    out.headBlock = hexToInt(bn.result);
    if (out.headBlock == null)
      throw new ChainProbeError("bad_shape", `blockNumber ${bn.result}`);
    const blk = await main("eth_getBlockByNumber", ["latest", false]);
    out.latenciesMs.latestBlock = blk.latencyMs;
    const ts = hexToInt(blk.result?.timestamp);
    if (ts == null) throw new ChainProbeError("bad_shape", "latest block missing timestamp");
    out.blockTime = new Date(ts * 1000).toISOString();
    out.blockAgeSec = Math.max(0, Math.round(now / 1000 - ts));
    out.blockHash = typeof blk.result?.hash === "string" ? blk.result.hash : null;
    try {
      const fin = await rpcCall(fetchImpl, url, "eth_getBlockByNumber", ["finalized", false], { timeoutMs });
      out.finalizedBlock = hexToInt(fin.result?.number);
      if (out.finalizedBlock != null)
        out.finalizedLagBlocks = Math.max(0, out.headBlock - out.finalizedBlock);
    } catch (e) {
      out.finalizedError = String(e.message).slice(0, 200);
    }
    // Small-range getLogs capability: latest single block, zero-address
    // filter. Public endpoints may rate-limit/reject; that is degraded
    // capability evidence, not a probe failure and not "no logs exist".
    try {
      const headHex = `0x${out.headBlock.toString(16)}`;
      const logs = await rpcCall(fetchImpl, url, "eth_getLogs",
        [{ fromBlock: headHex, toBlock: headHex, address: [ZERO_ADDRESS] }], { timeoutMs });
      out.latenciesMs.getLogs = logs.latencyMs;
      out.getLogs = { status: "ok", rangeBlocks: 1,
        count: Array.isArray(logs.result) ? logs.result.length : null };
      if (!Array.isArray(logs.result))
        out.getLogs = { status: "blocked", rangeBlocks: 1, error: "getLogs non_array_result" };
    } catch (e) {
      out.getLogs = { status: "blocked", rangeBlocks: 1,
        error: String(e.message).slice(0, 200), code: e.code ?? null };
    }
    out.attempts = stats.attempts; out.retries = stats.retries;
    out.status = out.getLogs.status === "ok" && !out.finalizedError ? "ok" : "degraded";
    if (out.status === "degraded")
      out.error = [out.getLogs.error, out.finalizedError].filter(Boolean).join("; ") || null;
    return out;
  } catch (e) {
    out.attempts = stats.attempts; out.retries = stats.retries;
    out.error = String(e?.message || e).slice(0, 300);
    out.errorKind = e?.kind ?? null;
    return out;
  }
}

function wssAttempt(WebSocketImpl, url, timeoutMs) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let ws, settled = false;
    const done = (r) => { if (!settled) { settled = true; clearTimeout(timer);
      try { ws?.close(); } catch { /* ignore */ } resolve(r); } };
    const timer = setTimeout(() =>
      done({ ok: false, error: "wss_timeout", latencyMs: Date.now() - t0 }), timeoutMs);
    try { ws = new WebSocketImpl(url); }
    catch (e) { return done({ ok: false, error: `wss_construct: ${String(e.message).slice(0, 120)}`,
      latencyMs: Date.now() - t0 }); }
    ws.onopen = () => {
      const openMs = Date.now() - t0;
      try { ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })); }
      catch (e) { done({ ok: false, openMs, error: `wss_send: ${String(e.message).slice(0, 120)}`,
        latencyMs: Date.now() - t0 }); }
      ws._openMs = openMs;
    };
    ws.onmessage = (ev) => {
      let json = null;
      try { json = JSON.parse(String(ev.data)); } catch { /* below */ }
      if (json?.error)
        return done({ ok: false, openMs: ws._openMs ?? null,
          error: `wss rpc_error ${json.error.code ?? ""}: ${String(json.error.message || "").slice(0, 140)}`,
          latencyMs: Date.now() - t0 });
      const chainId = hexToInt(json?.result);
      done({ ok: chainId === BNB_CHAIN_ID, openMs: ws._openMs ?? null, chainId,
        ...(chainId === BNB_CHAIN_ID ? {} : { error: `wss chainId ${json?.result}` }),
        latencyMs: Date.now() - t0 });
    };
    ws.onerror = (e) => done({ ok: false, openMs: ws._openMs ?? null,
      error: `wss_error: ${String(e?.message || e?.type || "unknown").slice(0, 140)}`,
      latencyMs: Date.now() - t0 });
  });
}

// Connect, request, disconnect, reconnect, request again. One rate-limited
// attempt does not fail the probe if the reconnect succeeds.
export async function probeWss(url, { webSocketImpl = globalThis.WebSocket,
  timeoutMs = 10000, attempts = 2 } = {}) {
  const out = { host: hostOf(url), status: "blocked", attempts: [], error: null };
  if (typeof webSocketImpl !== "function") {
    out.error = "websocket_impl_unavailable";
    return out;
  }
  for (let i = 0; i < attempts; i++) {
    const r = await wssAttempt(webSocketImpl, url, timeoutMs);
    out.attempts.push(r);
  }
  const okCount = out.attempts.filter((a) => a.ok).length;
  out.status = okCount === attempts ? "ok" : okCount > 0 ? "degraded" : "blocked";
  if (out.status !== "ok")
    out.error = out.attempts.filter((a) => !a.ok).map((a) => a.error).join("; ") || null;
  return out;
}

export async function runChainProbe(repo, { httpsUrl = DEFAULT_HTTPS_URL,
  wssUrl = DEFAULT_WSS_URL, fetchImpl = globalThis.fetch,
  webSocketImpl = globalThis.WebSocket, timeoutMs = 10000, now = Date.now() } = {}) {
  const https = await probeHttps(httpsUrl, { fetchImpl, timeoutMs, now });
  const wss = await probeWss(wssUrl, { webSocketImpl, timeoutMs });
  const status = https.status === "blocked" ? "blocked"
    : (https.status === "ok" && wss.status === "ok") ? "ok" : "degraded";
  const error = [https.error && `https: ${https.error}`,
                 wss.error && `wss: ${wss.error}`].filter(Boolean).join("; ") || null;
  const health = await recordHealth(repo, {
    component: "chain-probe",
    status: status === "blocked" ? "down" : status,
    lastBlock: https.headBlock, lagSeconds: https.blockAgeSec,
    collectLatencyMs: https.latenciesMs.blockNumber ?? null,
    ...(status === "ok" ? {} : { error: error || status }),
    now,
  }).catch((e) => ({ error: String(e.message).slice(0, 200) }));
  let cursor = null, cursorError = null;
  if (https.headBlock != null) {
    try {
      cursor = await advanceCursor(repo, { sourceName: "chain-bnb", chain: "bnb",
        lastBlock: https.headBlock, lastCursor: https.blockHash ?? null, now });
    } catch (e) { cursorError = String(e.message).slice(0, 200); }
  }
  return { status, https, wss, error,
    health: health?.component ? { component: health.component, status: health.status }
                              : health,
    cursor: cursor ? { source_name: cursor.source_name, last_block: cursor.last_block } : null,
    cursorError };
}

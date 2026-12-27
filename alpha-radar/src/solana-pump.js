// T45: Solana Pump.fun new-token collection (gap4, free public RPC).
// Supervisor verified 2026-12-27: https://solana-rpc.publicnode.com
// getHealth ok, getSignaturesForAddress(program) works,
// getTransaction needs maxSupportedTransactionVersion:1.
// Real probe same day: CreateV2 instruction (log "Instruction:
// CreateV2"), discriminator d6904cec5f8b31b4, Borsh strings
// name/symbol/uri + creator pubkey; mint = accounts[0],
// creator also accounts[5]. Classic create discriminator
// b53113931fcab6b2 (Anchor global:create) same arg layout.
// Example real tx 58MrKCD6…ZZzKvU slot 486647157:
// name=Twitter symbol=TWTR mint=46pDBas4…Xpump.
// Collect only, no evaluate/notify, no risk fabrication.
import { ingest } from "./ingest.js";
import { recordHealth, advanceCursor } from "./health.js";

export const PUMP_PROGRAM =
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
export const DEFAULT_SOLANA_RPC_URL =
  "https://solana-rpc.publicnode.com";
export const CREATE_DISCRIMINATORS = {
  d6904cec5f8b31b4: "create_v2",
  b53113931fcab6b2: "create",
};
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Decode(s) {
  if (typeof s !== "string" || !s) return null;
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = n === 0n ? [] : [...Buffer.from(hex, "hex")];
  let lead = 0;
  while (s[lead] === "1") lead++;
  return Buffer.from([...Array(lead).fill(0), ...bytes]);
}
export function base58Encode(buf) {
  if (!buf?.length) return null;
  let n = BigInt(`0x${Buffer.from(buf).toString("hex")}`);
  let out = "";
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n; }
  let lead = 0;
  while (buf[lead] === 0) lead++;
  return "1".repeat(lead) + out;
}
function borshString(data, off) {
  if (off + 4 > data.length) return null;
  const len = data.readUInt32LE(off);
  if (len > 4096 || off + 4 + len > data.length) return null;
  return { value: data.slice(off + 4, off + 4 + len).toString("utf8"),
    next: off + 4 + len };
}
// Parse one Pump create instruction; null = not create/malformed.
// Missing fields stay null, never invented.
export function parsePumpCreateIx(ix, accountKeys) {
  if (!ix || accountKeys?.[ix.programIdIndex] !== PUMP_PROGRAM)
    return null;
  const data = base58Decode(ix.data);
  if (!data || data.length < 8) return null;
  const kind = CREATE_DISCRIMINATORS[data.slice(0, 8).toString("hex")];
  if (!kind) return null;
  let off = 8;
  const fields = {};
  for (const k of ["name", "symbol", "uri"]) {
    const r = borshString(data, off);
    if (!r) return null;
    fields[k] = r.value || null;
    off = r.next;
  }
  const creator = off + 32 <= data.length
    ? base58Encode(data.slice(off, off + 32)) : null;
  const mint = accountKeys[ix.accounts?.[0]] ?? null;
  if (!mint) return null;
  return { kind, mint, creator, ...fields };
}
export function parsePumpCreateTx(tx) {
  const msg = tx?.transaction?.message;
  if (!msg) return [];
  const keys = [...(msg.accountKeys || []),
    ...(tx.meta?.loadedAddresses?.writable || []),
    ...(tx.meta?.loadedAddresses?.readonly || [])];
  const ixs = [...(msg.instructions || []),
    ...(tx.meta?.innerInstructions || []).flatMap((g) => g.instructions || [])];
  return ixs.map((ix) => parsePumpCreateIx(ix, keys)).filter(Boolean);
}

async function rpc(fetchImpl, url, method, params, timeoutMs,
  retries = 2, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  try {
    return await rpcOnce(fetchImpl, url, method, params, timeoutMs);
  } catch (e) {
    if (retries > 0 && /http_429|http_5\d\d|abort|fetch/i
        .test(String(e?.message || e))) {
      await sleep(1000 * (3 - retries));
      return rpc(fetchImpl, url, method, params, timeoutMs,
        retries - 1, sleep);
    }
    throw e;
  }
}
async function rpcOnce(fetchImpl, url, method, params, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: ctrl.signal });
    if (!res.ok) throw new Error(`http_${res.status}`);
    const j = await res.json();
    if (j.error) throw new Error(
      `rpc_${j.error.code ?? "error"}: ${String(j.error.message || "").slice(0, 120)}`);
    return j.result;
  } finally { clearTimeout(timer); }
}

export async function collectSolanaPump(repo, {
  rpcUrl = DEFAULT_SOLANA_RPC_URL, fetchImpl = globalThis.fetch,
  signatureLimit = 25, timeoutMs = 20000, now = Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  maxPages = 10,
} = {}) {
  const limit = Math.min(100, Math.max(1,
    Number(signatureLimit) || 25));
  const host = (() => { try { return new URL(rpcUrl).host; }
    catch { return "invalid-url"; } })();
  const base = { host, program: PUMP_PROGRAM, fetched: 0, kept: 0,
    skippedErr: 0, parseFailed: 0, nonCreate: 0,
    counts: { created: 0, merged: 0, duplicate_raw: 0,
      manual_review: 0, failed: 0 },
    failures: [], sample: [], status: "blocked", error: null,
    cursor: null };
  const cursorRow = await repo.getCursor("solana-pump").catch(() => null);
  const cursorSig = cursorRow?.last_cursor ?? null;
  const pagesCap = Math.min(50, Math.max(1, Number(maxPages) || 10));
  let sigs = [];
  let cursorReached = !cursorSig;
  let pagesFetched = 0;
  try {
    // T45.1: page back with `before` until old cursor is reached,
    // so a failed batch is not pushed out of the newest window.
    let before;
    for (let page = 0; page < (cursorSig ? pagesCap : 1); page++) {
      const opts = { limit, ...(before ? { before } : {}) };
      const batch = await rpc(fetchImpl, rpcUrl,
        "getSignaturesForAddress", [PUMP_PROGRAM, opts],
        timeoutMs, 2, sleep);
      if (!Array.isArray(batch)) throw new Error("bad_shape: signatures");
      pagesFetched++;
      sigs.push(...batch);
      if (cursorSig && batch.some((x) => x.signature === cursorSig)) {
        cursorReached = true; break;
      }
      if (batch.length < limit) { cursorReached = true; break; }
      before = batch[batch.length - 1].signature;
    }
  } catch (e) {
    base.error = String(e?.message || e).slice(0, 300);
    await recordHealth(repo, { component: "collector-solana-pump",
      status: "down", error: base.error, now }).catch(() => null);
    return base;
  }
  const windowExhausted = Boolean(cursorSig) && !cursorReached;
  base.pagesFetched = pagesFetched;
  base.windowExhausted = windowExhausted;
  const fresh = [];
  for (const s of sigs) {
    if (cursorSig && s.signature === cursorSig) break;
    fresh.push(s);
  }
  base.fetched = fresh.length;
  let fetchFailed = 0;
  // Oldest first so cursor ends at newest processed signature.
  for (const s of [...fresh].reverse()) {
    if (s.err) { base.skippedErr++; continue; }
    let tx;
    try {
      tx = await rpc(fetchImpl, rpcUrl, "getTransaction",
        [s.signature, { maxSupportedTransactionVersion: 1,
          encoding: "json" }], timeoutMs, 2, sleep);
      if (!tx) throw new Error("tx_not_found");
    } catch (e) {
      fetchFailed++;
      base.failures.push(`${s.signature.slice(0, 12)} ${
        String(e?.message || e).slice(0, 120)}`);
      continue;
    }
    let creates;
    try { creates = parsePumpCreateTx(tx); }
    catch { creates = null; }
    if (!creates) { base.parseFailed++; continue; }
    if (!creates.length) { base.nonCreate++; continue; }
    for (const c of creates) {
      base.kept++;
      try {
        const r = await ingest(repo, {
          sourceType: "onchain", sourceName: "solana-pump",
          sourceGrade: "A", externalId: s.signature,
          sourceUrl: `https://solscan.io/tx/${s.signature}`,
          chain: "solana", contractAddress: c.mint,
          blockNumber: s.slot ?? tx.slot ?? null,
          blockTime: tx.blockTime
            ? new Date(tx.blockTime * 1000).toISOString() : null,
          sourceTime: tx.blockTime
            ? new Date(tx.blockTime * 1000).toISOString() : null,
          confirmation: "CONFIRMED",
          module: "onchain_radar", eventType: "token_create",
          projectName: c.mint,
          officialUrl: `https://pump.fun/coin/${c.mint}`,
          title: `Pump.fun 新代币创建 name=${c.name ?? "null"} symbol=${c.symbol ?? "null"}`,
          payload: { program: PUMP_PROGRAM, signature: s.signature,
            slot: s.slot ?? tx.slot ?? null, kind: c.kind,
            mint: c.mint, creator: c.creator, name: c.name,
            symbol: c.symbol, uri: c.uri,
            official_url: `https://pump.fun/coin/${c.mint}` },
        });
        base.counts[r.status] = (base.counts[r.status] ?? 0) + 1;
        if (base.sample.length < 3)
          base.sample.push({ mint: c.mint, name: c.name,
            symbol: c.symbol, creator: c.creator,
            signature: s.signature, status: r.status });
      } catch (e) {
        base.counts.failed++;
        base.failures.push(`${s.signature.slice(0, 12)} ${
          String(e?.message || e).slice(0, 120)}`);
      }
    }
  }
  base.status = fetchFailed || base.counts.failed || windowExhausted
    ? "degraded" : "ok";
  base.error = windowExhausted
    ? `window_exhausted cursor_not_reached gap_unrescanned after ${pagesFetched} pages, cursor advanced to newest`
    : fetchFailed
      ? `${fetchFailed} tx fetch failed, cursor not advanced` : null;
  await recordHealth(repo, { component: "collector-solana-pump",
    status: base.status,
    ...(base.status === "ok" ? {} : { error: base.error || base.status }),
    now }).catch(() => null);
  // Cursor only after batch success (parse skips don't block).
  if (!fetchFailed && !base.counts.failed && fresh.length) {
    try {
      const newest = fresh[0];
      const c = await advanceCursor(repo, { sourceName: "solana-pump",
        chain: "solana", lastBlock: newest.slot ?? undefined,
        lastCursor: newest.signature, now });
      base.cursor = { source_name: c.source_name,
        last_block: c.last_block, last_cursor: c.last_cursor };
    } catch (e) { base.cursorError = String(e.message).slice(0, 200); }
  }
  return base;
}

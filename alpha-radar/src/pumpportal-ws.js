// T54: PumpPortal WebSocket new-token relay (free third-party,
// grade B, not official, no full-coverage claim). Node global
// WebSocket, no new dependency. Supervisor verified 2026-12-28
// wss://pumpportal.fun/api/data subscribeNewToken (docs/58).
import { ingest } from "./ingest.js";
import { recordHealth } from "./health.js";

export const PUMPPORTAL_WS_URL = "wss://pumpportal.fun/api/data";
export const PUMPPORTAL_SOURCE = "solana-pumpportal";
export const PUMPPORTAL_COMPONENT = "collector-solana-pumpportal";
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));

// Parse one WS message; null for {}, non-JSON, non-create, bad mint.
export function parsePumpPortalMessage(raw) {
  let msg;
  try {
    msg = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch { return null; }
  if (!msg || typeof msg !== "object") return null;
  if (msg.txType !== "create") return null;
  const mint = typeof msg.mint === "string" ? msg.mint : null;
  if (!mint || !BASE58_RE.test(mint)) return null;
  const str = (v) => typeof v === "string" && v ? v : null;
  const num = (v) => typeof v === "number" && Number.isFinite(v)
    ? v : null;
  const tx = str(msg.tx) || str(msg.signature);
  return {
    mint, txType: "create", tx,
    symbol: str(msg.symbol), name: str(msg.name),
    traderPublicKey: str(msg.traderPublicKey),
    uri: str(msg.uri),
    initialBuy: num(msg.initialBuy),
    marketCapSol: num(msg.marketCapSol),
    solAmount: num(msg.solAmount),
    externalId: tx || mint,
    externalIdBasis: tx ? "tx" : "mint",
  };
}

export async function collectPumpPortal(repo, {
  url = PUMPPORTAL_WS_URL, seconds = 30, limit = 300,
  wsFactory = (u) => new WebSocket(u),
  sleep = sleepDefault, now = () => Date.now(),
  maxReconnects = 5,
} = {}) {
  const deadline = now() + Math.min(600, Math.max(1, seconds)) * 1000;
  const out = { url, seconds, limit, received: 0, kept: 0,
    filtered: 0, reconnectCount: 0, wsErrors: [],
    counts: { created: 0, merged: 0, duplicate_raw: 0,
      manual_review: 0, failed: 0 },
    sample: [], status: "blocked", error: null };
  let attempt = 0;
  while (now() < deadline && out.kept < limit) {
    attempt++;
    try {
      await new Promise((resolve) => {
        let ws;
        try { ws = wsFactory(url); }
        catch (e) {
          out.wsErrors.push(String(e?.message || e).slice(0, 160));
          return resolve();
        }
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          try { ws.close(); } catch { /* ignore */ }
          resolve();
        };
        const timer = setTimeout(done,
          Math.max(0, deadline - now()));
        ws.onopen = () => {
          try {
            ws.send(JSON.stringify(
              { method: "subscribeNewToken" }));
          } catch (e) {
            out.wsErrors.push(String(e?.message || e).slice(0, 160));
            clearTimeout(timer); done();
          }
        };
        ws.onmessage = async (ev) => {
          out.received++;
          const d = parsePumpPortalMessage(
            typeof ev.data === "string" ? ev.data
              : String(ev.data ?? ""));
          if (!d) { out.filtered++; return; }
          if (out.kept >= limit) return;
          out.kept++;
          try {
            const r = await ingest(repo, {
              sourceType: "onchain", sourceName: PUMPPORTAL_SOURCE,
              sourceGrade: "B", externalId: d.externalId,
              sourceUrl: `https://pump.fun/coin/${d.mint}`,
              chain: "solana", contractAddress: d.mint,
              module: "onchain_radar", eventType: "token_create",
              projectName: d.name || d.symbol || d.mint,
              title: `Pump.fun 新代币创建(PumpPortal) ` +
                `name=${d.name ?? ""} symbol=${d.symbol ?? ""}`,
              officialUrl: `https://pump.fun/coin/${d.mint}`,
              payload: { ...d, wsUrl: url,
                relay: "pumpportal-third-party",
                external_id_basis: d.externalIdBasis },
            });
            out.counts[r.status] =
              (out.counts[r.status] ?? 0) + 1;
            if (out.sample.length < 5)
              out.sample.push({ mint: d.mint, symbol: d.symbol,
                txType: d.txType, tx: d.tx, status: r.status });
          } catch (e) {
            out.counts.failed++;
            out.wsErrors.push(
              `ingest ${String(e?.message || e).slice(0, 140)}`);
          }
          if (out.kept >= limit) { clearTimeout(timer); done(); }
        };
        ws.onerror = (e) => {
          out.wsErrors.push(String(
            e?.message || e?.error?.message || "ws_error")
            .slice(0, 160));
        };
        ws.onclose = () => { clearTimeout(timer); done(); };
      });
    } catch (e) {
      out.wsErrors.push(String(e?.message || e).slice(0, 160));
    }
    if (now() >= deadline || out.kept >= limit) break;
    if (attempt > maxReconnects) break;
    out.reconnectCount++;
    await sleep(Math.min(5000, 500 * 2 ** (attempt - 1)));
  }
  out.status = out.kept >= 1 && out.counts.failed === 0
    ? "ok"
    : out.kept >= 1 ? "degraded"
    : out.wsErrors.length ? "down" : "degraded";
  out.error = out.status === "ok" ? null
    : out.kept === 0
      ? `no_create_in_window errors=${out.wsErrors.length}` +
        (out.wsErrors[0] ? ` first=${out.wsErrors[0]}` : "")
      : `failed=${out.counts.failed}`;
  await recordHealth(repo, { component: PUMPPORTAL_COMPONENT,
    status: out.status === "ok" ? "ok"
      : out.status === "down" ? "down" : "degraded",
    ...(out.status === "ok" ? {} : { error: out.error }),
    now: now() }).catch(() => null);
  return out;
}

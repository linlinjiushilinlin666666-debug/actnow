// T19: GoPlus token security check (BSC chainId 56).
// Field semantics verified 2026-12-27 against real responses (USDT +
// four.meme graduated token) and GoPlus docs references (docs/23):
// boolean flags are strings "1"/"0", missing/"" = not obtained (null,
// never safe); buy_tax/sell_tax are fractions (0.05 = 5%).
// Mapping feeds existing classifyRisk (src/scoring.js); no new risk
// vocabulary. No anomaly found != safe: SAFE_INDICATORS_FOUND requires
// >=3 positive indicators AND all core fields present.
import { classifyRisk } from "./scoring.js";

export const GOPLUS_BASE = "https://api.gopluslabs.io/api/v1/token_security";
export const BSC_CHAIN_ID = 56;

const BOOL_FIELDS = [
  "is_honeypot", "cannot_sell_all", "cannot_buy", "selfdestruct",
  "owner_change_balance", "hidden_owner", "is_mintable", "transfer_pausable",
  "is_blacklisted", "is_whitelisted", "is_proxy", "trading_cooldown",
  "personal_slippage_modifiable", "slippage_modifiable",
  "can_take_back_ownership", "anti_whale_modifiable", "is_anti_whale",
  "external_call", "honeypot_with_same_creator", "is_open_source",
  "is_in_dex", "trust_list",
];
const TAX_FIELDS = ["buy_tax", "sell_tax", "transfer_tax"];
// Core fields: if any is unobtained, evidence is insufficient for
// SAFE_INDICATORS_FOUND (danger/warning hits still surface).
const CORE_FIELDS = ["is_honeypot", "cannot_sell_all", "is_mintable",
  "owner_change_balance", "buy_tax", "sell_tax"];
const DANGER_BOOL = ["is_honeypot", "cannot_sell_all", "cannot_buy",
  "selfdestruct", "owner_change_balance"];
const WARNING_BOOL = ["hidden_owner", "is_mintable", "transfer_pausable",
  "is_blacklisted", "is_whitelisted", "is_proxy", "trading_cooldown",
  "personal_slippage_modifiable", "slippage_modifiable",
  "can_take_back_ownership", "anti_whale_modifiable", "is_anti_whale",
  "external_call", "honeypot_with_same_creator"];
export const TAX_DANGER = 0.5;   // >=50% tax: effectively cannot exit
export const TAX_WARNING = 0.1;  // >10% tax

const toBool = (v) => v === "1" || v === 1 ? true
  : v === "0" || v === 0 ? false : null;
const toNum = (v) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// Pure mapping: GoPlus result object -> { flags, riskStatus, ... }
export function mapGoPlusResult(result) {
  const flags = {};
  for (const f of BOOL_FIELDS) flags[f] = toBool(result?.[f]);
  for (const f of TAX_FIELDS) flags[f] = toNum(result?.[f]);
  const missingFields = [...BOOL_FIELDS, ...TAX_FIELDS]
    .filter((f) => flags[f] === null);
  const dangerFlags = DANGER_BOOL.filter((f) => flags[f] === true);
  const warningFlags = WARNING_BOOL.filter((f) => flags[f] === true);
  for (const f of ["buy_tax", "sell_tax"]) {
    if (flags[f] != null && flags[f] >= TAX_DANGER) dangerFlags.push(`${f}_ge_50pct`);
    else if (flags[f] != null && flags[f] > TAX_WARNING) warningFlags.push(`${f}_gt_10pct`);
  }
  if (flags.is_open_source === false) warningFlags.push("not_open_source");
  const positiveIndicators = [];
  if (flags.is_open_source === true) positiveIndicators.push("open_source");
  if (flags.is_in_dex === true) positiveIndicators.push("in_dex");
  if (flags.trust_list === true) positiveIndicators.push("trust_list");
  if (flags.is_honeypot === false) positiveIndicators.push("not_honeypot");
  const coreMissing = CORE_FIELDS.filter((f) => flags[f] === null);
  const evidenceCount = coreMissing.length ? 0
    : [...BOOL_FIELDS, ...TAX_FIELDS].filter((f) => flags[f] !== null).length;
  const riskStatus = classifyRisk({ dangerFlags, warningFlags,
    positiveIndicators, evidenceCount });
  return { flags: { ...flags, dangerFlags, warningFlags, positiveIndicators,
      missingFields, coreMissing },
    riskStatus, dangerFlags, warningFlags, positiveIndicators,
    missingFields, coreMissing };
}

export class GoPlusError extends Error {
  constructor(kind, message) { super(message); this.name = "GoPlusError"; this.kind = kind; }
}

// Fetch one token. Throws GoPlusError on HTTP/business/no-result so
// callers record UNKNOWN/failure, never fake safety.
export async function fetchGoPlus(address, { fetchImpl = globalThis.fetch,
  chainId = BSC_CHAIN_ID, timeoutMs = 20000 } = {}) {
  const addr = String(address || "").toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(addr))
    throw new GoPlusError("bad_address", `bad contract address ${address}`);
  const url = `${GOPLUS_BASE}/${chainId}?contract_addresses=${addr}`;
  let res;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new GoPlusError("fetch_failed", `goplus fetch_failed: ${String(e?.message || e).slice(0, 160)}`);
  }
  let json = null;
  try { json = await res.json(); } catch { /* below */ }
  if (!res.ok)
    throw new GoPlusError("http", `goplus http_${res.status}` +
      (json?.message ? `: ${String(json.message).slice(0, 120)}` : ""));
  if (!json || json.code !== 1)
    throw new GoPlusError("business",
      `goplus code ${json?.code ?? "null"} message ${json?.message ?? "null"}`);
  const result = json.result?.[addr];
  if (!result || typeof result !== "object")
    throw new GoPlusError("no_result", `goplus no result for ${addr} (not indexed?)`);
  return { address: addr, evidence: { code: json.code, message: json.message,
    result: { [addr]: result } }, result };
}

// Check candidates [{eventId, contractAddress}] and optionally write
// risk_checks. Idempotent per (event, checker='goplus'): existing row
// skips insert. API failure writes nothing and reports UNKNOWN.
export const BATCH_KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;

// T25: explicit batch recheck. batchKey=null keeps legacy behavior
// (one goplus row per event). With batchKey, idempotency is per
// event+checker+batchKey (stored in flags.batchKey, no new column);
// a different batch appends a new row, old rows are never overwritten.
export async function runSecurityChecks(repo, candidates, {
  fetchImpl = globalThis.fetch, write = false, now = Date.now(),
  batchKey = null,
} = {}) {
  if (batchKey != null && !BATCH_KEY_RE.test(batchKey))
    throw new Error(`bad_batch_key: ${String(batchKey).slice(0, 60)}`);
  const out = [];
  for (const c of candidates) {
    const address = String(c.contractAddress || "").toLowerCase();
    if (write && c.eventId != null) {
      const existing = await repo.listRiskChecks(c.eventId);
      const dup = (existing || []).find((x) => x.checker === "goplus" &&
        (batchKey == null || x.flags?.batchKey === batchKey));
      if (dup) { out.push({ eventId: c.eventId, address, status: "duplicate",
        batchKey, riskStatus: dup.risk_status, riskCheckId: dup.id }); continue; }
    }
    let fetched;
    try {
      fetched = await fetchGoPlus(address, { fetchImpl });
    } catch (e) {
      out.push({ eventId: c.eventId ?? null, address, status: "failed",
        batchKey, riskStatus: "UNKNOWN",
        error: String(e.message).slice(0, 200) });
      continue;
    }
    const mapped = mapGoPlusResult(fetched.result);
    const entry = { eventId: c.eventId ?? null, address, status: "checked",
      batchKey,
      riskStatus: mapped.riskStatus, dangerFlags: mapped.dangerFlags,
      warningFlags: mapped.warningFlags, missingFields: mapped.missingFields,
      tokenName: fetched.result.token_name ?? null,
      tokenSymbol: fetched.result.token_symbol ?? null };
    if (write) {
      if (c.eventId == null) {
        entry.status = "blocked_no_event_id";
        entry.error = "risk_checks requires event_id or contract_id (schema check)";
      } else {
        const row = await repo.addRiskCheck({ event_id: c.eventId,
          contract_id: null, checker: "goplus",
          risk_status: mapped.riskStatus,
          flags: batchKey == null ? mapped.flags
            : { ...mapped.flags, batchKey },
          evidence: fetched.evidence,
          checked_at: new Date(now).toISOString() });
        entry.riskCheckId = row.id;
        entry.status = "written";
      }
    }
    out.push(entry);
  }
  return out;
}

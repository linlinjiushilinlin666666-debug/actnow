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
// T46 multi-chain GoPlus chainIds.
export const GOPLUS_CHAIN_IDS = { bnb: 56, base: 8453, eth: 1 };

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


// T36 concentration mapping (gap 12 second half). Traps from real
// samples: owner_percent can be 0.406112 or even 100 while
// owner_address is the zero address (renounced) — never alarm on
// that; holder_count=0 for USDT/new tokens is unreliable — top10
// comes only from the holders array, locked entries excluded
// (CAKE 94.09% sits in an is_locked burn address).
const ZERO_ADDR = "0x0000000000000000000000000000000000000000";
const normAddr = (v) => {
  const a = typeof v === "string" ? v.trim().toLowerCase() : "";
  return /^0x[0-9a-f]{40}$/.test(a) ? a : null;
};
const frac = (v) => { // valid 0..1 fraction or null
  const n = toNum(v);
  return n != null && n >= 0 && n <= 1 ? n : null;
};
export function mapConcentration(result) {
  const ownerAddress = normAddr(result?.owner_address);
  const creatorAddress = normAddr(result?.creator_address);
  const ownerApplicable = !!ownerAddress && ownerAddress !== ZERO_ADDR;
  const creatorApplicable = !!creatorAddress && creatorAddress !== ZERO_ADDR;
  const holders = Array.isArray(result?.holders) ? result.holders : null;
  let top10UnlockedPercent = null;
  if (holders && holders.length) {
    const percents = holders
      .filter((h) => !(h?.is_locked === 1 || h?.is_locked === "1" ||
        h?.is_locked === true))
      .map((h) => frac(h?.percent))
      .filter((n) => n != null)
      .sort((a, b) => b - a);
    if (percents.length)
      top10UnlockedPercent = percents.slice(0, 10)
        .reduce((sum, n) => sum + n, 0);
  }
  const lpHolders = Array.isArray(result?.lp_holders)
    ? result.lp_holders : null;
  let lpLockedPercent = null;
  if (lpHolders && lpHolders.length) {
    const locked = lpHolders
      .filter((h) => h?.is_locked === 1 || h?.is_locked === "1" ||
        h?.is_locked === true)
      .map((h) => frac(h?.percent)).filter((n) => n != null);
    if (locked.length || lpHolders.some((h) => frac(h?.percent) != null))
      lpLockedPercent = locked.reduce((sum, n) => sum + n, 0);
  }
  return {
    ownerAddress, ownerApplicable,
    ownerPercent: ownerApplicable ? frac(result?.owner_percent) : null,
    rawOwnerPercent: toNum(result?.owner_percent),
    creatorAddress, creatorApplicable,
    creatorPercent: creatorApplicable ? frac(result?.creator_percent) : null,
    rawCreatorPercent: toNum(result?.creator_percent),
    top10UnlockedPercent,
    holdersAvailable: !!(holders && holders.length),
    lpLockedPercent,
  };
}
export const CONCENTRATION_THRESHOLDS = { owner: 0.10, creator: 0.10,
  top10Unlocked: 0.80 };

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
  const concentration = mapConcentration(result);
  if (concentration.ownerPercent != null &&
      concentration.ownerPercent > CONCENTRATION_THRESHOLDS.owner)
    warningFlags.push("owner_holds_gt_10pct");
  if (concentration.creatorPercent != null &&
      concentration.creatorPercent > CONCENTRATION_THRESHOLDS.creator)
    warningFlags.push("creator_holds_gt_10pct");
  if (concentration.top10UnlockedPercent != null &&
      concentration.top10UnlockedPercent > CONCENTRATION_THRESHOLDS.top10Unlocked)
    warningFlags.push("top10_unlocked_gt_80pct");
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
  return { flags: { ...flags, concentration, dangerFlags, warningFlags,
      positiveIndicators, missingFields, coreMissing },
    concentration,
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
    const chain = String(c.chain || "bnb").toLowerCase();
    const chainId = GOPLUS_CHAIN_IDS[chain];
    const address = String(c.contractAddress || "").toLowerCase();
    if (!chainId) {
      out.push({ eventId: c.eventId ?? null, address, chain,
        status: "unsupported_chain", batchKey,
        error: `unsupported_chain: ${chain}` });
      continue;
    }
    if (write && c.eventId != null) {
      const existing = await repo.listRiskChecks(c.eventId);
      const dup = (existing || []).find((x) => x.checker === "goplus" &&
        (batchKey == null || x.flags?.batchKey === batchKey));
      if (dup) { out.push({ eventId: c.eventId, address, chain, chainId, status: "duplicate",
        batchKey, riskStatus: dup.risk_status, riskCheckId: dup.id }); continue; }
    }
    let fetched;
    try {
      fetched = await fetchGoPlus(address, { fetchImpl, chainId });
    } catch (e) {
      out.push({ eventId: c.eventId ?? null, address, chain, chainId, status: "failed",
        batchKey, riskStatus: "UNKNOWN",
        error: String(e.message).slice(0, 200) });
      continue;
    }
    const mapped = mapGoPlusResult(fetched.result);
    const entry = { eventId: c.eventId ?? null, address, chain, chainId,
      status: "checked", batchKey,
      riskStatus: mapped.riskStatus, dangerFlags: mapped.dangerFlags,
      warningFlags: mapped.warningFlags, missingFields: mapped.missingFields,
      concentration: mapped.concentration,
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
          flags: { ...mapped.flags, chain, chainId,
            ...(batchKey == null ? {} : { batchKey }) },
          evidence: { ...fetched.evidence, chain, chainId },
          checked_at: new Date(now).toISOString() });
        entry.riskCheckId = row.id;
        entry.status = "written";
      }
    }
    out.push(entry);
  }
  return out;
}

// T02: structured logging + error taxonomy skeleton. Pure, no network/DB.
// Secrets are redacted by key name; BLOCKED is distinct from FAIL so a
// missing dependency/key is never reported as "no news" or success.
export const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_KEY = /(key|token|secret|password|authorization|cookie)/i;
export function redactValue(key, value) {
  if (SECRET_KEY.test(key)) return "***";
  if (Array.isArray(value)) return value.map((v) => redactValue(key, v));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactValue(k, v)]));
  return value;
}
export function logLine(level, event, fields = {}, now = new Date()) {
  if (!(level in LEVELS)) throw new TypeError(`unknown log level: ${level}`);
  if (!event || typeof event !== "string") throw new TypeError("event required");
  return JSON.stringify({ ts: now.toISOString(), level, event, ...redactValue("", fields) });
}
export class BlockedError extends Error {
  constructor(reason, detail = {}) { super(reason); this.name = "BlockedError"; this.status = "BLOCKED"; this.detail = redactValue("", detail); }
}
export function classifyError(err) {
  if (err instanceof BlockedError) return { status: "BLOCKED", reason: err.message };
  if (err && (err.code === "ENOTFOUND" || err.code === "ECONNREFUSED" || err.code === "ETIMEDOUT"))
    return { status: "BLOCKED", reason: `network:${err.code}` };
  if (err && err.status === 429) return { status: "BLOCKED", reason: "rate_limited" };
  return { status: "FAIL", reason: String(err?.message || err || "unknown") };
}
// Deterministic exponential backoff (ms), capped; jitter injected for tests.
export function backoffMs(attempt, { base = 1000, cap = 60000, jitter = 0 } = {}) {
  if (!Number.isInteger(attempt) || attempt < 0) throw new TypeError("attempt >= 0 integer");
  return Math.min(cap, base * 2 ** attempt) + jitter;
}

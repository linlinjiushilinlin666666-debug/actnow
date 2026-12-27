// T01: configuration loading/validation. Pure, no network, never echoes secret values.
// Missing/placeholder config => BLOCKED entries, never silently treated as ready.
export const CONFIG_SPEC = [
  { key: "DATABASE_URL", required: true, secret: true },
  { key: "SUPABASE_URL", required: true, secret: false },
  { key: "SUPABASE_SERVICE_ROLE_KEY", required: true, secret: true },
  { key: "ALPHA_RADAR_SCHEMA", required: false, secret: false, fallback: "alpha_radar" },
  { key: "BNB_RPC_WSS", required: true, secret: false },
  { key: "BNB_RPC_HTTPS", required: true, secret: false },
  { key: "BASE_RPC_HTTPS", required: false, secret: false },
  { key: "ETH_RPC_HTTPS", required: false, secret: false },
  { key: "SOLANA_RPC_URL", required: false, secret: false },
  { key: "SOLANA_SIGNATURE_LIMIT", required: false, secret: false },
  { key: "SOLANA_MAX_PAGES", required: false, secret: false },
  { key: "GITHUB_TOKEN", required: false, secret: true },
  { key: "GOPLUS_API_KEY", required: false, secret: true },
  { key: "DASHSCOPE_API_KEY", required: false, secret: true },
  { key: "TELEGRAM_BOT_TOKEN", required: false, secret: true },
  { key: "TELEGRAM_CHAT_ID", required: false, secret: false },
  { key: "TELEGRAM_ALERT_CHAT_ID", required: false, secret: false },
  { key: "WXPUSHER_SPT", required: false, secret: true },
  { key: "NTFY_TOPIC", required: false, secret: true },
  { key: "N8N_CALLBACK_SECRET", required: false, secret: true },
  { key: "REDIS_URL", required: false, secret: true },
];
const PLACEHOLDER = /<[^>]+>|^(changeme|todo|xxx+)$/i;
export function loadConfig(env = {}) {
  const values = {}, blocked = [], missingOptional = [];
  for (const spec of CONFIG_SPEC) {
    const raw = typeof env[spec.key] === "string" ? env[spec.key].trim() : "";
    if (!raw || PLACEHOLDER.test(raw)) {
      if (spec.fallback) values[spec.key] = spec.fallback;
      else if (spec.required) blocked.push({ key: spec.key, reason: raw ? "placeholder" : "missing" });
      else missingOptional.push(spec.key);
      continue;
    }
    if ((spec.key.endsWith("_WSS") && !raw.startsWith("wss://")) ||
        (["BNB_RPC_HTTPS", "BASE_RPC_HTTPS", "ETH_RPC_HTTPS", "SOLANA_RPC_URL"]
          .includes(spec.key) && !raw.startsWith("https://")) ||
        (spec.key === "SUPABASE_URL" && !raw.startsWith("https://"))) {
      blocked.push({ key: spec.key, reason: "invalid_format" }); continue;
    }
    values[spec.key] = raw;
  }
  return { values, blocked, missingOptional, ready: blocked.length === 0 };
}
export function redactConfig(cfg) {
  const out = {};
  for (const spec of CONFIG_SPEC)
    out[spec.key] = cfg.values[spec.key] ? (spec.secret ? "***" : cfg.values[spec.key]) : null;
  return out;
}

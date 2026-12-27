// T21 notification dispatch.
// Default dry-run: build redacted request summaries for a sample
// payload + list queued rows if DB env present. No network sends,
// no state changes, no secret echo.
// --run: real send via env senders; channels without credentials are
// NOT registered, their rows stay queued (blocked_no_sender), never
// marked failed/sent. Missing DB env -> BLOCKED, nothing changes.
import { loadConfig, redactConfig } from "../src/config.js";
import { createPostgrestRepository } from "../src/repository.js";
import { dispatchNotifications } from "../src/notify.js";
import { createSenders, formatMessage, buildTelegramRequest,
  buildWxPusherRequest, buildNtfyRequest,
  summarizeRequest } from "../src/senders.js";

const run = process.argv.includes("--run");
const cfg = loadConfig(process.env);
const env = { TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,
  TELEGRAM_ALERT_CHAT_ID: process.env.TELEGRAM_ALERT_CHAT_ID,
  WXPUSHER_SPT: process.env.WXPUSHER_SPT,
  NTFY_TOPIC: process.env.NTFY_TOPIC };
const { senders, missing, transports } = createSenders(env);
const dbMissing = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
  .filter((k) => !cfg.values[k]);

if (!run) {
  const sample = { title: "[dry-run sample] Alpha Radar 通知契约验证",
    priority: "A", state: "WATCHING",
    disclaimer: "情报提醒，不构成投资建议；参与前人工核查官方原文与合约。" };
  const text = formatMessage(sample);
  const summaries = [
    summarizeRequest("telegram", buildTelegramRequest(
      { token: env.TELEGRAM_BOT_TOKEN || "<missing>", chatId: "<chat>", text })),
    summarizeRequest("wxpusher", buildWxPusherRequest(
      { spt: env.WXPUSHER_SPT || "<missing>", text, summary: sample.title })),
    ...(env.NTFY_TOPIC ? [summarizeRequest("ntfy", buildNtfyRequest(
      { topic: env.NTFY_TOPIC, text, payload: sample }))] : []),
  ];
  let queued = null;
  if (!dbMissing.length) {
    const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
      serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
      schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
    const rows = await repo.listQueuedNotifications(50);
    queued = (rows || []).map((r) => ({ id: r.id, channel: r.channel,
      title: r.payload?.title ?? null }));
  }
  console.log(JSON.stringify({ mode: "dry-run", status: "PASS",
    note: "request summaries only; no network send, no state change, secrets redacted",
    missingCredentials: missing, transports, dbMissing, summaries, queued }, null, 2));
  process.exit(0);
}

if (dbMissing.length) {
  console.log(JSON.stringify({ mode: "run", status: "BLOCKED",
    missing: dbMissing, config: redactConfig(cfg),
    note: "no send, no state change without DB env" }, null, 2));
  process.exit(0);
}
const repo = createPostgrestRepository({ url: cfg.values.SUPABASE_URL,
  serviceRoleKey: cfg.values.SUPABASE_SERVICE_ROLE_KEY,
  schema: cfg.values.ALPHA_RADAR_SCHEMA || "alpha_radar" });
// Only register channels with full credentials; others stay queued.
const active = {};
for (const ch of ["telegram", "wxpusher"])
  if (!missing[ch].length) active[ch] = senders[ch];
const result = await dispatchNotifications(repo, { senders: active, limit: 500 });
console.log(JSON.stringify({ mode: "run",
  status: Object.keys(active).length ? "PASS" : "BLOCKED",
  missingCredentials: missing, transports,
  activeChannels: Object.keys(active),
  note: Object.keys(active).length
    ? "sent/failed written per row; uncredentialed channels stay queued"
    : "no channel credentialed; nothing sent, rows unchanged",
  result }, null, 2));
process.exit(0);

// T21: env-driven notification senders (contract + dry-run).
// Telegram: POST https://api.telegram.org/bot<token>/sendMessage
//   JSON {chat_id, text} plain text (official Bot API).
// WxPusher: WXPUSHER_SPT is the simple-push token, verified against
//   existing ActNow production code (launchpad/src/notify.js,
//   functions/api/market-scan.js): POST
//   https://wxpusher.zjiecode.com/api/send/message/simple-push
//   JSON {spt, content, summary, contentType:2}, success code=1000.
//   It is NOT a Server酱 SendKey and NOT an appToken/uid pair.
// Request construction is separate from HTTP execution; dry-run only
// builds a redacted summary and never touches the network or echoes
// secrets. Missing credentials -> BLOCKED listing variable names.
// Failure (http/business/timeout) throws SenderError; dispatch marks
// the row failed, never fake-sent.

export class SenderError extends Error {
  constructor(kind, message) {
    super(message); this.name = "SenderError"; this.kind = kind;
    // kind: missing_credentials | http | business | timeout | fetch_failed
  }
}

const escHtml = (s) => String(s ?? "").replace(/&/g, "&amp;")
  .replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Plain-text message from notification payload (no hype, no promises;
// payload already built by notify.buildPayload).
export function formatMessage(payload = {}) {
  const lines = [`[Alpha Radar ${payload.priority ?? "?"}] ${payload.title ?? ""}`];
  if (payload.state) lines.push(`状态: ${payload.state}`);
  if (payload.contractAddress) lines.push(`合约: ${payload.contractAddress}`);
  if (payload.credibilityScore != null || payload.valueScore != null)
    lines.push(`可信度/价值分: ${payload.credibilityScore ?? "-"} / ${payload.valueScore ?? "-"}`);
  if (payload.riskStatus) lines.push(`风险: ${payload.riskStatus}`);
  if (payload.deadlineAt) lines.push(`截止: ${payload.deadlineAt}`);
  if (payload.officialUrl) lines.push(`官方: ${payload.officialUrl}`);
  if (payload.disclaimer) lines.push(payload.disclaimer);
  return lines.join("\n");
}

// --- request construction (pure, secret-bearing; never log as-is) ---
export function buildTelegramRequest({ token, chatId, text }) {
  return { url: `https://api.telegram.org/bot${token}/sendMessage`,
    method: "POST", headers: { "content-type": "application/json" },
    body: { chat_id: chatId, text } };
}
// T43: ntfy free fallback (no signup/paid; supervisor verified cloud
// POST https://ntfy.sh JSON publish 200 on 2026-12-27). Topic is a
// secret: never logged/echoed, summaries show redacted only.
export function buildNtfyRequest({ topic, text, payload = {} }) {
  const priority = { S: 4, A: 3, B: 2, C: 1 }[payload.priority] ?? 3;
  return { url: "https://ntfy.sh", method: "POST",
    headers: { "content-type": "application/json" },
    body: { topic,
      title: `Alpha Radar ${payload.priority ?? ""} ${payload.title ?? ""}`
        .trim().slice(0, 120),
      message: text, priority, tags: ["satellite"] } };
}
export function buildWxPusherRequest({ spt, text, summary }) {
  return { url: "https://wxpusher.zjiecode.com/api/send/message/simple-push",
    method: "POST", headers: { "content-type": "application/json" },
    body: { spt, content: `<p>${escHtml(text).replace(/\n/g, "<br/>")}</p>`,
      summary: String(summary || text).slice(0, 100), contentType: 2 } };
}

// Redacted summary safe to print: host/path shape only, no secrets.
export function summarizeRequest(channel, req) {
  const u = new URL(req.url);
  const path = channel === "telegram" ? "/bot<redacted>/sendMessage" : u.pathname;
  const bodyKeys = Object.keys(req.body).map((k) =>
    k === "spt" || k === "topic" ? `${k}:<redacted>` : k);
  return { channel, method: req.method, url: `${u.origin}${path}`,
    bodyKeys, textPreview: String(req.body.text ??
      req.body.summary ?? req.body.message ?? "").slice(0, 120) };
}

async function execute(req, { fetchImpl, timeoutMs, channel }) {
  // Explicit AbortController + ref'd setTimeout: AbortSignal.timeout's
  // timer is unref'd, so with a mock/hanging fetch the event loop can
  // drain before it fires and the promise never settles (T21 fix).
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeoutMs);
  let res;
  try {
    res = await fetchImpl(req.url, { method: req.method, headers: req.headers,
      body: JSON.stringify(req.body), signal: ctrl.signal });
  } catch (e) {
    const timeout = timedOut || e?.name === "TimeoutError" || e?.name === "AbortError";
    throw new SenderError(timeout ? "timeout" : "fetch_failed",
      `${channel} ${timeout ? "timeout" : "fetch_failed"}: ${String(e?.message || e).slice(0, 140)}`);
  } finally { clearTimeout(timer); }
  let json = null;
  try { json = await res.json(); } catch { /* below */ }
  if (!res.ok)
    throw new SenderError("http", `${channel} http_${res.status}` +
      (json?.description || json?.msg
        ? `: ${String(json.description || json.msg).slice(0, 120)}` : ""));
  const ok = channel === "telegram" ? json?.ok === true
    : channel === "ntfy" ? Boolean(json?.id)
    : json?.code === 1000;
  if (!ok)
    throw new SenderError("business",
      `${channel} business_error code=${json?.code ?? json?.error_code ?? "null"} ` +
      `${String(json?.description || json?.msg || "").slice(0, 120)}`);
  return { ok: true, channel };
}

// Build senders from env values. Returns { senders, missing, dryRunPlan }
// senders match notify.dispatchNotifications injection shape:
//   async (payload, row) => void (throw on failure)
// With dryRun=true, senders only record summaries, never fetch.
export function createSenders(env = {}, { fetchImpl = globalThis.fetch,
  timeoutMs = 15000, dryRun = false, onDryRun = null } = {}) {
  const missing = { telegram: [], wxpusher: [] };
  if (!env.TELEGRAM_BOT_TOKEN) missing.telegram.push("TELEGRAM_BOT_TOKEN");
  if (!env.TELEGRAM_CHAT_ID && !env.TELEGRAM_ALERT_CHAT_ID)
    missing.telegram.push("TELEGRAM_CHAT_ID");
  if (!env.WXPUSHER_SPT) missing.wxpusher.push("WXPUSHER_SPT");
  const chatId = env.TELEGRAM_ALERT_CHAT_ID || env.TELEGRAM_CHAT_ID;
  // T43: ntfy fallback transport per uncredentialed channel; real
  // credentials always win. No channel constraint/DDL change: rows
  // keep channel telegram/wxpusher, transport is internal.
  const transports = { telegram: "credential", wxpusher: "credential" };
  const credentialMissing = { telegram: [...missing.telegram],
    wxpusher: [...missing.wxpusher] };
  if (env.NTFY_TOPIC) {
    for (const ch of ["telegram", "wxpusher"])
      if (missing[ch].length) {
        transports[ch] = "ntfy-fallback";
        missing[ch] = [];
      }
  }
  const ntfySent = new Set();

  const make = (channel, build) => async (payload, row) => {
    if (missing[channel].length)
      throw new SenderError("missing_credentials",
        `${channel} BLOCKED missing ${missing[channel].join(",")}`);
    const text = formatMessage(payload);
    if (transports[channel] === "ntfy-fallback") {
      // Dual fallback dedup: same payload via both channels sends
      // ntfy once; second returns ok (row still marked sent).
      const key = `${row?.event_id ?? ""}:${JSON.stringify(payload)}`;
      if (ntfySent.has(key)) return { ok: true, channel: "ntfy",
        deduped: true };
      const req = buildNtfyRequest({ topic: env.NTFY_TOPIC, text, payload });
      if (dryRun) {
        const summary = summarizeRequest("ntfy", req);
        onDryRun?.(summary);
        ntfySent.add(key);
        return { dryRun: true, summary };
      }
      const r = await execute(req, { fetchImpl, timeoutMs, channel: "ntfy" });
      ntfySent.add(key);
      return r;
    }
    const req = build(text, payload);
    if (dryRun) {
      const summary = summarizeRequest(channel, req);
      onDryRun?.(summary);
      return { dryRun: true, summary };
    }
    return execute(req, { fetchImpl, timeoutMs, channel });
  };

  return {
    missing, transports, credentialMissing,
    senders: {
      telegram: make("telegram", (text) =>
        buildTelegramRequest({ token: env.TELEGRAM_BOT_TOKEN, chatId, text })),
      wxpusher: make("wxpusher", (text, payload) =>
        buildWxPusherRequest({ spt: env.WXPUSHER_SPT, text,
          summary: `Alpha Radar ${payload.priority ?? ""} ${payload.title ?? ""}` })),
      // site channel: in-app only, no external send; dispatch leaves
      // it blocked_no_sender by design (no sender registered).
    },
  };
}

// Smoke cleanup: queued rows whose payload title starts with a known
// smoke marker - "[T07 SMOKE]" (notify-smoke.mjs) or "T10 Smoke"
// (pipeline-smoke.mjs, found in real DB T21: ids 13/14). Exact known
// prefixes only, never generalized, so normal notifications whose
// title merely contains "Smoke" are not touched.
// notifications.status check allows 'suppressed'
// (0001_init.sql: queued|sent|failed|suppressed) - verified T21.
export const NOTIFICATION_STATUSES = ["queued", "sent", "failed", "suppressed"];
export const SMOKE_TITLE_PREFIXES = ["[T07 SMOKE]", "T10 Smoke"];
export function isSmokeNotification(row) {
  if (row?.status !== "queued") return false;
  const title = String(row?.payload?.title ?? "");
  return SMOKE_TITLE_PREFIXES.some((prefix) => title.startsWith(prefix));
}
export async function suppressSmokeNotifications(repo, { write = false,
  limit = 200 } = {}) {
  if (!NOTIFICATION_STATUSES.includes("suppressed"))
    return { status: "BLOCKED", reason: "suppressed_not_in_status_check",
      matched: [], updated: 0 };
  const queued = await repo.listQueuedNotifications(limit);
  const matched = (queued || []).filter(isSmokeNotification);
  let updated = 0;
  if (write) {
    for (const row of matched) {
      await repo.updateNotification(row.id,
        { status: "suppressed", error: "smoke_suppressed" });
      updated++;
    }
  }
  return { status: write ? "PASS" : "DRY_RUN",
    matched: matched.map((r) => ({ id: r.id, channel: r.channel,
      eventId: r.event_id, title: r.payload?.title ?? null })),
    updated };
}

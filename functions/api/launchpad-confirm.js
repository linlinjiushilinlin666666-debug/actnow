// 打新调度 V1 阶段2 · 确认页 POST 骨架（/confirm?token=... 的提交端）
// 令牌只存 hash、原子消费、Freshness Check 分流的纯逻辑在 launchpad/src/orchestration.js。
// 数据库未就位前如实返回 503 db_not_configured，不假装已确认；接口带限流。
import { readDbConfig } from "../../launchpad/src/db.js";
import { createRateLimiter } from "../../launchpad/src/orchestration.js";

const limiter = createRateLimiter({ limit: 30, windowMs: 60 * 1000 });

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (!limiter.allow(ip).allowed) return json({ ok: false, error: "rate_limited" }, 429);
  let body = null;
  try { body = await request.json(); } catch { /* 非 JSON 按格式错误处理 */ }
  const token = body && typeof body.token === "string" ? body.token : "";
  const choice = body && body.choice;
  if (token.length < 16) return json({ ok: false, error: "invalid_token_format" }, 400);
  if (!["participate", "watch", "reject"].includes(choice)) return json({ ok: false, error: "invalid_choice" }, 400);
  const db = readDbConfig(env || {});
  if (!db.configured) {
    return json({ ok: false, error: "db_not_configured", missing: db.missing,
      note: "Supabase 连接串就位后接入 consume_action_token + Freshness Check" }, 503);
  }
  return json({ ok: false, error: "confirm_not_wired",
    note: "Supabase REST 执行器已接线（consume_action_token RPC 在 launchpad/src/supabase-rest.js），但确认流的 Freshness Check 分流尚未接入，未消费任何令牌" }, 503);
}

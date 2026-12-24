// Agent 任务队列共享库：豆包投递 → 队列 → Muse 领单执行 → 结果回写。
// 存储复用 kvdb.io 同 bucket（与已推新闻历史同一 bucket，不同 key），不新绑 Cloudflare KV。
const KV_URL = "https://kvdb.io/ECbA2cUeQ6NNwHRrKN7ezo/agent-tasks-v1";
const TTL_SEC = 30 * 24 * 3600;
export const STATUSES = ["pending", "in_progress", "done", "failed", "pending_approval"];

async function kvdbGet() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    return await fetch(KV_URL + "?t=" + Date.now() + Math.random().toString(36).slice(2),
      { signal: ctrl.signal,
        headers: { "User-Agent": "Mozilla/5.0 ActNow", "Cache-Control": "no-cache" } });
  } finally { clearTimeout(timer); }
}
// 三路重试写入（沿用 market-scan 2026-12-22 根因修复口径）
async function kvdbPut(body) {
  const variants = [
    { name: "ttl", url: KV_URL + "?ttl=" + TTL_SEC,
      init: { headers: { "User-Agent": "Mozilla/5.0 ActNow", "Cache-Control": "no-cache" } } },
    { name: "plain", url: KV_URL, init: { headers: { "User-Agent": "Mozilla/5.0 ActNow" } } },
    { name: "minimal", url: KV_URL + "?ttl=" + TTL_SEC, init: {} },
  ];
  const attempts = [];
  for (const v of variants) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const r = await fetch(v.url, { method: "PUT", body, signal: ctrl.signal, ...v.init });
      attempts.push(v.name + ":" + r.status);
      if (r.ok) return { ok: true, attempts };
    } catch (e) { attempts.push(v.name + ":" + (e && e.name === "AbortError" ? "timeout" : "fetch-error")); }
    finally { clearTimeout(timer); }
  }
  return { ok: false, attempts };
}

export async function readTasks() {
  // 读失败抛错（不静默返回空表，避免覆盖已有任务）。
  // 429 限流时不立即连打 3 次放大限流：只打 1 次，等下一轮定时领单再试；
  // 其它瞬时错误最多重试 2 次，间隔 600ms。
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await kvdbGet();
      if (r.status === 404) return {};
      if (r.status === 429) throw new Error("kvdb-http-429-rate-limited");
      if (!r.ok) throw new Error("kvdb-http-" + r.status);
      const d = JSON.parse(await r.text());
      return (d && typeof d === "object" && !Array.isArray(d)) ? d : {};
    } catch (e) {
      lastErr = e;
      if (String(e && e.message).includes("429")) break;
      if (i < 2) await new Promise((res) => setTimeout(res, 600));
    }
  }
  throw new Error("kvdb-read-failed:" + String(lastErr && lastErr.message || lastErr));
}
export async function writeTasks(map) {
  // 封顶 500 条：优先保留未完成，其次最近更新
  const entries = Object.values(map).sort((a, b) =>
    String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  const kept = {};
  for (const t of entries.slice(0, 500)) kept[t.id] = t;
  const w = await kvdbPut(JSON.stringify(kept));
  if (!w.ok) throw new Error("kvdb-put-failed:" + w.attempts.join(","));
  return kept;
}
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
  "access-control-max-age": "86400"
};
export function preflight() {
  return new Response(null, { status: 204, headers: { ...CORS_HEADERS } });
}
export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS_HEADERS } });
}
// 鉴权范围：AGENT_TASK_TOKEN 只校验 POST /api/agent-tasks 投递端；claim/result/GET 不校验（领单方 Muse 定时任务不持有 token）。环境变量未设置时投递端先放行
export function checkAuth(context) {
  const token = context.env && context.env.AGENT_TASK_TOKEN;
  if (!token) return null;
  const auth = context.request.headers.get("authorization") || "";
  if (auth === "Bearer " + token) return null;
  return json({ ok: false, error: "unauthorized" }, 401);
}
export function nowIso() { return new Date().toISOString(); }
export function newId() {
  return "task-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

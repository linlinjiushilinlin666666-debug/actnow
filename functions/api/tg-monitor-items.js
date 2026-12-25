// TG 群聊线索只读端点：复用邮箱线索的口令/HMAC/缓存体系，签名串前缀 tgmon: 独立。
// 未通过/未配置口令/缺桶/不可读：只返回空态，不泄露线索条数与内容。
// 环境变量（Cloudflare Pages Secrets）：MAIL_ACCESS_PASS（与邮箱线索共用）、
// TG_MONITOR_BUCKET（优先）或 QQMAIL_KVDB_BUCKET（回退）。
// 线索统一标「TG 群聊 · 待核实」，不喊单、不给目标价；30 秒短缓存防 kvdb 429。

const KEYS = { items: "tg-monitor-items-v1", status: "tg-monitor-status-v1" };
const TOKEN_TTL_MS = 2 * 3600e3;
let cache = { at: 0, payload: null };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
const unavailable = () => json({ ok: false, state: "unavailable", message: "TG 群聊线索暂不可用", items: [] });
const needPass = () => json({ ok: false, state: "locked", message: "需口令解锁", items: [] }, 401);

async function sha256Bytes(s) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}
// 恒定时间比对：先各自哈希到等长，再逐字节异或累加。
async function constantTimeEqual(a, b) {
  const [ha, hb] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha[i] ^ hb[i];
  return diff === 0;
}

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function hmac(pass, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg))));
}
async function issueToken(pass) {
  const exp = String(Date.now() + TOKEN_TTL_MS);
  return `${exp}.${await hmac(pass, "tgmon:" + exp)}`;
}
async function verifyToken(pass, token) {
  const [exp, sig] = String(token || "").split(".");
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  return constantTimeEqual(sig, await hmac(pass, "tgmon:" + exp));
}

function safeUrl(u) {
  try {
    const url = new URL(u);
    return /^https?:$/.test(url.protocol) ? url.toString() : "";
  } catch { return ""; }
}

async function kvGet(bucket, key) {
  const r = await fetch(`https://kvdb.io/${encodeURIComponent(bucket)}/${key}`, {
    headers: { accept: "application/json" },
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("kvdb-http-" + r.status);
  try { return JSON.parse(await r.text()); } catch { return null; }
}

export async function onRequestPost({ request, env }) {
  const pass = (env.MAIL_ACCESS_PASS || "").trim();
  const bucket = (env.TG_MONITOR_BUCKET || env.QQMAIL_KVDB_BUCKET || "").trim();
  if (!pass || !bucket) return unavailable();

  let body = {};
  try { body = await request.json(); } catch { /* empty */ }

  let token = null;
  if (body.token) {
    if (!(await verifyToken(pass, body.token))) return needPass();
    token = body.token;
  } else if (typeof body.pass === "string" && body.pass) {
    if (!(await constantTimeEqual(body.pass, pass))) return needPass();
    token = await issueToken(pass);
  } else {
    return needPass();
  }

  if (cache.payload && Date.now() - cache.at < 30000) {
    return json({ ...cache.payload, token });
  }
  let items, status;
  try {
    [items, status] = await Promise.all([kvGet(bucket, KEYS.items), kvGet(bucket, KEYS.status)]);
  } catch {
    return unavailable();
  }
  const list = (Array.isArray(items) ? items : []).slice(0, 100).map((it, i) => ({
    id: String(it.id || ((it.publishedAt || "") + "-" + i)),
    title: String(it.title || "").slice(0, 160),
    url: safeUrl(it.url),
    source: String(it.source || "").slice(0, 60),
    fromUser: String(it.fromUser || "").slice(0, 60),
    category: String(it.category || "").slice(0, 40),
    chain: String(it.chain || "").slice(0, 40),
    contract: String(it.contract || "").slice(0, 120),
    summary: String(it.summary || "").slice(0, 300),
    note: String(it.note || "").slice(0, 200),
    risk: String(it.risk || "").slice(0, 200),
    publishedAt: it.publishedAt || null,
    sourceLabel: "TG 群聊 · 待核实",
  }));
  const atMs = status && status.at != null ? Number(status.at) : NaN;
  const payload = {
    ok: true,
    state: "unlocked",
    items: list,
    sync: status ? {
      ok: Boolean(status.ok),
      fetched: Number(status.fetched || 0),
      kept: Number(status.kept || 0),
      total: Number(status.total || 0),
      lastRunAt: Number.isFinite(atMs) && atMs > 0 ? new Date(atMs).toISOString() : null,
    } : null,
  };
  cache = { at: Date.now(), payload };
  return json({ ...payload, token });
}

// GET 一律 locked，不返回任何线索（口令只走 POST body，不进 URL/日志）。
export async function onRequestGet() {
  return needPass();
}

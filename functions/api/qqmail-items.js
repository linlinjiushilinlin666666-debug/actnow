// QQ 邮箱线索只读端点：口令在后端恒定时间比对，通过下发短期会话标记（HMAC，2 小时）。
// 未通过/未配置口令/缺桶：只返回空态提示，不回显口令、不泄露线索条数与内容。
// 环境变量（Cloudflare Pages Secrets）：MAIL_ACCESS_PASS、QQMAIL_KVDB_BUCKET（专用桶）。
// kvdb 429/不可读返回「邮箱线索暂不可用」，不拿旧数据冒充新鲜；30 秒短缓存防 429。

const KEYS = { items: "qqmail-items-v1", status: "qqmail-status-v1" };
const TOKEN_TTL_MS = 2 * 3600e3;
let cache = { at: 0, payload: null };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
const unavailable = () => json({ ok: false, state: "unavailable", message: "邮箱线索暂不可用", items: [] });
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
  return `${exp}.${await hmac(pass, "qqmail:" + exp)}`;
}
async function verifyToken(pass, token) {
  const [exp, sig] = String(token || "").split(".");
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  return constantTimeEqual(sig, await hmac(pass, "qqmail:" + exp));
}

function maskAddr(addr) {
  const s = String(addr || "");
  const at = s.lastIndexOf("@");
  if (at < 1) return s ? "***" : "";
  return "***@" + s.slice(at + 1);
}

// 仿冒官方域名：含官方品牌词但域名不是官方域 → 标待核实，前端不直达。
const OFFICIAL = [
  { word: "binance", domains: ["binance.com", "binance.me"] },
  { word: "okx", domains: ["okx.com"] },
  { word: "coinbase", domains: ["coinbase.com"] },
  { word: "bybit", domains: ["bybit.com"] },
  { word: "gate", domains: ["gate.io", "gate.com"] },
];
function linkInfo(u) {
  try {
    const url = new URL(u);
    if (!/^https?:$/.test(url.protocol)) return null;
    if (/unsubscribe|退订|optout|opt-out/i.test(url.pathname + url.search)) return null;
    const host = url.hostname.toLowerCase();
    const suspicious = OFFICIAL.some((o) =>
      host.includes(o.word) && !o.domains.some((d) => host === d || host.endsWith("." + d)));
    return { url: url.toString(), host, suspicious };
  } catch { return null; }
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
  const bucket = (env.QQMAIL_KVDB_BUCKET || "").trim();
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
  const list = (Array.isArray(items) ? items : []).slice(0, 100).map((it) => ({
    id: String(it.id || ""),
    fromName: String(it.fromName || "").slice(0, 60),
    fromAddrMasked: maskAddr(it.fromAddr),
    subject: String(it.subject || "").slice(0, 120),
    snippet: String(it.snippet || "").slice(0, 160),
    links: (Array.isArray(it.links) ? it.links : []).map(linkInfo).filter(Boolean).slice(0, 3),
    date: it.date || null,
    tags: Array.isArray(it.tags) ? it.tags.map(String).slice(0, 4) : [],
    sourceLabel: "邮箱订阅 · 待核实",
  }));
  const payload = {
    ok: true,
    state: "unlocked",
    items: list,
    sync: status ? {
      ok: Boolean(status.ok),
      errorCode: status.errorCode || null,
      errorHint: status.errorHint || null,
      lastRunAt: status.lastRunAt || null,
      lastSuccessAt: status.lastSuccessAt || null,
      added: Number(status.added || 0),
    } : null,
  };
  cache = { at: Date.now(), payload };
  return json({ ...payload, token });
}

// GET 不返回任何线索（口令只走 POST body，不进 URL/日志）。
export async function onRequestGet() {
  return needPass();
}

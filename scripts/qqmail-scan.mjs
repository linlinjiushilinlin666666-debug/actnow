// QQ 邮箱线索源扫描（GitHub Actions 定时运行，见 .github/workflows/qqmail-scan.yml）。
// 只读拉取 INBOX 摘要写入专用 kvdb 桶三键，供 /api/qqmail-items 口令解锁后只读展示。
// 红线：只读 EXAMINE + BODY.PEEK[]，禁用 store/expunge/move，不改 \Seen、不删信、不移动；
// 不存全文、不存/不下载附件；日志只打计数与错误码，不打印邮箱全址/授权码/主题正文。
// 凭证只从环境变量（GitHub Secrets）读：QQMAIL_USER / QQMAIL_AUTH_CODE /
// QQMAIL_KVDB_BUCKET / QQMAIL_FILTER_JSON（可选）。缺凭证优雅退出 0，不尝试登录。
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { connect as tlsConnect } from "node:tls";

const HOST = "imap.qq.com";
const PORT = 993;
const KEYS = { state: "qqmail-state-v1", items: "qqmail-items-v1", status: "qqmail-status-v1" };
const MAX_ITEMS = 100;
const MAX_FETCH = 50;

const env = (k) => (process.env[k] || "").trim();
const bucket = env("QQMAIL_KVDB_BUCKET");
const kvUrl = (key) => `https://kvdb.io/${encodeURIComponent(bucket)}/${key}`;

function log(obj) { console.log(JSON.stringify(obj)); }

async function kvGet(key) {
  const r = await fetch(kvUrl(key), { headers: { accept: "application/json" } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("kvdb-http-" + r.status);
  const t = await r.text();
  try { return JSON.parse(t); } catch { return null; }
}
async function kvPut(key, value) {
  const r = await fetch(kvUrl(key), {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  });
  if (!r.ok) throw new Error("kvdb-put-http-" + r.status);
}

async function writeStatus(status) {
  if (!bucket) return false;
  try { await kvPut(KEYS.status, status); return true; }
  catch { return false; }
}

// --probe：DNS + TCP + TLS + 读 greeting，不登录、不带凭证。
async function probe() {
  const dns = await lookup(HOST);
  const greeting = await new Promise((resolve, reject) => {
    const sock = tlsConnect({ host: HOST, port: PORT, servername: HOST, timeout: 10000 }, () => {});
    let buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (d) => {
      buf += d;
      if (buf.includes("\n")) { sock.end(); resolve(buf.split("\n")[0].slice(0, 80)); }
    });
    sock.on("timeout", () => { sock.destroy(); reject(new Error("probe-timeout")); });
    sock.on("error", reject);
  });
  log({ ok: true, mode: "probe", dnsResolved: Boolean(dns && dns.address), greetingOk: /^\* OK/i.test(greeting) });
}

function parseFilter() {
  const fallback = { excludeKeywords: ["验证码", "账单", "verification code", "one-time code"] };
  const raw = env("QQMAIL_FILTER_JSON");
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw);
    return {
      excludeKeywords: Array.isArray(v.excludeKeywords) ? v.excludeKeywords.map(String) : fallback.excludeKeywords,
    };
  } catch { return fallback; }
}

const sha16 = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const cleanText = (s, max) => String(s || "").replace(/\s+/g, " ").trim().slice(0, max);

function htmlToText(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<img[^>]*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) || 32));
}

function extractLinks(text, html) {
  const found = [];
  const push = (u) => {
    try {
      const url = new URL(u);
      if (!/^https?:$/.test(url.protocol)) return;
      if (/unsubscribe|退订|optout|opt-out/i.test(url.pathname + url.search)) return;
      const s = url.toString();
      if (!found.includes(s) && found.length < 3) found.push(s);
    } catch { /* ignore */ }
  };
  for (const m of String(html || "").matchAll(/href\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) push(m[1]);
  for (const m of String(text || "").matchAll(/https?:\/\/[^\s<>"')]+/gi)) push(m[0]);
  return found;
}

function tagsFor(subject, snippet) {
  const s = subject + " " + snippet;
  const tags = [];
  if (/空投|airdrop/i.test(s)) tags.push("空投");
  if (/活动|campaign|奖励|reward/i.test(s)) tags.push("活动");
  if (/上线|launch|tge|mint/i.test(s)) tags.push("新项目");
  if (/周报|日报|newsletter|digest/i.test(s)) tags.push("订阅");
  return tags.slice(0, 4);
}

async function scanOnce() {
  const { ImapFlow } = await import("imapflow");
  const { simpleParser } = await import("mailparser");
  const filter = parseFilter();
  const state = (await kvGet(KEYS.state).catch(() => null)) || {};
  const existing = (await kvGet(KEYS.items).catch(() => null)) || [];
  const prevStatus = (await kvGet(KEYS.status).catch(() => null)) || {};

  const client = new ImapFlow({
    host: HOST, port: PORT, secure: true,
    auth: { user: env("QQMAIL_USER"), pass: env("QQMAIL_AUTH_CODE") },
    logger: false,
  });
  await client.connect();
  let fetched = 0, added = 0, encodingIssues = 0;
  try {
    // readOnly 打开即 EXAMINE；fetch source 走 BODY.PEEK[]，不置 \Seen。
    const box = await client.mailboxOpen("INBOX", { readOnly: true });
    const uidValidity = Number(box.uidValidity || 0);
    const cursorValid = state.uidValidity === uidValidity && Number(state.lastUid) > 0;
    // 首跑/游标失效回溯 7 天；常态重叠回扫最近 1 天去重。单轮上限 50 封。
    const since = new Date(Date.now() - (cursorValid ? 1 : 7) * 86400e3);
    const uids = (await client.search({ since }, { uid: true })) || [];
    const take = uids.slice(-MAX_FETCH);
    const byId = new Map((Array.isArray(existing) ? existing : []).map((it) => [it.id, it]));
    let maxUid = cursorValid ? Number(state.lastUid) : 0;

    for (const uid of take) {
      const msg = await client.fetchOne(uid, { source: true }, { uid: true });
      if (!msg || !msg.source) continue;
      fetched += 1;
      maxUid = Math.max(maxUid, Number(uid));
      // mailparser 覆盖 UTF-8/GBK/GB2312/Big5 等 charset（iconv-lite）。
      const parsed = await simpleParser(msg.source);
      const subject = cleanText(parsed.subject, 120);
      const text = parsed.text || htmlToText(parsed.html);
      const snippet = cleanText(text, 160);
      if ((subject + snippet).includes("�")) encodingIssues += 1;
      const hay = (subject + " " + snippet).toLowerCase();
      if (filter.excludeKeywords.some((k) => k && hay.includes(String(k).toLowerCase()))) continue;
      const messageId = String(parsed.messageId || "").trim().toLowerCase().replace(/^<|>$/g, "");
      const id = messageId ? sha16(messageId) : sha16(`${uidValidity}:${uid}`);
      if (byId.has(id)) continue;
      const from = (parsed.from && parsed.from.value && parsed.from.value[0]) || {};
      byId.set(id, {
        id, uid: Number(uid),
        fromName: cleanText(from.name, 60),
        fromAddr: cleanText(from.address, 120),
        subject, snippet,
        links: extractLinks(text, parsed.html),
        date: parsed.date ? new Date(parsed.date).toISOString() : null,
        folder: "INBOX",
        tags: tagsFor(subject, snippet),
        seenAt: new Date().toISOString(),
      });
      added += 1;
    }

    const items = [...byId.values()]
      .sort((a, b) => String(b.date || b.seenAt).localeCompare(String(a.date || a.seenAt)))
      .slice(0, MAX_ITEMS);
    const now = new Date().toISOString();
    await kvPut(KEYS.items, items);
    await kvPut(KEYS.state, { uidValidity, lastUid: maxUid, mailbox: "INBOX", updatedAt: now });
    await kvPut(KEYS.status, {
      ok: true, errorCode: null, errorHint: null,
      lastRunAt: now, lastSuccessAt: now, fetched, added, encodingIssues,
    });
    log({ ok: true, fetched, added, kept: items.length, encodingIssues });
  } finally {
    await client.logout().catch(() => {});
  }
}

async function main() {
  if (process.argv.includes("--probe")) { await probe(); return; }
  const now = new Date().toISOString();
  if (!env("QQMAIL_USER") || !env("QQMAIL_AUTH_CODE")) {
    // 缺凭证：不尝试登录，写 status 键（桶已配时），优雅退出 0。
    const wrote = await writeStatus({
      ok: false, errorCode: "missing_credential", errorHint: "授权码/邮箱未配置",
      lastRunAt: now, lastSuccessAt: null, fetched: 0, added: 0,
    });
    log({ ok: false, errorCode: "missing_credential", statusWritten: wrote });
    return;
  }
  if (!bucket) {
    log({ ok: false, errorCode: "missing_bucket", statusWritten: false });
    return;
  }
  try {
    await scanOnce();
  } catch (err) {
    const msg = String((err && err.message) || err);
    const authFail = /535|authentication failed|invalid credentials|login failed/i.test(msg);
    if (!authFail) {
      // 非鉴权失败单轮最多重试 1 次，间隔 ≥30 秒；鉴权失效不反复登录加重锁定。
      await new Promise((r) => setTimeout(r, 30000));
      try { await scanOnce(); return; } catch { /* fall through */ }
    }
    await writeStatus({
      ok: false,
      errorCode: authFail ? "auth_failed" : "scan_failed",
      errorHint: authFail ? "授权码失效或登录被拒" : "本轮拉取失败",
      lastRunAt: new Date().toISOString(), lastSuccessAt: null, fetched: 0, added: 0,
    });
    log({ ok: false, errorCode: authFail ? "auth_failed" : "scan_failed" });
    // 骨架期不以非 0 退出刷屏；状态键已标注失败类别。
  }
}

main().catch((err) => {
  log({ ok: false, errorCode: "fatal", error: String((err && err.code) || "unknown") });
  process.exitCode = process.argv.includes("--probe") ? 1 : 0;
});

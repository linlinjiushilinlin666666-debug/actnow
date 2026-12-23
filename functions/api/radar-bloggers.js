// AI 机会雷达 · X 权威博主动态（C 级线索，只记录不推送）
// 数据源：复用 market-scan.js 的 Nitter 公开镜像抓法
// （https://xcopy.uk/{handle}/rss，2026-12-20 实测可抓，镜像随时可能
// 失效）。账号：lookonchain / whale_alert / WatcherGuru / WuBlockchain
//（2026-12-23 用户定时刻关注的加密权威博主，与金十同为 C 级快讯）。
// 过滤：只留含代币提及的条目——$XXX cashtag、合约地址样式（EVM 0x…/
// Solana base58），或 buy/sell/swap/transfer/airdrop/空投 关键词
//（含 bought/sold/transferred 等词形）。近 48 小时、最多 30 条。
// 镜像抓不到如实标注：perAccount 逐个状态，全部失败 ok:false，绝不编造。
// 边缘缓存 10 分钟，源站失败回退 stale；无缓存环境降级直抓不崩。

const ACCOUNTS = [
  { account: "lookonchain", handle: "lookonchain" },
  { account: "Whale Alert", handle: "whale_alert" },
  { account: "Watcher Guru", handle: "WatcherGuru" },
  { account: "WuBlockchain", handle: "WuBlockchain" },
];
const INSTANCE = "https://xcopy.uk";
const WINDOW_MS = 48 * 3600000;
const CACHE_MS = 10 * 60 * 1000;
const MAX_ITEMS = 30;

const CASHTAG_RE = /\$[A-Za-z]{2,10}\b/;
const EVM_ADDR_RE = /\b0x[0-9a-fA-F]{40}\b/;
// Solana 地址样式：32–44 位 base58 且同时含数字与大小写字母，
// 防把普通长英文单词/话题标签误判成合约地址
const SOL_ADDR_RE = /\b(?=[1-9A-HJ-NP-Za-km-z]*\d)(?=[1-9A-HJ-NP-Za-km-z]*[a-z])(?=[1-9A-HJ-NP-Za-km-z]*[A-Z])[1-9A-HJ-NP-Za-km-z]{32,44}\b/;
const ACTION_RE = /\b(?:buy|buys|bought|sell|sells|sold|swap|swaps|swapped|transfer|transfers|transferred|airdrop|airdrops)\b|空投/i;

function mentionsToken(text) {
  return CASHTAG_RE.test(text) || EVM_ADDR_RE.test(text) ||
    SOL_ADDR_RE.test(text) || ACTION_RE.test(text);
}

// ---- RSS 解析（同 market-scan.js 的 tag/clean 口径，略增强实体解码）----
function tag(block, name) {
  const m = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">"));
  return m ? m[1] : "";
}
function clean(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ").trim();
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 10000);
  try {
    const r = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 ActNow", accept: "application/rss+xml, application/xml, text/xml" },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

const NOTE = "X 权威博主经公开 Nitter 镜像 xcopy.uk 抓取，C级线索只记录不推送，" +
  "须与 B 级媒体同事件印证才可引用；镜像不稳定，抓不到的账号见 perAccount，不编造。";

export async function onRequest(context) {
  // 边缘缓存（radar-dogs.js 写法 + try/catch 降级：本地 Node 无 caches）
  let cache = null, cacheKey = null, hit = null;
  try {
    cache = caches.default;
    cacheKey = new Request("https://actnow-cache.local/radar-bloggers");
    hit = await cache.match(cacheKey);
    if (hit) {
      const age = Date.now() - Number(hit.headers.get("x-cached-at") || 0);
      if (age < CACHE_MS) return hit;
    }
  } catch (e) { cache = null; hit = null; }

  const now = Date.now();
  let lastPerAccount = null;
  try {
    const results = await Promise.all(ACCOUNTS.map(async (acc) => {
      try {
        const xml = await fetchText(INSTANCE + "/" + acc.handle + "/rss");
        if (!xml.includes("<item>")) throw new Error("镜像返回无条目");
        const blocks = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 40);
        return { acc, ok: true, scanned: blocks.length, blocks };
      } catch (e) {
        return { acc, ok: false, scanned: 0, blocks: [],
          error: String((e && e.message) || e) };
      }
    }));
    lastPerAccount = results.map((r) => ({ account: r.acc.account, handle: r.acc.handle,
      ok: r.ok, scanned: r.scanned, matched: 0, ...(r.ok ? {} : { error: r.error }) }));
    const okAccounts = results.filter((r) => r.ok);
    if (!okAccounts.length) throw new Error("Nitter 镜像全部抓取失败：" +
      results.map((r) => r.acc.handle + " " + (r.error || "?")).join("；"));

    const seen = new Set();
    const items = [];
    const perAccount = [];
    for (const r of results) {
      let matched = 0;
      for (const [, block] of r.blocks) {
        const title = clean(tag(block, "title")).replace(/^RT by @\w+:\s*/, "");
        const desc = clean(tag(block, "description")).replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ").trim();
        const text = title || desc;
        if (!text) continue;
        const publishedAt = Date.parse(tag(block, "pubDate") || "");
        // 时间硬门：须有明确时间戳、近 48 小时、非未来（容 1 小时时钟差）
        if (!Number.isFinite(publishedAt) || now - publishedAt > WINDOW_MS ||
            publishedAt - now > 3600000) continue;
        if (!mentionsToken(title + " " + desc)) continue;
        const rawLink = clean(tag(block, "link")) || clean(tag(block, "guid"));
        const statusId = (rawLink.match(/status\/(\d+)/) || [])[1] ||
          (/^\d+$/.test(rawLink) ? rawLink : null);
        const link = statusId
          ? "https://x.com/" + r.acc.handle + "/status/" + statusId
          : (/^https?:\/\//.test(rawLink) ? rawLink : null);
        const dedupKey = statusId || link || (r.acc.handle + ":" + text.slice(0, 80));
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        matched++;
        items.push({
          account: r.acc.account,
          handle: r.acc.handle,
          text: text.slice(0, 500),
          link,
          publishedAt,
          grade: "C",
          note: "C级线索，只记录不推送",
        });
      }
      perAccount.push({ account: r.acc.account, handle: r.acc.handle, ok: r.ok,
        scanned: r.scanned, matched, ...(r.ok ? {} : { error: r.error }) });
    }
    items.sort((a, b) => b.publishedAt - a.publishedAt);
    const body = {
      ok: true,
      source: "X 权威博主（公开 Nitter 镜像 xcopy.uk）",
      fetchedAt: new Date().toISOString(),
      items: items.slice(0, MAX_ITEMS),
      perAccount,
      note: NOTE,
    };
    if (cache && cacheKey) {
      try {
        const toCache = new Response(JSON.stringify(body), {
          headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) },
        });
        const put = cache.put(cacheKey, toCache);
        if (context && context.waitUntil) context.waitUntil(put);
        else await put.catch(() => {});
      } catch (e) { /* 缓存写失败不影响返回 */ }
    }
    return json(body);
  } catch (e) {
    if (hit) {
      try {
        const stale = await hit.clone().json();
        stale.stale = true;
        stale.note = (stale.note || NOTE) + "（镜像抓取失败，显示缓存结果）";
        return json(stale);
      } catch (e2) { /* 缓存损坏则走错误返回 */ }
    }
    return json({
      ok: false,
      source: "X 权威博主（公开 Nitter 镜像 xcopy.uk）",
      fetchedAt: new Date().toISOString(),
      error: String((e && e.message) || e),
      items: [],
      perAccount: lastPerAccount || ACCOUNTS.map((acc) => ({ account: acc.account,
        handle: acc.handle, ok: false, scanned: 0, matched: 0 })),
      note: NOTE,
    }, 502);
  }
}

// AI 机会雷达 · 币安公开 API 数据（只读，免钥）
// ① Alpha 代币全表：bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list
//    输出最新上线（listingTime 倒序前 20）、mulPoint>1 积分倍数币、
//    onlineTge/onlineAirdrop 标记计数与最近条目。
//    注意：空投门槛积分/确认扣分/奖池状态不在公开接口字段表内，
//    本接口不提供、也不推测；那部分靠新闻扫描（radar-alpha）与币安 App。
// ② 交易大赛/活动：公告接口 Latest Activities 目录（catalogId=93）
//    按关键词过滤近 30 天，标题提取奖池/交易对，提取不到为 null 不编；
//    活动是否进行中只按标题内日期范围判断，判断不了标「以公告为准」。
//    交易大赛排行榜/个人排名需登录，无公开接口，本接口不提供。
// 链接安全：只由接口返回的 code 拼 binance.com 官方域名并校验 hostname。
// 边缘缓存 10 分钟，源站失败回退 stale；本地 Node 无 caches 时降级直抓。

const HEADERS = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "application/json",
};
const ALPHA_URL = "https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/cex/alpha/all/token/list";
const ACTIVITY_URL = "https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=93&pageNo=1&pageSize=50";
const CACHE_MS = 10 * 60 * 1000;
const ACTIVITY_WINDOW_MS = 30 * 86400000;

// 交易大赛/活动关键词（中英文）；裸 share/win 误报多，须带奖池语境
const ACTIVITY_RE = /tournament|trading competition|交易大赛|奖池|prize pool|reward pool|share (?:up to |from |a |the )?[\d$]|win (?:from|up to)|trade (?:and|to) (?:win|share)|活动/i;
const EXCLUDE_RE = /will remove|delist|has completed|distribution.*concluded|program has now concluded/i;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function officialLink(code) {
  if (!/^[a-z0-9]+$/i.test(String(code || ""))) return null;
  const u = new URL("https://www.binance.com/en/support/announcement/detail/" + code);
  return u.hostname === "www.binance.com" ? u.href : null;
}

function alphaToken(t) {
  return {
    symbol: t.symbol || "?",
    name: t.name || "",
    chainName: t.chainName || "",
    contractAddress: t.contractAddress || null,
    price: num(t.price),
    percentChange24h: num(t.percentChange24h),
    volume24h: num(t.volume24h),
    liquidity: num(t.liquidity),
    marketCap: num(t.marketCap),
    holders: num(t.holders),
    listingTime: num(t.listingTime),
    onlineAirdrop: !!t.onlineAirdrop,
    onlineTge: !!t.onlineTge,
    mulPoint: num(t.mulPoint),
    iconUrl: typeof t.iconUrl === "string" && t.iconUrl.startsWith("https://") ? t.iconUrl : null,
  };
}

// 标题提取奖池：如 "Share Up to 400 BNB"、"Share $200K Worth of Rewards"、
// "1,000 USDC Prize Pool"。提取不到 null，不猜。
function extractPrize(title) {
  const patterns = [
    /share (?:up to )?(\$[\d,]+(?:\.\d+)?[KMB]?)(?: worth)?/i,
    /share (?:up to )?([\d,]+(?:\.\d+)?(?:\s*(?:million|billion))?\s*[A-Z][A-Z0-9]{1,9})\b/i,
    /([\d,]+(?:\.\d+)?\s*[A-Z][A-Z0-9]{1,9}) prize pool/i,
    /(\$[\d,]+(?:\.\d+)?[KMB]?) (?:worth of )?(?:rewards|prize)/i,
  ];
  for (const re of patterns) {
    const m = title.match(re);
    if (m) return m[1].replace(/\s+/g, " ").trim();
  }
  return null;
}

// 标题提取交易对/标的：如 "Trade Billions Network (BILL)"、"Trade MU ..."
function extractPair(title) {
  const m = title.match(/trade\s+[^(:]{2,60}?\(([A-Z0-9]{2,12})\)/i) ||
    title.match(/\b([A-Z0-9]{2,12}USDT)\b/);
  return m ? m[1] : null;
}

// 活动状态：只认标题内显式日期范围（YYYY-MM-DD），无则「以公告为准」
function activityStatus(title, now) {
  const dates = [...String(title).matchAll(/(\d{4})-(\d{2})-(\d{2})/g)]
    .map((m) => Date.UTC(+m[1], +m[2] - 1, +m[3]))
    .filter((t) => Number.isFinite(t));
  if (!dates.length) return "以公告为准";
  const end = Math.max(...dates) + 86400000; // 含当日
  return now > end ? "标题日期已过" : "以公告为准";
}

async function fetchAlpha() {
  const r = await fetch(ALPHA_URL, { headers: HEADERS });
  if (!r.ok) throw new Error("Binance Alpha 接口 http " + r.status);
  const payload = await r.json();
  const list = Array.isArray(payload.data) ? payload.data : [];
  if (!list.length) throw new Error("Binance Alpha 接口返回空表");
  const tokens = list.map(alphaToken);
  const byListing = [...tokens].sort((a, b) => (b.listingTime || 0) - (a.listingTime || 0));
  return {
    total: tokens.length,
    latest: byListing.slice(0, 20),
    mulPointTokens: tokens
      .filter((t) => (t.mulPoint || 1) > 1)
      .sort((a, b) => (b.mulPoint || 0) - (a.mulPoint || 0) || (b.volume24h || 0) - (a.volume24h || 0)),
    onlineTgeCount: tokens.filter((t) => t.onlineTge).length,
    onlineAirdropCount: tokens.filter((t) => t.onlineAirdrop).length,
    recentTge: byListing.filter((t) => t.onlineTge).slice(0, 10),
    recentAirdrop: byListing.filter((t) => t.onlineAirdrop).slice(0, 10),
  };
}

async function fetchActivities(now) {
  const r = await fetch(ACTIVITY_URL, { headers: HEADERS });
  if (!r.ok) throw new Error("Binance 公告接口 http " + r.status);
  const payload = await r.json();
  const catalogs = (payload.data && payload.data.catalogs) || [];
  const seen = new Set();
  const items = [];
  for (const cat of catalogs) {
    for (const a of cat.articles || []) {
      if (!a || !a.title || seen.has(a.code)) continue;
      if (EXCLUDE_RE.test(a.title) || !ACTIVITY_RE.test(a.title)) continue;
      if (!a.releaseDate || now - a.releaseDate > ACTIVITY_WINDOW_MS) continue;
      const link = officialLink(a.code);
      if (!link) continue;
      seen.add(a.code);
      items.push({
        title: a.title,
        releaseDate: a.releaseDate,
        announcementUrl: link,
        prize: extractPrize(a.title),
        pair: extractPair(a.title),
        status: activityStatus(a.title, now),
        kind: /tournament|trading competition|交易大赛/i.test(a.title) ? "交易大赛" : "活动",
      });
    }
  }
  items.sort((a, b) => b.releaseDate - a.releaseDate);
  return items.slice(0, 30);
}

export async function onRequest(context) {
  let cache = null, cacheKey = null, hit = null;
  try {
    cache = caches.default;
    cacheKey = new Request("https://actnow-cache.local/radar-binance");
    hit = await cache.match(cacheKey);
    if (hit && Date.now() - Number(hit.headers.get("x-cached-at") || 0) < CACHE_MS) return hit;
  } catch (e) { cache = null; hit = null; }

  const now = Date.now();
  const [alphaRes, actRes] = await Promise.allSettled([fetchAlpha(), fetchActivities(now)]);
  if (alphaRes.status === "rejected" && actRes.status === "rejected") {
    if (hit) {
      const stale = await hit.clone().json().catch(() => null);
      if (stale) { stale.stale = true; return json(stale); }
    }
    return json({
      ok: false,
      error: "Alpha 接口：" + String(alphaRes.reason && alphaRes.reason.message || alphaRes.reason) +
        "；公告接口：" + String(actRes.reason && actRes.reason.message || actRes.reason),
      alpha: null, activities: [],
    }, 502);
  }
  const body = {
    ok: true,
    source: "币安公开接口（binance.com，免钥）：Alpha 代币全表 + Latest Activities 公告目录",
    fetchedAt: new Date(now).toISOString(),
    note: "Alpha 空投门槛积分/确认扣分/奖池状态不在公开接口字段内，靠上方新闻扫描与币安 App Alpha 活动页；" +
      "交易大赛排行榜/个人排名需登录、无公开接口，本页不提供。活动进行状态以公告原文为准。",
    alpha: alphaRes.status === "fulfilled" ? alphaRes.value : null,
    alphaError: alphaRes.status === "rejected" ? String(alphaRes.reason && alphaRes.reason.message || alphaRes.reason) : null,
    activities: actRes.status === "fulfilled" ? actRes.value : [],
    activitiesError: actRes.status === "rejected" ? String(actRes.reason && actRes.reason.message || actRes.reason) : null,
  };
  if (cache && cacheKey) {
    const toCache = new Response(JSON.stringify(body), {
      headers: { "content-type": "application/json; charset=utf-8", "x-cached-at": String(Date.now()) },
    });
    const put = cache.put(cacheKey, toCache);
    if (context && context.waitUntil) context.waitUntil(put);
  }
  return json(body);
}

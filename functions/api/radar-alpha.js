// AI 机会雷达 · Alpha 空投 / 钱包 TGE 扫描（只读，不自动申购、不自动领取）
// 数据源：复用 market-scan.js 的 NEWS_FEEDS 新闻 RSS（PANews 中文优先，
// 另加 Cointelegraph / Decrypt / The Block / CryptoSlate）。
// 口径：这是新闻媒体转述，不是币安官方公告；Alpha 空投/钱包 TGE 多由
// Binance Wallet 在 X/币安广场发布，新闻源可能滞后或漏报，不能据此
// 判断无项目。积分门槛/扣分/数量/截止为标题+摘要正则提取，提取不到
// 为 null 并列入 unverifiedFields；领取资格与规则以币安 App 内
// Alpha/钱包页面为准，确认领取须本人在 App 点。
// 过滤：近 7 天、标题指纹去重、最多 20 条。边缘缓存 10 分钟，
// 源站失败时回退 stale 缓存；无缓存环境（如本地 Node）降级直抓不崩。

const FEEDS = [
  { name: "PANews", url: "https://rss.panewslab.com/zh/gtimg/rss", zh: true },
  { name: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  { name: "Decrypt", url: "https://decrypt.co/feed" },
  { name: "The Block", url: "https://www.theblock.co/rss.xml" },
  { name: "CryptoSlate", url: "https://cryptoslate.com/feed/" },
];
const WINDOW_MS = 7 * 86400000;
const CACHE_MS = 10 * 60 * 1000;
const MAX_ITEMS = 20;

// 命中规则（中英文）：裸 "alpha" 不算（Metalpha/Alpha 峰会/alpha 收益
// 等误报太多），必须带币安语境或空投/积分/TGE 语境。
const ALPHA_RE = /币安\s*alpha|binance\s+alpha|alpha\s*(空投|积分|airdrop|points?)|(空投|airdrop)[^。.;]{0,24}\balpha\b/i;
const TGE_RE = /pre[-\s]?tge|(?:币安|binance)\s*(?:钱包|wallet)[^。.;]{0,24}(?:tge|空投|airdrop|mint)|(?:钱包|wallet)\s*tge|钱包空投/i;
// 钱包空投/钱包 TGE 须有币安语境，防 OKX 等其他钱包空投误标
const BINANCE_CTX_RE = /币安|binance/i;

function classify(title, text) {
  const head = String(title || ""), t = String(text || "");
  const alpha = ALPHA_RE.test(t);
  let tge = /pre[-\s]?tge/i.test(t);
  if (!tge && TGE_RE.test(t) && BINANCE_CTX_RE.test(t)) tge = true;
  if (!alpha && !tge) return null;
  // Pre-TGE/钱包 TGE 与 Alpha 空投是两条线，标题主语优先：
  // 标题写 Pre-TGE/钱包 TGE 的归 tge（摘要顺带提 Alpha 积分门槛不改线）；
  // 标题写 Alpha 空投/积分的归 alpha；标题都没写时看全文，明确
  // Alpha 空投/积分归 alpha，其余 TGE 归 tge。
  if (/pre[-\s]?tge|(?:钱包|wallet)\s*tge/i.test(head)) return "tge";
  if (/alpha\s*(空投|积分|airdrop|points?)/i.test(head)) return "alpha";
  if (tge && !/alpha\s*(空投|积分|airdrop|points?)/i.test(t)) return "tge";
  if (alpha) return "alpha";
  return "tge";
}

// ---- 正则提取（标题+摘要；提取不到 null，不猜）----
function toNum(s) {
  const n = Number(String(s).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function extractPointsCost(text) {
  const patterns = [
    /(?:消耗|扣除|扣减|花费|使用)\s*(\d[\d,]*)\s*(?:个)?\s*(?:币安\s*)?(?:alpha\s*)?(?:积分|分)/i,
    /扣\s*(\d[\d,]*)\s*(?:个)?\s*(?:币安\s*)?(?:alpha\s*)?(?:积分|分)/i,
    /(?:consume[sd]?|deduct(?:ed|s)?|spend|spent|costs?)\b[^.;]{0,24}?(\d[\d,]*)\s*(?:alpha\s+)?points?/i,
    /(\d[\d,]*)\s*(?:alpha\s+)?points?\s+(?:will\s+be\s+)?(?:deducted|consumed)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return toNum(m[1]);
  }
  return null;
}

function extractPointsThreshold(text) {
  const patterns = [
    // 至少242个Alpha积分 / 不低于242积分 / 持有242个积分 / 门槛为242积分
    /(?:至少|不低于|达到|需(?:要)?|持有|拥有|门槛[^，。.;]{0,8}?|≥|>=)\s*(\d[\d,]*)\s*(?:个)?\s*(?:alpha\s*)?积分/i,
    // 242积分及以上 / 242个Alpha积分用户
    /(\d[\d,]*)\s*(?:个)?\s*(?:alpha\s*)?积分\s*(?:及以上|以上|门槛|用户|持有者)/i,
    // at least 242 Alpha Points / hold 242+ Alpha Points / threshold of 242 points
    /(?:at\s+least|minimum(?:\s+of)?|threshold(?:\s+of)?|hold(?:ing)?|requires?)\s*(?:of\s*)?(\d[\d,]*)\+?\s*(?:alpha\s+)?points?/i,
    /(\d[\d,]*)\+?\s*(?:alpha\s+)?points?\s+(?:or\s+(?:more|above)|threshold|required|holders?)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return toNum(m[1]);
  }
  // 兜底：裸「242积分/242个Alpha积分」，但跳过扣分语境（消耗15个积分）
  const bare = /(\d[\d,]*)\s*(?:个)?\s*(?:alpha\s*)?积分/gi;
  let m;
  while ((m = bare.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 8), m.index);
    if (/消耗|扣除|扣|花费|使用/.test(before)) continue;
    return toNum(m[1]);
  }
  return null;
}

function extractAmount(text) {
  const patterns = [
    // 382枚UB / 1,000颗XYZ
    /\d[\d,]*(?:\.\d+)?\s*(?:枚|颗)\s*\$?[A-Za-z]{1,10}\b/,
    // 382 UB代币 / 382个UB
    /\d[\d,]*(?:\.\d+)?\s*(?:个)?\s*\$[A-Z]{2,10}\b/,
    /\d[\d,]*(?:\.\d+)?\s*(?:枚|个)?\s*[A-Z]{2,10}\s*(?:代币|tokens?)\b/i,
    // 空投382 UB / 领取382 UB（大写代币符号紧跟数字）
    /(?:空投|领取|申领|airdrop\s+of|claim)\s*\d[\d,]*(?:\.\d+)?\s*[A-Z]{2,10}\b/i,
    // 382 UB tokens
    /\d[\d,]*(?:\.\d+)?\s+[A-Z]{2,10}\s+tokens?\b/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const frag = m[0].replace(/\s+/g, " ").trim();
      // 防把「15个积分」类、年份/UTC 等误当数量
      if (/积分|UTC|GMT/i.test(frag)) continue;
      return frag;
    }
  }
  return null;
}

function extractDeadlineText(text) {
  const patterns = [
    // 24小时内领取 / 48小时内确认
    /\d+\s*(?:小时|天)内(?:领取|确认|申领|完成)?[^。.;，,]{0,12}/,
    // 领取窗口…截止… / 截止时间为…
    /(?:领取|申领|确认)(?:窗口|时间|期)?[^。.;，,]{0,16}截止[^。.;，,]{0,20}/,
    /截止(?:时间|日期)?[^。.;，,]{0,24}/,
    // within 24 hours / claim deadline …
    /within\s+\d+\s+(?:hours?|days?)(?:\s+to\s+claim)?/i,
    /(?:claim\s+)?deadline[^.;,]{0,32}/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return m[0].replace(/\s+/g, " ").trim().slice(0, 48);
  }
  return null;
}

function extractFields(text) {
  const extracted = {
    pointsThreshold: extractPointsThreshold(text),
    pointsCost: extractPointsCost(text),
    amount: extractAmount(text),
    deadlineText: extractDeadlineText(text),
  };
  const unverifiedFields = Object.keys(extracted).filter((k) => extracted[k] == null);
  return { extracted, unverifiedFields };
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
function parsePub(block, zh) {
  const raw = clean(tag(block, "pubDate")) || clean(tag(block, "dc:date"));
  if (!raw) return null;
  // 无时区的「YYYY-MM-DD HH:mm:ss」：中文源按北京时间，英文源按 UTC
  const naive = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)$/);
  const ms = naive
    ? Date.parse(naive[1] + "T" + naive[2] + (zh ? "+08:00" : "Z"))
    : Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}
function fingerprint(title) {
  return title.toLowerCase().replace(/【[^】]*】/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 8000);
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

const NOTE = "新闻媒体转述口径（PANews 等 RSS），非币安官方公告，新闻源可能滞后或漏报；" +
  "积分门槛/扣分/数量/截止为标题+摘要正则提取，提取不到标 unverifiedFields，未经官方核实；" +
  "领取资格、窗口与规则以币安 App 内 Alpha/钱包页面为准，确认领取须本人在 App 点；" +
  "本接口只扫描记录，不自动申购、不自动领取。";

export async function onRequest(context) {
  // 边缘缓存（radar-dogs.js 写法 + try/catch 降级：本地 Node 无 caches）
  let cache = null, cacheKey = null, hit = null;
  try {
    cache = caches.default;
    cacheKey = new Request("https://actnow-cache.local/radar-alpha");
    hit = await cache.match(cacheKey);
    if (hit) {
      const age = Date.now() - Number(hit.headers.get("x-cached-at") || 0);
      if (age < CACHE_MS) return hit;
    }
  } catch (e) { cache = null; hit = null; }

  const now = Date.now();
  let lastSources = null;
  try {
    const results = await Promise.all(FEEDS.map(async (feed) => {
      try {
        const xml = await fetchText(feed.url);
        const blocks = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 100);
        return { feed, ok: true, scanned: blocks.length, blocks };
      } catch (e) {
        return { feed, ok: false, scanned: 0, blocks: [], error: String((e && e.message) || e) };
      }
    }));
    lastSources = results.map((r) => ({ name: r.feed.name, ok: r.ok,
      scanned: r.scanned, matched: 0, ...(r.ok ? {} : { error: r.error }) }));
    const okFeeds = results.filter((r) => r.ok);
    if (!okFeeds.length) throw new Error("全部新闻源抓取失败：" +
      results.map((r) => r.feed.name + " " + (r.error || "?")).join("；"));

    const seen = new Set();
    const items = [];
    const sources = [];
    for (const r of results) {
      let matched = 0;
      for (const [, block] of r.blocks) {
        const title = clean(tag(block, "title"));
        if (!title) continue;
        const publishedAt = parsePub(block, r.feed.zh);
        // 时间硬门：须有明确时间戳、近 7 天、非未来（容 1 小时时钟差）
        if (!publishedAt || now - publishedAt > WINDOW_MS || publishedAt - now > 3600000) continue;
        const summary = clean(tag(block, "description")).replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ").trim();
        const text = title + " " + summary;
        const line = classify(title, text);
        if (!line) continue;
        const fp = fingerprint(title);
        if (!fp || seen.has(fp)) continue;
        seen.add(fp);
        matched++;
        const link = clean(tag(block, "link")) || clean(tag(block, "guid"));
        const { extracted, unverifiedFields } = extractFields(text);
        items.push({
          title,
          link: /^https?:\/\//.test(link) ? link : null,
          source: r.feed.name,
          publishedAt,
          line,
          summary: summary.slice(0, 240),
          extracted,
          unverifiedFields,
        });
      }
      sources.push({ name: r.feed.name, ok: r.ok, scanned: r.scanned, matched,
        ...(r.ok ? {} : { error: r.error }) });
    }
    items.sort((a, b) => b.publishedAt - a.publishedAt);
    const body = {
      ok: true,
      source: "PANews/Cointelegraph/Decrypt/The Block/CryptoSlate 新闻 RSS 转述",
      fetchedAt: new Date().toISOString(),
      items: items.slice(0, MAX_ITEMS),
      sources,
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
        stale.note = (stale.note || NOTE) + "（新闻源抓取失败，显示缓存结果）";
        return json(stale);
      } catch (e2) { /* 缓存损坏则走错误返回 */ }
    }
    return json({
      ok: false,
      source: "PANews/Cointelegraph/Decrypt/The Block/CryptoSlate 新闻 RSS 转述",
      fetchedAt: new Date().toISOString(),
      error: String((e && e.message) || e),
      items: [],
      sources: lastSources || [],
      note: NOTE,
    }, 502);
  }
}

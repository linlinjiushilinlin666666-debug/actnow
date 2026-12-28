// AI 机会雷达 · Alpha 空投 / 钱包 TGE 扫描（只读，不自动申购、不自动领取）
// 2026-12-28 排查：线上 items=0 不是源挂——5 个 RSS 全 ok（PANews 扫 100、
// Cointelegraph 30、Decrypt 36、The Block 19、CryptoSlate 10）但 matched 全 0。
// 根因是 RSS 深度不够：PANews 100 条只覆盖约 4 天（12-23 13:44Z~12-27 12:05Z），
// 12-23 DGAI（10:02Z）/12-22 UB/12-18 O/12-17 GWEI 在抓取时已轮出 feed，
// 英文源又基本不报 Alpha 空投，7 天窗口形同虚设。
// 补源（2026-12-28 本机实测可达后接入）：
// - AlphaCoinLab 聚合页 SSR（第三方聚合，带上架时间/门槛/可领取数量历史）
// - Foresight「一览币安 Alpha 上线项目」时间线 SSR（媒体转述，带历史节点；
//   本机可达但边缘出口可能 403，只作可选补充、失败如实标源状态，不依赖它出数）
// - 火星财经 MarsBit 快讯页（复用 market-scan 解析口径，新鲜中文源）
// - 币安官方公告 CMS（只含 Alpha 交易竞赛/下架类，空投申领公告不进目录，
//   标 kind=announcement 与空投事件分开，不冒充可领取）
// - 原 5 个新闻 RSS 保留抓新鲜 TGE/空投。
// 2026-12-28 补官方 TG 频道 t.me/s/binance_wallet_announcements（预告条
// 提前约 2h 给 upcoming；实测最新 Alpha 空投条 12-23，圣诞后无新轮次）。
// 实测未接：xcopy 镜像 @BinanceWallet/@binancezh 返回 200 但 0 条（空镜像）；
// BlockBeats RSS 超时、Odaily /rss 404，均不接、不编。
// 窗口放宽到近 30 天，按 status 展示最近事件不全空：upcoming 即将开放 /
// claimable 可领取窗口内（开放后 24h 内推算，奖池可能提前领完）/ expired
// 已过期 / listed 已上线（无申领窗口信息）。状态为发布时间+原文窗口推算，
// 不是官方状态；领取资格与规则以币安 App Alpha/钱包页面为准，本人确认。
// 积分门槛/扣分/数量/截止为原文提取，提取不到 null 并列 unverifiedFields。
// 去重：代币符号+北京日期优先，其次标题指纹；同日已有正式空投事件时
// 抑制无币种预告。边缘缓存 10 分钟，源站全失败回退 stale 缓存。

const FEEDS = [
  { name: "PANews", url: "https://rss.panewslab.com/zh/gtimg/rss", zh: true },
  { name: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  { name: "Decrypt", url: "https://decrypt.co/feed" },
  { name: "The Block", url: "https://www.theblock.co/rss.xml" },
  { name: "CryptoSlate", url: "https://cryptoslate.com/feed/" },
];
const WINDOW_MS = 30 * 86400000;
const CACHE_MS = 10 * 60 * 1000;
const MAX_ITEMS = 30;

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
    /(?:consume[sd]?|deduct(?:ed|s)?|spend|spent|costs?)\b[^.;]{0,24}?(\d[\d,]*)\s*(?:binance\s+)?(?:alpha\s+)?points?/i,
    /(\d[\d,]*)\s*(?:binance\s+)?(?:alpha\s+)?points?\s+(?:will\s+be\s+)?(?:deducted|consumed)/i,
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
    /(?:at\s+least|minimum(?:\s+of)?|threshold(?:\s+of)?|hold(?:ing)?|requires?)\s*(?:of\s*)?(\d[\d,]*)\+?\s*(?:binance\s+)?(?:alpha\s+)?points?/i,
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
    /(?:空投|领取|申领|airdrop\s+of|claim(?:\s+an?\s+airdrop\s+of)?)\s*\d[\d,]*(?:\.\d+)?\s*[A-Z]{2,10}\b/i,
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
// RSS 条目解析（未过滤）：hub-ingest 搭车采集（_alpha-collect-lib）与本接口
// 共用同一口径，scanned=feed 内条目数，证明源活着且结构未变。
export function parseFeedItems(xml, { zh = false, limit = 100 } = {}) {
  const blocks = [...String(xml || "").matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, limit);
  const items = [];
  for (const [, block] of blocks) {
    const title = clean(tag(block, "title"));
    if (!title) continue;
    const publishedAt = parsePub(block, zh);
    if (!publishedAt) continue;
    const summary = clean(tag(block, "description")).replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ").trim().slice(0, 240);
    const link = clean(tag(block, "link")) || clean(tag(block, "guid"));
    items.push({ title, link: /^https?:\/\//.test(link) ? link : null, summary, publishedAt });
  }
  return { scanned: blocks.length, items };
}

function fingerprint(title) {
  return title.toLowerCase().replace(/【[^】]*】/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

// ---- 新增历史/聚合源解析（纯函数，单测覆盖）----
const BJ = "+08:00";
function bjDateKey(ms) {
  const d = new Date(ms + 8 * 3600000);
  return d.toISOString().slice(0, 10);
}
function stripTags(s) {
  return clean(String(s || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ").trim();
}

// AlphaCoinLab 首页 SSR 卡片：符号/名称/门槛积分/上架时间（北京）/来源/可领取数量。
// 其页面「可领取」标签是静态文案（过期事件也挂着），不采信，状态由 deriveStatus 推算。
export function parseAlphaCoinLab(html) {
  const out = [];
  const anchors = [...String(html || "").matchAll(/<a href="\/listings\/(\d+)"[^>]*>([^<]+)<\/a>/g)];
  for (let i = 0; i < anchors.length; i++) {
    const start = anchors[i].index;
    const end = i + 1 < anchors.length ? anchors[i + 1].index : Math.min(html.length, start + 6000);
    const chunk = html.slice(start, end);
    const symbol = stripTags(anchors[i][2]);
    const nameM = chunk.match(/<p class="text-sm text-white\/50[^"]*">([\s\S]*?)<\/p>/);
    const name = nameM ? stripTags(nameM[1]) : "";
    const ptsM = chunk.match(/>(\d[\d,]*)\s*Points</);
    const timeM = chunk.match(/上架<\/span><span[^>]*>(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})<\/span>/);
    if (!symbol || !timeM) continue;
    const publishedAt = Date.parse(timeM[1] + "T" + timeM[2] + ":00" + BJ);
    if (!Number.isFinite(publishedAt)) continue;
    const srcM = chunk.match(/来源<\/span><span[^>]*>([\s\S]*?)<\/span>/);
    const amtM = chunk.match(/可领取<\/span><span[^>]*>([\s\S]*?)<\/span>/);
    const amount = amtM ? stripTags(amtM[1]) : null;
    const pointsThreshold = ptsM ? toNum(ptsM[1]) : null;
    const placeholder = /^(TBA|AIRDROP)_/i.test(symbol) || /待公布/.test(name);
    out.push({
      title: "币安 Alpha 上线 " + (name && !placeholder ? name + "（" + symbol + "）" : symbol) +
        (amount ? " 空投" : "") + (pointsThreshold != null ? "，门槛 " + pointsThreshold + " 积分" : ""),
      link: "https://alphacoinlab.com/listings/" + anchors[i][1],
      source: "AlphaCoinLab 聚合（源头标注：" + (srcM ? stripTags(srcM[1]) : "未标注") + "）",
      publishedAt, line: "alpha", symbol: placeholder ? null : symbol, placeholder,
      summary: "第三方聚合页记录：上架 " + timeM[1] + " " + timeM[2] + "（北京时间）" +
        (amount ? "，可领取 " + amount : "，聚合页未标注可领取数量") +
        "。非币安官方公告，领取以币安 App Alpha 活动页为准。",
      extracted: { pointsThreshold, pointsCost: null, amount, deadlineText: null },
    });
  }
  return out;
}

// AlphaCoinLab SSR 内嵌 JSON(2026-12-28 实测):listings 含 listingTime(可为未来
// =即将开放)、alphaPoints、notes 原文(扣分/数量/24h窗口)、tweet.sourceUrl。
// 卡片解析拿不到扣分且未来条目易被占位过滤,故 SSR 优先、卡片兜底。
export function parseAlphaCoinLabSsr(html) {
  const s = String(html || "").replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/\\\//g, "/");
  const out = [];
  const re = /\{"id":(\d+),"tokenId":\d+,"tweetId":"[^"]*","alphaPoints":(\d+|null),"listingTime":"([^"]+)"[\s\S]*?"notes":"([\s\S]*?)","createdAt"/g;
  for (const m of s.matchAll(re)) {
    const listingAt = Date.parse(m[3]);
    if (!Number.isFinite(listingAt)) continue;
    const notes = m[4].replace(/\\(.)/g, "$1").trim();
    const symbol = extractSymbol(notes) ||
      (notes.match(/\b([A-Z][A-Z0-9]{1,9})\b(?=[^a-z]*空投|[^a-z]*airdrop)/i) || [])[1] || null;
    const placeholder = !symbol || /待公布|TBA/i.test(notes.slice(0, 60));
    const ex = extractFields(notes).extracted;
    if (m[2] !== "null") ex.pointsThreshold = Number(m[2]);
    const srcM = s.slice(m.index, m.index + 4000).match(/"sourceUrl":"([^"]+)"/);
    out.push({
      title: "币安 Alpha " + (listingAt > Date.now() ? "即将上线 " : "上线 ") +
        (symbol || "待公布币种") + (ex.amount ? " 空投" : "") +
        (ex.pointsThreshold != null ? "，门槛 " + ex.pointsThreshold + " 积分" : ""),
      link: "https://alphacoinlab.com/listings/" + m[1],
      source: "AlphaCoinLab 聚合 SSR" + (srcM ? "（原文 " + srcM[1] + "）" : ""),
      publishedAt: listingAt, claimStartAt: listingAt, line: "alpha",
      symbol: placeholder ? null : symbol, placeholder,
      summary: notes.slice(0, 240) + "。第三方聚合，非币安官方公告，领取以币安 App Alpha 活动页为准。",
      extracted: ex,
    });
  }
  return out;
}
export function parseAlphaCoinLabAll(html) {
  const ssr = parseAlphaCoinLabSsr(html);
  const seen = new Set(ssr.map((i) => i.link));
  return ssr.concat(parseAlphaCoinLab(html).filter((i) => !seen.has(i.link)));
}

// Foresight Alpha 时间线节点：MM-DD HH:mm（北京）+ 标题 + 摘要，年份按与 now 距离推断
//（节点日期比 now 超前 2 天以上视为上一年，覆盖跨年查看 12 月节点）。
export function parseForesight(html, now) {
  const out = [];
  const re = /<a href="\/news\/detail\/(\d+)" class="plain-node"[^>]*>[\s\S]*?<time>(\d{2})-(\d{2})\s+(\d{2}):(\d{2})<\/time>[\s\S]*?<span class="plain-title">([\s\S]*?)<\/span>(?:<p class="plain-brief">([\s\S]*?)<\/p>)?/g;
  for (const m of String(html || "").matchAll(re)) {
    const title = stripTags(m[6]);
    if (!title) continue;
    const summary = stripTags(m[7] || "");
    let year = new Date(now + 8 * 3600000).getUTCFullYear();
    let publishedAt = Date.parse(year + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":" + m[5] + ":00" + BJ);
    if (publishedAt - now > 2 * 86400000) {
      year -= 1;
      publishedAt = Date.parse(year + "-" + m[2] + "-" + m[3] + "T" + m[4] + ":" + m[5] + ":00" + BJ);
    }
    if (!Number.isFinite(publishedAt)) continue;
    const line = classify(title, title + " " + summary) || "alpha";
    out.push({
      title, link: "https://foresightnews.pro/news/detail/" + m[1],
      source: "Foresight News 时间线", publishedAt, line,
      symbol: extractSymbol(title), summary: summary.slice(0, 240),
      extracted: extractFields(title + " " + summary).extracted,
    });
  }
  return out;
}

// 火星财经快讯页（同 market-scan.js 解析口径：id 前 14 位为北京时间戳）
export function parseMarsBit(html) {
  const out = [];
  let scanned = 0;
  const re = /<div class="time-left">[^<]+<\/div><\/div><a href="(https:\/\/news\.marsbit\.co\/flash\/(\d+)\.html)" class="item-title[^"]*"[^>]*>([^<]+)<\/a><h3 class="item-detail"><div>([\s\S]*?)<\/h3>/g;
  for (const m of String(html || "").matchAll(re)) {
    scanned++;
    const ts = m[2].slice(0, 14);
    if (!/^\d{14}$/.test(ts)) continue;
    const publishedAt = Date.parse(ts.slice(0, 4) + "-" + ts.slice(4, 6) + "-" + ts.slice(6, 8) +
      "T" + ts.slice(8, 10) + ":" + ts.slice(10, 12) + ":" + ts.slice(12, 14) + BJ);
    const title = stripTags(m[3]);
    const summary = stripTags(m[4]).slice(0, 240);
    const line = classify(title, title + " " + summary);
    if (!title || !line || !Number.isFinite(publishedAt)) continue;
    out.push({ title, link: m[1], source: "火星财经 MarsBit", publishedAt, line,
      symbol: extractSymbol(title), summary,
      extracted: extractFields(title + " " + summary).extracted });
  }
  out.scanned = scanned;
  return out;
}

// 币安官方公告 CMS：只取 Binance Alpha 相关（交易竞赛/下架等），空投申领公告
// 不进公告目录；标 kind=announcement，状态 listed，不冒充可领取。
export function parseBinanceCms(payload, now) {
  const out = [];
  const seen = new Set();
  for (const cat of (payload && payload.data && payload.data.catalogs) || []) {
    for (const a of cat.articles || []) {
      if (!a || !a.title || seen.has(a.code)) continue;
      if (!/\bBinance Alpha\b/i.test(a.title)) continue;
      const publishedAt = Number(a.releaseDate) || null;
      if (!publishedAt || now - publishedAt > WINDOW_MS || publishedAt - now > 3600000) continue;
      seen.add(a.code);
      out.push({
        title: a.title,
        link: /^[a-z0-9]+$/i.test(String(a.code || ""))
          ? "https://www.binance.com/en/support/announcement/detail/" + a.code : null,
        source: "币安官方公告", publishedAt, line: "alpha", kind: "announcement",
        symbol: extractSymbol(a.title),
        summary: "币安公告目录条目（" + (cat.catalogName || "") +
          "）。Alpha 空投申领公告不进公告目录，此条为官方 Alpha 相关公告，非申领窗口。",
        extracted: { pointsThreshold: null, pointsCost: null, amount: null, deadlineText: null },
      });
    }
  }
  return out.sort((x, y) => y.publishedAt - x.publishedAt).slice(0, 6);
}

// 币安钱包官方 TG 频道公开预览(t.me/s/binance_wallet_announcements):
// Alpha 空投申领公告不进 CMS 目录,首发在 X/Square 与此频道——预告条
// (约提前 2h,「today at 10:00 (UTC)」+积分门槛)是 upcoming 的真正来源,
// 开放条是 claimable 起点。2026-12-28 实测:200/20 条,最新消息
// 2026-12-28T07:01Z(港股代币化,非 Alpha),最新 Alpha 空投条
// 2026-12-23T10:00Z(DGAI 轮)——圣诞后确无新空投,不是源没接上。
// 只收 airdrop/claim/pre-tge 条(交易竞赛 CMS 已有,不重复);引用回复块
// (js-message_reply_text)是旧条引用,必须排除只取 js-message_text。
export function parseBinanceWalletTg(html) {
  const out = [];
  let scanned = 0, newestAt = null, newestPostId = null, newestAlphaAt = null, newestAlphaId = null;
  const chunks = String(html || "").split(/data-post="binance_wallet_announcements\/(\d+)"/);
  for (let i = 1; i + 1 < chunks.length; i += 2) {
    const id = chunks[i], chunk = chunks[i + 1];
    const timeM = chunk.match(/<time datetime="([^"]+)"/);
    const textM = chunk.match(/class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/);
    if (!timeM || !textM) continue;
    const publishedAt = Date.parse(timeM[1]);
    if (!Number.isFinite(publishedAt)) continue;
    scanned++;
    if (!newestAt || publishedAt > newestAt) { newestAt = publishedAt; newestPostId = Number(id); }
    const text = stripTags(textM[1].replace(/<br\s*\/?>/gi, " "));
    // latestAlpha=Alpha 相关帖(含交易赛 APR #2035),与 matched 空投帖分开:
    // official_gap 明示最近 Alpha 帖,matched 仍只收 airdrop/pre-TGE 不降级。
    if (/binance alpha|alpha points|airdrop|pre[-\s]?tge/i.test(text) &&
        (!newestAlphaAt || publishedAt > newestAlphaAt)) {
      newestAlphaAt = publishedAt; newestAlphaId = Number(id);
    }
    if (!/airdrop|pre[-\s]?tge/i.test(text)) continue;
    const line = classify(text, text);
    if (!line) continue;
    const title = text.slice(0, 120);
    out.push({
      title, link: "https://t.me/binance_wallet_announcements/" + id,
      source: "币安钱包官方 TG 频道", publishedAt, line,
      symbol: [extractSymbol(text),
        (text.match(/\$([A-Z][A-Z0-9]{1,9})\b/) || [])[1]]
        .find((x) => x && !/^(UTC|GMT)$/.test(x)) || null,
      summary: text.slice(0, 240),
      extracted: extractFields(text).extracted,
    });
  }
  out.scanned = scanned;
  out.newestAt = newestAt;
  out.newestPostId = newestPostId;
  out.newestAlphaAt = newestAlphaAt;
  out.newestAlphaId = newestAlphaId;
  return out;
}

export function extractSymbol(title) {
  const m = String(title || "").match(/[（(]([A-Z][A-Z0-9]{0,9})[）)]/);
  return m ? m[1] : null;
}

// 预告类文本推算开放时间：「将于 12 月 23 日 18:00」「今日 18:00 开放」等，
// 须晚于发布时间才采信；推不出返回 null（用发布时间作起点）。
export function parseClaimStart(title, summary, publishedAt) {
  const text = String(title || "") + " " + String(summary || "");
  // 官方 TG 英文预告:「claim ... today at 10:00 (UTC)」/tomorrow,按 UTC 日推算,
  // 须晚于发布时间才采信(10:00 已开放的那条不算 upcoming)。
  const enM = text.match(/\b(today|tomorrow)\b[^.;]{0,24}?(\d{1,2}):(\d{2})\s*\(?\s*UTC/i);
  if (enM) {
    const base = new Date(publishedAt);
    const start = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(),
      base.getUTCDate() + (enM[1].toLowerCase() === "tomorrow" ? 1 : 0),
      Number(enM[2]), Number(enM[3]));
    return start > publishedAt ? start : null;
  }
  if (!/将于|即将|今日|今天|明日|明天/.test(text)) return null;
  const pubBJ = new Date(publishedAt + 8 * 3600000);
  let y = pubBJ.getUTCFullYear(), mo = pubBJ.getUTCMonth() + 1, d = pubBJ.getUTCDate();
  const dateM = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (dateM) { mo = Number(dateM[1]); d = Number(dateM[2]); }
  else if (/明日|明天/.test(text)) {
    const t = new Date(publishedAt + 86400000 + 8 * 3600000);
    y = t.getUTCFullYear(); mo = t.getUTCMonth() + 1; d = t.getUTCDate();
  }
  const timeM = text.match(/(\d{1,2}):(\d{2})/);
  // Foresight 预告常只写日期不写时刻(「将于12月29日上线」):按当天
  // 00:00 BJ 作开放起点推算 upcoming,不因缺时刻掉成 listed/expired;
  // 跨年预告(12月发文预告1月)年份+1。
  const hhmm = timeM ? String(timeM[1]).padStart(2, "0") + ":" + timeM[2] : "00:00";
  if (!timeM && !dateM && !/明日|明天/.test(text)) return null;
  let start = Date.parse(y + "-" + String(mo).padStart(2, "0") + "-" +
    String(d).padStart(2, "0") + "T" + hhmm + ":00" + BJ);
  if (dateM && Number.isFinite(start) && start <= publishedAt &&
      mo < pubBJ.getUTCMonth() + 1) {
    start = Date.parse((y + 1) + "-" + String(mo).padStart(2, "0") + "-" +
      String(d).padStart(2, "0") + "T" + hhmm + ":00" + BJ);
  }
  return Number.isFinite(start) && start > publishedAt ? start : null;
}

const STATUS_LABEL = { upcoming: "即将开放", claimable: "可领取窗口内", expired: "已过期", listed: "已上线" };
// 状态推算（非官方状态）：有申领信息（数量或空投/领取字样）的事件，开放后
// 24h 内记 claimable（Alpha 空投常见 24h 确认窗口，奖池可能提前领完），
// 超过记 expired；无申领信息的上线/公告记 listed；开放时间在未来记 upcoming。
export function deriveStatus(item, now) {
  const start = item.claimStartAt || item.publishedAt;
  if (start > now) return "upcoming";
  if (item.kind === "announcement") return "listed";
  const hasClaim = (item.extracted && item.extracted.amount) ||
    /空投|领取|申领|airdrop|claim/i.test(item.title);
  if (!hasClaim) return "listed";
  return now - start <= 24 * 3600000 ? "claimable" : "expired";
}
export { classify, extractFields };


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
      headers: { "User-Agent": "Mozilla/5.0 ActNow", accept: "text/html, application/rss+xml, application/xml, text/xml, application/json" },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

const NOTE = "近 30 天 Alpha 空投/钱包 TGE 事件聚合：AlphaCoinLab 第三方聚合页 + Foresight 时间线 + " +
  "PANews/火星财经等新闻转述 + 币安官方公告（仅交易竞赛/下架类，空投申领公告不进公告目录）；" +
  "状态（即将开放/可领取窗口内/已过期/已上线）按发布时间与原文窗口推算，非官方状态，" +
  "可领取窗口按开放后 24 小时估算、奖池可能提前领完；积分门槛/扣分/数量/截止为原文提取，" +
  "提取不到标 unverifiedFields；领取资格与规则以币安 App Alpha/钱包页面为准，确认领取须本人点；" +
  "本接口只扫描记录，不自动申购、不自动领取。";
const SOURCE_LABEL = "币安钱包官方 TG 频道 + AlphaCoinLab 聚合 + Foresight 时间线 + PANews/火星财经/Cointelegraph/Decrypt/The Block/CryptoSlate 新闻 + 币安官方公告";

const EXTRA_SOURCES = [
  { name: "币安钱包官方 TG", url: "https://t.me/s/binance_wallet_announcements",
    parse: (html) => parseBinanceWalletTg(html) },
  { name: "AlphaCoinLab 聚合", url: "https://alphacoinlab.com/", parse: (html) => parseAlphaCoinLabAll(html) },
  { name: "Foresight 时间线", url: "https://foresightnews.pro/timeline/detail/250",
    parse: (html, now) => parseForesight(html, now) },
  { name: "火星财经 MarsBit", url: "https://news.marsbit.co/flash", parse: (html) => parseMarsBit(html) },
];
const CMS_URL = "https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=50";

export async function onRequest(context) {
  // 边缘缓存（radar-dogs.js 写法 + try/catch 降级：本地 Node 无 caches）
  let cache = null, cacheKey = null, hit = null;
  try {
    cache = caches.default;
    cacheKey = new Request("https://actnow-cache.local/radar-alpha-v4");
    hit = await cache.match(cacheKey);
    if (hit) {
      const age = Date.now() - Number(hit.headers.get("x-cached-at") || 0);
      if (age < CACHE_MS) return hit;
    }
  } catch (e) { cache = null; hit = null; }

  const now = Date.now();
  let lastSources = null;
  try {
    const jobs = [
      ...EXTRA_SOURCES.map(async (src) => {
        try {
          const html = await fetchText(src.url, 10000);
          const parsed = src.parse(html, now);
          const scanned = parsed.scanned != null ? parsed.scanned : parsed.length;
          if (!scanned) throw new Error("解析 0 条（页面结构可能已变）");
          return { name: src.name, ok: true, scanned, items: parsed };
        } catch (e) {
          return { name: src.name, ok: false, scanned: 0, items: [], error: String((e && e.message) || e) };
        }
      }),
      (async () => {
        try {
          const txt = await fetchText(CMS_URL, 10000);
          const items = parseBinanceCms(JSON.parse(txt), now);
          return { name: "币安官方公告", ok: true, scanned: items.length, items };
        } catch (e) {
          return { name: "币安官方公告", ok: false, scanned: 0, items: [], error: String((e && e.message) || e) };
        }
      })(),
      ...FEEDS.map(async (feed) => {
        try {
          const xml = await fetchText(feed.url);
          const { scanned, items: feedItems } = parseFeedItems(xml, { zh: feed.zh });
          const items = [];
          for (const fi of feedItems) {
            const line = classify(fi.title, fi.title + " " + fi.summary);
            if (!line) continue;
            items.push({ ...fi, source: feed.name, line, symbol: extractSymbol(fi.title),
              extracted: extractFields(fi.title + " " + fi.summary).extracted });
          }
          return { name: feed.name, ok: true, scanned, items };
        } catch (e) {
          return { name: feed.name, ok: false, scanned: 0, items: [], error: String((e && e.message) || e) };
        }
      }),
    ];
    const results = await Promise.all(jobs);
    lastSources = results.map((r) => ({ name: r.name, ok: r.ok, scanned: r.scanned,
      matched: 0, ...(r.ok ? {} : { error: r.error }) }));
    if (!results.some((r) => r.ok)) throw new Error("全部 Alpha 源抓取失败：" +
      results.map((r) => r.name + " " + (r.error || "?")).join("；"));

    // 时间门：近 30 天；actionable 预告窗口放宽到未来 7 天(Foresight
    // 预告+AlphaCoinLab 未来 listingTime 都算 upcoming,>2天不丢弃);
    // 占位币种过去只留 2 天、未来 listing 7 天内保留。
    const inWindow = (it) => {
      const start = parseClaimStart(it.title, it.summary, it.publishedAt);
      it.claimStartAt = it.claimStartAt || start || it.publishedAt;
      if (it.placeholder && now - it.publishedAt > 2 * 86400000) return false;
      return now - it.publishedAt <= WINDOW_MS && it.claimStartAt - now <= 7 * 86400000;
    };
    // 去重：符号+北京日期（正式事件）优先于同日无符号预告；其余标题指纹。
    // 源优先级即 results 顺序：AlphaCoinLab > Foresight > MarsBit > 官方公告 > RSS。
    const symbolDay = new Set();
    for (const r of results) for (const it of r.items) {
      if (it.symbol && inWindow(it)) symbolDay.add(it.symbol + "@" + bjDateKey(it.claimStartAt));
    }
    const seenFp = new Set(), seenSymDay = new Set();
    const items = [], sources = [];
    for (const r of results) {
      let matched = 0;
      for (const it of r.items) {
        if (!inWindow(it)) continue;
        const symDay = it.symbol ? it.symbol + "@" + bjDateKey(it.claimStartAt) : null;
        if (symDay && seenSymDay.has(symDay)) continue;
        // 同日已有带符号正式事件时，抑制无符号预告（将于/待公布/具体币种另行公布）
        if (!it.symbol && it.line === "alpha" && it.kind !== "announcement" &&
            /将于|待公布|另行公布|具体.*币种/.test(it.title + " " + (it.summary || "")) &&
            [...symbolDay].some((k) => k.endsWith("@" + bjDateKey(it.claimStartAt)))) continue;
        const fp = fingerprint(it.title);
        if (!fp || seenFp.has(fp)) continue;
        seenFp.add(fp);
        if (symDay) seenSymDay.add(symDay);
        matched++;
        const status = deriveStatus(it, now);
        items.push({ ...it, placeholder: undefined, status, statusLabel: STATUS_LABEL[status],
          actionable: status === "claimable" || status === "upcoming",
          unverifiedFields: Object.keys(it.extracted).filter((k) => it.extracted[k] == null) });
      }
      sources.push({ name: r.name, ok: r.ok, scanned: r.scanned, matched,
        ...(r.ok ? {} : { error: r.error }) });
    }
    const rank = { claimable: 0, upcoming: 1, listed: 2, expired: 2 };
    items.sort((a, b) => rank[a.status] - rank[b.status] ||
      (a.status === "upcoming" ? a.claimStartAt - b.claimStartAt : b.publishedAt - a.publishedAt));
    const counts = { claimable: 0, upcoming: 0, listed: 0, expired: 0 };
    for (const it of items) counts[it.status]++;
    // 新鲜申领/即将口径(2026-12-28):actionable只含claimable+upcoming,
    // freshness明示最新条目年龄;无新鲜申领如实0,不拿listed/expired凑。
    // freshness 只算已发布条目:未来 listingTime 是 upcoming 不是已发布
    // 新鲜度,不许把 latestAgeSec 压成 0 假新鲜;nextUpcomingAt 单列。
    const latestItemPublishedAt = items.reduce((m, i) =>
      i.publishedAt && i.publishedAt <= now ? Math.max(m, i.publishedAt) : m, 0) || null;
    // Alpha 新鲜度只认官方公告原文发布时间(kind=announcement,币安CMS);
    // Foresight/AlphaCoinLab/新闻转述再新只进 latestItemPublishedAt。
    const latestPublishedAt = items.reduce((m, i) =>
      i.kind === "announcement" && i.publishedAt && i.publishedAt <= now
        ? Math.max(m, i.publishedAt) : m, 0) || null;
    const actionable = items.filter((i) => i.actionable);
    const nextUpcomingAt = actionable.filter((i) => i.status === "upcoming")
      .reduce((m, i) => m == null ? i.claimStartAt : Math.min(m, i.claimStartAt), null);
    const tgItems = (results.find((r) => r.name === "币安钱包官方 TG") || {}).items || [];
    const tgMeta = { latest_tg_post_id: tgItems.newestPostId ?? null,
      latest_tg_post_at: tgItems.newestAt ? new Date(tgItems.newestAt).toISOString() : null,
      latest_tg_alpha_id: tgItems.newestAlphaId ?? null,
      latest_tg_alpha_at: tgItems.newestAlphaAt ? new Date(tgItems.newestAlphaAt).toISOString() : null };
    const gapHours = latestPublishedAt ? Math.round((now - latestPublishedAt) / 360000) / 10 : null;
    const officialGap = !actionable.length && gapHours != null && gapHours > 6;
    const body = {
      ok: true, source: SOURCE_LABEL, fetchedAt: new Date().toISOString(),
      windowDays: 30, counts, items: items.slice(0, MAX_ITEMS), sources, note: NOTE,
      actionable: actionable.slice(0, MAX_ITEMS),
      freshness: { latestPublishedAt: latestPublishedAt ? new Date(latestPublishedAt).toISOString() : null,
        latestAgeSec: latestPublishedAt ? Math.max(0, Math.round((now - latestPublishedAt) / 1000)) : null,
        actionableCount: actionable.length,
        actionableByStatus: { claimable: counts.claimable, upcoming: counts.upcoming },
        nextUpcomingAt: nextUpcomingAt ? new Date(nextUpcomingAt).toISOString() : null,
        latestItemPublishedAt: latestItemPublishedAt ? new Date(latestItemPublishedAt).toISOString() : null,
        officialLatestPublishedAt: latestPublishedAt ? new Date(latestPublishedAt).toISOString() : null,
        freshnessBasis: "latestPublishedAt/latestAgeSec只认币安官方公告原文发布时间;转述聚合最新见latestItemPublishedAt,不算Alpha官方新鲜",
        actionableBasis: "actionable=claimable(开放后24h内推算)+upcoming(Foresight预告开放时间/AlphaCoinLab未来listingTime在未来7天内);listed/expired仅资讯不算;当前0即如实0",
        official_gap: officialGap, gap_hours: gapHours,
        ...tgMeta,
        gap_reason: officialGap
          ? "official_gap:官方Alpha空窗" + gapHours + "h,最近Alpha公告" +
            new Date(latestPublishedAt).toISOString() + ",TG最新帖#" +
            (tgMeta.latest_tg_post_id ?? "?") + "(非Alpha),最新Alpha帖#" +
            (tgMeta.latest_tg_alpha_id ?? "?") + ";采集正常,非漏抓,不降级口径"
          : null,
        note: actionable.length ? "有可领取/即将开放(推算口径,以币安App为准)"
          : "当前无可领取/即将开放Alpha事件,listed/expired仅资讯不算机会" },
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
        stale.note = (stale.note || NOTE) + "（Alpha 源抓取失败，显示缓存结果）";
        return json(stale);
      } catch (e2) { /* 缓存损坏则走错误返回 */ }
    }
    return json({
      ok: false, source: SOURCE_LABEL, fetchedAt: new Date().toISOString(),
      error: String((e && e.message) || e), items: [], sources: lastSources || [], note: NOTE,
    }, 502);
  }
}

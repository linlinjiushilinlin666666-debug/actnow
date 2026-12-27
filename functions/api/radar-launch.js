// AI 机会雷达 · 币安打新项目卡聚合（只读，不代签、不自动申购）
// 数据源（两路并行，任一路失败只标该源状态、不塌整接口）：
// 1) 币安官方公告公开接口 bapi/composite/v1/public/cms/article/list/query
//    按标题关键词归入 Launchpool / Megadrop / HODLer / Alpha 空投 /
//    铸造·Mint / 钱包 TGE（原有逻辑保留，近 120 天进队列、旧公告计 stale）。
// 2) Alpha 日历：同源内部 fetch context origin 的 /api/radar-alpha
//    （AlphaCoinLab 聚合 + Foresight + 新闻 + 官方公告的近 30 天事件），
//    补上公告目录里没有的 Alpha 空投/钱包 TGE 日历条目，避免 items 全空。
// 链接安全：公告链接只由接口返回的 code 拼 binance.com 官方域名并校验
// hostname；Alpha 日历条目保留其原文 link 并标注 source，不冒充官方公告。
// 三区展示：zone=participable（可参与/即将开始，仅 claimable/upcoming）、
// zone=listed_info（已上线·仅资讯：listed/announced/下线公告/旧交易赛等
// canParticipate=false，不叫进行中、不算机会数）、zone=expired（已过期）。
// 顶层 zones 给三区数组，items 为合并全量；active 仅作兼容别名=participable。
// 字段口径：pointsThreshold/pointsCost/amount/deadlineText 为原文提取，
// 提取不到为 null 并列入 unverifiedFields；estimatedValue 无可靠数据源时
// 一律 null + 「待核实」标注，不编估值。calendarDate 为北京时间日期。
// 口径：Alpha 积分确认走币安 App 本人点；Agentic Wallet 交易 Alpha
// 代币不计 Alpha 积分。本接口只聚合信息，不承诺自动申购/自动领取。

const HEADERS = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  accept: "application/json",
};
const CMS_URL =
  "https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=50";
const MAX_ITEMS = 60;
const ANNOUNCEMENT_WINDOW_MS = 120 * 86400000;

const LINES = [
  { key: "launchpool", label: "Launchpool", re: /launchpool/i },
  { key: "megadrop", label: "Megadrop", re: /megadrop/i },
  { key: "hodler", label: "HODLer 空投", re: /hodler/i },
  { key: "alpha", label: "Alpha 空投", re: /alpha.*(airdrop|tge)|airdrop.*alpha/i },
  { key: "mint", label: "铸造/Mint", re: /\bmint\b|铸造/i },
  { key: "tge", label: "钱包 TGE", re: /\b(pre-?tge|tge)\b/i },
];
const LINE_LABEL = Object.fromEntries(LINES.map((l) => [l.key, l.label]));
// 排除非打新公告：交易大赛、下架移除、已完成分发
const EXCLUDE = /trading competition|will remove|delist|has completed|distribution.*concluded|program has now concluded/i;

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function officialLink(code) {
  if (!/^[a-z0-9]+$/i.test(String(code || ""))) return null;
  const u = new URL("https://www.binance.com/en/support/announcement/detail/" + code);
  return u.hostname === "www.binance.com" ? u.href : null;
}

// 北京时间日期 YYYY-MM-DD（calendarDate 口径）；无效时间返回 null 不猜。
export function bjCalendarDate(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n + 8 * 3600000).toISOString().slice(0, 10);
}

function fingerprint(title) {
  return String(title || "").toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

// estimatedValue 只透传上游已有的有限数值/非空字符串；没有就是 null 待核实。
function pickEstimatedValue(it) {
  const raw = it && (it.estimatedValue != null ? it.estimatedValue
    : it.estimatedValueUsd != null ? it.estimatedValueUsd
    : it.extracted && it.extracted.estimatedValue);
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  return null;
}

function unverifiedOf(fields) {
  return Object.keys(fields).filter((k) => fields[k] == null);
}

// ---- 公告目录解析（原有逻辑：关键词归线 + 排除 + 官方链接校验 + 120 天窗）----
export function parseAnnouncementItems(payload, now) {
  const catalogs = (payload && payload.data && payload.data.catalogs) || [];
  const seen = new Set();
  const matched = [];
  for (const cat of catalogs) {
    for (const a of cat.articles || []) {
      if (!a || !a.title || seen.has(a.code)) continue;
      if (EXCLUDE.test(a.title)) continue;
      const line = LINES.find((l) => l.re.test(a.title));
      if (!line) continue;
      const link = officialLink(a.code);
      if (!link) continue;
      seen.add(a.code);
      const releaseDate = Number(a.releaseDate) || null;
      const fields = {
        pointsThreshold: null, pointsCost: null, amount: null,
        deadlineText: null, estimatedValue: null,
      };
      matched.push({
        line: line.key,
        lineLabel: line.label,
        // 公告只证明已发布，参与窗口未知，不冒充进行中
        status: "announced",
        statusLabel: "公告已发布·窗口待核实",
        zone: "listed_info",
        zoneLabel: "已上线·仅资讯",
        canParticipate: false,
        participationLabel: "窗口待核实·不等于可参与",
        symbol: null,
        title: a.title,
        catalog: cat.catalogName || "",
        source: "币安官方公告",
        sourceKey: "binance-announcements",
        releaseDate,
        publishedAt: releaseDate,
        claimStartAt: null,
        calendarAt: releaseDate,
        calendarDate: bjCalendarDate(releaseDate),
        announcementUrl: link,
        link,
        ...fields,
        estimatedValueNote: "待核实：公告未给可核估值，不编",
        unverifiedFields: unverifiedOf(fields),
      });
    }
  }
  matched.sort((a, b) => (b.releaseDate || 0) - (a.releaseDate || 0));
  // 只把近 120 天的公告放进队列，过期项目不冒充在售窗口；旧公告计数如实回报。
  const cutoff = now - ANNOUNCEMENT_WINDOW_MS;
  const items = matched.filter((i) => (i.releaseDate || 0) >= cutoff);
  return { items, staleCount: matched.length - items.length, matched: matched.length };
}

// ---- Alpha 日历条目映射（/api/radar-alpha 的 items → launch 统一字段）----
export function mapAlphaCalendarItem(it) {
  if (!it || !it.title) return null;
  const ex = it.extracted || {};
  const line = it.line === "tge" ? "tge" : "alpha";
  const claimStartAt = Number(it.claimStartAt) || null;
  const publishedAt = Number(it.publishedAt) || null;
  const calendarAt = claimStartAt || publishedAt;
  const link = /^https?:\/\//.test(String(it.link || "")) ? it.link : null;
  const fields = {
    pointsThreshold: ex.pointsThreshold != null ? ex.pointsThreshold
      : it.pointsThreshold != null ? it.pointsThreshold : null,
    pointsCost: ex.pointsCost != null ? ex.pointsCost
      : it.pointsCost != null ? it.pointsCost : null,
    amount: ex.amount != null ? ex.amount : it.amount != null ? it.amount : null,
    deadlineText: ex.deadlineText != null ? ex.deadlineText
      : it.deadlineText != null ? it.deadlineText : null,
    estimatedValue: pickEstimatedValue(it),
  };
  // 下线/移除公告与交易大赛即使未过期也只是资讯，绝不进可参与区
  const infoOnly = /下线|移除|delist|will remove|交易大赛|trading competition/i.test(it.title);
  const zone = it.status === "expired" ? "expired"
    : !infoOnly && (it.status === "claimable" || it.status === "upcoming") ? "participable"
    : "listed_info";
  return {
    line,
    lineLabel: it.kind === "announcement" ? "官方公告" : LINE_LABEL[line],
    kind: it.kind || null,
    status: it.status || "unknown",
    statusLabel: it.statusLabel || it.status || "状态待核实",
    zone,
    zoneLabel: zone === "expired" ? "已过期·不可参与"
      : zone === "participable" ? "可参与/即将开始" : "已上线·仅资讯",
    canParticipate: zone === "participable" && it.status === "claimable",
    participationLabel: infoOnly ? "下线/比赛资讯·不可参与，不算机会"
      : it.status === "claimable" ? "可领取窗口内（推算）"
      : it.status === "upcoming" ? "即将开放·尚未可参与"
      : it.status === "expired" ? "已过期·不可参与"
      : it.status === "listed" ? "已上线·无申领窗口信息，不等于可领取"
      : "状态待核实·不等于可参与",
    symbol: it.symbol || null,
    title: it.title,
    catalog: it.source || "Alpha 日历",
    source: it.source || "Alpha 日历（/api/radar-alpha）",
    sourceKey: "alpha-calendar",
    summary: it.summary || "",
    releaseDate: calendarAt,
    publishedAt,
    claimStartAt,
    calendarAt,
    calendarDate: bjCalendarDate(calendarAt),
    // announcementUrl 只给 binance.com 官方链接，第三方原文走 link
    announcementUrl: link && /^https:\/\/www\.binance\.com\//.test(link) ? link : null,
    link,
    ...fields,
    estimatedValueNote: fields.estimatedValue == null
      ? "待核实：无可靠估值数据，不编" : "上游估值，参与前以官方/App 为准",
    unverifiedFields: unverifiedOf(fields),
  };
}

const STATUS_RANK = { claimable: 0, upcoming: 1, announced: 2, listed: 3, expired: 4, unknown: 5 };

// 合并两路并去重（同 link 或同标题指纹只留一条，Alpha 日历字段更全优先），
// 排序：可领取 > 即将开放 > 公告 > 已上线 > 已过期，同档按日历时间倒序
// （upcoming 按开放时间正序，近的在前）。
export function mergeLaunchItems(alphaItems, announcementItems) {
  const seenLink = new Set(), seenFp = new Set();
  const items = [];
  let alphaCount = 0, announcementCount = 0;
  const take = (it, isAlpha) => {
    if (!it) return;
    const linkKey = it.link ? it.link.replace(/\/$/, "").toLowerCase() : null;
    const fp = fingerprint(it.title);
    if ((linkKey && seenLink.has(linkKey)) || (fp && seenFp.has(fp))) return;
    if (linkKey) seenLink.add(linkKey);
    if (fp) seenFp.add(fp);
    items.push(it);
    if (isAlpha) alphaCount++; else announcementCount++;
  };
  for (const it of alphaItems || []) take(it, true);
  for (const it of announcementItems || []) take(it, false);
  items.sort((a, b) => {
    const rank = (STATUS_RANK[a.status] != null ? STATUS_RANK[a.status] : 5) -
      (STATUS_RANK[b.status] != null ? STATUS_RANK[b.status] : 5);
    if (rank) return rank;
    if (a.status === "upcoming") return (a.calendarAt || 0) - (b.calendarAt || 0);
    return (b.calendarAt || 0) - (a.calendarAt || 0);
  });
  return { items: items.slice(0, MAX_ITEMS), alphaCount, announcementCount };
}

export function buildLaunchCounts(items, staleCount, alphaCount, announcementCount) {
  const byLine = {}, byStatus = {}, zones = { participable: 0, listed_info: 0, expired: 0 };
  for (const it of items) {
    byLine[it.line] = (byLine[it.line] || 0) + 1;
    byStatus[it.status] = (byStatus[it.status] || 0) + 1;
    zones[zones[it.zone] != null ? it.zone : "listed_info"]++;
  }
  return {
    total: items.length,
    alphaCalendar: alphaCount,
    announcement: announcementCount,
    stale: staleCount || 0,
    participable: zones.participable,
    listedInfo: zones.listed_info,
    claimable: byStatus.claimable || 0,
    upcoming: byStatus.upcoming || 0,
    listed: byStatus.listed || 0,
    expired: byStatus.expired || 0,
    announced: byStatus.announced || 0,
    zones,
    byLine, byStatus,
  };
}

async function fetchJson(fetchImpl, url, timeoutMs, headers) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs || 10000);
  try {
    const r = await fetchImpl(url, { headers: headers || HEADERS, signal: ctrl.signal });
    if (!r.ok) throw new Error("http " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

// 两路并行采集；任一路失败只标源状态，另一路照常出数。fetchImpl/origin
// 可注入供单测模拟（线上 origin 取 context.request.url 的 origin）。
export async function collectLaunch({ origin, fetchImpl, now } = {}) {
  const doFetch = fetchImpl || fetch;
  const ts = now || Date.now();

  const announcementJob = (async () => {
    const payload = await fetchJson(doFetch, CMS_URL, 10000);
    return parseAnnouncementItems(payload, ts);
  })();
  const alphaJob = (async () => {
    if (!origin) throw new Error("无 context origin，无法同源内部 fetch /api/radar-alpha");
    const url = new URL("/api/radar-alpha", origin).href;
    const payload = await fetchJson(doFetch, url, 12000, { accept: "application/json" });
    if (!payload || payload.ok === false || !Array.isArray(payload.items))
      throw new Error("Alpha 日历接口返回异常" +
        (payload && payload.error ? "：" + String(payload.error).slice(0, 80) : ""));
    return payload;
  })();
  const [annRes, alphaRes] = await Promise.allSettled([announcementJob, alphaJob]);

  const announcementItems = annRes.status === "fulfilled" ? annRes.value.items : [];
  const staleCount = annRes.status === "fulfilled" ? annRes.value.staleCount : 0;
  const alphaPayload = alphaRes.status === "fulfilled" ? alphaRes.value : null;
  const alphaItems = alphaPayload
    ? alphaPayload.items.map(mapAlphaCalendarItem).filter(Boolean) : [];

  const merged = mergeLaunchItems(alphaItems, announcementItems);
  const counts = buildLaunchCounts(merged.items, staleCount,
    merged.alphaCount, merged.announcementCount);

  const sources = [
    {
      key: "alpha-calendar",
      name: "Alpha 日历（同源 /api/radar-alpha）",
      ok: alphaRes.status === "fulfilled",
      reachable: alphaRes.status === "fulfilled",
      state: alphaRes.status !== "fulfilled" ? "failed"
        : merged.alphaCount ? "ok" : "empty",
      count: merged.alphaCount,
      matched: alphaItems.length,
      ...(alphaPayload ? {
        upstreamCounts: alphaPayload.counts || null,
        upstreamFetchedAt: alphaPayload.fetchedAt || null,
        upstreamSources: Array.isArray(alphaPayload.sources)
          ? alphaPayload.sources.map((s) => ({
              name: s.name, ok: !!s.ok, scanned: s.scanned || 0,
              matched: s.matched || 0, ...(s.error ? { error: s.error } : {}),
            })) : [],
      } : { error: String(alphaRes.reason && alphaRes.reason.message || alphaRes.reason).slice(0, 120) }),
      note: alphaRes.status === "fulfilled"
        ? "近 30 天 Alpha 空投/钱包 TGE 日历（状态为推算，领取以币安 App 为准）"
        : "Alpha 日历源失败，本轮只剩公告目录，不据此判断无 Alpha 项目",
    },
    {
      key: "binance-announcements",
      name: "币安官方公告目录（binance.com）",
      ok: annRes.status === "fulfilled",
      reachable: annRes.status === "fulfilled",
      state: annRes.status !== "fulfilled" ? "failed"
        : merged.announcementCount ? "ok" : "empty",
      count: merged.announcementCount,
      matched: annRes.status === "fulfilled" ? annRes.value.matched : 0,
      staleCount,
      ...(annRes.status === "fulfilled" ? {}
        : { error: String(annRes.reason && annRes.reason.message || annRes.reason).slice(0, 120) }),
      note: "Launchpool/Megadrop/HODLer 等公告线，近 120 天进队列；Alpha 空投申领公告不进公告目录",
    },
  ];

  const participableItems = merged.items.filter((i) => i.zone === "participable");
  const listedInfoItems = merged.items.filter((i) => i.zone === "listed_info");
  const expiredItems = merged.items.filter((i) => i.zone === "expired");
  const activeItems = participableItems; // 兼容别名：只含可参与/即将开始，不含资讯
  const anyOk = sources.some((s) => s.ok);
  return {
    ok: anyOk,
    partial: anyOk && sources.some((s) => !s.ok),
    source: "Alpha 日历（/api/radar-alpha）+ 币安官方公告目录（binance.com）",
    fetchedAt: new Date(ts).toISOString(),
    counts,
    sources,
    staleCount,
    items: merged.items,
    // 三区：可参与/即将开始、已上线·仅资讯、已过期；资讯不算机会数
    zones: {
      participable: { label: "可参与/即将开始", count: participableItems.length, items: participableItems },
      listed_info: { label: "已上线·仅资讯", count: listedInfoItems.length, items: listedInfoItems },
      expired: { label: "已过期·不可参与", count: expiredItems.length, items: expiredItems },
      active: { label: "可参与/即将开始", count: participableItems.length, items: participableItems },
    },
    participableItems, listedInfoItems, activeItems, expiredItems,
    note: "合并 Alpha 日历与币安公告目录并分三区（zones.participable 可参与/即将开始、zones.listed_info 已上线·仅资讯、zones.expired 已过期；"
      + "资讯/过期条目 canParticipate=false，下线公告与旧交易赛不进可参与区、不算机会数，只有 claimable 可领取）：Alpha 空投/钱包 TGE 以日历条目为准"
      + "（门槛/扣分/数量原文提取、提取不到标待核实，estimatedValue 无数据为 null 不编），"
      + "Launchpool/Megadrop/HODLer 看公告条目；任一源失败见 sources 状态、另一源照常出数，"
      + "源失败或本轮 0 条不等于没有项目。Alpha 积分确认须在币安 App 本人点，"
      + "Agentic Wallet 交易 Alpha 代币不计 Alpha 积分；不自动申购、不自动领取。",
    ...(anyOk ? {} : { error: "Alpha 日历与币安公告目录均抓取失败，见 sources" }),
  };
}

export async function onRequest(context) {
  let origin = null;
  try { origin = new URL(context.request.url).origin; } catch (e) { origin = null; }
  const body = await collectLaunch({ origin });
  return json(body, body.ok ? 200 : 502);
}

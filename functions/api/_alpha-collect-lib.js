// Alpha 换源（2026-12-28）：GitHub Actions 采集停跑，alpha/health fresh_ok 0/16
// （16 个 prod 组件全是 Actions 的 EVM pairs/v3/clanker/launchpad/snapshot/
// pumpportal，最后采集 01:03Z 后无上报）。替代路线：CF Pages 可直跑的公开源
// 搭车 hub-ingest（Worker scheduled 每 15 分钟一轮）轻量采集，写 alpha_radar
// .system_health + raw_items。源选型以线上 /api/radar-alpha 同批源在 CF 边缘
// 实测为准（2026-12-28 10:11 CST：AlphaCoinLab scanned20/Foresight 20/
// MarsBit 20/币安官方公告 6/PANews 100 全 ok；CryptoSlate 429 不接）。
// 真实性口径（不造 heartbeat）：
// - status 只由本轮真实抓取+解析决定：fetch 失败=down、抓到但解析 0 条
//   =degraded(parse_zero，页面结构可能已变)、scanned>0=ok；matched=0
//   （如 PANews 本轮无 Alpha 条目）不降级，scanned 证明源活且可解析。
// - lag_seconds=源内最新条目年龄（内容新鲜度），collect_latency_ms=实测耗时。
// - raw_items 只写 Alpha 相关 matched 条目，content_hash 唯一+ignore-duplicates
//   去重，重复轮次不灌水；不写 events（归并/状态机仍归 pipeline，不绕过）。
// - 旧 16 个 Actions 组件不改名不隐藏，继续 stale 明示；fresh_ok 分子只涨
//   本批真实采集的 collector-cf-*（期望周期 900s，见 _alpha-read-lib）。
import {
  parseAlphaCoinLab, parseForesight, parseMarsBit, parseBinanceCms,
  parseBinanceWalletTg,
  parseFeedItems, classify, extractSymbol, extractFields,
} from "./radar-alpha.js";

const CMS_URLS = [
  "https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=50",
  // CF 出口对 list/query 间歇 401/403(auth)时,单 catalog 端点作官方备用;
  // 48=Latest Binance News,93=Latest Activities,128=Crypto Airdrop。
  "https://www.binance.com/bapi/composite/v1/public/cms/article/catalog/list/query?catalogId=128&pageNo=1&pageSize=20",
  "https://www.binance.com/bapi/composite/v1/public/cms/article/catalog/list/query?catalogId=93&pageNo=1&pageSize=20",
  "https://www.binance.com/bapi/composite/v1/public/cms/article/catalog/list/query?catalogId=48&pageNo=1&pageSize=20",
];
const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  accept: "application/json, text/plain, */*",
  "accept-language": "en-US,en;q=0.9",
  referer: "https://www.binance.com/en/support/announcement",
  clienttype: "web",
};
const MAX_RAW_PER_SOURCE = 10;
const FETCH_TIMEOUT_MS = 8000; // PANews RSS 本机实测 5.4s，留余量；5 源并行

// parse(text, now) -> { scanned, items, newestAt }
// items: { title, link, source, publishedAt, line, symbol, summary, extracted }
// scanned=源内可解析条目总数（健康判据），items=其中 Alpha 相关 matched。
export const CF_SOURCES = [
  { component: "collector-cf-binance-cms", sourceName: "cf-binance-cms",
    sourceType: "exchange", url: CMS_URLS[0], urls: CMS_URLS, headers: BROWSER_HEADERS,
    parse(text, now) {
      const payload = JSON.parse(text);
      // catalog/list/query 备用端点形状 {data:{articles:[...]}},归一成 catalogs
      const catalogs = payload?.data?.catalogs ||
        (Array.isArray(payload?.data?.articles)
          ? [{ catalogId: 0, articles: payload.data.articles }] : null);
      if (!Array.isArray(catalogs)) throw new Error("binance_bad_shape");
      let scanned = 0, newestAt = null;
      for (const cat of catalogs) for (const a of cat.articles || []) {
        scanned++;
        const t = Number(a?.releaseDate) || null;
        if (t && (!newestAt || t > newestAt)) newestAt = t;
      }
      const cmsItems = parseBinanceCms({ data: { catalogs } }, now);
      return { scanned, items: cmsItems, newestAt,
        meta: { latest_cms_article_at: newestAt ? new Date(newestAt).toISOString() : null,
          latest_cms_alpha_at: cmsItems.length ? new Date(Math.max(...cmsItems.map((i) => i.publishedAt || 0))).toISOString() : null } };
    } },
  { component: "collector-cf-binance-wallet-tg", sourceName: "cf-binance-wallet-tg",
    sourceType: "exchange", url: "https://t.me/s/binance_wallet_announcements",
    parse(text) {
      const items = parseBinanceWalletTg(text);
      // newestAt=频道最新消息(不限 Alpha),lag 真实反映官方频道活跃度;
      // matched 只含 Alpha 空投/Pre-TGE 条,无新轮次时 matched 旧条去重不灌水。
      return { scanned: items.scanned ?? items.length, items: [...items],
        newestAt: items.newestAt ?? null,
        meta: { latest_tg_post_id: items.newestPostId ?? null,
          latest_tg_post_at: items.newestAt ? new Date(items.newestAt).toISOString() : null,
          latest_tg_alpha_id: items.newestAlphaId ?? null,
          latest_tg_alpha_at: items.newestAlphaAt ? new Date(items.newestAlphaAt).toISOString() : null } };
    } },
  { component: "collector-cf-alphacoinlab", sourceName: "cf-alphacoinlab",
    sourceType: "social", url: "https://alphacoinlab.com/",
    parse(text) {
      const items = parseAlphaCoinLab(text);
      return { scanned: items.length, items,
        newestAt: items.reduce((m, i) => Math.max(m, i.publishedAt || 0), 0) || null };
    } },
  { component: "collector-cf-foresight", sourceName: "cf-foresight",
    sourceType: "social", url: "https://foresightnews.pro/timeline/detail/250",
    parse(text, now) {
      const items = parseForesight(text, now);
      return { scanned: items.length, items,
        newestAt: items.reduce((m, i) => Math.max(m, i.publishedAt || 0), 0) || null };
    } },
  { component: "collector-cf-marsbit", sourceName: "cf-marsbit",
    sourceType: "social", url: "https://news.marsbit.co/flash",
    parse(text) {
      const items = parseMarsBit(text);
      // newestAt 取全站最新快讯（flash id 前14位=北京时间戳），matched=0
      // 时 lag 仍真实反映源内容新鲜度，不留 null 冒充无数据。
      const ts = String(text || "").match(/flash\/(\d{14})/)?.[1];
      const newestAt = ts ? Date.parse(ts.slice(0, 4) + "-" + ts.slice(4, 6) + "-" +
        ts.slice(6, 8) + "T" + ts.slice(8, 10) + ":" + ts.slice(10, 12) + ":" +
        ts.slice(12, 14) + "+08:00") : null;
      return { scanned: items.scanned ?? items.length, items: [...items],
        newestAt: Number.isFinite(newestAt) ? newestAt : null };
    } },
  { component: "collector-cf-okx-ann", sourceName: "cf-okx-ann",
    sourceType: "exchange",
    url: "https://www.okx.com/api/v5/support/announcements?annType=announcements-new-listings",
    headers: BROWSER_HEADERS,
    parse(text, now) {
      const payload = JSON.parse(text);
      const details = payload?.data?.[0]?.details;
      if (!Array.isArray(details)) throw new Error("okx_bad_shape");
      const items = [];
      let newestAt = null;
      for (const d of details) {
        const publishedAt = Number(d?.pTime) || null;
        if (publishedAt && (!newestAt || publishedAt > newestAt)) newestAt = publishedAt;
        const line = classify(d?.title, d?.title);
        if (!line || !d?.url) continue;
        items.push({ title: d.title, link: d.url, source: "OKX官方公告",
          publishedAt, line, symbol: extractSymbol(d.title),
          extracted: extractFields(d.title).extracted });
      }
      return { scanned: details.length, items, newestAt };
    } },
  { component: "collector-cf-panews", sourceName: "cf-panews",
    sourceType: "social", url: "https://rss.panewslab.com/zh/gtimg/rss",
    parse(text) {
      const { scanned, items: feedItems } = parseFeedItems(text, { zh: true });
      const items = [];
      for (const fi of feedItems) {
        const line = classify(fi.title, fi.title + " " + fi.summary);
        if (!line) continue;
        items.push({ ...fi, source: "PANews", line, symbol: extractSymbol(fi.title),
          extracted: extractFields(fi.title + " " + fi.summary).extracted });
      }
      return { scanned, items,
        newestAt: feedItems.reduce((m, i) => Math.max(m, i.publishedAt || 0), 0) || null };
    } },
];

async function fetchText(fetchImpl, url, extraHeaders) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetchImpl(url, {
      headers: { "User-Agent": "Mozilla/5.0 ActNow",
        accept: "text/html, application/rss+xml, application/xml, text/xml, application/json",
        ...(extraHeaders || {}) },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error("http_" + r.status);
    return await r.text();
  } finally { clearTimeout(timer); }
}

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 单源采集（纯抓取+解析，不写库）：失败如实 down/degraded，绝不回 ok。
export async function collectCfSource(def, { fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const t0 = Date.now();
  try {
    // 多端点源(如币安 CMS)逐个试:401/403/429/5xx 换下一官方端点,
    // 全部失败才 down 且 error 带每端点状态,不拿旧数据冒充新鲜。
    const urls = def.urls?.length ? def.urls : [def.url];
    let text = null, lastErr = null;
    for (const u of urls) {
      try { text = await fetchText(fetchImpl, u, def.headers); break; }
      catch (e) {
        lastErr = e;
        if (!/http_(401|403|429|5\d\d)/.test(String(e?.message || e))) throw e;
      }
    }
    if (text == null) throw lastErr || new Error("fetch_failed");
    const { scanned, items, newestAt, meta } = def.parse(text, now);
    const latencyMs = Date.now() - t0;
    if (!scanned) return { component: def.component, status: "degraded",
      scanned: 0, matched: 0, items: [], newestAt: null, latencyMs,
      error: "parse_zero:抓取成功但解析0条,页面结构可能已变" };
    return { component: def.component, status: "ok", scanned,
      matched: items.length, items, newestAt, latencyMs, error: null, meta: meta || null };
  } catch (e) {
    return { component: def.component, status: "down", scanned: 0, matched: 0,
      items: [], newestAt: null, latencyMs: Date.now() - t0,
      error: String((e && e.message) || e).slice(0, 200) };
  }
}

function alphaRest(env, fetchImpl) {
  const url = env?.SUPABASE_URL, key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const base = `${String(url).replace(/\/$/, "")}/rest/v1`;
  return async (path, { body, prefer, method = "POST" } = {}) => {
    const res = await fetchImpl(`${base}/${path}`, {
      method,
      headers: { apikey: key, authorization: `Bearer ${key}`,
        "Accept-Profile": "alpha_radar", "Content-Profile": "alpha_radar",
        "content-type": "application/json", ...(prefer ? { Prefer: prefer } : {}) },
      ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) throw new Error(`postgrest_${res.status}:${text.slice(0, 160)}`);
    try { return text ? JSON.parse(text) : null; } catch { return null; }
  };
}

// hub-ingest 搭车入口：并行采 5 源 -> 批量写 health -> matched 写 raw_items。
// 任一步失败如实回 error，不抛（不阻断 hub 落库与打狗搭车）。
export async function collectAlphaCf({ env, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const rest = alphaRest(env, fetchImpl);
  if (!rest) return { ok: false, configured: false, error: "db_not_configured", sources: [] };
  const results = await Promise.all(
    CF_SOURCES.map((def) => collectCfSource(def, { fetchImpl, now })));
  const checkedAt = new Date(now).toISOString();
  const healthRows = results.map((r) => ({
    component: r.component, status: r.status,
    lag_seconds: r.newestAt ? Math.max(0, Math.round((now - r.newestAt) / 1000)) : null,
    collect_latency_ms: r.latencyMs,
    error: r.status === "ok" ? (r.meta ? "meta:" + JSON.stringify(r.meta) : null) : r.error,
    checked_at: checkedAt,
  }));
  let healthWritten = 0, healthError = null;
  try {
    await rest("system_health", { body: healthRows, prefer: "return=minimal" });
    healthWritten = healthRows.length;
  } catch (e) { healthError = String((e && e.message) || e).slice(0, 200); }

  let rawAttempted = 0, rawInserted = null, rawError = null;
  try {
    const rows = [];
    for (let i = 0; i < CF_SOURCES.length; i++) {
      const def = CF_SOURCES[i];
      for (const it of results[i].items.slice(0, MAX_RAW_PER_SOURCE)) {
        const externalId = it.link || it.title;
        rows.push({
          source_type: def.sourceType, source_name: def.sourceName,
          source_url: it.link ?? null, external_id: externalId,
          content_hash: await sha256Hex(
            [def.sourceName, externalId, it.title, it.publishedAt].join("|")),
          payload: { title: it.title, link: it.link ?? null, source: it.source,
            line: it.line, symbol: it.symbol ?? null, summary: it.summary ?? null,
            extracted: it.extracted ?? null, via: "cf-hub-ingest" },
          source_time: it.publishedAt ? new Date(it.publishedAt).toISOString() : null,
          confirmation: "PENDING",
        });
      }
    }
    rawAttempted = rows.length;
    if (rows.length) {
      const inserted = await rest("raw_items?on_conflict=content_hash",
        { body: rows, prefer: "resolution=ignore-duplicates,return=representation" });
      rawInserted = Array.isArray(inserted) ? inserted.length : null;
    } else rawInserted = 0;
  } catch (e) { rawError = String((e && e.message) || e).slice(0, 200); }

  // events 建事件(2026-12-28):此前只写 raw_items,/api/alpha/events 依赖
  // Actions pipeline 建事件,停跑后 stale 恒 true。本轮新插入 raw + 近30条
  // cf raw 中未链接 event_sources 的回填,建 DETECTED 事件(module=launch,
  // detected_at=原文时间不冒充内容新鲜,created_at=建事件时刻)。
  // 去重靠 raw content_hash + event_sources 链接检查,重复轮次不重复建。
  let eventsCreated = 0, eventsError = null;
  try {
    const recentRaw = await rest(
      "raw_items?source_name=like.cf-*&select=id,source_url,payload,source_time&order=id.desc&limit=30",
      { method: "GET" });
    const rawList = Array.isArray(recentRaw) ? recentRaw : [];
    let linked = new Set();
    if (rawList.length) {
      const links = await rest(
        `event_sources?raw_item_id=in.(${rawList.map((r) => r.id).join(",")})&select=raw_item_id`,
        { method: "GET" });
      linked = new Set((Array.isArray(links) ? links : []).map((x) => x.raw_item_id));
    }
    const todo = rawList.filter((r) => !linked.has(r.id) && r.payload?.title).slice(0, 10);
    if (todo.length) {
      const evRows = todo.map((r) => {
        let domain = null;
        try {
          const u = new URL(r.source_url || r.payload.link);
          domain = u.hostname.toLowerCase();
          // 官方 TG 频道精确标记(裸 t.me 是任意频道,不算官方)
          if (domain === "t.me" && u.pathname.startsWith("/binance_wallet_announcements"))
            domain = "t.me/binance_wallet_announcements";
        } catch {}
        return { module: "launch",
          event_type: r.payload.line === "tge" ? "ido" : "points",
          title: String(r.payload.title).slice(0, 300), chain: "bnb",
          official_domain: domain, state: "DETECTED",
          detected_at: r.source_time || checkedAt };
      });
      const evs = await rest("events", { body: evRows, prefer: "return=representation" });
      const evList = Array.isArray(evs) ? evs : [];
      eventsCreated = evList.length;
      if (evList.length) {
        await rest("event_sources", { prefer: "return=minimal",
          body: evList.map((e, i) => ({ event_id: e.id, raw_item_id: todo[i].id,
            role: "primary", source_grade: "C" })) });
        await rest("event_state_logs", { prefer: "return=minimal",
          body: evList.map((e) => ({ event_id: e.id, from_state: null,
            to_state: "DETECTED", reason: "cf_hub_ingest_alpha_collect", actor: "system" })) });
      }
    }
  } catch (e) { eventsError = String((e && e.message) || e).slice(0, 200); }

  return {
    ok: !healthError && !rawError && !eventsError, configured: true,
    eventsCreated, eventsError,
    freshOk: results.filter((r) => r.status === "ok").length,
    total: results.length, healthWritten, healthError,
    rawAttempted, rawInserted, rawError,
    sources: results.map((r) => ({ component: r.component, status: r.status,
      scanned: r.scanned, matched: r.matched, latencyMs: r.latencyMs,
      newestAgeSec: r.newestAt ? Math.max(0, Math.round((now - r.newestAt) / 1000)) : null,
      ...(r.meta ? { meta: r.meta } : {}),
      ...(r.error ? { error: r.error } : {}) })),
  };
}

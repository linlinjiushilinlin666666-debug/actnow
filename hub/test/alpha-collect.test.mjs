import test from "node:test";
import assert from "node:assert";
import { collectAlphaCf, collectCfSource, CF_SOURCES }
  from "../../functions/api/_alpha-collect-lib.js";
import { handleHealth, handleEvents, eventPublishedAt } from "../../functions/api/_alpha-read-lib.js";

// Alpha 换源单测（2026-12-28）：Actions 停跑 fresh 0/16 后，hub-ingest 搭车
// 采 CF 公开源写 health+raw_items。夹具结构取自线上实测源形状（同
// radar-alpha.test.mjs 口径）；重点验不造 heartbeat：失败/解析0条绝不报 ok。

const NOW = Date.parse("2026-12-28T10:15:00+08:00");
const ENV = { SUPABASE_URL: "https://db.example", SUPABASE_SERVICE_ROLE_KEY: "k" };

const CMS = JSON.stringify({ data: { catalogs: [{ catalogId: 48, catalogName: "x",
  articles: [
    { code: "abc123", title: "Binance Alpha Trading Competition", releaseDate: NOW - 3600000 },
    { code: "def456", title: "Regular Listing Notice", releaseDate: NOW - 1800000 },
  ] }] } });
const ACL = `<div><h3><a href="/listings/852" class="hover:underline">DGAI</a></h3>
<p class="text-sm text-white/50 mt-0.5 truncate">DGrid AI</p>
<span>240 Points</span><span class="text-white/50">上架</span><span class="ml-auto">2026-12-23 18:01</span>
<span class="text-white/50">来源</span><span class="ml-auto">Binance Wallet</span>
<span class="text-white/50">可领取</span><span class="ml-auto">43 DGAI</span></div>`;
const FORESIGHT = `<a href="/news/detail/120782" class="plain-node">
<time>12-23 16:01</time><span class="plain-title">币安 Alpha 上线 DGAI 空投</span>
<p class="plain-brief">门槛 240 积分</p></a>`;
const MARSBIT = `<div class="time-left">10:00</div></div>` +
  `<a href="https://news.marsbit.co/flash/20261228100000000001.html" class="item-title x">币安 Alpha 空投 DGAI</a>` +
  `<h3 class="item-detail"><div>至少240个Alpha积分可领取43枚DGAI</div></h3>`;
const PANENEWS = `<rss><channel>
<item><title>币安 Alpha 空投 DGAI，门槛240积分</title><link>https://panews.example/1</link>
<description>可领取43枚DGAI</description><pubDate>2026-12-28 09:00:00</pubDate></item>
<item><title>比特币价格波动</title><link>https://panews.example/2</link>
<description>行情</description><pubDate>2026-12-28 09:30:00</pubDate></item>
</channel></rss>`;

const OKX = JSON.stringify({ code: "0", data: [{ details: [
  { annType: "announcements-new-listings", title: "OKX Alpha Airdrop XYZ",
    url: "https://www.okx.com/en-us/help/xyz", pTime: String(NOW - 600000) },
  { annType: "announcements-new-listings", title: "EURC/USDC is now available",
    url: "https://www.okx.com/en-us/help/eurc", pTime: String(NOW - 1200000) },
] }] });
const BODIES = new Map([
  ["binance.com/bapi", CMS], ["alphacoinlab.com", ACL],
  ["foresightnews.pro", FORESIGHT], ["marsbit.co", MARSBIT],
  ["panewslab.com", PANENEWS], ["okx.com/api", OKX],
]);

function mockFetch(overrides = {}) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, opts });
    if (u.includes("db.example")) {
      if (overrides.dbStatus) return new Response("db down", { status: overrides.dbStatus });
      if ((opts.method || "POST") === "GET") {
        // events 回填查询：recent cf raw 2条，其中1条已链接
        if (u.includes("event_sources")) return new Response(
          JSON.stringify([{ raw_item_id: 101 }]), { status: 200 });
        return new Response(JSON.stringify([
          { id: 101, source_url: "https://alphacoinlab.com/listings/852",
            payload: { title: "DGAI Alpha空投", line: "alpha" },
            source_time: "2026-12-23T10:01:00Z" },
          { id: 102, source_url: "https://foresightnews.pro/news/detail/1",
            payload: { title: "币安 Alpha 上线 DGAI 空投", line: "alpha" },
            source_time: "2026-12-23T08:01:00Z" },
        ]), { status: 200, headers: { "content-type": "application/json" } });
      }
      const body = JSON.parse(opts.body);
      // raw_items 回 representation：模拟 ignore-duplicates 只回新插入行
      // events 回带 id 的行
      return new Response(JSON.stringify(
        u.includes("raw_items") ? body.slice(0, overrides.rawInserted ?? body.length)
        : u.includes("/events") ? body.map((x, i) => ({ ...x, id: 900 + i })) : []),
        { status: 201, headers: { "content-type": "application/json" } });
    }
    for (const [k, v] of Object.entries(overrides)) {
      if (k !== "dbStatus" && k !== "rawInserted" && u.includes(k)) {
        if (v instanceof Error) throw v;
        return new Response(v.body ?? "", { status: v.status ?? 200 });
      }
    }
    for (const [k, v] of BODIES) if (u.includes(k)) return new Response(v, { status: 200 });
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, calls };
}

test("五源全 ok：health 行真实状态/lag，raw 只写 matched 且带 hash 去重键", async () => {
  const { fetchImpl, calls } = mockFetch();
  const r = await collectAlphaCf({ env: ENV, fetchImpl, now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.freshOk, 6);
  assert.equal(r.total, 6);
  assert.equal(r.healthWritten, 6);
  const byComp = Object.fromEntries(r.sources.map((s) => [s.component, s]));
  assert.equal(byComp["collector-cf-binance-cms"].scanned, 2); // 全部公告，非只 Alpha
  assert.equal(byComp["collector-cf-binance-cms"].matched, 1);
  assert.equal(byComp["collector-cf-panews"].scanned, 2);
  assert.equal(byComp["collector-cf-panews"].matched, 1);
  assert.equal(byComp["collector-cf-panews"].newestAgeSec, 2700); // 09:30 最新条目

  const health = calls.find((c) => c.url.includes("system_health"));
  const rows = JSON.parse(health.opts.body);
  assert.equal(rows.length, 5);
  assert.ok(rows.every((x) => x.status === "ok" && x.error === null));
  assert.equal(rows.find((x) => x.component === "collector-cf-panews").lag_seconds, 2700);
  assert.equal(health.opts.headers["Content-Profile"], "alpha_radar");

  const raw = calls.find((c) => c.url.includes("raw_items"));
  assert.match(raw.url, /on_conflict=content_hash/);
  assert.match(raw.opts.headers.Prefer, /ignore-duplicates/);
  const rawRows = JSON.parse(raw.opts.body);
  assert.equal(r.rawAttempted, rawRows.length);
  assert.equal(r.rawInserted, rawRows.length);
  assert.ok(rawRows.every((x) => /^[0-9a-f]{64}$/.test(x.content_hash)
    && x.confirmation === "PENDING" && x.payload.via === "cf-hub-ingest"));
  assert.equal(r.eventsCreated, 1); // 102未链接建事件,101已链接不重复
  const ev = JSON.parse(calls.find((c) => c.url.includes("/events")).opts.body);
  assert.equal(ev[0].state, "DETECTED");
  assert.equal(ev[0].detected_at, "2026-12-23T08:01:00Z"); // 原文时间不冒充新鲜
  assert.ok(rawRows.some((x) => x.source_name === "cf-alphacoinlab"
    && x.external_id === "https://alphacoinlab.com/listings/852"));
});

test("不造 heartbeat：HTTP 失败=down、解析0条=degraded、matched0但scanned>0仍ok", async () => {
  const { fetchImpl, calls } = mockFetch({
    "alphacoinlab.com": { status: 503, body: "down" },
    "foresightnews.pro": { status: 200, body: "<html>维护中</html>" },
    "panewslab.com": { status: 200, body: PANENEWS.replace(/币安 Alpha 空投 DGAI，门槛240积分/g, "市场快讯") },
  });
  const r = await collectAlphaCf({ env: ENV, fetchImpl, now: NOW });
  const byComp = Object.fromEntries(r.sources.map((s) => [s.component, s]));
  assert.equal(byComp["collector-cf-alphacoinlab"].status, "down");
  assert.match(byComp["collector-cf-alphacoinlab"].error, /http_503/);
  assert.equal(byComp["collector-cf-foresight"].status, "degraded");
  assert.match(byComp["collector-cf-foresight"].error, /parse_zero/);
  assert.equal(byComp["collector-cf-panews"].status, "ok");
  assert.equal(byComp["collector-cf-panews"].matched, 0);
  assert.equal(r.freshOk, 4);
  const rows = JSON.parse(calls.find((c) => c.url.includes("system_health")).opts.body);
  assert.ok(rows.filter((x) => x.status !== "ok").every((x) => x.error));
});

test("DB 未配置如实 BLOCKED 不抓源不假成功；DB 写失败 ok=false", async () => {
  const { fetchImpl, calls } = mockFetch();
  const r = await collectAlphaCf({ env: {}, fetchImpl, now: NOW });
  assert.deepEqual([r.ok, r.configured, r.error], [false, false, "db_not_configured"]);
  assert.equal(calls.length, 0);

  const bad = mockFetch({ dbStatus: 500 });
  const r2 = await collectAlphaCf({ env: ENV, fetchImpl: bad.fetchImpl, now: NOW });
  assert.equal(r2.ok, false);
  assert.match(r2.healthError, /postgrest_500/);
  assert.equal(r2.healthWritten, 0);
});

test("单源超时/网络错=down 不抛", async () => {
  const def = CF_SOURCES[0];
  const r = await collectCfSource(def, { now: NOW,
    fetchImpl: async () => { throw new Error("fetch failed"); } });
  assert.equal(r.status, "down");
  assert.equal(r.scanned, 0);
});

test("health 口径：collector-cf-* 进 prod 分母期望900s，旧 Actions 组件仍 stale 明示", async () => {
  const rows = [
    { component: "collector-cf-panews", status: "ok", error: null,
      checked_at: new Date(NOW - 60000).toISOString() },
    { component: "collector-cf-alphacoinlab", status: "ok", error: null,
      checked_at: new Date(NOW - 2000000).toISOString() }, // 超 900+900 grace
    { component: "collector-chain-pairs", status: "ok", error: null,
      checked_at: new Date(NOW - 7200000).toISOString() },
  ];
  const res = await handleHealth({
    request: new Request("https://actnow.local/api/alpha/health"),
    env: ENV, now: NOW,
    fetchImpl: async () => new Response(JSON.stringify(rows), { status: 200 }),
  });
  const d = await res.json();
  assert.equal(d.summary.prod_total, 2); // 现行口径:prod分母仅cf源,旧Actions移出单列overdue
  assert.equal(d.summary.fresh_ok, 1);
  assert.deepEqual(d.summary.stale_components.sort(),
    ["collector-cf-alphacoinlab"]);
  const cf = d.items.find((i) => i.component === "collector-cf-panews");
  assert.deepEqual([cf.kind, cf.expected_sec, cf.stale], ["prod", 900, false]);
});

test("币安 CMS 首端点403时换 catalog 备用端点,OKX源进CF_SOURCES", async () => {
  assert.ok(CF_SOURCES.some((d) => d.component === "collector-cf-okx-ann"));
  const def = CF_SOURCES.find((d) => d.component === "collector-cf-binance-cms");
  let n = 0;
  const fetchImpl = async () => {
    n++;
    if (n === 1) return new Response("forbidden", { status: 403 });
    return new Response(JSON.stringify({ data: { articles: [
      { code: "xyz789", title: "Binance Alpha Airdrop XYZ", releaseDate: NOW - 60000 },
    ] } }), { status: 200 });
  };
  const r = await collectCfSource(def, { fetchImpl, now: NOW });
  assert.equal(r.status, "ok");
  assert.equal(r.scanned, 1);
  assert.equal(r.matched, 1);
  assert.equal(n, 2);
});

test("events content_age按真实发布日期:12-24公告不按12-28建事件时刻算", async () => {
  // detected_at=原文时间(12-24 19:00 CST),created_at=12-28 回填建事件时刻
  const row = { id: 1304, title: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24)",
    event_type: "points", state: "DETECTED", chain: "bnb", contract_address: null,
    official_domain: "www.binance.com", deadline_at: null,
    created_at: "2026-12-28T03:32:33.563207+00:00",
    detected_at: "2026-12-24T11:00:00+00:00" };
  assert.deepEqual(eventPublishedAt(row),
    { published_at: "2026-12-24T11:00:00.000Z", published_source: "detected_at" });
  // detected_at 与 created_at 贴近(checkedAt回退)时改用标题日期
  const fb = eventPublishedAt({ ...row, detected_at: row.created_at });
  assert.equal(fb.published_source, "title_date");
  assert.equal(fb.published_at, "2026-12-23T16:00:00.000Z"); // 12-24 00:00+08
  const fetchImpl = async (url) => {
    const u = String(url);
    const body = u.includes("official_domain=in.") ? [row]
      : u.includes("event_type=in.") ? [{ id: 9999, event_type: "token_create",
          created_at: new Date().toISOString() }]
      : u.includes("events?") ? [row]
      : u.includes("scores?") ? []
      : u.includes("system_health?") ? [{ component: "collector-cf-binance-cms",
          checked_at: new Date().toISOString() }] : [];
    return { ok: true, json: async () => body };
  };
  const resp = await handleEvents({ request: new Request("https://x/api/alpha/events?limit=5"),
    env: ENV, fetchImpl });
  const body = await resp.json();
  assert.equal(body.latest_published_at, "2026-12-24T11:00:00.000Z");
  assert.equal(body.latest_published_source, "detected_at");
  assert.equal(body.latest_created_at, row.created_at);
  // 12-28 当天 content_age≈92h+(随真实时间增长),绝不是 created_at 的几小时
  assert.ok(body.content_age_sec > 92 * 3600, "content_age_sec=" + body.content_age_sec);
  assert.equal(body.items[0].published_at, "2026-12-24T11:00:00.000Z");
  // token_create 假新鲜隔离:stale 按 Alpha 发布时间判,链上最新单列
  assert.equal(body.scope, "alpha");
  assert.equal(body.stale, true);
  assert.equal(body.alpha_content_stale, true);
  assert.equal(body.pipeline_stale, false);
  assert.equal(body.onchain_latest_type, "token_create");
  assert.match(body.stale_reason, /onchain_isolated/);
  assert.equal(body.official_latest_published_at, "2026-12-24T11:00:00.000Z");
  assert.match(body.freshness_basis, /只认官方公告/);
  // 转述条目更新也不算官方新鲜:latest_published 仍是官方 12-24
  const newer = { ...row, id: 1400, official_domain: "foresightnews.pro",
    title: "币安 Alpha 转述快讯", created_at: new Date().toISOString(),
    detected_at: new Date(Date.now() - 3600000).toISOString() };
  const fetch2 = async (url) => {
    const u = String(url);
    const b = u.includes("official_domain=in.") ? [row]
      : u.includes("event_type=in.") ? []
      : u.includes("events?") ? [newer, row]
      : u.includes("scores?") ? []
      : u.includes("system_health?") ? [{ component: "collector-cf-binance-cms",
          checked_at: new Date().toISOString() }] : [];
    return { ok: true, json: async () => b };
  };
  const body2 = await (await handleEvents({
    request: new Request("https://x/api/alpha/events?limit=5"), env: ENV, fetchImpl: fetch2 })).json();
  assert.equal(body2.latest_published_at, "2026-12-24T11:00:00.000Z");
  assert.ok(Date.parse(body2.latest_alpha_item_at) > Date.parse(body2.latest_published_at));
  assert.equal(body2.alpha_content_stale, true);
});

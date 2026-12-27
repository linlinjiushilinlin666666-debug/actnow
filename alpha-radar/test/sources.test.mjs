// T11 source adapter tests. Fixtures are synthetic payloads shaped like
// the real endpoints (verified live 2026-12-27); no network, no secrets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import {
  parseBinanceAnnouncements, parseOkxAnnouncements, parseTelegramChannel,
  parseXRss, classifyEventType, fetchSource, collectSources,
  SOURCE_DEFS, TG_CHANNELS, X_ACCOUNTS, xRssBases,
} from "../src/sources.js";

const NOW = Date.parse("2026-12-27T10:00:00Z");
const H = 3600000;

const binanceFixture = { code: "000000", data: { catalogs: [
  { catalogId: 93, catalogName: "Latest Activities", articles: [
    { code: "abc123", title: "Binance Launchpool: Example (EX) Is Live", releaseDate: NOW - H },
    { code: "def456", title: "Binance Will Remove OLD Token", releaseDate: NOW - H },
    { code: "ghi789", title: "Routine notice with no activity", releaseDate: NOW - H },
    { code: "old001", title: "Binance HODLer Airdrop Old", releaseDate: NOW - 30 * 24 * H },
    { code: "bad/code", title: "Binance Alpha Airdrop Bad Code", releaseDate: NOW - H },
  ] },
  { catalogId: 161, catalogName: "Delisting", articles: [
    { code: "del001", title: "Binance Alpha Airdrop In Wrong Catalog", releaseDate: NOW - H },
  ] },
] } };

const okxFixture = [{ code: "0", data: [{ details: [
  { annType: "announcements-new-listings", title: "EX/USDT is now available on OKX",
    url: "https://www.okx.com/en-us/help/ex-listing", pTime: String(NOW - H) },
  { annType: "announcements-delistings", title: "OKX to delist OLD, reward notice",
    url: "https://www.okx.com/en-us/help/old-delist", pTime: String(NOW - H) },
  { annType: "announcements-activities", title: "Fake airdrop reward",
    url: "https://okx.example.com/help/fake", pTime: String(NOW - H) },
] }] }];

function tgHtml(chan, posts) {
  return posts.map((p) => `<div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="${chan}/${p.id}">` +
    `<div class="tgme_widget_message_text js-message_text">${p.text}</div>` +
    `<div class="tgme_widget_message_footer"><a class="tgme_widget_message_date"><time datetime="${p.dt}"></time></a></div>` +
    `</div></div>`).join("\n");
}
const tgFixture = tgHtml("binance_cn", [
  { id: 101, text: "币安 Alpha 空投 &amp; 领取奖励开启", dt: new Date(NOW - H).toISOString() },
  { id: 102, text: "定期理财年化收益活动", dt: new Date(NOW - H).toISOString() },
  { id: 103, text: "普通公告没有关键词", dt: new Date(NOW - H).toISOString() },
  { id: 104, text: "旧的空投消息", dt: new Date(NOW - 10 * 24 * H).toISOString() },
]);

test("binance parser: catalog/keyword/exclude/freshness/code gates", () => {
  const { fetched, items } = parseBinanceAnnouncements(binanceFixture, { now: NOW });
  assert.equal(fetched, 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].externalId, "abc123");
  assert.equal(items[0].sourceGrade, "S");
  assert.equal(items[0].eventType, "launchpool");
  assert.equal(new URL(items[0].sourceUrl).hostname, "www.binance.com");
  assert.throws(() => parseBinanceAnnouncements({ data: {} }, { now: NOW }), /bad_shape/);
});

test("okx parser: delisting type and off-host links dropped", () => {
  const { items } = parseOkxAnnouncements(okxFixture, { now: NOW });
  assert.equal(items.length, 1);
  assert.equal(items[0].eventType, "listing");
  assert.throws(() => parseOkxAnnouncements([{}], { now: NOW }), /bad_shape/);
});

test("telegram parser: keyword/product/freshness gates, entities decoded", () => {
  const { fetched, items } = parseTelegramChannel(tgFixture, TG_CHANNELS[1], { now: NOW });
  assert.equal(fetched, 4);
  assert.equal(items.length, 1);
  assert.match(items[0].title, /Alpha 空投 & 领取奖励/);
  assert.equal(items[0].sourceGrade, "A");
  assert.equal(items[0].externalId, "binance_cn/101");
  assert.throws(() => parseTelegramChannel("<html>blocked</html>", TG_CHANNELS[0], { now: NOW }),
    /no_message_blocks/);
});

test("classifyEventType maps to existing enum only", () => {
  assert.equal(classifyEventType("X Launchpool live"), "launchpool");
  assert.equal(classifyEventType("Free mint NFT"), "nft_mint");
  assert.equal(classifyEventType("New listing: EX"), "listing");
  assert.equal(classifyEventType("HODLer Airdrop"), "other");
});

function fakeFetch(map) {
  return async (url) => {
    const hit = Object.entries(map).find(([k]) => String(url).includes(k));
    if (!hit) return { ok: false, status: 404, text: async () => "not found" };
    const [status, body] = hit[1];
    return { ok: status < 400, status,
             text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
  };
}

test("fetchSource: HTTP failure is BLOCKED, never ok-empty", async () => {
  const def = SOURCE_DEFS.find((d) => d.id === "binance");
  const r = await fetchSource(def, { now: NOW, fetchImpl: fakeFetch({ binance: [403, "blocked"] }) });
  assert.equal(r.status, "blocked");
  assert.match(r.error, /http_403/);
  assert.equal(r.items.length, 0);
});

test("collect: external -> raw -> Event -> Project, rerun duplicates, health+cursor", async () => {
  const repo = createMemoryRepository();
  const fetchImpl = fakeFetch({
    "binance.com": [200, binanceFixture],
    "okx.com": [200, okxFixture[0]],
    "t.me/s/binance_announcements": [200, tgHtml("binance_announcements", [
      { id: 201, text: "Binance Alpha airdrop claim now", dt: new Date(NOW - H).toISOString() }])],
    "t.me/s/binance_cn": [200, tgFixture],
    "t.me/s/ROCKYSCRYPTO": [200, tgHtml("ROCKYSCRYPTO", [
      { id: 301, text: "新项目 mint 白名单线索", dt: new Date(NOW - H).toISOString() }])],
  });
  const first = await collectSources(repo, { fetchImpl, now: NOW, sourceIds: ["binance", "okx", "tg"] });
  assert.equal(first.status, "ok");
  assert.equal(first.totals.kept, 5);
  assert.equal(first.totals.counts.created, 5);
  const dump = repo._dump();
  assert.equal(dump.raw.length, 5);
  assert.equal(dump.events.length, 5);
  assert.equal(dump.projects.length, 5);
  assert.ok(dump.events.every((e) => e.state === "DETECTED" && e.project_id));
  assert.equal(dump.health.length, 3);
  assert.ok(dump.health.every((h) => h.status === "ok"));
  assert.equal(dump.cursors.length, 3);
  const rocky = dump.raw.find((r) => r.source_name === "tg-rockyscrypto");
  assert.ok(rocky);

  const second = await collectSources(repo, { fetchImpl, now: NOW, sourceIds: ["binance", "okx", "tg"] });
  assert.equal(second.totals.counts.duplicate_raw, 5);
  assert.equal(second.totals.counts.created, 0);
  assert.equal(repo._dump().events.length, 5);
});

test("collect: one blocked source does not stop the others", async () => {
  const repo = createMemoryRepository();
  const fetchImpl = fakeFetch({
    "binance.com": [429, "rate limited"],
    "okx.com": [200, okxFixture[0]],
    "t.me": [200, tgFixture],
  });
  const r = await collectSources(repo, { fetchImpl, now: NOW, sourceIds: ["binance", "okx"] });
  assert.equal(r.status, "degraded");
  assert.equal(r.sources[0].status, "blocked");
  assert.equal(r.sources[1].counts.created, 1);
  const health = repo._dump().health;
  assert.equal(health.find((h) => h.component === "collector-binance-ann").status, "down");
});

function xRss(handle, posts) {
  return `<rss><channel><title>${handle}</title>` + posts.map((p) =>
    `<item><title>${p.title}</title><pubDate>${p.dt}</pubDate>` +
    `<guid isPermaLink="false">${p.id}</guid>` +
    `<link>http://xcopy.uk/${handle}/status/${p.id}#m</link></item>`).join("") +
    `</channel></rss>`;
}
const xOfficial = X_ACCOUNTS.find((a) => a.handle === "BinanceWallet");
const xKol = X_ACCOUNTS.find((a) => a.handle === "0xXIAOc");

test("x parser: keyword/freshness/per-account cap, grade, promo flag", () => {
  const xml = xRss("BinanceWallet", [
    { id: 111, title: "Binance Alpha airdrop claim now", dt: new Date(NOW - H).toUTCString() },
    { id: 112, title: "Market commentary, no activity", dt: new Date(NOW - H).toUTCString() },
    { id: 113, title: "Old mint whitelist", dt: new Date(NOW - 10 * 24 * H).toUTCString() },
    { id: 114, title: "RT by @binance: Launchpool is live", dt: new Date(NOW - 2 * H).toUTCString() },
    { id: 115, title: "Third hit over cap: giveaway", dt: new Date(NOW - 3 * H).toUTCString() },
  ]);
  const { fetched, items } = parseXRss(xml, xOfficial, { now: NOW });
  assert.equal(fetched, 5);
  assert.equal(items.length, 2); // per-account cap, deals.js parity
  assert.equal(items[0].sourceGrade, "A");
  assert.equal(items[0].sourceName, "x-binancewallet");
  assert.equal(items[0].sourceUrl, "https://x.com/BinanceWallet/status/111");
  assert.equal(items[1].title, "Launchpool is live");
  assert.equal(items[1].eventType, "launchpool");

  const kol = parseXRss(xRss("0xXIAOc", [
    { id: 221, title: "空投领取 推广合作 #ad", dt: new Date(NOW - H).toUTCString() },
  ]), xKol, { now: NOW });
  assert.equal(kol.items[0].sourceGrade, "C");
  assert.equal(kol.items[0].payload.promo, true);
  assert.throws(() => parseXRss("<rss><channel></channel></rss>", xKol, { now: NOW }),
    /x_no_items/);
});

test("collect x: official first, empty-mirror accounts degraded not fatal", async () => {
  const repo = createMemoryRepository();
  const fetchImpl = fakeFetch({
    "xcopy.uk/BinanceWallet/rss": [200, xRss("BinanceWallet", [
      { id: 111, title: "Binance Alpha airdrop claim now", dt: new Date(NOW - 5 * H).toUTCString() }])],
    "xcopy.uk/0xXIAOc/rss": [200, xRss("0xXIAOc", [
      { id: 221, title: "Alpha 空投日报", dt: new Date(NOW - H).toUTCString() }])],
    "xcopy.uk/": [200, "<rss><channel><title>empty mirror</title></channel></rss>"],
  });
  const r = await collectSources(repo, { fetchImpl, now: NOW, sourceIds: ["x"] });
  assert.equal(r.status, "degraded"); // 15 empty mirrors, 2 accounts ok
  assert.equal(r.sources[0].accountsOk, 2);
  assert.equal(r.sources[0].accountsTotal, 17);
  assert.match(r.sources[0].error, /x_no_items:binancezh/);
  assert.equal(r.totals.counts.created, 2);
  assert.equal(r.sources[0].sample[0].sourceName, "x-binancewallet"); // official first
  assert.equal(r.sources[0].sample[0].sourceGrade, "A");
  const dump = repo._dump();
  assert.equal(dump.raw.length, 2);
  assert.equal(dump.events.length, 2);
  assert.equal(dump.projects.length, 2);
  assert.equal(dump.health[0].component, "collector-x");
  assert.equal(dump.health[0].status, "degraded");
  assert.equal(dump.cursors[0].source_name, "x-accounts");
  const again = await collectSources(repo, { fetchImpl, now: NOW, sourceIds: ["x"] });
  assert.equal(again.totals.counts.duplicate_raw, 2);
  assert.equal(again.totals.counts.created, 0);
});

test("collect x: all mirrors down is BLOCKED", async () => {
  const repo = createMemoryRepository();
  const r = await collectSources(repo, { now: NOW, sourceIds: ["x"],
    fetchImpl: fakeFetch({ "xcopy.uk/": [429, "rate limited"] }) });
  assert.equal(r.status, "blocked");
  assert.equal(r.sources[0].accountsOk, 0);
  assert.equal(r.totals.kept, 0);
});

test("T38 x mirror fallback: 502/empty first, second succeeds; all fail blocked", async () => {
  assert.deepEqual(xRssBases({}), ["https://xcopy.uk"]);
  assert.deepEqual(xRssBases({ X_RSS_BASES: "https://a.example/,https://b.example" }),
    ["https://a.example", "https://b.example"]);
  const prev = process.env.X_RSS_BASES;
  process.env.X_RSS_BASES = "https://m1.example,https://m2.example";
  try {
    const okXml = (h) => xRss(h, [{ id: 999,
      title: "Binance Alpha airdrop claim now",
      dt: new Date(NOW - H).toUTCString() }]);
    const fetchImpl = async (url) => {
      if (url.includes("m1.example/BinanceWallet")) return { ok: false,
        status: 502, text: async () => "bad gateway" };
      if (url.includes("m1.example")) return { ok: true, status: 200,
        text: async () => "<rss><channel></channel></rss>" };
      const handle = url.split("/")[3];
      return { ok: true, status: 200, text: async () => okXml(handle) };
    };
    const def = SOURCE_DEFS.find((d) => d.id === "x");
    const r = await fetchSource(def, { fetchImpl, now: NOW });
    assert.equal(r.status, "ok");
    assert.equal(r.accountsOk, 17);
    assert.equal(r.mirrorOk["m2.example"], 17);
    assert.equal(r.mirrorOk["m1.example"], 0);
    assert.ok(r.items.every((i) => i.payload.mirror === "m2.example"));
    const blocked = await fetchSource(def, { now: NOW,
      fetchImpl: async () => ({ ok: false, status: 502,
        text: async () => "x" }) });
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.accountsOk, 0);
  } finally {
    if (prev == null) delete process.env.X_RSS_BASES;
    else process.env.X_RSS_BASES = prev;
  }
});

test("T38 same status across mirrors dedups by external_id", async () => {
  const repo = createMemoryRepository();
  const prev = process.env.X_RSS_BASES;
  const xml = xRss("BinanceWallet", [{ id: 111,
    title: "Binance Alpha airdrop claim now",
    dt: new Date(NOW - H).toUTCString() }]);
  const fetchImpl = async (url) => url.includes("BinanceWallet")
    ? { ok: true, status: 200, text: async () => xml }
    : { ok: true, status: 200,
        text: async () => "<rss><channel></channel></rss>" };
  try {
    process.env.X_RSS_BASES = "https://m1.example";
    const first = await collectSources(repo,
      { fetchImpl, now: NOW, sourceIds: ["x"] });
    assert.equal(first.totals.counts.created, 1);
    process.env.X_RSS_BASES = "https://m2.example";
    const second = await collectSources(repo,
      { fetchImpl, now: NOW, sourceIds: ["x"] });
    assert.equal(second.totals.counts.created, 0);
    assert.equal(second.totals.counts.duplicate_raw, 1);
    assert.equal(repo._dump().raw[0].payload.mirror, "m1.example");
  } finally {
    if (prev == null) delete process.env.X_RSS_BASES;
    else process.env.X_RSS_BASES = prev;
  }
});

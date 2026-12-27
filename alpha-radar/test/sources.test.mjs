// T11 source adapter tests. Fixtures are synthetic payloads shaped like
// the real endpoints (verified live 2026-12-27); no network, no secrets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryRepository } from "../src/repository.js";
import {
  parseBinanceAnnouncements, parseOkxAnnouncements, parseTelegramChannel,
  classifyEventType, fetchSource, collectSources, SOURCE_DEFS, TG_CHANNELS,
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
  const first = await collectSources(repo, { fetchImpl, now: NOW });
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

  const second = await collectSources(repo, { fetchImpl, now: NOW });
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

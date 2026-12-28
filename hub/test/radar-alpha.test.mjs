import test from "node:test";
import assert from "node:assert";
import {
  parseAlphaCoinLab, parseForesight, parseMarsBit, parseBinanceCms,
  parseClaimStart, deriveStatus, classify, extractFields,
} from "../../functions/api/radar-alpha.js";

// 夹具结构取自 2026-12-28 实测 alphacoinlab.com SSR 卡片（DGAI/UB/O/GWEI/STRN）
const ACL_HTML = `
<div><h3><a href="/listings/852" class="hover:underline">DGAI</a></h3>
<p class="text-sm text-white/50 mt-0.5 truncate">DGrid AI</p>
<span class="rounded-full">240 Points</span>
<span class="text-white/50">上架</span><span class="ml-auto">2026-12-23 18:01</span>
<span class="text-white/50">来源</span><span class="ml-auto">Binance Wallet</span>
<span class="text-white/50">可领取</span><span class="ml-auto">43<!-- --> <!-- -->DGAI</span></div>
<div><h3><a href="/listings/851">UB</a></h3>
<p class="text-sm text-white/50 mt-0.5 truncate">Unibase</p>
<span>242 Points</span>
<span>上架</span><span>2026-12-22 18:37</span>
<span>来源</span><span>Binance Square 中文</span>
<span>可领取</span><span>382<!-- --> <!-- -->UB</span></div>
<div><h3><a href="/listings/838">TBA_1210</a></h3>
<p class="text-sm text-white/50 mt-0.5 truncate">待公布币种</p>
<span>待定</span>
<span>上架</span><span>2026-12-10 08:00</span>
<span>来源</span><span>Binance Square 中文</span></div>`;

test("AlphaCoinLab SSR 解析 DGAI/UB 字段与占位标记", () => {
  const items = parseAlphaCoinLab(ACL_HTML);
  assert.equal(items.length, 3);
  const dgai = items[0];
  assert.equal(dgai.symbol, "DGAI");
  assert.equal(dgai.extracted.pointsThreshold, 240);
  assert.equal(dgai.extracted.amount, "43 DGAI");
  assert.equal(dgai.publishedAt, Date.parse("2026-12-23T18:01:00+08:00"));
  assert.equal(dgai.link, "https://alphacoinlab.com/listings/852");
  assert.match(dgai.source, /AlphaCoinLab 聚合/);
  assert.equal(items[1].extracted.amount, "382 UB");
  assert.equal(items[2].placeholder, true);
  assert.equal(items[2].symbol, null);
});

test("AlphaCoinLab 空/结构变化返回 0 条不崩", () => {
  assert.deepEqual(parseAlphaCoinLab(""), []);
  assert.deepEqual(parseAlphaCoinLab("<html>维护中</html>"), []);
});

const FS_HTML = `
<a href="/news/detail/120782" class="plain-node" data-timeline-detail-item="true">
<div class="plain-main"><time>12-23 16:01</time><div class="plain-body"><div class="plain-copy">
<span class="plain-title">币安 Alpha 空投将于 18:00 开放领取，门槛为 240 Alpha 积分</span>
<p class="plain-brief">币安 Alpha 将于 12 月 23 日 18:00 开放空投领取。持有至少 240 个币安 Alpha 积分的用户可申领。</p>
</div></div></div></a>
<a href="/news/detail/120674" class="plain-node"><div><time>12-22 18:00</time>
<span class="plain-title">币安 Alpha 上线第三轮 Unibase (UB) 空投领取，门槛为 242 Alpha 积分</span>
<p class="plain-brief">拥有至少 242 Alpha 积分的用户可领取 382 枚 UB 代币。</p></div></a>`;

test("Foresight 时间线解析与跨年年份推断", () => {
  const now = Date.parse("2026-12-28T02:00:00+08:00");
  const items = parseForesight(FS_HTML, now);
  assert.equal(items.length, 2);
  assert.equal(items[0].publishedAt, Date.parse("2026-12-23T16:01:00+08:00"));
  assert.equal(items[1].symbol, "UB");
  assert.equal(items[1].extracted.pointsThreshold, 242);
  // 2027 年 1 月查看 12 月节点应归 2026 年
  const jan = parseForesight(FS_HTML, Date.parse("2027-01-05T02:00:00+08:00"));
  assert.equal(jan[0].publishedAt, Date.parse("2026-12-23T16:01:00+08:00"));
});

test("预告开放时间推算：将于当日 18:00 / 显式日期", () => {
  const pub = Date.parse("2026-12-23T16:01:00+08:00");
  assert.equal(
    parseClaimStart("币安 Alpha 空投将于 18:00 开放领取", "将于 12 月 23 日 18:00 开放", pub),
    Date.parse("2026-12-23T18:00:00+08:00"));
  assert.equal(parseClaimStart("币安 Alpha 上线 UB 空投", "已开放领取", pub), null);
});

test("状态推算四态", () => {
  const t0 = Date.parse("2026-12-23T18:01:00+08:00");
  const claim = { title: "币安 Alpha 上线 DGAI 空投", publishedAt: t0, claimStartAt: t0,
    extracted: { amount: "43 DGAI" } };
  assert.equal(deriveStatus(claim, t0 - 3600000), "upcoming");
  assert.equal(deriveStatus(claim, t0 + 3600000), "claimable");
  assert.equal(deriveStatus(claim, t0 + 25 * 3600000), "expired");
  const listed = { title: "币安 Alpha 上线 TAKE", publishedAt: t0, claimStartAt: t0,
    extracted: { amount: null } };
  assert.equal(deriveStatus(listed, t0 + 72 * 3600000), "listed");
  const ann = { ...claim, kind: "announcement" };
  assert.equal(deriveStatus(ann, t0 + 3600000), "listed");
});

test("币安 CMS 只取 Binance Alpha 公告并标 announcement", () => {
  const now = Date.parse("2026-12-28T02:00:00+08:00");
  const payload = { data: { catalogs: [{ catalogName: "Latest Activities", articles: [
    { code: "abc123", title: "Binance Alpha Trading Competition: Trade Intuition (TRUST) (2026-12-23)",
      releaseDate: Date.parse("2026-12-23T19:00:00+08:00") },
    { code: "def456", title: "Binance Will Support Alphabet Inc. (GOOGL) Dividend",
      releaseDate: Date.parse("2026-12-23T19:00:00+08:00") },
    { code: "old789", title: "Binance Alpha Will Remove XYZ",
      releaseDate: Date.parse("2026-10-01T19:00:00+08:00") },
  ] }] } };
  const items = parseBinanceCms(payload, now);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "announcement");
  assert.equal(items[0].symbol, "TRUST");
  assert.match(items[0].link, /^https:\/\/www\.binance\.com\//);
});

test("MarsBit 快讯解析 scanned 计数与 Alpha 命中", () => {
  const html = `<div class="time-left">18:02</div></div><a href="https://news.marsbit.co/flash/20261223180200123456.html" class="item-title x">币安 Alpha 上线 DGAI 空投，门槛 240 积分</a><h3 class="item-detail"><div>持有至少 240 个积分可申领 43 枚 DGAI，消耗 15 个积分，24 小时内确认。</div></h3>
  <div class="time-left">17:00</div></div><a href="https://news.marsbit.co/flash/20261223170000123457.html" class="item-title x">比特币突破新高</a><h3 class="item-detail"><div>行情播报。</div></h3>`;
  const items = parseMarsBit(html);
  assert.equal(items.scanned, 2);
  assert.equal(items.length, 1);
  assert.equal(items[0].extracted.pointsThreshold, 240);
  assert.equal(items[0].extracted.pointsCost, 15);
});

test("classify 裸 alpha 不误报、钱包 TGE 须币安语境", () => {
  assert.equal(classify("Alpha 峰会召开", "Alpha 峰会召开，讨论 alpha 收益"), null);
  assert.equal(classify("OKX 钱包 TGE 上线", "OKX 钱包 TGE 上线"), null);
  assert.equal(classify("币安钱包 Pre-TGE", "币安钱包 Pre-TGE 项目开启"), "tge");
  const { extracted, unverifiedFields } = extractFields("持有至少 242 个 Alpha 积分可领取 382 枚 UB，消耗 15 个积分，24 小时内确认");
  assert.equal(extracted.pointsThreshold, 242);
  assert.equal(extracted.pointsCost, 15);
  assert.equal(unverifiedFields.length, 0);
});

import { parseAlphaCoinLabSsr } from "../../functions/api/radar-alpha.js";
test("AlphaCoinLab SSR future listing upcoming + cost", () => {
  const html = String.raw`{\"id\":900,\"tokenId\":1,\"tweetId\":\"1\",\"alphaPoints\":245,\"listingTime\":\"2027-01-01T10:00:00.000Z\",\"status\":\"PENDING\",\"notes\":\"币安 Alpha 将上线 Test (TEST)。持有至少 245 个积分可申领 100 枚 TEST，消耗 15 个积分，24 小时内确认。\",\"createdAt\":\"x\",\"tweet\":{\"sourceUrl\":\"https://www.binance.com/zh-CN/square/post/1\"}}`;
  const items = parseAlphaCoinLabSsr(html);
  assert.equal(items.length, 1);
  assert.equal(items[0].symbol, "TEST");
  assert.equal(items[0].extracted.pointsThreshold, 245);
  assert.equal(items[0].extracted.pointsCost, 15);
  assert.equal(deriveStatus({ ...items[0], claimStartAt: items[0].claimStartAt }, Date.parse("2026-12-28T00:00:00Z")), "upcoming");
});

test("actionable口径:Foresight无时刻预告/跨年预告/未来listingTime=upcoming", () => {
  const pub = Date.parse("2026-12-28T10:00:00+08:00");
  // 只写日期不写时刻:按当天00:00 BJ推算,不掉成listed
  assert.equal(parseClaimStart("币安 Alpha 将于 12 月 29 日上线 XYZ 空投", "", pub),
    Date.parse("2026-12-29T00:00:00+08:00"));
  // 跨年预告:12月发文预告1月2日
  assert.equal(parseClaimStart("币安 Alpha 将于 1 月 2 日 18:00 上线 XYZ", "", pub),
    Date.parse("2027-01-02T18:00:00+08:00"));
  // AlphaCoinLab 未来 listingTime(publishedAt=claimStartAt=未来)
  const future = { title: "币安 Alpha 即将上线 XYZ 空投", publishedAt: pub + 3 * 86400000,
    claimStartAt: pub + 3 * 86400000, extracted: { amount: "10 XYZ" } };
  assert.equal(deriveStatus(future, pub), "upcoming");
});

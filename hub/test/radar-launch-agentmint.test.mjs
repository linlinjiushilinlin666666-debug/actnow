import test from "node:test";
import assert from "node:assert";
import {
  collectLaunch, mapAlphaCalendarItem, parseAnnouncementItems, bjCalendarDate,
} from "../../functions/api/radar-launch.js";
import {
  collectAgentMint, classifyMintCost, sortMintItems,
  parseBinanceAnnouncements, parseDevpostHackathons,
} from "../../functions/api/radar-agentmint.js";

const NOW = Date.parse("2026-12-28T02:00:00+08:00");

// 线上 Alpha 形态模拟：20 条 listed10/expired10，含 extracted/claimStartAt/link/source
function alphaPayload() {
  const items = [];
  for (let i = 0; i < 20; i++) {
    const status = i < 10 ? "listed" : "expired";
    const at = NOW - (i + 1) * 86400000;
    items.push({
      title: "币安 Alpha 上线 Token" + i + "（TK" + i + "）空投",
      link: "https://alphacoinlab.com/listings/" + (800 + i),
      source: "AlphaCoinLab 聚合（源头标注：Binance Wallet）",
      publishedAt: at, claimStartAt: at, line: "alpha", symbol: "TK" + i,
      status, statusLabel: status === "listed" ? "已上线" : "已过期",
      summary: "第三方聚合页记录",
      extracted: { pointsThreshold: 240, pointsCost: 15, amount: "43 TK" + i, deadlineText: "24小时内领取" },
    });
  }
  return { ok: true, fetchedAt: new Date(NOW).toISOString(),
    counts: { claimable: 0, upcoming: 0, listed: 10, expired: 10 },
    items, sources: [{ name: "AlphaCoinLab 聚合", ok: true, scanned: 20, matched: 20 }] };
}
function cmsPayload() {
  return { data: { catalogs: [{ catalogName: "Latest Activities", articles: [
    { code: "lp123", title: "Binance Launchpool: Stake BNB to Farm XYZ",
      releaseDate: NOW - 2 * 86400000 },
    { code: "old456", title: "Binance Launchpool: Stake BNB to Farm OLD",
      releaseDate: NOW - 200 * 86400000 },
    { code: "tc789", title: "Binance Alpha Trading Competition",
      releaseDate: NOW - 86400000 },
  ] }] } };
}
const jsonRes = (body, status = 200) => new Response(JSON.stringify(body),
  { status, headers: { "content-type": "application/json" } });

test("launch 合并 Alpha 日历 20 条 + 公告，字段/双区/counts/sources 齐全不全空", async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes("/api/radar-alpha")) return jsonRes(alphaPayload());
    if (String(url).includes("binance.com/bapi")) return jsonRes(cmsPayload());
    throw new Error("unexpected " + url);
  };
  const body = await collectLaunch({ origin: "https://actnow-cwi.pages.dev", fetchImpl, now: NOW });
  assert.equal(body.ok, true);
  assert.equal(body.partial, false);
  assert.equal(body.items.length, 21); // 20 Alpha + 1 近120天公告（旧公告 stale、竞赛排除）
  assert.equal(body.staleCount, 1);
  assert.equal(body.counts.total, 21);
  assert.equal(body.counts.alphaCalendar, 20);
  assert.equal(body.counts.announcement, 1);
  assert.equal(body.counts.listed, 10);
  assert.equal(body.counts.expired, 10);
  assert.deepEqual(body.counts.zones, { participable: 0, listed_info: 11, expired: 10 });
  assert.equal(body.zones.participable.count, 0);
  assert.equal(body.zones.listed_info.count, 11);
  assert.equal(body.counts.participable, 0);
  assert.equal(body.zones.expired.count, 10);
  assert.equal(body.zones.expired.label, "已过期·不可参与");
  assert.ok(body.zones.expired.items.every((i) => i.zone === "expired" && i.canParticipate === false));
  assert.ok(body.zones.listed_info.items.every((i) => i.zone === "listed_info" && i.canParticipate === false));
  // listed 只进资讯区，不算机会
  const listed = body.items.find((i) => i.status === "listed");
  assert.equal(listed.canParticipate, false);
  assert.match(listed.participationLabel, /不等于可领取/);
  const a = body.items.find((i) => i.symbol === "TK0");
  assert.equal(a.line, "alpha");
  assert.equal(a.pointsThreshold, 240);
  assert.equal(a.pointsCost, 15);
  assert.equal(a.amount, "43 TK0");
  assert.equal(a.estimatedValue, null); // 无数据不编
  assert.match(a.estimatedValueNote, /待核实/);
  assert.ok(a.unverifiedFields.includes("estimatedValue"));
  assert.equal(a.calendarDate, bjCalendarDate(a.claimStartAt));
  assert.equal(a.announcementUrl, null); // 第三方链接不冒充官方公告
  assert.match(a.link, /alphacoinlab\.com/);
  const ann = body.items.find((i) => i.line === "launchpool");
  assert.equal(ann.status, "announced");
  assert.match(ann.announcementUrl, /^https:\/\/www\.binance\.com\//);
  assert.equal(body.sources.length, 2);
  assert.ok(body.sources.every((s) => s.ok && s.reachable));
  assert.equal(body.sources[0].upstreamCounts.listed, 10);
});

test("launch 任一源失败不塌：Alpha 挂剩公告 / 公告挂剩 Alpha / 双挂 502 口径", async () => {
  const alphaDown = await collectLaunch({ origin: "https://x.pages.dev", now: NOW,
    fetchImpl: async (url) => String(url).includes("radar-alpha")
      ? jsonRes({ ok: false, error: "boom" }, 502) : jsonRes(cmsPayload()) });
  assert.equal(alphaDown.ok, true);
  assert.equal(alphaDown.partial, true);
  assert.equal(alphaDown.items.length, 1);
  assert.equal(alphaDown.sources[0].state, "failed");
  assert.match(alphaDown.sources[0].note, /不据此判断无 Alpha/);

  const cmsDown = await collectLaunch({ origin: "https://x.pages.dev", now: NOW,
    fetchImpl: async (url) => String(url).includes("radar-alpha")
      ? jsonRes(alphaPayload()) : jsonRes({}, 500) });
  assert.equal(cmsDown.ok, true);
  assert.equal(cmsDown.items.length, 20);
  assert.equal(cmsDown.sources[1].state, "failed");

  const bothDown = await collectLaunch({ origin: "https://x.pages.dev", now: NOW,
    fetchImpl: async () => { throw new Error("down"); } });
  assert.equal(bothDown.ok, false);
  assert.equal(bothDown.items.length, 0);
  assert.ok(bothDown.sources.every((s) => s.state === "failed" && !s.reachable));

  const noOrigin = await collectLaunch({ now: NOW,
    fetchImpl: async () => jsonRes(cmsPayload()) });
  assert.equal(noOrigin.ok, true);
  assert.match(noOrigin.sources[0].error, /无 context origin/);
});

test("launch claimable 可参与 + calendarDate 北京时间 + 公告解析原逻辑", () => {
  const it = mapAlphaCalendarItem({
    title: "币安 Alpha 空投 DGAI", line: "alpha", status: "claimable",
    statusLabel: "可领取窗口内", symbol: "DGAI",
    claimStartAt: Date.parse("2026-12-23T17:00:00Z"), // 北京 12-24 01:00
    publishedAt: Date.parse("2026-12-23T16:00:00Z"),
    link: "https://www.binance.com/en/support/announcement/detail/abc",
    source: "币安官方公告",
    extracted: { pointsThreshold: 240, pointsCost: null, amount: null, deadlineText: null },
    estimatedValue: 12.5,
  });
  assert.equal(it.calendarDate, "2026-12-24");
  assert.equal(it.canParticipate, true);
  assert.equal(it.zone, "participable");
  assert.equal(it.estimatedValue, 12.5); // 上游有才透传
  assert.match(it.announcementUrl, /binance\.com/);
  const ann = parseAnnouncementItems(cmsPayload(), NOW);
  assert.equal(ann.items.length, 1);
  assert.equal(ann.staleCount, 1);
});

test("launch 下线公告/旧交易赛只进资讯区不进可参与", () => {
  for (const title of ["币安 Alpha 下线公告 XYZ", "Binance Alpha Trading Competition 旧赛"]) {
    const it = mapAlphaCalendarItem({ title, line: "alpha", status: "listed",
      statusLabel: "已上线", publishedAt: NOW, link: "https://example.com/x", extracted: {} });
    assert.equal(it.zone, "listed_info");
    assert.equal(it.canParticipate, false);
    assert.match(it.participationLabel, /不算机会/);
  }
});

// ---- agentmint ----
test("铸造成本分档：免费优先、付费标需付费·0撸不参与排最后", () => {
  assert.equal(classifyMintCost("免费铸造（原文称免费，gas 以链上为准）", "").costType, "free");
  assert.equal(classifyMintCost("只付 gas（原文口径）", "").zeroCostEligible, true);
  const paid = classifyMintCost("5 USDT（原文提取）", "mint");
  assert.equal(paid.costType, "paid");
  assert.equal(paid.costLabel, "需付费·0撸不参与");
  assert.equal(paid.zeroCostEligible, false);
  assert.equal(classifyMintCost(null, "Agent ID mint 开启").costType, "unknown");
  const sorted = sortMintItems([
    { title: "paid", costType: "paid", publishedAt: NOW },
    { title: "free", costType: "free", publishedAt: NOW - 86400000 },
    { title: "unknown", costType: "unknown", publishedAt: NOW },
  ]);
  assert.deepEqual(sorted.map((i) => i.title), ["free", "unknown", "paid"]);
});

test("币安公告源：mint 双门 + 黑客松，Alpha 空投不混入", () => {
  const payload = { data: { catalogs: [{ catalogName: "Latest", articles: [
    { code: "m1", title: "Agent ID holders: free mint for Agentic Wallet users",
      releaseDate: NOW - 86400000 },
    { code: "h1", title: "Agent ID Hackathon: Build dApps to Win 60,000 USDC Rewards",
      releaseDate: NOW - 40 * 86400000 },
    { code: "a1", title: "Binance Alpha Airdrop: Claim 43 DGAI with Alpha Points",
      releaseDate: NOW - 86400000 },
    { code: "n1", title: "NFT mint opens for everyone", releaseDate: NOW - 86400000 },
  ] }] } };
  const { mintItems, hackathons } = parseBinanceAnnouncements(payload, NOW);
  assert.equal(mintItems.length, 1);
  assert.equal(mintItems[0].costType, "free");
  assert.equal(mintItems[0].official, true);
  assert.equal(hackathons.length, 1);
  assert.match(hackathons[0].prizeText, /60,000 USDC/);
  assert.equal(hackathons[0].costLabel, "报名费待核实");
});

test("Devpost 黑客松解析：奖金 HTML 提取、相关性与 open 过滤、域名校验", () => {
  const payload = { meta: { total_count: 37 }, hackathons: [
    { title: "Open Agentic Web Challenge", open_state: "open",
      url: "https://cognizant-agenticweb.devpost.com/",
      time_left_to_submission: "15 days left",
      submission_period_dates: "Nov 11, 2026 - Jan 11, 2027",
      themes: [{ name: "Machine Learning/AI" }],
      prize_amount: "$<span data-currency-value>10,000</span>",
      registrations_count: 9866, organization_name: "Cognizant", invite_only: false },
    { title: "Twilio AI Challenge", organization_name: "Twilio", open_state: "open", url: "https://twilio.devpost.com/", themes: [{ name: "Machine Learning/AI" }] },
    { title: "Code for Humanity", open_state: "open", url: "https://cfh.devpost.com/", themes: [{ name: "Blockchain" }] },
    { title: "Baking Contest", open_state: "open", url: "https://bake.devpost.com/",
      themes: [{ name: "Food" }], prize_amount: "$<span data-currency-value>500</span>" },
    { title: "Old AI Hack", open_state: "ended", url: "https://old.devpost.com/",
      themes: [{ name: "Machine Learning/AI" }] },
    { title: "AI Phish", open_state: "open", url: "https://devpost.com.evil.example/",
      themes: [{ name: "Machine Learning/AI" }] },
  ] };
  const { hackathons, totalCount } = parseDevpostHackathons(payload);
  assert.equal(totalCount, 37);
  assert.equal(hackathons.length, 1);
  assert.equal(hackathons[0].prizeAmountUsd, 10000);
  assert.equal(hackathons[0].stage, "进行中（Devpost 标注 open）");
  assert.equal(hackathons[0].costLabel, "报名费待核实");
});

function stubFetch({ xHit }) {
  const pub = new Date(NOW - 3600000).toUTCString();
  const rss = xHit
    ? `<rss><channel>
      <item><title>Agentic Wallet Agent ID free mint now live for .ai holders</title>
      <link>https://x.com/BinanceWallet/status/111</link><pubDate>${pub}</pubDate></item>
      <item><title>Agent ID mint: each wallet mint price 5 USDT, Agentic Wallet only</title>
      <link>https://x.com/BinanceWallet/status/112</link><pubDate>${pub}</pubDate></item>
      </channel></rss>`
    : `<rss><channel><item><title>Market update</title>
      <link>https://x.com/BinanceWallet/status/113</link><pubDate>${pub}</pubDate></item></channel></rss>`;
  return async (url) => {
    const u = String(url);
    if (u.includes("xcopy.uk/BinanceWallet/")) return new Response(rss, { status: 200 });
    if (u.includes("xcopy.uk/")) return new Response("no", { status: 404 }); // 其余 7 账号镜像挂
    if (u.includes("web3.binance.com/en/agent-id")) return new Response("challenge", { status: 202 });
    if (u.includes("binance.com/bapi")) return jsonRes({ data: { catalogs: [{ catalogName: "Latest", articles: [
      { code: "h1", title: "Agent ID Hackathon: Win 60,000 USDC", releaseDate: NOW - 40 * 86400000 },
    ] }] } });
    if (u.includes("devpost.com/api/hackathons")) return jsonRes({ meta: { total_count: 37 }, hackathons: [
      { title: "Open Agentic Web Challenge", open_state: "open",
        url: "https://cognizant-agenticweb.devpost.com/",
        themes: [{ name: "Machine Learning/AI" }],
        prize_amount: "$<span data-currency-value>10,000</span>",
        submission_period_dates: "Nov 11, 2026 - Jan 11, 2027",
        time_left_to_submission: "15 days left", organization_name: "Cognizant" },
    ] });
    throw new Error("unexpected " + u);
  };
}

test("agentmint 模拟线上受限：X 1/8 + 目录 202，免费优先/付费标注/黑客松分区", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = stubFetch({ xHit: true });
  try {
    const body = await collectAgentMint(NOW);
    assert.equal(body.ok, true);
    assert.equal(body.restricted, true);
    assert.equal(body.reachable.xAccounts, "1/8");
    assert.equal(body.reachable.directory, false);
    assert.equal(body.reachable.binanceAnnouncements, true);
    assert.equal(body.reachable.devpostHackathons, true);
    const dir = body.sources.find((s) => s.key === "agent-id-directory");
    assert.equal(dir.httpStatus, 202);
    assert.equal(dir.restricted, true);
    assert.match(dir.note, /202.*受限|受限.*202/);
    assert.match(dir.note, /不等于没有项目/);
    assert.equal(body.items.length, 2);
    assert.equal(body.items[0].costType, "free"); // 免费优先
    assert.equal(body.items[1].costType, "paid");
    assert.equal(body.items[1].costLabel, "需付费·0撸不参与");
    assert.equal(body.counts.free, 1);
    assert.equal(body.counts.paid, 1);
    assert.equal(body.hackathons.length, 2); // 币安公告 + Devpost，单独成区
    assert.ok(body.hackathons.every((h) => h.kind === "hackathon"));
    assert.equal(body.fallback.directoryUrl, "https://web3.binance.com/en/agent-id");
    assert.equal(body.emptyReason, null);
  } finally { globalThis.fetch = orig; }
});

test("agentmint items=0 明示源受限非无项目 + fallback 官方入口", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = stubFetch({ xHit: false });
  try {
    const body = await collectAgentMint(NOW);
    assert.equal(body.items.length, 0);
    assert.equal(body.restricted, true);
    assert.match(body.emptyReason, /源受限/);
    assert.match(body.emptyReason, /不是确认无项目/);
    assert.match(body.note, /0 条是源受限/);
    assert.ok(body.fallback.directoryUrl.includes("web3.binance.com"));
    assert.ok(body.hackathons.length >= 1); // 黑客松区仍有数，不全空
  } finally { globalThis.fetch = orig; }
});

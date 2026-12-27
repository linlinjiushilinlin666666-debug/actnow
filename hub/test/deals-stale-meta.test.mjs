import test from "node:test";
import assert from "node:assert/strict";
import { srcManmanbuy, rememberManmanbuySnapshot, resetManmanbuySnapshot,
  manmanbuySnapshotFallback, formatSnapshotAge, dealMeta, normalize,
  mapEleduckPosts, eleduckJobMeta, isCaptchaBypassPost, collectDeals } from "../../functions/api/deals.js";
const now = Date.parse("2026-12-28T02:00:00+08:00");
const ITEM_HTML = `<ul><li class="item"><a class="itemTitle" title="京东测试纸巾 9.9元" href="discuxiao_123.aspx">京东测试纸巾</a>` +
  `<a class="itemSubTitle" href="discuxiao_123.aspx">9.9元</a><span class="mall">京东</span></li></ul>`;

test("manmanbuy首轮0条整源重试一次且绕缓存cacheTtl=0", async () => {
  const calls = [];
  let round = 0;
  const fetchImpl = async (url, enc, timeout, opts) => {
    calls.push({ url, cacheTtl: opts && opts.cacheTtl });
    if (url === "https://cu.manmanbuy.com/" && round > 0) return ITEM_HTML;
    if (url === "https://www.manmanbuy.com/") round++; // 首轮备用入口跑完后进入重试轮
    return "<html>拦截页</html>";
  };
  const items = await srcManmanbuy(now, { fetchImpl });
  assert.equal(items.length, 1);
  assert.equal(items[0].priceValue, 9.9);
  const retryCalls = calls.slice(7);
  assert.ok(retryCalls.length >= 4, "重试轮应再抓主入口页");
  assert.ok(retryCalls.every((c) => c.cacheTtl === 0), "重试须绕缓存");
  assert.ok(calls.slice(0, 7).every((c) => c.cacheTtl === undefined), "首轮走默认边缘缓存");
});

test("manmanbuy两轮都失败如实抛错", async () => {
  let n = 0;
  await assert.rejects(
    () => srcManmanbuy(now, { fetchImpl: async () => { n++; throw new Error("HTTP 403"); } }),
    /未解析到条目/);
  assert.equal(n, 14); // (4主入口+3备用) x 2轮
});

test("manmanbuy快照兜底:state=stale/count/note含年龄/条目标stale且不污染快照", () => {
  resetManmanbuySnapshot();
  assert.equal(manmanbuySnapshotFallback(null, now, "抓取超时"), null); // 无快照如实failed
  const snap = rememberManmanbuySnapshot([
    { title: "京东纸巾 9.9元", url: "https://cu.manmanbuy.com/discuxiao_1.aspx", source: "慢慢买", publishedAt: now - 3600000, priceText: "9.9元", priceValue: 9.9 },
    { title: "过期旧条目", url: "https://cu.manmanbuy.com/discuxiao_2.aspx", source: "慢慢买", publishedAt: now - 8 * 86400000 },
  ], now);
  const fb = manmanbuySnapshotFallback(snap, now + 2 * 3600000, "抓取超时");
  assert.equal(fb.source.state, "stale");
  assert.equal(fb.source.count, 1); // 过7天条目不兜底
  assert.match(fb.source.note, /快照兜底/);
  assert.match(fb.source.note, /约2小时前/);
  assert.match(fb.source.note, /抓取超时/);
  assert.equal(fb.items[0].stale, true);
  assert.equal(snap.items[0].stale, undefined); // 克隆不污染快照原件
  const d = normalize(fb.items[0], now + 2 * 3600000);
  assert.equal(d.stale, true);
  assert.equal(formatSnapshotAge(30 * 60000), "约30分钟前");
  assert.equal(formatSnapshotAge(2 * 86400000), "约2天前");
  resetManmanbuySnapshot();
});

test("dealMeta:到手价/领取步骤/截止实名名额复用freeMeta,缺失明写未明写", () => {
  const m = dealMeta({ title: "京东纸巾", summary: "需实名绑卡 限量50份 截止12月31日",
    priceText: "9.9元", joinWay: "领券后下单" });
  assert.equal(m.finalPrice, "9.9元");
  assert.equal(m.claimSteps, "领券后下单");
  assert.match(m.deadlineText, /12月31日/);
  assert.match(m.realName, /实名/);
  assert.match(m.quota, /50/);
  const empty = dealMeta({ title: "某好价", summary: "", priceText: "", joinWay: "" });
  assert.equal(empty.finalPrice, "未明写");
  assert.equal(empty.claimSteps, "原文未提");
  assert.equal(empty.deadlineText, "原文未提");
  const d = normalize({ title: "淘宝零食 19.9元", url: "https://example.com/a", source: "慢慢买",
    publishedAt: now - 3600000, priceText: "19.9元", priceValue: 19.9, joinWay: "领券下单" }, now);
  assert.equal(d.dealMeta.finalPrice, "19.9元");
  assert.equal(d.dealMeta.claimSteps, "领券下单");
  assert.equal(d.jobMeta, undefined); // 非接单条目不凑jobMeta
});

test("eleduck jobMeta:pay/duration/comments/views/竞争分档并透传normalize", () => {
  const out = mapEleduckPosts([
    { id: "a1", title: "远程兼职 数据标注 40元/小时", summary: "工期2周,长期合作优先",
      published_at: "2026-12-27T10:00:00+08:00", tags: [{ name: "线上兼职" }],
      comments_count: 15, views_count: 320 },
    { id: "a2", title: "外包零活 写脚本", summary: "报酬面议",
      published_at: "2026-12-27T11:00:00+08:00", tags: [{ name: "外包零活" }] },
  ], now);
  assert.equal(out.length, 2);
  const j1 = out.find((x) => x.url.endsWith("/a1")).jobMeta;
  assert.match(j1.pay, /40元\/小时/);
  assert.equal(j1.duration, "2周");
  assert.equal(j1.comments, 15);
  assert.equal(j1.views, 320);
  assert.match(j1.competition, /竞争高·评论15/);
  const j2 = out.find((x) => x.url.endsWith("/a2")).jobMeta;
  assert.equal(j2.pay, "原文未明写");
  assert.equal(j2.duration, "原文未明写");
  assert.equal(j2.comments, null);
  assert.match(j2.competition, /竞争未知/);
  assert.match(eleduckJobMeta({ title: "x", summary: "3天内交付", comments_count: 1 }, "").duration, /3天内交付/);
  assert.match(eleduckJobMeta({ title: "x", summary: "", comments_count: 40 }, "").competition, /竞争激烈·评论40/);
  const d = normalize(out[0], now);
  assert.ok(d.jobMeta && d.jobMeta.competition);
  assert.ok(d.dealMeta); // 羊毛字段与接单字段共存
});

test("eleduck绕过人机验证帖map层直接过滤(ZXf8Lz类)", () => {
  const base = { published_at: "2026-12-27T10:00:00+08:00", tags: [{ name: "外包零活" }] };
  const out = mapEleduckPosts([
    { ...base, id: "ZXf8Lz", title: "求绕过人机验证的方案 500元", summary: "外包" },
    { ...base, id: "b2", title: "外包零活", summary: "需要 captcha 破解能力" },
    { ...base, id: "b3", title: "网站人机验证接入咨询", summary: "兼职" },
    { ...base, id: "ok1", title: "远程兼职 客服 30元/小时", summary: "兼职" },
  ], now);
  assert.deepEqual(out.map((x) => x.url.split("/").pop()), ["ok1"]);
  assert.equal(isCaptchaBypassPost({ title: "正常兼职", summary: "客服" }), false);
});

test("collectDeals集成:manmanbuy失败用快照兜底进流,无快照如实failed", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("network down"); };
  try {
    resetManmanbuySnapshot();
    let out = await collectDeals(now, { skipCrypto: true });
    let src = out.sources.find((s) => s.key === "manmanbuy");
    assert.equal(src.state, "failed");
    assert.equal(src.count, 0);
    rememberManmanbuySnapshot([
      { title: "京东纸巾 9.9元", url: "https://cu.manmanbuy.com/discuxiao_9.aspx",
        source: "慢慢买", publishedAt: now - 3600000, priceText: "9.9元", priceValue: 9.9 },
    ], now - 3600000);
    out = await collectDeals(now, { skipCrypto: true });
    src = out.sources.find((s) => s.key === "manmanbuy");
    assert.equal(src.state, "stale");
    assert.equal(src.count, 1);
    assert.match(src.note, /快照约1小时前/);
    const stale = out.deals.filter((d) => d.stale);
    assert.equal(stale.length, 1);
    assert.equal(stale[0].dealMeta.finalPrice, "9.9元");
    assert.equal(out.summary.staleItems, 1);
    assert.equal(out.summary.staleSources, 1);
  } finally {
    globalThis.fetch = origFetch;
    resetManmanbuySnapshot();
  }
});
import { manmanbuySeedFromPayload } from "../../functions/api/deals.js";
test("seed from old payload extracts manmanbuy only", () => {
  const seed = manmanbuySeedFromPayload({ updatedAt: 123, deals: [
    { title: "a", source: "慢慢买", url: "https://cu.manmanbuy.com/discuxiao_1.aspx" },
    { title: "b", source: "电鸭", url: "https://eleduck.com/posts/x" }] });
  assert.equal(seed.at, 123); assert.equal(seed.items.length, 1);
  assert.equal(manmanbuySeedFromPayload({ deals: [] }), null);
});

import { extractPublicContact, mapV2exJobTopics } from "../../functions/api/deals.js";
test("V2EX outsourcing/jobs只登记公开邮箱+报酬", () => {
  const out = mapV2exJobTopics([
    {title:"远程兼职 40元/小时",url:"https://www.v2ex.com/t/1",created:now/1000-3600,replies:3,content:"x".repeat(300)+" 投递 hr@example.com 周结"},
    {title:"无邮箱外包 100元",url:"https://www.v2ex.com/t/2",created:now/1000-3600,replies:0,content:"站内私信"},
    {title:"旧帖",url:"https://www.v2ex.com/t/3",created:now/1000-8*86400,replies:0,content:"old@example.com"}], now);
  assert.equal(out.length, 1);
  assert.equal(out[0].publicContact.email, "hr@example.com");
  assert.match(out[0].jobMeta.pay, /40元\/小时/);
  assert.match(out[0].note, /未自动投递/);
  const d = normalize(out[0], now);
  assert.equal(d.publicContact.email, "hr@example.com");
});
test("故障注入summary:staleItems计数+公开联系只登记", async () => {
  assert.deepEqual(extractPublicContact("投递邮箱 hr@example.com 兼职"), {email:"hr@example.com",form:null,channel:"公开邮箱",note:"只登记线索·未自动投递·投递前人工核"});
  assert.equal(extractPublicContact("表单 https://tally.so/r/abc123").channel, "公开表单");
  assert.equal(extractPublicContact("无联系方式"), null);
  const d = normalize({title:"兼职 100元",url:"https://example.com/j",source:"V2EX外包",publishedAt:now-3600000,summary:"邮箱 hr@example.com"}, now);
  assert.equal(d.publicContact.email, "hr@example.com");
});

test("jobType分型:jobs全职猎头/outsourcing外包/电鸭兼职", async () => {
  const { classifyJobType } = await import("../../functions/api/deals.js");
  assert.equal(classifyJobType("AI BD总监 justinxu@futuretalent.com.cn 50-70K/m"), "headhunter");
  assert.equal(classifyJobType("远程兼职 40元/小时 周结"), "gig");
  const out = mapV2exJobTopics([
    {title:"AI BD总监 50-70K/m",url:"https://www.v2ex.com/t/9",created:now/1000-3600,replies:1,node:{name:"jobs"},content:"投递 justinxu@futuretalent.com.cn"},
    {title:"外包开发",url:"https://www.v2ex.com/t/10",created:now/1000-3600,replies:1,node:{name:"outsourcing"},content:"预算 500元 hr@example.com"},
  ], now);
  assert.equal(out.find(x=>x.url.endsWith("/t/9")).jobType, "headhunter");
  assert.equal(out.find(x=>x.url.endsWith("/t/10")).jobType, "gig");
  const d = normalize(out[0], now);
  assert.equal(d.jobType, out[0].jobType);
  assert.equal(d.publicContact.email, out[0].publicContact.email);
});

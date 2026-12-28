// 任务C回归:GOTD真领字段 / Freelancer公开项目源 / 电鸭投递包露出
// 运行:node scripts/test-deals-cash.mjs
import { readFileSync } from "node:fs";
import { mapGotdItems, mapFreelancerProjects, mapHimalayasJobs, mapHnJobs, buildDealSummary, normalize, rememberV2exJobsSnapshot, resetV2exJobsSnapshot, v2exJobsSnapshotFallback, v2exJobsSeedFromPayload } from "../functions/api/deals.js";

let fail = 0;
const check = (name, cond, extra = "") => {
  if (!cond) fail++;
  console.log((cond ? "PASS" : "FAIL") + " " + name + (extra ? " " + extra : ""));
};
const now = Date.parse("2026-12-28T02:00:00Z");

// 1) GOTD Turbo Play 实样(pubDate 2026-12-27 08:00 UTC,<24h)
const gotd = mapGotdItems([{ title: "Turbo Play 3.1014",
  url: "https://www.giveawayoftheday.com/turbo-play-3-1014/",
  publishedAt: Date.parse("2026-12-27T08:00:00Z"), summary: "all-in-one editor" }], now);
check("gotd 1条", gotd.length === 1);
check("gotd joinWay邮箱或分享换下载", /填邮箱或社交分享换下载/.test(gotd[0].joinWay), gotd[0].joinWay);
check("gotd joinWay窗口内装+激活", /窗口内下载安装并注册激活/.test(gotd[0].joinWay));
check("gotd note无需付款/银行卡/注册账号", /无需付款\/银行卡\/注册账号/.test(gotd[0].note), gotd[0].note);
const gd = normalize(gotd[0], now);
check("gotd normalize free=true", gd.free === true);
check("gotd 不误判垫资/实名", gd.freeMeta.advance === "原文未提" && gd.freeMeta.realName === "原文未提",
  gd.freeMeta.advance + "/" + gd.freeMeta.realName);
check("gotd instantCash=no(非现金)", gd.instantCash.level === "no");
check("gotd 过期>24h掉出", mapGotdItems([{ title: "X", url: "https://e.com",
  publishedAt: now - 25 * 3600000 }], now).length === 0);

// 2) Freelancer:严门+只登记+possible不confirmed
const base = { status: "active", deleted: false, nonpublic: false,
  time_submitted: now / 1000 - 3600, seo_url: "web/Foo", title: "Build a landing page",
  description: "Need a page", type: "fixed", currency: { code: "USD" },
  budget: { minimum: 250, maximum: 750 }, bid_stats: { bid_count: 12 },
  jobs: [{ name: "HTML" }] };
const fl = mapFreelancerProjects([base,
  { ...base, seo_url: "web/cheap", budget: { minimum: 10, maximum: 30 } },
  { ...base, seo_url: "web/inr", currency: { code: "INR" }, budget: { minimum: 600, maximum: 1500 } },
  { ...base, seo_url: "web/hot", bid_stats: { bid_count: 127 } },
  { ...base, seo_url: "web/off", description: "contact me on telegram" },
  { ...base, seo_url: "web/old", time_submitted: now / 1000 - 72 * 3600 },
  { ...base, seo_url: "web/cap", title: "Bypass captcha for me" },
  { ...base, seo_url: "web/hr", type: "hourly", budget: { minimum: 15, maximum: 25 },
    bid_stats: { bid_count: 3 } },
], now);
check("freelancer 严门后2条", fl.length === 2, fl.map((x) => x.url).join(","));
check("freelancer 按竞标数升序", /web\/hr$/.test(fl[0].url));
check("freelancer 时薪预算原币种", /时薪预算 USD 15–25\/小时/.test(fl[0].jobMeta.pay), fl[0].jobMeta.pay);
check("freelancer 公开表单登记", fl[1].publicContact.form === fl[1].url &&
  /投递需注册/.test(fl[1].publicContact.channel));
check("freelancer joinWay未自动投递", /未自动投递/.test(fl[1].joinWay));
const fd = normalize(fl[1], now);
check("freelancer normalize possible非confirmed", fd.instantCash.level === "possible", fd.instantCash.level);
check("freelancer jobType gig+海外", fd.jobType === "gig" && fd.region === "海外");
check("freelancer publicContact透传", !!fd.publicContact && !!fd.publicContact.form);

// 3) 电鸭投递包:首页+羊毛页各一,YgfrNd已选定只投此单/VvfkWK放着/等本人登录/时段待定
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
check("投递包出现2处", (html.match(/class="cash-pack"/g) || []).length === 2);
check("投递包标80元当天结算", (html.match(/80 元当天结算/g) || []).length >= 2);
check("投递包两处标已选定只投此单", (html.match(/已选定·只投此单·等本人登录/g) || []).length === 2);
check("投递包两处标VvfkWK放着不投", (html.match(/VvfkWK（40 元\/小时周结）先放着、不投/g) || []).length === 2);
check("投递包无VvfkWK投递链接", !/eleduck\.com\/posts\/VvfkWK/.test(html));
check("投递包两处标等本人登录+电量", (html.match(/等本人登录电鸭投递（电量≥5）/g) || []).length === 2);
check("投递包两处标时段待定占位", (html.match(/可测时段待定（文案留占位，定好再填）/g) || []).length === 2
  && (html.match(/【时段待定，定好后填】/g) || []).length === 2);
check("投递包两处标核帖未关闭", (html.match(/2026-12-28 核帖未关闭/g) || []).length === 2);
check("投递包标未入账现金0", /未投递、未入账，现金仍为 0/.test(html));
check("投递包链YgfrNd", (html.match(/eleduck\.com\/posts\/YgfrNd/g) || []).length === 2);
const homeIdx = html.indexOf('class="cash-pack"'), dealsIdx = html.indexOf('id="homeDeals"');
check("首页投递包在今日必薅之前", homeIdx > 0 && homeIdx < dealsIdx);
const woolIdx = html.indexOf('class="cash-pack"', homeIdx + 1), tabsIdx = html.indexOf('id="woolTabs"');
check("羊毛页投递包在tabs之前", woolIdx > 0 && woolIdx < tabsIdx);
const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
check("复制按钮逻辑在app.js", /data-copy-target/.test(app) && /不自动投递/.test(app));

// 4) GOTD卡面真领条件/海外/24h截止 + Himalayas免登录源只登记 + summary一致
check("gotd 海外+expiresAt=发布+24h", gotd[0].region === "海外" &&
  gotd[0].expiresAt === Date.parse("2026-12-28T08:00:00Z"), String(gotd[0].expiresAt));
check("gotd statusText真领条件已核", /真领条件已核·填邮箱或分享换下载·窗口内装\+激活/.test(gotd[0].statusText));
check("gotd normalize透传截止/状态", gd.expiresAt === gotd[0].expiresAt && gd.statusText === gotd[0].statusText && gd.region === "海外");
const himBase = { title: "Remote Video Editor", companyName: "Acme",
  employmentType: "Contractor", minSalary: 30, maxSalary: 45, currency: "USD",
  salaryPeriod: "hourly", pubDate: now / 1000 - 3600, expiryDate: now / 1000 + 86400,
  applicationLink: "https://himalayas.app/companies/acme/jobs/remote-video-editor",
  locationRestrictions: [], excerpt: "Edit short videos remotely" };
const him = mapHimalayasJobs([himBase,
  { ...himBase, title: "US Only Role", locationRestrictions: ["United States"] },
  { ...himBase, title: "Full Time Role", employmentType: "Full Time" },
  { ...himBase, title: "No Salary Role", minSalary: null },
  { ...himBase, title: "Old Role", pubDate: now / 1000 - 8 * 86400 },
], now);
check("himalayas 严门后1条(限美/全职/无薪/过期排除)", him.length === 1, him.map((x) => x.title).join(","));
check("himalayas 报酬原币种+只登记", /USD 30–45\/小时/.test(him[0].jobMeta.pay) &&
  /只登记·未自动投递/.test(him[0].joinWay) && !!him[0].publicContact.form);
const hd = normalize(him[0], now);
check("himalayas normalize possible非confirmed gig海外",
  hd.instantCash.level === "possible" && hd.jobType === "gig" && hd.region === "海外", hd.instantCash.level);
const sm = buildDealSummary([gd, fd, hd],
  [{ count: 2 }, { count: 3 }]);
check("summary total/sourceItems/deduped一致", sm.total === 3 && sm.sourceItems === 5 && sm.deduped === 2);
check("summary free1 possible2 gig2 full0 other0合计一致",
  sm.free === 1 && sm.instantPossible === 2 && sm.instantPossibleGig === 2 &&
  sm.instantPossibleFulltime === 0 && sm.instantPossibleOther === 0 &&
  sm.instantPossibleGig + sm.instantPossibleFulltime + sm.instantPossibleOther === sm.instantPossible,
  JSON.stringify(sm));
check("app总览按明细现算+去重说明", /页面计数一律按 deals 明细现算/.test(app) && /跨源去重/.test(app));

// 5) v2ex-jobs缓存备用:快照兜底标stale/过期不兜/种子提取
resetV2exJobsSnapshot();
const v2item = { title: "外包做个小程序", url: "https://www.v2ex.com/t/1",
  source: "V2EX外包/酷工作(公开邮箱线索)", publishedAt: now - 3600000, jobType: "gig" };
rememberV2exJobsSnapshot([v2item], now - 1800000);
const fb = v2exJobsSnapshotFallback({ at: now - 1800000, items: [v2item] }, now, "403 被拦");
check("v2ex-jobs兜底stale+条目标stale", !!fb && fb.source.state === "stale" &&
  fb.source.key === "v2ex-jobs" && fb.items[0].stale === true && /快照兜底/.test(fb.source.note), fb && fb.source.note);
check("v2ex-jobs快照全过期不兜底", v2exJobsSnapshotFallback(
  { at: now, items: [{ ...v2item, publishedAt: now - 8 * 86400000 }] }, now, "403") === null);
check("v2ex-jobs无快照不编造", v2exJobsSnapshotFallback(null, now, "403") === null);
const seed2 = v2exJobsSeedFromPayload({ updatedAt: now, deals: [v2item, gd] });
check("v2ex-jobs种子只取V2EX外包条目", !!seed2 && seed2.items.length === 1);
resetV2exJobsSnapshot();

console.log(fail ? `\n${fail} FAIL` : "\nALL PASS");
process.exit(fail ? 1 : 0);

// HN public-email contract source
const hnNow=Date.parse("2026-12-28T12:00:00+08:00");
const hn=mapHnJobs([
 {objectID:"1",parent_id:50716606,created_at_i:hnNow/1000-86400,comment_text:"Acme | Engineer | REMOTE | Full-time (Contractor) | USD $3,000/month contact jobs@acme.example"},
 {objectID:"2",parent_id:50716606,created_at_i:hnNow/1000-86400,comment_text:"Beta | Sales | REMOTE | Contract Commission only $100 jobs@beta.example"},
 {objectID:"3",parent_id:999,created_at_i:hnNow/1000-86400,comment_text:"Reply REMOTE contract $50/h a@b.example"},
],50716606,hnNow);
assert.equal(hn.length,1); assert.equal(hn[0].publicContact.email,"jobs@acme.example"); assert.equal(hn[0].jobType,"gig");
console.log("hn-jobs PASS");

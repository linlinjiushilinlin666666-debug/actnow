// ActNow 撸毛情报接口：服务端抓取公开数据源，归一化、去重、评分后返回 JSON。
// 数据源均为公开 RSS / 公开接口 / 公开网页，不含需登录私域与需密钥的联盟 API。
// 抓不到的源如实返回失败状态；提取不到的字段不编造。

const UA =
"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const TIMEOUT_MS = 7000;

async function fetchText(url, encoding) {
const ctrl = new AbortController();
const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
try {
const res = await fetch(url, {
headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/json,*/*", "Accept-Language": "zh-CN,zh;q=0.9" },
signal: ctrl.signal,
cf: { cacheTtl: 600, cacheEverything: true},
});
if (!res.ok) throw new Error("HTTP " + res.status);
const buf = await res.arrayBuffer();
return new TextDecoder(encoding || "utf-8").decode(buf);
} finally {
clearTimeout(timer);
}
}
async function fetchJson(url) {
const text = await fetchText(url);
return JSON.parse(text);
}

/* ---------- 文本工具 ---------- */
function decodeEntities(s) {
return String(s || "")
.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
.replace(/&lt;/g, "<").replace(/&gt;/g, ">")
.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
.replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}
function stripTags(s) {
return decodeEntities(s).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function tag(block, name) {
const m = block.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
return m? m[1].trim(): "";
}
function parseRss(xml) {
const items = [];
const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
for (const b of blocks) {
const title = stripTags(tag(b, "title"));
const link = stripTags(tag(b, "link"));
if (!title ||!link) continue;
const pub = tag(b, "pubDate") || tag(b, "dc:date");
const ts = pub? Date.parse(pub): NaN;
items.push({
title,
url: link,
publishedAt: isFinite(ts)? ts: null,
summary: stripTags(tag(b, "description")).slice(0, 220),
});
}
return items;
}

/* ---------- 字段提取 ---------- */
const PLATFORMS = [
["京东", /京东|京造/], ["淘宝天猫", /淘宝|天猫|88VIP|淘金币/], ["拼多多", /拼多多|多多/],
["美团", /美团/], ["饿了么", /饿了么|淘宝闪购/], ["支付宝", /支付宝/], ["微信支付", /微信支付|微信立减/],
["云闪付", /云闪付/], ["抖音", /抖音/], ["快手", /快手/], ["Epic", /Epic/i], ["Steam", /Steam/i],
["招商银行", /招行|招商银行/], ["建设银行", /建行|建设银行/], ["工商银行", /工行|工商银行/],
["农业银行", /农行|农业银行/], ["中国银行", /中行|中国银行/], ["交通银行", /交行|交通银行/],
["平安银行", /平安银行/], ["浦发银行", /浦发/], ["唯品会", /唯品会/], ["苏宁", /苏宁/],
];
function detectPlatform(text, fallback) {
for (const [name, re] of PLATFORMS) if (re.test(text)) return name;
return fallback || "其他";
}
function detectCategory(text, fallback) {
if (/外卖|霸王餐|餐补|奶茶券|咖啡券/.test(text)) return "外卖";
if (/银行|信用卡|刷卡|立减金|支付红包|云闪付|支付宝|微信支付|数字人民币/.test(text)) return "银行支付";
if (/话费|流量|会员|月卡|季卡|年卡|视频会员|音乐会员|网盘/.test(text) &&!/PLUS|88VIP|京东PLUS/.test(text)) return "话费会员";
if (/国补|以旧换新|消费券|政府补贴/.test(text)) return "国补补贴";
if (/游戏|Epic|Steam|限免.*(玩|领)|DLC/i.test(text)) return "游戏限免";
if (/软件|限免|激活码|授权|Pro版|专业版/.test(text)) return "软件限免";
if (/免费领|0元|零元|白嫖|免费送|赠送|免费领取/.test(text)) return "免费领";
if (/出行|打车|地铁|公交|机票|酒店|加油/.test(text)) return "出行";
return fallback || "电商好价";
}
const THRESHOLD_RULES = [
["新用户", /新用户|新人|首单|首购|新客/], ["88VIP", /88VIP/i], ["京东PLUS", /PLUS会员|京东PLUS|需PLUS|PLUS、|Plus会员/],
["需会员", /需会员|会员专享|会员价|需入会/], ["限地区", /限地区|部分地区|地区专享|限.{0,6}省|限.{0,6}市/],
["需绑卡", /绑卡|绑定银行卡/], ["学生专享", /学生/], ["需试用", /需试用|试用/], ["需凑单", /凑单/],
["限时限量", /限时|限量|秒杀|手慢无/], ["需实名", /实名/],
];
function detectThreshold(text) {
const hits = [];
for (const [name, re] of THRESHOLD_RULES) if (re.test(text)) hits.push(name);
return hits.slice(0, 3).join(" · ");
}
function extractPrice(text) {
const m = text.match(/(\d+(?:\.\d+)?)\s*元/);
if (!m) return { priceText: "", priceValue: null};
return { priceText: m[1] + "元", priceValue: parseFloat(m[1])};
}
function extractDiscount(text) {
const parts = [];
let m = text.match(/满\s*(\d+(?:\.\d+)?)\s*减\s*(\d+(?:\.\d+)?)/);
if (m) parts.push("满" + m[1] + "减" + m[2]);
m = text.match(/立减\s*(\d+(?:\.\d+)?)\s*元?/);
if (m) parts.push("立减" + m[1] + "元");
m = text.match(/(\d+(?:\.\d+)?)\s*折/);
if (m && parseFloat(m[1]) < 10) parts.push(m[1] + "折");
m = text.match(/返(?:现|超市卡|京豆|红包)?\s*(\d+(?:\.\d+)?)\s*元/);
if (m) parts.push("返" + m[1] + "元");
m = text.match(/(\d+(?:\.\d+)?)\s*元红包/);
if (m) parts.push(m[1] + "元红包");
return parts.join(" · ");
}
function bjNowParts(now) {
const d = new Date(now + 8 * 3600 * 1000);
return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, day: d.getUTCDate()};
}
function extractExpiry(text, now) {
// 只提取文本里明确写出的截止日期，不猜测
let m = text.match(/(?:截止|截至|至|到)\s*(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2})[:：](\d{2}))?/);
if (m) {
const { y} = bjNowParts(now);
let year = m[1]? +m[1]: y;
const hh = m[4]? +m[4]: 23, mm = m[5]? +m[5]: 59;
let ts = Date.UTC(year, +m[2] - 1, +m[3], hh - 8, mm);
if (!m[1] && ts < now - 86400000) ts = Date.UTC(year + 1, +m[2] - 1, +m[3], hh - 8, mm);
return ts;
}
if (/今日截止|今天截止|今晚截止|今日最后|仅限今日|仅限今天/.test(text)) {
const { y, mo, day} = bjNowParts(now);
return Date.UTC(y, mo - 1, day, 23 - 8, 59);
}
return null;
}
function isFree(d) {
// 有明确售价(>0)的不是免费,哪怕标题/摘要里提到"免费领券"等字样;
// 免费只认:价格为0,或标题明确写免费领/限免/0元(摘要提及不算,防资讯文误标)
if (d.priceValue!= null && d.priceValue > 0) return false;
if (d.priceValue === 0) return true;
return /免费领|免费领取|限免|0元|零元|白嫖|免费送|喜加一/.test(d.title);
}
function scoreDeal(d, now) {
let s = 40;
const text = d.title + " " + (d.summary || "");
if (isFree(d)) s += 22;
if (d.priceValue!= null) {
if (d.priceValue <= 1) s += 22;
else if (d.priceValue <= 10) s += 15;
else if (d.priceValue <= 50) s += 8;
else if (d.priceValue <= 200) s += 3;
}
const dm = text.match(/(\d+(?:\.\d+)?)\s*折/);
if (dm) { const z = parseFloat(dm[1]); if (z <= 3) s += 16; else if (z <= 5) s += 12; else if (z <= 8) s += 6;}
if (/满\d+减\d+|立减|红包|返现|免单/.test(text)) s += 8;
if (/国补|消费券/.test(text)) s += 6;
if (d.expiresAt && d.expiresAt > now && d.expiresAt - now < 86400000) s += 10;
if (d.publishedAt) {
const ageH = (now - d.publishedAt) / 3600000;
if (ageH < 2) s += 10; else if (ageH < 8) s += 6; else if (ageH < 24) s += 3;
else if (ageH > 72) s -= 8;
}
if (d.hot) s += Math.min(12, Math.log10(d.hot + 1) * 6);
if (/88VIP|PLUS|会员专享/.test(d.threshold || "")) s -= 4;
if (d.sourceCount > 1) s += Math.min(8, (d.sourceCount - 1) * 4);
return Math.max(1, Math.min(99, Math.round(s)));
}
// 地区判定:只认强信号(Epic/Steam/GamerPower 等海外平台源或平台),其余一律国内,宁可归国内不乱归海外
function detectRegion(raw, platform) {
if (/Epic|Steam|GamerPower/i.test(raw.source || "")) return "海外";
if (/^(Epic|Steam)$/i.test(platform || "")) return "海外";
return "国内";
}
function normalize(raw, now) {
const text = raw.title + " " + (raw.summary || "") + " " + (raw.priceText || "");
const price = raw.priceText? { priceText: raw.priceText, priceValue: raw.priceValue?? null}: extractPrice(text);
const d = {
title: raw.title.trim(),
url: raw.url,
source: raw.source,
sources: [raw.source],
sourceCount: 1,
publishedAt: raw.publishedAt || null,
expiresAt: raw.expiresAt || extractExpiry(text, now),
category: raw.categoryStrong ? raw.category : detectCategory(text, raw.category),
platform: detectPlatform(text, raw.platform),
region: raw.region || detectRegion(raw, detectPlatform(text, raw.platform)),
priceText: price.priceText,
priceValue: price.priceValue,
discountText: raw.discountText || extractDiscount(text),
threshold: detectThreshold(text),
summary: (raw.summary || "").slice(0, 200),
image: raw.image || "",
hot: raw.hot || 0,
};
d.free = isFree(d);
if (d.free &&!d.priceText) d.priceText = "免费";
if (!d.free && d.category === "免费领") d.category = "电商好价";
return d;
}
function dedupeKey(title) {
return title.toLowerCase()
.replace(/^(再降价|闭眼买|历史低价|羊毛福利|首购|限地区|买一送一)[：:、，\s]*/g, "")
.replace(/[\s，。、：:；;！!？?·・\-—_()（）\[\]"'“”‘’/\\|]+/g, "")
.replace(/\d+(?:\.\d+)?元/g, "")
.slice(0, 26);
}
// 跨源同活动常一中一英(如 Epic 游戏:GamerPower 英文名 / IT之家中文名+英文名),
// 标题里的拉丁词组是同一活动的强信号:共享>=2个实词(或1个长词)即视为同一条
const LATIN_STOP = new Set(["epic","games","game","steam","free","the","and","for","with","giveaway","itchio","store","edition"]);
function latinTokens(title) {
return new Set((title.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || []).filter((w) => !LATIN_STOP.has(w)));
}
function sameLatinName(a, b) {
const ta = latinTokens(a), tb = latinTokens(b);
let shared = 0, longest = 0;
for (const w of ta) if (tb.has(w)) { shared++; longest = Math.max(longest, w.length);}
return shared >= 2 || (shared === 1 && longest >= 8);
}
function dedupe(deals) {
const map = new Map();
for (const d of deals) {
let key = dedupeKey(d.title);
if (!map.has(key)) {
for (const [k, prev] of map) {
if (sameLatinName(d.title, prev.title)) { key = k; break;}
}
}
const prev = map.get(key);
if (!prev) { map.set(key, d); continue;}
const keep = (d.score || 0) > (prev.score || 0)? d: prev;
const other = keep === d? prev: d;
keep.sources = [...new Set([...keep.sources,...other.sources])];
keep.sourceCount = keep.sources.length;
keep.hot = Math.max(keep.hot || 0, other.hot || 0);
if (!keep.expiresAt && other.expiresAt) keep.expiresAt = other.expiresAt;
if (!keep.image && other.image) keep.image = other.image;
map.set(key, keep);
}
return [...map.values()];
}

/* ---------- 数据源 ---------- */
const DEAL_KEYWORDS = /免费领|限免|满减|立减|红包|国补|补贴|消费券|薅羊毛|特价|返现|0元|零元|免单|优惠券|立省|省\d+元|降价|秒杀|限时免费|免费送|白嫖/;
async function srcManmanbuy(now) {
const pages = await Promise.allSettled([
fetchText("https://cu.manmanbuy.com/", "gbk"),
fetchText("https://cu.manmanbuy.com/cx_0_0_0_jx_New_2.aspx", "gbk"),
fetchText("https://cu.manmanbuy.com/cx_0_0_0_jx_New_3.aspx", "gbk"),
fetchText("https://cu.manmanbuy.com/cx_0_0_kqbd_jx_New_1.aspx", "gbk"),
]);
const html = pages.filter((p) => p.status === "fulfilled").map((p) => p.value).join("\n");
if (!html) throw new Error("慢慢买抓取失败");
const items = [];
const blocks = html.match(/<li class="item">[\s\S]*?<\/li>/g) || [];
for (const b of blocks) {
const titleM = b.match(/class="itemTitle"[^>]*title="([^"]*)"/) || b.match(/class="itemTitle"[^>]*>([\s\S]*?)<\/a>/);
const subM = b.match(/class="itemSubTitle[^"]*"[^>]*>([\s\S]*?)<\/a>/);
const linkM = b.match(/href="(discuxiao_\d+\.aspx)"/);
if (!titleM ||!linkM) continue;
let title = stripTags(titleM[1]);
const priceText = subM? stripTags(subM[1]): "";
if (priceText && title.endsWith(priceText)) title = title.slice(0, -priceText.length).trim();
const timeM = b.match(/class="time">\s*(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})/);
let publishedAt = null;
if (timeM) {
const { y} = bjNowParts(now);
publishedAt = Date.UTC(y, +timeM[1] - 1, +timeM[2], +timeM[3] - 8, +timeM[4]);
if (publishedAt > now + 3600000) publishedAt = Date.UTC(y - 1, +timeM[1] - 1, +timeM[2], +timeM[3] - 8, +timeM[4]);
}
const mallM = b.match(/class="mall">([^<]+)</);
const imgM = b.match(/<img src="([^"]+)"/);
const pv = priceText.match(/(\d+(?:\.\d+)?)\s*元/);
items.push({
title, url: "https://cu.manmanbuy.com/" + linkM[1], source: "慢慢买",
publishedAt, platform: mallM? stripTags(mallM[1]): "",
priceText, priceValue: pv? parseFloat(pv[1]): null,
image: imgM? imgM[1]: "", category: "电商好价",
});
}
if (!items.length) {
 // 备用入口:www 主站同一批 discuxiao 条目,通用锚点解析(cu 子域在云端出口被拦时兜底)
 try {
  const www = await fetchText("https://www.manmanbuy.com/", "gbk");
  const seen = new Set();
  const re = /<a[^>]+href="[^"]*discuxiao_(\d+)\.aspx"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(www))) {
   if (seen.has(m[1])) continue;
   const tagM = m[0].match(/title="([^"]*)"/);
   const title = stripTags(tagM ? tagM[1] : m[2]);
   if (title.length < 8) continue;
   seen.add(m[1]);
   const pv2 = title.match(/(\d+(?:\.\d+)?)\s*元/);
   items.push({ title, url: "https://cu.manmanbuy.com/discuxiao_" + m[1] + ".aspx", source: "慢慢买",
    publishedAt: null, platform: "", priceText: pv2 ? pv2[1] + "元" : "",
    priceValue: pv2 ? parseFloat(pv2[1]) : null, image: "", category: "电商好价" });
   if (items.length >= 40) break;
  }
 } catch (e) { /* 备用入口也失败则走下面如实报错 */ }
}
if (!items.length) throw new Error("未解析到条目(源站可能拦截云端出口)");
return items;
}
function rssSource(name, url, encoding, filter, category) {
return async () => {
const xml = await fetchText(url, encoding);
let items = parseRss(xml);
// 只认标题里的羊毛信号:摘要里顺带提一句"降价/免费"就放行,会把资讯文(电摩/仿赛行情)误收进来
if (filter) items = items.filter((i) => DEAL_KEYWORDS.test(i.title));
return items.slice(0, 30).map((i) => {
const tp = extractPrice(i.title);
return {...i, source: name, category, priceText: tp.priceText, priceValue: tp.priceValue};
});
};
}
async function srcV2ex() {
const data = await fetchJson("https://www.v2ex.com/api/topics/show.json?node_name=free");
return data.slice(0, 20).map((t) => ({
title: t.title, url: t.url, source: "V2EX免费赠送",
publishedAt: t.created? t.created * 1000: null,
summary: stripTags(t.content || "").slice(0, 200),
hot: t.replies || 0, category: "免费领", categoryStrong: true,
}));
}
async function srcEpic() {
const data = await fetchJson(
"https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN"
);
const els = data?.data?.Catalog?.searchStore?.elements || [];
const items = [];
for (const el of els) {
const offers = el.promotions?.promotionalOffers?.[0]?.promotionalOffers || [];
const total = el.price?.totalPrice;
if (!offers.length ||!total || total.discountPrice!== 0) continue;
const slug = el.productSlug || el.catalogNs?.mappings?.[0]?.pageSlug || el.offerMappings?.[0]?.pageSlug;
if (!slug) continue;
items.push({
title: "Epic 限免：" + el.title,
url: "https://store.epicgames.com/zh-CN/p/" + slug.replace(/\/home$/, ""),
source: "Epic免费游戏", platform: "Epic", category: "游戏限免", categoryStrong: true,
publishedAt: offers[0].startDate? Date.parse(offers[0].startDate): null,
expiresAt: offers[0].endDate? Date.parse(offers[0].endDate): null,
priceText: "免费", priceValue: 0,
discountText: total.originalPrice ? "原价 ¥" + (total.originalPrice / 100).toFixed(0) : "",
image: (el.keyImages || []).find((k) => k.type === "Thumbnail")?.url || "",
});
}
return items;
}
async function srcSteam() {
const data = await fetchJson("https://store.steampowered.com/api/featuredcategories?cc=CN&l=schinese");
const items = [];
for (const cat of Object.values(data)) {
for (const it of cat.items || []) {
if (!it.id ||!it.discount_percent || it.discount_percent < 50) continue;
items.push({
title: "Steam 特惠：" + it.name,
url: "https://store.steampowered.com/app/" + it.id,
source: "Steam中国区特惠", platform: "Steam", category: "游戏限免", categoryStrong: true,
expiresAt: it.discount_expiration? it.discount_expiration * 1000: null,
priceText: it.final_price!= null? "¥" + (it.final_price / 100).toFixed(2).replace(/\.00$/, ""): "",
priceValue: it.final_price!= null? it.final_price / 100: null,
discountText: "-" + it.discount_percent + "%" +
(it.original_price? "（原价 ¥" + (it.original_price / 100).toFixed(0) + "）": ""),
image: it.header_image || "",
});
}
}
return items;
}
async function srcGamerPower() {
const data = await fetchJson("https://www.gamerpower.com/api/giveaways?platform=pc&type=game");
if (!Array.isArray(data)) return [];
return data.filter((g) => g.status === "Active").slice(0, 25).map((g) => ({
title: g.title.replace(/\s*Giveaway\s*$/i, "") + " 免费领取",
url: g.open_giveaway_url || g.gamerpower_url,
source: "GamerPower", category: "游戏限免", categoryStrong: true,
platform: /Epic/i.test(g.platforms || "")? "Epic": /Steam/i.test(g.platforms || "")? "Steam": "其他",
publishedAt: g.published_date? Date.parse(g.published_date.replace(" ", "T") + "Z"): null,
expiresAt: g.end_date && g.end_date!== "N/A"? Date.parse(g.end_date.replace(" ", "T") + "Z"): null,
priceText: "免费", priceValue: 0,
discountText: g.worth && g.worth!== "N/A"? "价值 " + g.worth: "",
summary: stripTags(g.description || "").slice(0, 200),
image: g.thumbnail || "", hot: g.users || 0,
}));
}

const SOURCES = [
{ key: "manmanbuy", name: "慢慢买好价", run: srcManmanbuy},
{ key: "smzdm-post", name: "什么值得买·原创", run: rssSource("什么值得买·原创", "https://post.smzdm.com/feed/", "utf-8", true)},
{ key: "ithome", name: "IT之家(羊毛过滤)", run: rssSource("IT之家", "https://www.ithome.com/rss/", "utf-8", true)},
{ key: "sspai", name: "少数派(羊毛过滤)", run: rssSource("少数派", "https://sspai.com/feed", "utf-8", true)},
{ key: "52pojie", name: "吾爱破解(限免过滤)", run: rssSource("吾爱破解", "https://www.52pojie.cn/forum.php?mod=rss", "gbk", true, "软件限免")},
{ key: "v2ex-free", name: "V2EX免费赠送", run: srcV2ex},
{ key: "epic", name: "Epic免费游戏", run: srcEpic},
{ key: "steam", name: "Steam中国区特惠", run: srcSteam},
{ key: "gamerpower", name: "GamerPower", run: srcGamerPower},
{ key: "nodeseek", name: "NodeSeek(福利过滤)", run: rssSource("NodeSeek", "https://www.nodeseek.com/rss.xml", "utf-8", true)},
];

export async function collectDeals(now = Date.now()) {
const results = await Promise.allSettled(SOURCES.map((s) => s.run(now)));
const sources = [];
let deals = [];
results.forEach((r, i) => {
const s = SOURCES[i];
if (r.status === "fulfilled") {
sources.push({ key: s.key, name: s.name, status: "正常", count: r.value.length, error: ""});
deals.push(...r.value.map((raw) => normalize(raw, now)));
} else {
sources.push({
key: s.key, name: s.name, status: "失败", count: 0,
error: String(r.reason && r.reason.message || r.reason || "抓取失败").slice(0, 80),
});
}
});
// 过滤已过期与过旧条目
deals = deals.filter((d) =>
(!d.expiresAt || d.expiresAt > now) &&
(!d.publishedAt || now - d.publishedAt < 7 * 86400000)
);
deals.forEach((d) => { d.score = scoreDeal(d, now);});
deals = dedupe(deals);
deals.forEach((d) => { d.score = scoreDeal(d, now);});
deals.sort((a, b) => b.score - a.score || (b.publishedAt || 0) - (a.publishedAt || 0));
return { updatedAt: now, sources, deals: deals.slice(0, 300)};
}

export async function onRequestGet(context) {
const url = new URL(context.request.url);
const cacheKey = new Request(url.origin + "/api/deals");
let cache = null;
try { cache = caches.default;} catch (e) { /* 本地测试无 Cache API */}
if (cache &&!url.searchParams.has("fresh")) {
const hit = await cache.match(cacheKey);
if (hit) return hit;
}
let payload;
try {
const data = await collectDeals();
payload = { ok: true,...data};
} catch (e) {
payload = { ok: false, updatedAt: Date.now(), sources: [], deals: [], error: "情报抓取失败，请稍后重试"};
}
const res = new Response(JSON.stringify(payload), {
headers: {
"Content-Type": "application/json; charset=utf-8",
"Cache-Control": "public, max-age=300",
},
});
if (cache && payload.ok && payload.deals.length) {
context.waitUntil(cache.put(cacheKey, res.clone()));
}
return res;
}

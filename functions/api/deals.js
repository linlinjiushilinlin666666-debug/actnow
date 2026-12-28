// ActNow 撸毛情报接口：服务端抓取公开数据源，归一化、去重、评分后返回 JSON。
// 数据源均为公开 RSS / 公开接口 / 公开网页，不含需登录私域与需密钥的联盟 API。
// 抓不到的源如实返回失败状态；提取不到的字段不编造。

const UA =
"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const TIMEOUT_MS = 7000;

async function fetchText(url, encoding, timeoutMs, opts) {
const ctrl = new AbortController();
const timer = setTimeout(() => ctrl.abort(), timeoutMs || TIMEOUT_MS);
try {
const res = await fetch(url, {
headers: { "User-Agent": UA, Accept: "application/json,text/html,application/xhtml+xml,*/*", "Accept-Language": "zh-CN,zh;q=0.9" },
signal: ctrl.signal,
cf: { cacheTtl: opts && opts.cacheTtl != null ? opts.cacheTtl : 600, cacheEverything: true},
});
if (!res.ok) throw new Error("HTTP " + res.status);
const buf = await res.arrayBuffer();
return new TextDecoder(encoding || "utf-8").decode(buf);
} finally {
clearTimeout(timer);
}
}
async function fetchJson(url, opts) {
const text = await fetchText(url, "utf-8", opts && opts.timeoutMs, opts);
return JSON.parse(text);
}
// 慢源重试(2026-12-28电鸭CF出口超时):首试走边缘缓存,失败再试一次绕缓存;
// attempts/timeout可注入便于单测,全部失败抛最后错误如实标failed不编条目。
export async function fetchJsonRetry(url, opts = {}) {
const attempts = Math.max(1, opts.attempts || 2);
const fetchImpl = opts.fetchImpl || fetchJson;
let lastErr;
for (let i = 0; i < attempts; i++) {
try {
return await fetchImpl(url, { timeoutMs: (opts.timeoutMs || 8000) + i * 3000,
cacheTtl: i === 0 ? 1800 : 0 });
} catch (e) { lastErr = e; }
}
throw lastErr;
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
// 2026-12-24 类型分组:电商好价/银行支付/证券开户/到店任务/话费会员/实物兑换/
// 空投任务/交易所活动/新项目扫描/其他;归不准进其他不硬塞,国补并入电商好价带标签
if (/证券开户|券商开户|股票开户|开户.*(证券|券商|股票)|(证券|券商).{0,6}开户|新股申购|可转债申购/.test(text)) return "证券开户";
if (/霸王餐|大众点评|到店|团购|外卖|餐补|奶茶券|咖啡券|美团.*(券|红包)|饿了么.*(券|红包)/.test(text)) return "到店任务";
if (/积分兑换|兑换实物|积分兑|兑实物|积分商城/.test(text)) return "实物兑换";
if (/银行|信用卡|刷卡|立减金|支付红包|云闪付|支付宝|微信支付|数字人民币/.test(text)) return "银行支付";
if (/话费|流量|会员|月卡|季卡|年卡|视频会员|音乐会员|网盘/.test(text) && !/PLUS|88VIP|京东PLUS/.test(text)) return "话费会员";
if (/国补|以旧换新|消费券|政府补贴/.test(text)) return "电商好价";
if (/游戏|Epic|Steam|DLC/i.test(text)) return "游戏限免";
if (/软件|限免|激活码|授权|Pro版|专业版|出行|打车|地铁|公交|机票|酒店|加油/.test(text)) return "其他";
if (/免费领|0元|零元|白嫖|免费送|赠送|免费领取/.test(text)) return "其他";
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
// 价格清洗:先切有效期/日期串再抽价,防"到期日20270129 9.9元"被标签剥离拼成
// "202701299.9元"(2026-12-24 线上实样)。priceValue 必须数值,非法置 null。
function stripDateStrings(text) {
return String(text || "")
.replace(/(到期日?|有效期至?|截止日期?|活动时间|使用期限)\s*[:：]?\s*20\d{2}[-/.年]?\d{1,2}[-/.月]?\d{1,2}日?/g, " ")
.replace(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/g, " ")
.replace(/20\d{2}年\d{1,2}月\d{1,2}日/g, " ")
// 紧凑日期紧贴价格(标签剥离拼接):202701299.9元 -> 9.9元
.replace(/20\d{6}(?=\d+(?:\.\d+)?\s*元)/g, " ")
.replace(/(^|\s)20\d{6}(?=\s|$)/g, " ");
}
function extractPrice(text) {
const m = stripDateStrings(text).match(/(\d+(?:\.\d+)?)\s*元/);
if (!m) return { priceText: "", priceValue: null};
const v = parseFloat(m[1]);
return Number.isFinite(v) ? { priceText: m[1] + "元", priceValue: v} : { priceText: "", priceValue: null};
}
// 结构化 priceText 同样清洗重算,不信任上游拼接值;清洗后无价且原值非法则置 null
function sanitizePrice(priceText, priceValue) {
const cleaned = stripDateStrings(priceText);
const m = cleaned.match(/(\d+(?:\.\d+)?)\s*元/) || cleaned.match(/[¥￥]\s*(\d+(?:\.\d+)?)/);
if (m) { const v = parseFloat(m[1]); if (Number.isFinite(v)) return { priceText: m[1] + "元", priceValue: v}; }
const v = Number(priceValue);
if (priceText && Number.isFinite(v) && !/20\d{6}/.test(String(priceText)))
return { priceText: String(priceText), priceValue: v};
return { priceText: "", priceValue: null};
}
function extractDiscount(text) {
const parts = [];
let m = text.match(/满\s*(\d+(?:\.\d+)?)\s*减\s*(\d+(?:\.\d+)?)/);
if (m) parts.push("满" + m[1] + "减" + m[2]);
m = text.match(/立减\s*(\d+(?:\.\d+)?)\s*元?/);
if (m) parts.push("立减" + m[1] + "元");
m = text.match(/(\d+(?:\.\d+)?)\s*折(?!射)/);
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
export function extractExpiry(text, now) {
// 只提取文本里明确写出的截止日期，不猜测。支持写法（原文明写才认）：
// 截止/截至12月31日、12月31日截止、12月31日前、12.31截止、
// 活动区间 12月27日至12月31日（取区间结束日）、有效期至2026-12-31。
// 点/横线数字写法(12.31、12-31、区间)只认带截止/截至/有效期字样的，裸至/到不认，
// 防把价格规格(低至5.9元、3.9-6.9元、1.5-2.5米)误认成日期。宁可漏，不可错。
const t = String(text || "").replace(/(?<!\d)\d{1,3}(?:\.\d{1,3}){2,}(?!\d)/g, " "); // 剔除版本号12.4.1,防4.1截止误认;2026.12.31四位年不剔
const { y} = bjNowParts(now);
const mk = (year, mo, day, hh, mm) => {
mo = +mo; day = +day;
if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
const explicitYear = year != null && year !== "";
let yr = explicitYear? +year: y;
let ts = Date.UTC(yr, mo - 1, day, (hh == null? 23: +hh) - 8, mm == null? 59: +mm);
const chk = new Date(ts + 8 * 3600 * 1000);
if (chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== day) return null; // 2月30日等非法日期不认
if (!explicitYear && ts < now - 86400000) ts = Date.UTC(yr + 1, mo - 1, day, (hh == null? 23: +hh) - 8, mm == null? 59: +mm);
return ts;
};
let m;
// 无年份数字日期紧跟单位是价格/规格不是日期(到期日:2.5折、有效期至5.9元),不认
const UNIT_AFTER = /^\s*(?:折|元|块|角|分|厘米|毫米|米|公斤|千克|克|斤|kg|g|ml|m|升|L|%|万|亿|件|个|瓶|包|盒|支|片|粒|袋|箱|卷|张|只|把|台|套|小时|分钟|天|秒|倍)/i;
const unitFollows = (idx) => UNIT_AFTER.test(t.slice(idx));
// 区间：12月27日至12月31日取结束；数字点/横线区间(12.27-12.31)须带截止/截至/有效期才认
m = t.match(/(?:(\d{4})\s*年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(?:-|~|—|–|至|到)\s*(?:(\d{4})\s*年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*(\d{1,2})[:：](\d{2}))?/);
if (m) { const ts = mk(m[4] || m[1], m[5], m[6], m[7], m[8]); if (ts) return ts; }
// 数字区间须关键词紧邻:截止/截至/有效期紧贴区间前,或区间后紧贴截止/截至。
// 关键词在全文任意位置不算,防"3.9-6.9元 截止12月31日"把价格区间认成日期。
const NUM_RANGE = "(?:(\\d{4})\\s*[.\\/-])?\\s*(\\d{1,2})\\s*[.\\/-]\\s*(\\d{1,2})\\s*(?:-|~|—|–)\\s*(?:(\\d{4})\\s*[.\\/-])?\\s*(\\d{1,2})\\s*[.\\/-]\\s*(\\d{1,2})(?:\\s*(\\d{1,2})[:：](\\d{2}))?";
for (const re of [new RegExp("(?:截止(?:日期?)?|截至(?:日期?)?|有效期(?:至|到)?)\\s*[:：]?\\s*" + NUM_RANGE, "g"),
  new RegExp(NUM_RANGE + "\\s*(?:截止|截至)", "g")]) {
  for (m of t.matchAll(re)) {
    if (!(m[4] || m[1]) && unitFollows(m.index + m[0].length)) continue;
    const ts = mk(m[4] || m[1], m[5], m[6], m[7], m[8]); if (ts) return ts;
  }
}
// 日期在前：12月31日截止 / 12月31日前 / 12.31截止 / 2026年12月31日24点前
m = t.match(/(?:(\d{4})\s*年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(?:(\d{1,2})\s*(?:[:：](\d{2})|点(?:(\d{1,2})分?)?))?\s*(?:截止|截至|之前|前)/);
if (m) { const ts = mk(m[1], m[2], m[3], m[4] === "24"? 23: m[4], m[4] === "24"? 59: (m[5] ?? m[6])); if (ts) return ts; }
m = t.match(/(?<![\d.])(?:(\d{4})\s*[.\/-])?\s*(\d{1,2})\s*[.\/-]\s*(\d{1,2})(?!\.\d)\s*(?:日)?\s*(?:截止|截至)/);
if (m) { const ts = mk(m[1], m[2], m[3]); if (ts) return ts; }
// 截止词在前：截止12月31日 / 有效期至2026-12-31（裸至/到不认，防低至5.9元）
// 无年份点/横线写法紧跟单位不认(到期日:2.5折/5.9元/1.5米);有年份或M月D日照常认
for (m of t.matchAll(/(?:截止(?:日期?|时间|到)?|截至(?:日期?|时间|到)?|有效期至|到期日?)\s*[:：]?\s*(?:(\d{4})\s*[年.\/-])?\s*(\d{1,2})\s*(月|[.\/-])\s*(\d{1,2})\s*(日)?(?:\s*(\d{1,2})[:：](\d{2}))?/g)) {
  if (!m[1] && !(m[3] === "月" && m[5]) && (unitFollows(m.index + m[0].length) || /^\s*[-~—–]\s*\d/.test(t.slice(m.index + m[0].length)))) continue;
  const ts = mk(m[1], m[2], m[4], m[6], m[7]); if (ts) return ts;
}
if (/今日截止|今天截止|今晚截止|今日最后|仅限今日|仅限今天/.test(t)) {
const { y: yy, mo, day} = bjNowParts(now);
return Date.UTC(yy, mo - 1, day, 23 - 8, 59);
}
return null;
}
const FREE_DISCUSS=/怎么|为什么|讨论|求助|请教|闲聊|吐槽|这么多|是不是|有没有人|避雷|曝光/;
const FREE_CLAIM=/限时免费|免费获取|领取方式|点击领取|点此领取|扫码领取|口令|兑换码|激活码|参与方式|活动入口|领取链接|下单链接|0元下单|免费下单|直接领|领券|领取|兑换|参与活动|报名|申请试用|免费试用|限免|喜加一/;
export function freeMeta(d) {
// 可执行正文领取方式+门槛标注:垫资/实名/名额/截止原文提取,没有不编
const text=[d.title,d.summary,d.note].filter(Boolean).join(" ");
const claim=(text.match(FREE_CLAIM)||[])[0]||null;
return { actionable: !!claim && !FREE_DISCUSS.test(d.title||""),
claimMethod: claim,
advance: /垫资|押金|代付|先付|充值|凑单|满\d+/.test(text)?"疑似垫资/凑单":"原文未提",
realName: /实名|绑卡|KYC|人脸|身份证/.test(text)?"需实名/绑卡":"原文未提",
quota: (text.match(/(?:限量|名额|仅限|前)\s*\d+\s*(?:个|名|份|人)?/)||[])[0]||"原文未提",
deadlineText: (text.match(/(?:截止|结束|有效期至|至)\s*\d{1,2}[月.\/-]\d{1,2}[日号]?/)||[])[0]||"原文未提" };
}
// 羊毛结构化字段(2026-12-28):到手价/领取步骤/截止/实名/名额一处看全,
// 截止/实名/名额复用 freeMeta 原文提取,没有就明写未明写/原文未提不编造。
export function dealMeta(d, fm) {
const m = fm || freeMeta(d);
return { finalPrice: d.priceText || "未明写",
claimSteps: d.joinWay || "原文未提",
deadlineText: m.deadlineText, realName: m.realName, quota: m.quota };
}
export function isFree(d) {
// free=可执行领取:讨论吐槽排除(NodeSeek post-1162012「闲鱼上怎么这么多白嫖的?」反例);
// 标题免费词不够,正文/标题须有领取方式;源标0元同样过讨论+可执行门
if (d.priceValue!= null && d.priceValue > 0) return false;
if (FREE_DISCUSS.test(d.title||"")) return false;
const freeWord=/免费领|免费领取|限时免费|限免|0元|零元|免费送|喜加一|免费试用|免费额度/.test(d.title||"")||d.priceValue===0;
if (!freeWord) return false;
return freeMeta(d).actionable;
}

// 即时现金任务识别(2026-12-27):与价值分/风险/可信度分开的独立轴,不合成总分。
// confirmed=原文同时明写现金报酬+秒到/立即/24h内到账,且无消费垫资与扫码/实名/KYC/下载APP卡点;
// possible=现金线索非即时到账:有现金任务信号但到账时效/卡点未明写,须人工核,不承诺到账;no=好价券类或需消费。宁可漏不可错标。
const CASH_SIGNAL=/现金红包|现金奖励|任务奖励|问卷报酬|答题奖励|悬赏|报酬|佣金|提现|到账|秒到|(?<!\d)日结(?!束)|兼职|外包/;
const INSTANT_SIGNAL=/秒到|立即到账|即时到账|马上到账|24\s*小时内到账|当日到账|当天到账|(?<!\d)日结(?!束)/;
const SPEND_SIGNAL=/满\s*\d+\s*减|消费券|下单|购买|垫资|充值|消费满|到店.*付|碰一下/;
const CASH_BLOCKER=/实名|KYC|身份认证|扫码|下载\s*APP|下载应用|手机验证|短信验证|邀请好友|拉新/;
const ADVANCE_SIGNAL=/垫资|押金|代付|先付|充值|预付/;
const NEW_REALNAME=/需(要)?(新)?实名|实名认证|KYC|身份认证|上传身份证/;
export function cashProfile(raw){
const text=[raw.title,raw.summary,raw.note,raw.joinWay,raw.threshold].filter(Boolean).join(" ");
const channel=(text.match(/微信|支付宝|PayPal|USDT|USDC|银行卡|贝壳|QQ钱包/i)||["未明写"])[0];
const thr=text.match(/(?:满|达到)?\s*(\d+(?:\.\d+)?)\s*元(?:起提|可提|提现|起)|起提\s*(\d+(?:\.\d+)?)\s*元/);
const cycle=(text.match(/秒到|立即到账|即时到账|24\s*小时内到账|当日到账|当天到账|日结|周结|月结|审核后发放|审核后到账/)||["未明写"])[0];
return{withdrawChannel:channel,threshold:thr?thr[0].trim():"未明写",thresholdAmount:thr?parseFloat(thr[1]||thr[2]):null,settlementCycle:cycle,
realName:NEW_REALNAME.test(text)?"需实名/KYC(原文提及)":(/扫码|手机验证|短信验证|下载\s*APP/.test(text)?"需扫码/手机/下载(原文提及)":"原文未提"),
advancePayment:ADVANCE_SIGNAL.test(text)?"需垫资/押金/代付/充值(原文提及)":(SPEND_SIGNAL.test(text)?"需消费/下单(原文提及)":"原文未提")};
}
export function sourceTierT(raw,level,profile){
if(/需垫资|需实名/.test(profile.advancePayment+profile.realName))return"T5";
if(level==="confirmed"&&raw.sourceTier==="official")return"T1";
if(level==="confirmed")return"T2";
if(level==="possible"&&(raw.sourceTier==="official"||raw.sourceTier==="kol"))return"T2";
if(level==="possible")return"T3";
return raw.sourceTier==="official"?"T3":"T4";
}
export function cashAlert(raw,level,profile,now=Date.now()){
if(/需垫资|需实名/.test(profile.advancePayment+profile.realName))return{level:"red",reason:"垫资/押金/代付/需新实名,红色拦截"};
if(level==="confirmed"&&(profile.thresholdAmount==null||profile.thresholdAmount<=5))return{level:"push",reason:"即时现金且提现门槛≤5元或未明写,5分钟内推(人工复核门槛)"};
if(raw.expiresAt&&raw.expiresAt>now&&raw.expiresAt-now<=6*3600000)return{level:"warn",reason:"截止≤6h提前告警"};
return{level:"none",reason:""};
}
export function classifyInstantCash(raw,now=Date.now()){
const text=[raw.title,raw.summary,raw.note,raw.joinWay].filter(Boolean).join(" ");
const blockers=[]; if(CASH_BLOCKER.test(text))blockers.push("需扫码/实名/下载等前置(原文提及)");
if(SPEND_SIGNAL.test(text))blockers.push("需消费/下单,非零垫资");
const amt=text.match(/(\d+(?:\.\d+)?)\s*(元|USDC|USDT|美元)/);
const profile=cashProfile(raw);
let level="possible";
if(!CASH_SIGNAL.test(text)||SPEND_SIGNAL.test(text))level="no";
else if(INSTANT_SIGNAL.test(text)&&amt&&!blockers.length)level="confirmed";
return{level,amountText:amt?amt[0]:"",blockers,profile,tier:sourceTierT(raw,level,profile),alert:cashAlert(raw,level,profile,now)};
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
const dm = text.match(/(\d+(?:\.\d+)?)\s*折(?!射)/);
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
s += d.scoreBoost || 0;
return Math.max(1, Math.min(99, Math.round(s)));
}
// 地区判定:只认强信号(Epic/Steam/GamerPower 等海外平台源或平台),其余一律国内,宁可归国内不乱归海外
function detectRegion(raw, platform) {
if (/Epic|Steam|GamerPower/i.test(raw.source || "")) return "海外";
if (/^(Epic|Steam)$/i.test(platform || "")) return "海外";
return "国内";
}
// 公开联系方式登记(只登记不自动投递):原文公开邮箱/表单链接,无需注册即可联系
export function extractPublicContact(text) {
  const t = String(text || "");
  const email = (t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) || [])[0] || null;
  const form = (t.match(/https?:\/\/(?:docs\.qq\.com\/[^\s)]*form[^\s)]*|tally\.so\/[^\s)]+|[^\s)]*typeform\.com\/[^\s)]+|jinshuju\.net\/[^\s)]+)/i) || [])[0] || null;
  if (!email && !form) return null;
  return { email, form, channel: email ? "公开邮箱" : "公开表单", note: "只登记线索·未自动投递·投递前人工核" };
}
export function normalize(raw, now) {
const text = raw.title + " " + (raw.summary || "") + " " + (raw.priceText || "");
const price = raw.priceText? sanitizePrice(raw.priceText, raw.priceValue): extractPrice(raw.title);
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
// 海外活动统一字段:参与方式/进行状态/线索标注/链与合约,源里没有就不编
joinWay: raw.joinWay || "",
statusText: raw.statusText || "",
note: raw.note || "",
chain: raw.chain || "",
contract: raw.contract || "",
scoreBoost: raw.scoreBoost || 0,
// 来源分级:official=官方公告/官方X,kol=KOL/博主线索,aggregator=资讯聚合;前端按字段渲染不靠标题猜
sourceTier: ["official","kol","aggregator"].includes(raw.sourceTier) ? raw.sourceTier : "aggregator",
risk: raw.risk || "",
promo: !!raw.promo,
tags: Array.isArray(raw.tags) ? raw.tags : [],
mint: !!raw.mint, mintType: raw.mintType || null, kolHandle: raw.kolHandle || null, kolName: raw.kolName || null,
mintMonitor: !!raw.mintMonitor,
};
d.instantCash = classifyInstantCash(d);
d.free = isFree(d);
d.freeMeta = freeMeta(d);
// Round4 时间线/0撸轴(值得买式):年龄/倒计时/垫资风险明示,不合成总分
d.ageHours = d.publishedAt ? Math.max(0, Math.round((now - d.publishedAt) / 360000) / 10) : null;
d.countdownHours = d.expiresAt ? Math.round((d.expiresAt - now) / 360000) / 10 : null;
d.zeroCost = d.free && d.instantCash?.alert?.level !== "red";
d.advanceRisk = /垫资|押金|代付|先付|充值.*返|凑单/.test(text) ? "疑似垫资/凑单,0撸红线慎入" : null;
if (d.free &&!d.priceText) d.priceText = "免费";
if (!d.free && d.category === "免费领") d.category = "电商好价";
d.dealMeta = dealMeta(d, d.freeMeta);
// 接单线索结构化字段/快照兜底标记透传:源里没有就不加,不拿空值凑字段
if (raw.jobMeta) d.jobMeta = raw.jobMeta;
const jt = raw.jobType || raw.jobMeta?.jobType;
if (jt) { d.jobType = jt; if (d.jobMeta && !d.jobMeta.jobType) d.jobMeta = { ...d.jobMeta, jobType: jt }; }
else if (raw.jobMeta || raw.publicContact) { d.jobType = classifyJobType(text + " " + (raw.source || "")); if (d.jobMeta) d.jobMeta = { ...d.jobMeta, jobType: d.jobType }; }
const pc = raw.publicContact || extractPublicContact(text); if (pc) d.publicContact = pc;
Object.assign(d, applyEvidenceFor(d)); d.applyTemplate = applyTemplateFor(d);
if (raw.stale) d.stale = true;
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
let prev = map.get(key);
if (!prev && d.contract) {
for (const [k, v] of map) if (v.contract && v.contract === d.contract) { key = k; prev = v; break; }
}
if (!prev) { map.set(key, d); continue;}
const keep = (d.score || 0) > (prev.score || 0)? d: prev;
const other = keep === d? prev: d;
keep.sources = [...new Set([...keep.sources,...other.sources])];
keep.sourceCount = keep.sources.length;
keep.hot = Math.max(keep.hot || 0, other.hot || 0);
if (!keep.expiresAt && other.expiresAt) keep.expiresAt = other.expiresAt;
if (!keep.image && other.image) keep.image = other.image;
if (!keep.joinWay && other.joinWay) keep.joinWay = other.joinWay;
if (!keep.note && other.note) keep.note = other.note;
if (!keep.contract && other.contract) keep.contract = other.contract;
if (!keep.jobMeta && other.jobMeta) keep.jobMeta = other.jobMeta;
if (!keep.jobType && other.jobType) keep.jobType = other.jobType;
if (!keep.publicContact && other.publicContact) keep.publicContact = other.publicContact;
const tierRank = { official: 3, kol: 2, aggregator: 1 };
if ((tierRank[other.sourceTier] || 1) > (tierRank[keep.sourceTier] || 1)) {
keep.sourceTier = other.sourceTier; keep.note = other.note || keep.note; keep.promo = false;
}
if (other.risk === "high") keep.risk = "high";
map.set(key, keep);
}
return [...map.values()];
}

/* ---------- 数据源 ---------- */
const DEAL_KEYWORDS = /免费领|限免|满减|立减|红包|国补|补贴|消费券|薅羊毛|特价|返现|0元|零元|免单|优惠券|立省|省\d+元|降价|秒杀|限时免费|免费送|白嫖/;
async function fetchManmanbuyOnce(now, fetchImpl, cacheTtl) {
const pages = await Promise.allSettled([
fetchImpl("https://cu.manmanbuy.com/", "gbk", undefined, { cacheTtl }),
fetchImpl("https://cu.manmanbuy.com/cx_0_0_0_jx_New_2.aspx", "gbk", undefined, { cacheTtl }),
fetchImpl("https://cu.manmanbuy.com/cx_0_0_0_jx_New_3.aspx", "gbk", undefined, { cacheTtl }),
fetchImpl("https://cu.manmanbuy.com/cx_0_0_kqbd_jx_New_1.aspx", "gbk", undefined, { cacheTtl }),
]);
const html = pages.filter((p) => p.status === "fulfilled").map((p) => p.value).join("\n");
// cu 子域 https 在 CF 出口抓不到时不直接失败,下面依次试 http 与 www 备用入口(S1)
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
 // 备用入口(S1):cu http -> www https -> www http,通用 discuxiao 锚点解析。
 // 线上实测慢慢买 CF 出口抓不到、本地解析正常;三入口都失败则如实报错标失败,不编条目。
 const seen = new Set();
 const parseAnchors = (pageHtml) => {
  const re = /<a[^>]+href="[^"]*discuxiao_(\d+)\.aspx"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(pageHtml)) && items.length < 40) {
   if (seen.has(m[1])) continue;
   const tagM = m[0].match(/title="([^"]*)"/);
   const title = stripTags(tagM ? tagM[1] : m[2]);
   if (title.length < 8) continue;
   seen.add(m[1]);
   const pv2 = title.match(/(\d+(?:\.\d+)?)\s*元/);
   items.push({ title, url: "https://cu.manmanbuy.com/discuxiao_" + m[1] + ".aspx", source: "慢慢买",
    publishedAt: null, platform: "", priceText: pv2 ? pv2[1] + "元" : "",
    priceValue: pv2 ? parseFloat(pv2[1]) : null, image: "", category: "电商好价" });
  }
 };
 // 三入口并行尝试(单入口4秒封顶),按 www>cu http>www http 顺序取首个解析出条目的,防串行拖慢整流
 const altPages = await Promise.allSettled(
  ["https://www.manmanbuy.com/", "http://cu.manmanbuy.com/", "http://www.manmanbuy.com/"]
   .map((alt) => fetchImpl(alt, "gbk", 4000, { cacheTtl })));
 for (const pg of altPages) {
  if (items.length) break;
  if (pg.status === "fulfilled") parseAnchors(pg.value);
 }
}
return items;
}
// 慢慢买是国内好价主力源(约40条),单轮失败整流61→20塌板块(2026-12-28):
// 首轮走边缘缓存,解析0条(拦截页/缓存坏页/全超时)再整源重试一次绕缓存cacheTtl=0;
// 两轮都0条如实抛错,collectDeals再用上轮成功快照兜底标stale。fetchImpl可注入单测。
export async function srcManmanbuy(now, opts = {}) {
const fetchImpl = opts.fetchImpl || fetchText;
let items = await fetchManmanbuyOnce(now, fetchImpl, undefined);
if (!items.length) items = await fetchManmanbuyOnce(now, fetchImpl, 0);
if (!items.length) throw new Error("未解析到条目(源站可能拦截云端出口,已绕缓存重试)");
return items;
}
// 模块级内存快照:collectDeals无cache上下文,同isolate上轮成功条目兜底。
// 只存过滤后进流的原始条目+时间;失败时克隆标stale,不冒充新鲜数据。
let lastGoodManmanbuy = null;
export function rememberManmanbuySnapshot(items, now) {
if (!Array.isArray(items) || !items.length) return null;
lastGoodManmanbuy = { at: now, items: JSON.parse(JSON.stringify(items)) };
return lastGoodManmanbuy;
}
export function resetManmanbuySnapshot() { lastGoodManmanbuy = null; }
export function formatSnapshotAge(ageMs) {
const min = Math.max(0, Math.round(ageMs / 60000));
if (min < 60) return "约" + min + "分钟前";
if (min < 1440) return "约" + (Math.round(min / 6) / 10) + "小时前";
return "约" + (Math.round(min / 144) / 10) + "天前";
}
// 纯函数:有可用快照返回{items(克隆+stale:true),source(state=stale)};无快照或
// 快照条目全过7天时效/已过期(与collectDeals过滤口径一致)返回null,上层如实标failed。
export function manmanbuySnapshotFallback(snapshot, now, errorReason) {
if (!snapshot || !Array.isArray(snapshot.items) || !snapshot.items.length) return null;
const usable = snapshot.items.filter((raw) =>
(!raw.expiresAt || raw.expiresAt > now) &&
(!raw.publishedAt || now - raw.publishedAt < 7 * 86400000));
if (!usable.length) return null;
const age = formatSnapshotAge(now - snapshot.at);
return { items: usable.map((raw) => ({ ...JSON.parse(JSON.stringify(raw)), stale: true })),
source: { key: "manmanbuy", name: "慢慢买好价", status: "快照兜底", state: "stale",
count: usable.length, error: errorReason || "",
note: "本轮抓取失败" + (errorReason ? "(" + errorReason + ")" : "") +
",已用上轮成功快照兜底·快照" + age + "·条目标stale,价格以商家页为准" } };
}
// 从旧payload/快照JSON提取manmanbuy种子(冷isolate边缘缓存兜底)
export function manmanbuySeedFromPayload(payload){
  if(!payload||typeof payload!=="object")return null;
  if(Array.isArray(payload.items)&&payload.at)return payload;
  const items=(payload.deals||[]).filter(d=>d&&/慢慢买|manmanbuy/.test(String(d.source||"")+" "+String(d.url||"")));
  return items.length?{at:payload.updatedAt||Date.now(),items}:null;
}
// v2ex-jobs缓存备用(2026-12-28补充):V2EX云端出口403/限流时possible gig
// 一次掉6条,同慢慢买口径内存快照+边缘种子兜底,条目标stale不冒充新鲜。
let lastGoodV2exJobs = null;
export function rememberV2exJobsSnapshot(items, now) {
if (!Array.isArray(items) || !items.length) return null;
lastGoodV2exJobs = { at: now, items: JSON.parse(JSON.stringify(items)) };
return lastGoodV2exJobs;
}
export function resetV2exJobsSnapshot() { lastGoodV2exJobs = null; }
export function v2exJobsSnapshotFallback(snapshot, now, errorReason) {
if (!snapshot || !Array.isArray(snapshot.items) || !snapshot.items.length) return null;
const usable = snapshot.items.filter((raw) =>
(!raw.expiresAt || raw.expiresAt > now) &&
(!raw.publishedAt || now - raw.publishedAt < 7 * 86400000));
if (!usable.length) return null;
const age = formatSnapshotAge(now - snapshot.at);
return { items: usable.map((raw) => ({ ...JSON.parse(JSON.stringify(raw)), stale: true })),
source: { key: "v2ex-jobs", name: "V2EX外包(现金任务线索)", status: "快照兜底", state: "stale",
count: usable.length, error: errorReason || "",
note: "本轮抓取失败" + (errorReason ? "(" + errorReason + ")" : "") +
",已用上轮成功快照兜底·快照" + age + "·条目标stale,投递前人工核帖未关闭" } };
}
export function v2exJobsSeedFromPayload(payload){
  if(!payload||typeof payload!=="object")return null;
  if(Array.isArray(payload.items)&&payload.at)return payload;
  const items=(payload.deals||[]).filter(d=>d&&/V2EX外包/.test(String(d.source||"")));
  return items.length?{at:payload.updatedAt||Date.now(),items}:null;
}
let lastGoodEleduck = null;
export function rememberEleduckSnapshot(items, now) {
if (!Array.isArray(items) || !items.length) return null;
lastGoodEleduck = { at: now, items: JSON.parse(JSON.stringify(items)) };
return lastGoodEleduck;
}
export function resetEleduckSnapshot() { lastGoodEleduck = null; }
export function eleduckSnapshotFallback(snapshot, now, errorReason) {
if (!snapshot || !Array.isArray(snapshot.items) || !snapshot.items.length) return null;
const usable = snapshot.items.filter((raw) =>
(!raw.expiresAt || raw.expiresAt > now) &&
(!raw.publishedAt || now - raw.publishedAt < 7 * 86400000));
if (!usable.length) return null;
const age = formatSnapshotAge(now - snapshot.at);
return { items: usable.map((raw) => ({ ...JSON.parse(JSON.stringify(raw)), stale: true })),
source: { key: "eleduck-jobs", name: "电鸭社区(接单线索)", status: "快照兜底", state: "stale",
count: usable.length, error: errorReason || "",
note: "本轮抓取失败" + (errorReason ? "(" + errorReason + ")" : "") +
",已用上轮成功快照兜底·快照" + age + "·条目标stale,gig线索不砍,投递前人工核帖未关闭" } };
}
export function eleduckSeedFromPayload(payload){
  if(!payload||typeof payload!=="object")return null;
  if(Array.isArray(payload.items)&&payload.at)return payload;
  const items=(payload.deals||[]).filter(d=>d&&/电鸭社区/.test(String(d.source||"")));
  return items.length?{at:payload.updatedAt||Date.now(),items}:null;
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
// V2EX 节点接口实测(2026-12-28):free/deals 节点最新帖已是 18 天前,整批被
// 7 天时效过滤,源计数却显示 10 条造成「抓到不进流」假象。修法:源内先按
// 7 天过滤使计数诚实;免费赠送节点条目明确标 priceValue=0(此前 isFree 只认
// 标题关键词,free 恒为 0);另扫 latest 全站新帖补新鲜免费条目(见下)。
const V2EX_FRESH_MS = 7 * 86400000;
function v2exFresh(t, now) { return t && t.created && now - t.created * 1000 < V2EX_FRESH_MS; }
async function srcV2ex(now) {
const data = await fetchJson("https://www.v2ex.com/api/topics/show.json?node_name=free");
return (Array.isArray(data) ? data : []).filter((t) => v2exFresh(t, now)).slice(0, 20).map((t) => ({
title: t.title, url: t.url, source: "V2EX免费赠送",
publishedAt: t.created? t.created * 1000: null,
summary: stripTags(t.content || "").slice(0, 200),
hot: t.replies || 0, category: "免费领", categoryStrong: true,
priceText: "免费", priceValue: 0,
}));
}
// 全站最新帖免费扫描:节点源 stale 时的新鲜免费入口。只认标题明写免费/0元/
// 白嫖/赠送且非推广/账号交易节点,标 0 元进免费领;宁可漏不可误标。
async function srcV2exLatestFree(now) {
const data = await fetchJson("https://www.v2ex.com/api/topics/latest.json");
const KW = /免费领|免费领取|免费送|免费赠送|0元|零元|白嫖|限免|免费体验|免费额度|送.{0,6}(会员|额度|空间|流量)/;
const BAD_NODE = /promotions|outsourcing|jobs|qna|programmer|create|share|life|world|openai|Muse|v2pal/i;
return (Array.isArray(data) ? data : [])
.filter((t) => v2exFresh(t, now) && t.title && KW.test(t.title) && !BAD_NODE.test(t.node?.name || "") && !/计算器|工具|请教|怎么|对不上|求助|讨论/.test(t.title))
.slice(0, 20).map((t) => ({
title: t.title, url: t.url, source: "V2EX最新免费",
publishedAt: t.created * 1000,
summary: stripTags(t.content || "").slice(0, 200),
hot: t.replies || 0, category: "免费领", categoryStrong: true,
priceText: "免费", priceValue: 0,
}));
}

async function srcV2exCreateFree(now) {
// Round4: V2EX create(分享创造)节点常有免费额度/试用帖,作免费权益线索源;
// 只认标题明写免费/0元/额度/试用,标待核实,不承诺0撸落地(多需注册/实名)。
const data = await fetchJson("https://www.v2ex.com/api/topics/show.json?node_name=create");
const KW = /免费|0元|零元|免费额度|免费试用|限免|白嫖|赠送/;
return (Array.isArray(data) ? data : [])
.filter((t) => v2exFresh(t, now) && t.title && KW.test(t.title) && !/求助|请教|怎么|讨论/.test(t.title))
.slice(0, 20).map((t) => ({
title: t.title, url: t.url, source: "V2EX创造·免费权益线索",
publishedAt: t.created ? t.created * 1000 : null,
summary: stripTags(t.content || "").slice(0, 200),
hot: t.replies || 0, category: "免费领", categoryStrong: true,
priceText: "免费(待核实门槛)", priceValue: 0,
}));
}
async function srcV2exDeals(now) {
// V2EX 优惠信息(deals)节点(S1 国内源补充):标题须带优惠/福利信号,防推广帖灌流;
// 账号交易类仍由 collectDeals 统一过滤。
const data = await fetchJson("https://www.v2ex.com/api/topics/show.json?node_name=deals");
const KW = /免费|优惠|福利|活动|红包|立减|满减|返现|补贴|抽奖|赠送|0元|零元|券|折扣|特价|秒杀|领取|羊毛/;
return (Array.isArray(data) ? data : []).filter((t) => v2exFresh(t, now) && t.title && KW.test(t.title))
.slice(0, 20).map((t) => {
const tp = extractPrice(t.title);
return { title: t.title, url: t.url, source: "V2EX优惠信息",
publishedAt: t.created ? t.created * 1000 : null,
summary: stripTags(t.content || "").slice(0, 200),
hot: t.replies || 0, category: "其他",
priceText: tp.priceText, priceValue: tp.priceValue };
});
}

// 来源分型:外包/兼职/按单(gig)优先,全职(fulltime)/内推猎头(headhunter)后排不冒充可马上接单
export function classifyJobType(text, hint) {
const t = String(text || "");
if (hint === "gig" || hint === "fulltime" || hint === "headhunter") return hint;
if (/猎头|内推|猎聘|futuretalent/i.test(t)) return "headhunter";
if (/兼职|外包|按单|零活|远程兼职|周结|日结(?!束)|\d+\s*元\s*\/\s*(?:小时|天|条)/.test(t)) return "gig";
if (/全职|总监|月薪|年薪|薪资|\d+(?:\.\d+)?\s*[-~至]\s*\d+(?:\.\d+)?\s*K\s*\/\s*(?:月|m)|招聘/.test(t)) return "fulltime";
return hint || "gig";
}
// V2EX outsourcing+jobs 公开邮箱源:只登记原文公开邮箱+报酬信号,不自动联系/投递;
// 全文提取邮箱(摘要截断会丢),7天内、须有邮箱,报酬只认原文数字信号不编。
export function mapV2exJobTopics(topics, now) {
const PAY = /\d+(?:\.\d+)?\s*[-~至]\s*\d+(?:\.\d+)?\s*(?:K|k|元|人民币|USD|美元|\$)\s*(?:\/\s*(?:月|天|小时|m|month))?|\d+(?:\.\d+)?\s*(?:K|k)\s*\/\s*(?:月|m)|\d+(?:\.\d+)?\s*(?:元|人民币)\s*(?:\/\s*(?:天|小时|条|人|月))?|预算\s*[:：]?\s*\d+(?:\.\d+)?\s*(?:元|K|k)?|日结(?!束)|周结|月结/g;
return (Array.isArray(topics) ? topics : []).filter((t) => v2exFresh(t, now) && t.title)
.map((t) => {
const full = stripTags(t.content || "");
const pc = extractPublicContact(t.title + " " + full);
if (!pc || !pc.email) return null;
const pay = [...new Set((t.title + " " + full).match(PAY) || [])].slice(0, 3).join(" · ");
const nodeName = t.node?.name || "";
const jobType = classifyJobType(t.title + " " + full + " " + pc.email,
nodeName === "outsourcing" ? "gig" : nodeName === "jobs" ? undefined : undefined) === "gig" && nodeName === "jobs" && !/兼职|外包|按单|零活|周结|日结(?!束)/.test(t.title + full) ? "fulltime" : classifyJobType(t.title + " " + full + " " + pc.email, nodeName === "outsourcing" ? "gig" : undefined);
return { title: t.title.replace(/\s+/g, " ").trim(), url: t.url,
source: "V2EX外包/酷工作(公开邮箱线索)",
publishedAt: t.created ? t.created * 1000 : null,
summary: ("公开邮箱 " + pc.email + (pay ? " · 报酬信号 " + pay : " · 报酬原文未明写") + " · " + full).slice(0, 200),
hot: t.replies || 0, category: "其他", publicContact: pc, jobType,
joinWay: "公开邮箱投递(只登记·未自动联系·投递前人工核)",
note: "公开邮箱线索·只登记未自动投递·不保证中选·未入账" + (pay ? " · 原文报酬信号:" + pay : ""),
jobMeta: { jobType, pay: pay || "原文未明写", duration: "原文未明写", comments: t.replies ?? null, views: null,
competition: t.replies == null ? "竞争未知" : "回复" + t.replies },
tags: ["接单线索", "公开邮箱", jobType === "gig" ? "外包/兼职/按单" : jobType === "headhunter" ? "内推/猎头" : "全职招聘"] };
}).filter(Boolean).slice(0, 20);
}
async function srcV2exJobs(now) {
// 双节点独立容错:一节点403/超时不拖垮整源;双失败才抛错走快照兜底
const rs = await Promise.allSettled([
fetchJson("https://www.v2ex.com/api/topics/show.json?node_name=outsourcing"),
fetchJson("https://www.v2ex.com/api/topics/show.json?node_name=jobs")]);
const ok = rs.filter((r) => r.status === "fulfilled");
if (!ok.length) throw rs[0].reason;
return mapV2exJobTopics(ok.flatMap((r) => Array.isArray(r.value) ? r.value : []), now);
}

// 电鸭接单线索(2026-12-28 WorkBuddy线索,svc公开API实测200):只收线上兼职/外包零活
// 标签+7天内+未关闭;0成本投递但需竞争不保证中选,绝不算已入账,instantCash只到possible。
// 绕过人机验证类接单帖不进流(2026-12-28 ZXf8Lz类实样):标题/摘要明写绕过/
// 人机验证/captcha破解直接过滤,map层拦截不进normalize。
const CAPTCHA_BYPASS = /绕过|人机验证|captcha\s*破解|破解\s*captcha/i;
export function isCaptchaBypassPost(p) {
return CAPTCHA_BYPASS.test((p.title || "") + " " + stripTags(p.summary || ""));
}
// 接单结构化字段:报酬复用原文提取,工期只认原文工期/周期/交付时限明写,
// 评论/浏览取接口原值(缺失null不编0),竞争热度按评论数分档并带原数可核。
export function eleduckJobMeta(p, pay) {
const text = (p.title || "") + " " + stripTags(p.summary || "");
const dur = text.match(/(?:工期|周期|时长|交付周期|开发周期)\s*[:：]?\s*(\d+(?:\.\d+)?\s*(?:天|周|个月|月|小时)(?:以内|左右)?|长期|短期)/) ||
text.match(/(\d+(?:\.\d+)?\s*(?:天|周|个月)内(?:交付|完成|交稿))/) ||
text.match(/(长期合作|长期兼职)/);
const comments = Number.isFinite(p.comments_count) ? p.comments_count : null;
const views = Number.isFinite(p.views_count) ? p.views_count : null;
const competition = comments == null ? "竞争未知·评论数未提供"
: comments <= 2 ? "竞争低·评论" + comments
: comments <= 9 ? "竞争中·评论" + comments
: comments <= 29 ? "竞争高·评论" + comments
: "竞争激烈·评论" + comments;
return { pay: pay || "原文未明写", duration: dur ? dur[1].replace(/\s+/g, "") : "原文未明写",
comments, views, competition };
}
export function mapEleduckPosts(posts, now) {
return (Array.isArray(posts) ? posts : []).filter((p) => {
const tags = (p.tags || []).map((t) => t.name);
const ts = Date.parse(p.published_at || "");
return p.id && p.title && !p.closed && !p.deleted && isFinite(ts) && now - ts < 7 * 86400000 &&
tags.some((t) => t === "线上兼职" || t === "外包零活") && !isCaptchaBypassPost(p);
}).sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at)).slice(0, 20).map((p) => {
const tags = (p.tags || []).map((t) => t.name).join("/");
const text = p.title + " " + (p.summary || "");
const pay = (text.match(/\d+(?:\.\d+)?\s*[-~至]?\s*\d*\s*元\s*\/\s*(?:天|小时|条|人|月)|\d+(?:\.\d+)?\s*(?:元|人民币)\s*\/\s*(?:天|小时|条|人|月)|周结|月结|日结(?!束)/g) || []).filter((v,i,a)=>a.indexOf(v)===i).slice(0, 3).join(" · ");
return { title: p.title, url: "https://eleduck.com/posts/" + p.id,
source: "电鸭社区(接单线索)", publishedAt: Date.parse(p.published_at),
summary: stripTags(p.summary || "").slice(0, 200), hot: p.views_count || 0, category: "其他",
joinWay: "原文投递/联系雇主(需投递竞争,不保证中选)",
note: "0成本接单线索·需投递竞争·不保证中选·未入账" + (pay ? " · 原文报酬信号:" + pay : " · 报酬原文未明写") + " · 标签:" + tags,
jobType: "gig", jobMeta: { ...eleduckJobMeta(p, pay), jobType: "gig" },
tags: ["接单线索", "需投递竞争", "外包/兼职/按单"] };
});
}
async function srcEleduck(now) {
// 本机实测2.1-2.7s/53KB,CF出口曾>7s超时:放宽到8s+重试11s,首试边缘缓存1800s
const data = await fetchJsonRetry("https://svc.eleduck.com/api/v1/posts?category=5&page=1",
{ attempts: 2, timeoutMs: 8000 });
return mapEleduckPosts(data && data.posts, now);
}
// 反斗限免RSS(2026-12-28实测200,当天多条):正版软件/字体限时0元,真0元但非现金;
// 只认标题限免/免费/→0且7天内,领取入口在原文。
export function mapApprcnItems(items, now) {
// 游戏限免不进流(2026-12-24拍板):反斗标题带游戏/Steam/Epic的一律过滤,
// 此前categoryStrong免费领绕过了下游游戏过滤(2026-12-28实测free3全是游戏)。
return (Array.isArray(items) ? items : []).filter((i) =>
i.publishedAt && now - i.publishedAt < 7 * 86400000 && /限免|限时免费|免费|→\s*0|0元/.test(i.title) &&
!/游戏|Steam|Epic|GOG|DLC/i.test(i.title)
).slice(0, 20).map((i) => ({ ...i, source: "反斗限免(真0元)", category: "免费领", categoryStrong: true,
priceText: "免费", priceValue: 0, joinWay: "原文限免领取入口(以原文时限为准)",
note: "真0元限免·非现金·过期以原文为准", tags: ["真0元", "限免"] }));
}
async function srcApprcn(now) {
return mapApprcnItems(parseRss(await fetchText("https://free.apprcn.com/feed/")), now);
}
// Giveaway of the Day:每日一款正版软件限免(2026-12-28实测feedburner RSS 200),
// 当日窗口约24h,只收<24h条目,过期自动掉出;真0元非现金,领取在原文页。
// 真领条件核实(2026-12-28 Turbo Play 3.1014 原文页200):原价$99→限时免费、
// Licence:Lifetime、613MB、Win10/11,倒计时至当日08:00 UTC;下载走分享表单
// (页面含 /ajax/posts/download/email 与 /vsocial 两入口)=填邮箱或社交分享换
// 下载链接,页面无付款/银行卡/注册账号环节(0垫资0绑卡);须在窗口内下载+
// 安装+注册激活,过期不能激活。字段文案避开「垫资/绑卡/实名」字面,防
// freeMeta/cashProfile 误判成需垫资/需实名。
export function mapGotdItems(items, now) {
return (Array.isArray(items) ? items : []).filter((i) =>
i.publishedAt && now - i.publishedAt < 24 * 3600000 && i.title && i.url
).slice(0, 3).map((i) => ({ ...i, title: "限免软件 " + i.title, source: "GOTD每日限免(真0元)",
category: "免费领", categoryStrong: true, priceText: "免费", priceValue: 0, region: "海外",
expiresAt: i.publishedAt + 24 * 3600000,
statusText: "真领条件已核·填邮箱或分享换下载·窗口内装+激活",
joinWay: "原文页填邮箱或社交分享换下载链接→窗口内下载安装并注册激活(约24h,以原文倒计时为准)",
note: "真0元限免·非现金·已核:无需付款/银行卡/注册账号,填邮箱或分享换下载,须窗口内装+激活,过期作废·授权以原文为准",
tags: ["真0元", "限免"] }));
}
// Freelancer 公开项目(2026-12-28实测公开API 200,免登录可看):真按单预算的
// 海外接单线索,只登记不自动投递;投递须本人注册后站内竞标表单,竞争/平台费
// 以原文为准,不保证中选、未入账,instantCash 只到 possible(无到账时效明写)。
// 严门:48h内+主流货币+预算下限(fixed≥30/hourly≥10)+竞标≤60,站外联系/
// 绕过人机验证/账号申诉买卖/刷评类不进流;预算保留原币种不换算不编汇率。
const FREELANCER_CUR = new Set(["USD", "EUR", "GBP", "AUD", "CAD", "NZD", "SGD", "HKD"]);
const FREELANCER_BAD = /telegram|whatsapp|skype|contact\s*(me\s*)?(outside|off)|email\s*me|account\s*reinstatement|buy\s+.*account|fake\s+review|adult\s+(talent|content|industry)|porn|onlyfans|escort|bypass\s+captcha|captcha\s+(solver|solving|bypass)|刷单|刷评/i;
export function mapFreelancerProjects(projects, now) {
return (Array.isArray(projects) ? projects : []).filter((p) => {
const cur = p.currency && p.currency.code;
const min = p.budget && p.budget.minimum;
const bids = p.bid_stats && Number.isFinite(p.bid_stats.bid_count) ? p.bid_stats.bid_count : null;
const ts = p.time_submitted ? p.time_submitted * 1000 : null;
return p.title && p.seo_url && p.status === "active" && !p.deleted && !p.nonpublic && !p.local &&
ts && now - ts < 48 * 3600000 && FREELANCER_CUR.has(cur) && Number.isFinite(min) &&
(p.type === "hourly" ? min >= 10 : min >= 30) && bids != null && bids <= 60 &&
!FREELANCER_BAD.test(p.title + " " + (p.description || "")) &&
!isCaptchaBypassPost({ title: p.title, summary: p.description || "" });
}).sort((a, b) => (a.bid_stats.bid_count - b.bid_stats.bid_count) ||
(b.time_submitted - a.time_submitted)).slice(0, 10).map((p) => {
const cur = p.currency.code;
const max = p.budget.maximum;
const range = cur + " " + p.budget.minimum + (Number.isFinite(max) && max > p.budget.minimum ? "–" + max : "+");
const pay = p.type === "hourly" ? "时薪预算 " + range + "/小时" : "项目预算 " + range;
const bids = p.bid_stats.bid_count;
const url = "https://www.freelancer.com/projects/" + p.seo_url;
const skills = (p.jobs || []).map((j) => j.name).filter(Boolean).slice(0, 4).join("/");
return { title: p.title, url, source: "Freelancer公开项目(接单线索)", region: "海外",
publishedAt: p.time_submitted * 1000,
summary: (pay + " · 已竞标" + bids + "人" + (skills ? " · " + skills : "") + " · " +
stripTags(p.description || "")).slice(0, 200),
hot: 0, category: "其他",
joinWay: "公开项目页登记·投递须本人注册后站内竞标表单(只登记·未自动投递)",
note: "海外外包接单线索·需竞标竞争·不保证中选·未入账 · 原文" + pay + " · 平台费/结算以原文为准",
jobType: "gig",
jobMeta: { jobType: "gig", pay, duration: "原文未明写", comments: null, views: null,
competition: bids <= 5 ? "竞争低·竞标" + bids : bids <= 20 ? "竞争中·竞标" + bids : "竞争高·竞标" + bids },
publicContact: { email: null, form: url, channel: "公开竞标表单(投递需注册)",
note: "只登记线索·未自动投递·投递前人工核" },
tags: ["接单线索", "需竞标竞争", "外包/兼职/按单"] };
});
}
async function srcFreelancer(now) {
const data = await fetchJson(
"https://www.freelancer.com/api/projects/0.1/projects/active/?limit=50&full_description=true");
return mapFreelancerProjects(data && data.result && data.result.projects, now);
}
async function srcGotd(now) {
return mapGotdItems(parseRss(await fetchText("https://feeds.feedburner.com/giveawayoftheday/feed")), now);
}

// Himalayas 公开API(2026-12-28实测200免登录,limit上限20):只登记Contractor/
// Part Time且原文有薪资、且地点限制不排除中国大陆的远程外包/兼职线索;
// 地点限美国等单一海外地区的一律不进流(用户无法投递不凑数)。投递在原文
// 申请页,需本人注册/申请,只登记未自动投递,不保证中选、未入账,possible封顶。
export function mapHimalayasJobs(jobs, now) {
return (Array.isArray(jobs) ? jobs : []).filter((j) => {
const ts = j.pubDate ? j.pubDate * 1000 : null;
const loc = Array.isArray(j.locationRestrictions) ? j.locationRestrictions : [];
const locOk = !loc.length || loc.some((x) => /china|asia|worldwide|anywhere/i.test(x));
return j.title && j.applicationLink && ts && now - ts < 7 * 86400000 &&
/contractor|part[ -]?time|freelance/i.test(j.employmentType || "") &&
Number.isFinite(j.minSalary) && j.minSalary > 0 && locOk &&
!FREELANCER_BAD.test(j.title + " " + (j.excerpt || "")) &&
!isCaptchaBypassPost({ title: j.title, summary: j.excerpt || "" });
}).slice(0, 10).map((j) => {
const period = { hourly: "/小时", annual: "/年", monthly: "/月" }[j.salaryPeriod] || "";
const pay = "原文报酬 " + (j.currency || "") + " " + j.minSalary +
(Number.isFinite(j.maxSalary) && j.maxSalary > j.minSalary ? "–" + j.maxSalary : "+") + period;
return { title: j.title + (j.companyName ? " · " + j.companyName : ""),
url: j.applicationLink, source: "Himalayas远程外包(接单线索)", region: "海外",
publishedAt: j.pubDate * 1000, expiresAt: j.expiryDate ? j.expiryDate * 1000 : null,
summary: (pay + " · " + (j.employmentType || "") + " · " + stripTags(j.excerpt || "")).slice(0, 200),
hot: 0, category: "其他",
joinWay: "公开职位页登记·投递须本人到原文申请页申请(只登记·未自动投递)",
note: "海外外包/兼职接单线索·需投递竞争·不保证中选·未入账 · " + pay + " · 结算以原文为准",
jobType: "gig",
jobMeta: { jobType: "gig", pay, duration: "原文未明写", comments: null, views: null,
competition: "竞争热度原文未明写" },
publicContact: { email: null, form: j.applicationLink, channel: "公开申请页(投递需本人申请)",
note: "只登记线索·未自动投递·投递前人工核" },
tags: ["接单线索", "需投递竞争", "外包/兼职/按单"] };
});
}
async function srcHimalayas(now) {
// limit 上限20且最新页多全职/限美国,游标翻3页提高合格兼职命中(实测游标可用)
let jobs = [], cursor = null;
for (let i = 0; i < 3; i++) {
const data = await fetchJson("https://himalayas.app/jobs/api?limit=20" +
(cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
if (!data || !Array.isArray(data.jobs) || !data.jobs.length) break;
jobs = jobs.concat(data.jobs);
cursor = data.nextCursor;
if (!cursor) break;
const hit = mapHimalayasJobs(jobs, now);
if (hit.length >= 3) return hit;
}
return mapHimalayasJobs(jobs, now);
}

// HN Who is hiring 公开邮箱 contract 源(2026-12-28 Algolia 实测免登录):
// 只收当月帖顶层评论、REMOTE、contract/part-time/freelance、原文公开邮箱、
// 原文明写美元报酬;排除 commission only/onsite/local/US-Canada-Europe 限定/
// 已关闭/求职帖。邮箱可免登录直投,但只登记未自动联系,不保证中选未入账。
export function mapHnJobs(hits, storyId, now) {
const seen = new Set();
return (Array.isArray(hits) ? hits : []).filter((h) => {
if (!h || h.parent_id !== storyId || seen.has(h.objectID)) return false;
seen.add(h.objectID);
const ts = h.created_at_i ? h.created_at_i * 1000 : Date.parse(h.created_at || "");
const text = stripTags(String(h.comment_text || "").replace(/&#x2F;/g, "/").replace(/&#x27;/g, "'"));
return ts && now - ts < 35 * 86400000 && /remote/i.test(text) &&
/contract|part[ -]?time|freelance/i.test(text) &&
/(?:\$\s?\d|USD\s?[\d,]+)/i.test(text) && /[\w.+-]+@[\w-]+\.[\w.]+/.test(text) &&
!/commission only|applications closed|seeking work|^contact:|one-person|i reconcile|location:|remote \(china\)|onsite|local required|us only|remote \(us|us & canada|us\/canada|remote \(canada|europe only/i.test(text) &&
!FREELANCER_BAD.test(text);
}).slice(0, 10).map((h) => {
const text = stripTags(String(h.comment_text || "").replace(/&#x2F;/g, "/").replace(/&#x27;/g, "'"));
const email = (text.match(/[\w.+-]+@[\w-]+\.[\w.]+/) || [])[0].replace(/\.$/, "");
const pay = (text.match(/(?:\$\s?[\d,]+(?:\.\d+)?\s*(?:k)?|USD\s?[\d,]+)(?:\s*\/\s*(?:month|mo|hour|hr|year|yr))?/i) || [])[0] || "原文未明写";
const title = text.split(/[.|]/)[0].trim().slice(0, 80) || "HN contract 远程";
const url = "https://news.ycombinator.com/item?id=" + h.objectID;
return { title: title + " · HN远程contract", url, source: "HN招聘(公开邮箱线索)", region: "海外",
publishedAt: h.created_at_i ? h.created_at_i * 1000 : Date.parse(h.created_at),
summary: ("公开邮箱 " + email + " · 原文报酬 " + pay + " · " + text).slice(0, 200),
hot: 0, category: "其他",
joinWay: "公开邮箱投递(免登录直投·只登记·未自动联系·投递前人工核)",
note: "海外远程contract线索·公开邮箱免登录直投·只登记未自动投递·不保证中选·未入账 · 原文报酬:" + pay,
jobType: "gig",
jobMeta: { jobType: "gig", pay, duration: "原文未明写", comments: null, views: null, competition: "竞争热度原文未明写" },
publicContact: { email, form: null, channel: "公开邮箱(免登录直投)", note: "只登记线索·未自动投递·投递前人工核" },
tags: ["接单线索", "公开邮箱", "外包/兼职/按单"] };
});
}
async function srcHnJobs(now) {
const stories = await fetchJson("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=3");
const story = (stories.hits || []).find((h) => /Who is hiring/i.test(h.title || ""));
if (!story) return [];
const storyId = Number(story.objectID);
const rs = await Promise.allSettled(["contract", "freelance", "part-time"].map((q) =>
fetchJson("https://hn.algolia.com/api/v1/search?tags=comment,story_" + storyId + "&query=" + q + "&hitsPerPage=100")));
const hits = rs.filter((r) => r.status === "fulfilled").flatMap((r) => r.value.hits || []);
if (!hits.length && rs.every((r) => r.status === "rejected")) throw rs[0].reason;
return mapHnJobs(hits, storyId, now);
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


/* ---------- 海外羊毛源(币圈活动/新项目扫描,2026-12-24 实测) ----------
   红线:只接公开真实活动,不编活动名/收益/门槛;博主帖是线索不是官方确认;
   新池只做进流提醒+高风险标注,不喊单不承诺收益;单源失败如实标失败。 */
const OS_EXCLUDE = /will remove|delist|has completed|distribution.*concluded|program has now concluded|maintenance|migration/i;
function fmtUsd(v) {
const n = Number(v);
if (!Number.isFinite(n) || n <= 0) return "";
if (n >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
return "$" + n.toFixed(0);
}
function poolAge(ts, now) {
if (!ts) return "";
const h = (now - ts) / 3600000;
if (h < 1) return "池龄约 " + Math.max(1, Math.round(h * 60)) + " 分钟";
if (h < 48) return "池龄约 " + h.toFixed(1) + " 小时";
return "池龄约 " + Math.floor(h / 24) + " 天";
}
// ① 币安官方公告:复用 radar-launch/radar-binance 的公开目录扫法
// catalog 49 Latest News / 93 Latest Activities / 128 Crypto Airdrop
async function srcBinanceAnn(now) {
const data = await fetchJson("https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&pageNo=1&pageSize=50");
const KW = /launchpool|megadrop|hodler|airdrop|空投|\balpha\b|\btge\b|trading competition|tournament|奖池|prize pool|share (?:up to )?[\d$]/i;
const seen = new Set(), items = [];
for (const cat of (data.data && data.data.catalogs) || []) {
if (![49, 93, 128].includes(cat.catalogId)) continue;
for (const a of cat.articles || []) {
if (!a || !a.title || seen.has(a.code) || OS_EXCLUDE.test(a.title) || !KW.test(a.title)) continue;
if (!a.releaseDate || now - a.releaseDate > 14 * 86400000) continue;
if (!/^[a-z0-9]+$/i.test(String(a.code || ""))) continue;
const url = "https://www.binance.com/en/support/announcement/detail/" + a.code;
if (new URL(url).hostname !== "www.binance.com") continue;
seen.add(a.code);
const kind = /launchpool/i.test(a.title) ? "Launchpool" : /megadrop/i.test(a.title) ? "Megadrop"
: /hodler/i.test(a.title) ? "HODLer 空投" : /alpha/i.test(a.title) ? "Alpha 活动"
: /airdrop|空投/i.test(a.title) ? "空投" : "交易所活动";
items.push({ title: "币安" + kind + "：" + a.title, url, source: "币安官方公告", platform: "币安",
region: "海外", category: /空投|launchpool|megadrop|hodler/i.test(kind) ? "空投任务" : "交易所活动",
categoryStrong: true, publishedAt: a.releaseDate,
joinWay: "官方公告确认后在币安 App 参与", statusText: "进行中·以官方为准",
note: "门槛/积分/扣分以公告原文与 App 为准", scoreBoost: 14, sourceTier: "official" });
}
}
items.sort((a, b) => b.publishedAt - a.publishedAt);
return items.slice(0, 20);
}
// ② OKX 官方公告公开 API(2026-12-24 实测通;Bybit 公告 API 被 CloudFront 按国家拦 403、
// Gate 公告接口 403,均未硬接,见调研报告)
async function srcOkxAnn(now) {
const KW = /airdrop|空投|reward|奖励|活动|jumpstart|launchpad|earn|new listing|now available|will launch|to list|上线|上新/i;
const seen = new Set(), items = [];
for (const t of ["", "announcements-new-listings"]) {
const data = await fetchJson("https://www.okx.com/api/v5/support/announcements" + (t ? "?annType=" + t : ""));
for (const d of (data.data && data.data[0] && data.data[0].details) || []) {
if (!d.title || seen.has(d.url) || OS_EXCLUDE.test(d.title) || !KW.test(d.title)) continue;
const ts = Number(d.pTime) || null;
if (ts && now - ts > 14 * 86400000) continue;
let host = ""; try { host = new URL(d.url).hostname; } catch (e) { continue; }
if (!/(^|\.)okx\.com$/.test(host)) continue;
seen.add(d.url);
items.push({ title: "OKX：" + d.title, url: d.url, source: "OKX官方公告", platform: "OKX",
region: "海外", category: /airdrop|空投/i.test(d.title) ? "空投任务" : "交易所活动",
categoryStrong: true, publishedAt: ts,
joinWay: "官方公告确认后在 OKX App 参与", statusText: "进行中·以官方为准",
note: "门槛与奖励以公告原文为准", scoreBoost: 12, sourceTier: "official" });
}
}
items.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
return items.slice(0, 15);
}
// ③ X 发毛/活动账号:现有清单(WatcherGuru/WuBlockchain/lookonchain/whale_alert)
// + 官方活动账号与空投类账号,全部经 xcopy.uk 镜像 2026-12-24 实测真抓到条目才入列。
// 未入列(实测):Galxe/layer3xyz/OKXWallet/MEXC_Official 镜像 429,spotonchain/monad_xyz
// 镜像 0 条,AirdropAlert 镜像停在 2018 年,gate_io 仅 1 条无活动帖。
// 华语 KOL 首批 5 个(2026-12-24 调研核对表用户拍板):鱼泡泡/丰密/链上达人/追风Lab/小C,
// 近7天均有活动帖且镜像可达;观察与不入列的未接。KOL 帖是线索不是官方确认,不背书。
const X_WOOL_ACCOUNTS = [
{ handle: "BinanceWallet", official: true }, { handle: "binance", official: true },
{ handle: "binancezh", official: true }, { handle: "okx", official: true },
{ handle: "Bybit_Official", official: true }, { handle: "BitgetWallet", official: true },
{ handle: "WatcherGuru" }, { handle: "WuBlockchain" }, { handle: "lookonchain" },
{ handle: "whale_alert" }, { handle: "DefiLlama" }, { handle: "ai_9684xtpa" },
{ handle: "yupaopao0", name: "鱼泡泡", kol: true, mintMonitor: true }, { handle: "KuiGas", name: "丰密", kol: true, mintMonitor: false },
{ handle: "wenxue600", name: "链上达人", kol: true, mintMonitor: true }, { handle: "ZF_lab", name: "追风Lab", kol: true, mintMonitor: true },
{ handle: "0xXIAOc", name: "小C", kol: true, mintMonitor: true },
];
// 关键词门:只收活动/空投/白名单/打新/上线/领取类;「活动」单独出现不算(防线下活动误报),
// claim 收紧防新闻误报,「撸毛」评论帖噪声大不入门
const X_WOOL_KW = /airdrop|空投|launchpool|megadrop|\balpha\b|whitelist|白名单|\btge\b|\bmint\b|minting|free\s*mint|免费铸造|铸造|\bnft\b|\bnfd\b|铭文|打新|claim (?:your|the|now|airdrop|rewards?)|领取(?:空投|奖励|积分)|giveaway|trading competition|tournament|奖池|抽奖|交易赛|积分活动/i;
// 疑似付费推广:只认强信号(「合作」单独出现多为评论帖,不算)
const X_PROMO_KW = /#ad\b|#sponsored|推广合作|商务合作|推广链接|返佣|邀请码|注册链接/i;
async function srcXWool(now) {
const results = await Promise.allSettled(X_WOOL_ACCOUNTS.map(async (acc) => {
const xml = await fetchText("https://xcopy.uk/" + acc.handle + "/rss");
const blocks = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
if (!blocks.length) throw new Error(acc.handle + " 镜像无条目");
return { acc, blocks };
}));
const ok = results.filter((r) => r.status === "fulfilled");
if (!ok.length) throw new Error("X 镜像全部抓取失败");
const failed = results.filter((r) => r.status === "rejected")
.map((r, i) => X_WOOL_ACCOUNTS[results.indexOf(r)]?.handle).filter(Boolean);
const items = [];
const hits = []; // 各账号命中数,进源状态如实展示
for (const r of ok) {
const { acc, blocks } = r.value;
let taken = 0;
for (const b of blocks) {
if (taken >= 2) break;
const title = stripTags(tag(b, "title")).replace(/^RT by @\w+:\s*/, "");
if (!title || !X_WOOL_KW.test(title)) continue;
const ts = Date.parse(tag(b, "pubDate") || "");
if (!Number.isFinite(ts) || now - ts > 72 * 3600000 || ts - now > 3600000) continue;
const rawLink = stripTags(tag(b, "link")) || stripTags(tag(b, "guid"));
const sid = (rawLink.match(/status\/(\d+)/) || [])[1];
if (!sid) continue;
taken++;
const promo = !acc.official && X_PROMO_KW.test(title);
const label = acc.name ? acc.name + " @" + acc.handle : "@" + acc.handle;
items.push({ title: label + "：" + title.slice(0, 140),
url: "https://x.com/" + acc.handle + "/status/" + sid,
source: "X " + label + (acc.official ? "(官方账号)" : acc.kol ? "(KOL线索)" : "(博主)"),
platform: acc.official ? "交易所官方X" : acc.kol ? "X KOL线索" : "X博主", region: "海外",
category: /\bmint\b|minting|铸造|free\s*mint|免费铸造|\bnft\b|\bnfd\b|铭文/i.test(title) ? "铸造/Mint"
: /空投|airdrop|白名单|whitelist/i.test(title) ? "空投任务"
: /交易赛|tournament|competition|launchpool|megadrop|奖池|抽奖/i.test(title) ? "交易所活动"
: acc.official ? "交易所活动" : "空投任务", categoryStrong: true,
mint: /\bmint\b|minting|铸造|free\s*mint|免费铸造|\bnft\b|\bnfd\b|铭文/i.test(title),
mintType: (() => { const k = []; if (/\bnft\b/i.test(title)) k.push("NFT"); if (/\bnfd\b/i.test(title)) k.push("NFD"); if (/free\s*mint|免费铸造/i.test(title)) k.push("免费铸造"); return k.length ? k.join("·") : "铸造·类型待核实"; })(),
kolHandle: acc.handle, kolName: acc.name || acc.handle, // 官方账号同样前置作者行,标题前缀前端剥离
mintMonitor: !!acc.mintMonitor,
publishedAt: ts, summary: title.slice(0, 200),
joinWay: "看原帖后去官方活动页确认参与",
statusText: "进行中·以官方为准",
note: acc.official ? "官方账号帖,细则以公告/App 为准"
: (promo ? "疑似推广·" : "") + "博主线索·以官方为准",
scoreBoost: acc.official ? 8 : promo ? -8 : 3,
sourceTier: acc.official ? "official" : "kol", promo });
}
if (taken) hits.push((acc.name || acc.handle) + taken);
}
items.sort((a, b) => b.publishedAt - a.publishedAt);
const out = items.slice(0, 20);
out._note = "账号" + ok.length + "/" + X_WOOL_ACCOUNTS.length + "可达"
+ (hits.length ? ";命中 " + hits.join("/") : ";本轮无活动帖命中")
+ (failed.length ? ";镜像未抓到:" + failed.join("/") : "");
return out;
}
// ④ DexScreener 最新 profile/boost 新项目扫描(服务端出口曾 429,失败如实标;
// 前端在该源失败时浏览器直连补流,见 app.js)
async function srcDexNew(now) {
const [profiles, boosts] = await Promise.all([
fetchJson("https://api.dexscreener.com/token-profiles/latest/v1"),
fetchJson("https://api.dexscreener.com/token-boosts/latest/v1").catch(() => []),
]);
const CHAINS = ["solana", "bsc", "base", "ethereum"];
const byChain = new Map();
const add = (x, kind) => {
if (!x || !CHAINS.includes(x.chainId) || !x.tokenAddress) return;
if (!byChain.has(x.chainId)) byChain.set(x.chainId, new Map());
const m = byChain.get(x.chainId);
const addrKey = String(x.tokenAddress).toLowerCase();
if (!m.has(addrKey)) m.set(addrKey, { addr: x.tokenAddress, kind, icon: x.icon || "" });
};
(Array.isArray(profiles) ? profiles : []).forEach((x) => add(x, "最新代币资料"));
(Array.isArray(boosts) ? boosts : []).forEach((x) => add(x, "Boost 推广位(付费曝光)"));
const items = [];
for (const [chain, m] of byChain) {
const addrs = [...m.values()].map((v) => v.addr).slice(0, 10);
if (!addrs.length) continue;
let pairs = [];
try { pairs = await fetchJson("https://api.dexscreener.com/tokens/v1/" + chain + "/" + addrs.join(",")); }
catch (e) { continue; }
const best = new Map();
for (const p of Array.isArray(pairs) ? pairs : []) {
if (!p.baseToken || !p.baseToken.address) continue;
const bk = String(p.baseToken.address).toLowerCase();
const cur = best.get(bk);
if (!cur || ((p.liquidity && p.liquidity.usd) || 0) > ((cur.liquidity && cur.liquidity.usd) || 0)) best.set(bk, p);
}
for (const [addrKey, p] of best) {
const addr = p.baseToken.address;
const meta = m.get(addrKey) || { kind: "最新代币资料", icon: "" };
const liq = p.liquidity && typeof p.liquidity.usd === "number" ? p.liquidity.usd : null;
items.push({ title: "新项目扫描：" + (p.baseToken.symbol || "?") + "（" + chain + "）",
url: p.url || "https://dexscreener.com/" + chain + "/" + addr,
source: "DexScreener " + meta.kind, platform: "DexScreener", region: "海外",
category: "新项目扫描", categoryStrong: true,
publishedAt: p.pairCreatedAt || null,
summary: [poolAge(p.pairCreatedAt, now), liq != null ? "流动性 " + fmtUsd(liq) : "流动性未知",
"合约 " + addr.slice(0, 6) + "…" + addr.slice(-4)].filter(Boolean).join(" · "),
image: (p.info && p.info.imageUrl) || meta.icon || "",
joinWay: "观察/去交易(高风险)", statusText: "新池进流·高风险",
note: "新池波动与跑路风险高,不构成投资建议;详情看机会雷达打狗",
chain, contract: addr, risk: "high", scoreBoost: liq != null && liq >= 50000 ? 4 : -6 });
}
}
if (!items.length) throw new Error("DexScreener 未解析到新项目(可能被限流)");
items.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
return items.slice(0, 12);
}
// ⑤ GeckoTerminal 新池/趋势(公开 API 免钥,CORS 开放;服务端失败前端直连补流)
async function srcGeckoNew(now) {
const [newPools, trending] = await Promise.allSettled([
fetchJson("https://api.geckoterminal.com/api/v2/networks/new_pools?page=1"),
fetchJson("https://api.geckoterminal.com/api/v2/networks/trending_pools?page=1"),
]);
if (newPools.status === "rejected" && trending.status === "rejected")
throw new Error("GeckoTerminal " + String(newPools.reason && newPools.reason.message || "抓取失败"));
const items = [];
const push = (list, kind, minLiq, cap) => {
let n = 0;
for (const p of list || []) {
if (n >= cap) break;
const a = p.attributes || {};
const liq = Number(a.reserve_in_usd);
if (!a.name || !Number.isFinite(liq) || liq < minLiq) continue;
const net = String(p.id || "").split("_")[0] || "";
const addr = a.address || "";
n++;
items.push({ title: "新项目扫描：" + a.name + "（" + net + "·" + kind + "）",
url: "https://www.geckoterminal.com/" + net + "/pools/" + addr,
source: "GeckoTerminal " + kind, platform: "GeckoTerminal", region: "海外",
category: "新项目扫描", categoryStrong: true,
publishedAt: a.pool_created_at ? Date.parse(a.pool_created_at) : null,
summary: [poolAge(a.pool_created_at ? Date.parse(a.pool_created_at) : null, now),
"流动性 " + fmtUsd(liq), addr ? "池 " + addr.slice(0, 6) + "…" + addr.slice(-4) : ""]
.filter(Boolean).join(" · "),
joinWay: "观察/去交易(高风险)", statusText: "新池进流·高风险",
note: "新池波动与跑路风险高,不构成投资建议",
chain: net, contract: addr, risk: "high", scoreBoost: -2 });
}
};
if (newPools.status === "fulfilled") push(newPools.value.data, "新池", 10000, 8);
if (trending.status === "fulfilled") push(trending.value.data, "趋势池", 50000, 5);
if (!items.length) throw new Error("GeckoTerminal 无达流动性门槛的新池");
return items;
}
// ⑥ CoinGecko 趋势(上新接口 /coins/list/new 需 PRO key 实测 401,只接免费趋势)
async function srcCgTrending() {
const data = await fetchJson("https://api.coingecko.com/api/v3/search/trending");
const coins = (data.coins || []).slice(0, 8);
if (!coins.length) throw new Error("CoinGecko 趋势返回空");
return coins.map((c) => {
const it = c.item || {};
return { title: "CoinGecko 趋势：" + (it.name || "?") + " (" + String(it.symbol || "").toUpperCase() + ")",
url: "https://www.coingecko.com/en/coins/" + it.id,
source: "CoinGecko 趋势", platform: "CoinGecko", region: "海外",
category: "新项目扫描", categoryStrong: true, publishedAt: null,
summary: "趋势榜第 " + ((it.score ?? 0) + 1) + " 位,趋势不等于有活动,先核官方公告",
image: it.thumb || "", joinWay: "观察(先核官方活动)", statusText: "趋势中·以官方为准",
note: "无活动信息不硬凑,谨防仿冒空投", scoreBoost: -4 };
});
}
// ⑦ PANews 新闻按空投/Alpha/Launchpool 关键词过滤(Alpha 空投不进币安公告目录,靠新闻+X 补)
async function srcPanewsWool(now) {
const xml = await fetchText("https://rss.panewslab.com/zh/gtimg/rss", "utf-8", 15000); // PANews RSS 体积大,给更长超时
const KW = /空投|launchpool|megadrop|hodler|白名单|打新|(?<![A-Za-z])Alpha(?![A-Za-z])|币安.{0,8}(活动|空投|积分)/i;
return parseRss(xml)
.filter((i) => KW.test(i.title) && i.publishedAt && now - i.publishedAt < 7 * 86400000)
.slice(0, 10)
.map((i) => ({ ...i, source: "PANews(活动过滤)", platform: "加密媒体", region: "海外",
category: "空投任务", categoryStrong: true,
joinWay: "看原文后去官方活动页确认", statusText: "进行中·以官方为准",
note: "媒体转述,门槛/扣分待核实,以官方为准", scoreBoost: 6 }));
}

/* 核实状态 + 可信度(2026-12-24):官方级或官方域名白名单=官方可核,其余待核实;
   不写已核实。可信度新轴与价值分/风险标签分开,不合成总分。 */
const OFFICIAL_DOMAINS = ["binance.com","okx.com","bybit.com","bitget.com","jd.com","taobao.com",
"tmall.com","meituan.com","dianping.com","alipay.com","cmbchina.com","ccb.com","icbc.com.cn",
"abchina.com","bankofchina.com","bankcomm.com","pingan.com","spdb.com.cn","eastmoney.com",
"citics.com","gtja.com","htsc.com.cn","95516.com","10086.cn","10010.com","189.cn"];
function urlHost(u) { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ""; } }
function annotateTrust(d) {
const host = urlHost(d.url);
const officialDomain = OFFICIAL_DOMAINS.some((x) => host === x || host.endsWith("." + x));
const tierName = d.sourceTier === "official" ? "官方公告/官方账号"
: d.sourceTier === "kol" ? "KOL/博主线索" : "资讯聚合";
// 官方可核只给海外官方公告/官方账号(2026-12-24 用户拍板);国内聚合一律待核实
if (d.region === "海外" && (d.sourceTier === "official" || officialDomain)) {
d.verifyStatus = "官方可核";
d.verifyBasis = tierName + (host ? " · " + host : "");
d.trustLevel = 1;
d.trustBasis = ["一级·官方:" + d.verifyBasis];
} else {
d.verifyStatus = "待核实";
d.verifyBasis = d.region === "国内"
? "聚合线索·以商家页为准(" + d.source + ")"
: tierName + "·以官方为准(" + d.source + ")";
if (d.sourceCount >= 2) {
d.trustLevel = 2;
d.trustBasis = ["二级·多源印证:" + d.sources.join("、")];
} else if (d.sourceTier === "kol" && !d.promo) {
d.trustLevel = 2;
d.trustBasis = ["二级·KOL线索无推广信号:" + d.source];
} else {
d.trustLevel = 3;
d.trustBasis = ["三级·单源线索:" + d.source + (d.promo ? "·含疑似推广信号" : "")];
}
}
if (d.threshold) d.trustBasis.push("门槛:" + d.threshold);
if (d.expiresAt) d.trustBasis.push("有效期至 " + new Date(d.expiresAt + 8 * 3600 * 1000).toISOString().slice(0, 10) + "(北京时间)");
// 比价:无免钥可达比价源,标价实物只标注不自动过滤不编市价
d.priceCompareNote = (d.priceValue != null && d.priceValue > 0 && d.category === "电商好价")
? "比价待接入·下单前自行比价" : "";
return d;
}

// ⑧ TG 频道(2026-12-24 edge-probe 实测 t.me/s 边缘出口 200):静态 HTML 免 Bot Token。
// 币安中英为已核实官方句柄(tier=official);其它交易所 TG 未核实不补防仿冒。
// ROCKYSCRYPTO 为社区/博主线索频道(2026-12-25 接入),tier=kol、待核实、不背书,
// 不能标 official。Ron交流群(Ronjiaoliuqun)是群聊,公开预览 t.me/s 不提供历史消息
// (实测 200 但 0 消息块),本轮不接入、不生成占位假条目;备选方案(未实施,待用户拍板):
// 自建 Bot 拉入群、Bot Token 存 Cloudflare secret,Bot 只能读入群后的新消息、历史不可回溯。
const TG_CHANNELS = [
{ chan: "binance_announcements", name: "币安公告·英文", tier: "official" },
{ chan: "binance_cn", name: "币安公告·中文", tier: "official" },
// name 不带第二个拉丁词:标题前缀含 Rocky+Web3 会触发 dedupe 的拉丁同名判定自并
{ chan: "ROCKYSCRYPTO", name: "Rocky社区通知", tier: "kol" },
];
const TG_KW = /airdrop|空投|launchpool|megadrop|\balpha\b|whitelist|白名单|\btge\b|\bmint\b|minting|free\s*mint|免费铸造|铸造|\bnft\b|\bnfd\b|铭文|打新|\bvote\b|投票|claim (?:your|the|now|airdrop|rewards?)|领取(?:空投|奖励|积分)|giveaway|奖池|抽奖|交易赛|积分活动|reward|奖励/i;
const TG_PRODUCT_RE = /年化收益率|年化收益|储蓄|定期理财|活期理财|存款利息|理财计划|理财产品|savings product|earn up to|hold .{0,20}to earn|stake to earn yield/i;
const TG_MINT_RE = /\bmint\b|minting|铸造|free\s*mint|免费铸造|\bnft\b|\bnfd\b|铭文/i;
async function srcTgChannels(now) {
const results = await Promise.allSettled(TG_CHANNELS.map(async (c) => {
const html = await fetchText("https://t.me/s/" + c.chan);
const blocks = html.match(/<div class="tgme_widget_message[^"]*"[^>]*data-post="[^"]+"[\s\S]*?(?=<div class="tgme_widget_message[^"]*"[^>]*data-post=|$)/g) || [];
if (!blocks.length) throw new Error(c.chan + " 无消息块");
const items = [];
for (const b of blocks) {
const pid = (b.match(/data-post="[^"/]+\/(\d+)"/) || [])[1];
if (!pid) continue;
const tStart = b.indexOf("tgme_widget_message_text");
if (tStart < 0) continue;
let seg = b.slice(tStart);
const tEnd = seg.search(/tgme_widget_message_(?:footer|date)/);
if (tEnd > 0) seg = seg.slice(0, tEnd);
const text = stripTags(seg.replace(/^[^>]*>/, ""));
// 法律页脚《…铸造与赎回产品条款》类标题不算活动信号,关键词测试前剥掉《》段
const testText = text.replace(/《[^》]*》/g, "");
if (!text || !TG_KW.test(testText) || OS_EXCLUDE.test(text) || TG_PRODUCT_RE.test(testText)) continue;
const dt = (b.match(/tgme_widget_message_date[\s\S]*?<time[^>]*datetime="([^"]+)"/) || [])[1];
const parsed = dt ? Date.parse(dt) : NaN;
const ts = Number.isFinite(parsed) ? parsed : null;
if (ts && (now - ts > 72 * 3600000 || ts - now > 3600000)) continue;
const isMint = TG_MINT_RE.test(testText);
const mt = []; if (/\bnft\b/i.test(testText)) mt.push("NFT"); if (/\bnfd\b/i.test(testText)) mt.push("NFD");
if (/free\s*mint|免费铸造/i.test(testText)) mt.push("免费铸造");
const isOfficial = c.tier === "official";
items.push({ title: c.name + "：" + text.slice(0, 140),
url: "https://t.me/" + c.chan + "/" + pid,
source: isOfficial ? "TG " + c.name + "(官方频道)" : "TG Rocky社区·线索",
platform: isOfficial ? "交易所官方TG" : "TG社区线索", region: "海外",
category: isMint ? "铸造/Mint" : /空投|airdrop|whitelist|白名单|claim|领取|giveaway|奖池|抽奖/i.test(testText) ? "空投任务" : "交易所活动",
categoryStrong: true, mint: isMint, mintType: mt.length ? mt.join("·") : null,
publishedAt: ts, summary: text.slice(0, 200),
joinWay: isOfficial ? "官方频道确认后在 App/官网参与" : "看原帖后去项目官方渠道确认参与",
statusText: isOfficial ? "进行中·以官方为准" : "线索·以官方为准",
note: isOfficial ? "官方频道帖,细则以公告/App 为准" : "社区线索·以官方为准，不背书",
scoreBoost: isOfficial ? 10 : 3, sourceTier: isOfficial ? "official" : "kol" });
}
items.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
return items.slice(0, 4);
}));
const ok = results.filter((r) => r.status === "fulfilled");
if (!ok.length) throw new Error("TG 频道全部抓取失败");
const items = ok.flatMap((r) => r.value);
items.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0));
return items.slice(0, 15);
}
// ⑨ 99airdrops 空投聚合(免钥线索源,不背书;页面日期无年份不硬解析)
async function srcAirdrop99(now) {
const html = await fetchText("https://99airdrops.com/");
const rows = html.split('<li class="row">').slice(1);
const items = [];
for (const r of rows) {
const href = (r.match(/class="row-main"[^>]*href="([^"]+)"/) || r.match(/href="([^"]+)"[^>]*class="row-main"/) || [])[1];
const name = stripTags((r.match(/class="row-name">([\s\S]*?)<\/span>/) || [])[1] || "");
if (!href || !name) continue;
const label = stripTags((r.match(/class="label">([\s\S]*?)<\/span>/) || [])[1] || "");
const note = stripTags((r.match(/class="row-note">([\s\S]*?)<\/p>/) || [])[1] || "");
items.push({ title: ("空投聚合：" + name + (label ? " · " + label : "")).slice(0, 140),
url: href.startsWith("http") ? href : "https://99airdrops.com" + href,
source: "99airdrops 聚合", platform: "空投聚合站", region: "海外",
category: "空投任务", categoryStrong: true, publishedAt: null,
summary: note.slice(0, 200),
joinWay: "看聚合页后去项目官方渠道确认", statusText: "线索·以官方为准",
note: "聚合站线索,早期/投机项目多,谨防仿冒与付费任务",
scoreBoost: -3, sourceTier: "aggregator", risk: "mid" });
if (items.length >= 15) break;
}
if (!items.length) throw new Error("99airdrops 未解析到条目");
return items;
}

const SOURCES = [
{ key: "manmanbuy", name: "慢慢买好价", run: srcManmanbuy},
{ key: "smzdm-post", name: "什么值得买·原创", run: rssSource("什么值得买·原创", "https://post.smzdm.com/feed/", "utf-8", true)},
{ key: "ithome", name: "IT之家(羊毛过滤)", run: rssSource("IT之家", "https://www.ithome.com/rss/", "utf-8", true)},
{ key: "sspai", name: "少数派(羊毛过滤)", run: rssSource("少数派", "https://sspai.com/feed", "utf-8", true)},
{ key: "v2ex-free", name: "V2EX免费赠送", run: srcV2ex},
{ key: "v2ex-latest-free", name: "V2EX最新免费", run: srcV2exLatestFree},
{ key: "v2ex-create-free", name: "V2EX创造·免费权益线索", run: srcV2exCreateFree},
{ key: "v2ex-deals", name: "V2EX优惠信息", run: srcV2exDeals},
{ key: "v2ex-jobs", name: "V2EX外包(现金任务线索)", run: srcV2exJobs},
{ key: "epic", name: "Epic免费游戏", run: srcEpic, game: true},
{ key: "steam", name: "Steam中国区特惠", run: srcSteam, game: true},
{ key: "gamerpower", name: "GamerPower", run: srcGamerPower, game: true},
{ key: "eleduck-jobs", name: "电鸭社区(接单线索)", run: srcEleduck},
{ key: "apprcn-free", name: "反斗限免(真0元)", run: srcApprcn},
{ key: "gotd-free", name: "GOTD每日限免(真0元)", run: srcGotd},
{ key: "freelancer-jobs", name: "Freelancer公开项目(接单线索)", run: srcFreelancer},
{ key: "himalayas-jobs", name: "Himalayas远程外包(接单线索)", run: srcHimalayas},
{ key: "hn-jobs", name: "HN招聘(公开邮箱线索)", run: srcHnJobs},
{ key: "nodeseek", name: "NodeSeek(福利过滤)", run: rssSource("NodeSeek", "https://www.nodeseek.com/rss.xml", "utf-8", true)},
{ key: "binance-ann", name: "币安官方公告(活动/空投)", run: srcBinanceAnn, crypto: true},
{ key: "okx-ann", name: "OKX官方公告(活动/上新)", run: srcOkxAnn, crypto: true},
{ key: "x-wool", name: "X官方/KOL活动线索(镜像)", run: srcXWool, crypto: true},
{ key: "dex-new", name: "DexScreener新项目", run: srcDexNew, crypto: true},
{ key: "gecko-new", name: "GeckoTerminal新池", run: srcGeckoNew, crypto: true},
{ key: "cg-trending", name: "CoinGecko趋势", run: srcCgTrending, crypto: true},
{ key: "panews-wool", name: "PANews(活动过滤)", run: srcPanewsWool, crypto: true},
{ key: "tg-binance", name: "TG 频道(币安官方+Rocky社区线索)", run: srcTgChannels, crypto: true},
{ key: "airdrop-99", name: "99airdrops 空投聚合", run: srcAirdrop99, crypto: true},
];

// 账号交易/收购类不进流(2026-12-24 用户拍板):账号买卖灰区,既不是活动也不是可薅任务。
// 精确口径防误伤:强信号词组直接命中;收/购/出/卖等动词必须与账号类名词共现,
// 单独「收」不算(收藏/收入/收货等正常标题不受影响),「新号」不入名词表(开新号活动不误伤)
const ACCOUNT_TRADE_STRONG = /账号交易|代注册|内测号|收号|出号|卖号|买号|租号|号商|转让账号|出售账号|收购账号|回收账号|账号转让|账号出售|账号收购|账号回收/;
const ACCOUNT_TRADE_CO = /(收购|出售|回收|求购|转让|出租|收|购|卖|出|租)(一个|个|入)?[^，。；、\s]{0,8}(内测号|账号|小号|老号)|(内测号|账号|小号|老号)[^，。；、\s]{0,6}(转让|出售|收购|回收|出租)/;
// IP/落地机交易(2026-12-24 线上漏网实样:【收】美西洛杉矶特价落地机,要求原生/干净 IP):
// 收/购/出须与 号/账号/IP/落地机 共现才判,单字「收」不误伤(收藏/收货/收入排除)
const IP_TRADE_CO = /(收购|求购|出售|转让|回收|出租|收(?!藏|货|入|纳|费|到|看|听|件)|购(?!物|买)|卖|租)[^。；\n]{0,24}?(落地机|原生\s*IP|干净\s*IP|住宅\s*IP|独享\s*IP|\bIP\b)|(落地机|原生\s*IP|干净\s*IP)[^。；\n]{0,12}?(转让|出售|收购|回收|出租)/i;
const BRACKET_TRADE = /[【\[(（](收|购|出|卖|租)[】\])）]/;
const TRADE_NOUN = /内测号|账号|小号|老号|落地机|原生\s*IP|干净\s*IP|\bIP\b/i;
export function isAccountTradeTitle(title) {
const t = String(title || "");
return ACCOUNT_TRADE_STRONG.test(t) || ACCOUNT_TRADE_CO.test(t) || IP_TRADE_CO.test(t) ||
(BRACKET_TRADE.test(t) && TRADE_NOUN.test(t));
}

// 导购科普文章不进好价流(2026-12-24 用户复核):什么值得买评测/挑款指南类
// 混进电商好价。识别:标题导购信号 + 无明确价格/优惠信号,带实付价的真好价不误删。
// 只作用于国内聚合源(raw 无 sourceTier 或 aggregator),KOL/官方攻略帖不受影响。
const GUIDE_TITLE = /评测|测评|横评|选购指南|挑款|怎么选|如何选|选购|榜单|避坑指南|科普|入门指南|购买指南|选购攻略|攻略|指南|对比评测|值得买清单|好物清单/;
const NEWS_TITLE = /立案|宰客|关门|倒闭|值不值|串通|被查|曝光|事故|纠纷|投诉/;
const DEAL_PRICE_SIGNAL = /\d+(?:\.\d+)?\s*元|\d+(?:\.\d+)?\s*折(?!射)|满\s*\d+\s*减|立减|满减|优惠券|券后|到手价|实付|红包|返现|0元|零元|免费领/;
export function isGuideArticle(raw) {
const tier = raw.sourceTier || "aggregator";
if (tier !== "aggregator") return false;
const title = String(raw.title || "");
if (NEWS_TITLE.test(title)) return true;
if (!GUIDE_TITLE.test(title)) return false;
const priceSig = (raw.priceText && /\d/.test(raw.priceText)) || DEAL_PRICE_SIGNAL.test(title) ||
(raw.discountText && String(raw.discountText).trim());
return !priceSig;
}

// 公开情报流过滤币圈打新/合约地址类(S0,2026-12-26 站长拍板):公开流只留
// 国内羊毛/活动,币圈内容不进公开流(源抓取保留,条目服务端过滤,过滤数进源状态 note)。
// 口径防误杀:①类目命中(空投任务/交易所活动/新项目扫描/铸造-Mint)直接过滤;
// ②带合约字段或标题/摘要含合约地址形态(EVM 0x+40hex、Solana base58 32-44位且带
// 合约/CA 语境)过滤;③强币圈打新词(launchpool/megadrop/hodler/airdrop/空投/TGE/
// launchpad/free mint/免费铸造)过滤。单独「打新/上新/积分/抽奖」不算(股票打新、
// 电商上新、会员积分抽奖等正常羊毛不受影响)。
const CRYPTO_CATEGORY = new Set(["空投任务", "交易所活动", "新项目扫描", "铸造/Mint"]);
const CONTRACT_ADDR = /\b0x[0-9a-fA-F]{40}\b/;
const SOL_ADDR_CTX = /(合约|contract|\bCA\b)\s*[:：]?\s*[1-9A-HJ-NP-Za-km-z]{32,44}\b/i;
const CRYPTO_LAUNCH_KW = /launchpool|megadrop|hodler|airdrop|空投|\btge\b|launchpad|free\s*mint|免费铸造|币安\s*alpha|alpha\s*空投/i;
export function isCryptoLaunchItem(raw) {
if (CRYPTO_CATEGORY.has(raw.category)) return true;
if (raw.contract && String(raw.contract).trim()) return true;
const text = [raw.title, raw.summary, raw.note].filter(Boolean).join(" ");
return CONTRACT_ADDR.test(text) || SOL_ADDR_CTX.test(text) || CRYPTO_LAUNCH_KW.test(text);
}


// 现金证据台账(人工核实后更新,未到账绝不标confirmed):
// applyStatus: not_contacted未联系/applied已投递/replied已回执/paid已到账
export const CASH_EVIDENCE_LEDGER = [
 { matchEmail: "grace@joinbrix.com", applyStatus: "applied",
   applyNote: "已投递2封(Muse邮箱 首信2026-12-27 03:19 CST 邮件ID 1539619525899706 主题「Fetching数据合作-V2EX」;跟进2026-12-27 04:58 CST 邮件ID 1539771229217869 主题「Agent Fetching样例」含3轮样例链接,样例已附链接,抄送gloria),截至2026-12-28查邮箱无回执;原文要1-3条脱敏JSONL样例+简介/档位/单价,无实名/押金要求",
   evidenceUrl: "https://www.v2ex.com/t/1266674", appliedAt: "2026-12-27", repliedAt: null, paidAt: null, paidAmount: null },
 { matchEmail: "jamesdohn@protonmail.com", applyStatus: "not_contacted",
   applyNote: "未投递:原文要5+年全栈Lead(TS/Next.js)+CV+代表作,full-time contractor USD3000/m,与现有资料不匹配,不编简历硬投",
   evidenceUrl: "https://news.ycombinator.com/item?id=50785111", appliedAt: null, repliedAt: null, paidAt: null, paidAmount: null },
 { matchEmail: "yao@fannaochushou.com", applyStatus: "applied",
   applyNote: "已投递1封(Muse邮箱 2026-12-28 15:49 CST 邮件ID 1542602932268032 主题「应聘 FANOW 海外社媒发布助理」附真实经历ActNow运营+抖音/B站魔魔魔帝选题发布),原文远程每周4-5h 40元/时周结保底160 团队提供账号成稿不剪辑,无回执",
   evidenceUrl: "https://www.v2ex.com/t/1267633", appliedAt: "2026-12-28", repliedAt: null, paidAt: null, paidAmount: null },
 { matchEmail: "vistadaily@163.com", applyStatus: "applied",
   applyNote: "已投递1封(Muse邮箱 2026-12-28 15:49 CST 邮件ID 1542602718934720 主题「线上作者应聘｜消费折扣零售选题思路」附ActNow链接+1个选题),原文Vista氢商业长期招线上作者稿费1500-3000元/篇,无回执",
   evidenceUrl: null, appliedAt: "2026-12-28", repliedAt: null, paidAt: null, paidAmount: null },
 { matchEmail: "linlinli88200@gmail.com", applyStatus: "applied",
   applyNote: "已投递1封(Muse邮箱 2026-12-28 15:51 CST 邮件ID 1542606292267696 主题「应聘内容运营（新媒体方向）远程」附真实经历抖音/B站魔魔魔帝+ActNow),原文V2EX远程内容运营岗,无回执",
   evidenceUrl: null, appliedAt: "2026-12-28", repliedAt: null, paidAt: null, paidAmount: null },
 { matchEmail: "partnerships@tabbit-ai.com", applyStatus: "applied",
   applyNote: "已投递1封(Muse邮箱 2026-12-28 15:51 CST 邮件ID 1542606462267679 主题「[Tabbit Submission] 用AI浏览器做羊毛情报聚合的真实工作流」),原文长期征稿1000元/篇;15:52自动回复(入站ID 1542606788934313)称只收成品稿不做选题咨询,非录用;成品稿已投邮件ID 1542612078933784",
   evidenceUrl: null, appliedAt: "2026-12-28", repliedAt: "2026-12-28", paidAt: null, paidAmount: null },
 { matchEmail: "lotususe@163.com", applyStatus: "applied",
   applyNote: "已投递1封(Muse邮箱 2026-12-28 15:52 CST 邮件ID 1542607175600941 主题「AI工具测评兼职作者应聘」附ActNow运营实测经验),原文科技媒体长期招AI工具测评兼职作者2k/篇按篇结算(V2EX 1225708),无回执",
   evidenceUrl: "https://www.v2ex.com/t/1225708", appliedAt: "2026-12-28", repliedAt: null, paidAt: null, paidAmount: null },
 { matchEmail: "peachlandai@gmail.com", applyStatus: "applied",
   applyNote: "已投递2封(2026-12-27试稿咨询 邮件ID 1539677072560618+跟进附demo 邮件ID 1539722522556073),截至2026-12-28无回执",
   evidenceUrl: "https://www.v2ex.com/t/1267870", appliedAt: "2026-12-27", repliedAt: null, paidAt: null, paidAmount: null },
];
export function applyEvidenceFor(d) {
 const email = d && d.publicContact && d.publicContact.email;
 const hit = email ? CASH_EVIDENCE_LEDGER.find((x) => x.matchEmail === email) : null;
 if (hit) return { applyStatus: hit.applyStatus, applyNote: hit.applyNote, evidenceUrl: hit.evidenceUrl,
   appliedAt: hit.appliedAt, repliedAt: hit.repliedAt, paidAt: hit.paidAt, paidAmount: hit.paidAmount };
 return { applyStatus: "not_contacted", applyNote: "只登记线索·未联系·投递前人工核",
   evidenceUrl: (d && d.url) || null, appliedAt: null, repliedAt: null, paidAt: null, paidAmount: null };
}
export function applyTemplateFor(d) {
 if (!d || !d.publicContact || !d.publicContact.email) return null;
 return { mailto: "mailto:" + d.publicContact.email,
  subject: "投递咨询 - " + String(d.title || "").slice(0, 60),
  body: "您好,看到贵方公开帖《" + String(d.title || "") + "》。我们可先小范围试稿/样例验收,确认单价、结算周期与收款方式后再扩量;不垫资、不预付。请告知:1)是否仍在招 2)试稿要求 3)单价与结算时效。原文:" + (d.url || "") };
}

// summary 真0撸计数:首屏明示,不拿付费好价凑产出。
// possible 拆分与 jobGig/jobFulltime 同口径(全职含猎头),三类互斥且合计=instantPossible;
// possible 只是现金线索、非即时到账,只有 confirmed 才是原文写明当天结算。
export function buildDealSummary(out, sources = []) {
const jobTypeOf = (d) => d.jobType || d.jobMeta?.jobType;
const possible = out.filter((d) => d.instantCash?.level === "possible");
const possibleGig = possible.filter((d) => jobTypeOf(d) === "gig").length;
const possibleFulltime = possible.filter((d) => jobTypeOf(d) === "fulltime" || jobTypeOf(d) === "headhunter").length;
const sourceItems = sources.reduce((s, x) => s + (x.count || 0), 0);
return { total: out.length, sourceItems, deduped: Math.max(0, sourceItems - out.length),
free: out.filter((d) => d.free).length,
instantConfirmed: out.filter((d) => d.instantCash?.level === "confirmed").length,
instantPossible: possible.length,
instantPossibleGig: possibleGig,
instantPossibleFulltime: possibleFulltime,
instantPossibleOther: possible.length - possibleGig - possibleFulltime,
staleItems: out.filter((d) => d.stale).length,
staleSources: sources.filter((x) => x.state === "stale").length,
publicContact: out.filter((d) => d.publicContact).length,
jobGig: out.filter((d) => jobTypeOf(d) === "gig").length,
jobFulltime: out.filter((d) => jobTypeOf(d) === "fulltime" || jobTypeOf(d) === "headhunter").length,
// apply* = 当前可见条目(out)计数,与卡面 applyStatus 对得上;
// applyLedger*/cashEvidence.ledger* = 现金证据台账全量(含已不在可见流
// 的投递,如 peach 条目已掉出流但台账仍 applied),两口径分开不混报。
applyApplied: out.filter((d) => d.applyStatus === "applied").length,
applyReplied: out.filter((d) => d.applyStatus === "replied").length,
applyPaid: out.filter((d) => d.applyStatus === "paid" && d.paidAt).length,
applyLedgerApplied: CASH_EVIDENCE_LEDGER.filter((x) => x.applyStatus === "applied").length,
applyLedgerReplied: CASH_EVIDENCE_LEDGER.filter((x) => x.applyStatus === "replied").length,
applyLedgerPaid: CASH_EVIDENCE_LEDGER.filter((x) => x.applyStatus === "paid" && x.paidAt).length,
cashEvidence: { confirmedCash: CASH_EVIDENCE_LEDGER.filter((x) => x.applyStatus === "paid" && x.paidAt).length,
 paidAmountTotal: CASH_EVIDENCE_LEDGER.reduce((sum, x) => sum + (x.paidAmount || 0), 0),
 ledgerApplied: CASH_EVIDENCE_LEDGER.filter((x) => x.applyStatus === "applied").length,
 ledgerReplied: CASH_EVIDENCE_LEDGER.filter((x) => x.applyStatus === "replied").length,
 ledgerPaid: CASH_EVIDENCE_LEDGER.filter((x) => x.applyStatus === "paid" && x.paidAt).length,
 note: "applyApplied/Replied/Paid=当前可见条目计数;applyLedger*/ledger*=台账全量(含已不在可见流的投递);confirmedCash只在有到账/提现证据(paid+paidAt)时才>0;已投递/已回执不算现金" },
note: "free=可执行0元领取(真0元非现金,真领条件见卡面);sourceItems=各源条数合计,deduped=跨源去重条数,total=sourceItems-deduped;instantConfirmed=原文写明当天结算且无垫资/实名红线;possible=现金线索非即时到账(到账时效/卡点未明写,须人工核,不承诺到账),拆分外包/兼职/按单+全职/猎头+其他=instantPossible" };
}

// options.skipCrypto:公开流/hub 落库口径已过滤币圈条目,纯币圈源可整源跳过省子请求
// (panews 等曾触发 Too many subrequests);源状态仍逐源展示为「已过滤·本轮未抓取」,不假装正常/失败。
export async function collectDeals(now = Date.now(), options = {}) {
const skipCrypto = !!(options && options.skipCrypto);
const results = await Promise.allSettled(SOURCES.map((s) =>
skipCrypto && s.crypto ? Promise.resolve(null) : s.run(now)));
const sources = [];
let deals = [];
results.forEach((r, i) => {
const s = SOURCES[i];
if (skipCrypto && s.crypto) {
sources.push({ key: s.key, name: s.name, status: "已过滤", state: "filtered",
count: 0, error: "", note: "币圈源·公开流已过滤,本轮未抓取(省子请求)"});
return;
}
if (r.status === "fulfilled") {
if (s.game) {
// 游戏类不推(2026-12-24 用户拍板):源保留抓取展示状态,条目服务端过滤不进流,
// 计数/必薅/分类自动干净
sources.push({ key: s.key, name: s.name, status: "已过滤", state: "filtered",
count: 0, error: "", note: "游戏源·已过滤不进流(本轮抓到 " + r.value.length + " 条,不展示不计数)"});
return;
}
// 账号交易/收购类条目服务端过滤不进流,过滤数写进源状态 note 如实展示
const keptTrade = r.value.filter((raw) => !isAccountTradeTitle(raw.title));
const keptGuide = keptTrade.filter((raw) => !isGuideArticle(raw));
const kept = keptGuide.filter((raw) => !isCryptoLaunchItem(raw));
const tradeFiltered = r.value.length - keptTrade.length;
const guideFiltered = keptTrade.length - keptGuide.length;
const cryptoFiltered = keptGuide.length - kept.length;
// 三态区分:ok=正常出条,empty=源通但0条命中(无新鲜活动),failed=抓取失败;不混标
sources.push({ key: s.key, name: s.name, status: "正常",
state: kept.length ? "ok" : "empty", count: kept.length, error: "",
note: [r.value._note || "", tradeFiltered ? "账号交易类已过滤 " + tradeFiltered + " 条" : "",
guideFiltered ? "导购科普类已过滤 " + guideFiltered + " 条" : "",
cryptoFiltered ? "币圈打新/合约类已过滤 " + cryptoFiltered + " 条" : ""].filter(Boolean).join("；")});
if (s.key === "manmanbuy" && kept.length) rememberManmanbuySnapshot(kept, now);
if (s.key === "v2ex-jobs" && kept.length) rememberV2exJobsSnapshot(kept, now);
if (s.key === "eleduck-jobs" && kept.length) rememberEleduckSnapshot(kept, now);
deals.push(...kept.map((raw) => normalize(raw, now)));
} else {
const rawErr = String(r.reason && r.reason.message || r.reason || "抓取失败");
const reason = /429/.test(rawErr) ? "429 限流(云端出口被限,稍后重试)"
: /403/.test(rawErr) ? "403 被拦(源站拒绝云端出口)"
: /abort|timeout/i.test(rawErr) ? "抓取超时"
: rawErr.slice(0, 80);
// 慢慢买失败不塌板块:有上轮快照用快照兜底(state=stale,条目标stale),无快照如实failed
const fallback = s.key === "manmanbuy" ? manmanbuySnapshotFallback(lastGoodManmanbuy || options.manmanbuySnapshot, now, reason)
: s.key === "v2ex-jobs" ? v2exJobsSnapshotFallback(lastGoodV2exJobs || options.v2exJobsSnapshot, now, reason)
: s.key === "eleduck-jobs" ? eleduckSnapshotFallback(lastGoodEleduck || options.eleduckSnapshot, now, reason) : null;
if (fallback) {
sources.push(fallback.source);
deals.push(...fallback.items.map((raw) => normalize(raw, now)));
} else {
sources.push({ key: s.key, name: s.name, status: "失败", state: "failed", count: 0, error: reason });
}
}
});
// 过滤已过期与过旧条目;游戏类条目(其他源判游戏限免的)一并过滤不进流
deals = deals.filter((d) =>
d.category !== "游戏限免" &&
(!d.expiresAt || d.expiresAt > now) &&
(!d.publishedAt || now - d.publishedAt < 7 * 86400000 ||
// HN月度招聘帖公开邮箱gig保留35天(卡面年龄明示,投递前人工核未关闭)
(d.jobType === "gig" && d.publicContact?.email && now - d.publishedAt < 35 * 86400000))
);
deals.forEach((d) => { d.score = scoreDeal(d, now);});
deals = dedupe(deals);
deals.forEach((d) => { d.score = scoreDeal(d, now); annotateTrust(d); });
deals.sort((a, b) => ((b.instantCash?.level==='confirmed')-(a.instantCash?.level==='confirmed')) || ((b.free?1:0)-(a.free?1:0)) || b.score - a.score || (b.publishedAt || 0) - (a.publishedAt || 0));
const out = deals.slice(0, 300);
const summary = buildDealSummary(out, sources);
return { updatedAt: now, sources, summary, deals: out};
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
let seed=null, v2seed=null, elseed=null;
if(cache){try{
 const snapHit=await cache.match(new Request(url.origin+"/api/deals-manmanbuy-snapshot"));
 if(snapHit)seed=manmanbuySeedFromPayload(await snapHit.clone().json().catch(()=>null));
 const v2Hit=await cache.match(new Request(url.origin+"/api/deals-v2ex-jobs-snapshot"));
 if(v2Hit)v2seed=v2exJobsSeedFromPayload(await v2Hit.clone().json().catch(()=>null));
 const elHit=await cache.match(new Request(url.origin+"/api/deals-eleduck-snapshot"));
 if(elHit)elseed=eleduckSeedFromPayload(await elHit.clone().json().catch(()=>null));
 if(!seed||!v2seed||!elseed){const oldHit=await cache.match(cacheKey);
  if(oldHit){const oldPayload=await oldHit.clone().json().catch(()=>null);
   if(!seed)seed=manmanbuySeedFromPayload(oldPayload);
   if(!v2seed)v2seed=v2exJobsSeedFromPayload(oldPayload);
   if(!elseed)elseed=eleduckSeedFromPayload(oldPayload);}}
}catch(e){}}
const data = await collectDeals(Date.now(), { skipCrypto: true, manmanbuySnapshot: seed, v2exJobsSnapshot: v2seed, eleduckSnapshot: elseed });
payload = { ok: true,...data};
const mm=(data.sources||[]).find(x=>x.key==="manmanbuy");
const v2j=(data.sources||[]).find(x=>x.key==="v2ex-jobs");
const elj=(data.sources||[]).find(x=>x.key==="eleduck-jobs");
if(cache&&elj&&elj.state==="ok"){const items=data.deals.filter(d=>/电鸭社区/.test(d.source||""));
 if(items.length)context.waitUntil(cache.put(new Request(url.origin+"/api/deals-eleduck-snapshot"),
  new Response(JSON.stringify({at:Date.now(),items}),{headers:{"Content-Type":"application/json","Cache-Control":"public, max-age=604800"}})));}
if(cache&&v2j&&v2j.state==="ok"){const items=data.deals.filter(d=>/V2EX外包/.test(d.source||""));
 if(items.length)context.waitUntil(cache.put(new Request(url.origin+"/api/deals-v2ex-jobs-snapshot"),
  new Response(JSON.stringify({at:Date.now(),items}),{headers:{"Content-Type":"application/json","Cache-Control":"public, max-age=604800"}})));}
if(cache&&mm&&mm.state==="ok"){const items=data.deals.filter(d=>/慢慢买/.test(d.source||""));
 if(items.length)context.waitUntil(cache.put(new Request(url.origin+"/api/deals-manmanbuy-snapshot"),
  new Response(JSON.stringify({at:Date.now(),items}),{headers:{"Content-Type":"application/json","Cache-Control":"public, max-age=604800"}})));}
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

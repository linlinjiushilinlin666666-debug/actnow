// 新闻关键词过滤回归用例：直接抽取 market-scan.js 标记段的真实代码测试，不复制逻辑。
// 运行：node scripts/test-news-filter.mjs
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../functions/api/market-scan.js", import.meta.url), "utf8");
const block = src.split("// __NEWS_FILTER_START__")[1].split("// __NEWS_FILTER_END__")[0];
const dedupBlock = src.split("// __NEWS_DEDUP_START__")[1].split("// __NEWS_DEDUP_END__")[0];
const verifyBlock = src.split("// __NEWS_VERIFY_START__")[1].split("// __NEWS_VERIFY_END__")[0];
const geminiBlock = src.split("// __GEMINI_WRITER_START__")[1].split("// __GEMINI_WRITER_END__")[0];
const { jin10Match, celebMatch, assessNewsRelevance, unsupportedTransmission, dedupFeatures, verifyNewsItem, extractNewsFacts, classifyHistoryMatch, parseAmounts, validateGeminiDraft, geminiPrompt } =
  new Function(block + dedupBlock + verifyBlock + geminiBlock +
    "; return { jin10Match, celebMatch, assessNewsRelevance, unsupportedTransmission, dedupFeatures, verifyNewsItem, extractNewsFacts, classifyHistoryMatch, parseAmounts, validateGeminiDraft, geminiPrompt };")();

let fail = 0;
function check(name, got, want) {
  const ok = Boolean(got) === want;
  if (!ok) fail++;
  console.log((ok ? "PASS" : "FAIL") + " " + name + " => " + (got ? JSON.stringify(got) : "null"));
}

// 金十：不应触发（歧义词误命中）
check("加密三峡库区高速路网", jin10Match("重庆江龙高速建成通车 加密三峡库区高速路网。"), false);
check("加密巡查力度", jin10Match("某市加密巡查力度，筑牢防汛安全网"), false);
check("高速公路网加密布局", jin10Match("全省高速公路网加密布局，新增通车里程200公里"), false);
check("数据加密技术", jin10Match("数据加密技术标准正式发布，通信安全再升级"), false);
check("黄金ETF", jin10Match("黄金ETF规模创新高，避险资金涌入"), false);
check("科创50ETF净流入", jin10Match("科创50ETF单日净流入超百亿"), false);
check("银行间清算量", jin10Match("银行间市场清算量创新高"), false);
check("资金清算处置", jin10Match("违规资金清算处置工作稳步推进"), false);

// 金十：应触发
check("加密资产市场", jin10Match("加密资产市场总市值突破4万亿美元"), true);
check("加密货币监管", jin10Match("加密货币监管法案推进，交易所合规成本上升"), true);
check("加密行业", jin10Match("加密行业迎来合规框架，机构入场加速"), true);
check("加密资产高速增长不误剔", jin10Match("加密资产市场高速增长，交易量翻倍"), true);
check("加密ETF申请", jin10Match("多家机构提交加密ETF申请"), true);
check("比特币现货ETF", jin10Match("比特币现货ETF单日净流入5亿美元"), true);
check("合约清算", jin10Match("合约市场24小时清算金额超10亿美元，多头爆仓"), true);
check("永续清算无爆仓词", jin10Match("永续合约清算规模扩大，杠杆资金撤退"), true);
check("数字货币试点", jin10Match("数字货币试点扩围，新增多个城市"), true);
check("稳定币法案", jin10Match("稳定币法案通过参议院投票"), true);
check("美联储降息", jin10Match("美联储降息预期升温，美元指数走弱"), true);

// 名人：不应触发（子串/裸字误命中）
check("generate含rate", celebMatch("We will generate incredible results for America"), false);
check("method含eth", celebMatch("This method works together with the team"), false);
check("人民币裸币", celebMatch("人民币汇率保持基本稳定"), false);
check("加密路网", celebMatch("重庆加密三峡库区高速路网"), false);

// 名人：应触发
check("Bitcoin发言", celebMatch("Bitcoin is going to the moon"), true);
check("加密货币发言", celebMatch("加密货币是未来"), true);
check("tariff发言", celebMatch("New tariff on imports starts Monday"), true);

// 溯源核验：金额币种/实体/时间/传闻
const NOW = Date.parse("2026-12-20T06:00:00Z");
function newsItem(o) {
  return { type: "news", source: o.source || "Decrypt", pub: "pub" in o ? o.pub : NOW - 3600e3,
    originalTitle: o.title, originalText: o.text || o.title, headlineZh: o.headline,
    provenance: { source: o.source || "Decrypt", tier: o.tier ?? 60, url: "url" in o ? o.url : "https://decrypt.co/1",
      flashId: o.flashId || null, statusId: o.statusId || null } };
}
check("核验通过:金额币种对齐", verifyNewsItem(newsItem({
  title: "Crypto thefts topped $10 billion in 2026, North Korea behind most",
  headline: "加密盗窃累计创纪录，涉及100亿美元，朝鲜被指为主要幕后" }), NOW).hard.length === 0, true);
check("拦截:要点金额原文无此数", verifyNewsItem(newsItem({
  title: "Exchange hacked, $50 million stolen", headline: "加密盗窃事件，涉及5亿美元" }), NOW).hard.length > 0, true);
check("拦截:裸billion发明美元币种", verifyNewsItem(newsItem({
  title: "Fund flows reached 10 billion this year", headline: "资金流涉及100亿美元" }), NOW).hard.length > 0, true);
check("通过:裸billion只写数量级", verifyNewsItem(newsItem({
  title: "Fund flows reached 10 billion this year", headline: "资金流涉及100亿" }), NOW).hard.length === 0, true);
check("拦截:要点实体原文不存在", verifyNewsItem(newsItem({
  title: "Exchange restricts transactions after sanctions", headline: "币安因制裁限制KuCoin交易" }), NOW).hard.length > 0, true);
check("拦截:缺发布时间", verifyNewsItem(newsItem({
  title: "Bitcoin ETF inflow", headline: "比特币ETF净流入", pub: null }), NOW).hard.length > 0, true);
check("拦截:发布时间在未来", verifyNewsItem(newsItem({
  title: "Bitcoin ETF inflow", headline: "比特币ETF净流入", pub: NOW + 3600e3 }), NOW).hard.length > 0, true);
check("拦截:无链接不可溯源", verifyNewsItem(newsItem({
  title: "Bitcoin ETF inflow", headline: "比特币ETF净流入", url: null }), NOW).hard.length > 0, true);
check("降级:传闻二手无消息源", verifyNewsItem(newsItem({
  title: "Whale reportedly moved funds, sources say", headline: "巨鲸异动" }), NOW).soft.length > 0, true);
check("拦截:金十加密路网复核", verifyNewsItem(newsItem({
  source: "金十快讯", title: "重庆江龙高速建成通车 加密三峡库区高速路网",
  headline: "重庆江龙高速建成通车 加密三峡库区高速路网", url: null, flashId: "123" }), NOW).hard.length > 0, true);
check("金额解析:$10B=100亿美元", parseAmounts("$10 billion")[0].key === parseAmounts("100亿美元")[0].key, true);
check("金额解析:裸10B不带币种", parseAmounts("10 billion")[0].currency === "UNKNOWN", true);

// 7天历史比对：无新事实重复拦截，有实质进展放行
function histEntry(title, text, daysAgo) {
  const t = { title, originalText: text || title };
  return { dedup: dedupFeatures(title), facts: extractNewsFacts(t), title, ts: NOW - daysAgo * 24 * 3600e3 };
}
function curItem(title, text) {
  const t = { title, originalText: text || title };
  t.dedup = dedupFeatures(title); t.facts = extractNewsFacts(t); return t;
}
const oldSanction = histEntry("新闻触发：Binance restricts KuCoin transactions following EU sanctions",
  "Binance restricts KuCoin transactions following EU sanctions", 3);
check("7天内同事件无新事实拦截", (() => {
  const m = classifyHistoryMatch(curItem("金十快讯：币安因欧盟制裁限制KuCoin交易",
    "币安因欧盟制裁限制KuCoin交易"), oldSanction, NOW);
  return m.dup && !m.followUp;
})(), true);
check("同事件新金额进展放行", (() => {
  const m = classifyHistoryMatch(curItem("新闻触发：Binance freezes $200 million linked to EU sanctions on KuCoin",
    "Binance freezes $200 million linked to EU sanctions, latest update on KuCoin restrictions"), oldSanction, NOW);
  return m.dup && m.followUp && m.progress.length > 0;
})(), true);
check("同事件恢复交易进展放行", (() => {
  const m = classifyHistoryMatch(curItem("新闻触发：Binance resumes KuCoin transactions after EU sanctions review",
    "Binance resumes KuCoin transactions after EU sanctions review, latest update"), oldSanction, NOW);
  return m.dup && m.followUp;
})(), true);
check("不同事件不误拦", classifyHistoryMatch(curItem("新闻触发：BlackRock Bitcoin ETF inflow $500 million",
  "BlackRock Bitcoin ETF inflow $500 million"), oldSanction, NOW).dup === false, true);

// Gemini 输出校验：新数字/新实体/缺骨架/喊单都回退模板
const geminiSource = "金十快讯：日本央行加息至1.5%。BTC现价46490，24小时-1.19%，费率年化11%。2024年7月日经跌12.4%。";
const geminiGood = "日本央行把利率加到1.5%，这不是小事。\n\n2024年7月那次加息后，日经单日跌了12.4%，套息资金集体平仓，便宜钱一变贵，拥挤仓位先被打。\n\n这次本质还是一样：借日元套利的成本在抬升，风险资产冲高容易被砸，资金先算成本，再谈情绪。\n\n这很可能预示着，短线资金会先交易套息撤退，BTC方向要等价格和量能确认，不能只看标题。\n\n数据上BTC现价46490，24小时-1.19%，费率年化11%，价格还没给出强势确认。\n\n我先等回踩，不追。跌破区间下沿收不回就降预期，站稳再谈延续。个人观点，仓位自己管。$BTC #加密货币 #合约";
check("Gemini校验:合格稿通过", validateGeminiDraft(geminiGood, { type: "news" }, geminiSource).ok, true);
check("Gemini校验:编造新数字拦截", validateGeminiDraft(geminiGood.replace("46490", "99999"), { type: "news" }, geminiSource).ok, false);
check("Gemini校验:编造新实体拦截", validateGeminiDraft(geminiGood.replace("日本央行", "币安"), { type: "news" }, geminiSource).ok, false);
check("Gemini校验:缺预示骨架拦截", validateGeminiDraft(geminiGood.replace("这很可能预示着", "接下来"), { type: "news" }, geminiSource).ok, false);
check("Gemini校验:喊单拦截", validateGeminiDraft(geminiGood + "必涨。", { type: "news" }, geminiSource).ok, false);

// Gemini prompt：只给事实清单+规则原创表达，不给完整模板草稿复述
const geminiPromptText = geminiPrompt({
  type: "news", coin: "BTC", title: "日本央行12月18日加息至1.5%",
  why: "影响日元套息交易", headlineZh: "日本央行加息至1.5%",
  verifiedFacts: ["日本央行12月18日把政策利率从1.25%上调到1.5%，表决结果7比2。"],
  draft: "模板草稿哨兵句，不应出现在 prompt 里。",
}, { BTC: { px: 46490, chg24: -1.19, fundingApr: 11 } }, Date.UTC(2026, 11, 20, 7, 0));
check("Gemini prompt:不含模板草稿", !geminiPromptText.includes("模板草稿哨兵句") && !geminiPromptText.includes("templateDraft"), true);
check("Gemini prompt:含已核实事实清单", geminiPromptText.includes("verifiedFacts") && geminiPromptText.includes("1.25%上调到1.5%"), true);
check("Gemini prompt:含六步骨架与标签封顶", geminiPromptText.includes("这很可能预示着") && geminiPromptText.includes("标签总数最多 4 个"), true);
check("Gemini prompt:含蒸蚌IP人设", geminiPromptText.includes("蒸蚌") && geminiPromptText.includes("棒棒哒") && geminiPromptText.includes("绝不每篇硬塞") && geminiPromptText.includes("不能脱离清单"), true);

// 相关性门：国内宏观预测不得硬扯美国降息/BTC（2026-12-20 社科院GDP误推）
check("相关性:社科院GDP预测弱相关", assessNewsRelevance(
  "社科院预计明年GDP增速4.5%到4.6%，通胀保持温和，降息空间仍存",
  "社科院：明年GDP增速预计4.5%到4.6%").weakDomestic, true);
check("金十不触发:社科院GDP蹭通胀降息", jin10Match(
  "【社科院：明年GDP增速预计4.5%到4.6%】基准预测下通胀温和，降息空间仍存，宏观预期改善"), false);
check("拦截:国内GDP预测降级不推", verifyNewsItem(newsItem({
  source: "金十快讯", title: "社科院：明年GDP增速预计4.5%到4.6%",
  text: "社科院给出明年GDP增速4.5%到4.6%基准预测，通胀温和，降息空间仍存",
  headline: "社科院明年GDP增速预测4.5%到4.6%", url: null, flashId: "999" }), NOW).hard
  .some((x) => x.includes("相关性弱")), true);
check("放行:美国CPI强相关", verifyNewsItem(newsItem({
  source: "金十快讯", title: "美国CPI同比上涨3.1%，高于预期",
  headline: "美国CPI同比上涨3.1%", url: null, flashId: "998" }), NOW).hard.length === 0, true);
check("放行:中国加密监管直接相关", verifyNewsItem(newsItem({
  source: "金十快讯", title: "中国出台加密货币监管新规，比特币交易受限",
  headline: "中国加密货币监管新规", url: null, flashId: "997" }), NOW).hard.length === 0, true);
check("传导链:GDP推导降息预期拦截", !!unsupportedTransmission(
  "宏观预期一变，降息预期升温，通胀路径被打底", "社科院明年GDP增速4.5%到4.6%"), true);
check("传导链:美联储锚点放行", !unsupportedTransmission(
  "降息预期升温", "美联储鲍威尔暗示降息"), true);
check("Gemini校验:硬扯降息路径拦截", validateGeminiDraft(
  geminiGood.replace("套息资金集体平仓", "降息预期升温、通胀路径明朗，套息资金集体平仓"),
  { type: "news" }, "社科院明年GDP增速4.5%到4.6%，BTC现价46490，24小时-1.19%，费率年化11%，2024年7月日经跌12.4%，日本央行利率1.5%").ok, false);
check("Gemini prompt:含传导链相关性规则", geminiPromptText.includes("传导链必须成立") &&
  geminiPromptText.includes("不得推导美国降息"), true);


// 币安新规：日期/预期/概率必须说明，日程预览不得写成刚放出
const pceSource = "下周看点：11月PCE与三季度GDP终值将于12月23日公布，核心PCE预期环比0.2%，美联储1月加息概率85%。BTC现价46376，24小时-1.31%，费率年化2.94%。";
const pceGood = "12月23日公布11月PCE和三季度GDP终值，核心PCE预期环比0.2%，1月加息概率已经到85%，圣诞周流动性薄，数据一偏，盘面容易放大波动。\n\n以往加息预期升温时，风险资产通常先被砸，美元和美债收益率先动，加密这种高贝塔资产往往跌得更急。\n\n本质就一条，美联储政策拧着美元流动性的水龙头，水一紧，最怕冷的是高波动资产。\n\n这很可能预示着，资金会先收手观望，等12月23日数据落地再定方向。\n\n看眼$BTC现价46376，24小时-1.31%，资金费率年化2.94%，多头不算拥挤但情绪发紧。\n\n我不追、等确认。个人观点，仓位自己管。$BTC #美联储 #宏观";
check("币安新规:日期预期概率齐全通过", validateGeminiDraft(pceGood, { type: "news" }, pceSource).ok, true);
check("币安新规:日程预览写成刚放出拦截", validateGeminiDraft(pceGood.replace("12月23日公布", "傍晚刚放出的消息，12月23日公布"), { type: "news" }, pceSource).ok, false);
check("币安新规:缺公布日期拦截", validateGeminiDraft(pceGood.replaceAll("12月23日", "下周三"), { type: "news" }, pceSource).ok, false);
check("币安新规:缺预期值拦截", validateGeminiDraft(pceGood.replace("核心PCE预期环比0.2%，", ""), { type: "news" }, pceSource).ok, false);
check("币安新规:缺概率拦截", validateGeminiDraft(pceGood.replace("1月加息概率已经到85%，", ""), { type: "news" }, pceSource).ok, false);
check("币安新规:费率未标年化拦截", validateGeminiDraft(pceGood.replace("资金费率年化2.94%", "资金费率2.94%"), { type: "news" }, pceSource).ok, false);
check("币安新规:prompt含日期数据规则", geminiPromptText.includes("消息日期与具体数据必须说明") && geminiPromptText.includes("日程预览"), true);

console.log(fail ? "\n" + fail + " 个用例失败" : "\n全部用例通过");
process.exit(fail ? 1 : 0);

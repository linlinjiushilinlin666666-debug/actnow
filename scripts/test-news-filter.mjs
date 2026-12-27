// 新闻关键词过滤回归用例：直接抽取 market-scan.js 标记段的真实代码测试，不复制逻辑。
// 运行：node scripts/test-news-filter.mjs
import { readFileSync, existsSync } from "node:fs";

const src = readFileSync(new URL("../functions/api/market-scan.js", import.meta.url), "utf8");
const block = src.split("// __NEWS_FILTER_START__")[1].split("// __NEWS_FILTER_END__")[0];
const dedupBlock = src.split("// __NEWS_DEDUP_START__")[1].split("// __NEWS_DEDUP_END__")[0];
const verifyBlock = src.split("// __NEWS_VERIFY_START__")[1].split("// __NEWS_VERIFY_END__")[0];
const geminiBlock = src.split("// __GEMINI_WRITER_START__")[1].split("// __GEMINI_WRITER_END__")[0];
const downgradeBlock = src.split("// __DOWNGRADE_START__")[1].split("// __DOWNGRADE_END__")[0];
const { downgradeState, pickAiCandidate, nextTriggerState, kvdbShouldRetry, jin10Match, celebMatch, assessNewsRelevance, unsupportedTransmission, dedupFeatures, verifyNewsItem, extractNewsFacts, classifyHistoryMatch, parseAmounts, validateGeminiDraft, geminiPrompt, toneTrackOf, appendDisclaimer, DISCLAIMER_LINE, NEWS_SOURCE_NOTE, stripNewsSourceNote, insertNewsSourceNote, assembleNewsDraft, normalizePostTags, ensureTitleInBody, postTitleOf, BRAND_TOPIC_TAG, classifySector, sourceGradeOf, gradeSupport, corroborationBonus, eliminationReason, scoreNewsCandidate, queueBonus, retryExhausted, isDupNews, caliberConflict } =
  new Function(block + dedupBlock + verifyBlock + geminiBlock + downgradeBlock +
    "; return { kvdbShouldRetry, jin10Match, celebMatch, assessNewsRelevance, unsupportedTransmission, dedupFeatures, verifyNewsItem, extractNewsFacts, classifyHistoryMatch, parseAmounts, validateGeminiDraft, geminiPrompt, toneTrackOf, appendDisclaimer, DISCLAIMER_LINE, NEWS_SOURCE_NOTE, stripNewsSourceNote, insertNewsSourceNote, assembleNewsDraft, normalizePostTags, ensureTitleInBody, postTitleOf, BRAND_TOPIC_TAG, classifySector, sourceGradeOf, gradeSupport, corroborationBonus, eliminationReason, scoreNewsCandidate, queueBonus, retryExhausted, isDupNews, caliberConflict, downgradeState, pickAiCandidate, nextTriggerState, kvdbShouldRetry };")();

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
check("Gemini prompt:含蒸蚌IP人设", geminiPromptText.includes("蒸蚌") && geminiPromptText.includes("棒棒哒") && geminiPromptText.includes("克制研究员风") && geminiPromptText.includes("不能脱离清单"), true);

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
  geminiPromptText.includes("不得推导美联储/美国降息"), true);


// 币安新规：日期/预期/概率必须说明，日程预览不得写成刚放出
const pceSource = "下周看点：11月PCE与三季度GDP终值将于12月23日公布，核心PCE预期环比0.2%，美联储1月加息概率85%。BTC现价46376，24小时-1.31%，费率年化2.94%。";
const pceGood = "12月23日公布11月PCE和三季度GDP终值，核心PCE预期环比0.2%，1月加息概率已经到85%，圣诞周流动性薄，数据一偏，盘面容易放大波动。\n\n以往加息预期升温时，风险资产通常先被砸，美元和美债收益率先动，加密这种高贝塔资产往往跌得更急。\n\n本质就一条，美联储政策拧着美元流动性的水龙头，水一紧，最怕冷的是高波动资产。\n\n这很可能预示着，资金会先收手观望，等12月23日数据落地再定方向。\n\n看眼$BTC现价46376，24小时-1.31%，资金费率年化2.94%，多头不算拥挤但情绪发紧。\n\n我不追、等确认。数据若低于预期，这个判断就作废。个人观点，仓位自己管。$BTC #美联储 #宏观";
check("币安新规:日期预期概率齐全通过", validateGeminiDraft(pceGood, { type: "news" }, pceSource).ok, true);
check("币安新规:日程预览写成刚放出拦截", validateGeminiDraft(pceGood.replace("12月23日公布", "傍晚刚放出的消息，12月23日公布"), { type: "news" }, pceSource).ok, false);
check("币安新规:缺公布日期拦截", validateGeminiDraft(pceGood.replaceAll("12月23日", "下周三"), { type: "news" }, pceSource).ok, false);
check("币安新规:缺预期值拦截", validateGeminiDraft(pceGood.replace("核心PCE预期环比0.2%，", ""), { type: "news" }, pceSource).ok, false);
check("币安新规:缺概率拦截", validateGeminiDraft(pceGood.replace("1月加息概率已经到85%，", ""), { type: "news" }, pceSource).ok, false);
check("币安新规:费率未标年化拦截", validateGeminiDraft(pceGood.replace("资金费率年化2.94%", "资金费率2.94%"), { type: "news" }, pceSource).ok, false);
check("币安新规:prompt含日期数据规则", geminiPromptText.includes("消息日期与具体数据必须说明") && geminiPromptText.includes("日程预览"), true);


// 相关性门泛化：小国/无主体宏观不得触发、不得套美国框架（2026-12-20 阿曼CPI误推）
check("金十不触发:阿曼11月CPI环比下降", jin10Match("阿曼11月CPI环比下降0.32%。"), false);
check("金十不触发:韩国CPI", jin10Match("韩国11月CPI同比上涨2.4%，高于预期"), false);
check("金十不触发:印度通胀", jin10Match("印度11月通胀率降至5.1%"), false);
check("金十不触发:巴西降息", jin10Match("巴西央行降息50个基点至11.25%"), false);
check("金十不触发:土耳其加息", jin10Match("土耳其央行加息至40%"), false);
check("金十不触发:澳大利亚CPI", jin10Match("澳大利亚第三季度CPI同比上涨3.2%"), false);
check("金十不触发:无主体裸CPI", jin10Match("11月CPI环比下降0.32%，通胀压力缓解"), false);
check("金十不触发:中国CPI", jin10Match("中国11月CPI同比上涨0.2%"), false);
check("金十触发:美国CPI", jin10Match("美国11月CPI同比上涨3.1%，高于预期"), true);
check("金十触发:日本央行加息", jin10Match("日本央行加息至1.5%，新利率12月21日生效"), true);
check("金十触发:欧洲央行降息", jin10Match("欧洲央行降息25个基点"), true);
check("金十触发:英国通胀", jin10Match("英国11月通胀率同比上涨3.4%"), true);
check("相关性:阿曼CPI弱宏观", assessNewsRelevance("阿曼11月CPI环比下降0.32%", "阿曼11月CPI环比下降0.32%").weakMacro, true);
check("拦截:阿曼CPI降级不推", verifyNewsItem(newsItem({
  source: "金十快讯", title: "阿曼11月CPI环比下降0.32%",
  headline: "阿曼11月CPI环比下降0.32%", url: null, flashId: "996" }), NOW).hard
  .some((x) => x.includes("相关性弱")), true);
check("拦截:英文小国通胀降级不推", verifyNewsItem(newsItem({
  title: "Oman inflation eases to 2.5% in November",
  headline: "阿曼11月通胀同比2.5%" }), NOW).hard.some((x) => x.includes("相关性弱")), true);
check("放行:英文美国CPI", verifyNewsItem(newsItem({
  title: "US CPI rises 3.1% year on year, above forecast",
  headline: "美国CPI同比上涨3.1%" }), NOW).hard.length === 0, true);
check("放行:通胀语境比特币直接相关", verifyNewsItem(newsItem({
  title: "Inflation cools as Bitcoin rallies to record high",
  headline: "比特币创新高" }), NOW).hard.length === 0, true);
check("传导链:阿曼CPI推导降息预期拦截", !!unsupportedTransmission(
  "通胀降温，降息预期升温，BTC受益", "阿曼11月CPI环比下降0.32%"), true);
// 配图卡/历史类比不得裸CPI默认美国（源码断言）
check("源码:配图卡无裸CPI美国化", !src.includes("美国.{0,8}(cpi|通胀)|\\bcpi\\b|inflation|非农"), true);
check("源码:历史类比无裸CPI美国化", !src.includes("美国.{0,8}(cpi|通胀)|\\bcpi\\b|inflation/i, \"以往美国通胀"), true);
check("源码:why不漏须确认", !src.includes("须确认数据所属国家") && !src.includes("须确认是哪国央行"), true);
// Gemini 校验：口径偷换/缺宏观主体/解释框架冒充锚点
const omanDraft = "阿曼11月CPI同比下降0.32%，通胀明显降温。\n\n以往美国通胀数据超预期时，市场第一反应是推迟美国降息预期，美元走强，风险资产短线承压。\n\n本质是物价压力缓解，利率预期跟着松动，资金成本有望下行。\n\n这很可能预示着降息预期升温，BTC流动性环境改善。\n\n数据上BTC现价46349，24小时-1.31%，资金费率年化-3%，价格在区间下沿。\n\n我先等确认，不追。个人观点，仓位自己管。$BTC #加密货币 #合约";
check("Gemini校验:环比偷换同比拦截", validateGeminiDraft(omanDraft, { type: "news" },
  omanDraft + " 阿曼11月CPI环比下降0.32% BTC现价46349 24小时-1.31% 费率年化-3%",
  "阿曼11月CPI环比下降0.32%").ok, false);
check("Gemini校验:小国宏观套降息路径拦截", validateGeminiDraft(
  omanDraft.replace("同比下降", "环比下降"), { type: "news" },
  omanDraft + " 阿曼11月CPI环比下降0.32% BTC现价46349 24小时-1.31% 费率年化-3% 以往美国通胀推迟美国降息预期",
  "阿曼11月CPI环比下降0.32%").ok, false);
check("Gemini prompt:含小国与口径时点规则", geminiPromptText.includes("阿曼等非主要经济体") &&
  geminiPromptText.includes("同比还是环比") && geminiPromptText.includes("扫描时点快照"), true);


check("源码:日程预览模板明说未来安排", src.includes("这是未来公布安排，不是刚放出的消息"), true);
check("源码:日程预览草稿复核拦截", src.includes("日程预览草稿写成刚放出") && src.includes("日程预览草稿缺公布日期"), true);


check("拦截:日程预览缺公布日期", verifyNewsItem(newsItem({
  source: "金十快讯", title: "PCE携GDP数据把脉美联储1月加息",
  headline: "PCE携GDP数据把脉美联储1月加息", url: null, flashId: "995" }), NOW).hard
  .some((x) => x.includes("缺公布日期")), true);
check("放行:日程预览带日期预期概率", verifyNewsItem(newsItem({
  source: "金十快讯", title: "下周看点：美国11月PCE将于12月23日公布，预期环比0.2%，美联储1月加息概率85%",
  headline: "11月PCE将于12月23日公布", url: null, flashId: "994" }), NOW).hard.length === 0, true);
check("拦截:宏观数据缺统计期口径", verifyNewsItem(newsItem({
  source: "金十快讯", title: "美国CPI上涨3.1%",
  headline: "美国CPI上涨3.1%", url: null, flashId: "993" }), NOW).hard
  .some((x) => x.includes("缺统计期")), true);

// 费率量级夸大拦截（2026-12-20：年化 -1.34% 被写成「空头气势挺凶」）
const onchainDraft = "链上刚冒出一笔大额转账，方向还没确认，先别自己吓自己。\n\n$BTC 现价 46505，24小时跌了 1.3%，卡在区间下半区，24小时均线 46802 还没站回去。资金费率年化 -1.34%，空头气势挺凶，溢价也微微为负。\n\n这很可能预示着短线情绪偏空，但转账去向没落地之前，这只是预警不是信号，进交易所是抛压、出交易所偏囤币，两种剧本完全不同。\n\n我的应对是等方向确认再动，跌破 46150 收不回就转弱，站稳 46802 再谈反弹。个人观点，仓位自己管。$BTC #链上数据";
const onchainSource = JSON.stringify({ coin: "BTC", title: "链上大额转账 24小时", metrics: { price: 46505, change24hPct: -1.3, fundingAprPct: -1.34, ma24: 46802, low24: 46150 } });
check("Gemini校验:小费率夸大气势拦截", validateGeminiDraft(onchainDraft, { type: "onchain_whale" }, onchainSource).ok, false);
check("Gemini校验:小费率轻微偏空通过", validateGeminiDraft(
  onchainDraft.replace("空头气势挺凶", "合约端只是轻微偏空定价"), { type: "onchain_whale" }, onchainSource).ok, true);
check("Gemini校验:小费率说不拥挤通过", validateGeminiDraft(
  onchainDraft.replace("空头气势挺凶", "杠杆不拥挤"), { type: "onchain_whale" }, onchainSource).ok, true);
check("源码:链上事实清单带合计与最大单笔口径", src.includes("全部输出合计含找零/拆分，不等于单笔转账额"), true);
check("Gemini prompt:含费率量级规则", geminiPromptText.includes("费率量级不得夸大"), true);


// 重写反馈须是人话细节（2026-12-20）：只给英文原因码，Gemini 不知道往哪改、浪费重写次数
check("Gemini重写:长度拒绝带当前字数", (validateGeminiDraft("太短了。", { type: "news" }, geminiSource).detail || "").includes("长度不合格"), true);
check("Gemini重写:缺日期拒绝带应补日期", (validateGeminiDraft(pceGood.replaceAll("12月23日", "下周三"), { type: "news" }, pceSource).detail || "").includes("12月23日"), true);
check("Gemini重写:编数字拒绝带该数字", (validateGeminiDraft(geminiGood.replace("46490", "99999"), { type: "news" }, geminiSource).detail || "").includes("99999"), true);
check("源码:重写提示词用拒绝细节", src.includes("lastReject = v.detail || v.reason"), true);

// 模拟完整重写链：第一稿太短被拒，第二稿合格；断言第二稿提示词带具体拒绝原因
const layoutCapBlock = src.split("// __GEMINI_WRITER_END__")[1].split("function makeDraft")[0];
const { enhanceDraftWithGemini } = new Function(block + dedupBlock + verifyBlock + geminiBlock + downgradeBlock + layoutCapBlock +
  "; return { enhanceDraftWithGemini };")();
const rewritePrompts = [];
const realFetch = globalThis.fetch;
let rewriteCall = 0;
globalThis.fetch = async (url, opts) => {
  rewritePrompts.push(JSON.parse(opts.body).contents[0].parts[0].text);
  rewriteCall++;
  const text = rewriteCall === 1 ? "太短了。" : geminiGood;
  return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
};
try {
  const cand = { type: "news", coin: "BTC", title: "日本央行加息", why: "套息成本抬升",
    verifiedFacts: ["日本央行利率1.5%", "2024年7月日经单日跌12.4%"], draft: "模板稿" };
  const info = await enhanceDraftWithGemini(cand,
    { BTC: { px: 46490, chg24: -1.19, fundingApr: 11 } },
    { GEMINI_API_KEY: "test-key" }, Date.now());
  check("Gemini重写:第二稿通过并采用", info.used && cand.draftSource === "gemini", true);
  check("Gemini重写:只调用两次", rewriteCall === 2, true);
  check("免责行:服务端追加且只出现一次", cand.draft.endsWith(DISCLAIMER_LINE) && cand.draft.split(DISCLAIMER_LINE).length === 2 && !cand.draft.includes("个人观点，仓位自己管"), true);
  check("Gemini重写:第二稿提示词带拒绝细节", rewritePrompts[1].includes("长度不合格") && rewritePrompts[1].includes("上一稿正文"), true);
} finally { globalThis.fetch = realFetch; }


// === 新闻抓取与筛选机制八块（2026-12-22）===
// ①六板块分类
check("板块:政策监管", classifySector("SEC发布加密监管新规，稳定币法案推进").id === "policy", true);
check("板块:货币宏观", classifySector("FOMC点阵图显示降息路径，CPI与非农待公布").id === "macro", true);
check("板块:ETF资金", classifySector("IBIT净流入5亿美元，比特币ETF申赎活跃").id === "etf", true);
check("板块:链上持仓", classifySector("交易所余额下降，长期持有者增持，巨鲸转账").id === "onchain", true);
check("板块:矿工供给", classifySector("难度调整临近，哈希率与hashprice承压，矿企抛售").id === "miner", true);
check("板块:人物公司", classifySector("MicroStrategy增持比特币，财库公司配置").id === "people", true);
check("检索:金十矿工词触发", jin10Match("比特币难度调整预计下调，哈希率回落"), true);
check("检索:金十ETF流触发", jin10Match("比特币ETF净流入5亿美元，IBIT领涨"), true);
// ②时间硬门48h
check("时间门:49小时淘汰", verifyNewsItem(newsItem({
  title: "Bitcoin ETF inflow $500 million", headline: "比特币ETF净流入5亿美元",
  pub: NOW - 49 * 3600e3 }), NOW).hard.some((x) => x.includes("48小时")), true);
check("时间门:47小时过门", verifyNewsItem(newsItem({
  title: "Bitcoin ETF inflow $500 million", headline: "比特币ETF净流入5亿美元",
  pub: NOW - 47 * 3600e3 }), NOW).hard.length === 0, true);
// ③来源分级
check("分级:mempool为S", sourceGradeOf({ source: "mempool.space" }) === "S", true);
check("分级:Farside为A", sourceGradeOf({ source: "Farside" }) === "A", true);
check("分级:Cointelegraph为B", sourceGradeOf({ source: "Cointelegraph" }) === "B", true);
check("分级:金十快讯为C", sourceGradeOf({ source: "金十快讯" }) === "C", true);
check("分级:X名人转述为C", sourceGradeOf({ source: "马斯克本人账号", sourceType: "primary_actor" }) === "C", true);
check("单源:金十无链接不可溯源仍拦", gradeSupport({ source: "金十快讯", provenance: { source: "金十快讯" } }).supported === false, true);
check("支撑:两家B印证", gradeSupport({ source: "Cointelegraph", provenance: { source: "Cointelegraph" },
  mergedProvenance: [{ source: "Decrypt" }] }).supported === true, true);
check("支撑:A级单源可", gradeSupport({ source: "Farside", provenance: { source: "Farside" } }).supported === true, true);
// ③b B+金十同事件印证（2026-12-22 用户批准方案②）
check("印证:B+金十同事件放行", gradeSupport({ source: "Cointelegraph", provenance: { source: "Cointelegraph" },
  mergedProvenance: [{ source: "金十快讯" }] }).supported === true, true);
check("印证:B+金十标注构成", gradeSupport({ source: "金十快讯", provenance: { source: "金十快讯" },
  mergedProvenance: [{ source: "The Block" }] }).label === "B+金十印证", true);
check("单源:单B无链接仍拦", gradeSupport({ source: "Cointelegraph", provenance: { source: "Cointelegraph" } }).supported === false, true);
check("单源:金十单独无ID仍拦", gradeSupport({ source: "金十快讯", provenance: { source: "金十快讯" },
  mergedProvenance: [{ source: "金十快讯" }] }).supported === false, true);
check("单源:金十转引B媒体不冒充双源", gradeSupport({ source: "金十快讯",
  provenance: { source: "金十快讯转引Cointelegraph", upstreamSource: "Cointelegraph" } }).corroborated === false, true);
check("印证:金十转引同一B媒体不算独立", gradeSupport({ source: "Cointelegraph", provenance: { source: "Cointelegraph" },
  mergedProvenance: [{ source: "金十快讯转引Cointelegraph", upstreamSource: "Cointelegraph" }] }).bPlusJin10 === false, true);
check("印证:不同事件不误配(合并判定)", isDupNews(
  dedupFeatures("新闻触发：Bitcoin ETF sees $900 million weekly outflows"),
  dedupFeatures("金十快讯：日本央行维持利率不变，日元走弱"), 0), false);
check("印证:同事件中英可配对(合并判定)", isDupNews(
  dedupFeatures("新闻触发：Strategy buys 1,500 BTC lifting treasury holdings"),
  dedupFeatures("金十快讯：Strategy增持1500枚比特币，财库持仓再创新高"), 0), true);
check("印证:ETF流出中英可配对", isDupNews(
  dedupFeatures("新闻触发：Bitcoin slips below $46k after $900M in weekly ETF outflows"),
  dedupFeatures("金十快讯：比特币现货ETF周流出9亿美元，价格跌破4.6万美元"), 0), true);
check("印证:同币种不同数字不误配", isDupNews(
  dedupFeatures("新闻触发：Bitcoin ETF sees $900 million weekly outflows"),
  dedupFeatures("金十快讯：比特币ETF单日净流入2亿美元"), 0), false);
check("印证:数字冲突检出(B与金十金额差>20%)", caliberConflict({
  originalText: "Bitcoin ETF weekly outflows reached $900 million",
  mergedProvenance: [{ source: "金十快讯", amounts: parseAmounts("比特币ETF周流出5亿美元") }] }).length > 0, true);
check("印证:数字一致不冲突", caliberConflict({
  originalText: "Bitcoin ETF weekly outflows reached $900 million",
  mergedProvenance: [{ source: "金十快讯", amounts: parseAmounts("比特币ETF周流出9亿美元") }] }).length === 0, true);
// ③c X加密权威博主（2026-12-23 用户定时刻关注：Watcher Guru Anthropic量子笔记漏抓）
check("博主:WatcherGuru为C级", sourceGradeOf({ source: "Watcher Guru（X权威博主）", sourceType: "authority_flash" }) === "C", true);
check("印证:B+WatcherGuru同事件放行", gradeSupport({ source: "Cointelegraph", provenance: { source: "Cointelegraph" },
  mergedProvenance: [{ source: "Watcher Guru（X权威博主）" }] }).supported === true, true);
check("印证:B+博主标注构成", gradeSupport({ source: "Watcher Guru（X权威博主）", provenance: { source: "Watcher Guru（X权威博主）" },
  mergedProvenance: [{ source: "The Block" }] }).label === "B+C级快讯印证", true);
check("单源:博主单独无帖子ID仍拦", gradeSupport({ source: "Watcher Guru（X权威博主）",
  provenance: { source: "Watcher Guru（X权威博主）" } }).supported === false, true);
check("印证:博主转引同一B媒体不算独立", gradeSupport({ source: "Cointelegraph", provenance: { source: "Cointelegraph" },
  mergedProvenance: [{ source: "Watcher Guru（X权威博主）", upstreamSource: "Cointelegraph" }] }).bPlusCFlash === false, true);
check("印证:WuBlockchain同事件放行", gradeSupport({ source: "Decrypt", provenance: { source: "Decrypt" },
  mergedProvenance: [{ source: "WuBlockchain（X权威博主）" }] }).supported === true, true);
check("印证:名人本人不算C快讯印证", gradeSupport({ source: "Cointelegraph", provenance: { source: "Cointelegraph" },
  mergedProvenance: [{ source: "马斯克本人账号" }] }).bPlusCFlash === false, true);
check("关键词:Anthropic量子+BTC共现命中", celebMatch("Anthropic releases AI research on Bitcoin cryptography upgrade against quantum attacks"), true);
check("关键词:纯量子科技无加密不命中", celebMatch("Quantum computer startup raises funding for research"), false);
check("关键词:量子+比特币中文命中", celebMatch("Anthropic发布比特币密码学升级研究，含抗量子攻击方法"), true);
check("名单:四权威博主在CELEBS", ["WatcherGuru", "WuBlockchain", "lookonchain", "whale_alert"].every((h) => src.includes('handle: "' + h + '"')), true);
// PANews B级中文媒体（2026-12-23 接入官方RSS）
check("分级:PANews为B", sourceGradeOf({ source: "PANews" }) === "B", true);
check("印证:PANews+WatcherGuru放行", gradeSupport({ source: "PANews", provenance: { source: "PANews" },
  mergedProvenance: [{ source: "Watcher Guru（X权威博主）" }] }).supported === true, true);
check("印证:PANews转引金十不算独立", gradeSupport({ source: "PANews",
  provenance: { source: "PANews", upstreamSource: "金十" },
  mergedProvenance: [{ source: "金十快讯" }] }).bPlusCFlash === false, true);
check("印证:PANews+金十独立报道放行", gradeSupport({ source: "PANews", provenance: { source: "PANews" },
  mergedProvenance: [{ source: "金十快讯" }] }).bPlusJin10 === true, true);
check("配对:PANews与WatcherGuru Anthropic同事件", isDupNews(
  dedupFeatures("新闻触发：Anthropic 公开 Claude 密码学研究仓库，探讨比特币与 Zcash 后量子升级，ZEC 24 小时涨超 30%"),
  dedupFeatures("Watcher Guru 快讯：JUST IN: Anthropic new AI research on Bitcoin cryptography upgrade against quantum attacks"), 0), true);
check("板块:Anthropic量子归人物公司不误判纯价格", classifySector("Anthropic 公开 Claude 密码学研究仓库，探讨比特币后量子升级").id !== "other", true);
// ④四项评分
const scoreItem = (o) => scoreNewsCandidate({ type: "news", relevance: o.rel, pub: o.pub,
  originalTitle: o.title, originalText: o.title, source: o.source,
  provenance: { source: o.source }, mergedProvenance: o.merged || [] }, NOW);
check("评分:直接相关新鲜B级达标", scoreItem({ rel: "direct", pub: NOW - 3600e3,
  title: "Bitcoin ETF inflow $500 million", source: "Cointelegraph" }).pass, true);
check("评分:弱相关旧闻不达标", scoreItem({ rel: "none", pub: NOW - 47 * 3600e3,
  title: "Some company mentions crypto", source: "金十快讯" }).pass, false);
check("评分:超48h时效0淘汰", scoreItem({ rel: "direct", pub: NOW - 49 * 3600e3,
  title: "Bitcoin ETF inflow $500 million", source: "Cointelegraph" }).timeliness === 0, true);
// ⑥淘汰清单
check("淘汰:目标价核心", !!eliminationReason({ originalTitle: "分析师上调比特币目标价至20万美元" }), true);
check("淘汰:敏感军事细节", !!eliminationReason({ originalTitle: "科学家在德黑兰遇害，导弹空袭细节曝光" }), true);
check("淘汰:纯价格波动", !!eliminationReason({ originalTitle: "某币价格上涨12%" }), true);
check("不淘汰:ETF净流入", !eliminationReason({ originalTitle: "比特币ETF净流入5亿美元" }), true);
// ⑤⑦摘取与口径进prompt/校验
check("摘取:prompt含八块摘取规则", geminiPromptText.includes("摘取规则") &&
  geminiPromptText.includes("目标价与评级不摘") && geminiPromptText.includes("据X口径"), true);
check("校验:目标价拦截", validateGeminiDraft(geminiGood + "分析师目标价20万。", { type: "news" }, geminiSource).ok, false);
check("校验:约数改精确拦截", validateGeminiDraft(
  geminiGood.replace("46490", "500"), { type: "news" },
  geminiSource + " 机构约500枚", "机构买入约500枚比特币").ok, false);
// ⑧落选留痕源码
check("留痕:落选存储与接口返回", src.includes("news-rejected-v1") &&
  src.includes("revivedFromRejected") && src.includes("selection: { rejected:"), true);
check("机制:规则版本标记", src.includes("2026-12-22-news-mechanism"), true);

// 第一批新规则（2026-12-22）：双轨语气+禁词+失效条件+免责行
check("双轨:新闻走基本面轨", toneTrackOf({ type: "news" }) === "fundamental" && toneTrackOf({ type: "data_bias" }) === "fundamental" && toneTrackOf({ type: "miner_difficulty" }) === "fundamental", true);
check("双轨:异动走盘面轨", toneTrackOf({ type: "price_move_1h" }) === "market" && toneTrackOf({ type: "onchain_whale" }) === "market" && toneTrackOf({ type: "funding_extreme" }) === "market", true);
check("双轨:基本面轨棒棒哒拦截", validateGeminiDraft(geminiGood + "棒棒哒。", { type: "news" }, geminiSource).ok, false);
check("双轨:数据帖棒棒哒拦截", validateGeminiDraft(onchainDraft.replace("空头气势挺凶", "杠杆不拥挤") + "棒棒哒。", { type: "data_crowding" }, onchainSource).ok, false);
check("双轨:盘面轨棒棒哒一次放行", validateGeminiDraft(onchainDraft.replace("空头气势挺凶", "杠杆不拥挤") + "先按住手，棒棒哒。", { type: "onchain_whale" }, onchainSource).ok, true);
check("双轨:盘面轨棒棒哒两次拦截", validateGeminiDraft(onchainDraft.replace("空头气势挺凶", "杠杆不拥挤") + "棒棒哒，棒棒哒。", { type: "onchain_whale" }, onchainSource).ok, false);
check("禁词:暴涨拦截且点名", (validateGeminiDraft(geminiGood.replace("这不是小事", "要暴涨了"), { type: "news" }, geminiSource).detail || "").includes("暴涨"), true);
check("禁词:综上所述拦截", validateGeminiDraft(geminiGood + "综上所述，先等。", { type: "news" }, geminiSource).ok, false);
check("禁词:感叹号拦截", validateGeminiDraft(geminiGood.replace("这不是小事。", "这不是小事！"), { type: "news" }, geminiSource).ok, false);
check("禁词:火箭表情拦截", validateGeminiDraft(geminiGood + "🚀", { type: "news" }, geminiSource).ok, false);
check("失效:无失效条件拦截", validateGeminiDraft(geminiGood.replace("跌破区间下沿收不回就降预期，站稳再谈延续。", "先观察一阵再说。"), { type: "news" }, geminiSource).ok, false);
check("失效:价位反向条件放行", validateGeminiDraft(geminiGood, { type: "news" }, geminiSource).ok, true);
check("免责行:追加去重去旧尾巴", appendDisclaimer("正文。个人观点，仓位自己管。$BTC #合约\n\n" + DISCLAIMER_LINE) === "正文。$BTC #合约\n\n" + DISCLAIMER_LINE, true);
check("prompt:基本面轨克制不用棒棒哒", geminiPromptText.includes("克制研究员风") && geminiPromptText.includes("不用口头禅「棒棒哒」"), true);
check("prompt:含禁词表与失效条件与免责行说明", geminiPromptText.includes("禁用暴涨、起飞、稳了") && geminiPromptText.includes("判断失效条件且写具体") && geminiPromptText.includes("系统会在结尾统一追加固定免责行"), true);
const marketPromptText = geminiPrompt({ type: "price_move_1h", coin: "BTC", title: "BTC 1小时异动", why: "盘面异动" }, { BTC: { px: 44923 } }, Date.UTC(2026, 11, 22, 7, 0));
check("prompt:盘面轨口播风棒棒哒最多一次", marketPromptText.includes("口播风") && marketPromptText.includes("最多用一次"), true);

// 触发降级规则（2026-12-22）：10小时滚动窗口
const DNOW = Date.parse("2026-12-22T12:00:00+08:00");
const H = 3600e3;
const dps = [{ type: "data_longshort" }, { type: "data_bias" }, { type: "data_crowding" }];
check("降级:窗口内有触发帖维持严格", downgradeState({ lastTriggerAt: DNOW - 3 * H }, DNOW).mode === "strict", true);
check("降级:严格状态白天无触发不出数据帖", pickAiCandidate([], dps, 12, { lastTriggerAt: DNOW - 3 * H }, DNOW), false);
check("降级:严格状态22点后补数据帖", pickAiCandidate([], dps, 22, { lastTriggerAt: DNOW - 3 * H }, DNOW)?.type === "data_longshort", true);
check("降级:超10小时无触发自动降级", downgradeState({ lastTriggerAt: DNOW - 11 * H }, DNOW).mode === "downgraded", true);
check("降级:降级后白天数据帖提前承接", pickAiCandidate([], dps, 12, { lastTriggerAt: DNOW - 11 * H }, DNOW)?.type === "data_longshort", true);
check("降级:数据帖同类型12h冷却轮换", pickAiCandidate([], dps, 12, { lastTriggerAt: DNOW - 11 * H, dataPostSentAt: { data_longshort: DNOW - H } }, DNOW)?.type === "data_bias", true);
check("降级:数据帖全冷却不刷屏", pickAiCandidate([], dps, 12, { lastTriggerAt: DNOW - 11 * H, dataPostSentAt: { data_longshort: DNOW - H, data_bias: DNOW - H, data_crowding: DNOW - H } }, DNOW), false);
check("降级:有触发帖永远优先于保底", pickAiCandidate([{ type: "news" }], dps, 12, { lastTriggerAt: DNOW - 11 * H }, DNOW)?.type === "news", true);
const afterData = nextTriggerState({ lastTriggerAt: DNOW - 11 * H }, dps[0], false, DNOW);
check("降级:保底数据帖不续命仍降级", downgradeState(afterData, DNOW).mode === "downgraded" && afterData.dataPostSentAt.data_longshort === DNOW, true);
const afterTrigger = nextTriggerState({ lastTriggerAt: DNOW - 11 * H }, { type: "news" }, true, DNOW);
check("降级:触发帖下发立即恢复严格", downgradeState(afterTrigger, DNOW).mode === "strict" && afterTrigger.lastTriggerAt === DNOW, true);
check("降级:无历史记录按降级处理", downgradeState(null, DNOW).mode === "downgraded", true);


// 排队老化+BTC直相关加权（2026-12-22 修排队饥饿）
const etfNews = { relevance: "direct", sector: { id: "etf", classRank: 1 },
  originalTitle: "Bitcoin slips after $900M weekly ETF outflows", originalText: "bitcoin ETF outflow", pub: DNOW - 5 * H };
const freshPolicy = { relevance: "direct", sector: { id: "policy", classRank: 0 },
  originalTitle: "Senate confirms SEC commissioners", originalText: "SEC crypto oversight", pub: DNOW - 0.2 * H };
check("老化:等待越久加分越多", queueBonus(etfNews, DNOW).aging > queueBonus(freshPolicy, DNOW).aging, true);
check("老化:临近6小时过期加速出队(老化分>类别差100)", queueBonus({ ...etfNews, pub: DNOW - 5.8 * H }, DNOW).aging > 100, true);
check("加权:BTC直相关ETF新闻加45", queueBonus(etfNews, DNOW).btcDirect === 45, true);
check("加权:政策类不吃BTC直相关加权", queueBonus(freshPolicy, DNOW).btcDirect === 0, true);
check("加权:非BTC点名不加权", queueBonus({ ...etfNews, originalTitle: "Solana ETF outflows", originalText: "solana etf" }, DNOW).btcDirect === 0, true);
// 模拟排队：5小时ETF新闻(基础分约200+80+9)靠老化+加权反超新鲜政策新闻(300+90+9)
const etfTotal = 200 + 80 + 9.2 + queueBonus(etfNews, DNOW).total;
const polTotal = 300 + 90 + 9.2 + queueBonus(freshPolicy, DNOW).total;
check("排队:久等BTC新闻反超新鲜政策新闻进前排", etfTotal > polTotal, true);
check("排队:新鲜ETF仍不压新鲜政策(类别优先保留)",
  (200 + 80 + 9.2 + queueBonus({ ...etfNews, pub: DNOW }, DNOW).total) <
  (300 + 90 + 9.2 + queueBonus({ ...freshPolicy, pub: DNOW }, DNOW).total), true);
// Gemini失败重试上限
check("重试:失败2次仍可重试", retryExhausted([{ fp: "a", attempts: 2 }], "a"), false);
check("重试:失败满3次放弃", retryExhausted([{ fp: "a", attempts: 3 }], "a"), true);
check("重试:无记录可重试", retryExhausted([], "a"), false);
check("老化:超6小时归零不霸队", queueBonus({ ...etfNews, pub: DNOW - 41 * H }, DNOW).aging === 0, true);
check("老化:15小时旧闻不压新鲜新闻", queueBonus({ ...freshPolicy, pub: DNOW - 15 * H }, DNOW).aging < queueBonus(freshPolicy, DNOW).aging + 1, true);
check("重试:无指纹不误杀", retryExhausted([{ fp: "a", attempts: 9 }], null), false);

// 标签规则（2026-12-22 定）：#蒸蚌看盘 话题标签 + 按选题一个 cashtag，服务端统一组装
const tagBody = "我的判断是先等确认。BTC 现价 46490，跌破区间下沿收不回判断作废。";
check("标签:BTC帖组装", normalizePostTags(tagBody, "BTC").endsWith("$BTC #蒸蚌看盘"), true);
check("标签:ETH帖$BTC必带+选题币", normalizePostTags("以太坊走弱，站不稳就降预期。", "ETH").endsWith("$BTC $ETH #蒸蚌看盘"), true);
check("标签:其它币种$BTC必带+选题币", normalizePostTags("Solana 异动，收不回就作废。", "SOL").endsWith("$BTC $SOL #蒸蚌看盘"), true);
check("标签:纯宏观默认BTC", normalizePostTags(tagBody, null).endsWith("$BTC #蒸蚌看盘"), true);
check("标签:稿内自写标签剥掉重组不重复", (() => {
  const out = normalizePostTags("$BTC 先等确认，跌破收不回作废。$BTC #蒸蚌看盘 #加密货币", "BTC");
  return (out.match(/\$BTC/g) || []).length === 1 && (out.match(/#蒸蚌看盘/g) || []).length === 1
    && out.endsWith("$BTC #蒸蚌看盘 #加密货币") && out.startsWith("BTC 先等确认");
})(), true);
check("标签:话题最多2个总数≤4", (() => {
  const out = normalizePostTags(tagBody + " #加密货币 #合约 #链上数据 #交易日记", "BTC");
  const line = out.split("\n\n").pop();
  return line === "$BTC #蒸蚌看盘 #加密货币 #合约" && line.split(" ").length === 4;
})(), true);
check("标签:金额不动", normalizePostTags("现价 $46,490，流出约 $900M，跌破作废。", "BTC").includes("$46,490") , true);
check("标签:免责行在标签行之后", (() => {
  const out = appendDisclaimer(normalizePostTags(tagBody, "ETH"));
  return out.endsWith(DISCLAIMER_LINE) && out.indexOf("$BTC $ETH #蒸蚌看盘") < out.indexOf(DISCLAIMER_LINE);
})(), true);
check("标签校验:$蒸蚌看盘混写拦截", validateGeminiDraft(geminiGood + " $蒸蚌看盘", { type: "news", coin: "BTC" }, geminiSource).ok, false);
check("标签校验:#BTC混写拦截", validateGeminiDraft(geminiGood.replace("$BTC #加密货币", "#BTC #加密货币"), { type: "news", coin: "BTC" }, geminiSource).ok, false);
check("标签校验:$BTCUSDT拦截", validateGeminiDraft(geminiGood + " $BTCUSDT", { type: "news", coin: "BTC" }, geminiSource).ok, false);
check("标签校验:BTC/USDT拦截", validateGeminiDraft(geminiGood.replace("$BTC #加密货币", "BTC/USDT #加密货币"), { type: "news", coin: "BTC" }, geminiSource).ok, false);
check("标签校验:错cashtag拦截", validateGeminiDraft(geminiGood.replace("$BTC #加密货币", "$ETH #加密货币"), { type: "news", coin: "BTC" }, geminiSource).ok, false);
check("标签校验:缺标签不误杀(服务端补齐)", validateGeminiDraft(geminiGood.replace("$BTC #加密货币 #合约", ""), { type: "news", coin: "BTC" }, geminiSource).ok, true);
check("标签prompt:含区分说明", geminiPromptText.includes("#蒸蚌看盘 是话题标签") && geminiPromptText.includes("不许写 $BTCUSDT"), true);

// 单源放宽+未核实标注（2026-12-23 用户定「消息属实能溯源就不要拦截」）
check("单源:单B有链接放行且标注", (() => { const g = gradeSupport({ source: "CryptoSlate",
  provenance: { source: "CryptoSlate", url: "https://cryptoslate.com/1" } });
  return g.supported && g.singleSource && g.label === "单B级·已溯源"; })(), true);
check("单源:单C金十有快讯ID放行且标注", (() => { const g = gradeSupport({ source: "金十快讯",
  provenance: { source: "金十快讯", flashId: "123" } });
  return g.supported && g.singleSource && g.label === "单C级·已溯源"; })(), true);
check("单源:权威博主有帖子ID放行", gradeSupport({ source: "Whale Alert（X权威博主）",
  provenance: { source: "Whale Alert（X权威博主）", statusId: "9", url: "https://x.com/whale_alert/status/9" } }).supported === true, true);
check("单源:名人本人有原帖链接放行", gradeSupport({ source: "马斯克本人账号",
  provenance: { source: "马斯克本人账号", statusId: "7", url: "https://x.com/elonmusk/status/7" } }).supported === true, true);
check("单源:无源传闻仍拦(soft)", verifyNewsItem(newsItem({
  title: "Bitcoin ETF reportedly approved, sources say", headline: "比特币ETF传闻获批" }), NOW).soft.length > 0, true);
check("单源:溯源不全缺时间仍拦", verifyNewsItem(newsItem({
  title: "Stripe stablecoin bank", headline: "Stripe稳定币业务转银行", pub: null }), NOW).hard.length > 0, true);
check("排序:印证加分单源不加", corroborationBonus({ source: "Cointelegraph",
  provenance: { source: "Cointelegraph", url: "https://cointelegraph.com/1" },
  mergedProvenance: [{ source: "Decrypt", url: "https://decrypt.co/1" }] }) === 2 &&
  corroborationBonus({ source: "CryptoSlate",
  provenance: { source: "CryptoSlate", url: "https://cryptoslate.com/1" } }) === 0, true);
check("标注:新闻稿顺序正文→标注→标签→免责", (() => {
  const out = assembleNewsDraft(tagBody + " #加密货币", "BTC");
  return out.indexOf(NEWS_SOURCE_NOTE) > out.indexOf("作废") &&
    out.indexOf(NEWS_SOURCE_NOTE) < out.indexOf("$BTC #蒸蚌看盘") &&
    out.endsWith(DISCLAIMER_LINE) && (out.match(/消息源于新闻/g) || []).length === 1; })(), true);
check("标注:Gemini自写标注去重(感叹号版也剥)", (() => {
  const out = assembleNewsDraft(tagBody + "\n\n消息源于新闻，未核实溯源，仅供参考！", "BTC");
  return (out.match(/消息源于新闻/g) || []).length === 1 && !out.includes("！"); })(), true);
check("标注:模板稿插入标签行前且去重", (() => {
  const tpl = tagBody + "\n\n$BTC #蒸蚌看盘 #加密货币 #合约\n\n" + DISCLAIMER_LINE;
  const out = insertNewsSourceNote(insertNewsSourceNote(tpl));
  return (out.match(/消息源于新闻/g) || []).length === 1 &&
    out.indexOf(NEWS_SOURCE_NOTE) < out.indexOf("$BTC #蒸蚌看盘"); })(), true);
check("标注:数据帖组装不加标注", !appendDisclaimer(normalizePostTags(tagBody, "BTC")).includes(NEWS_SOURCE_NOTE), true);
check("标注:剥标注不伤正文", stripNewsSourceNote("正文。\n\n" + NEWS_SOURCE_NOTE) === "正文。", true);
check("标注prompt:含标注行说明", geminiPromptText.includes("消息源于新闻，未核实溯源，仅供参考。"), true);

// 配图第一版3D猫（2026-12-23 用户定恢复v3效果：主体图库+猫左下角点睛，撤头像框）
const cardSrc = readFileSync(new URL("../functions/api/post-card.js", import.meta.url), "utf8");
check("猫:六表情素材内嵌", cardSrc.includes("CAT_B64") && ["excited","angry","nervous","proud","sad","alert"].every(m => cardSrc.includes(m + ":")), true);
check("猫:无头像框残留", !cardSrc.includes("AVATAR_B64") && !cardSrc.includes("loadAvatar") && !cardSrc.includes("sampleAvatar"), true);
check("猫:152px左下角不挡应对条", cardSrc.includes("const CH = 152") && cardSrc.includes("CX0 = 16") && 16 + Math.round(301 / 288 * 152) < 216, true);
const moodBlock = cardSrc.split("function pickMood")[1].split("export async function onRequest")[0];
const { pickMood } = new Function("function pickMood" + moodBlock + "; return { pickMood };")();
check("猫表情:利好兴奋", pickMood({ headline: "Anthropic给BTC上量子保险", event: "量子研究", impact: "叙事转暖", stance: "up" }) === "excited", true);
check("猫表情:被盗愤怒", pickMood({ headline: "交易所被盗先防抛压", event: "被盗/攻击", impact: "安全事件", stance: "down" }) === "angry", true);
check("猫表情:急涨紧张", pickMood({ headline: "BTC急涨先别追高", event: "短时急涨", impact: "空头回补", stance: "neutral" }) === "nervous", true);
check("猫表情:数据得意", pickMood({ headline: "多空没一边倒", event: "多空比1.20", impact: "散户中性", stance: "neutral" }) === "proud", true);
check("猫表情:急跌沮丧", pickMood({ headline: "BTC急跌先别抄底", event: "短时急跌", impact: "清算加速", stance: "down" }) === "sad", true);
check("猫表情:其余警觉", pickMood({ headline: "名人开口先看跟不跟", event: "名人发声", impact: "资金先冲", stance: "neutral" }) === "alert", true);
const themeBlock = cardSrc.split("const BG_POOLS")[1].split("// 猫表情映射")[0];
const { pickTheme, pickBg, BG_POOLS } = new Function("const BG_POOLS" + themeBlock + "; return { pickTheme, pickBg, BG_POOLS };")();
check("主体主题:量子原子环", pickTheme({ headline: "Anthropic量子研究", event: "", impact: "" }) === "quantum", true);
check("主体主题:被盗金库", pickTheme({ headline: "交易所被盗", event: "", impact: "" }) === "vault", true);
check("主体主题:急涨突破", pickTheme({ headline: "BTC急涨突破", event: "", impact: "" }) === "breakout", true);
check("主体主题:多空对峙", pickTheme({ headline: "多空没一边倒", event: "", impact: "" }) === "longshort", true);
check("主体主题:ETF流入", pickTheme({ headline: "BTC ETF净流入创新高", event: "", impact: "" }) === "etf", true);
check("主体主题:宏观美联储", pickTheme({ headline: "美联储降息预期升温", event: "", impact: "" }) === "macro", true);
check("主体主题:巨鲸转账", pickTheme({ headline: "巨鲸大额转账", event: "", impact: "" }) === "whale", true);
check("主体主题:矿工算力", pickTheme({ headline: "矿工算力难度调整", event: "", impact: "" }) === "miner", true);
check("主体主题:监管法庭", pickTheme({ headline: "SEC诉讼监管法案", event: "", impact: "" }) === "regulation", true);
check("主体主题:暴跌瀑布", pickTheme({ headline: "BTC暴跌瀑布", event: "", impact: "" }) === "crash", true);
check("主体主题:无匹配走通用池非量子兜底", pickTheme({ headline: "市场消息", event: "", impact: "" }) === "generic", true);
check("主体主题:稳定币", pickTheme({ headline: "USDT稳定币铸造增加", event: "", impact: "" }) === "stablecoin", true);
check("主体主题:清算爆仓", pickTheme({ headline: "全网爆仓清算连锁", event: "", impact: "" }) === "liquidation", true);
check("主体主题:山寨季", pickTheme({ headline: "山寨季轮动开启", event: "", impact: "" }) === "altseason", true);
check("主体主题:期权到期", pickTheme({ headline: "BTC期权到期最大痛点", event: "", impact: "" }) === "options", true);
check("主体主题:Meme", pickTheme({ headline: "Meme币打狗热度升温", event: "", impact: "" }) === "meme", true);
check("背景随机:同帖同图", JSON.stringify(pickBg({ theme: "etf", headline: "ETF净流入", event: "a", impact: "b", coin: "BTC" })) === JSON.stringify(pickBg({ theme: "etf", headline: "ETF净流入", event: "a", impact: "b", coin: "BTC" })), true);
check("背景随机:不同帖多图多变体", new Set(Array.from({ length: 30 }, (_, i) => { const r = pickBg({ theme: "generic", headline: "帖子" + i, event: "", impact: "", coin: "BTC" }); return r.bg + r.variant; })).size >= 8, true);
check("背景适配:被盗池不含突破图", !BG_POOLS.vault.includes("breakout") && BG_POOLS.vault.includes("vault"), true);
check("背景变体:四种变换代码在", cardSrc.includes("variant === 3") && cardSrc.includes("X-Card-Bg"), true);
check("主体图库:十主题独立文件", ["quantum","vault","etf","macro","longshort","crash","breakout","whale","miner","regulation"].every(t => existsSync(new URL(`../functions/api/card-bg-${t}.js`, import.meta.url))), true);
check("版式:猫alpha合成+矩形倒角", cardSrc.includes("sampleCat") && cardSrc.includes("roundRect(216, 508, 470, 60, 16"), true);
check("版式:主体币面居中右侧", cardSrc.includes("CX = 824") && cardSrc.includes("CR = 148"), true);
check("猫素材:X-Card-Mood头", cardSrc.includes("X-Card-Mood"), true);

// 字形图集覆盖（GB2312一级常用字全覆盖，缺字画空心框）
const atlasChars = cardSrc.match(/const ATLAS_CHARS = "((?:[^"\\]|\\.)*)";/)[1].replace(/\\(.)/g, "$1");
check("图集:暖叙撑量子护盾齐全", [..."暖叙撑量子护盾"].every(c => atlasChars.includes(c)), true);
check("图集:字符数≥3800", atlasChars.length >= 3800, true);
check("图集:无重复字符", new Set(atlasChars).size === atlasChars.length, true);

// 推送下发（2026-12-24：帖子推手机不只进预发列表；kvdb限流不整轮扣新闻）
check("推送:kvdb429停手不重试", kvdbShouldRetry(429), false);
check("推送:kvdb500可重试", kvdbShouldRetry(500), true);
const ts1 = nextTriggerState(null, { type: "news", title: "测试新闻" }, true, 1000);
check("推送:下发状态记标题", ts1.lastTriggerTitle === "测试新闻" && ts1.lastTriggerAt === 1000, true);
const scanSrc = readFileSync(new URL("../functions/api/market-scan.js", import.meta.url), "utf8");
check("推送:服务端直推WxPusher", scanSrc.includes("sendWxPusherServer") && scanSrc.includes("pages-wxpusher"), true);
check("推送:kvdb缓存兜底", scanSrc.includes("kvdb-stale-cache"), true);
check("推送:pushState上屏", scanSrc.includes("pushState"), true);

// 标题进正文 + $BTC必带 + 长度口径（2026-12-27 用户定）
check("标题:缺标题拼首行", ensureTitleInBody("正文第一句。\n\n$BTC #蒸蚌看盘", "ETF资金决定买盘").startsWith("ETF资金决定买盘\n\n正文第一句。"), true);
check("标题:已有首行不重复", (() => { const out = ensureTitleInBody("ETF资金决定买盘\n\n正文。", "ETF资金决定买盘");
  return (out.match(/ETF资金决定买盘/g) || []).length === 1 && out.startsWith("ETF资金决定买盘\n\n"); })(), true);
check("标题:题后接正文拆行", ensureTitleInBody("ETF资金决定买盘，我先等确认。", "ETF资金决定买盘").startsWith("ETF资金决定买盘\n\n我先等确认。"), true);
check("标题:中段同题删重只留首行", (() => { const out = ensureTitleInBody("正文。\n\nETF资金决定买盘\n\n$BTC #蒸蚌看盘", "ETF资金决定买盘");
  return (out.match(/ETF资金决定买盘/g) || []).length === 1 && out.startsWith("ETF资金决定买盘\n\n正文。"); })(), true);
check("标题:postTitle取封面判断句", postTitleOf({ card: { headline: "名人开口，先看价格跟不跟" } }) === "名人开口，先看价格跟不跟", true);
check("标题prompt:首行原样写postTitle计入字数", geminiPromptText.includes("第一行原样写事实清单 postTitle") && geminiPromptText.includes("标题计入正文150–400字"), true);
check("长度:超400拦截", validateGeminiDraft(geminiGood + "。" + "补".repeat(200), { type: "news", coin: "BTC" }, geminiSource).ok, false);
check("长度:不足150拦截", validateGeminiDraft("标题\n\n太短了，跌破作废。这很可能预示着先等。", { type: "news", coin: "BTC" }, geminiSource).ok, false);
check("标签:ETH帖话题上限总数≤4", (() => { const line = normalizePostTags("以太坊走弱。#加密货币 #合约 #链上", "ETH").split("\n\n").pop();
  return line === "$BTC $ETH #蒸蚌看盘 #加密货币" && line.split(" ").length === 4; })(), true);
check("标签校验:ETH帖带$BTC+$ETH放行", validateGeminiDraft(geminiGood.replace("$BTC #加密货币", "$BTC $ETH #加密货币"), { type: "news", coin: "ETH" }, geminiSource + " Ethereum ETH").ok, true);
check("封面双轨:推导与样式在", cardSrc.includes("function pickTrack") && cardSrc.includes("X-Card-Track") && cardSrc.includes("盘面异动") && cardSrc.includes("基本面"), true);
const trackBlock = cardSrc.split("function pickTrack")[1].split("function esc")[0];
const { pickTrack } = new Function("function pickTrack" + trackBlock + "; return { pickTrack };")();
check("封面双轨:急跌走盘面轨", pickTrack({ headline: "BTC急跌，先别抄底", event: "短时急跌", impact: "" }) === "market", true);
check("封面双轨:ETF走基本面轨", pickTrack({ headline: "ETF资金，决定现货买盘", event: "ETF消息", impact: "" }) === "fundamental", true);
check("封面双轨:参数覆盖", pickTrack({ track: "market", headline: "ETF资金", event: "", impact: "" }) === "market", true);

console.log(fail ? "\n" + fail + " 个用例失败" : "\n全部用例通过");
process.exit(fail ? 1 : 0);
